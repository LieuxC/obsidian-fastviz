import { MarkdownRenderChild, type App, type MarkdownSectionInformation } from "obsidian";
import { normalizeSource } from "../src/core/config/normalizeSource";
import type { YamlParser } from "../src/core/config/plot3dConfig";
import type { FastVizBlockLanguage } from "../src/core/config/replacePlot3DBlock";
import { FastVizError } from "../src/core/errors";
import { hashString } from "../src/core/hash";
import { ResourceBag } from "../src/core/runtime/resourceBag";
import type { Services } from "../src/main";
import { renderErrorCard, toFastVizError } from "../src/render/ui/errorCard";
import { isPrintContext, registerPrintLifecycle } from "../src/render/ui/printContext";
import {
  canTemplateSaveSource,
  getTemplateCapabilities,
  getTemplateFactory,
  loadTemplateFromContext,
  parseTemplateSource,
  type ParsedTemplateSource,
  type TemplateInstance,
  type TemplateIO,
  type TemplateSaveOptions,
  type TemplateServices,
} from "../src/templates";
import { buildAnnotatedExportConfig, copyStaticPngWithFallback, exportStaticPngToVault } from "./exportService";
import { saveViewToBlock, saveViewWithPreview } from "./saveView";
import { readVaultTextFile, watchVaultFileModify } from "./vaultFiles";

const MAX_TEMPLATE_BYTES = 5 * 1024 * 1024;

export interface TemplateChildOptions {
  source: string;
  sourcePath: string;
  app: App;
  parseYaml: YamlParser;
  services: Services;
  defaultTemplateId?: string;
  language?: FastVizBlockLanguage;
  getSectionInfo?: () => MarkdownSectionInformation | null;
  hostMode?: "codeblock" | "embed" | "view" | "preview";
  disableSaveToBlock?: boolean;
  onEdit?: () => void;
  stableBlockId?: string;
}

export class TemplateChild extends MarkdownRenderChild {
  private readonly resources: ResourceBag;
  private counted = false;
  private disposed = false;
  private failed = false;
  private revision = 0;
  private parsed: ParsedTemplateSource | null = null;
  private sourceHash = "";
  private cacheKey = "";
  private instance: TemplateInstance | null = null;
  private loadPromise: Promise<void> | null = null;
  private printMode = false;
  private readonly unloadWaiters = new Set<() => void>();
  private savedPrintState: {
    scrollLeft: number;
    scrollTop: number;
    snapshot: unknown;
    activeEl: HTMLElement | null;
  } | null = null;

  constructor(containerEl: HTMLElement, private readonly options: TemplateChildOptions) {
    super(containerEl);
    this.resources = new ResourceBag(options.services.diagnostics);
  }

  override onload(): void {
    this.options.services.diagnostics.inc("instances");
    this.counted = true;
    this.printMode = isPrintContext(this.containerEl);
    const win = this.containerEl.ownerDocument?.defaultView ?? null;
    if (!this.printMode && win !== null) {
      this.resources.add(registerPrintLifecycle(win, {
        onBeforePrint: () => this.capturePrePrintState(),
        onAfterPrint: () => this.restorePrePrintState(),
      }));
    }
    this.loadPromise = this.loadInitial();
  }

  async waitForPrintReady(timeoutMs = 3000): Promise<"ready" | "error" | "timeout" | "unloaded"> {
    if (this.disposed) return "unloaded";
    const pending = this.loadPromise;
    if (pending === null) return this.failed ? "error" : "ready";
    let timerId: number | null = null;
    let onUnload: (() => void) | null = null;
    try {
      const outcome = await new Promise<"settled" | "timeout" | "unloaded">((resolve) => {
        let done = false;
        const finish = (status: "settled" | "timeout" | "unloaded"): void => {
          if (done) return;
          done = true;
          resolve(status);
        };
        onUnload = () => finish("unloaded");
        this.unloadWaiters.add(onUnload);
        void pending.then(() => finish("settled"), () => finish("settled"));
        if (timeoutMs >= 0 && Number.isFinite(timeoutMs)) {
          timerId = this.resources.timeout(() => {
            timerId = null;
            finish("timeout");
          }, timeoutMs);
        }
      });
      if (this.disposed || outcome === "unloaded") return "unloaded";
      if (outcome === "timeout") {
        // Invalidate in-flight slow load so it cannot overwrite the print placeholder later.
        this.revision += 1;
        this.renderPrintTimeoutPlaceholder();
        return "timeout";
      }
      return this.failed ? "error" : "ready";
    } finally {
      if (timerId !== null) {
        this.resources.clearTimeout(timerId);
      }
      if (onUnload !== null) {
        this.unloadWaiters.delete(onUnload);
      }
    }
  }

