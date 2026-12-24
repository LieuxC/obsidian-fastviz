import { FastVizError } from "../errors";
import { PLOT_STYLES, type PlotStyle } from "../types";
import {
  stripOuterObsidianCommentsPreservingLines,
  wrapYamlParseError,
  type YamlParser,
} from "./detect";
import {
  FASTVIZ_DOCUMENT_TYPES,
  getFastVizTypeDescriptor,
  isFastVizDocumentType,
  type FastVizDocumentType,
} from "./templateCatalog";

export const FASTVIZ_SCHEMA_VERSION = 1 as const;
export type FastVizHeight = number | "auto";
export type YamlStringifier = (value: unknown) => string;

export interface FastVizDocument {
  schemaVersion: typeof FASTVIZ_SCHEMA_VERSION;
  type: FastVizDocumentType;
  title?: string;
  style?: PlotStyle;
  height?: FastVizHeight;
  tags?: string[];
  spec: Record<string, unknown>;
}

export interface PackFastVizDocumentInput {
  type: FastVizDocumentType;
  spec: Record<string, unknown>;
  title?: string;
  style?: PlotStyle;
  height?: FastVizHeight;
  tags?: readonly string[];
}

export type UnpackedFastVizPayload =
  | { kind: "plot"; yamlObject: Record<string, unknown>; source: string }
  | { kind: "plot3d"; yamlObject: Record<string, unknown>; source: string }
  | { kind: "template"; templateId: string; yamlObject: Record<string, unknown>; source: string }
  | { kind: "html"; yamlObject: Record<string, unknown>; source: string };

const ALLOWED_TOP_LEVEL_KEYS = new Set(["schemaVersion", "type", "title", "style", "height", "tags", "spec"]);
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const ENVELOPE_HOIST_KEYS = new Set(["title", "style", "height"]);
const STRIP_TEMPLATE_HOIST_KEYS = new Set(["title", "style", "height", "template"]);
const MAX_TITLE_LENGTH = 200;

function invalid(message: string, field?: string): never {
  throw new FastVizError("CONFIG_INVALID", message, field !== undefined ? { field } : undefined);
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value) as object | null;
  return proto === Object.prototype || proto === null;
}

function setSafeProp(target: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(target, key, { value, enumerable: true, configurable: true, writable: true });
}

function cloneSafeValue(value: unknown, path: string, seen: WeakSet<object>): unknown {
  if (value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (value === undefined) return undefined;
  if (Array.isArray(value)) {
    if (seen.has(value)) invalid(`${path} 存在循环引用。`, path);
    seen.add(value);
    const out = value.map((item, idx) => cloneSafeValue(item, `${path}[${idx}]`, seen));
    seen.delete(value);
    return out;
  }
  if (!isPlainRecord(value)) invalid(`${path} 包含不支持的非纯对象值。`, path);
  if (seen.has(value)) invalid(`${path} 存在循环引用。`, path);
  seen.add(value);
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value)) {
    if (FORBIDDEN_KEYS.has(key)) invalid(`配置包含不安全的键名 “${key}”。`, `${path}.${key}`);
    const cloned = cloneSafeValue(value[key], `${path}.${key}`, seen);
    if (cloned !== undefined) setSafeProp(out, key, cloned);
  }
  seen.delete(value);
  return out;
}

function cloneSafeRecord(
  value: Record<string, unknown>,
  path: string,
  omitKeys?: ReadonlySet<string>,
): Record<string, unknown> {
  const seen = new WeakSet<object>([value]);
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value)) {
    if (FORBIDDEN_KEYS.has(key)) invalid(`配置包含不安全的键名 “${key}”。`, `${path}.${key}`);
    if (omitKeys?.has(key) === true) continue;
    const cloned = cloneSafeValue(value[key], `${path}.${key}`, seen);
    if (cloned !== undefined) setSafeProp(out, key, cloned);
  }
  return out;
}

function validateType(raw: unknown): FastVizDocumentType {
  if (typeof raw !== "string") {
    invalid(`type 必须是字符串，允许值：${FASTVIZ_DOCUMENT_TYPES.join(", ")}。`, "type");
  }
  const normalized = raw.trim().toLowerCase();
  if (!isFastVizDocumentType(normalized)) {
    invalid(`未知的 FastViz 文档类型 “${raw}”。允许值：${FASTVIZ_DOCUMENT_TYPES.join(", ")}。`, "type");
  }
  return normalized;
}

