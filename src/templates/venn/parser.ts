import { FastVizError } from "../../core/errors";
import { PLOT_STYLES, type PlotStyle } from "../../core/types";
import type { TemplateLoadContext } from "../index";
import {
  compileBoolExpr,
  formatAtomicRegionExpression,
  generateVennPresets,
  parseBoolExpr,
  type BoolAstNode,
  type VennSetRef,
} from "./boolExpr";
import type {
  VennAtomicRegion,
  VennLayoutMode,
  VennPreset,
  VennPresetMode,
  VennSetSpec,
  VennSpec,
  VennUniverseSpec,
} from "./schema";

const L2_ALLOWED_KEYS = new Set([
  "template",
  "title",
  "subtitle",
  "height",
  "style",
  "layout",
  "universe",
  "sets",
  "intersections",
  "regions",
  "highlight",
  "presets",
]);

const INTERSECTION_KEY_OP_RE = /[&∩|∪^⊕△\\!~¬,]|\s-\s/;

interface RawSetDraft {
  id: string;
  label: string;
  color?: string;
  size: number | null;
  elements: string[];
  hasElements: boolean;
  hasSize: boolean;
}

interface RawRegionDraft {
  key: string;
  size: number | null;
  label: string | null;
  elements: string[];
  exclusive: boolean;
  fromRegionsField: boolean;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function popcount(n: number): number {
  let x = n >>> 0;
  let c = 0;
  while (x !== 0) {
    x &= x - 1;
    c += 1;
  }
  return c;
}

function parsePlotStyle(raw: unknown): PlotStyle | null {
  if (raw === undefined || raw === null || raw === "") return null;
  if (typeof raw !== "string") {
    throw new FastVizError("CONFIG_INVALID", "style 必须是有效的配色名称。");
  }
  const lowered = raw.trim().toLowerCase();
  if ((PLOT_STYLES as readonly string[]).includes(lowered)) {
    return lowered as PlotStyle;
  }
  throw new FastVizError(
    "CONFIG_INVALID",
    `未知的 style “${raw}”。`,
    { hint: `可选值：${PLOT_STYLES.join(", ")}` },
  );
}

function parseHeight(raw: unknown): number {
  if (raw === undefined || raw === null) return 380;
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    throw new FastVizError("CONFIG_INVALID", "height 必须是有限数字。");
  }
  const rounded = Math.round(raw);
  if (rounded < 200 || rounded > 1200) {
    throw new FastVizError("CONFIG_LIMIT", "height 必须在 200 到 1200 像素之间。");
  }
  return rounded;
}

function splitListText(text: string): string[] {
  const trimmed = text.trim();
  const unwrapped =
    (trimmed.startsWith("[") && trimmed.endsWith("]"))
    || (trimmed.startsWith("{") && trimmed.endsWith("}"))
      ? trimmed.slice(1, -1)
      : trimmed;

  const items: string[] = [];
  let buf = "";
  let quote: string | null = null;
  for (let i = 0; i < unwrapped.length; i += 1) {
    const ch = unwrapped[i];
    if (quote !== null) {
      if (ch === quote) quote = null;
      else buf += ch;
      continue;
    }
    if (ch === "\"" || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === "," || ch === "，" || ch === ";") {
      const token = buf.trim();
      if (token.length > 0) items.push(token);
      buf = "";
      continue;
    }
    buf += ch;
  }
  const last = buf.trim();
  if (last.length > 0) items.push(last);
  return items;
}

function dedupeStrings(items: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const cleaned = raw.trim();
    if (cleaned.length === 0 || seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
  }
  return out;
}

