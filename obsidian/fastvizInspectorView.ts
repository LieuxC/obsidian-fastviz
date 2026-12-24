import {
  ItemView,
  Notice,
  TFile,
  parseYaml as obsidianParseYaml,
  stringifyYaml as obsidianStringifyYaml,
  type App,
  type Editor,
  type WorkspaceLeaf,
} from "obsidian";
import {
  serializeFastVizDocument,
  type FastVizDocument,
  type YamlStringifier,
} from "../src/core/config/document";
import type { YamlParser } from "../src/core/config/plot3dConfig";
import {
  FASTVIZ_CATEGORY_STARTERS,
  getFastVizCategoryStarter,
} from "../src/core/config/starters";
import {
  getFastVizTypeDescriptor,
  type FastVizDocumentType,
} from "../src/core/config/templateCatalog";
import { getActiveLocale, getUiStrings, type Locale, type UiStrings } from "../src/core/i18n";
import { ResourceBag } from "../src/core/runtime/resourceBag";
import type {
  FastVizEditSession,
  FastVizEditSessionState,
} from "../src/core/state/editSession";
import { PLOT3D_FINISHES, PLOT_STYLES, type Plot3DFinish, type PlotStyle } from "../src/core/types";
import type { Services } from "../src/main";
import { PLOT_STYLE_SWATCHES } from "../src/render/styles";
import { applyCssProps } from "../src/render/svg/svgUtil";
import type { FastVizSettings } from "../src/settings";
import { ensureFolderExists, insertFastVizEmbedIntoEditor } from "./createFastVizModal";
import { openFastVizFile } from "./fastvizFileView";
import { FastVizFloatingPreview, canMountFloatingPreview } from "./fastvizFloatingPreview";
import { computeGuidedSubtypeKey, renderGuidedSpecSection } from "./fastvizFormBuilders";
import { ICON_FASTVIZ_INSPECTOR } from "./fastvizIcons";
import { buildRenamedFastVizPath, resolveNewFastVizPath } from "./fastvizPath";
import { FastVizRendererHost } from "./fastvizRendererHost";
import { ResultModal } from "./fastvizResultModal";
import { copyTextWithNotice, openOrRevealRightView } from "./fastvizUiHelpers";
import {
  FASTVIZ_TEMPLATE_GALLERY,
  buildSnippetFastVizDocument,
} from "./insertTemplateModal";

export const VIEW_TYPE_FASTVIZ_INSPECTOR = "fastviz-inspector";
export type FastVizInspectorTab = "form" | "source" | "info";
export type UnsavedSwitchChoice = "save" | "discard" | "cancel";
export type SaveConflictChoice = "overwrite" | "reload" | "cancel";