function validateTitle(raw: unknown): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "string") invalid("title 必须是字符串。", "title");
  const trimmed = raw.trim();
  if (trimmed.length === 0) return undefined;
  if (trimmed.length > MAX_TITLE_LENGTH) {
    throw new FastVizError("CONFIG_LIMIT", `title 不能超过 ${MAX_TITLE_LENGTH} 个字符。`, { field: "title" });
  }
  return trimmed;
}

function validateStyle(raw: unknown): PlotStyle | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "string") invalid("style 必须是字符串。", "style");
  const normalized = raw.trim().toLowerCase();
  if ((PLOT_STYLES as readonly string[]).includes(normalized)) return normalized as PlotStyle;
  invalid(`style 只支持 ${PLOT_STYLES.join("、")}。`, "style");
}

function validateHeight(raw: unknown, type: FastVizDocumentType): FastVizHeight | undefined {
  if (raw === undefined || raw === null) return undefined;
  const caps = getFastVizTypeDescriptor(type).envelopeCapabilities;
  if (raw === "auto") {
    if (!caps.supportsAutoHeight) {
      invalid(`类型 “${type}” 不支持 height: auto，请使用 ${caps.minHeight}–${caps.maxHeight} 之间的整数像素值。`, "height");
    }
    return "auto";
  }
  if (typeof raw !== "number" || !Number.isFinite(raw) || !Number.isInteger(raw)) {
    invalid(`height 必须是有限整数${caps.supportsAutoHeight ? '或 "auto"' : ""}。`, "height");
  }
  if (raw < caps.minHeight || raw > caps.maxHeight) {
    throw new FastVizError("CONFIG_LIMIT", `height 必须在 ${caps.minHeight} 到 ${caps.maxHeight} 像素之间。`, { field: "height" });
  }
  return raw;
}

