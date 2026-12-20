import {
  hasYamlMappingKey,
  stripOuterObsidianCommentsPreservingLines,
  wrapYamlParseError,
} from "../core/config/detect";
import { normalizeLineEndings } from "../core/config/normalizeSource";
import { FastVizError } from "../core/errors";
import type { YamlParser } from "../core/config/plot3dConfig";
import type { CandidateValidationResult } from "../core/config/validateCandidate";
import type { Services } from "../main";
import { dsTemplateFactory } from "./ds";
import { classifyGraphOrFsmBody, normalizeDsType } from "./ds/parser";
import { matrixTemplateFactory } from "./matrix";
import { memTemplateFactory } from "./mem";
import { PipelineInstance } from "./pipeline/pipelineInstance";
import { parsePipelineData } from "./pipeline/validate";
import { treeTemplateFactory } from "./tree";
import { vennTemplateFactory } from "./venn";

export interface TemplateSaveOptions {
  mode?: "in-place" | "needs-manual";
  reason?: string;
  validateCandidate?: (
    candidateBody: string,
    parseYaml: YamlParser,
    parseTemplate?: typeof parseTemplateSource,
  ) => CandidateValidationResult;
}

export interface TemplateIO {
  readText(path: string, maxBytes: number): Promise<string>;
  services: Services;
  onCopyPng?: (layer: HTMLDivElement) => Promise<void>;
  onExportPng?: (layer: HTMLDivElement, suffix?: string) => Promise<void>;
  onSaveSource?: (newBody: string, options?: TemplateSaveOptions) => Promise<boolean>;
}

export interface TemplateLoadContext {
  rawSource: string;
  bodySource: string;
  directive: string | null;
  parsedYaml: Record<string, unknown> | null;
  defaultTemplateId?: string;
  io: TemplateIO;
}

export interface TemplateInstance {
  mount(host: HTMLElement): void;
  dispose(): void;
  snapshot?(): unknown;
  restore?(snapshot: unknown): void;
}

export interface TemplateFactory {
  id: string;
  /** Legacy YAML-object loader (e.g. pipeline-schedule). */
  load?(params: Record<string, unknown>, io: TemplateIO): Promise<TemplateInstance>;
  /** Unified loader supporting L1 text, @directives, and L2 inline YAML. */
  loadContext?(ctx: TemplateLoadContext): Promise<TemplateInstance>;
  dataPath?(params: Record<string, unknown>): string | null;
}

export interface ParsedTemplateSource {
  templateId: string;
  directive: string | null;
  rawSource: string;
  bodySource: string;
  parsedYaml: Record<string, unknown> | null;
}

export const TEMPLATE_DIRECTIVE_MAP: Readonly<Record<string, string>> = {
  venn: "venn",
  euler: "venn",
  tree: "tree",
  bst: "tree",
  avl: "tree",
  rbtree: "tree",
  trie: "tree",
  segment: "tree",
  btree: "tree",
  bplustree: "tree",
  heap: "tree",
  ds: "ds",
  array: "ds",
  list: "ds",
  "linked-list": "ds",
  stack: "ds",
  queue: "ds",
  deque: "ds",
  hash: "ds",
  "hash-table": "ds",
  graph: "ds",
  fsm: "ds",
  mem: "mem",
  bitfield: "mem",
  memory: "mem",
  struct: "mem",
  matrix: "matrix",
  transform: "matrix",
  pipeline: "pipeline-schedule",
  "pipeline-schedule": "pipeline-schedule",
};