const DRAFT_PREVIEW_DEBOUNCE_MS = 150;
const DRAFT_VIRTUAL_PATH = "draft://new.fastviz";
const NUMERIC_LITERAL_RE = /^\s*[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?\s*$/i;

export interface FastVizTargetNote {
  readonly path: string;
  readonly name: string;
  readonly editor: Editor;
}

export interface FastVizDraftContext {
  readonly sourceNotePath: string;
  readonly targetNoteName?: string;
  readonly editor?: Editor | null;
  readonly resolveTargetNote?: () => FastVizTargetNote | null;
  readonly locale?: Locale;
}

export interface FastVizStartDraftOptions {
  readonly initialType?: FastVizDocumentType;
  readonly sourceNotePath?: string;
  readonly targetNoteName?: string;
  readonly editor?: Editor | null;
  readonly resolveTargetNote?: () => FastVizTargetNote | null;
  readonly locale?: Locale;
}

export interface FastVizBacklinkEntry {
  readonly sourcePath: string;
  readonly count: number;
}

export interface FastVizInspectorViewOptions {
  editSession?: FastVizEditSession;
  onCreateNew?: () => void;
  getSettings?: () => Pick<FastVizSettings, "assetStorageMode" | "assetsFolder">;
  parseYaml?: YamlParser;
  stringifyYaml?: YamlStringifier;
  askUnsavedSwitch?: (fileName: string) => Promise<UnsavedSwitchChoice>;
  askSaveConflict?: (fileName: string) => Promise<SaveConflictChoice>;
  onOpenCanvas?: (file: TFile) => void;
  onOpenNote?: (sourcePath: string) => void;
  onAfterCreate?: (file: TFile) => Promise<void> | void;
}

export function describePlot3DFloorAvailability(
  spec: Record<string, unknown>,
  ui: UiStrings,
): { available: boolean; reason?: string } {
  const hasZ = typeof spec.z === "string" ? spec.z.trim().length > 0 : typeof spec.z === "number";
  const hasSurface = spec.surface !== undefined && spec.surface !== null;
  const hasSurfaces = Array.isArray(spec.surfaces) && spec.surfaces.length > 0;
  const hasParametric = spec.parametric !== undefined && spec.parametric !== null;
  const hasImplicit = spec.implicit !== undefined && spec.implicit !== null;

  if (!hasZ && !hasSurface && !hasSurfaces && !hasParametric && !hasImplicit) {
    return { available: false, reason: ui.toolbar.floorUnavailable["no-surface"] };
  }
  const onlyExplicitZ = hasZ && !hasSurface && !hasSurfaces && !hasParametric && !hasImplicit;
  if (onlyExplicitZ) {
    const isConst = typeof spec.z === "number" || (typeof spec.z === "string" && NUMERIC_LITERAL_RE.test(spec.z));
    if (isConst) {
      return { available: false, reason: ui.toolbar.floorUnavailable["flat-surface"] };
    }
  }
  return { available: true };
}

export function findReferencingNotes(app: App, targetPath: string): FastVizBacklinkEntry[] {
  const resolved = app.metadataCache?.resolvedLinks;
  if (resolved === undefined || resolved === null) return [];
  const entries: FastVizBacklinkEntry[] = [];
  for (const sourcePath of Object.keys(resolved)) {
    const targets = resolved[sourcePath];
    if (targets === undefined || targets === null) continue;
    const count = targets[targetPath];
    if (typeof count === "number" && count > 0) {
      entries.push({ sourcePath, count });
    }
  }
  entries.sort((a, b) => a.sourcePath.localeCompare(b.sourcePath));
  return entries;
}

class InspectorChoiceModal<T extends string> extends ResultModal<T> {
  constructor(
    app: App,
    private readonly titleText: string,
    private readonly bodyText: string,
    private readonly buttons: ReadonlyArray<{ choice: T; label: string; cta?: boolean; warning?: boolean }>,
    cancelChoice: T,
  ) {
    super(app, cancelChoice);
  }

  override onOpen(): void {
    const { contentEl } = this;
    contentEl.replaceChildren();
    contentEl.classList.add("fastviz-confirm-modal");
    contentEl.createEl("h3", { text: this.titleText });
    contentEl.createEl("p", { text: this.bodyText });
    const actions = contentEl.createDiv({ cls: "fastviz-confirm-modal-actions" });
    for (const btn of this.buttons) {
      const cls = ["fastviz-tool-button"];
      if (btn.cta === true) cls.push("mod-cta");
      if (btn.warning === true) cls.push("mod-warning");
      const el = actions.createEl("button", {
        cls: cls.join(" "),
        text: btn.label,
        attr: { type: "button" },
      });
      el.addEventListener("click", () => this.finish(btn.choice));
    }
  }
}

function defaultAskUnsavedSwitch(app: App, fileName: string): Promise<UnsavedSwitchChoice> {
  const ui = getUiStrings().inspector;
  return new InspectorChoiceModal<UnsavedSwitchChoice>(
    app,
    ui.unsavedTitle,
    ui.unsavedBody(fileName),
    [
      { choice: "cancel", label: ui.unsavedCancelBtn },
      { choice: "discard", label: ui.unsavedDiscardBtn, warning: true },
      { choice: "save", label: ui.unsavedSaveBtn, cta: true },
    ],
    "cancel",
  ).wait();
}

function defaultAskSaveConflict(app: App, fileName: string): Promise<SaveConflictChoice> {
  const ui = getUiStrings().inspector;
  return new InspectorChoiceModal<SaveConflictChoice>(
    app,
    ui.conflictTitle,
    ui.conflictBody(fileName),
    [
      { choice: "cancel", label: ui.conflictCancelBtn },
      { choice: "reload", label: ui.conflictReloadBtn },
      { choice: "overwrite", label: ui.conflictOverwriteBtn, warning: true },
    ],
    "cancel",
  ).wait();
}

export async function openFastVizInspector(
  app: App,
  file?: TFile | null,
  options?: { reveal?: boolean },
): Promise<WorkspaceLeaf | null> {
  const leaf = await openOrRevealRightView(app, VIEW_TYPE_FASTVIZ_INSPECTOR, options);
  if (leaf === null) return null;
  const view = leaf.view;
  if (file !== undefined && file !== null && view instanceof FastVizInspectorView) {
    await view.bindFile(file);
  }
  return leaf;
}

export async function openFastVizCreator(
  app: App,
  options?: FastVizStartDraftOptions & { reveal?: boolean },
): Promise<WorkspaceLeaf | null> {
  const leaf = await openOrRevealRightView(app, VIEW_TYPE_FASTVIZ_INSPECTOR, { reveal: options?.reveal });
  if (leaf === null) return null;
  const view = leaf.view;
  if (view instanceof FastVizInspectorView) {
    await view.startDraft(options);
  }
  return leaf;
}

function readBool(spec: Record<string, unknown>, key: string): boolean {
  return spec[key] === true;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function buildPreviewDocument(doc: FastVizDocument, targetHeight: number): FastVizDocument {
  const caps = getFastVizTypeDescriptor(doc.type).envelopeCapabilities;
  const clamped = clamp(targetHeight, caps.minHeight, caps.maxHeight);
  return {
    ...doc,
    height: clamped,
    spec: { ...doc.spec },
  };
}

function getFileDisplayName(file: TFile | null, filePath: string | null): string {
  if (file !== null) return file.name;
  if (filePath === null) return "";
  const idx = filePath.lastIndexOf("/");
  return idx >= 0 ? filePath.slice(idx + 1) : filePath;
}

function getFileBaseName(file: TFile | null, filePath: string | null): string {
  const name = getFileDisplayName(file, filePath);
  return name.replace(/\.fastviz$/i, "");
}

function isEditableElementFocused(target: EventTarget | null): boolean {
  if (target === null || typeof target !== "object") return false;
  const tagName = (target as { tagName?: unknown }).tagName;
  if (typeof tagName !== "string") return false;
  const upper = tagName.toUpperCase();
  return upper === "INPUT" || upper === "TEXTAREA" || upper === "SELECT";
}

function formatErrorLocation(state: FastVizEditSessionState, ui: UiStrings): string {
  const err = state.error;
  if (err === null) return "";
  const parts: string[] = [];
  if (err.line !== undefined || err.column !== undefined) {
    parts.push(ui.errorCard.location(err.line, err.column));
  }
  if (err.field !== undefined && err.field.length > 0) {
    parts.push(err.field);
  }
  return parts.length > 0 ? `${parts.join(" · ")} — ${err.message}` : err.message;
}

export class FastVizInspectorView extends ItemView {
  private readonly resources: ResourceBag;
  private readonly session: FastVizEditSession | null;
  private readonly parseYaml: YamlParser;
  private readonly stringifyYaml: YamlStringifier;
  private tab: FastVizInspectorTab = "form";
  private boundFile: TFile | null = null;
  private draftContext: FastVizDraftContext | null = null;
  private draftFileName = "";
  private draftFileNameTouched = false;
  private draftSelectedPresetId = "";
  private draftPreviewCollapsed = false;
  private draftPreviewTall = false;
  private draftPreviewHost: FastVizRendererHost | null = null;
  private draftPreviewStageEl: HTMLDivElement | null = null;
  private draftPreviewErrorEl: HTMLDivElement | null = null;
  private draftPreviewTimer: number | null = null;
  private floatingPreview: FastVizFloatingPreview | null = null;
  private floatingPreviewHidden = false;
  private floatingModeActive = false;
  private floatingToggleBtnEl: HTMLButtonElement | null = null;
  private draftPathPreviewEl: HTMLDivElement | null = null;
  private draftPathSeq = 0;
  private draftLastPreviewRevision = -1;
  private unsubscribeSession: (() => void) | null = null;
  private renderedKey = "";
  private rootEl: HTMLDivElement | null = null;
  private headerDirtyEl: HTMLSpanElement | null = null;
  private undoBtnEl: HTMLButtonElement | null = null;
  private redoBtnEl: HTMLButtonElement | null = null;
  private saveBtnEl: HTMLButtonElement | null = null;
  private draftOnlyBtnEl: HTMLButtonElement | null = null;
  private draftPreviewTypeEl: HTMLSpanElement | null = null;
  private draftPreviewDotEl: HTMLSpanElement | null = null;
  private revertBtnEl: HTMLButtonElement | null = null;
  private footerDotEl: HTMLSpanElement | null = null;
  private footerTextEl: HTMLSpanElement | null = null;
  private sourceTextareaEl: HTMLTextAreaElement | null = null;
  private sourceStatusEl: HTMLDivElement | null = null;
  private formSyncers: Array<(state: FastVizEditSessionState) => void> = [];

  constructor(
    leaf: WorkspaceLeaf,
    private readonly services: Services,
    private readonly options: FastVizInspectorViewOptions = {},
  ) {
    super(leaf);
    this.resources = new ResourceBag(services.diagnostics);
    this.session = options.editSession ?? services.editSession ?? null;
    this.parseYaml = options.parseYaml ?? obsidianParseYaml;
    this.stringifyYaml = options.stringifyYaml ?? obsidianStringifyYaml;
  }

  get activeTab(): FastVizInspectorTab {
    return this.tab;
  }

  get currentFile(): TFile | null {
    return this.boundFile;
  }

  get isDraftMode(): boolean {
    return this.draftContext !== null && this.session?.state.isDraft === true;
  }

  override getViewType(): string {
    return VIEW_TYPE_FASTVIZ_INSPECTOR;
  }

  override getDisplayText(): string {
    return getUiStrings().inspector.viewTitle;
  }

  override getIcon(): string {
    return ICON_FASTVIZ_INSPECTOR;
  }

  override async onOpen(): Promise<void> {
    await Promise.resolve();
    const root = this.contentEl;
    root.replaceChildren();
    const shell = root.createDiv({ cls: "fastviz-inspector" });
    this.rootEl = shell;

    this.resources.listen(shell, "keydown", ((event: KeyboardEvent) => {
      this.handleKeyDown(event);
    }) as EventListener);

    if (this.session !== null) {
      this.unsubscribeSession = this.session.subscribe((state) => {
        this.onSessionChange(state);
      });
      if (this.boundFile === null && this.session.state.filePath !== null) {
        const candidate = this.app.vault.getAbstractFileByPath(this.session.state.filePath);
        if (candidate instanceof TFile) {
          this.boundFile = candidate;
        }
      }
    }

    this.renderShell();
  }

  override async onClose(): Promise<void> {
    await Promise.resolve();
    this.disposeDraftPreview();
    if (this.unsubscribeSession !== null) {
      this.unsubscribeSession();
      this.unsubscribeSession = null;
    }
    this.resources.dispose();
    this.formSyncers = [];
    this.rootEl = null;
    this.headerDirtyEl = null;
    this.undoBtnEl = null;
    this.redoBtnEl = null;
    this.saveBtnEl = null;
    this.draftOnlyBtnEl = null;
    this.draftPreviewTypeEl = null;
    this.draftPreviewDotEl = null;
    this.revertBtnEl = null;
    this.footerDotEl = null;
    this.footerTextEl = null;
    this.sourceTextareaEl = null;
    this.sourceStatusEl = null;
    this.draftPreviewStageEl = null;
    this.draftPreviewErrorEl = null;
    this.draftPathPreviewEl = null;
  }

  setTab(nextTab: FastVizInspectorTab): void {
    if (this.isDraftMode && nextTab === "info") return;
    if (this.tab === nextTab) return;
    this.tab = nextTab;
    this.renderShell();
  }

  async startDraft(options?: FastVizStartDraftOptions): Promise<boolean> {
    if (this.session === null) return false;
    const state = this.session.state;
    if (!state.isDraft && state.filePath !== null && state.dirty) {
      const currentName = getFileDisplayName(this.boundFile, state.filePath);
      const ask = this.options.askUnsavedSwitch ?? ((name) => defaultAskUnsavedSwitch(this.app, name));
      const choice = await ask(currentName);
      if (choice === "cancel") return false;
      if (choice === "save") {
        const saved = await this.saveCurrent();
        if (!saved || this.session.state.dirty) return false;
      }
    }

    const locale = options?.locale ?? getActiveLocale();
    const initialType = options?.initialType ?? "plot3d";
    const starter = getFastVizCategoryStarter(initialType);
    const doc = starter.createDocument(locale);
    const serialized = serializeFastVizDocument(doc, this.stringifyYaml);

    this.disposeDraftPreview();
    this.boundFile = null;
    this.draftContext = {
      sourceNotePath: options?.sourceNotePath ?? "",
      targetNoteName: options?.targetNoteName,
      editor: options?.editor ?? null,
      resolveTargetNote: options?.resolveTargetNote,
      locale,
    };
    this.draftFileName = starter.defaultFileName;
    this.draftFileNameTouched = false;
    this.draftSelectedPresetId = "";
    this.draftPreviewCollapsed = false;
    this.tab = "form";
    this.draftLastPreviewRevision = -1;

    this.session.openDraft(serialized, DRAFT_VIRTUAL_PATH);
    this.renderShell();
    return true;
  }

  cancelDraft(): void {
    if (!this.isDraftMode) return;
    this.disposeDraftPreview();
    this.draftContext = null;
    this.draftSelectedPresetId = "";
    this.draftFileName = "";
    this.draftFileNameTouched = false;
    this.draftLastPreviewRevision = -1;
    this.session?.close();
    this.renderShell();
  }

  async bindFile(file: TFile, options?: { force?: boolean }): Promise<boolean> {
    if (this.session === null) return false;
    const state = this.session.state;

    if (!state.isDraft && this.boundFile?.path === file.path && state.filePath === file.path) {
      this.renderShell();
      return true;
    }

    if (options?.force !== true && !state.isDraft && state.filePath !== null && state.filePath !== file.path && state.dirty) {
      const currentName = getFileDisplayName(this.boundFile, state.filePath);
      const ask = this.options.askUnsavedSwitch ?? ((name) => defaultAskUnsavedSwitch(this.app, name));
      const choice = await ask(currentName);
      if (choice === "cancel") return false;
      if (choice === "save") {
        const saved = await this.saveCurrent();
        if (!saved || this.session.state.dirty) return false;
      }
    }

    const diskText = await this.app.vault.read(file);
    this.disposeDraftPreview();
    this.draftContext = null;
    this.draftSelectedPresetId = "";
    this.draftLastPreviewRevision = -1;
    this.boundFile = file;
    this.session.open(file.path, diskText);
    this.renderShell();
    return true;
  }

  async saveCurrent(): Promise<boolean> {
    if (this.session === null) return false;
    if (this.isDraftMode) {
      return this.commitDraft();
    }
    if (this.boundFile === null) return false;
    const state = this.session.state;
    if (state.filePath !== this.boundFile.path || state.error !== null) return false;

    const diskText = await this.app.vault.read(this.boundFile);
    if (diskText !== state.savedText) {
      const ask = this.options.askSaveConflict ?? ((name) => defaultAskSaveConflict(this.app, name));
      const choice = await ask(this.boundFile.name);
      if (choice === "cancel") return false;
      if (choice === "reload") {
        this.session.open(this.boundFile.path, diskText);
        return false;
      }
    }

    const nextText = this.session.state.draftText;
    await this.app.vault.modify(this.boundFile, nextText);
    this.session.markSaved(nextText);
    new Notice(getUiStrings().inspector.savedNotice);
    return true;
  }

  async commitDraft(options?: { insert?: boolean }): Promise<boolean> {
    if (this.session === null || this.draftContext === null) return false;
    const state = this.session.state;
    if (!state.isDraft || state.error !== null || state.draftDoc === null) return false;
    const ins = getUiStrings().inspector;
    const settings = this.options.getSettings?.() ?? { assetStorageMode: "folder" as const, assetsFolder: "FastViz" };
    const docType = state.draftDoc.type;
    const fallbackName = getFastVizCategoryStarter(docType).defaultFileName;
    const desiredName = this.draftFileName.trim().length > 0 ? this.draftFileName.trim() : fallbackName;
    const targetNote = this.resolveCurrentDraftTarget();
    const sourceNotePath = targetNote?.path ?? this.draftContext.sourceNotePath;

    try {
      const targetPath = await resolveNewFastVizPath(
        this.app,
        sourceNotePath,
        desiredName,
        settings,
      );
      const slashIdx = targetPath.lastIndexOf("/");
      if (slashIdx > 0) {
        await ensureFolderExists(this.app, targetPath.slice(0, slashIdx));
      }
      const text = state.draftText;
      const file = await this.app.vault.create(targetPath, text);
      if (options?.insert !== false) {
        const editor = this.draftContext.editor ?? targetNote?.editor ?? null;
        if (editor !== null) {
          insertFastVizEmbedIntoEditor(editor, file.path);
        }
      }

      this.disposeDraftPreview();
      this.draftContext = null;
      this.draftSelectedPresetId = "";
      this.draftLastPreviewRevision = -1;
      this.boundFile = file;
      this.session.open(file.path, text);
      new Notice(ins.draftCreatedNotice(file.path));
      if (this.options.onAfterCreate !== undefined) {
        await this.options.onAfterCreate(file);
      }
      this.renderShell();
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      new Notice(ins.draftCreateFailed(message));
      return false;
    }
  }

  private handleKeyDown(event: KeyboardEvent): void {
    if (this.session === null) return;
    if (!(event.metaKey || event.ctrlKey)) return;
    const key = event.key.toLowerCase();
    if (key === "s") {
      event.preventDefault();
      void this.saveCurrent();
      return;
    }
    if (isEditableElementFocused(event.target)) return;
    if (key === "z") {
      event.preventDefault();
      if (event.shiftKey) this.session.redo();
      else this.session.undo();
    } else if (key === "y") {
      event.preventDefault();
      this.session.redo();
    }
  }

  private onSessionChange(state: FastVizEditSessionState): void {
    if (this.rootEl === null) return;
    const nextKey = this.computeRenderKey(state);
    if (nextKey !== this.renderedKey) {
      this.renderShell();
      return;
    }
    this.syncDynamicState(state);
  }

  private computeRenderKey(state: FastVizEditSessionState): string {
    if (state.filePath === null) return "empty";
    const doc = state.draftDoc ?? state.lastValidDoc;
    const docType = doc?.type ?? "invalid";
    const subtypeKey = this.tab === "form" ? computeGuidedSubtypeKey(doc) : "";
    const mode = state.isDraft && this.draftContext !== null ? "draft" : "file";
    const previewFlags = mode === "draft"
      ? `|${this.floatingModeActive ? "f" : "i"}|${this.draftPreviewCollapsed ? "c" : "o"}|${this.draftPreviewTall ? "t" : "s"}`
      : "";
    return `${mode}|${state.filePath}|${this.tab}|${docType}|${subtypeKey}${previewFlags}`;
  }

  private renderShell(): void {
    const shell = this.rootEl;
    if (shell === null) return;
    const state = this.session?.state ?? null;
    const isDraft = state !== null && state.isDraft && this.draftContext !== null;
    if (isDraft && this.tab === "info") {
      this.tab = "form";
    }
    this.renderedKey = state !== null ? this.computeRenderKey(state) : "empty";
    this.formSyncers = [];
    this.headerDirtyEl = null;
    this.undoBtnEl = null;
    this.redoBtnEl = null;
    this.saveBtnEl = null;
    this.draftOnlyBtnEl = null;
    this.draftPreviewTypeEl = null;
    this.draftPreviewDotEl = null;
    this.revertBtnEl = null;
    this.footerDotEl = null;
    this.footerTextEl = null;
    this.sourceTextareaEl = null;
    this.sourceStatusEl = null;
    this.draftPreviewStageEl = null;
    this.draftPreviewErrorEl = null;
    this.floatingToggleBtnEl = null;
    this.draftPathPreviewEl = null;
    if (!isDraft) {
      this.floatingModeActive = false;
      this.disposeDraftPreview();
    } else {
      this.disposeDraftPreviewHostOnly();
    }
    shell.replaceChildren();

    if (state === null || state.filePath === null) {
      this.renderEmptyState(shell);
      return;
    }

    const ui = getUiStrings();
    const doc = state.draftDoc ?? state.lastValidDoc;

    if (isDraft) {
      const useFloating = canMountFloatingPreview(shell, this.services.isMobile === true);
      this.floatingModeActive = useFloating;
      this.renderedKey = this.computeRenderKey(state);
      this.renderDraftHeader(shell, ui, useFloating);
      if (useFloating) {
        this.ensureFloatingPreview(state);
      } else {
        this.disposeFloatingPreview();
        this.renderDraftPreviewPanel(shell, state, ui);
      }
      const body = shell.createDiv({ cls: "fastviz-inspector-body" });
      this.renderDraftStarterControls(body, doc, ui);
      if (this.tab === "form") {
        this.renderFormTab(body, doc, ui);
      } else {
        this.renderSourceTab(body, state, ui);
      }
      this.renderDraftFooter(shell, ui);
      this.syncDynamicState(state);
      return;
    }

    this.renderHeader(shell, state, doc, ui);

    const body = shell.createDiv({ cls: "fastviz-inspector-body" });
    if (this.tab === "form") {
      this.renderFormTab(body, doc, ui);
    } else if (this.tab === "source") {
      this.renderSourceTab(body, state, ui);
    } else {
      this.renderInfoTab(body, state, ui);
    }

    this.renderFooter(shell, ui);
    this.syncDynamicState(state);
  }

  private renderEmptyState(shell: HTMLDivElement): void {
    const ui = getUiStrings().inspector;
    const card = shell.createDiv({ cls: "fastviz-inspector-empty" });
    card.createDiv({ cls: "fastviz-inspector-empty-title", text: ui.emptyTitle });
    card.createDiv({ cls: "fastviz-inspector-empty-desc", text: ui.emptyDesc });
    if (this.options.onCreateNew !== undefined) {
      const btn = card.createEl("button", {
        cls: "fastviz-tool-button mod-cta",
        text: ui.emptyCreateBtn,
        attr: { type: "button" },
      });
      btn.addEventListener("click", () => this.options.onCreateNew?.());
    }
  }

  private renderHeader(
    shell: HTMLDivElement,
    state: FastVizEditSessionState,
    doc: FastVizDocument | null,
    ui: UiStrings,
  ): void {
    const ins = ui.inspector;
    const header = shell.createDiv({ cls: "fastviz-inspector-header" });
    const topRow = header.createDiv({ cls: "fastviz-inspector-title-row" });
    const titleGroup = topRow.createDiv({ cls: "fastviz-inspector-title-group" });

    const docType = doc?.type ?? "yaml";
    titleGroup.createSpan({
      cls: "fastviz-inspector-type-pill",
      text: docType.toUpperCase(),
      attr: { "data-fv-type": docType },
    });

    titleGroup.createSpan({
      cls: "fastviz-inspector-filename",
      text: getFileDisplayName(this.boundFile, state.filePath),
    });

    const dirtyDot = titleGroup.createSpan({
      cls: "fastviz-inspector-dirty-dot",
      attr: { "aria-label": ins.statusDirty },
    });
    dirtyDot.hidden = !state.dirty;
    this.headerDirtyEl = dirtyDot;

    const actions = topRow.createDiv({ cls: "fastviz-inspector-header-actions" });

    const undoBtn = actions.createEl("button", {
      cls: "fastviz-inspector-icon-btn",
      text: "↶",
      attr: { type: "button", "aria-label": ins.undoAria, title: ins.undoAria },
    });
    undoBtn.addEventListener("click", () => this.session?.undo());
    this.undoBtnEl = undoBtn;

    const redoBtn = actions.createEl("button", {
      cls: "fastviz-inspector-icon-btn",
      text: "↷",
      attr: { type: "button", "aria-label": ins.redoAria, title: ins.redoAria },
    });
    redoBtn.addEventListener("click", () => this.session?.redo());
    this.redoBtnEl = redoBtn;

    const openBtn = actions.createEl("button", {
      cls: "fastviz-inspector-icon-btn",
      text: "↗",
      attr: { type: "button", "aria-label": ins.openCanvasBtn, title: ins.openCanvasBtn },
    });
    openBtn.addEventListener("click", () => this.openCanvas());

    if (state.filePath !== null) {
      header.createDiv({
        cls: "fastviz-inspector-path",
        text: state.filePath,
        attr: { title: state.filePath },
      });
    }

    const tabs = header.createDiv({
      cls: "fastviz-segmented",
      attr: { role: "tablist" },
    });
    const tabDefs: ReadonlyArray<{ id: FastVizInspectorTab; label: string }> = [
      { id: "form", label: ins.tabForm },
      { id: "source", label: ins.tabSource },
      { id: "info", label: ins.tabInfo },
    ];
    for (const def of tabDefs) {
      const btn = tabs.createEl("button", {
        cls: `fastviz-segmented-btn${this.tab === def.id ? " is-active" : ""}`,
        text: def.label,
        attr: {
          type: "button",
          role: "tab",
          "aria-selected": this.tab === def.id ? "true" : "false",
          "data-tab": def.id,
        },
      });
      btn.addEventListener("click", () => this.setTab(def.id));
    }
  }

  private renderFormTab(body: HTMLDivElement, doc: FastVizDocument | null, ui: UiStrings): void {
    const ins = ui.inspector;
    if (doc === null) {
      const errCard = body.createDiv({ cls: "fastviz-inspector-card" });
      errCard.createDiv({ cls: "fastviz-inspector-error-banner", text: ins.statusError });
      const btn = errCard.createEl("button", {
        cls: "fastviz-tool-button",
        text: ins.tabSource,
        attr: { type: "button" },
      });
      btn.addEventListener("click", () => this.setTab("source"));
      return;
    }

    const desc = getFastVizTypeDescriptor(doc.type);
    const caps = desc.envelopeCapabilities;

    this.renderBasicsCard(body, caps, ui);
    if (caps.supportsStyle) {
      this.renderAppearanceCard(body, doc.type, ui);
    }
    this.renderQuickSpecCard(body, doc, ui);
  }

  private renderBasicsCard(
    body: HTMLDivElement,
    caps: { supportsTitle: boolean; supportsAutoHeight: boolean; minHeight: number; maxHeight: number },
    ui: UiStrings,
  ): void {
    const ins = ui.inspector;
    const card = body.createDiv({ cls: "fastviz-inspector-card" });
    card.createDiv({ cls: "fastviz-inspector-section-title", text: ins.sectionBasics });

    if (caps.supportsTitle) {
      const row = card.createDiv({ cls: "fastviz-inspector-field" });
      row.createSpan({ cls: "fastviz-inspector-label", text: ins.fieldTitle });
      const input = row.createEl("input", {
        cls: "fastviz-inspector-input",
        attr: { type: "text", placeholder: ins.fieldTitlePlaceholder },
      });
      input.addEventListener("input", () => {
        const val = input.value.trim();
        this.session?.patchDocument((draft) => {
          if (val.length === 0) delete draft.title;
          else draft.title = val;
        });
      });
      this.formSyncers.push((state) => {
        const current = (state.draftDoc ?? state.lastValidDoc)?.title ?? "";
        if (input.value !== current) input.value = current;
      });
    }

    // Height slider + number input + optional Auto pill
    const hRow = card.createDiv({ cls: "fastviz-inspector-field" });
    const hHead = hRow.createDiv({ cls: "fastviz-inspector-field-head" });
    hHead.createSpan({ cls: "fastviz-inspector-label", text: ins.fieldHeight });

    let autoBtn: HTMLButtonElement | null = null;
    if (caps.supportsAutoHeight) {
      autoBtn = hHead.createEl("button", {
        cls: "fastviz-toggle-pill",
        text: ins.fieldHeightAuto,
        attr: { type: "button", "aria-pressed": "false" },
      });
      autoBtn.addEventListener("click", () => {
        this.session?.patchDocument((draft) => {
          if (draft.height === "auto") draft.height = Math.round((caps.minHeight + caps.maxHeight) / 4);
          else draft.height = "auto";
        });
      });
    }

    const hControls = hRow.createDiv({ cls: "fastviz-inspector-range-row" });
    const slider = hControls.createEl("input", {
      cls: "fastviz-inspector-slider",
      attr: {
        type: "range",
        min: String(caps.minHeight),
        max: String(caps.maxHeight),
        step: "10",
      },
    });
    const numInput = hControls.createEl("input", {
      cls: "fastviz-inspector-number",
      attr: {
        type: "number",
        min: String(caps.minHeight),
        max: String(caps.maxHeight),
        step: "10",
      },
    });

    const commitHeight = (raw: string): void => {
      const parsed = Number.parseInt(raw, 10);
      if (!Number.isFinite(parsed)) return;
      const clamped = clamp(parsed, caps.minHeight, caps.maxHeight);
      this.session?.patchDocument((draft) => {
        draft.height = clamped;
      });
    };
    slider.addEventListener("input", () => commitHeight(slider.value));
    numInput.addEventListener("change", () => commitHeight(numInput.value));

    this.formSyncers.push((state) => {
      const h = (state.draftDoc ?? state.lastValidDoc)?.height;
      const isAuto = h === "auto";
      const numeric = typeof h === "number" ? h : 420;
      const clamped = clamp(numeric, caps.minHeight, caps.maxHeight);
      slider.disabled = isAuto;
      numInput.disabled = isAuto;
      slider.value = String(clamped);
      numInput.value = isAuto ? "" : (typeof h === "number" ? String(h) : "");
      if (autoBtn !== null) {
        autoBtn.classList.toggle("is-active", isAuto);
        autoBtn.setAttribute("aria-pressed", isAuto ? "true" : "false");
      }
    });

    // Interactive tag chips
    const tagRow = card.createDiv({ cls: "fastviz-inspector-field" });
    tagRow.createSpan({ cls: "fastviz-inspector-label", text: ins.fieldTags });
    const chipWrap = tagRow.createDiv({ cls: "fastviz-tag-chips" });
    const tagInput = tagRow.createEl("input", {
      cls: "fastviz-inspector-input",
      attr: { type: "text", placeholder: ins.fieldTagsPlaceholder },
    });

    const addTagsFromInput = (): void => {
      const additions = tagInput.value
        .split(",")
        .map((t) => t.trim())
        .filter((t) => t.length > 0);
      tagInput.value = "";
      if (additions.length === 0) return;
      this.session?.patchDocument((draft) => {
        const next = new Set(draft.tags ?? []);
        for (const item of additions) next.add(item);
        draft.tags = [...next];
      });
    };

    tagInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === ",") {
        event.preventDefault();
        addTagsFromInput();
      } else if (event.key === "Backspace" && tagInput.value.length === 0) {
        this.session?.patchDocument((draft) => {
          const list = draft.tags ?? [];
          if (list.length === 0) return;
          const next = list.slice(0, -1);
          if (next.length === 0) delete draft.tags;
          else draft.tags = next;
        });
      }
    });

    let lastRenderedTags = "";
    this.formSyncers.push((state) => {
      const tags = (state.draftDoc ?? state.lastValidDoc)?.tags ?? [];
      const key = tags.join("\0");
      if (key === lastRenderedTags) return;
      lastRenderedTags = key;
      chipWrap.replaceChildren();
      for (const tag of tags) {
        const chip = chipWrap.createSpan({ cls: "fastviz-tag-chip" });
        chip.createSpan({ text: tag });
        const rm = chip.createEl("button", {
          cls: "fastviz-tag-chip-remove",
          text: "×",
          attr: { type: "button", "aria-label": ins.tagRemoveAria(tag) },
        });
        rm.addEventListener("click", () => {
          this.session?.patchDocument((draft) => {
            const next = (draft.tags ?? []).filter((t) => t !== tag);
            if (next.length === 0) delete draft.tags;
            else draft.tags = next;
          });
        });
      }
    });
  }

  private renderAppearanceCard(body: HTMLDivElement, docType: FastVizDocumentType, ui: UiStrings): void {
    const ins = ui.inspector;
    const card = body.createDiv({ cls: "fastviz-inspector-card" });
    card.createDiv({ cls: "fastviz-inspector-section-title", text: ins.sectionAppearance });

    // Palette swatch cards
    const styleField = card.createDiv({ cls: "fastviz-inspector-field" });
    styleField.createSpan({ cls: "fastviz-inspector-label", text: ins.fieldStyle });
    const swatchGrid = styleField.createDiv({ cls: "fastviz-swatch-grid" });
    const swatchButtons = new Map<PlotStyle, HTMLButtonElement>();
    for (const styleId of PLOT_STYLES) {
      const btn = swatchGrid.createEl("button", {
        cls: "fastviz-swatch-card",
        attr: { type: "button", "data-style": styleId, "aria-pressed": "false" },
      });
      const dot = btn.createSpan({ cls: "fastviz-swatch-dot" });
      applyCssProps(dot, { "--fv-swatch-color": PLOT_STYLE_SWATCHES[styleId] });
      btn.createSpan({ cls: "fastviz-swatch-label", text: ui.styles[styleId] });
      btn.addEventListener("click", () => {
        this.session?.patchDocument((draft) => {
          draft.style = styleId;
        });
      });
      swatchButtons.set(styleId, btn);
    }

    this.formSyncers.push((state) => {
      const activeStyle = (state.draftDoc ?? state.lastValidDoc)?.style;
      for (const [styleId, btn] of swatchButtons) {
        const active = activeStyle === styleId;
        btn.classList.toggle("is-active", active);
        btn.setAttribute("aria-pressed", active ? "true" : "false");
      }
    });

    if (docType !== "plot3d") return;

    // 3D Finish 2-col card grid
    const finishField = card.createDiv({ cls: "fastviz-inspector-field" });
    finishField.createSpan({ cls: "fastviz-inspector-label", text: ins.fieldFinish });
    const finishGrid = finishField.createDiv({ cls: "fastviz-finish-grid" });
    const finishButtons = new Map<Plot3DFinish, HTMLButtonElement>();
    for (const finishId of PLOT3D_FINISHES) {
      const btn = finishGrid.createEl("button", {
        cls: "fastviz-finish-card",
        attr: {
          type: "button",
          "data-finish": finishId,
          "aria-pressed": "false",
          title: ui.finishDescriptions[finishId],
        },
      });
      btn.createSpan({ cls: "fastviz-finish-name", text: ui.finishes[finishId] });
      btn.createSpan({ cls: "fastviz-finish-desc", text: ui.finishDescriptions[finishId] });
      btn.addEventListener("click", () => {
        this.session?.patchDocument((draft) => {
          draft.spec.finish = finishId;
        });
      });
      finishButtons.set(finishId, btn);
    }

    // 3D Aid pills
    const aidRow = card.createDiv({ cls: "fastviz-toggle-row" });
    const aidDefs: ReadonlyArray<{ key: "contours" | "floorProjection" | "wireframe"; label: string }> = [
      { key: "contours", label: ins.fieldContours },
      { key: "floorProjection", label: ins.fieldFloorProjection },
      { key: "wireframe", label: ins.fieldWireframe },
    ];
    const aidButtons = aidDefs.map((def) => {
      const btn = aidRow.createEl("button", {
        cls: "fastviz-toggle-pill",
        text: def.label,
        attr: { type: "button", "aria-pressed": "false", "data-aid": def.key },
      });
      btn.addEventListener("click", () => {
        if (btn.disabled) return;
        this.session?.patchDocument((draft) => {
          draft.spec[def.key] = draft.spec[def.key] !== true;
        });
      });
      return { key: def.key, btn };
    });
    const floorHintEl = card.createDiv({ cls: "fastviz-inspector-hint fastviz-floor-hint" });
    floorHintEl.hidden = true;

    this.formSyncers.push((state) => {
      const spec = (state.draftDoc ?? state.lastValidDoc)?.spec ?? {};
      const activeFinish = typeof spec.finish === "string" ? spec.finish : "standard";
      for (const [finishId, btn] of finishButtons) {
        const active = activeFinish === finishId;
        btn.classList.toggle("is-active", active);
        btn.setAttribute("aria-pressed", active ? "true" : "false");
      }
      const floorAvailability = describePlot3DFloorAvailability(spec, ui);
      for (const { key, btn } of aidButtons) {
        const on = readBool(spec, key);
        const disabled = key === "floorProjection" && !floorAvailability.available;
        btn.disabled = disabled;
        btn.setAttribute("aria-disabled", disabled ? "true" : "false");
        btn.classList.toggle("is-disabled", disabled);
        btn.classList.toggle("is-active", on && !disabled);
        btn.setAttribute("aria-pressed", on && !disabled ? "true" : "false");
        if (key === "floorProjection") {
          btn.title = disabled && floorAvailability.reason !== undefined
            ? floorAvailability.reason
            : ui.toolbar.floorProjectionAria;
        }
      }
      if (!floorAvailability.available && floorAvailability.reason !== undefined) {
        floorHintEl.hidden = false;
        floorHintEl.textContent = floorAvailability.reason;
      } else {
        floorHintEl.hidden = true;
        floorHintEl.textContent = "";
      }
    });
  }

  private renderQuickSpecCard(body: HTMLDivElement, doc: FastVizDocument, ui: UiStrings): void {
    const ins = ui.inspector;
    const card = body.createDiv({ cls: "fastviz-inspector-card" });
    card.createDiv({ cls: "fastviz-inspector-section-title", text: ins.sectionQuickSpec });

    renderGuidedSpecSection({
      card,
      app: this.app,
      doc,
      session: this.session,
      ui,
      locale: this.draftContext?.locale ?? getActiveLocale(),
      registerSync: (fn) => this.formSyncers.push(fn),
      switchToSource: () => this.setTab("source"),
      rebuild: () => this.renderShell(),
    });

    card.createDiv({ cls: "fastviz-inspector-hint", text: ins.advancedHint });
  }

  private renderSourceTab(body: HTMLDivElement, state: FastVizEditSessionState, ui: UiStrings): void {
    const ins = ui.inspector;
    const card = body.createDiv({ cls: "fastviz-inspector-card fastviz-inspector-source-card" });
    const textarea = card.createEl("textarea", {
      cls: "fastviz-source-editor fastviz-inspector-source",
      attr: {
        spellcheck: "false",
        placeholder: ins.sourcePlaceholder,
        "aria-label": ins.tabSource,
      },
    });
    textarea.value = state.draftText;
    textarea.addEventListener("input", () => {
      this.session?.updateSourceText(textarea.value);
    });
    this.sourceTextareaEl = textarea;

    const statusEl = card.createDiv({
      cls: "fastviz-source-status",
      attr: { role: "status", "aria-live": "polite" },
    });
    this.sourceStatusEl = statusEl;
  }

  private renderInfoTab(body: HTMLDivElement, state: FastVizEditSessionState, ui: UiStrings): void {
    const ins = ui.inspector;
    const filePath = state.filePath ?? "";

    const actionsCard = body.createDiv({ cls: "fastviz-inspector-card" });
    actionsCard.createDiv({ cls: "fastviz-inspector-section-title", text: ins.sectionFile });

    const btnRow = actionsCard.createDiv({ cls: "fastviz-toggle-row" });
    const copyPlainBtn = btnRow.createEl("button", {
      cls: "fastviz-tool-button",
      text: ins.copyEmbed,
      attr: { type: "button" },
    });
    copyPlainBtn.addEventListener("click", () => {
      void this.copyText(`![[${filePath}]]`);
    });

    const copyWidthBtn = btnRow.createEl("button", {
      cls: "fastviz-tool-button",
      text: ins.copyEmbedWidth,
      attr: { type: "button" },
    });
    copyWidthBtn.addEventListener("click", () => {
      void this.copyText(`![[${filePath}|600]]`);
    });

    const openBtn = btnRow.createEl("button", {
      cls: "fastviz-tool-button",
      text: ins.openCanvasBtn,
      attr: { type: "button" },
    });
    openBtn.addEventListener("click", () => this.openCanvas());

    const renameField = actionsCard.createDiv({ cls: "fastviz-inspector-field" });
    renameField.createSpan({ cls: "fastviz-inspector-label", text: ins.renameLabel });
    const renameRow = renameField.createDiv({ cls: "fastviz-rename-row" });
    const renameInput = renameRow.createEl("input", {
      cls: "fastviz-inspector-input",
      attr: { type: "text" },
    });
    renameInput.value = getFileBaseName(this.boundFile, filePath);
    const renameBtn = renameRow.createEl("button", {
      cls: "fastviz-tool-button",
      text: ins.renameBtn,
      attr: { type: "button" },
    });
    renameBtn.addEventListener("click", () => {
      void this.renameBoundFile(renameInput.value);
    });

    // Backlinks card
    const refsCard = body.createDiv({ cls: "fastviz-inspector-card" });
    refsCard.createDiv({ cls: "fastviz-inspector-section-title", text: ins.sectionBacklinks });
    const backlinks = findReferencingNotes(this.app, filePath);
    if (backlinks.length === 0) {
      refsCard.createDiv({ cls: "fastviz-inspector-hint", text: ins.noBacklinks });
      return;
    }

    const list = refsCard.createDiv({ cls: "fastviz-backlink-list" });
    for (const entry of backlinks) {
      const item = list.createEl("button", {
        cls: "fastviz-backlink-item",
        attr: { type: "button", title: entry.sourcePath },
      });
      item.createSpan({ cls: "fastviz-backlink-path", text: entry.sourcePath });
      item.createSpan({ cls: "fastviz-backlink-count", text: ins.backlinkCount(entry.count) });
      item.addEventListener("click", () => {
        if (this.options.onOpenNote !== undefined) {
          this.options.onOpenNote(entry.sourcePath);
          return;
        }
        void this.app.workspace.openLinkText(entry.sourcePath, "", false);
      });
    }
  }

  private renderFooter(shell: HTMLDivElement, ui: UiStrings): void {
    const ins = ui.inspector;
    const footer = shell.createDiv({ cls: "fastviz-inspector-footer" });
    const statusWrap = footer.createDiv({ cls: "fastviz-inspector-status" });
    const dot = statusWrap.createSpan({ cls: "fastviz-inspector-status-dot" });
    const text = statusWrap.createSpan({ cls: "fastviz-inspector-status-text" });
    this.footerDotEl = dot;
    this.footerTextEl = text;

    const actions = footer.createDiv({ cls: "fastviz-inspector-footer-actions" });
    const revertBtn = actions.createEl("button", {
      cls: "fastviz-tool-button",
      text: ins.revertBtn,
      attr: { type: "button" },
    });
    revertBtn.addEventListener("click", () => this.session?.revert());
    this.revertBtnEl = revertBtn;

    const saveBtn = actions.createEl("button", {
      cls: "fastviz-tool-button mod-cta",
      text: ins.saveBtn,
      attr: { type: "button" },
    });
    saveBtn.addEventListener("click", () => {
      void this.saveCurrent();
    });
    this.saveBtnEl = saveBtn;
  }

  private syncDynamicState(state: FastVizEditSessionState): void {
    const ui = getUiStrings();
    const ins = ui.inspector;

    if (this.headerDirtyEl !== null) this.headerDirtyEl.hidden = !state.dirty;
    if (this.undoBtnEl !== null) this.undoBtnEl.disabled = !state.canUndo;
    if (this.redoBtnEl !== null) this.redoBtnEl.disabled = !state.canRedo;
    if (this.revertBtnEl !== null) this.revertBtnEl.disabled = !state.dirty;
    const draftInvalid = state.error !== null || state.draftDoc === null;
    if (this.saveBtnEl !== null) {
      this.saveBtnEl.disabled = state.isDraft ? draftInvalid : (!state.dirty || state.error !== null);
    }
    if (this.draftOnlyBtnEl !== null) {
      this.draftOnlyBtnEl.disabled = draftInvalid;
    }
    if (this.draftPreviewDotEl !== null) {
      this.draftPreviewDotEl.classList.toggle("is-error", state.error !== null);
    }
    if (this.draftPreviewTypeEl !== null) {
      const docType = (state.draftDoc ?? state.lastValidDoc)?.type;
      if (docType !== undefined) {
        this.draftPreviewTypeEl.textContent = docType.toUpperCase();
        this.draftPreviewTypeEl.setAttribute("data-fv-type", docType);
      }
    }

    if (this.footerDotEl !== null && this.footerTextEl !== null) {
      this.footerDotEl.classList.toggle("is-error", state.error !== null);
      this.footerDotEl.classList.toggle("is-dirty", state.error === null && state.dirty);
      if (state.error !== null) this.footerTextEl.textContent = ins.statusError;
      else if (state.dirty) this.footerTextEl.textContent = ins.statusDirty;
      else this.footerTextEl.textContent = ins.statusSaved;
    }

    if (this.sourceTextareaEl !== null && this.sourceTextareaEl.value !== state.draftText) {
      this.sourceTextareaEl.value = state.draftText;
    }
    if (this.sourceStatusEl !== null) {
      if (state.error !== null) {
        this.sourceStatusEl.classList.add("is-error");
        this.sourceStatusEl.textContent = formatErrorLocation(state, ui);
      } else {
        this.sourceStatusEl.classList.remove("is-error");
        this.sourceStatusEl.textContent = ins.sourceValid;
      }
    }

    if (state.isDraft && this.draftContext !== null) {
      this.scheduleDraftPreviewUpdate(state, ui);
    }

    for (const sync of this.formSyncers) sync(state);
  }

  private renderDraftHeader(shell: HTMLDivElement, ui: UiStrings, showFloatingToggle = false): void {
    const ins = ui.inspector;
    const header = shell.createDiv({ cls: "fastviz-inspector-header" });
    const topRow = header.createDiv({ cls: "fastviz-inspector-title-row" });
    const titleGroup = topRow.createDiv({ cls: "fastviz-inspector-title-group" });
    titleGroup.createSpan({
      cls: "fastviz-inspector-type-pill",
      text: ins.draftBadge,
      attr: { "data-fv-type": "new" },
    });
    titleGroup.createSpan({
      cls: "fastviz-inspector-filename",
      text: ins.draftTitle,
    });

    const actions = topRow.createDiv({ cls: "fastviz-inspector-header-actions" });
    if (showFloatingToggle) {
      const toggleBtn = actions.createEl("button", {
        cls: `fastviz-draft-preview-btn${!this.floatingPreviewHidden ? " is-active" : ""}`,
        text: this.floatingPreviewHidden ? ins.draftFloatingShow : ins.draftFloatingHide,
        attr: { type: "button", "data-action": "toggle-floating-preview" },
      });
      toggleBtn.addEventListener("click", () => {
        this.floatingPreviewHidden = !this.floatingPreviewHidden;
        this.floatingPreview?.setHidden(this.floatingPreviewHidden);
        this.syncFloatingToggleButton();
      });
      this.floatingToggleBtnEl = toggleBtn;
    }
    const undoBtn = actions.createEl("button", {
      cls: "fastviz-inspector-icon-btn",
      text: "↶",
      attr: { type: "button", "aria-label": ins.undoAria, title: ins.undoAria },
    });
    undoBtn.addEventListener("click", () => this.session?.undo());
    this.undoBtnEl = undoBtn;

    const redoBtn = actions.createEl("button", {
      cls: "fastviz-inspector-icon-btn",
      text: "↷",
      attr: { type: "button", "aria-label": ins.redoAria, title: ins.redoAria },
    });
    redoBtn.addEventListener("click", () => this.session?.redo());
    this.redoBtnEl = redoBtn;

    const closeBtn = actions.createEl("button", {
      cls: "fastviz-inspector-icon-btn",
      text: "×",
      attr: { type: "button", "aria-label": ins.draftCancelBtn, title: ins.draftCancelBtn, "data-action": "cancel-draft" },
    });
    closeBtn.addEventListener("click", () => this.cancelDraft());

    const tabs = header.createDiv({
      cls: "fastviz-segmented",
      attr: { role: "tablist" },
    });
    const tabDefs: ReadonlyArray<{ id: FastVizInspectorTab; label: string }> = [
      { id: "form", label: ins.tabForm },
      { id: "source", label: ins.tabSource },
    ];
    for (const def of tabDefs) {
      const btn = tabs.createEl("button", {
        cls: `fastviz-segmented-btn${this.tab === def.id ? " is-active" : ""}`,
        text: def.label,
        attr: {
          type: "button",
          role: "tab",
          "aria-selected": this.tab === def.id ? "true" : "false",
          "data-tab": def.id,
        },
      });
      btn.addEventListener("click", () => this.setTab(def.id));
    }
  }

  private renderDraftPreviewPanel(
    shell: HTMLDivElement,
    state: FastVizEditSessionState,
    ui: UiStrings,
  ): void {
    const ins = ui.inspector;
    const panel = shell.createDiv({
      cls: `fastviz-draft-preview${this.draftPreviewCollapsed ? " is-collapsed" : ""}${this.draftPreviewTall ? " is-tall" : ""}`,
    });
    const bar = panel.createDiv({ cls: "fastviz-draft-preview-bar" });
    const titleGroup = bar.createDiv({ cls: "fastviz-draft-preview-title-group" });
    const dot = titleGroup.createSpan({ cls: "fastviz-draft-preview-dot" });
    this.draftPreviewDotEl = dot;
    titleGroup.createSpan({ cls: "fastviz-draft-preview-title", text: ins.draftPreviewTitle });
    const docType = (state.draftDoc ?? state.lastValidDoc)?.type;
    if (docType !== undefined) {
      const badge = titleGroup.createSpan({
        cls: "fastviz-inspector-type-pill fastviz-draft-preview-badge",
        text: docType.toUpperCase(),
        attr: { "data-fv-type": docType },
      });
      this.draftPreviewTypeEl = badge;
    }
    const controls = bar.createDiv({ cls: "fastviz-draft-preview-controls" });
    if (!this.draftPreviewCollapsed) {
      const sizeBtn = controls.createEl("button", {
        cls: "fastviz-draft-preview-btn",
        text: this.draftPreviewTall ? ins.draftPreviewCompact : ins.draftPreviewTall,
        attr: { type: "button", "data-action": "toggle-preview-size" },
      });
      sizeBtn.addEventListener("click", () => {
        this.draftPreviewTall = !this.draftPreviewTall;
        this.renderShell();
      });
    }
    const collapseBtn = controls.createEl("button", {
      cls: "fastviz-draft-preview-btn",
      text: this.draftPreviewCollapsed ? ins.draftPreviewExpand : ins.draftPreviewCollapse,
      attr: { type: "button", "data-action": "toggle-preview-collapse" },
    });
    collapseBtn.addEventListener("click", () => {
      this.draftPreviewCollapsed = !this.draftPreviewCollapsed;
      this.renderShell();
    });

    if (this.draftPreviewCollapsed) return;

    const stage = panel.createDiv({ cls: "fastviz-draft-preview-stage" });
    this.draftPreviewStageEl = stage;

    const errorBanner = panel.createDiv({
      cls: "fastviz-inspector-error-banner fastviz-draft-preview-error",
      attr: { role: "status" },
    });
    errorBanner.hidden = true;
    this.draftPreviewErrorEl = errorBanner;

    const docToMount = state.draftDoc ?? state.lastValidDoc;
    if (docToMount !== null) {
      this.mountDraftPreviewHost(stage, docToMount);
      this.draftLastPreviewRevision = state.revision;
    }
  }

  private renderDraftStarterControls(
    body: HTMLDivElement,
    doc: FastVizDocument | null,
    ui: UiStrings,
  ): void {
    const ins = ui.inspector;
    const locale = this.draftContext?.locale ?? getActiveLocale();
    const activeType = doc?.type ?? "plot3d";
    const card = body.createDiv({ cls: "fastviz-inspector-card" });
    card.createDiv({ cls: "fastviz-inspector-section-title", text: ins.draftStarterSection });

    const grid = card.createDiv({ cls: "fastviz-starter-grid" });
    for (const starter of FASTVIZ_CATEGORY_STARTERS) {
      const active = starter.type === activeType;
      const btn = grid.createEl("button", {
        cls: `fastviz-starter-card${active ? " is-active" : ""}`,
        attr: {
          type: "button",
          "data-starter-type": starter.type,
          "aria-pressed": active ? "true" : "false",
          title: starter.description[locale],
        },
      });
      btn.createSpan({ cls: "fastviz-starter-badge", text: starter.badge });
      btn.createSpan({ cls: "fastviz-starter-label", text: starter.label[locale] });
      btn.addEventListener("click", () => {
        this.applyCategoryStarter(starter.type);
      });
    }

    const presets = FASTVIZ_TEMPLATE_GALLERY.filter((item) => item.fastvizType === activeType);
    if (presets.length > 0) {
      const presetField = card.createDiv({ cls: "fastviz-inspector-field" });
      presetField.createSpan({ cls: "fastviz-inspector-label", text: ins.draftPresetLabel });
      const select = presetField.createEl("select", {
        cls: "fastviz-inspector-select",
        attr: { "data-draft-preset": "true" },
      });
      select.createEl("option", { text: ins.draftPresetDefault, attr: { value: "" } });
      for (const preset of presets) {
        select.createEl("option", { text: preset.title[locale], attr: { value: preset.id } });
      }
      select.value = presets.some((p) => p.id === this.draftSelectedPresetId) ? this.draftSelectedPresetId : "";
      select.addEventListener("change", () => {
        this.applyDraftPreset(activeType, select.value);
      });
    }
  }

  private renderDraftFooter(shell: HTMLDivElement, ui: UiStrings): void {
    const ins = ui.inspector;
    const footer = shell.createDiv({ cls: "fastviz-inspector-footer fastviz-draft-footer" });

    const nameRow = footer.createDiv({ cls: "fastviz-draft-name-row" });
    const nameInput = nameRow.createEl("input", {
      cls: "fastviz-inspector-input fastviz-draft-filename-input",
      attr: {
        type: "text",
        placeholder: ins.draftFileNamePlaceholder,
        "aria-label": ins.draftFileNameLabel,
      },
    });
    nameInput.value = this.draftFileName;
    nameInput.addEventListener("input", () => {
      this.draftFileName = nameInput.value;
      this.draftFileNameTouched = true;
      void this.updateDraftPathPreview();
    });
    nameInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        void this.commitDraft();
      }
    });

    const targetNote = this.resolveCurrentDraftTarget();
    const hasEditor = this.draftContext?.editor !== undefined && this.draftContext?.editor !== null
      || targetNote !== null;
    const targetName = targetNote?.name || this.draftContext?.targetNoteName || "";

    const pathRow = footer.createDiv({ cls: "fastviz-draft-meta-row" });
    const pathPreview = pathRow.createDiv({
      cls: "fastviz-draft-path-preview",
      attr: { role: "status" },
    });
    this.draftPathPreviewEl = pathPreview;
    if (hasEditor && targetName.length > 0) {
      pathRow.createSpan({
        cls: "fastviz-draft-target-pill",
        text: ins.draftTargetNote(targetName),
        attr: { title: targetName },
      });
    }

    const actions = footer.createDiv({ cls: "fastviz-inspector-footer-actions fastviz-draft-actions" });
    if (hasEditor) {
      const createOnlyBtn = actions.createEl("button", {
        cls: "fastviz-tool-button",
        text: ins.draftCreateOnly,
        attr: { type: "button", "data-action": "create-only" },
      });
      createOnlyBtn.addEventListener("click", () => {
        void this.commitDraft({ insert: false });
      });
      this.draftOnlyBtnEl = createOnlyBtn;

      const createInsertBtn = actions.createEl("button", {
        cls: "fastviz-tool-button mod-cta",
        text: ins.draftCreateAndInsert,
        attr: { type: "button", "data-action": "create-and-insert" },
      });
      createInsertBtn.addEventListener("click", () => {
        void this.commitDraft({ insert: true });
      });
      this.saveBtnEl = createInsertBtn;
    } else {
      const createOnlyBtn = actions.createEl("button", {
        cls: "fastviz-tool-button mod-cta",
        text: ins.draftCreateOnly,
        attr: { type: "button", "data-action": "create-only" },
      });
      createOnlyBtn.addEventListener("click", () => {
        void this.commitDraft({ insert: false });
      });
      this.saveBtnEl = createOnlyBtn;
    }

    void this.updateDraftPathPreview();
  }

  private resolveCurrentDraftTarget(): FastVizTargetNote | null {
    const ctx = this.draftContext;
    if (ctx === null) return null;
    if (ctx.resolveTargetNote !== undefined) {
      const resolved = ctx.resolveTargetNote();
      if (resolved !== null) return resolved;
    }
    if (ctx.editor !== undefined && ctx.editor !== null) {
      const fallbackName = ctx.targetNoteName
        ?? (ctx.sourceNotePath.includes("/") ? ctx.sourceNotePath.slice(ctx.sourceNotePath.lastIndexOf("/") + 1) : ctx.sourceNotePath);
      return { path: ctx.sourceNotePath, name: fallbackName, editor: ctx.editor };
    }
    return null;
  }

  private applyCategoryStarter(type: FastVizDocumentType): void {
    if (this.session === null || this.draftContext === null) return;
    const locale = this.draftContext.locale ?? getActiveLocale();
    const starter = getFastVizCategoryStarter(type);
    const doc = starter.createDocument(locale);
    const serialized = serializeFastVizDocument(doc, this.stringifyYaml);
    this.draftSelectedPresetId = "";
    if (!this.draftFileNameTouched) {
      this.draftFileName = starter.defaultFileName;
    }
    this.session.applyTemplate(serialized);
    void this.updateDraftPathPreview();
  }

  private applyDraftPreset(type: FastVizDocumentType, presetId: string): void {
    if (this.session === null || this.draftContext === null) return;
    const locale = this.draftContext.locale ?? getActiveLocale();
    this.draftSelectedPresetId = presetId;
    if (presetId.length === 0) {
      this.applyCategoryStarter(type);
      return;
    }
    const snippet = FASTVIZ_TEMPLATE_GALLERY.find((item) => item.id === presetId);
    if (snippet === undefined) return;
    try {
      const doc = buildSnippetFastVizDocument(snippet, locale, this.parseYaml);
      const serialized = serializeFastVizDocument(doc, this.stringifyYaml);
      if (!this.draftFileNameTouched) {
        this.draftFileName = snippet.defaultFileName;
      }
      this.session.applyTemplate(serialized);
      void this.updateDraftPathPreview();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      new Notice(getUiStrings().inspector.draftCreateFailed(message));
    }
  }

  private async updateDraftPathPreview(): Promise<void> {
    const el = this.draftPathPreviewEl;
    if (el === null || this.draftContext === null) return;
    const seq = ++this.draftPathSeq;
    const settings = this.options.getSettings?.() ?? { assetStorageMode: "folder" as const, assetsFolder: "FastViz" };
    const candidate = await resolveNewFastVizPath(
      this.app,
      this.draftContext.sourceNotePath,
      this.draftFileName,
      settings,
    );
    if (seq === this.draftPathSeq && this.draftPathPreviewEl === el) {
      el.textContent = getUiStrings().inspector.draftPathPreview(candidate);
    }
  }

  private mountDraftPreviewHost(stage: HTMLDivElement, doc: FastVizDocument): void {
    this.disposeDraftPreviewHostOnly();
    const previewHeight = this.draftPreviewTall ? 300 : 208;
    const host = new FastVizRendererHost({
      containerEl: stage,
      app: this.app,
      services: this.services,
      sourcePath: this.draftContext?.sourceNotePath ?? "",
      mode: "preview",
      parseYaml: this.parseYaml,
      stringifyYaml: this.stringifyYaml,
    });
    this.draftPreviewHost = host;
    host.mountDocument(buildPreviewDocument(doc, previewHeight));
  }

  private ensureFloatingPreview(state: FastVizEditSessionState): void {
    const shell = this.rootEl;
    if (shell === null) return;
    if (this.floatingPreview === null) {
      this.floatingPreview = new FastVizFloatingPreview({
        app: this.app,
        services: this.services,
        anchorEl: shell,
        sourcePath: this.draftContext?.sourceNotePath ?? "",
        parseYaml: this.parseYaml,
        stringifyYaml: this.stringifyYaml,
        onHide: () => {
          this.floatingPreviewHidden = true;
          this.syncFloatingToggleButton();
        },
      });
    }
    this.floatingPreview.setHidden(this.floatingPreviewHidden);
    const doc = state.draftDoc ?? state.lastValidDoc;
    if (doc !== null && state.revision !== this.draftLastPreviewRevision) {
      this.floatingPreview.setDocument(doc, buildPreviewDocument);
      this.draftLastPreviewRevision = state.revision;
    } else {
      this.floatingPreview.reposition();
    }
    this.syncFloatingToggleButton();
  }

  private syncFloatingToggleButton(): void {
    const btn = this.floatingToggleBtnEl;
    if (btn === null) return;
    const ins = getUiStrings().inspector;
    btn.textContent = this.floatingPreviewHidden ? ins.draftFloatingShow : ins.draftFloatingHide;
    btn.classList.toggle("is-active", !this.floatingPreviewHidden);
  }

  private scheduleDraftPreviewUpdate(state: FastVizEditSessionState, ui: UiStrings): void {
    const errMsg = state.error !== null ? formatErrorLocation(state, ui) : null;
    if (this.floatingPreview !== null && this.floatingModeActive) {
      this.floatingPreview.setError(errMsg);
      if (state.error !== null || state.revision === this.draftLastPreviewRevision) return;
      const doc = state.draftDoc;
      if (doc === null) return;
      this.cancelDraftPreviewTimer();
      this.draftPreviewTimer = this.resources.timeout(() => {
        this.draftPreviewTimer = null;
        if (!this.isDraftMode || this.floatingPreview === null || !this.floatingModeActive) return;
        this.draftLastPreviewRevision = state.revision;
        this.floatingPreview.setDocument(doc, buildPreviewDocument);
      }, DRAFT_PREVIEW_DEBOUNCE_MS);
      return;
    }

    const errorEl = this.draftPreviewErrorEl;
    if (errorEl !== null) {
      if (errMsg !== null) {
        errorEl.hidden = false;
        errorEl.textContent = errMsg;
      } else {
        errorEl.hidden = true;
        errorEl.textContent = "";
      }
    }
    if (this.draftPreviewCollapsed || this.draftPreviewStageEl === null) return;
    if (state.error !== null) return;
    if (state.revision === this.draftLastPreviewRevision) return;
    const doc = state.draftDoc;
    if (doc === null) return;

    this.cancelDraftPreviewTimer();
    this.draftPreviewTimer = this.resources.timeout(() => {
      this.draftPreviewTimer = null;
      if (this.draftPreviewCollapsed || this.draftPreviewStageEl === null || !this.isDraftMode) return;
      this.draftLastPreviewRevision = state.revision;
      const previewDoc = buildPreviewDocument(doc, this.draftPreviewTall ? 300 : 208);
      if (this.draftPreviewHost !== null) {
        this.draftPreviewHost.updateDocument(previewDoc);
      } else {
        this.mountDraftPreviewHost(this.draftPreviewStageEl, doc);
      }
    }, DRAFT_PREVIEW_DEBOUNCE_MS);
  }

  private cancelDraftPreviewTimer(): void {
    if (this.draftPreviewTimer !== null) {
      this.resources.clearTimeout(this.draftPreviewTimer);
      this.draftPreviewTimer = null;
    }
  }

  private disposeDraftPreviewHostOnly(): void {
    const host = this.draftPreviewHost;
    this.draftPreviewHost = null;
    host?.dispose();
  }

  private disposeFloatingPreview(): void {
    const fp = this.floatingPreview;
    this.floatingPreview = null;
    fp?.dispose();
  }

  private disposeDraftPreview(): void {
    this.cancelDraftPreviewTimer();
    this.disposeDraftPreviewHostOnly();
    this.disposeFloatingPreview();
  }

  private openCanvas(): void {
    const file = this.boundFile;
    if (file === null) return;
    if (this.options.onOpenCanvas !== undefined) {
      this.options.onOpenCanvas(file);
      return;
    }
    void openFastVizFile(this.app, file);
  }

  private async copyText(value: string): Promise<void> {
    const ins = getUiStrings().inspector;
    await copyTextWithNotice(value, ins.copiedEmbed, ins.copyEmbedFailed);
  }

  private async renameBoundFile(rawName: string): Promise<void> {
    const file = this.boundFile;
    if (file === null) return;
    const ins = getUiStrings().inspector;
    const nextPath = buildRenamedFastVizPath(file.path, rawName);
    if (nextPath === file.path) return;
    try {
      await this.app.fileManager.renameFile(file, nextPath);
      const prev = this.session?.state;
      if (prev !== undefined && prev.dirty) {
        const draft = prev.draftText;
        this.session?.open(file.path, prev.savedText);
        this.session?.updateSourceText(draft);
      } else {
        this.session?.open(file.path, prev?.draftText ?? "");
      }
      new Notice(ins.renamedNotice(file.path));
      this.renderShell();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      new Notice(ins.renameFailedNotice(message));
    }
  }
}
