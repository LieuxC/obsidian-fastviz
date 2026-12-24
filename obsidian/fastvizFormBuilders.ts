import type { App } from "obsidian";
import type { FastVizDocument } from "../src/core/config/document";
import { HTML_CDN_STARTERS, switchSubtypeSpec } from "../src/core/config/starters";
import type { FastVizDocumentType } from "../src/core/config/templateCatalog";
import type { Locale, UiStrings } from "../src/core/i18n";
import type { FastVizEditSession, FastVizEditSessionState } from "../src/core/state/editSession";

export type FormSyncFn = (state: FastVizEditSessionState) => void;

export interface GuidedFormContext {
  readonly card: HTMLDivElement;
  readonly app: App;
  readonly doc: FastVizDocument;
  readonly session: FastVizEditSession | null;
  readonly ui: UiStrings;
  readonly locale: Locale;
  readonly registerSync: (fn: FormSyncFn) => void;
  readonly switchToSource: () => void;
  readonly rebuild: () => void;
}

const TREE_KINDS = ["bst", "avl", "rbtree", "heap", "trie", "segment", "btree", "bplustree"] as const;
const TREE_TRAVERSE_OPTIONS = ["", "preorder", "inorder", "postorder", "levelorder"] as const;
const DS_SUBTYPES = ["array", "linked-list", "stack", "queue", "deque", "hash-table", "graph", "fsm"] as const;
const MEM_MODES = ["bitfield", "struct", "memory"] as const;
const MEM_PRESETS = ["ieee754-fp32", "ieee754-fp16", "ieee754-bf16", "ipv4", "tcp", "riscv-r"] as const;
const MEM_ARCHS = ["x64", "x86"] as const;
const MEM_PACKS = ["auto", "1", "2", "4", "8"] as const;
const MATRIX_MODES = ["matrix", "transform"] as const;
const VENN_LAYOUTS = ["", "venn", "euler"] as const;
const PIPELINE_LAYOUTS = ["isometric", "flat"] as const;
const PIPELINE_UNITS = ["step", "ms", "us", "s"] as const;
const PARAM_CANDIDATE_NAMES = ["a", "b", "c", "k", "r", "m", "n", "p", "q", "s", "w"] as const;

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asUnknownList(value: unknown): unknown[] {
  return Array.isArray(value) ? (value as unknown[]) : [];
}

function readStr(obj: Record<string, unknown>, key: string): string {
  const val = obj[key];
  return typeof val === "string" ? val : (typeof val === "number" && Number.isFinite(val) ? String(val) : "");
}

function readBool(obj: Record<string, unknown>, key: string): boolean {
  return obj[key] === true;
}

function readNum(obj: Record<string, unknown>, key: string, fallback: number): number {
  const val = obj[key];
  return typeof val === "number" && Number.isFinite(val) ? val : fallback;
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function parseToken(raw: string): string | number {
  const trimmed = raw.trim();
  if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(trimmed)) {
    const n = Number(trimmed);
    if (Number.isFinite(n)) return n;
  }
  return trimmed;
}

function strOf(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return "";
}

function listVaultFilesByExt(app: App, re: RegExp): string[] {
  const vault = app.vault as { getFiles?: () => ReadonlyArray<{ path: string }> } | undefined;
  if (typeof vault?.getFiles !== "function") return [];
  return vault.getFiles()
    .map((f) => f.path)
    .filter((p) => re.test(p))
    .sort((a, b) => a.localeCompare(b));
}

function detectPlot2DMode(spec: Record<string, unknown>): "function" | "polar" | "implicit" | "parametric" {
  if (spec.polar !== undefined && (!Array.isArray(spec.polar) || spec.polar.length > 0)) return "polar";
  if (spec.implicit !== undefined && (!Array.isArray(spec.implicit) || spec.implicit.length > 0)) return "implicit";
  if (spec.parametric !== undefined && (!Array.isArray(spec.parametric) || spec.parametric.length > 0)) return "parametric";
  return "function";
}

function detectPlot3DMode(spec: Record<string, unknown>): "explicit" | "implicit" | "parametric" {
  if (spec.implicit !== undefined && spec.implicit !== null) return "implicit";
  if (spec.parametric !== undefined && spec.parametric !== null) return "parametric";
  return "explicit";
}

function detectHtmlSourceMode(spec: Record<string, unknown>): "file" | "inline" {
  return typeof spec.src === "string" && spec.src.trim().length > 0 && spec.html === undefined ? "file" : "inline";
}

function detectPipelineSourceMode(spec: Record<string, unknown>): "file" | "inline" {
  return typeof spec.data === "string" && spec.topology === undefined && spec.schedule === undefined ? "file" : "inline";
}

function normalizeDsSubtypeForUi(raw: string): string {
  const lowered = raw.trim().toLowerCase();
  if (lowered === "list") return "linked-list";
  if (lowered === "hash") return "hash-table";
  return DS_SUBTYPES.includes(lowered as (typeof DS_SUBTYPES)[number]) ? lowered : "array";
}

function detectMemSubtypeForUi(spec: Record<string, unknown>): "bitfield" | "struct" | "memory" {
  const mode = readStr(spec, "mode").toLowerCase();
  if (mode === "bitfield" || spec.preset !== undefined) return "bitfield";
  if (mode === "memory" || spec.regions !== undefined) return "memory";
  return "struct";
}

export function computeGuidedSubtypeKey(doc: FastVizDocument | null): string {
  if (doc === null) return "none";
  const spec = doc.spec;
  switch (doc.type) {
    case "plot": {
      const yLen = Array.isArray(spec.y) ? spec.y.length : 1;
      const pCount = asRecord(spec.params) !== null ? Object.keys(asRecord(spec.params)!).length : 0;
      return `${detectPlot2DMode(spec)}:y${yLen}:p${pCount}`;
    }
    case "plot3d": {
      const pCount = asRecord(spec.params) !== null ? Object.keys(asRecord(spec.params)!).length : 0;
      return `${detectPlot3DMode(spec)}:p${pCount}`;
    }
    case "venn": {
      const sLen = Array.isArray(spec.sets) ? spec.sets.length : 0;
      return `s${sLen}`;
    }
    case "ds":
      return normalizeDsSubtypeForUi(readStr(spec, "type"));
    case "mem":
      return detectMemSubtypeForUi(spec);
    case "matrix":
      return readStr(spec, "mode") === "transform" ? "transform" : "matrix";
    case "tree":
      return readStr(spec, "kind") || "bst";
    case "pipeline":
      return detectPipelineSourceMode(spec);
    case "html":
      return detectHtmlSourceMode(spec);
  }
}

function createHelpField(parent: HTMLElement, label: string, help?: string): HTMLDivElement {
  const field = parent.createDiv({ cls: "fastviz-inspector-field" });
  field.createSpan({ cls: "fastviz-inspector-label", text: label });
  if (help !== undefined && help.length > 0) {
    field.createSpan({ cls: "fastviz-inspector-help", text: help });
  }
  return field;
}

