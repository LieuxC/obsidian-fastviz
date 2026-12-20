import * as obsidian from "obsidian";
import { Notice, type App, type Modal } from "obsidian";
import { getUiStrings } from "../src/core/i18n";

function resolveObsidianModalCtor(): (typeof Modal) | null {
  try {
    const maybe = (obsidian as unknown as Record<string, unknown>).Modal;
    return typeof maybe === "function" ? (maybe as typeof Modal) : null;
  } catch {
    return null;
  }
}

export interface SavePreviewDiffSummary {
  readonly lostComments: readonly string[];
  readonly formattingChanged: boolean;
  readonly changedFields: readonly string[];
}

export interface SavePreviewDialogOptions {
  readonly originalSource: string;
  readonly candidateBody: string;
  readonly reasonText?: string;
  readonly isL1ToL2?: boolean;
  readonly semanticValid?: boolean;
  readonly semanticError?: string;
  readonly onCopyText?: (text: string) => Promise<boolean>;
}

export type SavePreviewDecision = "confirm" | "cancel";

export interface SavePreviewRenderHandle {
  readonly confirmButton: HTMLButtonElement;
  readonly copyButton: HTMLButtonElement;
  readonly cancelButton: HTMLButtonElement;
  readonly candidateTextarea: HTMLTextAreaElement;
  readonly statusEl: HTMLDivElement;
  dispose(): void;
}

function extractComments(source: string): string[] {
  const comments: string[] = [];
  for (const line of source.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.startsWith("#")) {
      comments.push(trimmed);
      continue;
    }
    let quote: "'" | "\"" | null = null;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (quote === "\"") {
        if (ch === "\\") { i += 1; continue; }
        if (ch === "\"") quote = null;
        continue;
      }
      if (quote === "'") {
        if (ch === "'") {
          if (line[i + 1] === "'") { i += 1; continue; }
          quote = null;
        }
        continue;
      }
      if (ch === "\"" || ch === "'") {
        quote = ch;
        continue;
      }
      if (ch === "#" && (i === 0 || line[i - 1] === " " || line[i - 1] === "\t")) {
        comments.push(line.slice(i).trim());
        break;
      }
    }
  }
  return comments;
}

function extractTopLevelKeys(source: string): Map<string, string> {
  const map = new Map<string, string>();
  const lines = source.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const m = /^([A-Za-z_][A-Za-z0-9_-]*)\s*:(.*)$/.exec(line);
    if (m === null) continue;
    const key = m[1];
    const block: string[] = [m[2].trim()];
    let j = i + 1;
    while (j < lines.length && (/^[ \t]+\S/.test(lines[j]) || lines[j].trim().length === 0)) {
      if (lines[j].trim().length > 0) block.push(lines[j].trim());
      j += 1;
    }
    map.set(key, block.join(" | "));
  }
  return map;
}

export function analyzeSavePreviewDiff(
  originalSource: string,
  candidateBody: string,
): SavePreviewDiffSummary {
  const origComments = extractComments(originalSource);
  const candComments = new Set(extractComments(candidateBody));
  const lostComments = origComments.filter((c) => !candComments.has(c));

  const origLines = originalSource.split(/\r?\n/);
  const candLines = candidateBody.split(/\r?\n/);
  const origBlanks = origLines.filter((l) => l.trim().length === 0).length;
  const candBlanks = candLines.filter((l) => l.trim().length === 0).length;
  const eolChanged = originalSource.includes("\r\n") !== candidateBody.includes("\r\n");

  const origKeys = extractTopLevelKeys(originalSource);
  const candKeys = extractTopLevelKeys(candidateBody);
  const changedFields: string[] = [];
  const allKeys = new Set<string>([...origKeys.keys(), ...candKeys.keys()]);
  for (const key of allKeys) {
    if (origKeys.get(key) !== candKeys.get(key)) {
      changedFields.push(key);
    }
  }
  const origOrder = [...origKeys.keys()].filter((k) => candKeys.has(k));
  const candOrder = [...candKeys.keys()].filter((k) => origKeys.has(k));
  const orderChanged = origOrder.length === candOrder.length
    && origOrder.some((k, idx) => candOrder[idx] !== k);

  const formattingChanged = eolChanged || origBlanks !== candBlanks || orderChanged || origComments.length > 0;
  return { lostComments, formattingChanged, changedFields };
}

