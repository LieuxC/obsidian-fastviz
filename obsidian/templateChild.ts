import { MarkdownRenderChild, TFile, type App } from "obsidian";
import { FastVizError } from "../src/core/errors";
import { ResourceBag } from "../src/core/runtime/resourceBag";
import type { Services } from "../src/main";
import { getTemplateFactory, loadTemplate, type TemplateInstance, type TemplateIO } from "../src/templates";
import { renderErrorCard, toFastVizError } from "../src/render/ui/errorCard";
import type { YamlParser } from "../src/core/config/plot3dConfig";

const MAX_TEMPLATE_BYTES = 5 * 1024 * 1024;

export interface TemplateChildOptions {
  source: string;
  sourcePath: string;
  app: App;
  parseYaml: YamlParser;
  services: Services;
}

function parseParams(source: string, parseYaml: YamlParser): Record<string, unknown> {
  let value: unknown;
  try {
    value = parseYaml(source);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new FastVizError("CONFIG_INVALID", `fastviz YAML 配置无法解析：${reason}`);
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new FastVizError("CONFIG_INVALID", "fastviz 配置必须是键值对象。");
  }
  return value as Record<string, unknown>;
}

function resolveFile(app: App, sourcePath: string, path: string): TFile | null {
  const rootPath = path.replace(/^\.\//, "");
  const noteDirectory = sourcePath.split("/").slice(0, -1).join("/");
  const relativePath = noteDirectory.length === 0 ? rootPath : `${noteDirectory}/${rootPath}`;
  const rootFile = app.vault.getAbstractFileByPath(rootPath);
  if (rootFile instanceof TFile) return rootFile;
  const relativeFile = app.vault.getAbstractFileByPath(relativePath);
  return relativeFile instanceof TFile ? relativeFile : null;
}

export class TemplateChild extends MarkdownRenderChild {
  private readonly resources: ResourceBag;
  private counted = false;
  private disposed = false;
  private revision = 0;
  private params: Record<string, unknown> | null = null;
  private instance: TemplateInstance | null = null;
  private reloadTimer: number | null = null;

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
    if (this.reloadTimer !== null) {
      this.resources.clearTimeout(this.reloadTimer);
      this.reloadTimer = null;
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
      const params = parseParams(this.options.source, this.options.parseYaml);
      const templateId = params.template;
      if (typeof templateId !== "string") throw new FastVizError("CONFIG_INVALID", "fastviz 配置必须指定 template。");
      const factory = getTemplateFactory(templateId);
      if (factory === null) throw new FastVizError("CONFIG_INVALID", `未知模板 “${templateId}”。`);
      this.params = params;
      const watchedPath = factory.dataPath?.(params) ?? null;
      if (watchedPath !== null) this.watchDataFile(watchedPath);
      await this.reload(null);
    } catch (error) {
      this.showError(error);
    }
  }

  private async reload(snapshot: unknown): Promise<void> {
    const params = this.params;
    if (params === null || this.disposed) return;
    const templateId = params.template;
    if (typeof templateId !== "string") return;
    const token = ++this.revision;
    const io: TemplateIO = {
      readText: (path, maxBytes) => this.readText(path, maxBytes),
      services: this.options.services,
    };
    let next: TemplateInstance | null = null;
    try {
      next = await loadTemplate(templateId, params, io);
      if (this.disposed || token !== this.revision) {
        next.dispose();
        return;
      }
      const previous = this.instance;
      previous?.dispose();
      next.mount(this.containerEl);
      next.restore?.(snapshot);
      this.instance = next;
    } catch (error) {
      next?.dispose();
      if (this.disposed || token !== this.revision) return;
      this.instance?.dispose();
      this.instance = null;
      this.showError(error);
    }
  }

  private watchDataFile(path: string): void {
    const file = resolveFile(this.options.app, this.options.sourcePath, path);
    if (file === null) return;
    const ref = this.options.app.vault.on("modify", (modified) => {
      if (modified.path !== file.path || this.disposed) return;
      if (this.reloadTimer !== null) this.resources.clearTimeout(this.reloadTimer);
      this.reloadTimer = this.resources.timeout(() => {
        this.reloadTimer = null;
        const snapshot = this.instance?.snapshot?.();
        void this.reload(snapshot);
      }, 300);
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

  private async readText(path: string, maxBytes: number): Promise<string> {
    if (!Number.isFinite(maxBytes) || maxBytes <= 0) throw new FastVizError("CONFIG_INVALID", "数据文件大小限制无效。");
    const file = resolveFile(this.options.app, this.options.sourcePath, path);
    if (file === null) throw new FastVizError("FILE_NOT_FOUND", `找不到数据文件 “${path}”。`);
    if (file.stat.size > Math.min(maxBytes, MAX_TEMPLATE_BYTES)) {
      throw new FastVizError("FILE_TOO_LARGE", `数据文件不能超过 ${Math.floor(Math.min(maxBytes, MAX_TEMPLATE_BYTES) / (1024 * 1024))} MB。`);
    }
    const content = await this.options.app.vault.cachedRead(file);
    if (new TextEncoder().encode(content).byteLength > Math.min(maxBytes, MAX_TEMPLATE_BYTES)) {
      throw new FastVizError("FILE_TOO_LARGE", "数据文件超过大小限制。");
    }
    return content;
  }

  private showError(error: unknown): void {
    if (this.disposed) return;
    renderErrorCard(this.containerEl, toFastVizError(error), this.options.source);
  }
}