function addSegmentedSwitch(
  parent: HTMLElement,
  label: string,
  options: ReadonlyArray<{ value: string; label: string }>,
  currentValue: string,
  onSelect: (value: string) => void,
  help?: string,
  dataKey = "mode",
): void {
  const field = createHelpField(parent, label, help);
  const bar = field.createDiv({ cls: "fastviz-segmented" });
  for (const opt of options) {
    const active = opt.value === currentValue;
    const btn = bar.createEl("button", {
      cls: `fastviz-segmented-btn${active ? " is-active" : ""}`,
      text: opt.label,
      attr: {
        type: "button",
        "data-spec-key": dataKey,
        "data-value": opt.value,
        "aria-pressed": active ? "true" : "false",
      },
    });
    btn.addEventListener("click", () => onSelect(opt.value));
  }
}

function addSubtypeSelect(
  parent: HTMLElement,
  label: string,
  specKey: string,
  options: readonly string[],
  currentValue: string,
  labelFor: (value: string) => string,
  onSelect: (value: string) => void,
): void {
  const field = createHelpField(parent, label);
  const select = field.createEl("select", {
    cls: "fastviz-inspector-select",
    attr: { "data-spec-key": specKey },
  });
  for (const val of options) {
    select.createEl("option", { text: labelFor(val), attr: { value: val } });
  }
  if (options.includes(currentValue)) select.value = currentValue;
  select.addEventListener("change", () => onSelect(select.value));
}

function addTogglePill(
  ctx: GuidedFormContext,
  parent: HTMLElement,
  label: string,
  specKey: string,
  onCustomToggle?: (draft: FastVizDocument) => void,
): void {
  const row = parent.createDiv({ cls: "fastviz-toggle-row" });
  const btn = row.createEl("button", {
    cls: "fastviz-toggle-pill",
    text: label,
    attr: { type: "button", "aria-pressed": "false", "data-spec-key": specKey },
  });
  btn.addEventListener("click", () => {
    ctx.session?.patchDocument((draft) => {
      if (onCustomToggle !== undefined) onCustomToggle(draft);
      else draft.spec[specKey] = draft.spec[specKey] !== true;
    });
  });
  ctx.registerSync((state) => {
    const on = readBool((state.draftDoc ?? state.lastValidDoc)?.spec ?? {}, specKey);
    btn.classList.toggle("is-active", on);
    btn.setAttribute("aria-pressed", on ? "true" : "false");
  });
}

function addNumberSlider(
  ctx: GuidedFormContext,
  parent: HTMLElement,
  label: string,
  specKey: string,
  min: number,
  max: number,
  step: number,
  fallback: number,
): void {
  const field = createHelpField(parent, label);
  const row = field.createDiv({ cls: "fastviz-inspector-range-row" });
  const slider = row.createEl("input", {
    cls: "fastviz-inspector-slider",
    attr: { type: "range", min: String(min), max: String(max), step: String(step) },
  });
  const num = row.createEl("input", {
    cls: "fastviz-inspector-number",
    attr: { type: "number", min: String(min), max: String(max), step: String(step) },
  });
  const commit = (raw: string): void => {
    const parsed = Number.parseFloat(raw);
    if (!Number.isFinite(parsed)) return;
    ctx.session?.patchDocument((draft) => {
      draft.spec[specKey] = clamp(parsed, min, max);
    });
  };
  slider.addEventListener("input", () => commit(slider.value));
  num.addEventListener("change", () => commit(num.value));
  ctx.registerSync((state) => {
    const val = clamp(readNum((state.draftDoc ?? state.lastValidDoc)?.spec ?? {}, specKey, fallback), min, max);
    slider.value = String(val);
    num.value = String(val);
  });
}

function addRangePair(
  ctx: GuidedFormContext,
  parent: HTMLElement,
  label: string,
  help: string,
  getRange: (spec: Record<string, unknown>) => [string, string],
  setRange: (spec: Record<string, unknown>, minRaw: string, maxRaw: string) => void,
  options?: { optional?: boolean; fallback?: [string, string]; dataKey?: string },
): void {
  const g = ctx.ui.inspector.guide;
  const field = createHelpField(parent, label, help);
  const row = field.createDiv({ cls: "fastviz-pair-row" });
  const placeholder = options?.optional === true ? g.autoScalePlaceholder : "";
  const minInput = row.createEl("input", {
    cls: "fastviz-inspector-input",
    attr: { type: "text", placeholder: placeholder || "min", "data-range-min": options?.dataKey ?? label },
  });
  row.createSpan({ cls: "fastviz-pair-sep", text: "~" });
  const maxInput = row.createEl("input", {
    cls: "fastviz-inspector-input",
    attr: { type: "text", placeholder: placeholder || "max", "data-range-max": options?.dataKey ?? label },
  });

  if (options?.optional === true) {
    const clearBtn = row.createEl("button", {
      cls: "fastviz-inspector-icon-btn fastviz-mini-btn",
      text: "×",
      attr: { type: "button", title: g.clearRange, "aria-label": g.clearRange },
    });
    clearBtn.addEventListener("click", () => {
      minInput.value = "";
      maxInput.value = "";
      ctx.session?.patchDocument((draft) => {
        setRange(draft.spec, "", "");
      });
    });
  }

  const commit = (): void => {
    ctx.session?.patchDocument((draft) => {
      setRange(draft.spec, minInput.value.trim(), maxInput.value.trim());
    });
  };
  minInput.addEventListener("change", commit);
  maxInput.addEventListener("change", commit);

  ctx.registerSync((state) => {
    const spec = (state.draftDoc ?? state.lastValidDoc)?.spec ?? {};
    const [curMin, curMax] = getRange(spec);
    if (minInput.value !== curMin) minInput.value = curMin;
    if (maxInput.value !== curMax) maxInput.value = curMax;
  });
}

function readTupleRange(spec: Record<string, unknown>, key: string): [string, string] {
  const val = spec[key];
  if (Array.isArray(val) && val.length === 2) {
    const list = val as unknown[];
    return [strOf(list[0]), strOf(list[1])];
  }
  return ["", ""];
}

function writeTupleRange(spec: Record<string, unknown>, key: string, minRaw: string, maxRaw: string, optional: boolean): void {
  if (minRaw.length === 0 && maxRaw.length === 0) {
    if (optional) delete spec[key];
    return;
  }
  if (minRaw.length === 0 || maxRaw.length === 0) return;
  spec[key] = [parseToken(minRaw), parseToken(maxRaw)];
}