async function defaultCopyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText !== undefined) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

export function renderSavePreviewContent(
  container: HTMLElement,
  options: SavePreviewDialogOptions,
  callbacks: {
    onConfirm: () => void;
    onCancel: () => void;
  },
): SavePreviewRenderHandle {
  const strings = getUiStrings().savePreview;
  const diff = analyzeSavePreviewDiff(options.originalSource, options.candidateBody);
  const semanticValid = options.semanticValid !== false;

  container.replaceChildren();
  const root = container.createDiv({ cls: "fastviz-save-preview" });
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-modal", "true");
  root.setAttribute("aria-label", strings.title);

  root.createEl("h2", { cls: "fastviz-save-preview-title", text: strings.title });

  const reasonLine = options.reasonText
    ?? (options.isL1ToL2 === true ? strings.subtitleL1 : strings.subtitleComplex);
  root.createEl("p", { cls: "fastviz-save-preview-reason", text: reasonLine });

  const impacts = root.createEl("ul", { cls: "fastviz-save-preview-impacts" });
  let impactCount = 0;
  if (diff.lostComments.length > 0) {
    const previewComments = diff.lostComments.slice(0, 3).join(" · ");
    const more = diff.lostComments.length > 3 ? ` (+${diff.lostComments.length - 3})` : "";
    impacts.createEl("li", { text: `${strings.impactComments}: ${previewComments}${more}` });
    impactCount += 1;
  }
  if (diff.formattingChanged || options.isL1ToL2 === true) {
    impacts.createEl("li", { text: strings.impactFormatting });
    impactCount += 1;
  }
  if (diff.changedFields.length > 0) {
    impacts.createEl("li", { text: `${strings.impactFields}: ${diff.changedFields.join(", ")}` });
    impactCount += 1;
  }
  if (impactCount === 0) impacts.hidden = true;

  const grid = root.createDiv({ cls: "fastviz-save-preview-grid" });

  const origPane = grid.createDiv({ cls: "fastviz-save-preview-pane" });
  origPane.createDiv({ cls: "fastviz-save-preview-label", text: strings.originalLabel });
  const origPre = origPane.createEl("pre", { cls: "fastviz-save-preview-code" });
  origPre.textContent = options.originalSource;

  const candPane = grid.createDiv({ cls: "fastviz-save-preview-pane" });
  candPane.createDiv({ cls: "fastviz-save-preview-label", text: strings.candidateLabel });
  const candTextarea = candPane.createEl("textarea", {
    cls: "fastviz-save-preview-textarea",
    attr: { "aria-label": strings.candidateLabel, readonly: "true" },
  });
  candTextarea.readOnly = true;
  candTextarea.value = options.candidateBody;

  const statusEl = root.createDiv({
    cls: "fastviz-save-preview-status",
    attr: { role: "status", "aria-live": "polite" },
  });
  if (!semanticValid) {
    statusEl.classList.add("is-error");
    statusEl.textContent = options.semanticError ?? strings.semanticInvalidNotice;
  }

  const actions = root.createDiv({ cls: "fastviz-save-preview-actions" });
  const cancelButton = actions.createEl("button", {
    cls: "fastviz-save-preview-btn",
    text: strings.cancelBtn,
    attr: { type: "button" },
  });
  const copyButton = actions.createEl("button", {
    cls: "fastviz-save-preview-btn",
    text: strings.copyBtn,
    attr: { type: "button" },
  });
  const confirmButton = actions.createEl("button", {
    cls: "fastviz-save-preview-btn is-primary",
    text: strings.confirmBtn,
    attr: { type: "button" },
  });
  confirmButton.disabled = !semanticValid;

  const onCancelClick = (): void => callbacks.onCancel();
  const onConfirmClick = (): void => {
    if (!semanticValid) return;
    callbacks.onConfirm();
  };
  const onCopyClick = (): void => {
    const copyFn = options.onCopyText ?? defaultCopyText;
    void copyFn(options.candidateBody).then((copied) => {
      if (copied) {
        statusEl.classList.remove("is-error");
        statusEl.textContent = strings.copiedNotice;
      } else {
        statusEl.classList.add("is-error");
        statusEl.textContent = strings.copyFailedNotice;
        if (typeof candTextarea.focus === "function") candTextarea.focus();
        if (typeof candTextarea.select === "function") candTextarea.select();
      }
    });
  };
  const onKeyDown = (ev: Event): void => {
    const keyEvent = ev as KeyboardEvent;
    if (keyEvent.key === "Escape") {
      keyEvent.preventDefault();
      callbacks.onCancel();
    }
  };

  cancelButton.addEventListener("click", onCancelClick);
  confirmButton.addEventListener("click", onConfirmClick);
  copyButton.addEventListener("click", onCopyClick);
  root.addEventListener("keydown", onKeyDown);

  return {
    confirmButton,
    copyButton,
    cancelButton,
    candidateTextarea: candTextarea,
    statusEl,
    dispose(): void {
      cancelButton.removeEventListener("click", onCancelClick);
      confirmButton.removeEventListener("click", onConfirmClick);
      copyButton.removeEventListener("click", onCopyClick);
      root.removeEventListener("keydown", onKeyDown);
    },
  };
}

