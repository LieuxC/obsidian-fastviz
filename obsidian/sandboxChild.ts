import { MarkdownRenderChild, TFile, type App } from "obsidian";
import { FastVizError } from "../src/core/errors";
import { hashString } from "../src/core/hash";
import type { YamlParser } from "../src/core/config/plot3dConfig";
import { normalizeSource } from "../src/core/config/normalizeSource";
import type { Services } from "../src/main";
import { buildSrcdoc } from "../src/sandbox/buildSrcdoc";
import { parseSandboxConfig } from "../src/sandbox/sandboxConfig";
import { SDK_SOURCE } from "../src/sandbox/sdkSource";
import { SandboxView, type SandboxModel } from "../src/sandbox/sandboxView";
import { renderErrorCard, toFastVizError } from "../src/render/ui/errorCard";

const MAX_HTML_BYTES = 2 * 1024 * 1024;

export interface SandboxChildOptions {
  source: string;
  sourcePath: string;
  app: App;
  parseYaml: YamlParser;
  services: Services;
}

export class SandboxChild extends MarkdownRenderChild {
  private counted = false;
  private disposed = false;
  private failed = false;
  private model: SandboxModel | null = null;
  private view: SandboxView | null = null;

  constructor(containerEl: HTMLElement, private readonly options: SandboxChildOptions) {
    super(containerEl);
  }

  override onload(): void {
    this.options.services.diagnostics.inc("instances");
    this.counted = true;
    void this.loadSandbox();
  }

  override onunload(): void {
    this.disposed = true;
    this.view?.dispose();
    this.view = null;
    if (this.model !== null) {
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
    try {
      const config = parseSandboxConfig(
        this.options.source,
        this.options.parseYaml,
        this.options.services.settings().sandboxDefaultNetwork,
      );
      const html = config.html ?? await this.readHtmlFile(config.src ?? "");
      if (new TextEncoder().encode(html).byteLength > MAX_HTML_BYTES) {
        throw new FastVizError("FILE_TOO_LARGE", "HTML 文件不能超过 2 MB。");
      }
      if (this.disposed) return;

      const srcdoc = buildSrcdoc(html, { network: config.network, sdk: SDK_SOURCE });
      const modelKey = `${this.options.sourcePath}::${hashString(`${normalizeSource(this.options.source)}\n${html}`)}`;
      this.model = this.options.services.sandboxCache.take(modelKey) ?? {
        key: modelKey,
        srcdoc,
        snapshotUrl: null,
        height: config.height,
      };
      this.view = new SandboxView({
        host: this.containerEl,
        model: this.model,
        title: config.title,
        autoHeight: config.autoHeight,
        services: this.options.services,
      });
    } catch (error) {
      if (this.disposed) return;
      this.failed = true;
      renderErrorCard(this.containerEl, toFastVizError(error), this.options.source);
    }
  }

  private async readHtmlFile(src: string): Promise<string> {
    const rootPath = src.replace(/^\.\//, "");
    const noteDirectory = this.options.sourcePath.split("/").slice(0, -1).join("/");
    const relativePath = noteDirectory.length === 0 ? rootPath : `${noteDirectory}/${rootPath}`;
    const rootFile = this.options.app.vault.getAbstractFileByPath(rootPath);
    const relativeFile = this.options.app.vault.getAbstractFileByPath(relativePath);
    const file = rootFile instanceof TFile ? rootFile : relativeFile;
    if (!(file instanceof TFile)) throw new FastVizError("FILE_NOT_FOUND", `找不到 HTML 文件“${src}”。`);
    if (file.stat.size > MAX_HTML_BYTES) throw new FastVizError("FILE_TOO_LARGE", "HTML 文件不能超过 2 MB。");
    return this.options.app.vault.cachedRead(file);
  }
}