const MAX_PIPELINE_BYTES = 5 * 1024 * 1024;
const DIRECTIVE_LINE_RE = /^@([a-zA-Z][a-zA-Z0-9_-]*)\s*$/;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validatePipelineParams(params: Record<string, unknown>): { dataPath: string; height: number } {
  const allowed = new Set(["template", "data", "height"]);
  const unknown = Object.keys(params).find((key) => !allowed.has(key));
  if (unknown !== undefined) throw new FastVizError("CONFIG_UNKNOWN_KEY", `fastviz 配置包含未知键“${unknown}”。`);
  if (params.template !== undefined && params.template !== "pipeline-schedule" && params.template !== "pipeline") {
    throw new FastVizError("CONFIG_INVALID", "template 必须是 pipeline-schedule。");
  }
  if (typeof params.data !== "string" || params.data.trim() === "" || params.data.length > 200) {
    throw new FastVizError("CONFIG_INVALID", "data 必须是 1 到 200 个字符的 Vault 相对路径。");
  }
  const dataPath = params.data.trim().replace(/\\/g, "/");
  const parts = dataPath.split("/");
  if (dataPath.startsWith("/") || /^[a-zA-Z]:/.test(dataPath)
    || parts.some((part) => part === ".." || part === "" || part === ".") || dataPath.includes("\0")) {
    throw new FastVizError("CONFIG_INVALID", "data 必须是 Vault 内的相对路径，不能包含空路径段或 ..。");
  }
  if (!/\.json$/i.test(dataPath)) throw new FastVizError("CONFIG_INVALID", "流水线 data 文件必须使用 .json 扩展名。");
  const rawHeight = params.height ?? 640;
  if (typeof rawHeight !== "number" || !Number.isFinite(rawHeight) || !Number.isInteger(rawHeight)) {
    throw new FastVizError("CONFIG_INVALID", "height 必须是有限整数。");
  }
  if (rawHeight < 120 || rawHeight > 2400) throw new FastVizError("CONFIG_LIMIT", "height 必须在 120 到 2400 像素之间。");
  return { dataPath, height: rawHeight };
}

const pipelineFactory: TemplateFactory = {
  id: "pipeline-schedule",
  dataPath(params): string {
    return validatePipelineParams(params).dataPath;
  },
  async load(params, io): Promise<TemplateInstance> {
    const { dataPath, height } = validatePipelineParams(params);
    const text = await io.readText(dataPath, MAX_PIPELINE_BYTES);
    const data = parsePipelineData(text);
    return new PipelineInstance({
      data,
      height,
      scheduler: io.services.scheduler,
      theme: io.services.theme,
      diagnostics: io.services.diagnostics,
      visibility: io.services.visibility,
      isMobile: io.services.isMobile,
    });
  },
};

const factories = new Map<string, TemplateFactory>([
  [pipelineFactory.id, pipelineFactory],
  [vennTemplateFactory.id, vennTemplateFactory],
  [treeTemplateFactory.id, treeTemplateFactory],
  [dsTemplateFactory.id, dsTemplateFactory],
  [memTemplateFactory.id, memTemplateFactory],
  [matrixTemplateFactory.id, matrixTemplateFactory],
]);

const SUBTYPE_SYNONYM_MAP: Readonly<Record<string, string>> = {
  // ds synonyms
  array: "array",
  arr: "array",
  list: "linked-list",
  "linked-list": "linked-list",
  linkedlist: "linked-list",
  stack: "stack",
  queue: "queue",
  deque: "deque",
  hash: "hash-table",
  "hash-table": "hash-table",
  hashtable: "hash-table",
  graph: "graph",
  dag: "graph",
  digraph: "graph",
  fsm: "fsm",
  dfa: "fsm",
  nfa: "fsm",
  automaton: "fsm",
  // tree subtypes
  bst: "bst",
  avl: "avl",
  rbtree: "rbtree",
  trie: "trie",
  segment: "segment",
  btree: "btree",
  bplustree: "bplustree",
  heap: "heap",
  // mem subtypes
  bitfield: "bitfield",
  memory: "memory",
  struct: "struct",
  // venn / matrix subtypes
  euler: "euler",
  transform: "transform",
};

function normalizeCanonicalSubtype(templateId: string, aliasDirective: string | null): string | null {
  if (aliasDirective === null) return null;
  const lowered = aliasDirective.trim().toLowerCase();
  if (lowered.length === 0 || lowered === templateId) return null;
  if (templateId === "ds") {
    return normalizeDsType(lowered) ?? SUBTYPE_SYNONYM_MAP[lowered] ?? lowered;
  }
  if (templateId === "pipeline-schedule" && (lowered === "pipeline" || lowered === "pipeline-schedule")) {
    return null;
  }
  return SUBTYPE_SYNONYM_MAP[lowered] ?? lowered;
}

