import {
  Prec,
  RangeSetBuilder,
  StateField,
  type EditorState,
  type Extension,
} from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";
import {
  MarkdownRenderChild,
  TFile,
  editorInfoField,
  editorLivePreviewField,
  parseYaml as obsidianParseYaml,
  stringifyYaml as obsidianStringifyYaml,
  type App,
  type Plugin,
  type TAbstractFile,
} from "obsidian";
import type { YamlStringifier } from "../src/core/config/document";
import type { YamlParser } from "../src/core/config/plot3dConfig";
import { getUiStrings } from "../src/core/i18n";
import { ResourceBag } from "../src/core/runtime/resourceBag";
import type { FastVizEditSessionState } from "../src/core/state/editSession";
import type { Services } from "../src/main";
import { applyCssProps } from "../src/render/svg/svgUtil";
import { isPrintContext } from "../src/render/ui/printContext";
import { openFastVizFile } from "./fastvizFileView";
import { FastVizRendererHost } from "./fastvizRendererHost";
import { resolveVaultFile, watchVaultFileModify } from "./vaultFiles";

const MIN_EMBED_WIDTH = 180;
const MAX_EMBED_WIDTH = 2400;
const HOT_RELOAD_DEBOUNCE_MS = 300;
const LIVE_PREVIEW_DEBOUNCE_MS = 150;
const EMBED_WIDTH_RE = /^(\d+)(?:\s*px)?(?:\s*x\s*\d+)?$/i;
const WIKI_EMBED_RE = /!\[\[([^[\]\r\n]+)\]\]/g;
const FENCE_OPEN_RE = /^([ \t]*)(`{3,}|~{3,})/;

export interface ParsedFastVizEmbed {
  readonly linkpath: string;
  readonly widthPx: number | null;
  readonly rawAlt: string | null;
}

export interface FastVizEmbedMatch {
  readonly from: number;
  readonly to: number;
  readonly parsed: ParsedFastVizEmbed;
}

export function parseFastVizEmbedLink(rawInner: string): ParsedFastVizEmbed | null {
  const trimmed = rawInner.trim();
  if (trimmed.length === 0) return null;

  const pipeIdx = trimmed.indexOf("|");
  const targetPart = (pipeIdx >= 0 ? trimmed.slice(0, pipeIdx) : trimmed).trim();
  const rawAlt = pipeIdx >= 0 ? trimmed.slice(pipeIdx + 1).trim() : null;
  const linkpath = (targetPart.split("#")[0] ?? "").trim();

  if (!/\.fastviz$/i.test(linkpath)) return null;

  let widthPx: number | null = null;
  if (rawAlt !== null && rawAlt.length > 0) {
    const match = EMBED_WIDTH_RE.exec(rawAlt);
    if (match?.[1] !== undefined) {
      const parsedWidth = Number.parseInt(match[1], 10);
      if (Number.isFinite(parsedWidth) && parsedWidth > 0) {
        widthPx = Math.min(MAX_EMBED_WIDTH, Math.max(MIN_EMBED_WIDTH, parsedWidth));
      }
    }
  }

  return {
    linkpath,
    widthPx,
    rawAlt: rawAlt !== null && rawAlt.length > 0 ? rawAlt : null,
  };
}

function scanInlineLineForEmbeds(
  line: string,
  lineOffset: number,
  out: FastVizEmbedMatch[],
): void {
  // Mask inline code spans (`...`) with spaces preserving exact character offsets.
  let masked = "";
  let i = 0;
  while (i < line.length) {
    if (line[i] === "`") {
      let tickLen = 0;
      while (i + tickLen < line.length && line[i + tickLen] === "`") {
        tickLen += 1;
      }
      const closer = "`".repeat(tickLen);
      const end = line.indexOf(closer, i + tickLen);
      if (end !== -1) {
        const spanEnd = end + tickLen;
        masked += " ".repeat(spanEnd - i);
        i = spanEnd;
        continue;
      }
    }
    masked += line[i] ?? "";
    i += 1;
  }

  WIKI_EMBED_RE.lastIndex = 0;
  let match: RegExpExecArray | null = WIKI_EMBED_RE.exec(masked);
  while (match !== null) {
    const inner = match[1];
    if (inner !== undefined) {
      const parsed = parseFastVizEmbedLink(inner);
      if (parsed !== null) {
        out.push({
          from: lineOffset + match.index,
          to: lineOffset + match.index + match[0].length,
          parsed,
        });
      }
    }
    match = WIKI_EMBED_RE.exec(masked);
  }
}

