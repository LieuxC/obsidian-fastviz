import { FastVizError } from "../errors";

export type TemplateFenceLanguage =
  | "fv-venn"
  | "fv-tree"
  | "fv-ds"
  | "fv-mem"
  | "fv-matrix";

export type FastVizBlockLanguage =
  | "plot3d"
  | "plot"
  | "fastviz"
  | TemplateFenceLanguage;

export interface TemplateCapabilities {
  readonly render: boolean;
  readonly readFile: boolean;
  readonly saveSource: boolean;
  readonly copyPng: boolean;
  readonly exportPng: boolean;
  readonly printReady: boolean;
}

export interface TemplateDescriptor {
  readonly id: string;
  readonly directives: readonly string[];
  readonly fences: readonly TemplateFenceLanguage[];
  readonly capabilities: TemplateCapabilities;
}

export interface TemplateBlockAlias {
  readonly language: TemplateFenceLanguage;
  readonly defaultTemplateId: string;
}

/**
 * Pure single source of truth for built-in template IDs, @directives, fv-* fences,
 * and independent capabilities (render, readFile, saveSource, copyPng, exportPng, printReady).
 * Zero dependency on host APIs, plugin internals, or runtime template factories.
 */
export const BUILTIN_TEMPLATE_DESCRIPTORS: readonly TemplateDescriptor[] = Object.freeze([
  Object.freeze({
    id: "venn",
    directives: Object.freeze(["venn", "euler"]),
    fences: Object.freeze(["fv-venn"] as const),
    capabilities: Object.freeze({
      render: true,
      readFile: false,
      saveSource: true,
      copyPng: true,
      exportPng: true,
      printReady: true,
    }),
  }),
  Object.freeze({
    id: "tree",
    directives: Object.freeze(["tree", "bst", "avl", "rbtree", "trie", "segment", "btree", "bplustree", "heap"]),
    fences: Object.freeze(["fv-tree"] as const),
    capabilities: Object.freeze({
      render: true,
      readFile: false,
      saveSource: false,
      copyPng: true,
      exportPng: true,
      printReady: true,
    }),
  }),
  Object.freeze({
    id: "ds",
    directives: Object.freeze(["ds", "array", "list", "linked-list", "stack", "queue", "deque", "hash", "hash-table", "graph", "fsm"]),
    fences: Object.freeze(["fv-ds"] as const),
    capabilities: Object.freeze({
      render: true,
      readFile: false,
      saveSource: false,
      copyPng: true,
      exportPng: true,
      printReady: true,
    }),
  }),
  Object.freeze({
    id: "mem",
    directives: Object.freeze(["mem", "bitfield", "memory", "struct"]),
    fences: Object.freeze(["fv-mem"] as const),
    capabilities: Object.freeze({
      render: true,
      readFile: false,
      saveSource: false,
      copyPng: true,
      exportPng: true,
      printReady: true,
    }),
  }),
  Object.freeze({
    id: "matrix",
    directives: Object.freeze(["matrix", "transform"]),
    fences: Object.freeze(["fv-matrix"] as const),
    capabilities: Object.freeze({
      render: true,
      readFile: false,
      saveSource: false,
      copyPng: true,
      exportPng: true,
      printReady: true,
    }),
  }),
  Object.freeze({
    id: "pipeline-schedule",
    directives: Object.freeze(["pipeline", "pipeline-schedule"]),
    fences: Object.freeze([] as const),
    capabilities: Object.freeze({
      render: true,
      readFile: true,
      saveSource: false,
      copyPng: false,
      exportPng: false,
      printReady: true,
    }),
  }),
]);

export function assertNoDescriptorConflicts(descriptors: readonly TemplateDescriptor[]): void {
  const seenIds = new Set<string>();
  const seenDirectives = new Map<string, string>();
  const seenFences = new Map<string, string>();

  for (const desc of descriptors) {
    const idKey = desc.id.trim().toLowerCase();
    if (seenIds.has(idKey)) {
      throw new FastVizError("CONFIG_INVALID", `模板元数据存在重复 ID “${desc.id}”。`);
    }
    seenIds.add(idKey);

    for (const directive of desc.directives) {
      const dirKey = directive.trim().toLowerCase();
      const owner = seenDirectives.get(dirKey);
      if (owner !== undefined) {
        throw new FastVizError("CONFIG_INVALID", `模板指令 “@${directive}” 冲突：同时声明于 “${owner}” 与 “${desc.id}”。`);
      }
      seenDirectives.set(dirKey, desc.id);
    }

    for (const fence of desc.fences) {
      const fenceKey = fence.trim().toLowerCase();
      const owner = seenFences.get(fenceKey);
      if (owner !== undefined) {
        throw new FastVizError("CONFIG_INVALID", `模板围栏 “${fence}” 冲突：同时声明于 “${owner}” 与 “${desc.id}”。`);
      }
      seenFences.set(fenceKey, desc.id);
    }
  }
}

