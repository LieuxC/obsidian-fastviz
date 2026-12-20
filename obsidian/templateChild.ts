import { MarkdownRenderChild, type App, type MarkdownSectionInformation } from "obsidian";
import { normalizeSource } from "../src/core/config/normalizeSource";
import type { YamlParser } from "../src/core/config/plot3dConfig";
import type { FastVizBlockLanguage } from "../src/core/config/replacePlot3DBlock";
import { FastVizError } from "../src/core/errors";
import { hashString } from "../src/core/hash";
import { ResourceBag } from "../src/core/runtime/resourceBag";
import type { Services } from "../src/main";
import { renderErrorCard, toFastVizError } from "../src/render/ui/errorCard";
import {
  getTemplateFactory,
  loadTemplateFromContext,
  parseTemplateSource,
  type ParsedTemplateSource,
  type TemplateInstance,
  type TemplateIO,
  type TemplateSaveOptions,
} from "../src/templates";
import { copyStaticPngWithFallback, exportStaticPngToVault } from "./exportService";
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

  constructor(containerEl: HTMLElement, private readonly options: TemplateChildOptions) {
    super(containerEl);
    this.resources = new ResourceBag(options.services.diagnostics);
  }

  override onload(): void {
    this.options.services.diagnostics.inc("instances");
    this.counted = true;
    void this.loadInitial();
  }

  override onunload(): void {
    this.disposed = true;
    this.revision += 1;
    if (!this.failed && this.cacheKey.length > 0 && this.instance?.snapshot !== undefined) {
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
      this.cacheKey = `${this.options.sourcePath}::${language}::${this.sourceHash}`;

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
    const io: TemplateIO = {
      readText: (path, maxBytes) => this.readText(path, maxBytes),
      services: this.options.services,
      onCopyPng: (layer) => this.copyPng(layer),
      onExportPng: (layer, suffix) => this.exportPng(layer, suffix),
      onSaveSource: this.options.getSectionInfo !== undefined && parsed.templateId === "venn"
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

  private async exportPng(layer: HTMLDivElement, suffix?: string): Promise<void> {
    await exportStaticPngToVault({
      app: this.options.app,
      sourcePath: this.options.sourcePath,
      sourceHash: this.sourceHash,
      layer,
      backgroundColor: this.options.services.theme.current.backgroundColor,
      suffix: suffix ?? this.parsed?.templateId ?? "template",
      logLabel: "template PNG",
    });
  }

  private async saveSource(newBody: string, options?: TemplateSaveOptions): Promise<boolean> {
    if (this.options.getSectionInfo === undefined || this.parsed?.templateId !== "venn") return false;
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

  private showError(error: unknown): void {
    if (this.disposed) return;
    renderErrorCard(this.containerEl, toFastVizError(error), this.options.source);
  }
}