const ResolvedModalCtor = resolveObsidianModalCtor();

const ModalBase: typeof Modal = ResolvedModalCtor
  ?? (class {
    app: App;
    contentEl = {} as HTMLElement;
    constructor(app: App) { this.app = app; }
    open(): void {}
    close(): void {}
    onOpen(): void {}
    onClose(): void {}
  } as unknown as typeof Modal);

export class SaveConversionPreviewModal extends ModalBase {
  private settled = false;
  private previousFocus: HTMLElement | null = null;
  private renderHandle: SavePreviewRenderHandle | null = null;

  constructor(
    app: App,
    private readonly options: SavePreviewDialogOptions,
    private readonly onResolve: (decision: SavePreviewDecision) => void,
  ) {
    super(app);
  }

  override onOpen(): void {
    const doc = this.contentEl.ownerDocument;
    const active = doc?.activeElement ?? null;
    this.previousFocus = active !== null && typeof (active as HTMLElement).focus === "function"
      ? (active as HTMLElement)
      : null;

    this.renderHandle = renderSavePreviewContent(this.contentEl, this.options, {
      onConfirm: () => this.finish("confirm"),
      onCancel: () => this.finish("cancel"),
    });
    if (typeof this.renderHandle.cancelButton.focus === "function") {
      this.renderHandle.cancelButton.focus();
    }
  }

  override onClose(): void {
    this.renderHandle?.dispose();
    this.renderHandle = null;
    this.contentEl.replaceChildren();
    const prev = this.previousFocus;
    this.previousFocus = null;
    if (prev !== null && prev.isConnected && typeof prev.focus === "function") {
      prev.focus();
    }
    if (!this.settled) {
      this.settled = true;
      this.onResolve("cancel");
    }
  }

  private finish(decision: SavePreviewDecision): void {
    if (this.settled) return;
    this.settled = true;
    this.onResolve(decision);
    this.close();
  }
}

export async function requestSavePreviewConfirmation(
  app: App,
  options: SavePreviewDialogOptions,
): Promise<SavePreviewDecision> {
  if (resolveObsidianModalCtor() === null || typeof document === "undefined") {
    const strings = getUiStrings().savePreview;
    const copied = await (options.onCopyText ?? defaultCopyText)(options.candidateBody);
    new Notice(`${strings.noPreviewNotice}${copied ? ` ${strings.copiedNotice}` : ` ${strings.copyFailedNotice}`}`);
    return "cancel";
  }

  return new Promise<SavePreviewDecision>((resolve) => {
    try {
      const modal = new SaveConversionPreviewModal(app, options, resolve);
      modal.open();
    } catch {
      const strings = getUiStrings().savePreview;
      void (options.onCopyText ?? defaultCopyText)(options.candidateBody).then((copied) => {
        new Notice(`${strings.noPreviewNotice}${copied ? ` ${strings.copiedNotice}` : ""}`);
        resolve("cancel");
      });
    }
  });
}