assertNoDescriptorConflicts(BUILTIN_TEMPLATE_DESCRIPTORS);

function buildDirectiveMap(descriptors: readonly TemplateDescriptor[]): Readonly<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const desc of descriptors) {
    for (const directive of desc.directives) {
      out[directive] = desc.id;
    }
  }
  return Object.freeze(out);
}

function buildBlockAliases(descriptors: readonly TemplateDescriptor[]): readonly TemplateBlockAlias[] {
  const out: TemplateBlockAlias[] = [];
  for (const desc of descriptors) {
    for (const fence of desc.fences) {
      out.push(Object.freeze({ language: fence, defaultTemplateId: desc.id }));
    }
  }
  return Object.freeze(out);
}

function buildCapabilitiesMap(descriptors: readonly TemplateDescriptor[]): Readonly<Record<string, TemplateCapabilities>> {
  const out: Record<string, TemplateCapabilities> = {};
  for (const desc of descriptors) {
    out[desc.id] = desc.capabilities;
  }
  return Object.freeze(out);
}

export const TEMPLATE_DIRECTIVE_MAP: Readonly<Record<string, string>> = buildDirectiveMap(BUILTIN_TEMPLATE_DESCRIPTORS);
export const TEMPLATE_BLOCK_ALIASES: readonly TemplateBlockAlias[] = buildBlockAliases(BUILTIN_TEMPLATE_DESCRIPTORS);
export const TEMPLATE_CAPABILITIES_MAP: Readonly<Record<string, TemplateCapabilities>> = buildCapabilitiesMap(BUILTIN_TEMPLATE_DESCRIPTORS);

export const CORE_PLOT_CAPABILITIES: TemplateCapabilities = Object.freeze({
  render: true,
  readFile: false,
  saveSource: true,
  copyPng: true,
  exportPng: true,
  printReady: true,
});

export const SANDBOX_CAPABILITIES: TemplateCapabilities = Object.freeze({
  render: true,
  readFile: true,
  saveSource: false,
  copyPng: false,
  exportPng: false,
  printReady: true,
});

export const WRITABLE_BLOCK_LANGUAGES: readonly FastVizBlockLanguage[] = Object.freeze([
  "plot",
  "plot3d",
  "fastviz",
  ...BUILTIN_TEMPLATE_DESCRIPTORS
    .filter((desc) => desc.capabilities.saveSource)
    .flatMap((desc) => desc.fences),
]);

const WRITABLE_LANGUAGE_SET = new Set<string>(WRITABLE_BLOCK_LANGUAGES);

export function getTemplateDescriptor(id: string): TemplateDescriptor | null {
  return BUILTIN_TEMPLATE_DESCRIPTORS.find((desc) => desc.id === id) ?? null;
}

export function getTemplateCapabilities(id: string): TemplateCapabilities | null {
  return TEMPLATE_CAPABILITIES_MAP[id] ?? null;
}

export function canTemplateSaveSource(id: string | undefined): boolean {
  if (id === undefined) return false;
  return TEMPLATE_CAPABILITIES_MAP[id]?.saveSource === true;
}

export function isWritableBlockLanguage(language: string): boolean {
  return WRITABLE_LANGUAGE_SET.has(language);
}

export function getCapabilitiesForBlockLanguage(language: string): TemplateCapabilities | null {
  if (language === "plot" || language === "plot3d") return CORE_PLOT_CAPABILITIES;
  if (language === "fastviz-html") return SANDBOX_CAPABILITIES;
  if (language === "fastviz") {
    return Object.freeze({
      render: true,
      readFile: false,
      saveSource: false,
      copyPng: false,
      exportPng: false,
      printReady: true,
    });
  }
  const alias = TEMPLATE_BLOCK_ALIASES.find((entry) => entry.language === language);
  if (alias !== undefined) {
    return TEMPLATE_CAPABILITIES_MAP[alias.defaultTemplateId] ?? null;
  }
  return null;
}

export const FASTVIZ_DOCUMENT_TYPES = [
  "plot",
  "plot3d",
  "venn",
  "tree",
  "ds",
  "mem",
  "matrix",
  "pipeline",
  "html",
] as const;

