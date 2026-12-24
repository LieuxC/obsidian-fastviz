import {
  Notice,
  TextFileView,
  parseYaml as obsidianParseYaml,
  stringifyYaml as obsidianStringifyYaml,
  type App,
  type TFile,
  type WorkspaceLeaf,
} from "obsidian";
import { parseFastVizDocument, type YamlStringifier } from "../src/core/config/document";
import type { YamlParser } from "../src/core/config/plot3dConfig";
import { getUiStrings } from "../src/core/i18n";
import { ResourceBag } from "../src/core/runtime/resourceBag";
import type { FastVizEditSessionState } from "../src/core/state/editSession";
import type { Services } from "../src/main";
import { FastVizRendererHost } from "./fastvizRendererHost";
import { ICON_FASTVIZ_CANVAS } from "./fastvizIcons";
import { copyTextWithNotice } from "./fastvizUiHelpers";

export const VIEW_TYPE_FASTVIZ = "fastviz-view";
export type FastVizFileViewMode = "canvas" | "source";

const SOURCE_VALIDATE_DEBOUNCE_MS = 150;
const LIVE_PREVIEW_DEBOUNCE_MS = 150;

export interface FastVizFileViewOptions {
  parseYaml?: YamlParser;
  stringifyYaml?: YamlStringifier;
  onRequestInspector?: (file: TFile) => void;
}

export async function openFastVizFile(
  app: App,
  file: TFile,
  options?: { split?: boolean },
): Promise<WorkspaceLeaf> {
  const existingLeaves = app.workspace.getLeavesOfType(VIEW_TYPE_FASTVIZ);
  for (const leaf of existingLeaves) {
    const view = leaf.view;
    if (view instanceof FastVizFileView && view.file?.path === file.path) {
      app.workspace.setActiveLeaf(leaf, { focus: true });
      return leaf;
    }
  }
  const leaf = app.workspace.getLeaf(options?.split === true ? "split" : "tab");
  await leaf.openFile(file);
  return leaf;
}

export class FastVizFileView extends TextFileView {
  private readonly resources: ResourceBag;
  private readonly parseYaml: YamlParser;
  private readonly stringifyYaml: YamlStringifier;
  private mode: FastVizFileViewMode = "canvas";
  private host: FastVizRendererHost | null = null;
  private rootEl: HTMLDivElement | null = null;
  private headerTitleEl: HTMLSpanElement | null = null;
  private dirtyBadgeEl: HTMLSpanElement | null = null;
  private modeBtnEl: HTMLButtonElement | null = null;
  private saveBtnEl: HTMLButtonElement | null = null;
  private revertBtnEl: HTMLButtonElement | null = null;
  private canvasContainerEl: HTMLDivElement | null = null;
  private sourceContainerEl: HTMLDivElement | null = null;
  private textareaEl: HTMLTextAreaElement | null = null;
  private statusEl: HTMLDivElement | null = null;
  private savedText = "";
  private draftText = "";
  private validateTimer: number | null = null;
  private livePreviewTimer: number | null = null;
  private unsubscribeSession: (() => void) | null = null;
  private showingLiveDraft = false;

  constructor(
    leaf: WorkspaceLeaf,
    private readonly services: Services,
    private readonly options: FastVizFileViewOptions = {},
  ) {
    super(leaf);
    this.resources = new ResourceBag(services.diagnostics);
    this.parseYaml = options.parseYaml ?? obsidianParseYaml;
    this.stringifyYaml = options.stringifyYaml ?? obsidianStringifyYaml;
  }

  get currentMode(): FastVizFileViewMode {
    return this.mode;
  }

  get isDirty(): boolean {
    return this.draftText !== this.savedText;
  }

  override getViewType(): string {
    return VIEW_TYPE_FASTVIZ;
  }

  override getDisplayText(): string {
    return this.file?.basename ?? getUiStrings().fileView.viewTitle;
  }

  override getIcon(): string {
    return ICON_FASTVIZ_CANVAS;
  }