function parseParamEntry(raw: unknown): [number, number, number] {
  if (Array.isArray(raw) && raw.length === 3) {
    const list = raw as unknown[];
    return [Number(list[0]) || 0, Number(list[1]) || 5, Number(list[2]) || 1];
  }
  const obj = asRecord(raw);
  if (obj !== null) {
    const min = typeof obj.min === "number" ? obj.min : 0;
    const max = typeof obj.max === "number" ? obj.max : 5;
    const value = typeof obj.value === "number" ? obj.value : (min + max) / 2;
    return [min, max, value];
  }
  return [0, 5, 1];
}

function renderParamsEditor(ctx: GuidedFormContext): void {
  const g = ctx.ui.inspector.guide;
  const field = createHelpField(ctx.card, g.paramsLabel, g.paramsHelp);
  const rawParams = asRecord(ctx.doc.spec.params) ?? {};
  const entries = Object.entries(rawParams);

  const listEl = field.createDiv({ cls: "fastviz-dynamic-list" });
  for (const [name, rawVal] of entries) {
    const [min, max, cur] = parseParamEntry(rawVal);
    const row = listEl.createDiv({ cls: "fastviz-param-edit-row" });
    row.createSpan({ cls: "fastviz-param-name-pill", text: name });
    const minEl = row.createEl("input", { cls: "fastviz-inspector-number fastviz-mini-num", attr: { type: "number", step: "0.1", "aria-label": `${name} min` } });
    const maxEl = row.createEl("input", { cls: "fastviz-inspector-number fastviz-mini-num", attr: { type: "number", step: "0.1", "aria-label": `${name} max` } });
    const valEl = row.createEl("input", { cls: "fastviz-inspector-number fastviz-mini-num", attr: { type: "number", step: "0.1", "aria-label": `${name} value` } });
    minEl.value = String(min);
    maxEl.value = String(max);
    valEl.value = String(cur);
    const commit = (): void => {
      const nMin = Number.parseFloat(minEl.value);
      const nMax = Number.parseFloat(maxEl.value);
      const nVal = Number.parseFloat(valEl.value);
      if (!Number.isFinite(nMin) || !Number.isFinite(nMax) || nMin >= nMax || !Number.isFinite(nVal)) return;
      ctx.session?.patchDocument((draft) => {
        const params = { ...(asRecord(draft.spec.params) ?? {}) };
        params[name] = [nMin, nMax, clamp(nVal, nMin, nMax)];
        draft.spec.params = params;
      });
    };
    minEl.addEventListener("change", commit);
    maxEl.addEventListener("change", commit);
    valEl.addEventListener("change", commit);
    const rm = row.createEl("button", {
      cls: "fastviz-inspector-icon-btn fastviz-mini-btn",
      text: "×",
      attr: { type: "button", title: g.removeItem, "aria-label": g.removeItem },
    });
    rm.addEventListener("click", () => {
      ctx.session?.patchDocument((draft) => {
        const params = { ...(asRecord(draft.spec.params) ?? {}) };
        delete params[name];
        if (Object.keys(params).length === 0) delete draft.spec.params;
        else draft.spec.params = params;
      });
      ctx.rebuild();
    });
  }

  const addBtn = field.createEl("button", {
    cls: "fastviz-tool-button fastviz-inline-add-btn",
    text: g.addParam,
    attr: { type: "button", "data-action": "add-param" },
  });
  addBtn.addEventListener("click", () => {
    const used = new Set(Object.keys(asRecord(ctx.doc.spec.params) ?? {}));
    const nextName = PARAM_CANDIDATE_NAMES.find((n) => !used.has(n)) ?? `p${used.size + 1}`;
    ctx.session?.patchDocument((draft) => {
      const params = { ...(asRecord(draft.spec.params) ?? {}) };
      params[nextName] = [0.5, 4, 1.5];
      draft.spec.params = params;
    });
    ctx.rebuild();
  });
}

function applySubtype(ctx: GuidedFormContext, docType: FastVizDocumentType, nextSubtype: string, hintPath?: string): void {
  ctx.session?.patchDocument((draft) => {
    draft.spec = switchSubtypeSpec(docType, nextSubtype, draft.spec, ctx.locale, hintPath);
  });
  ctx.rebuild();
}

function renderSourceJumpBtn(ctx: GuidedFormContext, hintText: string): void {
  ctx.card.createDiv({ cls: "fastviz-inspector-hint", text: hintText });
  const btn = ctx.card.createEl("button", {
    cls: "fastviz-tool-button",
    text: ctx.ui.inspector.guide.editInSourceBtn,
    attr: { type: "button" },
  });
  btn.addEventListener("click", () => ctx.switchToSource());
}

