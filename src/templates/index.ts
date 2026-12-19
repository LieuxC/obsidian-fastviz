import { FastVizError } from "../core/errors";
import type { YamlParser } from "../core/config/plot3dConfig";
import type { Services } from "../main";
import { dsTemplateFactory } from "./ds";
import { matrixTemplateFactory } from "./matrix";
import { memTemplateFactory } from "./mem";
import { PipelineInstance } from "./pipeline/pipelineInstance";
import { parsePipelineData } from "./pipeline/validate";
import { treeTemplateFactory } from "./tree";
import { vennTemplateFactory } from "./venn";

export interface TemplateIO {
  readText(path: string, maxBytes: number): Promise<string>;
  services: Services;
  onCopyPng?: (layer: HTMLDivElement) => Promise<void>;
  onExportPng?: (layer: HTMLDivElement, suffix?: string) => Promise<void>;
  onSaveSource?: (newBody: string) => Promise<boolean>;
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
    const mapped = TEMPLATE_DIRECTIVE_MAP[lowered]!;
    return {
      templateId: mapped,
      aliasDirective: mapped !== lowered ? lowered : null,
    };
  }
  return { templateId: trimmed, aliasDirective: null };
}

export function extractDirective(rawSource: string): { directive: string | null; bodySource: string } {
  const normalized = rawSource.replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");
  let firstNonEmpty = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if ((lines[i] ?? "").trim().length > 0) {
      firstNonEmpty = i;
      break;
    }
  }
  if (firstNonEmpty === -1) {
    return { directive: null, bodySource: normalized };
  }
  const firstLine = (lines[firstNonEmpty] ?? "").trim();
  const match = DIRECTIVE_LINE_RE.exec(firstLine);
  if (match === null || match[1] === undefined) {
    return { directive: null, bodySource: normalized };
  }
  const directive = match[1].toLowerCase();
  const rest = lines.slice(firstNonEmpty + 1).join("\n");
  return { directive, bodySource: rest };
}

export function parseTemplateSource(
  rawSource: string,
  parseYaml: YamlParser,
  defaultTemplateId?: string,
): ParsedTemplateSource {
  const { directive, bodySource } = extractDirective(rawSource);

  let parsedYaml: Record<string, unknown> | null = null;
  let yamlError: string | null = null;

  if (bodySource.trim().length > 0) {
    try {
      const parsed: unknown = parseYaml(bodySource);
      if (isPlainRecord(parsed)) {
        parsedYaml = parsed;
      }
    } catch (error) {
      yamlError = error instanceof Error ? error.message : String(error);
    }
  }

  const yamlTemplateField = parsedYaml !== null && typeof parsedYaml.template === "string"
    ? parsedYaml.template.trim()
    : "";

  if (yamlTemplateField.length > 0) {
    const resolved = resolveTemplateId(yamlTemplateField);
    return {
      templateId: resolved.templateId,
      directive: directive ?? resolved.aliasDirective,
      rawSource,
      bodySource,
      parsedYaml,
    };
  }

  if (directive !== null) {
    const resolved = resolveTemplateId(directive);
    return {
      templateId: resolved.templateId,
      directive,
      rawSource,
      bodySource,
      parsedYaml,
    };
  }

  if (defaultTemplateId !== undefined && defaultTemplateId.trim().length > 0) {
    const resolved = resolveTemplateId(defaultTemplateId);
    return {
      templateId: resolved.templateId,
      directive: resolved.aliasDirective,
      rawSource,
      bodySource,
      parsedYaml,
    };
  }

  if (yamlError !== null) {
    throw new FastVizError("CONFIG_INVALID", `fastviz YAML 配置无法解析：${yamlError}`);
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
