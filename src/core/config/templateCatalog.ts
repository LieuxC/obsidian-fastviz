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