  override async onOpen(): Promise<void> {
    await Promise.resolve();
    const ui = getUiStrings().fileView;
    const content = this.contentEl;
    content.replaceChildren();

    const root = content.createDiv({ cls: "fastviz-file-view" });
    this.rootEl = root;

    const bar = root.createDiv({ cls: "fastviz-file-view-bar" });
    const meta = bar.createDiv({ cls: "fastviz-file-view-meta" });
    const titleEl = meta.createSpan({ cls: "fastviz-file-view-title", text: this.getDisplayText() });
    this.headerTitleEl = titleEl;

    const dirtyBadge = meta.createSpan({ cls: "fastviz-file-view-dirty", text: ui.dirtyBadge });
    dirtyBadge.hidden = true;
    this.dirtyBadgeEl = dirtyBadge;

    const actions = bar.createDiv({ cls: "fastviz-file-view-actions" });

    const copyEmbedBtn = actions.createEl("button", {
      cls: "fastviz-tool-button",
      text: ui.copyEmbed,
      attr: { type: "button", "aria-label": ui.copyEmbed },
    });
    this.resources.listen(copyEmbedBtn, "click", () => {
      void this.copyEmbedLink();
    });

    const revertBtn = actions.createEl("button", {
      cls: "fastviz-tool-button",
      text: ui.revert,
      attr: { type: "button", "aria-label": ui.revert },
    });
    revertBtn.hidden = true;
    revertBtn.disabled = true;
    this.revertBtnEl = revertBtn;
    this.resources.listen(revertBtn, "click", () => {
      this.revertDraft();
    });

    const saveBtn = actions.createEl("button", {
      cls: "fastviz-tool-button mod-cta",
      text: ui.save,
      attr: { type: "button", "aria-label": ui.save },
    });
    saveBtn.hidden = true;
    saveBtn.disabled = true;
    this.saveBtnEl = saveBtn;
    this.resources.listen(saveBtn, "click", () => {
      void this.saveDraft();
    });

    const modeBtn = actions.createEl("button", {
      cls: "fastviz-tool-button",
      text: ui.sourceMode,
      attr: { type: "button", "aria-label": ui.sourceMode },
    });
    this.modeBtnEl = modeBtn;
    this.resources.listen(modeBtn, "click", () => {
      this.setMode(this.mode === "canvas" ? "source" : "canvas");
    });

    const canvasEl = root.createDiv({ cls: "fastviz-file-view-canvas" });
    this.canvasContainerEl = canvasEl;

    const sourceEl = root.createDiv({ cls: "fastviz-file-view-source" });
    sourceEl.hidden = true;
    this.sourceContainerEl = sourceEl;

    const textarea = sourceEl.createEl("textarea", {
      cls: "fastviz-source-editor",
      attr: {
        spellcheck: "false",
        placeholder: ui.sourcePlaceholder,
        "aria-label": ui.sourceMode,
      },
    });
    this.textareaEl = textarea;

    const statusEl = sourceEl.createDiv({
      cls: "fastviz-source-status",
      attr: { role: "status", "aria-live": "polite" },
    });
    this.statusEl = statusEl;

    this.resources.listen(textarea, "input", () => {
      this.draftText = textarea.value;
      this.syncDirtyUi();
      this.scheduleValidation();
    });

    this.resources.listen(textarea, "keydown", ((event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        void this.saveDraft();
      }
    }) as EventListener);

    this.syncModeUi();
    this.syncDirtyUi();