export function findFastVizEmbedsInMarkdown(text: string): FastVizEmbedMatch[] {
  const matches: FastVizEmbedMatch[] = [];
  let offset = 0;
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;

  while (offset <= text.length) {
    const nextNewline = text.indexOf("\n", offset);
    const lineEnd = nextNewline === -1 ? text.length : nextNewline;
    const rawLine = text.slice(offset, lineEnd);
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;

    if (!inFence) {
      const open = FENCE_OPEN_RE.exec(line);
      if (open?.[2] !== undefined) {
        inFence = true;
        fenceChar = open[2][0] ?? "`";
        fenceLen = open[2].length;
      } else if (line.includes("![[")) {
        scanInlineLineForEmbeds(line, offset, matches);
      }
    } else {
      const trimmed = line.trim();
      const closeRe = new RegExp(`^\\${fenceChar}{${fenceLen},}[ \\t]*$`);
      if (closeRe.test(trimmed)) {
        inFence = false;
      }
    }

    if (nextNewline === -1) break;
    offset = nextNewline + 1;
  }

  return matches;
}

export function resolveFastVizTarget(
  app: App,
  linkpath: string,
  sourcePath: string,
): TFile | null {
  const cleanLink = linkpath.split("#")[0]?.trim() ?? "";
  if (cleanLink.length === 0) return null;

  if (typeof app.metadataCache?.getFirstLinkpathDest === "function") {
    const resolved = app.metadataCache.getFirstLinkpathDest(cleanLink, sourcePath);
    if (resolved instanceof TFile && /\.fastviz$/i.test(resolved.path)) {
      return resolved;
    }
  }

  const relative = resolveVaultFile(app, sourcePath, cleanLink);
  if (relative !== null && /\.fastviz$/i.test(relative.path)) {
    return relative;
  }
  return null;
}

export interface FastVizEmbedControllerOptions {
  containerEl: HTMLElement;
  app: App;
  services: Services;
  linkpath: string;
  sourcePath: string;
  widthPx: number | null;
  parseYaml?: YamlParser;
  stringifyYaml?: YamlStringifier;
  onOpenFile?: (file: TFile) => void;
}

export class FastVizEmbedController {
  private readonly resources: ResourceBag;
  private readonly parseYaml: YamlParser;
  private readonly stringifyYaml: YamlStringifier;
  private readonly printMode: boolean;
  private host: FastVizRendererHost | null = null;
  private wrapperEl: HTMLDivElement | null = null;
  private contentEl: HTMLDivElement | null = null;
  private activeFile: TFile | null = null;
  private watchedPath: string | null = null;
  private loadPromise: Promise<void> | null = null;
  private livePreviewTimer: number | null = null;
  private showingLiveDraft = false;
  private lastAppliedLiveRevision = -1;
  private revision = 0;
  private disposed = false;

  constructor(private readonly options: FastVizEmbedControllerOptions) {
    this.resources = new ResourceBag(options.services.diagnostics);
    this.parseYaml = options.parseYaml ?? obsidianParseYaml;
    this.stringifyYaml = options.stringifyYaml ?? obsidianStringifyYaml;
    this.printMode = isPrintContext(options.containerEl);
  }

  start(): void {
    if (this.disposed) return;
    if (!this.printMode && this.options.services.editSession !== undefined) {
      const unsubscribe = this.options.services.editSession.subscribe((state) => {
        this.handleSessionUpdate(state);
      });
      this.resources.add(unsubscribe);
    }
    this.loadPromise = this.load();
  }

