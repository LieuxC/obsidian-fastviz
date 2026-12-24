import { MarkdownRenderChild, type App } from "obsidian";
import { FastVizError } from "../src/core/errors";
import { hashString } from "../src/core/hash";
import { getUiStrings } from "../src/core/i18n";
import type { YamlParser } from "../src/core/config/plot3dConfig";
import { normalizeSource } from "../src/core/config/normalizeSource";
import { ResourceBag } from "../src/core/runtime/resourceBag";
import type { Services } from "../src/main";
import { getSandboxStylePalette } from "../src/render/styles";
import { renderErrorCard, toFastVizError } from "../src/render/ui/errorCard";
import { isPrintContext } from "../src/render/ui/printContext";
import type { ThemeInfo } from "../src/core/types";
import { buildSrcdoc } from "../src/sandbox/buildSrcdoc";
import { parseSandboxConfig, type SandboxConfig } from "../src/sandbox/sandboxConfig";
import { SDK_SOURCE } from "../src/sandbox/sdkSource";
import { sanitizeRelativePath, SandboxView, type SandboxModel } from "../src/sandbox/sandboxView";
import { readVaultTextFile, watchVaultFileModify } from "./vaultFiles";

const MAX_HTML_BYTES = 2 * 1024 * 1024;
const HOT_RELOAD_DEBOUNCE_MS = 300;

export interface SandboxChildOptions {
  source: string;
  sourcePath: string;
  app: App;
  parseYaml: YamlParser;
  services: Services;
  hostMode?: "codeblock" | "embed" | "view" | "preview";
  disableSaveToBlock?: boolean;
  onEdit?: () => void;
  stableBlockId?: string;
}

function buildInitialParamValues(config: SandboxConfig): Record<string, number | boolean> {
  const values: Record<string, number | boolean> = {};
  for (const param of config.params) {
    Object.defineProperty(values, param.name, {
      value: param.value,
      enumerable: true,
      configurable: true,
      writable: true,
    });
  }
  return values;
}

export class SandboxChild extends MarkdownRenderChild {
  private readonly resources: ResourceBag;
  private counted = false;
  private disposed = false;
  private failed = false;
  private revision = 0;
  private config: SandboxConfig | null = null;
  private model: SandboxModel | null = null;
  private view: SandboxView | null = null;
  private loadPromise: Promise<void> | null = null;
  private printMode = false;

  constructor(containerEl: HTMLElement, private readonly options: SandboxChildOptions) {
    super(containerEl);
    this.resources = new ResourceBag(options.services.diagnostics);
  }

  override onload(): void {
    this.options.services.diagnostics.inc("instances");
    this.counted = true;
    this.printMode = isPrintContext(this.containerEl);
    this.loadPromise = this.loadSandbox();
  }

  async waitForPrintReady(): Promise<void> {
    if (this.loadPromise !== null) {
      await this.loadPromise;
    }
    if (!this.disposed && this.view !== null) {
      await this.view.waitUntilReady(1500);
    }
  }

  override onunload(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.revision += 1;
    this.resources.dispose();
    this.view?.dispose();
    this.view = null;
    if (this.model !== null && !this.printMode) {
      if (this.failed) {
        this.model.snapshotUrl = null;
      } else {
        try {
          this.options.services.sandboxCache.put(this.model.key, this.model);
        } catch (error) {
          this.model.snapshotUrl = null;
          console.error("[FastViz] failed to cache sandbox model", error);
        }
      }
    }
    this.model = null;
    if (this.counted) {
      this.counted = false;
      this.options.services.diagnostics.dec("instances");
    }
  }