function renderPlot2DBuilder(ctx: GuidedFormContext): void {
  const g = ctx.ui.inspector.guide;
  const mode = detectPlot2DMode(ctx.doc.spec);

  addSegmentedSwitch(
    ctx.card,
    g.modeLabel,
    [
      { value: "function", label: g.plotModeFunction },
      { value: "polar", label: g.plotModePolar },
      { value: "implicit", label: g.plotModeImplicit },
      { value: "parametric", label: g.plotModeParametric },
    ],
    mode,
    (next) => applySubtype(ctx, "plot", next),
  );

  if (mode === "function") {
    const field = createHelpField(ctx.card, g.exprLabel, g.exprHelp2d);
    const listEl = field.createDiv({ cls: "fastviz-dynamic-list" });
    const rawY = Array.isArray(ctx.doc.spec.y)
      ? asUnknownList(ctx.doc.spec.y)
      : (ctx.doc.spec.y !== undefined ? [ctx.doc.spec.y] : ["sin(x)"]);

    rawY.forEach((entry, idx) => {
      const row = listEl.createDiv({ cls: "fastviz-list-edit-row" });
      const obj = asRecord(entry);
      const exprText = obj !== null ? (readStr(obj, "expr") || readStr(obj, "y")) : strOf(entry);
      const input = row.createEl("input", {
        cls: "fastviz-inspector-input fastviz-mono-input",
        attr: { type: "text", placeholder: "sin(x)", "data-curve-index": String(idx) },
      });
      input.value = exprText;
      input.addEventListener("change", () => {
        const val = input.value.trim();
        if (val.length === 0) return;
        ctx.session?.patchDocument((draft) => {
          const list = Array.isArray(draft.spec.y)
            ? [...asUnknownList(draft.spec.y)]
            : (draft.spec.y !== undefined ? [draft.spec.y] : []);
          const existing = asRecord(list[idx]);
          list[idx] = existing !== null ? { ...existing, expr: val } : val;
          draft.spec.y = list;
        });
      });
      if (rawY.length > 1) {
        const rm = row.createEl("button", {
          cls: "fastviz-inspector-icon-btn fastviz-mini-btn",
          text: "×",
          attr: { type: "button", title: g.removeItem, "aria-label": g.removeItem },
        });
        rm.addEventListener("click", () => {
          ctx.session?.patchDocument((draft) => {
            const list = Array.isArray(draft.spec.y) ? [...asUnknownList(draft.spec.y)] : [];
            list.splice(idx, 1);
            draft.spec.y = list;
          });
          ctx.rebuild();
        });
      }
    });

    const addBtn = field.createEl("button", {
      cls: "fastviz-tool-button fastviz-inline-add-btn",
      text: g.addCurve,
      attr: { type: "button", "data-action": "add-curve" },
    });
    addBtn.addEventListener("click", () => {
      ctx.session?.patchDocument((draft) => {
        const list = Array.isArray(draft.spec.y)
          ? [...asUnknownList(draft.spec.y)]
          : (draft.spec.y !== undefined ? [draft.spec.y] : []);
        list.push("cos(x)");
        draft.spec.y = list;
      });
      ctx.rebuild();
    });
  } else if (mode === "polar") {
    const field = createHelpField(ctx.card, "r(theta)", g.polarHelp);
    const input = field.createEl("input", { cls: "fastviz-inspector-input fastviz-mono-input", attr: { type: "text" } });
    const first = asRecord(asUnknownList(ctx.doc.spec.polar)[0]);
    input.value = first !== null ? readStr(first, "r") : (typeof ctx.doc.spec.polar === "string" ? ctx.doc.spec.polar : "");
    input.addEventListener("change", () => {
      const val = input.value.trim();
      if (val.length === 0) return;
      ctx.session?.patchDocument((draft) => {
        const list = asUnknownList(draft.spec.polar);
        const obj = asRecord(list[0]) ?? { theta: [0, "2*pi"] };
        draft.spec.polar = [{ ...obj, r: val }, ...list.slice(1)];
      });
    });
    addTogglePill(ctx, ctx.card, ctx.ui.inspector.fieldPolarGrid, "polarGrid");
  } else if (mode === "implicit") {
    const field = createHelpField(ctx.card, g.exprLabel, g.implicitHelp2d);
    const input = field.createEl("input", { cls: "fastviz-inspector-input fastviz-mono-input", attr: { type: "text" } });
    const first = asRecord(asUnknownList(ctx.doc.spec.implicit)[0]);
    input.value = first !== null ? readStr(first, "expr") : "";
    input.addEventListener("change", () => {
      const val = input.value.trim();
      if (val.length === 0) return;
      ctx.session?.patchDocument((draft) => {
        const list = asUnknownList(draft.spec.implicit);
        const obj = asRecord(list[0]) ?? {};
        draft.spec.implicit = [{ ...obj, expr: val }, ...list.slice(1)];
      });
    });
  } else {
    const field = createHelpField(ctx.card, g.plotModeParametric, g.parametricHelp2d);
    const first = asRecord(asUnknownList(ctx.doc.spec.parametric)[0]) ?? { x: "cos(t)", y: "sin(t)", t: [0, "2*pi"] };
    for (const axis of ["x", "y"] as const) {
      const row = field.createDiv({ cls: "fastviz-inline-pair" });
      row.createSpan({ cls: "fastviz-param-name-pill", text: `${axis}(t)` });
      const inp = row.createEl("input", { cls: "fastviz-inspector-input fastviz-mono-input", attr: { type: "text" } });
      inp.value = readStr(first, axis);
      inp.addEventListener("change", () => {
        const val = inp.value.trim();
        if (val.length === 0) return;
        ctx.session?.patchDocument((draft) => {
          const list = asUnknownList(draft.spec.parametric);
          const cur = asRecord(list[0]) ?? { x: "cos(t)", y: "sin(t)", t: [0, "2*pi"] };
          draft.spec.parametric = [{ ...cur, [axis]: val }, ...list.slice(1)];
        });
      });
    }
  }

  addRangePair(ctx, ctx.card, g.xRangeLabel, g.xRangeHelp, (s) => readTupleRange(s, "x"), (s, a, b) => writeTupleRange(s, "x", a, b, false), { dataKey: "x" });
  addRangePair(ctx, ctx.card, g.yRangeLabel, g.yRangeHelp2d, (s) => readTupleRange(s, "yRange"), (s, a, b) => writeTupleRange(s, "yRange", a, b, true), { optional: true, dataKey: "yRange" });
  renderParamsEditor(ctx);
}

function renderPlot3DBuilder(ctx: GuidedFormContext): void {
  const g = ctx.ui.inspector.guide;
  const mode = detectPlot3DMode(ctx.doc.spec);

  addSegmentedSwitch(
    ctx.card,
    g.modeLabel,
    [
      { value: "explicit", label: g.plot3dModeExplicit },
      { value: "implicit", label: g.plot3dModeImplicit },
      { value: "parametric", label: g.plot3dModeParametric },
    ],
    mode,
    (next) => applySubtype(ctx, "plot3d", next),
  );

  if (mode === "explicit") {
    const field = createHelpField(ctx.card, "z = f(x, y)", g.exprHelp3d);
    const input = field.createEl("input", { cls: "fastviz-inspector-input fastviz-mono-input", attr: { type: "text", "data-spec-key": "z" } });
    const zVal = ctx.doc.spec.z;
    const zObj = Array.isArray(zVal) ? asRecord(asUnknownList(zVal)[0]) : asRecord(zVal);
    input.value = zObj !== null ? (readStr(zObj, "expr") || readStr(zObj, "z")) : (Array.isArray(zVal) ? strOf(asUnknownList(zVal)[0]) : readStr(ctx.doc.spec, "z"));
    input.addEventListener("change", () => {
      const val = input.value.trim();
      if (val.length === 0) return;
      ctx.session?.patchDocument((draft) => {
        draft.spec.z = val;
      });
    });
  } else if (mode === "implicit") {
    const field = createHelpField(ctx.card, "F(x, y, z) = c", g.implicitHelp3d);
    const input = field.createEl("input", { cls: "fastviz-inspector-input fastviz-mono-input", attr: { type: "text" } });
    const imp = asRecord(ctx.doc.spec.implicit) ?? asRecord(asUnknownList(ctx.doc.spec.implicit)[0]);
    input.value = imp !== null ? readStr(imp, "expr") : readStr(ctx.doc.spec, "implicit");
    input.addEventListener("change", () => {
      const val = input.value.trim();
      if (val.length === 0) return;
      ctx.session?.patchDocument((draft) => {
        const cur = asRecord(draft.spec.implicit) ?? { resolution: 26 };
        draft.spec.implicit = { ...cur, expr: val };
      });
    });
  } else {
    const field = createHelpField(ctx.card, g.plot3dModeParametric, g.parametricHelp3d);
    const param = asRecord(ctx.doc.spec.parametric) ?? asRecord(asUnknownList(ctx.doc.spec.parametric)[0]) ?? {};
    for (const axis of ["x", "y", "z"] as const) {
      const row = field.createDiv({ cls: "fastviz-inline-pair" });
      row.createSpan({ cls: "fastviz-param-name-pill", text: `${axis}(u,v)` });
      const inp = row.createEl("input", { cls: "fastviz-inspector-input fastviz-mono-input", attr: { type: "text" } });
      inp.value = readStr(param, axis);
      inp.addEventListener("change", () => {
        const val = inp.value.trim();
        if (val.length === 0) return;
        ctx.session?.patchDocument((draft) => {
          const cur = asRecord(draft.spec.parametric) ?? { u: [0, "2*pi"], v: [0, "2*pi"] };
          draft.spec.parametric = { ...cur, [axis]: val };
        });
      });
    }
  }

  addRangePair(ctx, ctx.card, g.xRangeLabel, g.xRangeHelp, (s) => readTupleRange(s, "x"), (s, a, b) => writeTupleRange(s, "x", a, b, false), { dataKey: "x" });
  addRangePair(ctx, ctx.card, g.yRangeLabel, g.yRangeHelp3d, (s) => readTupleRange(s, "y"), (s, a, b) => writeTupleRange(s, "y", a, b, false), { dataKey: "y" });
  addRangePair(ctx, ctx.card, g.zRangeLabel, g.zRangeHelp, (s) => readTupleRange(s, "zRange"), (s, a, b) => writeTupleRange(s, "zRange", a, b, true), { optional: true, dataKey: "zRange" });
  addNumberSlider(ctx, ctx.card, ctx.ui.inspector.fieldResolution, "resolution", 10, 200, 5, 50);
  addNumberSlider(ctx, ctx.card, ctx.ui.inspector.fieldOpacity, "opacity", 0.05, 1, 0.05, 1);
  renderParamsEditor(ctx);
}

