import {
  MarkdownRenderChild,
  parseYaml as obsidianParseYaml,
  stringifyYaml as obsidianStringifyYaml,
  type App,
  type MarkdownSectionInformation,
} from "obsidian";
import {
  parseFastVizDocument,
  unpackFastVizDocument,
  type FastVizDocument,
  type YamlStringifier,
} from "../src/core/config/document";
import type { YamlParser } from "../src/core/config/plot3dConfig";
import type { FastVizBlockLanguage } from "../src/core/config/replacePlot3DBlock";
import type { Services } from "../src/main";
import { renderErrorCard, toFastVizError } from "../src/render/ui/errorCard";
import { Plot2DChild } from "./plot2dChild";
import { PlotChild } from "./plotChild";
import { SandboxChild } from "./sandboxChild";
import { TemplateChild } from "./templateChild";

export type FastVizHostMode = "codeblock" | "embed" | "view" | "preview";

export interface FastVizRendererHostOptions {
  containerEl: HTMLElement;
  app: App;
  services: Services;
  sourcePath: string;
  mode: FastVizHostMode;
  parseYaml?: YamlParser;
  stringifyYaml?: YamlStringifier;
  getSectionInfo?: () => MarkdownSectionInformation | null;
  onEdit?: () => void;
  stableId?: string;
}

export class FastVizRendererHost {
  private readonly parseYaml: YamlParser;
  private readonly stringifyYaml: YamlStringifier;
  private activeChild: MarkdownRenderChild | null = null;
  private disposed = false;

  constructor(private readonly options: FastVizRendererHostOptions) {
    this.parseYaml = options.parseYaml ?? obsidianParseYaml;
    this.stringifyYaml = options.stringifyYaml ?? obsidianStringifyYaml;
  }

  get currentChild(): MarkdownRenderChild | null {
    return this.activeChild;
  }

  mountDocument(doc: FastVizDocument): void {
    if (this.disposed) return;
    this.unloadActiveChild();

    const payload = unpackFastVizDocument(doc, this.stringifyYaml);
    const disableSaveToBlock = this.options.mode !== "codeblock";
    const shared = {
      sourcePath: this.options.sourcePath,
      app: this.options.app,
      parseYaml: this.parseYaml,
      services: this.options.services,
      hostMode: this.options.mode,
      disableSaveToBlock,
      onEdit: this.options.onEdit,
      stableBlockId: this.options.stableId,
    };

    let child: MarkdownRenderChild;
    switch (payload.kind) {
      case "plot":
        child = new Plot2DChild(this.options.containerEl, {
          ...shared,
          source: payload.source,
          getSectionInfo: this.options.getSectionInfo,
        });
        break;
      case "plot3d":
        child = new PlotChild(this.options.containerEl, {
          ...shared,
          source: payload.source,
          getSectionInfo: this.options.getSectionInfo,
        });
        break;
      case "html":
        child = new SandboxChild(this.options.containerEl, {
          ...shared,
          source: payload.source,
        });
        break;
      case "template":
        child = new TemplateChild(this.options.containerEl, {
          ...shared,
          source: payload.source,
          defaultTemplateId: payload.templateId,
          language: "fastviz",
          getSectionInfo: this.options.getSectionInfo,
        });
        break;
    }

    this.mountChild(child);
  }

  mountRawDocument(rawText: string): void {
    if (this.disposed) return;
    this.unloadActiveChild();
    try {
      const doc = parseFastVizDocument(rawText, this.parseYaml);
      this.mountDocument(doc);
    } catch (error) {
      this.unloadActiveChild();
      renderErrorCard(this.options.containerEl, toFastVizError(error), rawText);
    }
  }

  mountLegacyCodeBlock(
    language: string,
    source: string,
    defaultTemplateId?: string,
  ): void {
    if (this.disposed) return;
    this.unloadActiveChild();

    const shared = {
      source,
      sourcePath: this.options.sourcePath,
      app: this.options.app,
      parseYaml: this.parseYaml,
      services: this.options.services,
      hostMode: "codeblock" as const,
      disableSaveToBlock: false,
      onEdit: this.options.onEdit,
      stableBlockId: this.options.stableId,
    };

    let child: MarkdownRenderChild;
    if (language === "plot") {
      child = new Plot2DChild(this.options.containerEl, {
        ...shared,
        getSectionInfo: this.options.getSectionInfo,
      });
    } else if (language === "plot3d") {
      child = new PlotChild(this.options.containerEl, {
        ...shared,
        getSectionInfo: this.options.getSectionInfo,
      });
    } else if (language === "fastviz-html") {
      child = new SandboxChild(this.options.containerEl, shared);
    } else {
      child = new TemplateChild(this.options.containerEl, {
        ...shared,
        defaultTemplateId,
        language: language as FastVizBlockLanguage,
        getSectionInfo: this.options.getSectionInfo,
      });
    }

    this.mountChild(child);
  }

  updateDocument(doc: FastVizDocument): void {
    if (this.disposed) return;
    this.mountDocument(doc);
  }

  async waitForPrintReady(timeoutMs?: number): Promise<void> {
    const child = this.activeChild;
    if (child instanceof TemplateChild) {
      await child.waitForPrintReady(timeoutMs);
    } else if (child instanceof SandboxChild) {
      await child.waitForPrintReady();
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.unloadActiveChild();
  }

  private mountChild(child: MarkdownRenderChild): void {
    this.activeChild = child;
    child.onload();
  }

  private unloadActiveChild(): void {
    const current = this.activeChild;
    this.activeChild = null;
    if (current !== null) {
      current.onunload();
    }
  }
}

export class FastVizHostedRenderChild extends MarkdownRenderChild {
  readonly host: FastVizRendererHost;

  constructor(
    containerEl: HTMLElement,
    hostOptions: Omit<FastVizRendererHostOptions, "containerEl">,
    private readonly onMount: (host: FastVizRendererHost) => void,
  ) {
    super(containerEl);
    this.host = new FastVizRendererHost({
      containerEl,
      ...hostOptions,
    });
  }

  override onload(): void {
    this.onMount(this.host);
  }

  async waitForPrintReady(timeoutMs?: number): Promise<void> {
    await this.host.waitForPrintReady(timeoutMs);
  }

  override onunload(): void {
    this.host.dispose();
  }
}