  private async loadSandbox(): Promise<void> {
    const token = ++this.revision;
    try {
      const config = parseSandboxConfig(
        this.options.source,
        this.options.parseYaml,
        this.options.services.settings().sandboxDefaultNetwork,
      );
      this.config = config;
      if (config.src !== null && !this.printMode) {
        this.watchHtmlFile(config.src);
        this.renderLoadingShell(config);
      }

      const html = config.html ?? await this.readHtmlFile(config.src ?? "");
      if (new TextEncoder().encode(html).byteLength > MAX_HTML_BYTES) {
        throw new FastVizError("FILE_TOO_LARGE", "HTML 文件不能超过 2 MB。");
      }
      if (this.disposed || token !== this.revision) return;

      const htmlHash = hashString(html);
      const modelKey = this.modelKey();
      const cached = this.printMode ? null : this.options.services.sandboxCache.take(modelKey);
      if (cached !== null) {
        if (cached.htmlHash !== htmlHash) {
          cached.srcdoc = this.buildConfiguredSrcdoc(html, config, cached.paramValues);
          cached.htmlHash = htmlHash;
          cached.snapshotUrl = null;
        }
        this.model = cached;
      } else {
        const paramValues = buildInitialParamValues(config);
        const srcdoc = this.buildConfiguredSrcdoc(html, config, paramValues);
        this.model = {
          key: modelKey,
          srcdoc,
          htmlHash,
          snapshotUrl: null,
          height: config.height,
          paramValues,
        };
      }

      this.mountView(config, this.model);
    } catch (error) {
      if (this.disposed || token !== this.revision) return;
      this.view?.dispose();
      this.view = null;
      this.failed = true;
      this.renderShellError(error);
    }
  }

  private async reloadFromDisk(): Promise<void> {
    const config = this.config;
    if (this.disposed || config === null || config.src === null) return;
    const token = ++this.revision;
    try {
      const html = await this.readHtmlFile(config.src);
      if (new TextEncoder().encode(html).byteLength > MAX_HTML_BYTES) {
        throw new FastVizError("FILE_TOO_LARGE", "HTML 文件不能超过 2 MB。");
      }
      if (this.disposed || token !== this.revision) return;

      const nextHtmlHash = hashString(html);
      if (this.model === null) {
        const paramValues = buildInitialParamValues(config);
        this.model = {
          key: this.modelKey(),
          srcdoc: this.buildConfiguredSrcdoc(html, config, paramValues),
          htmlHash: nextHtmlHash,
          snapshotUrl: null,
          height: config.height,
          paramValues,
        };
      }
      const nextSrcdoc = this.buildConfiguredSrcdoc(html, config, this.model.paramValues);

      if (this.view !== null) {
        await this.view.updateSrcdoc(nextSrcdoc, nextHtmlHash);
      } else {
        this.failed = false;
        this.model.srcdoc = nextSrcdoc;
        this.model.htmlHash = nextHtmlHash;
        this.model.snapshotUrl = null;
        this.mountView(config, this.model);
      }
    } catch (error) {
      if (this.disposed || token !== this.revision) return;
      this.view?.dispose();
      this.view = null;
      this.failed = true;
      this.renderShellError(error);
    }
  }

  private watchHtmlFile(src: string): void {
    watchVaultFileModify({
      app: this.options.app,
      sourcePath: this.options.sourcePath,
      targetPath: src,
      resources: this.resources,
      diagnostics: this.options.services.diagnostics,
      debounceMs: HOT_RELOAD_DEBOUNCE_MS,
      isDisposed: () => this.disposed,
      onModify: () => {
        void this.reloadFromDisk();
      },
    });
  }

  private modelKey(): string {
    const prefix = this.options.stableBlockId !== undefined && this.options.stableBlockId.length > 0
      ? `${this.options.stableBlockId}::${this.options.sourcePath}`
      : this.options.sourcePath;
    return `${prefix}::${hashString(normalizeSource(this.options.source))}`;
  }

  private effectiveTheme(): ThemeInfo {
    const current = this.options.services.theme.current;
    if (!this.printMode) return current;
    if (current.mode === "dark" && this.containerEl.closest(".print.theme-dark") === null) {
      return {
        ...current,
        mode: "light",
        textColor: "#1e293b",
        mutedColor: "#64748b",
        gridColor: "#e2e8f0",
        backgroundColor: "#ffffff",
      };
    }
    return current;
  }