function renderVennBuilder(ctx: GuidedFormContext): void {
  const ins = ctx.ui.inspector;
  const g = ins.guide;
  const curLayout = readStr(ctx.doc.spec, "layout");
  addSegmentedSwitch(
    ctx.card,
    ins.fieldVennLayout,
    VENN_LAYOUTS.map((v) => ({ value: v, label: v || ins.optionDefault })),
    curLayout,
    (next) => {
      ctx.session?.patchDocument((draft) => {
        if (next.length === 0) delete draft.spec.layout;
        else draft.spec.layout = next;
      });
      ctx.rebuild();
    },
    undefined,
    "layout",
  );

  const setsField = createHelpField(ctx.card, g.setsLabel);
  const rawSets = asUnknownList(ctx.doc.spec.sets);
  rawSets.forEach((raw, idx) => {
    const setObj = asRecord(raw);
    if (setObj === null) return;
    const row = setsField.createDiv({ cls: "fastviz-list-edit-row" });
    const idBadge = row.createSpan({ cls: "fastviz-param-name-pill", text: readStr(setObj, "id") || String.fromCharCode(65 + idx) });
    idBadge.title = readStr(setObj, "label");
    const elemInput = row.createEl("input", {
      cls: "fastviz-inspector-input",
      attr: { type: "text", placeholder: g.setElementsPlaceholder },
    });
    const elems = asUnknownList(setObj.elements).map(String).join(", ");
    elemInput.value = elems;
    elemInput.addEventListener("change", () => {
      const parsed = elemInput.value.split(",").map((t) => t.trim()).filter(Boolean);
      ctx.session?.patchDocument((draft) => {
        const nextSets = asUnknownList(draft.spec.sets).map((s, i) => (
          i === idx && asRecord(s) !== null ? { ...asRecord(s)!, elements: parsed } : s
        ));
        draft.spec.sets = nextSets;
      });
    });
    if (rawSets.length > 2) {
      const rm = row.createEl("button", { cls: "fastviz-inspector-icon-btn fastviz-mini-btn", text: "×", attr: { type: "button", title: g.removeItem } });
      rm.addEventListener("click", () => {
        ctx.session?.patchDocument((draft) => {
          const nextSets = asUnknownList(draft.spec.sets).filter((_, i) => i !== idx);
          draft.spec.sets = nextSets;
        });
        ctx.rebuild();
      });
    }
  });

  if (rawSets.length < 4 && rawSets.every((s) => asRecord(s)?.elements !== undefined)) {
    const addBtn = setsField.createEl("button", { cls: "fastviz-tool-button fastviz-inline-add-btn", text: g.addSet, attr: { type: "button" } });
    addBtn.addEventListener("click", () => {
      const nextId = String.fromCharCode(65 + rawSets.length);
      ctx.session?.patchDocument((draft) => {
        draft.spec.sets = [...asUnknownList(draft.spec.sets), { id: nextId, label: nextId, elements: ["3", "5"] }];
      });
      ctx.rebuild();
    });
  }

  const hlField = createHelpField(ctx.card, ins.fieldVennHighlight, g.highlightHelp);
  const hlInput = hlField.createEl("input", { cls: "fastviz-inspector-input fastviz-mono-input", attr: { type: "text", "data-spec-key": "highlight" } });
  hlInput.addEventListener("input", () => {
    const v = hlInput.value.trim();
    ctx.session?.patchDocument((draft) => {
      if (v.length === 0) delete draft.spec.highlight;
      else draft.spec.highlight = v;
    });
  });
  const chipRow = hlField.createDiv({ cls: "fastviz-toggle-row" });
  for (const expr of ["A & B", "A | B", "A - B", ""]) {
    const chip = chipRow.createEl("button", {
      cls: "fastviz-toggle-pill",
      text: expr || g.clearRange,
      attr: { type: "button" },
    });
    chip.addEventListener("click", () => {
      ctx.session?.patchDocument((draft) => {
        if (expr.length === 0) delete draft.spec.highlight;
        else draft.spec.highlight = expr;
      });
    });
  }
  ctx.registerSync((state) => {
    const cur = readStr((state.draftDoc ?? state.lastValidDoc)?.spec ?? {}, "highlight");
    if (hlInput.value !== cur) hlInput.value = cur;
  });
}