  override onunload(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.revision += 1;
    for (const waiter of [...this.unloadWaiters]) waiter();
    this.unloadWaiters.clear();
    if (!this.failed && !this.printMode && this.cacheKey.length > 0 && this.instance?.snapshot !== undefined) {
      try {
        const snapshot = this.instance.snapshot();
        if (snapshot !== undefined) {
          this.options.services.templateCache.put(this.cacheKey, snapshot);
        }
      } catch (error) {
        console.error("[FastViz] failed to cache template snapshot", error);
      }
    }
    this.resources.dispose();
    this.instance?.dispose();
    this.instance = null;
    if (this.counted) {
      this.counted = false;
      this.options.services.diagnostics.dec("instances");
    }
  }

  private async loadInitial(): Promise<void> {
    try {
      const normalized = normalizeSource(this.options.source);
      this.sourceHash = hashString(normalized);
      const language = this.options.language ?? "fastviz";
      const cachePrefix = this.options.stableBlockId !== undefined && this.options.stableBlockId.length > 0
        ? `${this.options.stableBlockId}::${this.options.sourcePath}`
        : this.options.sourcePath;
      this.cacheKey = `${cachePrefix}::${language}::${this.sourceHash}`;

      const parsed = parseTemplateSource(
        this.options.source,
        this.options.parseYaml,
        this.options.defaultTemplateId,
      );
      const factory = getTemplateFactory(parsed.templateId);
      if (factory === null) {
        throw new FastVizError("CONFIG_INVALID", `未知模板 “${parsed.templateId}”。`);
      }
      this.parsed = parsed;

      const watchedPath = parsed.parsedYaml !== null ? (factory.dataPath?.(parsed.parsedYaml) ?? null) : null;
      if (watchedPath !== null) this.watchDataFile(watchedPath);

      const cachedSnapshot = this.options.services.templateCache.take(this.cacheKey) ?? null;
      await this.reload(cachedSnapshot);
    } catch (error) {
      this.failed = true;
      this.showError(error);
    }
  }

  private async reload(snapshot: unknown): Promise<void> {
    const parsed = this.parsed;
    if (parsed === null || this.disposed) return;
    const token = ++this.revision;
    const narrowServices: TemplateServices = {
      isMobile: this.options.services.isMobile,
      settings: () => ({ defaultPlotStyle: this.options.services.settings().defaultPlotStyle }),
      onSettingsChange: this.options.services.onSettingsChange !== undefined
        ? (listener) => this.options.services.onSettingsChange!(listener)
        : undefined,
      scheduler: this.options.services.scheduler,
      visibility: this.options.services.visibility,
      diagnostics: this.options.services.diagnostics,
      theme: this.options.services.theme,
    };
    const caps = getTemplateCapabilities(parsed.templateId);
    const canSave = this.options.disableSaveToBlock !== true
      && canTemplateSaveSource(parsed.templateId)
      && this.options.getSectionInfo !== undefined;
    const io: TemplateIO = {
      readText: (path, maxBytes) => this.readText(path, maxBytes),
      services: narrowServices,
      onCopyPng: caps?.copyPng === true ? (layer) => this.copyPng(layer) : undefined,
      onExportPng: caps?.exportPng === true ? (layer, suffix, opts) => this.exportPng(layer, suffix, opts) : undefined,
      onSaveSource: canSave
        ? (newBody, options) => this.saveSource(newBody, options)
        : undefined,
    };
    let next: TemplateInstance | null = null;
    try {
      next = await loadTemplateFromContext(parsed.templateId, {
        rawSource: parsed.rawSource,
        bodySource: parsed.bodySource,
        directive: parsed.directive,
        parsedYaml: parsed.parsedYaml,
        defaultTemplateId: this.options.defaultTemplateId,
        io,
      });
      if (this.disposed || token !== this.revision) {
        next.dispose();
        return;
      }
      const previous = this.instance;
      previous?.dispose();
      next.mount(this.containerEl);
      if (snapshot !== null && snapshot !== undefined) {
        next.restore?.(snapshot);
      }
      this.failed = false;
      this.instance = next;
    } catch (error) {
      next?.dispose();
      if (this.disposed || token !== this.revision) return;
      this.failed = true;
      this.instance?.dispose();
      this.instance = null;
      this.showError(error);
    }
  }