  async waitForPrintReady(timeoutMs?: number): Promise<void> {
    if (this.loadPromise !== null) {
      await this.loadPromise;
    }
    if (!this.disposed && this.host !== null) {
      await this.host.waitForPrintReady(timeoutMs);
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.revision += 1;
    this.cancelLivePreviewTimer();
    this.disposeHost();
    this.resources.dispose();
    this.wrapperEl = null;
    this.contentEl = null;
    this.activeFile = null;
    this.watchedPath = null;
    this.showingLiveDraft = false;
  }

  private cancelLivePreviewTimer(): void {
    if (this.livePreviewTimer !== null) {
      this.resources.clearTimeout(this.livePreviewTimer);
      this.livePreviewTimer = null;
    }
  }

  private handleSessionUpdate(state: FastVizEditSessionState): void {
    if (this.disposed || state.isDraft || this.activeFile === null) return;
    if (state.filePath !== this.activeFile.path) return;

    if (state.dirty) {
      if (state.lastValidDoc === null) return;
      const docToRender = state.lastValidDoc;
      const rev = state.revision;
      this.cancelLivePreviewTimer();
      this.livePreviewTimer = this.resources.timeout(() => {
        this.livePreviewTimer = null;
        if (this.disposed || this.activeFile === null || this.host === null) return;
        if (this.lastAppliedLiveRevision === rev) return;
        this.lastAppliedLiveRevision = rev;
        this.showingLiveDraft = true;
        this.host.updateDocument(docToRender);
      }, LIVE_PREVIEW_DEBOUNCE_MS);
      return;
    }

    if (this.showingLiveDraft) {
      this.cancelLivePreviewTimer();
      this.showingLiveDraft = false;
      this.lastAppliedLiveRevision = state.revision;
      if (state.lastValidDoc !== null && this.host !== null) {
        this.host.updateDocument(state.lastValidDoc);
      } else {
        void this.load();
      }
    }
  }

  private ensureWrapper(): { wrapper: HTMLDivElement; content: HTMLDivElement } {
    if (this.wrapperEl !== null && this.contentEl !== null) {
      return { wrapper: this.wrapperEl, content: this.contentEl };
    }
    this.options.containerEl.replaceChildren();
    const wrapper = this.options.containerEl.createDiv({ cls: "fastviz-embed-container" });
    if (this.options.widthPx !== null) {
      wrapper.dataset.embedWidth = String(this.options.widthPx);
      applyCssProps(wrapper, { "--fv-embed-width": `${this.options.widthPx}px` });
    }
    const content = wrapper.createDiv({ cls: "fastviz-embed-body" });
    this.resources.listen(wrapper, "click", (event) => {
      event.stopPropagation();
    });
    this.wrapperEl = wrapper;
    this.contentEl = content;
    return { wrapper, content };
  }

  private attachOverlay(wrapper: HTMLDivElement, file: TFile): void {
    if (this.printMode) return;
    const oldOverlay = wrapper.querySelector(".fastviz-embed-overlay");
    oldOverlay?.remove();
    const ui = getUiStrings().embed;
    const overlay = wrapper.createDiv({ cls: "fastviz-embed-overlay" });
    const editBtn = overlay.createEl("button", {
      cls: "fastviz-tool-button fastviz-embed-edit-btn",
      text: ui.edit,
      title: ui.editAria(file.path),
      attr: { type: "button", "aria-label": ui.editAria(file.path) },
    });
    this.resources.listen(editBtn, "click", (event) => {
      event.stopPropagation();
      this.openTarget(file);
    });
  }

  private renderMissing(wrapper: HTMLDivElement, content: HTMLDivElement): void {
    this.disposeHost();
    wrapper.querySelector(".fastviz-embed-overlay")?.remove();
    content.replaceChildren();
    content.createDiv({
      cls: "fastviz-embed-missing",
      text: getUiStrings().embed.missing(this.options.linkpath),
      attr: { role: "status" },
    });
  }

  private openTarget(file: TFile): void {
    if (this.options.onOpenFile !== undefined) {
      this.options.onOpenFile(file);
      return;
    }
    void openFastVizFile(this.options.app, file);
  }

  private watchFileLifecycle(file: TFile): void {
    if (this.printMode || this.watchedPath === file.path) return;
    this.watchedPath = file.path;

    watchVaultFileModify({
      app: this.options.app,
      sourcePath: this.options.sourcePath,
      targetPath: file.path,
      resources: this.resources,
      diagnostics: this.options.services.diagnostics,
      debounceMs: HOT_RELOAD_DEBOUNCE_MS,
      isDisposed: () => this.disposed,
      onModify: () => {
        void this.load();
      },
    });

    const onDelete = (deleted: TAbstractFile): void => {
      if (this.disposed) return;
      if (deleted.path === (this.activeFile?.path ?? file.path)) {
        this.activeFile = null;
        void this.load();
      }
    };
    const onRename = (renamed: TAbstractFile, oldPath: string): void => {
      if (this.disposed) return;
      if (oldPath === (this.activeFile?.path ?? file.path) || renamed.path === this.options.linkpath) {
        void this.load();
      }
    };

    const delRef = this.options.app.vault.on("delete", onDelete);
    this.options.services.diagnostics.inc("listeners");
    this.resources.add(() => {
      try {
        this.options.app.vault.offref(delRef);
      } finally {
        this.options.services.diagnostics.dec("listeners");
      }
    });

    const renRef = this.options.app.vault.on("rename", onRename);
    this.options.services.diagnostics.inc("listeners");
    this.resources.add(() => {
      try {
        this.options.app.vault.offref(renRef);
      } finally {
        this.options.services.diagnostics.dec("listeners");
      }
    });
  }

  private async load(): Promise<void> {
    if (this.disposed) return;
    const token = ++this.revision;
    const { wrapper, content } = this.ensureWrapper();

    const file = resolveFastVizTarget(this.options.app, this.options.linkpath, this.options.sourcePath);
    if (file === null) {
      this.activeFile = null;
      this.renderMissing(wrapper, content);
      return;
    }

    this.activeFile = file;
    this.watchFileLifecycle(file);

    let text: string;
    try {
      text = await this.options.app.vault.cachedRead(file);
    } catch {
      if (this.disposed || token !== this.revision) return;
      this.renderMissing(wrapper, content);
      return;
    }

    if (this.disposed || token !== this.revision) return;

    this.disposeHost();
    content.replaceChildren();

    const host = new FastVizRendererHost({
      containerEl: content,
      app: this.options.app,
      services: this.options.services,
      sourcePath: file.path,
      mode: "embed",
      parseYaml: this.parseYaml,
      stringifyYaml: this.stringifyYaml,
      stableId: `embed::${this.options.sourcePath}::${file.path}`,
      onEdit: () => this.openTarget(file),
    });
    this.host = host;
    this.showingLiveDraft = false;
    host.mountRawDocument(text);
    this.attachOverlay(wrapper, file);
  }

  private disposeHost(): void {
    const current = this.host;
    this.host = null;
    current?.dispose();
  }
}

export class FastVizEmbedRenderChild extends MarkdownRenderChild {
  readonly controller: FastVizEmbedController;