function renderTreeBuilder(ctx: GuidedFormContext): void {
  const ins = ctx.ui.inspector;
  const g = ins.guide;
  const curKind = readStr(ctx.doc.spec, "kind") || "bst";
  addSubtypeSelect(ctx.card, ins.fieldTreeKind, "kind", TREE_KINDS, curKind, (v) => v, (next) => applySubtype(ctx, "tree", next));

  if (curKind === "trie") {
    const field = createHelpField(ctx.card, g.treeWordsLabel, g.treeWordsHelp);
    const inp = field.createEl("input", { cls: "fastviz-inspector-input", attr: { type: "text" } });
    inp.value = asUnknownList(ctx.doc.spec.words).map(String).join(", ");
    inp.addEventListener("change", () => {
      const words = inp.value.split(",").map((w) => w.trim()).filter(Boolean);
      if (words.length === 0) return;
      ctx.session?.patchDocument((draft) => { draft.spec.words = words; });
    });
  } else if (curKind === "segment" || curKind === "btree" || curKind === "bplustree") {
    renderSourceJumpBtn(ctx, g.treeComplexHint);
  } else {
    const field = createHelpField(ctx.card, g.treeNodesLabel, g.treeNodesHelp);
    const inp = field.createEl("input", { cls: "fastviz-inspector-input fastviz-mono-input", attr: { type: "text" } });
    inp.value = asUnknownList(ctx.doc.spec.nodes).map((n) => (n === null ? "null" : strOf(n))).join(", ");
    inp.addEventListener("change", () => {
      const nodes = inp.value.split(",").map((t) => {
        const s = t.trim();
        return s.toLowerCase() === "null" ? null : parseToken(s);
      });
      if (nodes.length === 0 || nodes[0] === null) return;
      ctx.session?.patchDocument((draft) => { draft.spec.nodes = nodes; });
    });
  }

  addSubtypeSelect(
    ctx.card,
    ins.fieldTreeTraverse,
    "traverse",
    TREE_TRAVERSE_OPTIONS,
    readStr(ctx.doc.spec, "traverse"),
    (v) => v || ins.optionDefault,
    (next) => {
      ctx.session?.patchDocument((draft) => {
        if (next.length === 0) delete draft.spec.traverse;
        else draft.spec.traverse = next;
      });
    },
  );
  addTogglePill(ctx, ctx.card, ins.fieldTreeNullLeaves, "showNullLeaves");
}

function parseArrowLines(text: string): Array<[string, string] | [string, string, string]> {
  const out: Array<[string, string] | [string, string, string]> = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    const m = /^([^->:]+?)\s*->\s*([^:]+?)(?:\s*:\s*(.+))?$/.exec(trimmed);
    if (m === null) continue;
    const from = (m[1] ?? "").trim();
    const to = (m[2] ?? "").trim();
    const label = (m[3] ?? "").trim();
    if (from.length === 0 || to.length === 0) continue;
    out.push(label.length > 0 ? [from, to, label] : [from, to]);
  }
  return out;
}

function formatArrowLines(raw: unknown): string {
  return asUnknownList(raw)
    .filter((item): item is unknown[] => Array.isArray(item) && item.length >= 2)
    .map((e) => {
      const label = strOf(e[2]).trim();
      return label.length > 0 ? `${strOf(e[0])} -> ${strOf(e[1])} : ${label}` : `${strOf(e[0])} -> ${strOf(e[1])}`;
    })
    .join("\n");
}

function renderDsBuilder(ctx: GuidedFormContext): void {
  const ins = ctx.ui.inspector;
  const g = ins.guide;
  const subtype = normalizeDsSubtypeForUi(readStr(ctx.doc.spec, "type"));
  addSubtypeSelect(ctx.card, ins.fieldDsType, "type", DS_SUBTYPES, subtype, (v) => v, (next) => applySubtype(ctx, "ds", next));

  if (subtype === "array" || subtype === "linked-list" || subtype === "stack" || subtype === "queue" || subtype === "deque") {
    const key = subtype === "stack" || subtype === "queue" || subtype === "deque" ? "items" : "values";
    const field = createHelpField(ctx.card, g.dsItemsLabel, g.dsItemsHelp);
    const inp = field.createEl("input", { cls: "fastviz-inspector-input fastviz-mono-input", attr: { type: "text" } });
    const raw = asUnknownList(ctx.doc.spec.values ?? ctx.doc.spec.items);
    inp.value = raw.map(String).join(", ");
    inp.addEventListener("change", () => {
      const items = inp.value.split(",").map((t) => (key === "items" ? t.trim() : parseToken(t))).filter((v) => String(v).length > 0);
      if (items.length === 0) return;
      ctx.session?.patchDocument((draft) => { draft.spec[key] = items; });
    });
    if (subtype === "linked-list") addTogglePill(ctx, ctx.card, g.dsDoubly, "doubly");
  } else if (subtype === "graph") {
    addTogglePill(ctx, ctx.card, g.dsDirected, "directed");
    const nField = createHelpField(ctx.card, g.dsNodesLabel);
    const nInp = nField.createEl("input", { cls: "fastviz-inspector-input fastviz-mono-input", attr: { type: "text" } });
    nInp.value = asUnknownList(ctx.doc.spec.nodes).map((n) => (asRecord(n) !== null ? readStr(asRecord(n)!, "id") : String(n))).join(", ");
    nInp.addEventListener("change", () => {
      const nodes = nInp.value.split(",").map((t) => t.trim()).filter(Boolean);
      if (nodes.length === 0) return;
      ctx.session?.patchDocument((draft) => { draft.spec.nodes = nodes; });
    });
    const eField = createHelpField(ctx.card, g.dsEdgesLabel, g.dsEdgesHelp);
    const area = eField.createEl("textarea", { cls: "fastviz-source-editor fastviz-mini-textarea", attr: { spellcheck: "false" } });
    area.value = formatArrowLines(ctx.doc.spec.edges);
    area.addEventListener("change", () => {
      const edges = parseArrowLines(area.value);
      ctx.session?.patchDocument((draft) => { draft.spec.edges = edges; });
    });
  } else if (subtype === "fsm") {
    const inField = createHelpField(ctx.card, g.dsFsmInput);
    const inInp = inField.createEl("input", { cls: "fastviz-inspector-input fastviz-mono-input", attr: { type: "text" } });
    inInp.value = readStr(ctx.doc.spec, "input");
    inInp.addEventListener("input", () => {
      ctx.session?.patchDocument((draft) => { draft.spec.input = inInp.value; });
    });
    const sField = createHelpField(ctx.card, g.dsFsmStart);
    const sInp = sField.createEl("input", { cls: "fastviz-inspector-input fastviz-mono-input", attr: { type: "text" } });
    sInp.value = readStr(ctx.doc.spec, "start");
    sInp.addEventListener("change", () => {
      const v = sInp.value.trim();
      if (v.length === 0) return;
      ctx.session?.patchDocument((draft) => { draft.spec.start = v; });
    });
    const aField = createHelpField(ctx.card, g.dsFsmAccept);
    const aInp = aField.createEl("input", { cls: "fastviz-inspector-input fastviz-mono-input", attr: { type: "text" } });
    aInp.value = asUnknownList(ctx.doc.spec.accept).map(String).join(", ");
    aInp.addEventListener("change", () => {
      const accept = aInp.value.split(",").map((t) => t.trim()).filter(Boolean);
      ctx.session?.patchDocument((draft) => { draft.spec.accept = accept; });
    });
    const tField = createHelpField(ctx.card, g.dsFsmTransitions, g.dsFsmHelp);
    const area = tField.createEl("textarea", { cls: "fastviz-source-editor fastviz-mini-textarea", attr: { spellcheck: "false" } });
    area.value = formatArrowLines(ctx.doc.spec.transitions);
    area.addEventListener("change", () => {
      const transitions = parseArrowLines(area.value);
      if (transitions.length === 0) return;
      ctx.session?.patchDocument((draft) => { draft.spec.transitions = transitions; });
    });
  } else {
    addSegmentedSwitch(
      ctx.card,
      g.dsHashMode,
      [{ value: "chaining", label: "chaining" }, { value: "probing", label: "probing" }],
      readStr(ctx.doc.spec, "mode") || "chaining",
      (next) => { ctx.session?.patchDocument((draft) => { draft.spec.mode = next; }); ctx.rebuild(); },
    );
    addNumberSlider(ctx, ctx.card, g.dsHashSize, "size", 2, 16, 1, 5);
  }
}