export type FastVizDocumentType = (typeof FASTVIZ_DOCUMENT_TYPES)[number];

export interface FastVizEnvelopeCapabilities {
  readonly supportsTitle: boolean;
  readonly supportsStyle: boolean;
  readonly supportsAutoHeight: boolean;
  readonly minHeight: number;
  readonly maxHeight: number;
}

export interface FastVizInspectorFieldDescriptor {
  readonly key: string;
  readonly target: "envelope" | "spec";
  readonly control: "text" | "select" | "number" | "toggle" | "tags";
  readonly label: {
    readonly zh: string;
    readonly en: string;
  };
}

export interface FastVizTypeDescriptor {
  readonly type: FastVizDocumentType;
  readonly templateId: string | null;
  readonly legacyLanguages: readonly string[];
  readonly defaultFileName: string;
  readonly envelopeCapabilities: FastVizEnvelopeCapabilities;
  readonly inspectorFields: readonly FastVizInspectorFieldDescriptor[];
}

function mkField(
  key: string,
  target: "envelope" | "spec",
  control: FastVizInspectorFieldDescriptor["control"],
  zh: string,
  en: string,
): FastVizInspectorFieldDescriptor {
  return Object.freeze({ key, target, control, label: Object.freeze({ zh, en }) });
}

const COMMON_TITLE_FIELD = mkField("title", "envelope", "text", "标题", "Title");
const COMMON_STYLE_FIELD = mkField("style", "envelope", "select", "配色", "Style");
const COMMON_HEIGHT_FIELD = mkField("height", "envelope", "number", "高度", "Height");
const COMMON_TAGS_FIELD = mkField("tags", "envelope", "tags", "标签", "Tags");

function mkType(
  type: FastVizDocumentType,
  templateId: string | null,
  legacyLanguages: readonly string[],
  defaultFileName: string,
  caps: readonly [boolean, boolean, boolean, number, number],
  extraFields: readonly FastVizInspectorFieldDescriptor[],
): FastVizTypeDescriptor {
  const [supportsTitle, supportsStyle, supportsAutoHeight, minHeight, maxHeight] = caps;
  const common: FastVizInspectorFieldDescriptor[] = [];
  if (supportsTitle) common.push(COMMON_TITLE_FIELD);
  if (supportsStyle) common.push(COMMON_STYLE_FIELD);
  common.push(COMMON_HEIGHT_FIELD, COMMON_TAGS_FIELD);
  return Object.freeze({
    type,
    templateId,
    legacyLanguages: Object.freeze(legacyLanguages),
    defaultFileName,
    envelopeCapabilities: Object.freeze({
      supportsTitle,
      supportsStyle,
      supportsAutoHeight,
      minHeight,
      maxHeight,
    }),
    inspectorFields: Object.freeze([...common, ...extraFields]),
  });
}

/**
 * Unified descriptor registry for `.fastviz` document types.
 * Single source of truth for envelope capabilities, legacy fence mappings,
 * default asset filenames, and baseline inspector field metadata.
 */
export const FASTVIZ_TYPE_DESCRIPTORS: readonly FastVizTypeDescriptor[] = Object.freeze([
  mkType("plot", null, ["plot"], "plot-2d", [true, true, false, 200, 1200], [
    mkField("polarGrid", "spec", "toggle", "极坐标网格", "Polar grid"),
  ]),
  mkType("plot3d", null, ["plot3d"], "plot-3d", [true, true, false, 200, 1200], [
    mkField("finish", "spec", "select", "3D 质感", "3D finish"),
    mkField("contours", "spec", "toggle", "曲面等高线", "Contours"),
    mkField("floorProjection", "spec", "toggle", "底面投影", "Floor projection"),
    mkField("wireframe", "spec", "toggle", "参数网格", "Wireframe"),
  ]),
  mkType("venn", "venn", ["fv-venn"], "venn-diagram", [true, true, false, 200, 1200], [
    mkField("layout", "spec", "select", "布局模式", "Layout"),
  ]),
  mkType("tree", "tree", ["fv-tree"], "tree-diagram", [true, true, false, 180, 1400], [
    mkField("kind", "spec", "select", "树类型", "Tree kind"),
  ]),
  mkType("ds", "ds", ["fv-ds"], "data-structure", [true, true, false, 160, 1400], [
    mkField("type", "spec", "select", "结构类型", "Structure type"),
  ]),
  mkType("mem", "mem", ["fv-mem"], "memory-layout", [true, true, false, 120, 2400], [
    mkField("mode", "spec", "select", "内存视图模式", "Memory mode"),
  ]),
  mkType("matrix", "matrix", ["fv-matrix"], "matrix", [true, true, false, 120, 2400], [
    mkField("mode", "spec", "select", "矩阵模式", "Matrix mode"),
    mkField("heatmap", "spec", "toggle", "热力图", "Heatmap"),
  ]),
  mkType("pipeline", "pipeline-schedule", ["fastviz"], "pipeline-schedule", [false, false, false, 120, 2400], [
    mkField("data", "spec", "text", "数据文件", "Data file"),
  ]),
  mkType("html", null, ["fastviz-html"], "interactive-html", [true, true, true, 120, 2400], [
    mkField("network", "spec", "select", "网络策略", "Network policy"),
    mkField("ui", "spec", "toggle", "启用内置 UI", "Built-in UI"),
  ]),
]);