  constructor(containerEl: HTMLElement, options: Omit<FastVizEmbedControllerOptions, "containerEl">) {
    super(containerEl);
    this.controller = new FastVizEmbedController({
      containerEl,
      ...options,
    });
  }

  override onload(): void {
    this.controller.start();
  }

  async waitForPrintReady(timeoutMs?: number): Promise<void> {
    await this.controller.waitForPrintReady(timeoutMs);
  }

  override onunload(): void {
    this.controller.dispose();
  }
}

export interface RegisterFastVizEmbedsOptions {
  parseYaml?: YamlParser;
  stringifyYaml?: YamlStringifier;
  onOpenFile?: (file: TFile) => void;
  createContainer?: () => HTMLElement;
}

class FastVizEmbedWidget extends WidgetType {
  private readonly controllers = new WeakMap<HTMLElement, FastVizEmbedController>();

  constructor(
    private readonly app: App,
    private readonly services: Services,
    private readonly linkpath: string,
    private readonly sourcePath: string,
    private readonly widthPx: number | null,
    private readonly options: RegisterFastVizEmbedsOptions,
  ) {
    super();
  }

  override eq(other: FastVizEmbedWidget): boolean {
    return this.linkpath === other.linkpath
      && this.sourcePath === other.sourcePath
      && this.widthPx === other.widthPx;
  }