export function resolveTemplateId(rawId: string): { templateId: string; aliasDirective: string | null } {
  const trimmed = rawId.trim();
  if (factories.has(trimmed)) {
    return { templateId: trimmed, aliasDirective: null };
  }
  const lowered = trimmed.toLowerCase();
  if (factories.has(lowered)) {
    return { templateId: lowered, aliasDirective: null };
  }
  if (Object.hasOwn(TEMPLATE_DIRECTIVE_MAP, lowered)) {
    const mapped = TEMPLATE_DIRECTIVE_MAP[lowered];
    return {
      templateId: mapped,
      aliasDirective: mapped !== lowered ? lowered : null,
    };
  }
  const dsAlias = normalizeDsType(lowered);
  if (dsAlias !== null) {
    return {
      templateId: "ds",
      aliasDirective: dsAlias,
    };
  }
  return { templateId: trimmed, aliasDirective: null };
}

function extractDirectiveWithOffset(rawSource: string): {
  directive: string | null;
  bodySource: string;
  lineOffset: number;
} {
  const normalized = normalizeLineEndings(rawSource);
  const lines = normalized.split("\n");
  let firstSubstantive = -1;
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = (lines[i] ?? "").trim();
    if (trimmed.length === 0 || trimmed.startsWith("#") || trimmed.startsWith("%%")) {
      continue;
    }
    firstSubstantive = i;
    break;
  }
  if (firstSubstantive === -1) {
    return { directive: null, bodySource: normalized, lineOffset: 0 };
  }
  const firstLine = (lines[firstSubstantive] ?? "").trim();
  const match = DIRECTIVE_LINE_RE.exec(firstLine);
  if (match === null || match[1] === undefined) {
    return { directive: null, bodySource: normalized, lineOffset: 0 };
  }
  const directive = match[1].toLowerCase();
  const rest = lines.slice(firstSubstantive + 1).join("\n");
  return { directive, bodySource: rest, lineOffset: firstSubstantive + 1 };
}

export function extractDirective(rawSource: string): { directive: string | null; bodySource: string } {
  const { directive, bodySource } = extractDirectiveWithOffset(rawSource);
  return { directive, bodySource };
}