function parseElementArray(raw: unknown, fieldName: string): string[] {
  if (Array.isArray(raw)) {
    const out: string[] = [];
    for (const item of raw) {
      if (typeof item === "string" || typeof item === "number" || typeof item === "boolean") {
        out.push(String(item).trim());
      } else if (item !== null && item !== undefined) {
        throw new FastVizError("CONFIG_INVALID", `${fieldName} 中的元素必须是字符串或数字。`);
      }
    }
    return dedupeStrings(out);
  }
  if (typeof raw === "string") {
    return dedupeStrings(splitListText(raw));
  }
  throw new FastVizError("CONFIG_INVALID", `${fieldName} 必须是元素数组或逗号分隔字符串。`);
}

function parseNonNegativeNumber(raw: unknown, fieldName: string): number {
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0) {
    throw new FastVizError("CONFIG_INVALID", `${fieldName} 必须是非负有限数字。`);
  }
  return raw;
}

/**
 * Fallback line-by-line parser for L1 plain-text blocks when YAML parsing returns null
 * (e.g. unquoted special keys or unit tests passing raw L1 text).
 */
function parseL1FallbackText(source: string): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed.length === 0 || trimmed.startsWith("#")) continue;
    const colonIdx = trimmed.indexOf(":");
    const eqIdx = trimmed.indexOf("=");
    let sepIdx = -1;
    if (colonIdx > 0 && (eqIdx === -1 || colonIdx < eqIdx)) sepIdx = colonIdx;
    else if (eqIdx > 0) sepIdx = eqIdx;
    if (sepIdx <= 0) {
      throw new FastVizError("CONFIG_INVALID", `无法解析行 “${trimmed}”，请使用 “集合名: [元素1, 元素2]” 或 YAML 格式。`);
    }
    const key = trimmed.slice(0, sepIdx).trim().replace(/^["']|["']$/g, "");
    const valStr = trimmed.slice(sepIdx + 1).trim();
    if (key.length === 0) continue;

    if (
      (valStr.startsWith("[") && valStr.endsWith("]"))
      || (valStr.startsWith("{") && valStr.endsWith("}"))
    ) {
      result[key] = splitListText(valStr);
    } else if (/^-?\d+(?:\.\d+)?$/.test(valStr)) {
      result[key] = Number(valStr);
    } else {
      result[key] = valStr.replace(/^["']|["']$/g, "");
    }
  }
  return result;
}

function parseSetValue(id: string, value: unknown): RawSetDraft {
  const cleanId = id.trim();
  if (cleanId.length === 0) {
    throw new FastVizError("CONFIG_INVALID", "集合 id 不能为空。");
  }

  if (Array.isArray(value)) {
    const elements = parseElementArray(value, `集合 ${cleanId}`);
    return {
      id: cleanId,
      label: cleanId,
      size: elements.length,
      elements,
      hasElements: true,
      hasSize: true,
    };
  }

  if (typeof value === "number") {
    const size = parseNonNegativeNumber(value, `集合 ${cleanId}`);
    return {
      id: cleanId,
      label: cleanId,
      size,
      elements: [],
      hasElements: false,
      hasSize: true,
    };
  }

  if (typeof value === "string") {
    const trimmed = value.trim();
    if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
      const size = Number(trimmed);
      return {
        id: cleanId,
        label: cleanId,
        size,
        elements: [],
        hasElements: false,
        hasSize: true,
      };
    }
    const elements = dedupeStrings(splitListText(trimmed));
    return {
      id: cleanId,
      label: cleanId,
      size: elements.length,
      elements,
      hasElements: true,
      hasSize: elements.length > 0,
    };
  }

  if (isPlainRecord(value)) {
    const label = typeof value.label === "string" && value.label.trim().length > 0
      ? value.label.trim()
      : cleanId;
    const color = typeof value.color === "string" && value.color.trim().length > 0
      ? value.color.trim()
      : undefined;
    const hasElements = value.elements !== undefined;
    const elements = hasElements ? parseElementArray(value.elements, `集合 ${cleanId}.elements`) : [];
    const hasSize = value.size !== undefined;
    const size = hasSize
      ? parseNonNegativeNumber(value.size, `集合 ${cleanId}.size`)
      : hasElements
        ? elements.length
        : null;
    return {
      id: cleanId,
      label,
      color,
      size,
      elements,
      hasElements,
      hasSize: hasSize || hasElements,
    };
  }

  if (value === null || value === undefined) {
    return {
      id: cleanId,
      label: cleanId,
      size: null,
      elements: [],
      hasElements: false,
      hasSize: false,
    };
  }

  throw new FastVizError("CONFIG_INVALID", `集合 “${cleanId}” 的配置值无效。`);
}

function isUnknownArray(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

function parseSetsField(rawSets: unknown): RawSetDraft[] {
  if (isUnknownArray(rawSets)) {
    const drafts: RawSetDraft[] = [];
    for (let i = 0; i < rawSets.length; i += 1) {
      const entry = rawSets[i];
      if (typeof entry === "string") {
        drafts.push(parseSetValue(entry, null));
      } else if (isPlainRecord(entry)) {
        const rawId = typeof entry.id === "string" ? entry.id.trim() : "";
        const id = rawId.length > 0
          ? rawId
          : (typeof entry.label === "string" && entry.label.trim().length > 0
            ? entry.label.trim()
            : String.fromCharCode(65 + i));
        drafts.push(parseSetValue(id, entry));
      } else {
        throw new FastVizError("CONFIG_INVALID", `sets[${i}] 必须是对象或字符串。`);
      }
    }
    return drafts;
  }

  if (isPlainRecord(rawSets)) {
    return Object.entries(rawSets).map(([key, val]) => parseSetValue(key, val));
  }

  throw new FastVizError("CONFIG_INVALID", "sets 必须是集合数组或键值映射。");
}

function parseRegionEntry(key: string, value: unknown, fromRegionsField: boolean): RawRegionDraft {
  if (typeof value === "number") {
    return {
      key,
      size: parseNonNegativeNumber(value, `区域 “${key}”`),
      label: null,
      elements: [],
      exclusive: false,
      fromRegionsField,
    };
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
      return {
        key,
        size: Number(trimmed),
        label: null,
        elements: [],
        exclusive: false,
        fromRegionsField,
      };
    }
    return {
      key,
      size: null,
      label: trimmed.length > 0 ? trimmed : null,
      elements: [],
      exclusive: false,
      fromRegionsField,
    };
  }
  if (Array.isArray(value)) {
    const elements = parseElementArray(value, `区域 “${key}”`);
    return {
      key,
      size: elements.length,
      label: null,
      elements,
      exclusive: true,
      fromRegionsField,
    };
  }
  if (isPlainRecord(value)) {
    const size = value.size !== undefined ? parseNonNegativeNumber(value.size, `区域 “${key}”.size`) : null;
    const label = typeof value.label === "string" && value.label.trim().length > 0 ? value.label.trim() : null;
    const elements = value.elements !== undefined ? parseElementArray(value.elements, `区域 “${key}”.elements`) : [];
    const exclusive = value.exclusive === true;
    return {
      key,
      size: size ?? (elements.length > 0 ? elements.length : null),
      label,
      elements,
      exclusive,
      fromRegionsField,
    };
  }
  throw new FastVizError("CONFIG_INVALID", `区域 “${key}” 的值无效。`);
}

function parseUniverse(raw: unknown): VennUniverseSpec | null {
  if (raw === undefined || raw === null || raw === false) return null;
  if (raw === true) {
    return { label: "U", size: null, elements: [] };
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    return { label: trimmed.length > 0 ? trimmed : "U", size: null, elements: [] };
  }
  if (typeof raw === "number") {
    return { label: "U", size: parseNonNegativeNumber(raw, "universe"), elements: [] };
  }
  if (isPlainRecord(raw)) {
    const label = typeof raw.label === "string" && raw.label.trim().length > 0 ? raw.label.trim() : "U";
    const elements = raw.elements !== undefined ? parseElementArray(raw.elements, "universe.elements") : [];
    const size = raw.size !== undefined
      ? parseNonNegativeNumber(raw.size, "universe.size")
      : elements.length > 0
        ? elements.length
        : null;
    return { label, size, elements };
  }
  throw new FastVizError("CONFIG_INVALID", "universe 配置必须是字符串、数字或对象。");
}

function extractPureConjunctionMask(ast: BoolAstNode): number | null {
  if (ast.type === "set") return 1 << ast.index;
  if (ast.type === "binary" && ast.op === "and") {
    const left = extractPureConjunctionMask(ast.left);
    const right = extractPureConjunctionMask(ast.right);
    if (left === null || right === null) return null;
    return left | right;
  }
  return null;
}

/**
 * Resolve a region/intersection key (like `"A & B"`, `"A ∩ B"`, `"AB"`, `"A, B"`, `"A - B"`):
 * - Returns `{ kind: "conjunction", subsetMask }` when it represents a positive intersection of >= 1 sets;
 * - Returns `{ kind: "atomic", atomicMask }` when it uniquely identifies a single atomic partition (e.g. `"A - B"` or `"!(A | B)"`);
 * - Returns `{ kind: "compound", regionBitmask }` otherwise.
 */
function resolveRegionKey(
  rawKey: string,
  setRefs: readonly VennSetRef[],
):
  | { readonly kind: "conjunction"; readonly subsetMask: number }
  | { readonly kind: "atomic"; readonly atomicMask: number }
  | { readonly kind: "compound"; readonly regionBitmask: number } {
  const key = rawKey.trim();
  if (key.length === 0) {
    throw new FastVizError("CONFIG_INVALID", "交集/区域键名不能为空。");
  }

  // 1. Shorthand concatenation of single-character set IDs (e.g. "AB", "ABC").
  if (key.length >= 2 && key.length <= setRefs.length && /^[A-Za-z0-9]+$/.test(key)) {
    const idMap = new Map<string, number>();
    for (const s of setRefs) {
      if (s.id.length === 1) idMap.set(s.id.toUpperCase(), s.index);
    }
    let subsetMask = 0;
    let allMatched = true;
    for (const ch of key) {
      const idx = idMap.get(ch.toUpperCase());
      if (idx === undefined || ((subsetMask >> idx) & 1) === 1) {
        allMatched = false;
        break;
      }
      subsetMask |= 1 << idx;
    }
    if (allMatched && subsetMask > 0) {
      return { kind: "conjunction", subsetMask };
    }
  }

  // 2. Comma-separated set names (e.g. "A, B" or "Frontend, Backend").
  if (key.includes(",") || key.includes("，")) {
    const parts = key.split(/[,，]/).map((s) => s.trim()).filter(Boolean);
    if (parts.length >= 2) {
      const expr = parts.map((p) => (/\s/.test(p) ? `"${p}"` : p)).join(" & ");
      const ast = parseBoolExpr(expr, setRefs);
      const subsetMask = extractPureConjunctionMask(ast);
      if (subsetMask !== null) {
        return { kind: "conjunction", subsetMask };
      }
    }
  }

  // 3. Full set algebra expression via boolExpr parser.
  const ast = parseBoolExpr(key, setRefs);
  const conjMask = extractPureConjunctionMask(ast);
  if (conjMask !== null) {
    return { kind: "conjunction", subsetMask: conjMask };
  }

  const { regionBitmask } = compileBoolExpr(key, setRefs);
  if (popcount(regionBitmask) === 1) {
    const atomicMask = Math.round(Math.log2(regionBitmask));
    return { kind: "atomic", atomicMask };
  }
  return { kind: "compound", regionBitmask };
}

function parsePresetsField(
  rawPresets: unknown,
  setRefs: readonly VennSetRef[],
): { mode: VennPresetMode; presets: VennPreset[] } {
  if (rawPresets === undefined || rawPresets === null) {
    return { mode: "set-ops", presets: generateVennPresets("set-ops", setRefs) };
  }
  if (rawPresets === false || rawPresets === "none") {
    return { mode: "none", presets: [] };
  }
  if (rawPresets === "set-ops" || rawPresets === "sql-join") {
    return { mode: rawPresets, presets: generateVennPresets(rawPresets, setRefs) };
  }
  if (isUnknownArray(rawPresets)) {
    const custom: VennPreset[] = [];
    for (let i = 0; i < rawPresets.length; i += 1) {
      const item = rawPresets[i];
      if (typeof item === "string") {
        const expr = item.trim();
        const compiled = compileBoolExpr(expr, setRefs);
        custom.push({ label: expr, expr, regionBitmask: compiled.regionBitmask });
      } else if (isPlainRecord(item) && typeof item.expr === "string") {
        const expr = item.expr.trim();
        const label = typeof item.label === "string" && item.label.trim().length > 0
          ? item.label.trim()
          : expr;
        const compiled = compileBoolExpr(expr, setRefs);
        custom.push({ label, expr, regionBitmask: compiled.regionBitmask });
      } else {
        throw new FastVizError("CONFIG_INVALID", `presets[${i}] 必须包含 expr 字段。`);
      }
    }
    return { mode: "custom", presets: custom };
  }
  throw new FastVizError(
    "CONFIG_INVALID",
    "presets 必须是 \"set-ops\"、\"sql-join\"、\"none\" 或自定义预设数组。",
  );
}

export function parseVennSource(ctx: TemplateLoadContext): VennSpec {
  const root: Record<string, unknown> = ctx.parsedYaml !== null
    ? ctx.parsedYaml
    : parseL1FallbackText(ctx.bodySource);

  const isL2 = Object.hasOwn(root, "sets");
  if (isL2) {
    const unknownKey = Object.keys(root).find((k) => !L2_ALLOWED_KEYS.has(k));
    if (unknownKey !== undefined) {
      throw new FastVizError("CONFIG_UNKNOWN_KEY", `venn 配置包含未知键 “${unknownKey}”。`);
    }
  }

  // Layout resolution: explicit layout > template: euler > @euler directive > default venn
  let layout: VennLayoutMode = "venn";
  if (root.layout !== undefined && root.layout !== null) {
    if (root.layout !== "venn" && root.layout !== "euler") {
      throw new FastVizError("CONFIG_INVALID", "layout 必须是 \"venn\" 或 \"euler\"。");
    }
    layout = root.layout;
  } else if (
    (typeof root.template === "string" && root.template.trim().toLowerCase() === "euler")
    || ctx.directive === "euler"
  ) {
    layout = "euler";
  }

  const title = typeof root.title === "string" && root.title.trim().length > 0 ? root.title.trim() : null;
  const subtitle = typeof root.subtitle === "string" && root.subtitle.trim().length > 0 ? root.subtitle.trim() : null;
  const heightExplicit = root.height !== undefined && root.height !== null;
  const height = parseHeight(root.height);
  const style = parsePlotStyle(root.style);
  const universe = parseUniverse(root.universe);

  const setDrafts: RawSetDraft[] = [];
  const regionDrafts: RawRegionDraft[] = [];

  if (isL2) {
    setDrafts.push(...parseSetsField(root.sets));
  } else {
    for (const [key, val] of Object.entries(root)) {
      if (L2_ALLOWED_KEYS.has(key)) continue;
      if (INTERSECTION_KEY_OP_RE.test(key)) {
        regionDrafts.push(parseRegionEntry(key, val, false));
      } else {
        setDrafts.push(parseSetValue(key, val));
      }
    }
  }

  if (root.intersections !== undefined && root.intersections !== null) {
    if (!isPlainRecord(root.intersections)) {
      throw new FastVizError("CONFIG_INVALID", "intersections 必须是键值对象。");
    }
    for (const [key, val] of Object.entries(root.intersections)) {
      regionDrafts.push(parseRegionEntry(key, val, false));
    }
  }

  if (root.regions !== undefined && root.regions !== null) {
    if (!isPlainRecord(root.regions)) {
      throw new FastVizError("CONFIG_INVALID", "regions 必须是键值对象。");
    }
    for (const [key, val] of Object.entries(root.regions)) {
      regionDrafts.push(parseRegionEntry(key, val, true));
    }
  }

  // Enforce set count limits
  const n = setDrafts.length;
  if (n < 2 || n > 4) {
    throw new FastVizError(
      "CONFIG_LIMIT",
      `维恩图支持 2 到 4 个集合，当前检测到 ${n} 个集合。`,
    );
  }
  if (layout === "euler" && n > 3) {
    throw new FastVizError(
      "CONFIG_LIMIT",
      "面积比例欧拉图支持 2 或 3 个集合，4 个集合请使用 layout: venn。",
    );
  }

  // Validate unique set IDs
  const seenIds = new Set<string>();
  for (const s of setDrafts) {
    const key = s.id.toLowerCase();
    if (seenIds.has(key)) {
      throw new FastVizError("CONFIG_INVALID", `集合 id “${s.id}” 重复。`);
    }
    seenIds.add(key);
  }

  const setRefs: VennSetRef[] = setDrafts.map((s, index) => ({
    index,
    id: s.id,
    label: s.label,
  }));

  const regionCount = 1 << n;
  const regionLabels: (string | null)[] = new Array<string | null>(regionCount).fill(null);
  const regionElements: string[][] = Array.from({ length: regionCount }, () => []);

  const anySetHasElements = setDrafts.some((s) => s.hasElements)
    || (universe !== null && universe.elements.length > 0)
    || regionDrafts.some((r) => r.elements.length > 0);
  const anyHasSize = setDrafts.some((s) => s.hasSize)
    || (universe !== null && universe.size !== null)
    || regionDrafts.some((r) => r.size !== null);

  let atomicSizes: (number | null)[] = new Array<number | null>(regionCount).fill(null);
  const finalSetElements: string[][] = setDrafts.map((s) => [...s.elements]);

  if (anySetHasElements) {
    // Element-based exact atomic partition mode
    const elementMaskMap = new Map<string, number>();
    const elementOrder: string[] = [];

    const registerElem = (el: string, addBits: number): void => {
      if (!elementMaskMap.has(el)) {
        elementMaskMap.set(el, addBits);
        elementOrder.push(el);
      } else {
        elementMaskMap.set(el, (elementMaskMap.get(el) ?? 0) | addBits);
      }
    };

    if (universe !== null) {
      for (const el of universe.elements) {
        registerElem(el, 0);
      }
    }

    for (let i = 0; i < n; i += 1) {
      for (const el of setDrafts[i].elements) {
        registerElem(el, 1 << i);
      }
    }

    // Apply region labels and optional region elements
    for (const rd of regionDrafts) {
      const resolved = resolveRegionKey(rd.key, setRefs);
      if (resolved.kind === "conjunction") {
        if (rd.label !== null) regionLabels[resolved.subsetMask] = rd.label;
        for (const el of rd.elements) {
          registerElem(el, resolved.subsetMask);
        }
      } else if (resolved.kind === "atomic") {
        if (rd.label !== null) regionLabels[resolved.atomicMask] = rd.label;
        for (const el of rd.elements) {
          registerElem(el, resolved.atomicMask);
        }
      }
    }

    for (const el of elementOrder) {
      const m = elementMaskMap.get(el) ?? 0;
      regionElements[m].push(el);
    }

    atomicSizes = regionElements.map((arr) => arr.length);
    const unionCount = atomicSizes.slice(1).reduce<number>((acc, v) => acc + (v ?? 0), 0);
    if (universe !== null && universe.size !== null) {
      atomicSizes[0] = Math.max(atomicSizes[0] ?? 0, universe.size - unionCount);
    }

    // Rebuild per-set deduplicated element lists so region elements are reflected consistently
    for (let i = 0; i < n; i += 1) {
      const setElems: string[] = [];
      for (let m = 1; m < regionCount; m += 1) {
        if (((m >> i) & 1) === 1) {
          setElems.push(...regionElements[m]);
        }
      }
      finalSetElements[i] = setElems;
    }
  } else if (anyHasSize) {
    // Numeric size mode with inclusive-to-exclusive Möbius inversion
    const inclusive = new Array<number>(regionCount).fill(0);
    const hasExplicitInclusive = new Set<number>();
    const exclusiveOverrides = new Map<number, number>();

    for (let i = 0; i < n; i += 1) {
      const sz = setDrafts[i].size ?? 0;
      inclusive[1 << i] = sz;
      hasExplicitInclusive.add(1 << i);
    }

    for (const rd of regionDrafts) {
      const resolved = resolveRegionKey(rd.key, setRefs);
      if (resolved.kind === "conjunction") {
        const sub = resolved.subsetMask;
        if (rd.label !== null) regionLabels[sub] = rd.label;
        if (rd.size !== null) {
          if (rd.exclusive) {
            exclusiveOverrides.set(sub, rd.size);
          } else {
            inclusive[sub] = rd.size;
            hasExplicitInclusive.add(sub);
          }
        }
      } else if (resolved.kind === "atomic") {
        const m = resolved.atomicMask;
        if (rd.label !== null) regionLabels[m] = rd.label;
        if (rd.size !== null) {
          exclusiveOverrides.set(m, rd.size);
        }
      } else if (rd.size !== null) {
        throw new FastVizError(
          "CONFIG_INVALID",
          `区域 “${rd.key}” 表示复合表达式，无法直接赋予单一原子区域数值。`,
        );
      }
    }

    // Clamp pairwise and higher inclusive intersections against singleton sizes
    for (let m = 1; m < regionCount; m += 1) {
      if (popcount(m) < 2) continue;
      let upper = Number.POSITIVE_INFINITY;
      for (let i = 0; i < n; i += 1) {
        if (((m >> i) & 1) === 1) {
          upper = Math.min(upper, inclusive[1 << i] ?? 0);
        }
      }
      if (Number.isFinite(upper)) {
        inclusive[m] = Math.max(0, Math.min(inclusive[m] ?? 0, upper));
      }
    }

    // For 3 sets, infer minimum feasible triple intersection if omitted and pairwise sums exceed singletons
    if (n === 3 && !hasExplicitInclusive.has(0b111) && !exclusiveOverrides.has(0b111)) {
      const minTriple = Math.max(
        0,
        (inclusive[0b011] ?? 0) + (inclusive[0b101] ?? 0) - (inclusive[0b001] ?? 0),
        (inclusive[0b011] ?? 0) + (inclusive[0b110] ?? 0) - (inclusive[0b010] ?? 0),
        (inclusive[0b101] ?? 0) + (inclusive[0b110] ?? 0) - (inclusive[0b100] ?? 0),
      );
      const maxTriple = Math.min(inclusive[0b011] ?? 0, inclusive[0b101] ?? 0, inclusive[0b110] ?? 0);
      if (minTriple > 0) {
        inclusive[0b111] = Math.min(minTriple, maxTriple);
      }
    }

    // Ensure every higher-order intersection does not exceed any of its subset intersections
    const masksByPopcount = Array.from({ length: regionCount - 1 }, (_, idx) => idx + 1)
      .sort((a, b) => popcount(a) - popcount(b));
    for (const m of masksByPopcount) {
      if (popcount(m) < 2) continue;
      let bound = inclusive[m] ?? 0;
      for (let i = 0; i < n; i += 1) {
        if (((m >> i) & 1) === 1) {
          const parent = m ^ (1 << i);
          if (parent > 0) bound = Math.min(bound, inclusive[parent] ?? 0);
        }
      }
      inclusive[m] = Math.max(0, bound);
    }

    // Exact Möbius inversion on the subset lattice: E(m) = sum_{s ⊇ m} (-1)^{|s|-|m|} I(s)
    const numericAtomic = new Array<number>(regionCount).fill(0);
    for (let m = 1; m < regionCount; m += 1) {
      let sum = 0;
      for (let s = m; s < regionCount; s = (s + 1) | m) {
        const sign = popcount(s ^ m) % 2 === 0 ? 1 : -1;
        sum += sign * (inclusive[s] ?? 0);
      }
      numericAtomic[m] = Math.max(0, sum);
    }

    for (const [m, val] of exclusiveOverrides.entries()) {
      numericAtomic[m] = Math.max(0, val);
    }

    const unionTotal = numericAtomic.slice(1).reduce((acc, v) => acc + v, 0);
    if (!exclusiveOverrides.has(0)) {
      if (universe !== null && universe.size !== null) {
        numericAtomic[0] = Math.max(0, universe.size - unionTotal);
      } else {
        numericAtomic[0] = 0;
      }
    }

    atomicSizes = numericAtomic;
  } else {
    // Conceptual diagram without sizes or elements: still preserve custom labels
    for (const rd of regionDrafts) {
      const resolved = resolveRegionKey(rd.key, setRefs);
      if (resolved.kind === "conjunction" && rd.label !== null) {
        regionLabels[resolved.subsetMask] = rd.label;
      } else if (resolved.kind === "atomic" && rd.label !== null) {
        regionLabels[resolved.atomicMask] = rd.label;
      }
    }
  }

  const hasNumericData = anySetHasElements || anyHasSize;

  const sets: VennSetSpec[] = setDrafts.map((draft, index) => {
    let setSize: number | null = null;
    if (hasNumericData) {
      let sum = 0;
      for (let m = 1; m < regionCount; m += 1) {
        if (((m >> index) & 1) === 1) {
          sum += atomicSizes[m] ?? 0;
        }
      }
      setSize = sum;
    }
    return {
      index,
      id: draft.id,
      label: draft.label,
      color: draft.color,
      size: setSize,
      elements: finalSetElements[index] ?? [],
    };
  });

  const regions: VennAtomicRegion[] = Array.from({ length: regionCount }, (_, mask) => ({
    mask,
    size: atomicSizes[mask] ?? null,
    elements: regionElements[mask] ?? [],
    label: regionLabels[mask] ?? null,
    expression: formatAtomicRegionExpression(mask, setRefs),
  }));

  const totalCount = hasNumericData
    ? regions.reduce((acc, r) => acc + (r.size ?? 0), 0)
    : 0;

  let initialHighlightExpr: string | null = null;
  let initialHighlightMask = 0;
  if (root.highlight !== undefined && root.highlight !== null && root.highlight !== "") {
    if (typeof root.highlight !== "string") {
      throw new FastVizError("CONFIG_INVALID", "highlight 必须是集合布尔表达式字符串。");
    }
    initialHighlightExpr = root.highlight.trim();
    initialHighlightMask = compileBoolExpr(initialHighlightExpr, setRefs).regionBitmask;
  }

  const { mode: presetMode, presets } = parsePresetsField(root.presets, setRefs);

  return {
    kind: "venn",
    layout,
    title,
    subtitle,
    height,
    heightExplicit,
    style,
    sets,
    universe,
    regions,
    hasNumericData,
    hasElements: anySetHasElements,
    totalCount,
    initialHighlightExpr,
    initialHighlightMask,
    presetMode,
    presets,
    rawSource: ctx.rawSource,
  };
}