  override toDOM(): HTMLElement {
    const container = this.options.createContainer !== undefined
      ? this.options.createContainer()
      : createDiv({ cls: "fastviz-embed-live-host" });
    container.classList.add("fastviz-embed-live-host");
    const controller = new FastVizEmbedController({
      containerEl: container,
      app: this.app,
      services: this.services,
      linkpath: this.linkpath,
      sourcePath: this.sourcePath,
      widthPx: this.widthPx,
      parseYaml: this.options.parseYaml,
      stringifyYaml: this.options.stringifyYaml,
      onOpenFile: this.options.onOpenFile,
    });
    this.controllers.set(container, controller);
    controller.start();
    return container;
  }

  override destroy(dom: HTMLElement): void {
    const controller = this.controllers.get(dom);
    if (controller !== undefined) {
      this.controllers.delete(dom);
      controller.dispose();
    }
  }

  override ignoreEvent(): boolean {
    return true;
  }
}

function buildLivePreviewDecorations(
  state: EditorState,
  app: App,
  services: Services,
  options: RegisterFastVizEmbedsOptions,
): DecorationSet {
  const isLivePreview = state.field(editorLivePreviewField, false) === true;
  if (!isLivePreview) return Decoration.none;

  const sourcePath = state.field(editorInfoField, false)?.file?.path ?? "";
  const docText = state.doc.toString();
  const embeds = findFastVizEmbedsInMarkdown(docText);
  if (embeds.length === 0) return Decoration.none;

  const builder = new RangeSetBuilder<Decoration>();
  const selectionRanges = state.selection.ranges;

  for (const match of embeds) {
    const overlapsCursor = selectionRanges.some(
      (range) => range.from <= match.to && range.to >= match.from,
    );
    if (overlapsCursor) continue;

    const line = state.doc.lineAt(match.from);
    const sameLineEnd = match.to <= line.to;
    const isStandaloneLine = sameLineEnd
      && line.text.trim() === docText.slice(match.from, match.to).trim();

    const widget = new FastVizEmbedWidget(
      app,
      services,
      match.parsed.linkpath,
      sourcePath,
      match.parsed.widthPx,
      options,
    );
    builder.add(
      match.from,
      match.to,
      Decoration.replace({ widget, block: isStandaloneLine }),
    );
  }

  return builder.finish();
}

function parseEmbedElementTarget(
  app: App,
  embedEl: HTMLElement,
  sourcePath: string,
): { linkpath: string; widthPx: number | null } | null {
  const src = embedEl.getAttribute("src") ?? "";
  const alt = embedEl.getAttribute("alt") ?? "";
  const inner = alt.length > 0 && alt !== src ? `${src}|${alt}` : src;
  const parsed = parseFastVizEmbedLink(inner);

  if (parsed !== null) {
    return { linkpath: parsed.linkpath, widthPx: parsed.widthPx };
  }

  const resolved = resolveFastVizTarget(app, src, sourcePath);
  if (resolved === null) return null;
  const reparsed = alt.length > 0 ? parseFastVizEmbedLink(`${resolved.path}|${alt}`) : null;
  return { linkpath: resolved.path, widthPx: reparsed?.widthPx ?? null };
}

function neutralizeGenericEmbedChrome(embedEl: HTMLElement): void {
  embedEl.classList.remove("file-embed", "mod-generic");
  embedEl.classList.add("is-loaded", "fastviz-embed-host");
}

function createFastVizLivePreviewDomUpgrader(
  app: App,
  services: Services,
  options: RegisterFastVizEmbedsOptions,
): Extension {
  return ViewPlugin.fromClass(
    class {
      private readonly mounted = new Map<HTMLElement, FastVizEmbedController>();
      private readonly observer: MutationObserver | null;

      constructor(private readonly view: EditorView) {
        this.observer = typeof MutationObserver !== "undefined"
          ? new MutationObserver(() => this.scan())
          : null;
        this.observer?.observe(view.contentDOM, { childList: true, subtree: true });
        this.scan();
      }

      update(_update: ViewUpdate): void {
        this.scan();
      }

      destroy(): void {
        this.observer?.disconnect();
        for (const controller of this.mounted.values()) {
          controller.dispose();
        }
        this.mounted.clear();
      }

      private scan(): void {
        for (const [el, controller] of this.mounted) {
          if (!el.isConnected) {
            this.mounted.delete(el);
            controller.dispose();
          }
        }
        if (this.view.state.field(editorLivePreviewField, false) !== true) return;
        const sourcePath = this.view.state.field(editorInfoField, false)?.file?.path ?? "";
        const nodes = this.view.contentDOM.querySelectorAll<HTMLElement>(".internal-embed[src]:not(.fastviz-embed-host)");
        for (let i = 0; i < nodes.length; i += 1) {
          const embedEl = nodes[i];
          if (embedEl === undefined || this.mounted.has(embedEl)) continue;
          const target = parseEmbedElementTarget(app, embedEl, sourcePath);
          if (target === null) continue;
          neutralizeGenericEmbedChrome(embedEl);
          const controller = new FastVizEmbedController({
            containerEl: embedEl,
            app,
            services,
            linkpath: target.linkpath,
            sourcePath,
            widthPx: target.widthPx,
            parseYaml: options.parseYaml,
            stringifyYaml: options.stringifyYaml,
            onOpenFile: options.onOpenFile,
          });
          this.mounted.set(embedEl, controller);
          controller.start();
        }
      }
    },
  );
}

export function createFastVizLivePreviewExtension(
  app: App,
  services: Services,
  options: RegisterFastVizEmbedsOptions = {},
): Extension {
  const field = StateField.define<DecorationSet>({
    create(state) {
      return buildLivePreviewDecorations(state, app, services, options);
    },
    update(decorations, tr) {
      const prevLp = tr.startState.field(editorLivePreviewField, false);
      const nextLp = tr.state.field(editorLivePreviewField, false);
      const prevPath = tr.startState.field(editorInfoField, false)?.file?.path;
      const nextPath = tr.state.field(editorInfoField, false)?.file?.path;
      if (tr.docChanged || tr.selection !== undefined || prevLp !== nextLp || prevPath !== nextPath) {
        return buildLivePreviewDecorations(tr.state, app, services, options);
      }
      return decorations;
    },
    provide(f) {
      return Prec.highest(EditorView.decorations.from(f));
    },
  });
  return [field, createFastVizLivePreviewDomUpgrader(app, services, options)];
}

export function createFastVizReadingPostProcessor(
  app: App,
  services: Services,
  options: RegisterFastVizEmbedsOptions = {},
) {
  return async (
    el: HTMLElement,
    ctx: { sourcePath: string; addChild: (child: MarkdownRenderChild) => void },
  ): Promise<void> => {
    const candidates: HTMLElement[] = [];
    if (typeof el.matches === "function" && el.matches(".internal-embed[src]")) {
      candidates.push(el);
    }
    if (typeof el.querySelectorAll === "function") {
      const nested = el.querySelectorAll<HTMLElement>(".internal-embed[src]");
      for (let i = 0; i < nested.length; i += 1) {
        const node = nested[i];
        if (node !== undefined) candidates.push(node);
      }
    }

    const pending: Array<Promise<void>> = [];
    const printMode = isPrintContext(el);

    for (const embedEl of candidates) {
      if (embedEl.classList.contains("fastviz-embed-host")) continue;
      const target = parseEmbedElementTarget(app, embedEl, ctx.sourcePath);
      if (target === null) continue;

      neutralizeGenericEmbedChrome(embedEl);
      const child = new FastVizEmbedRenderChild(embedEl, {
        app,
        services,
        linkpath: target.linkpath,
        sourcePath: ctx.sourcePath,
        widthPx: target.widthPx,
        parseYaml: options.parseYaml,
        stringifyYaml: options.stringifyYaml,
        onOpenFile: options.onOpenFile,
      });
      ctx.addChild(child);
      if (printMode) {
        pending.push(child.waitForPrintReady());
      }
    }

    if (pending.length > 0) {
      await Promise.all(pending);
    }
  };
}

export function registerFastVizEmbeds(
  plugin: Plugin,
  services: Services,
  options: RegisterFastVizEmbedsOptions = {},
): void {
  plugin.registerMarkdownPostProcessor(createFastVizReadingPostProcessor(plugin.app, services, options), 100);
  plugin.registerEditorExtension(createFastVizLivePreviewExtension(plugin.app, services, options));
}