  private buildConfiguredSrcdoc(
    html: string,
    config: SandboxConfig,
    paramValues: Record<string, number | boolean>,
  ): string {
    const resolvedStyle = config.style ?? this.options.services.settings().defaultPlotStyle;
    const theme = this.effectiveTheme();
    const palette = getSandboxStylePalette(resolvedStyle, theme, config.style === null);
    return buildSrcdoc(html, {
      network: config.network,
      sdk: SDK_SOURCE,
      props: config.props,
      initialParams: paramValues,
      style: resolvedStyle,
      ui: config.ui,
      initialTheme: theme,
      initialPalette: palette,
    });
  }

  private renderLoadingShell(config: SandboxConfig): void {
    if (this.disposed || this.view !== null) return;
    const ui = getUiStrings().sandbox;
    const safeSrc = sanitizeRelativePath(config.src);
    this.containerEl.replaceChildren();
    const shell = this.containerEl.createDiv({ cls: "fastviz fastviz-sandbox is-loading" });
    const header = shell.createDiv({ cls: "fastviz-header fastviz-sandbox-shell-header" });
    const meta = header.createDiv({ cls: "fastviz-header-meta" });
    meta.createSpan({ cls: "fastviz-title", text: config.title });
    if (safeSrc !== null) meta.createSpan({ cls: "fastviz-sandbox-meta", text: safeSrc });
    shell.createDiv({
      cls: "fastviz-sandbox-loading-panel",
      text: safeSrc !== null ? `${ui.loading} (${safeSrc})` : ui.loading,
      attr: { role: "status", "aria-live": "polite" },
    });
  }

  private renderShellError(error: unknown): void {
    const ui = getUiStrings().sandbox;
    const err = toFastVizError(error);
    const safeSrc = sanitizeRelativePath(this.config?.src);
    const hintParts: string[] = [];
    if (safeSrc !== null) hintParts.push(safeSrc);
    if (err.detail?.hint !== undefined && err.detail.hint.length > 0) hintParts.push(err.detail.hint);
    hintParts.push(ui.recoveryHint);
    const enriched = new FastVizError(err.code, err.message, {
      line: err.detail?.line,
      column: err.detail?.column,
      field: err.detail?.field,
      hint: hintParts.join(" · "),
    });
    renderErrorCard(this.containerEl, enriched, this.options.source);
    if (!this.printMode) {
      const card = this.containerEl.querySelector<HTMLElement>(".fastviz-error");
      if (card !== null) {
        const actions = card.createDiv({ cls: "fastviz-sandbox-error-actions" });
        const retryBtn = actions.createEl("button", {
          cls: "fastviz-tool-button fastviz-sandbox-retry-btn",
          text: ui.retry,
          attr: { type: "button" },
        });
        this.resources.listen(retryBtn, "click", () => {
          if (this.config?.src !== null && this.config !== null) {
            void this.reloadFromDisk();
          } else {
            this.loadPromise = this.loadSandbox();
          }
        });
      }
    }
  }

  private mountView(config: SandboxConfig, model: SandboxModel): void {
    this.view?.dispose();
    this.view = new SandboxView({
      host: this.containerEl,
      model,
      title: config.title,
      autoHeight: config.autoHeight,
      sourceLabel: config.src,
      network: config.network,
      params: config.params,
      paramPresets: config.paramPresets,
      style: config.style,
      ui: config.ui,
      printMode: this.printMode,
      ...(this.printMode ? { themeOverride: this.effectiveTheme() } : {}),
      services: this.options.services,
    });
  }

  private async readHtmlFile(src: string): Promise<string> {
    return readVaultTextFile(this.options.app, this.options.sourcePath, src, MAX_HTML_BYTES, "HTML 文件");
  }
}