    if (this.services.editSession !== undefined && this.unsubscribeSession === null) {
      this.unsubscribeSession = this.services.editSession.subscribe((state) => {
        this.handleSessionUpdate(state);
      });
    }
  }

  override getViewData(): string {
    return this.mode === "source" ? this.draftText : this.savedText;
  }

  override setViewData(data: string, clear: boolean): void {
    if (clear) {
      this.cancelValidationTimer();
      this.disposeHost();
      this.mode = "canvas";
    }

    this.data = data;
    this.savedText = data;
    this.draftText = data;

    if (this.headerTitleEl !== null) {
      this.headerTitleEl.textContent = this.getDisplayText();
    }
    if (this.textareaEl !== null) {
      this.textareaEl.value = data;
    }

    this.syncModeUi();
    this.syncDirtyUi();

    if (this.mode === "canvas") {
      this.renderCanvas(data);
    } else {
      this.validateDraftNow();
    }
  }

  override clear(): void {
    this.cancelValidationTimer();
    this.cancelLivePreviewTimer();
    this.showingLiveDraft = false;
    this.disposeHost();
    this.canvasContainerEl?.replaceChildren();
    this.savedText = "";
    this.draftText = "";
    if (this.textareaEl !== null) {
      this.textareaEl.value = "";
    }
    this.syncDirtyUi();
  }

  override async onClose(): Promise<void> {
    await Promise.resolve();
    this.cancelValidationTimer();
    this.cancelLivePreviewTimer();
    if (this.unsubscribeSession !== null) {
      this.unsubscribeSession();
      this.unsubscribeSession = null;
    }
    this.showingLiveDraft = false;
    this.disposeHost();
    this.resources.dispose();
    this.rootEl = null;
    this.headerTitleEl = null;
    this.dirtyBadgeEl = null;
    this.modeBtnEl = null;
    this.saveBtnEl = null;
    this.revertBtnEl = null;
    this.canvasContainerEl = null;
    this.sourceContainerEl = null;
    this.textareaEl = null;
    this.statusEl = null;
  }

  setMode(nextMode: FastVizFileViewMode): void {
    if (this.mode === nextMode) return;
    this.mode = nextMode;
    this.syncModeUi();
    if (nextMode === "source") {
      if (this.textareaEl !== null) {
        this.textareaEl.value = this.draftText;
      }
      this.validateDraftNow();
    } else {
      this.cancelValidationTimer();
      this.renderCanvas(this.draftText);
    }
  }

  revertDraft(): void {
    this.draftText = this.savedText;
    if (this.textareaEl !== null) {
      this.textareaEl.value = this.savedText;
    }
    this.syncDirtyUi();
    if (this.mode === "source") {
      this.validateDraftNow();
    } else {
      this.renderCanvas(this.savedText);
    }
  }

  async saveDraft(): Promise<void> {
    this.data = this.draftText;
    this.savedText = this.draftText;
    await this.save();
    this.syncDirtyUi();
    new Notice(getUiStrings().fileView.saved);
  }

  private async copyEmbedLink(): Promise<void> {
    const ui = getUiStrings().fileView;
    const filePath = this.file?.path;
    if (filePath === undefined || filePath.length === 0) return;
    await copyTextWithNotice(`![[${filePath}]]`, ui.copiedEmbed, ui.copyEmbedFailed);
  }

  private renderCanvas(rawText: string): void {
    const container = this.canvasContainerEl;
    if (container === null) return;
    this.disposeHost();
    container.replaceChildren();
    const currentFile = this.file;
    const host = new FastVizRendererHost({
      containerEl: container,
      app: this.app,
      services: this.services,
      sourcePath: currentFile?.path ?? "",
      mode: "view",
      parseYaml: this.parseYaml,
      stringifyYaml: this.stringifyYaml,
      stableId: currentFile !== null ? `file-view::${currentFile.path}` : undefined,
      onEdit: () => {
        if (this.options.onRequestInspector !== undefined && this.file !== null) {
          this.options.onRequestInspector(this.file);
        } else {
          this.setMode("source");
        }
      },
    });
    this.host = host;
    host.mountRawDocument(rawText);
  }

  private syncModeUi(): void {
    const ui = getUiStrings().fileView;
    const inSource = this.mode === "source";
    if (this.canvasContainerEl !== null) this.canvasContainerEl.hidden = inSource;
    if (this.sourceContainerEl !== null) this.sourceContainerEl.hidden = !inSource;
    if (this.saveBtnEl !== null) this.saveBtnEl.hidden = !inSource;
    if (this.revertBtnEl !== null) this.revertBtnEl.hidden = !inSource;
    if (this.modeBtnEl !== null) {
      const label = inSource ? ui.canvasMode : ui.sourceMode;
      this.modeBtnEl.textContent = label;
      this.modeBtnEl.setAttribute("aria-label", label);
    }
  }

  private syncDirtyUi(): void {
    const dirty = this.isDirty;
    if (this.dirtyBadgeEl !== null) this.dirtyBadgeEl.hidden = !dirty;
    if (this.saveBtnEl !== null) this.saveBtnEl.disabled = !dirty;
    if (this.revertBtnEl !== null) this.revertBtnEl.disabled = !dirty;
    if (this.rootEl !== null) {
      if (dirty) this.rootEl.dataset.dirty = "true";
      else delete this.rootEl.dataset.dirty;
    }
  }

  private scheduleValidation(): void {
    this.cancelValidationTimer();
    this.validateTimer = this.resources.timeout(() => {
      this.validateTimer = null;
      this.validateDraftNow();
    }, SOURCE_VALIDATE_DEBOUNCE_MS);
  }

  private cancelValidationTimer(): void {
    if (this.validateTimer !== null) {
      this.resources.clearTimeout(this.validateTimer);
      this.validateTimer = null;
    }
  }

  private cancelLivePreviewTimer(): void {
    if (this.livePreviewTimer !== null) {
      this.resources.clearTimeout(this.livePreviewTimer);
      this.livePreviewTimer = null;
    }
  }

  private handleSessionUpdate(state: FastVizEditSessionState): void {
    if (state.isDraft || this.file === null || state.filePath !== this.file.path || this.mode !== "canvas") return;
    if (state.dirty) {
      if (state.lastValidDoc === null) return;
      const docToRender = state.lastValidDoc;
      this.cancelLivePreviewTimer();
      this.livePreviewTimer = this.resources.timeout(() => {
        this.livePreviewTimer = null;
        if (this.mode !== "canvas" || this.file?.path !== state.filePath) return;
        this.showingLiveDraft = true;
        if (this.host !== null) {
          this.host.updateDocument(docToRender);
        } else {
          this.renderCanvas(state.draftText);
        }
      }, LIVE_PREVIEW_DEBOUNCE_MS);
      return;
    }

    if (this.showingLiveDraft) {
      this.cancelLivePreviewTimer();
      this.showingLiveDraft = false;
      this.renderCanvas(state.savedText);
    }
  }

  private validateDraftNow(): void {
    const status = this.statusEl;
    if (status === null) return;
    const ui = getUiStrings().fileView;
    try {
      parseFastVizDocument(this.draftText, this.parseYaml);
      status.classList.remove("is-error");
      status.textContent = ui.validYaml;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      status.classList.add("is-error");
      status.textContent = ui.invalidYaml(message);
    }
  }

  private disposeHost(): void {
    const current = this.host;
    this.host = null;
    current?.dispose();
  }
}
