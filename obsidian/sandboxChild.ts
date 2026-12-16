import { MarkdownRenderChild, TFile, type App } from "obsidian";
import { FastVizError } from "../src/core/errors";
import { hashString } from "../src/core/hash";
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
import { SandboxView, type SandboxModel } from "../src/sandbox/sandboxView";

const MAX_HTML_BYTES = 2 * 1024 * 1024;
const HOT_RELOAD_DEBOUNCE_MS = 300;

export interface SandboxChildOptions {
  source: string;
  sourcePath: string;
  app: App;
  parseYaml: YamlParser;
  services: Services;
}

function resolveHtmlFile(app: App, sourcePath: string, src: string): TFile | null {
  const rootPath = src.replace(/^\.\//, "");
  const noteDirectory = sourcePath.split("/").slice(0, -1).join("/");
  const relativePath = noteDirectory.length === 0 ? rootPath : `${noteDirectory}/${rootPath}`;
  const rootFile = app.vault.getAbstractFileByPath(rootPath);
  if (rootFile instanceof TFile) return rootFile;
  const relativeFile = app.vault.getAbstractFileByPath(relativePath);
  return relativeFile instanceof TFile ? relativeFile : null;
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
  private reloadTimer: number | null = null;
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
    this.disposed = true;
    this.revision += 1;
    if (this.reloadTimer !== null) {
      this.resources.clearTimeout(this.reloadTimer);
      this.reloadTimer = null;
    }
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
      renderErrorCard(this.containerEl, toFastVizError(error), this.options.source);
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
      renderErrorCard(this.containerEl, toFastVizError(error), this.options.source);
    }
  }

  private watchHtmlFile(src: string): void {
    const rootPath = src.replace(/^\.\//, "");
    const noteDirectory = this.options.sourcePath.split("/").slice(0, -1).join("/");
    const relativePath = noteDirectory.length === 0 ? rootPath : `${noteDirectory}/${rootPath}`;
    const initialFile = resolveHtmlFile(this.options.app, this.options.sourcePath, src);
    const ref = this.options.app.vault.on("modify", (modified) => {
      if (this.disposed) return;
      const currentFile = resolveHtmlFile(this.options.app, this.options.sourcePath, src);
      const matches = (currentFile !== null && modified.path === currentFile.path)
        || (initialFile !== null && modified.path === initialFile.path)
        || modified.path === rootPath
        || modified.path === relativePath;
      if (!matches) return;
      if (this.reloadTimer !== null) {
        this.resources.clearTimeout(this.reloadTimer);
      }
      this.reloadTimer = this.resources.timeout(() => {
        this.reloadTimer = null;
        void this.reloadFromDisk();
      }, HOT_RELOAD_DEBOUNCE_MS);
    });
    this.options.services.diagnostics.inc("listeners");
    this.resources.add(() => {
      try {
        this.options.app.vault.offref(ref);
      } finally {
        this.options.services.diagnostics.dec("listeners");
      }
    });
  }

  private modelKey(): string {
    return `${this.options.sourcePath}::${hashString(normalizeSource(this.options.source))}`;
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

  private mountView(config: SandboxConfig, model: SandboxModel): void {
    this.view?.dispose();
    this.view = new SandboxView({
      host: this.containerEl,
      model,
      title: config.title,
      autoHeight: config.autoHeight,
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
    const file = resolveHtmlFile(this.options.app, this.options.sourcePath, src);
    if (file === null) throw new FastVizError("FILE_NOT_FOUND", `找不到 HTML 文件“${src}”。`);
    if (file.stat.size > MAX_HTML_BYTES) throw new FastVizError("FILE_TOO_LARGE", "HTML 文件不能超过 2 MB。");
    return this.options.app.vault.cachedRead(file);
  }
}