  private watchDataFile(path: string): void {
    watchVaultFileModify({
      app: this.options.app,
      sourcePath: this.options.sourcePath,
      targetPath: path,
      resources: this.resources,
      diagnostics: this.options.services.diagnostics,
      debounceMs: 300,
      isDisposed: () => this.disposed,
      onModify: () => {
        const snapshot = this.instance?.snapshot?.();
        void this.reload(snapshot);
      },
    });
  }

  private async readText(path: string, maxBytes: number): Promise<string> {
    const limit = Number.isFinite(maxBytes) ? Math.min(maxBytes, MAX_TEMPLATE_BYTES) : maxBytes;
    return readVaultTextFile(this.options.app, this.options.sourcePath, path, limit, "数据文件");
  }

  private async copyPng(layer: HTMLDivElement): Promise<void> {
    await copyStaticPngWithFallback({
      app: this.options.app,
      sourcePath: this.options.sourcePath,
      sourceHash: this.sourceHash,
      layer,
      backgroundColor: this.options.services.theme.current.backgroundColor,
      suffix: this.parsed?.templateId ?? "template",
      isMobile: this.options.services.isMobile,
      logLabel: "template PNG",
    });
  }

  private async exportPng(layer: HTMLDivElement, suffix?: string, opts?: { annotated?: boolean }): Promise<void> {
    const theme = this.options.services.theme.current;
    await exportStaticPngToVault({
      app: this.options.app,
      sourcePath: this.options.sourcePath,
      sourceHash: this.sourceHash,
      layer,
      backgroundColor: theme.backgroundColor,
      suffix: suffix ?? this.parsed?.templateId ?? "template",
      annotated: opts?.annotated === true ? buildAnnotatedExportConfig(this.containerEl, theme) : undefined,
      logLabel: "template PNG",
    });
  }

  private async saveSource(newBody: string, options?: TemplateSaveOptions): Promise<boolean> {
    if (this.options.disableSaveToBlock === true || this.options.getSectionInfo === undefined || !canTemplateSaveSource(this.parsed?.templateId)) return false;
    const mode = options?.mode ?? "in-place";

    if (mode === "needs-manual") {
      return saveViewWithPreview(
        this.options.app,
        this.options.sourcePath,
        this.options.getSectionInfo,
        this.options.source,
        newBody,
        this.options.language ?? "fastviz",
        {
          reasonText: options?.reason,
          validateCandidate: options?.validateCandidate !== undefined
            ? (candidate) => options.validateCandidate!(candidate, this.options.parseYaml, parseTemplateSource)
            : undefined,
        },
      );
    }

    return saveViewToBlock(
      this.options.app,
      this.options.sourcePath,
      this.options.getSectionInfo,
      this.options.source,
      newBody,
      this.options.language ?? "fastviz",
      options?.validateCandidate !== undefined
        ? {
          validateCandidate: (candidate) => options.validateCandidate!(candidate, this.options.parseYaml, parseTemplateSource),
        }
        : undefined,
    );
  }

  private capturePrePrintState(): void {
    if (this.disposed || this.savedPrintState !== null) return;
    const doc = this.containerEl.ownerDocument;
    const active = doc?.activeElement;
    this.savedPrintState = {
      scrollLeft: this.containerEl.scrollLeft ?? 0,
      scrollTop: this.containerEl.scrollTop ?? 0,
      snapshot: this.instance?.snapshot?.(),
      activeEl: active !== null && typeof (active as HTMLElement).focus === "function"
        && typeof this.containerEl.contains === "function" && this.containerEl.contains(active)
        ? (active as HTMLElement)
        : null,
    };
  }

  private restorePrePrintState(): void {
    const saved = this.savedPrintState;
    this.savedPrintState = null;
    if (saved === null || this.disposed) return;
    if (saved.snapshot !== undefined) {
      this.instance?.restore?.(saved.snapshot);
    }
    this.containerEl.scrollLeft = saved.scrollLeft;
    this.containerEl.scrollTop = saved.scrollTop;
    if (saved.activeEl !== null && typeof saved.activeEl.focus === "function") {
      try { saved.activeEl.focus(); } catch { /* Ignore focus errors after print cancel. */ }
    }
  }

  private renderPrintTimeoutPlaceholder(): void {
    if (this.disposed) return;
    this.containerEl.replaceChildren();
    this.containerEl.createDiv({
      cls: "fastviz fastviz-print-timeout-placeholder",
      text: "异步可视化数据加载超时，已保留打印占位说明（不影响文档其余内容）。",
      attr: { role: "status" },
    });
  }

  private showError(error: unknown): void {
    if (this.disposed) return;
    renderErrorCard(this.containerEl, toFastVizError(error), this.options.source);
  }
}
