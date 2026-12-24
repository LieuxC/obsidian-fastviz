import type { YamlParser } from "../config/detect";
import {
  parseFastVizDocument,
  serializeFastVizDocument,
  type FastVizDocument,
  type YamlStringifier,
} from "../config/document";
import { FastVizError } from "../errors";

export interface FastVizSessionError {
  readonly code: string;
  readonly message: string;
  readonly line?: number;
  readonly column?: number;
  readonly field?: string;
}

export interface FastVizEditSessionState {
  readonly filePath: string | null;
  readonly isDraft: boolean;
  readonly savedText: string;
  readonly draftText: string;
  readonly draftDoc: FastVizDocument | null;
  readonly lastValidDoc: FastVizDocument | null;
  readonly dirty: boolean;
  readonly error: FastVizSessionError | null;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly revision: number;
}

export type ExternalSyncResult = "unchanged" | "updated" | "conflict";

export interface FastVizEditSessionOptions {
  parseYaml: YamlParser;
  stringifyYaml: YamlStringifier;
  maxHistory?: number;
}

export type FastVizEditSessionListener = (state: FastVizEditSessionState) => void;

const DEFAULT_MAX_HISTORY = 50;

function cloneDocument(doc: FastVizDocument): FastVizDocument {
  return JSON.parse(JSON.stringify(doc)) as FastVizDocument;
}

function toSessionError(error: unknown): FastVizSessionError {
  if (error instanceof FastVizError) {
    return {
      code: error.code,
      message: error.message,
      ...(error.detail?.line !== undefined ? { line: error.detail.line } : {}),
      ...(error.detail?.column !== undefined ? { column: error.detail.column } : {}),
      ...(error.detail?.field !== undefined ? { field: error.detail.field } : {}),
    };
  }
  return {
    code: "INTERNAL",
    message: error instanceof Error ? error.message : String(error),
  };
}

function createEmptyState(): FastVizEditSessionState {
  return {
    filePath: null,
    isDraft: false,
    savedText: "",
    draftText: "",
    draftDoc: null,
    lastValidDoc: null,
    dirty: false,
    error: null,
    canUndo: false,
    canRedo: false,
    revision: 0,
  };
}

export class FastVizEditSession {
  private readonly parseYaml: YamlParser;
  private readonly stringifyYaml: YamlStringifier;
  private readonly maxHistory: number;
  private readonly listeners = new Set<FastVizEditSessionListener>();
  private undoStack: string[] = [];
  private redoStack: string[] = [];
  private _state: FastVizEditSessionState = createEmptyState();

  constructor(options: FastVizEditSessionOptions) {
    this.parseYaml = options.parseYaml;
    this.stringifyYaml = options.stringifyYaml;
    const configured = options.maxHistory ?? DEFAULT_MAX_HISTORY;
    this.maxHistory = Number.isFinite(configured) && configured >= 1 ? Math.floor(configured) : DEFAULT_MAX_HISTORY;
  }

  get state(): FastVizEditSessionState {
    return this._state;
  }