export function parseTemplateSource(
  rawSource: string,
  parseYaml: YamlParser,
  defaultTemplateId?: string,
): ParsedTemplateSource {
  const { directive, bodySource, lineOffset } = extractDirectiveWithOffset(rawSource);

  const directiveResolved = directive !== null ? resolveTemplateId(directive) : null;
  const defaultResolved = defaultTemplateId !== undefined && defaultTemplateId.trim().length > 0
    ? resolveTemplateId(defaultTemplateId)
    : null;

  const candidateTemplateId = directiveResolved?.templateId ?? defaultResolved?.templateId ?? null;
  const candidateDirective = directive ?? defaultResolved?.aliasDirective ?? null;
  const candidateDsType = candidateTemplateId === "ds" ? normalizeDsType(candidateDirective) : null;

  const shouldCheckGraphShorthand = candidateTemplateId === "ds"
    && (candidateDsType === null || candidateDsType === "graph" || candidateDsType === "fsm");

  if (shouldCheckGraphShorthand && bodySource.trim().length > 0) {
    const kind = classifyGraphOrFsmBody(bodySource);
    if (kind === "mixed") {
      throw new FastVizError(
        "CONFIG_INVALID",
        "检测到 YAML 字段与图边简写混写。请统一改用纯简写（例如每行 `A -> B: foo`）或完整 YAML（例如 `edges: [[A, B, foo]]`）。",
      );
    }
    if (kind === "shorthand") {
      return {
        templateId: "ds",
        directive: candidateDirective,
        rawSource,
        bodySource,
        parsedYaml: null,
      };
    }
  }

  let parsedYaml: Record<string, unknown> | null = null;
  let yamlFailure: unknown = null;
  let hasYamlFailure = false;
  const yamlText = stripOuterObsidianCommentsPreservingLines(bodySource);

  if (yamlText.trim().length > 0) {
    try {
      const parsed: unknown = parseYaml(yamlText);
      if (isPlainRecord(parsed)) {
        parsedYaml = parsed;
      }
    } catch (error) {
      hasYamlFailure = true;
      yamlFailure = error;
    }
  }

  if (hasYamlFailure && (hasYamlMappingKey(bodySource) || (directive === null && defaultResolved === null))) {
    throw wrapYamlParseError(yamlFailure, yamlText, lineOffset, "fastviz YAML 配置无法解析：");
  }

  const yamlTemplateField = parsedYaml !== null && typeof parsedYaml.template === "string"
    ? parsedYaml.template.trim()
    : "";

  if (yamlTemplateField.length > 0) {
    const yamlResolved = resolveTemplateId(yamlTemplateField);
    if (directiveResolved !== null) {
      const dirSub = normalizeCanonicalSubtype(directiveResolved.templateId, directive);
      const yamlSub = normalizeCanonicalSubtype(yamlResolved.templateId, yamlResolved.aliasDirective);
      const templateMismatch = directiveResolved.templateId !== yamlResolved.templateId;
      const subtypeMismatch = !templateMismatch && dirSub !== null && yamlSub !== null && dirSub !== yamlSub;
      if (templateMismatch || subtypeMismatch) {
        const dirDesc = dirSub !== null
          ? `@${directive}（${directiveResolved.templateId}/${dirSub}）`
          : `@${directive}（${directiveResolved.templateId}）`;
        const yamlDesc = yamlSub !== null
          ? `template: ${yamlTemplateField}（${yamlResolved.templateId}/${yamlSub}）`
          : `template: ${yamlTemplateField}（${yamlResolved.templateId}）`;
        throw new FastVizError(
          "CONFIG_INVALID",
          `模板指令与 template 字段冲突：指令 ${dirDesc} 与配置 ${yamlDesc} 不一致，请只保留一个或改为同一模板。`,
        );
      }
      return {
        templateId: yamlResolved.templateId,
        directive: dirSub !== null ? directive : (yamlResolved.aliasDirective ?? directive),
        rawSource,
        bodySource,
        parsedYaml,
      };
    }
    return {
      templateId: yamlResolved.templateId,
      directive: yamlResolved.aliasDirective,
      rawSource,
      bodySource,
      parsedYaml,
    };
  }

  if (directiveResolved !== null) {
    return {
      templateId: directiveResolved.templateId,
      directive,
      rawSource,
      bodySource,
      parsedYaml,
    };
  }

  if (defaultResolved !== null) {
    return {
      templateId: defaultResolved.templateId,
      directive: defaultResolved.aliasDirective,
      rawSource,
      bodySource,
      parsedYaml,
    };
  }

  if (parsedYaml === null) {
    throw new FastVizError("CONFIG_INVALID", "fastviz 配置必须是键值对象或以 @指令 开头。");
  }
  throw new FastVizError("CONFIG_INVALID", "fastviz 配置必须指定 template。");
}

export function getTemplateFactory(id: string): TemplateFactory | null {
  return factories.get(id) ?? null;
}

export function registerTemplateFactory(factory: TemplateFactory): () => void {
  if (factories.has(factory.id)) throw new FastVizError("CONFIG_INVALID", `模板 “${factory.id}” 已注册。`);
  factories.set(factory.id, factory);
  return () => {
    if (factories.get(factory.id) === factory) factories.delete(factory.id);
  };
}

export async function loadTemplate(
  id: string,
  params: Record<string, unknown>,
  io: TemplateIO,
): Promise<TemplateInstance> {
  const factory = factories.get(id);
  if (factory === undefined) throw new FastVizError("CONFIG_INVALID", `未知模板 “${id}”。`);
  if (factory.load !== undefined) {
    return factory.load(params, io);
  }
  if (factory.loadContext !== undefined) {
    return factory.loadContext({
      rawSource: "",
      bodySource: "",
      directive: null,
      parsedYaml: params,
      io,
    });
  }
  throw new FastVizError("INTERNAL", `模板 “${id}” 未实现加载器。`);
}

export async function loadTemplateFromContext(
  id: string,
  ctx: TemplateLoadContext,
): Promise<TemplateInstance> {
  const factory = factories.get(id);
  if (factory === undefined) throw new FastVizError("CONFIG_INVALID", `未知模板 “${id}”。`);
  if (factory.loadContext !== undefined) {
    return factory.loadContext(ctx);
  }
  if (factory.load !== undefined) {
    if (ctx.parsedYaml === null) {
      throw new FastVizError("CONFIG_INVALID", `模板 “${id}” 需要 YAML 键值配置。`);
    }
    return factory.load(ctx.parsedYaml, ctx.io);
  }
  throw new FastVizError("INTERNAL", `模板 “${id}” 未实现加载器。`);
}