function validateTags(raw: unknown): string[] | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!Array.isArray(raw)) invalid("tags 必须是字符串数组。", "tags");
  const seen = new Set<string>();
  const out: string[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item: unknown = raw[i];
    if (typeof item !== "string") invalid(`tags[${i}] 必须是字符串。`, `tags[${i}]`);
    const trimmed = item.trim();
    if (trimmed.length === 0 || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out.length > 0 ? out : undefined;
}

function pick(top: unknown, spec: Record<string, unknown>, key: string): unknown {
  if (top !== undefined && top !== null) return top;
  const nested = Object.hasOwn(spec, key) ? spec[key] : undefined;
  return nested !== undefined && nested !== null ? nested : undefined;
}

function normalizeDocumentFields(input: {
  type: FastVizDocumentType;
  title?: unknown;
  style?: unknown;
  height?: unknown;
  tags?: unknown;
  spec: Record<string, unknown>;
  stripTemplateKey?: boolean;
}): FastVizDocument {
  const { type, spec } = input;
  const title = validateTitle(pick(input.title, spec, "title"));
  const style = validateStyle(pick(input.style, spec, "style"));
  const height = validateHeight(pick(input.height, spec, "height"), type);
  const tags = validateTags(input.tags);
  const omitKeys = input.stripTemplateKey === true && getFastVizTypeDescriptor(type).templateId !== null
    ? STRIP_TEMPLATE_HOIST_KEYS
    : ENVELOPE_HOIST_KEYS;

  const doc: FastVizDocument = {
    schemaVersion: FASTVIZ_SCHEMA_VERSION,
    type,
    spec: cloneSafeRecord(spec, "spec", omitKeys),
  };
  if (title !== undefined) doc.title = title;
  if (style !== undefined) doc.style = style;
  if (height !== undefined) doc.height = height;
  if (tags !== undefined) doc.tags = tags;
  return doc;
}

function validateDocEnvelope(doc: FastVizDocument): FastVizDocument {
  if (doc.schemaVersion !== FASTVIZ_SCHEMA_VERSION) {
    invalid("不支持的 schemaVersion，当前仅支持 1。", "schemaVersion");
  }
  if (!isPlainRecord(doc.spec)) invalid("FastViz 文档的 spec 必须是键值对象。", "spec");
  return normalizeDocumentFields({
    type: validateType(doc.type),
    title: doc.title,
    style: doc.style,
    height: doc.height,
    tags: doc.tags,
    spec: doc.spec,
  });
}

export function parseFastVizDocument(rawText: string, parseYaml: YamlParser): FastVizDocument {
  const yamlText = stripOuterObsidianCommentsPreservingLines(rawText);
  let parsed: unknown;
  try {
    parsed = parseYaml(yamlText);
  } catch (error) {
    throw wrapYamlParseError(error, yamlText, 0, "FastViz 文档 YAML 无法解析：");
  }
  if (!isPlainRecord(parsed)) invalid("FastViz 文档必须是 YAML 键值对象。");

  for (const key of Object.keys(parsed)) {
    if (FORBIDDEN_KEYS.has(key)) invalid(`配置包含不安全的键名 “${key}”。`, key);
    if (!ALLOWED_TOP_LEVEL_KEYS.has(key)) {
      throw new FastVizError(
        "CONFIG_UNKNOWN_KEY",
        `FastViz 文档包含未知顶层键 “${key}”。允许的键：${[...ALLOWED_TOP_LEVEL_KEYS].join(", ")}。`,
        { field: key },
      );
    }
  }
  if (parsed.schemaVersion !== FASTVIZ_SCHEMA_VERSION) {
    invalid("不支持的 schemaVersion，当前仅支持 1。", "schemaVersion");
  }
  const type = validateType(parsed.type);
  if (!isPlainRecord(parsed.spec)) invalid("FastViz 文档的 spec 必须是 YAML 键值对象。", "spec");

  return normalizeDocumentFields({
    type,
    title: parsed.title,
    style: parsed.style,
    height: parsed.height,
    tags: parsed.tags,
    spec: parsed.spec,
  });
}

export function packFastVizDocument(input: PackFastVizDocumentInput): FastVizDocument {
  const type = validateType(input.type);
  if (!isPlainRecord(input.spec)) invalid("packFastVizDocument 的 spec 必须是键值对象。", "spec");
  return normalizeDocumentFields({
    type,
    title: input.title,
    style: input.style,
    height: input.height,
    tags: input.tags,
    spec: input.spec,
    stripTemplateKey: true,
  });
}

export function fastVizDocumentToYamlObject(doc: FastVizDocument): Record<string, unknown> {
  const normalized = validateDocEnvelope(doc);
  const out: Record<string, unknown> = {
    schemaVersion: normalized.schemaVersion,
    type: normalized.type,
  };
  if (normalized.title !== undefined) out.title = normalized.title;
  if (normalized.style !== undefined) out.style = normalized.style;
  if (normalized.height !== undefined) out.height = normalized.height;
  if (normalized.tags !== undefined) out.tags = [...normalized.tags];
  out.spec = normalized.spec;
  return out;
}

export function serializeFastVizDocument(
  doc: FastVizDocument,
  stringifyYaml: YamlStringifier,
): string {
  return `${stringifyYaml(fastVizDocumentToYamlObject(doc)).trimEnd()}\n`;
}

export function unpackFastVizDocument(
  doc: FastVizDocument,
  stringifyYaml: YamlStringifier,
): UnpackedFastVizPayload {
  const normalized = validateDocEnvelope(doc);
  const descriptor = getFastVizTypeDescriptor(normalized.type);
  const caps = descriptor.envelopeCapabilities;
  const yamlObject = cloneSafeRecord(normalized.spec, "spec");

  if (caps.supportsTitle && normalized.title !== undefined) yamlObject.title = normalized.title;
  if (caps.supportsStyle && normalized.style !== undefined) yamlObject.style = normalized.style;
  if (normalized.height !== undefined) yamlObject.height = normalized.height;

  const dump = (): string => stringifyYaml(yamlObject).trimEnd();
  if (normalized.type === "plot") return { kind: "plot", yamlObject, source: dump() };
  if (normalized.type === "plot3d") return { kind: "plot3d", yamlObject, source: dump() };
  if (normalized.type === "html") return { kind: "html", yamlObject, source: dump() };

  const templateId = descriptor.templateId;
  if (templateId === null) {
    throw new FastVizError("INTERNAL", `类型 “${normalized.type}” 缺少 templateId 映射。`);
  }
  if (normalized.type === "pipeline") yamlObject.template = templateId;
  return { kind: "template", templateId, yamlObject, source: dump() };
}