function renderMemBuilder(ctx: GuidedFormContext): void {
  const ins = ctx.ui.inspector;
  const g = ins.guide;
  const mode = detectMemSubtypeForUi(ctx.doc.spec);
  addSegmentedSwitch(
    ctx.card,
    ins.fieldMemMode,
    MEM_MODES.map((m) => ({ value: m, label: m })),
    mode,
    (next) => applySubtype(ctx, "mem", next),
  );

  if (mode === "bitfield") {
    addSubtypeSelect(ctx.card, g.memPreset, "preset", MEM_PRESETS, readStr(ctx.doc.spec, "preset") || "ieee754-fp32", (v) => v, (next) => {
      ctx.session?.patchDocument((draft) => {
        draft.spec.preset = next;
        if (next.startsWith("ieee754-")) {
          if (draft.spec.floatValue === undefined) draft.spec.floatValue = 3.1415926;
        } else {
          delete draft.spec.floatValue;
        }
      });
    });
    const fField = createHelpField(ctx.card, g.memFloatValue);
    const fInp = fField.createEl("input", { cls: "fastviz-inspector-input fastviz-mono-input", attr: { type: "number", step: "any" } });
    fInp.value = readStr(ctx.doc.spec, "floatValue");
    fInp.addEventListener("change", () => {
      const n = Number.parseFloat(fInp.value);
      if (!Number.isFinite(n)) return;
      ctx.session?.patchDocument((draft) => { draft.spec.floatValue = n; });
    });
  } else if (mode === "struct") {
    const sField = createHelpField(ctx.card, g.memStructLabel, g.memStructHelp);
    const area = sField.createEl("textarea", { cls: "fastviz-source-editor fastviz-mini-textarea", attr: { spellcheck: "false" } });
    area.value = readStr(ctx.doc.spec, "struct");
    area.addEventListener("change", () => {
      const val = area.value.trim();
      if (val.length === 0) return;
      ctx.session?.patchDocument((draft) => { draft.spec.struct = val; });
    });
    addSegmentedSwitch(ctx.card, g.memArch, MEM_ARCHS.map((a) => ({ value: a, label: a })), readStr(ctx.doc.spec, "arch") || "x64", (next) => {
      ctx.session?.patchDocument((draft) => { draft.spec.arch = next; });
      ctx.rebuild();
    }, undefined, "arch");
    addSubtypeSelect(ctx.card, g.memPack, "pack", MEM_PACKS, readStr(ctx.doc.spec, "pack") || "auto", (v) => v, (next) => {
      ctx.session?.patchDocument((draft) => { draft.spec.pack = next === "auto" ? "auto" : Number(next); });
    });
    addTogglePill(ctx, ctx.card, g.memCompareOptimal, "compareOptimal");
  } else {
    renderSourceJumpBtn(ctx, g.memRegionsHint);
  }
}

function renderMatrixBuilder(ctx: GuidedFormContext): void {
  const ins = ctx.ui.inspector;
  const g = ins.guide;
  const mode = readStr(ctx.doc.spec, "mode") === "transform" ? "transform" : "matrix";
  addSegmentedSwitch(
    ctx.card,
    ins.fieldMatrixMode,
    MATRIX_MODES.map((m) => ({ value: m, label: m })),
    mode,
    (next) => applySubtype(ctx, "matrix", next),
  );

  if (mode === "matrix") {
    addTogglePill(ctx, ctx.card, ins.fieldMatrixHeatmap, "heatmap");
    const rField = createHelpField(ctx.card, g.matrixRowsLabel, g.matrixRowsHelp);
    const area = rField.createEl("textarea", { cls: "fastviz-source-editor fastviz-mini-textarea", attr: { spellcheck: "false" } });
    const rows = asUnknownList(ctx.doc.spec.data).filter(Array.isArray) as unknown[][];
    area.value = rows.map((row) => row.map(String).join(", ")).join("\n");
    area.addEventListener("change", () => {
      const parsed = area.value
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => line.split(",").map((c) => parseToken(c)));
      if (parsed.length === 0) return;
      ctx.session?.patchDocument((draft) => { draft.spec.data = parsed; });
    });
  } else {
    const mField = createHelpField(ctx.card, g.matrixTransformLabel);
    const grid = mField.createDiv({ cls: "fastviz-mat2-grid" });
    const rawMat = asUnknownList(ctx.doc.spec.matrix);
    const row0 = asUnknownList(rawMat[0]);
    const row1 = asUnknownList(rawMat[1]);
    const vals = [Number(row0[0]) || 1, Number(row0[1]) || 0, Number(row1[0]) || 0, Number(row1[1]) || 1];
    const inputs = vals.map((v, i) => {
      const inp = grid.createEl("input", { cls: "fastviz-inspector-number", attr: { type: "number", step: "0.1", "aria-label": `m${i}` } });
      inp.value = String(v);
      return inp;
    });
    const commit = (): void => {
      const nums = inputs.map((el) => Number.parseFloat(el.value));
      if (nums.some((n) => !Number.isFinite(n))) return;
      ctx.session?.patchDocument((draft) => {
        draft.spec.matrix = [[nums[0], nums[1]], [nums[2], nums[3]]];
      });
    };
    for (const inp of inputs) inp.addEventListener("change", commit);
    addNumberSlider(ctx, ctx.card, g.matrixInitialT, "initialT", 0, 1, 0.05, 1);
    addTogglePill(ctx, ctx.card, g.matrixEigenvectors, "showEigenvectors");
    addTogglePill(ctx, ctx.card, g.matrixUnitCircle, "showUnitCircle");
  }
}