const FASTVIZ_TYPE_SET = new Set<string>(FASTVIZ_DOCUMENT_TYPES);
const FASTVIZ_DESCRIPTOR_MAP = new Map<FastVizDocumentType, FastVizTypeDescriptor>(
  FASTVIZ_TYPE_DESCRIPTORS.map((desc) => [desc.type, desc]),
);
const TEMPLATE_ID_TO_FASTVIZ_TYPE = new Map<string, FastVizDocumentType>(
  FASTVIZ_TYPE_DESCRIPTORS.flatMap((desc) => (
    desc.templateId !== null ? [[desc.templateId, desc.type] as const] : []
  )),
);

export function isFastVizDocumentType(value: unknown): value is FastVizDocumentType {
  return typeof value === "string" && FASTVIZ_TYPE_SET.has(value);
}

export function getFastVizTypeDescriptor(type: FastVizDocumentType): FastVizTypeDescriptor {
  const descriptor = FASTVIZ_DESCRIPTOR_MAP.get(type);
  if (descriptor === undefined) {
    throw new FastVizError("CONFIG_INVALID", `未知的 FastViz 文档类型 “${String(type)}”。`);
  }
  return descriptor;
}

export const DIRECTIVE_TO_SUBTYPE_FIELD: Readonly<Record<string, readonly [string, string]>> = Object.freeze({
  euler: Object.freeze(["layout", "euler"] as const),
  bst: Object.freeze(["kind", "bst"] as const),
  avl: Object.freeze(["kind", "avl"] as const),
  rbtree: Object.freeze(["kind", "rbtree"] as const),
  trie: Object.freeze(["kind", "trie"] as const),
  segment: Object.freeze(["kind", "segment"] as const),
  btree: Object.freeze(["kind", "btree"] as const),
  bplustree: Object.freeze(["kind", "bplustree"] as const),
  heap: Object.freeze(["kind", "heap"] as const),
  bitfield: Object.freeze(["mode", "bitfield"] as const),
  memory: Object.freeze(["mode", "memory"] as const),
  struct: Object.freeze(["mode", "struct"] as const),
  transform: Object.freeze(["mode", "transform"] as const),
  array: Object.freeze(["type", "array"] as const),
  "linked-list": Object.freeze(["type", "linked-list"] as const),
  "hash-table": Object.freeze(["type", "hash-table"] as const),
  graph: Object.freeze(["type", "graph"] as const),
  fsm: Object.freeze(["type", "fsm"] as const),
});

export function resolveFastVizTypeFromLanguage(
  language: string,
  templateIdOrDirective?: string | null,
): FastVizDocumentType | null {
  const normalizedLang = language.trim().toLowerCase();
  if (normalizedLang === "plot") return "plot";
  if (normalizedLang === "plot3d") return "plot3d";
  if (normalizedLang === "fastviz-html") return "html";
  if (normalizedLang === "fv-venn") return "venn";
  if (normalizedLang === "fv-tree") return "tree";
  if (normalizedLang === "fv-ds") return "ds";
  if (normalizedLang === "fv-mem") return "mem";
  if (normalizedLang === "fv-matrix") return "matrix";
  if (normalizedLang === "fastviz") {
    const raw = templateIdOrDirective?.trim().replace(/^@/, "").toLowerCase() ?? "";
    if (raw.length === 0) return null;
    if (isFastVizDocumentType(raw)) return raw;
    const direct = TEMPLATE_ID_TO_FASTVIZ_TYPE.get(raw);
    if (direct !== undefined) return direct;
    const mappedTemplateId = TEMPLATE_DIRECTIVE_MAP[raw];
    if (mappedTemplateId !== undefined) {
      return TEMPLATE_ID_TO_FASTVIZ_TYPE.get(mappedTemplateId) ?? null;
    }
  }
  return null;
}