  subscribe(listener: FastVizEditSessionListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  open(filePath: string, diskText: string): FastVizEditSessionState {
    this.undoStack = [];
    this.redoStack = [];
    const parsed = this.tryParse(diskText);
    const nextState: FastVizEditSessionState = {
      filePath,
      isDraft: false,
      savedText: diskText,
      draftText: diskText,
      draftDoc: parsed.doc,
      lastValidDoc: parsed.doc,
      dirty: false,
      error: parsed.error,
      canUndo: false,
      canRedo: false,
      revision: this._state.revision + 1,
    };
    return this.commit(nextState);
  }

  openDraft(initialText: string, virtualPath = "draft://new.fastviz"): FastVizEditSessionState {
    this.undoStack = [];
    this.redoStack = [];
    const parsed = this.tryParse(initialText);
    return this.commit({
      filePath: virtualPath,
      isDraft: true,
      savedText: "",
      draftText: initialText,
      draftDoc: parsed.doc,
      lastValidDoc: parsed.doc,
      dirty: initialText.length > 0,
      error: parsed.error,
      canUndo: false,
      canRedo: false,
      revision: this._state.revision + 1,
    });
  }

  applyTemplate(nextText: string): FastVizEditSessionState {
    if (this._state.filePath === null) return this._state;
    if (nextText === this._state.draftText && this._state.error === null) return this._state;
    this.pushUndo(this._state.draftText);
    this.redoStack = [];
    const parsed = this.tryParse(nextText);
    return this.commit({
      filePath: this._state.filePath,
      isDraft: this._state.isDraft,
      savedText: this._state.savedText,
      draftText: nextText,
      draftDoc: parsed.doc,
      lastValidDoc: parsed.doc ?? this._state.lastValidDoc,
      dirty: this._state.isDraft ? nextText.length > 0 : nextText !== this._state.savedText,
      error: parsed.error,
      canUndo: this.undoStack.length > 0,
      canRedo: false,
      revision: this._state.revision + 1,
    });
  }

  close(): FastVizEditSessionState {
    this.undoStack = [];
    this.redoStack = [];
    if (this._state.filePath === null && this._state.draftText === "" && this._state.error === null) {
      return this._state;
    }
    return this.commit({
      ...createEmptyState(),
      revision: this._state.revision + 1,
    });
  }

  updateSourceText(nextText: string): FastVizEditSessionState {
    if (this._state.filePath === null) return this._state;
    if (nextText === this._state.draftText) return this._state;

    this.pushUndo(this._state.draftText);
    this.redoStack = [];

    const parsed = this.tryParse(nextText);
    return this.commit({
      filePath: this._state.filePath,
      isDraft: this._state.isDraft,
      savedText: this._state.savedText,
      draftText: nextText,
      draftDoc: parsed.doc,
      lastValidDoc: parsed.doc ?? this._state.lastValidDoc,
      dirty: this._state.isDraft ? nextText.length > 0 : nextText !== this._state.savedText,
      error: parsed.error,
      canUndo: this.undoStack.length > 0,
      canRedo: false,
      revision: this._state.revision + 1,
    });
  }

  patchDocument(updater: (doc: FastVizDocument) => FastVizDocument | void): FastVizEditSessionState {
    if (this._state.filePath === null) return this._state;
    const base = this._state.draftDoc ?? this._state.lastValidDoc;
    if (base === null) return this._state;

    const draft = cloneDocument(base);
    let candidate: FastVizDocument;
    try {
      const returned = updater(draft);
      candidate = returned ?? draft;
      const serialized = serializeFastVizDocument(candidate, this.stringifyYaml);
      const reparsed = parseFastVizDocument(serialized, this.parseYaml);

      if (serialized === this._state.draftText && this._state.error === null) {
        return this._state;
      }

      this.pushUndo(this._state.draftText);
      this.redoStack = [];

      return this.commit({
        filePath: this._state.filePath,
        isDraft: this._state.isDraft,
        savedText: this._state.savedText,
        draftText: serialized,
        draftDoc: reparsed,
        lastValidDoc: reparsed,
        dirty: this._state.isDraft ? serialized.length > 0 : serialized !== this._state.savedText,
        error: null,
        canUndo: this.undoStack.length > 0,
        canRedo: false,
        revision: this._state.revision + 1,
      });
    } catch (error) {
      return this.commit({
        ...this._state,
        error: toSessionError(error),
        revision: this._state.revision + 1,
      });
    }
  }

  undo(): FastVizEditSessionState {
    if (this.undoStack.length === 0 || this._state.filePath === null) return this._state;
    const previousText = this.undoStack.pop()!;
    this.redoStack.push(this._state.draftText);
    const parsed = this.tryParse(previousText);
    return this.commit({
      filePath: this._state.filePath,
      isDraft: this._state.isDraft,
      savedText: this._state.savedText,
      draftText: previousText,
      draftDoc: parsed.doc,
      lastValidDoc: parsed.doc ?? this._state.lastValidDoc,
      dirty: this._state.isDraft ? previousText.length > 0 : previousText !== this._state.savedText,
      error: parsed.error,
      canUndo: this.undoStack.length > 0,
      canRedo: this.redoStack.length > 0,
      revision: this._state.revision + 1,
    });
  }

  redo(): FastVizEditSessionState {
    if (this.redoStack.length === 0 || this._state.filePath === null) return this._state;
    const nextText = this.redoStack.pop()!;
    this.pushUndo(this._state.draftText);
    const parsed = this.tryParse(nextText);
    return this.commit({
      filePath: this._state.filePath,
      isDraft: this._state.isDraft,
      savedText: this._state.savedText,
      draftText: nextText,
      draftDoc: parsed.doc,
      lastValidDoc: parsed.doc ?? this._state.lastValidDoc,
      dirty: this._state.isDraft ? nextText.length > 0 : nextText !== this._state.savedText,
      error: parsed.error,
      canUndo: this.undoStack.length > 0,
      canRedo: this.redoStack.length > 0,
      revision: this._state.revision + 1,
    });
  }

  revert(): FastVizEditSessionState {
    if (this._state.filePath === null) return this._state;
    if (!this._state.dirty && this._state.error === null && this._state.draftText === this._state.savedText) {
      return this._state;
    }
    this.pushUndo(this._state.draftText);
    this.redoStack = [];
    const saved = this._state.savedText;
    const parsed = this.tryParse(saved);
    return this.commit({
      filePath: this._state.filePath,
      isDraft: this._state.isDraft,
      savedText: saved,
      draftText: saved,
      draftDoc: parsed.doc,
      lastValidDoc: parsed.doc ?? this._state.lastValidDoc,
      dirty: false,
      error: parsed.error,
      canUndo: this.undoStack.length > 0,
      canRedo: false,
      revision: this._state.revision + 1,
    });
  }

  markSaved(savedText: string): FastVizEditSessionState {
    if (this._state.filePath === null) return this._state;
    const parsed = this.tryParse(savedText);
    return this.commit({
      filePath: this._state.filePath,
      isDraft: false,
      savedText,
      draftText: savedText,
      draftDoc: parsed.doc,
      lastValidDoc: parsed.doc ?? this._state.lastValidDoc,
      dirty: false,
      error: parsed.error,
      canUndo: this.undoStack.length > 0,
      canRedo: this.redoStack.length > 0,
      revision: this._state.revision + 1,
    });
  }

  syncExternalChange(diskText: string): ExternalSyncResult {
    if (this._state.filePath === null || this._state.isDraft) return "unchanged";
    if (diskText === this._state.savedText) return "unchanged";
    if (this._state.dirty) return "conflict";

    this.undoStack = [];
    this.redoStack = [];
    const parsed = this.tryParse(diskText);
    this.commit({
      filePath: this._state.filePath,
      isDraft: false,
      savedText: diskText,
      draftText: diskText,
      draftDoc: parsed.doc,
      lastValidDoc: parsed.doc,
      dirty: false,
      error: parsed.error,
      canUndo: false,
      canRedo: false,
      revision: this._state.revision + 1,
    });
    return "updated";
  }

  private pushUndo(text: string): void {
    this.undoStack.push(text);
    while (this.undoStack.length > this.maxHistory) {
      this.undoStack.shift();
    }
  }

  private tryParse(text: string): { doc: FastVizDocument | null; error: FastVizSessionError | null } {
    try {
      return { doc: parseFastVizDocument(text, this.parseYaml), error: null };
    } catch (error) {
      return { doc: null, error: toSessionError(error) };
    }
  }

  private commit(nextState: FastVizEditSessionState): FastVizEditSessionState {
    this._state = nextState;
    for (const listener of [...this.listeners]) {
      listener(nextState);
    }
    return nextState;
  }
}