function renderPipelineBuilder(ctx: GuidedFormContext): void {
  const ins = ctx.ui.inspector;
  const g = ins.guide;
  const mode = detectPipelineSourceMode(ctx.doc.spec);
  addSegmentedSwitch(
    ctx.card,
    g.modeLabel,
    [
      { value: "inline", label: g.pipelineModeInline },
      { value: "file", label: g.pipelineModeFile },
    ],
    mode,
    (next) => {
      const jsonFiles = listVaultFilesByExt(ctx.app, /\.json$/i);
      applySubtype(ctx, "pipeline", next, jsonFiles[0]);
    },
  );

  if (mode === "file") {
    const jsonFiles = listVaultFilesByExt(ctx.app, /\.json$/i);
    const field = createHelpField(ctx.card, g.pipelineFileLabel, g.pipelineFileHelp);
    if (jsonFiles.length > 0) {
      const picker = field.createEl("select", { cls: "fastviz-inspector-select" });
      for (const path of jsonFiles) picker.createEl("option", { text: path, attr: { value: path } });
      const cur = readStr(ctx.doc.spec, "data");
      if (jsonFiles.includes(cur)) picker.value = cur;
      picker.addEventListener("change", () => {
        ctx.session?.patchDocument((draft) => { draft.spec.data = picker.value; });
      });
    } else {
      field.createDiv({ cls: "fastviz-inspector-hint", text: g.pipelineFilePickerEmpty });
    }
    const input = field.createEl("input", { cls: "fastviz-inspector-input fastviz-mono-input", attr: { type: "text", "data-spec-key": "data" } });
    input.value = readStr(ctx.doc.spec, "data");
    input.addEventListener("change", () => {
      const val = input.value.trim();
      if (val.length === 0) return;
      ctx.session?.patchDocument((draft) => { draft.spec.data = val; });
    });
  } else {
    const topo = asRecord(ctx.doc.spec.topology) ?? {};
    const sched = asRecord(ctx.doc.spec.schedule) ?? {};
    addSegmentedSwitch(
      ctx.card,
      g.pipelineLayout,
      PIPELINE_LAYOUTS.map((l) => ({ value: l, label: l })),
      readStr(topo, "layout") || "isometric",
      (next) => {
        ctx.session?.patchDocument((draft) => {
          draft.spec.topology = { ...(asRecord(draft.spec.topology) ?? {}), layout: next };
        });
        ctx.rebuild();
      },
      undefined,
      "layout",
    );
    addSegmentedSwitch(
      ctx.card,
      g.pipelineTimeUnit,
      PIPELINE_UNITS.map((u) => ({ value: u, label: u })),
      readStr(sched, "timeUnit") || "step",
      (next) => {
        ctx.session?.patchDocument((draft) => {
          draft.spec.schedule = { ...(asRecord(draft.spec.schedule) ?? {}), timeUnit: next };
        });
        ctx.rebuild();
      },
      undefined,
      "timeUnit",
    );
    renderSourceJumpBtn(ctx, g.pipelineInlineHint);
  }
}

function renderHtmlBuilder(ctx: GuidedFormContext): void {
  const ins = ctx.ui.inspector;
  const g = ins.guide;
  const mode = detectHtmlSourceMode(ctx.doc.spec);
  addSegmentedSwitch(
    ctx.card,
    g.modeLabel,
    [
      { value: "inline", label: g.htmlSourceInline },
      { value: "file", label: g.htmlSourceFile },
    ],
    mode,
    (next) => {
      const htmlFiles = listVaultFilesByExt(ctx.app, /\.html?$/i);
      applySubtype(ctx, "html", next, htmlFiles[0]);
    },
    undefined,
    "htmlSourceMode",
  );

  if (mode === "file") {
    const htmlFiles = listVaultFilesByExt(ctx.app, /\.html?$/i);
    const field = createHelpField(ctx.card, g.htmlFilePickerLabel);
    if (htmlFiles.length > 0) {
      const picker = field.createEl("select", { cls: "fastviz-inspector-select", attr: { "data-html-picker": "true" } });
      for (const path of htmlFiles) picker.createEl("option", { text: path, attr: { value: path } });
      const cur = readStr(ctx.doc.spec, "src");
      if (htmlFiles.includes(cur)) picker.value = cur;
      picker.addEventListener("change", () => {
        ctx.session?.patchDocument((draft) => {
          delete draft.spec.html;
          draft.spec.src = picker.value;
        });
      });
    } else {
      field.createDiv({ cls: "fastviz-inspector-hint", text: g.htmlFilePickerEmpty });
    }
    const input = field.createEl("input", { cls: "fastviz-inspector-input fastviz-mono-input", attr: { type: "text", "data-spec-key": "src" } });
    input.value = readStr(ctx.doc.spec, "src");
    input.addEventListener("change", () => {
      const val = input.value.trim();
      if (val.length === 0) return;
      ctx.session?.patchDocument((draft) => {
        delete draft.spec.html;
        draft.spec.src = val;
      });
    });
  } else {
    const tplField = createHelpField(ctx.card, g.htmlCdnTemplates, g.htmlCdnHelp);
    const chipRow = tplField.createDiv({ cls: "fastviz-toggle-row" });
    for (const starter of HTML_CDN_STARTERS) {
      const chip = chipRow.createEl("button", {
        cls: "fastviz-toggle-pill",
        text: starter.label[ctx.locale],
        attr: { type: "button", "data-html-starter": starter.id },
      });
      chip.addEventListener("click", () => {
        ctx.session?.patchDocument((draft) => {
          delete draft.spec.src;
          draft.spec.html = starter.html(ctx.locale);
          draft.spec.network = starter.network;
        });
        ctx.rebuild();
      });
    }
    const editBtn = tplField.createEl("button", {
      cls: "fastviz-tool-button fastviz-inline-add-btn",
      text: g.editInSourceBtn,
      attr: { type: "button" },
    });
    editBtn.addEventListener("click", () => ctx.switchToSource());
  }

  addSegmentedSwitch(
    ctx.card,
    ins.fieldHtmlNetwork,
    [
      { value: "none", label: g.htmlNetworkOffline },
      { value: "cdn", label: g.htmlNetworkCdn },
    ],
    readStr(ctx.doc.spec, "network") === "cdn" ? "cdn" : "none",
    (next) => {
      ctx.session?.patchDocument((draft) => { draft.spec.network = next; });
      ctx.rebuild();
    },
    g.htmlNetworkHelp,
    "network",
  );
  addTogglePill(ctx, ctx.card, ins.fieldHtmlUi, "ui");
}

export function renderGuidedSpecSection(ctx: GuidedFormContext): void {
  switch (ctx.doc.type) {
    case "plot": renderPlot2DBuilder(ctx); break;
    case "plot3d": renderPlot3DBuilder(ctx); break;
    case "venn": renderVennBuilder(ctx); break;
    case "tree": renderTreeBuilder(ctx); break;
    case "ds": renderDsBuilder(ctx); break;
    case "mem": renderMemBuilder(ctx); break;
    case "matrix": renderMatrixBuilder(ctx); break;
    case "pipeline": renderPipelineBuilder(ctx); break;
    case "html": renderHtmlBuilder(ctx); break;
  }
}
