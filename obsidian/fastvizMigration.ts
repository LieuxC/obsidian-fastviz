import {
  Modal,
  Notice,
  TFile,
  parseYaml as obsidianParseYaml,
  stringifyYaml as obsidianStringifyYaml,
  type App,
} from "obsidian";
import {
  detectSourceForm,
  stripOuterObsidianCommentsPreservingLines,
  type YamlParser,
} from "../src/core/config/detect";
import {
  packFastVizDocument,
  parseFastVizDocument,
  serializeFastVizDocument,
  type FastVizDocument,
  type YamlStringifier,
} from "../src/core/config/document";
import { parsePlot2D } from "../src/core/config/plot2dConfig";
import { parsePlot3D } from "../src/core/config/plot3dConfig";
import { plot2dToYamlObject, plot3dToYamlObject } from "../src/core/config/serialize";
import {
  DIRECTIVE_TO_SUBTYPE_FIELD,
  TEMPLATE_BLOCK_ALIASES,
  type FastVizDocumentType,
} from "../src/core/config/templateCatalog";
import { FastVizError } from "../src/core/errors";
import { getUiStrings } from "../src/core/i18n";
import { parseSandboxConfig } from "../src/sandbox/sandboxConfig";
import type { FastVizSettings } from "../src/settings";
import {
  extractDirective,
  parseTemplateSource,
  resolveTemplateId,
  type TemplateLoadContext,
} from "../src/templates";
import { parseDsSpec } from "../src/templates/ds/parser";
import { parseGridFromText, parseMatrixSpec } from "../src/templates/matrix/schema";
import { parseMemSpec } from "../src/templates/mem/parser";
import { parseTreeSpec } from "../src/templates/tree/parser";
import type { TreeNodeData } from "../src/templates/tree/schema";
import { isTreeNullToken, splitTreeArrayTokens } from "../src/templates/tree/tokenize";
import { parseVennSource } from "../src/templates/venn/parser";
import { ensureFolderExists } from "./createFastVizModal";
import { resolveNewFastVizPath } from "./fastvizPath";
import { resolveVaultFile } from "./vaultFiles";

export const LEGACY_FASTVIZ_LANGUAGES = [
  "plot",
  "plot3d",
  "fv-venn",
  "fv-tree",
  "fv-ds",
  "fv-mem",
  "fv-matrix",
  "fastviz",
  "fastviz-html",
] as const;

export type LegacyFastVizLanguage = (typeof LEGACY_FASTVIZ_LANGUAGES)[number];

const LEGACY_LANGUAGE_SET = new Set<string>(LEGACY_FASTVIZ_LANGUAGES);
const SANDBOX_YAML_KEYS = new Set([
  "src",
  "html",
  "height",
  "network",
  "title",
  "props",
  "params",
  "style",
  "ui",
]);
const FENCE_ALIAS_MAP = new Map<string, string>(
  TEMPLATE_BLOCK_ALIASES.map((entry) => [entry.language, entry.defaultTemplateId]),
);

const OPEN_FENCE_RE = /^([ \t]*(?:>[ \t]*)*)(`{3,}|~{3,})([^\r\n]*)$/;

export interface ScannedLegacyBlock {
  readonly language: string;
  readonly body: string;
  readonly startOffset: number;
  readonly endOffset: number;
  readonly line: number;
  readonly indent: string;
}

export type MigrationBlockPlan =
  | {
    readonly notePath: string;
    readonly block: ScannedLegacyBlock;
    readonly status: "ready";
    readonly doc: FastVizDocument;
    readonly serialized: string;
    readonly targetPath: string;
    readonly suggestedName: string;
  }
  | {
    readonly notePath: string;
    readonly block: ScannedLegacyBlock;
    readonly status: "error";
    readonly error: string;
  };

export interface MigrationExecutionResult {
  readonly createdPaths: string[];
  readonly modifiedNotes: string[];
  readonly migratedCount: number;
  readonly skippedCount: number;
  readonly errors: Array<{ notePath: string; line: number; message: string }>;
}

export interface ConvertLegacyOptions {
  app?: App;
  sourceNotePath?: string;
}

export interface PlanMigrationOptions {
  parseYaml?: YamlParser;
  stringifyYaml?: YamlStringifier;
  reservedPaths?: Set<string>;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stripBlockquotePrefix(line: string, prefix: string): string {
  if (prefix.length === 0) return line;
  if (line.startsWith(prefix)) return line.slice(prefix.length);
  const trimmedPrefix = prefix.trimEnd();
  if (trimmedPrefix.length > 0 && line.startsWith(trimmedPrefix)) {
    const rest = line.slice(trimmedPrefix.length);
    return rest.startsWith(" ") || rest.startsWith("\t") ? rest.slice(1) : rest;
  }
  return line;
}

function isMatchingClosingFence(line: string, fenceChar: string, minLen: number, prefix: string): boolean {
  const unprefixed = stripBlockquotePrefix(line, prefix).trim();
  if (unprefixed.length < minLen) return false;
  for (let i = 0; i < unprefixed.length; i += 1) {
    if (unprefixed[i] !== fenceChar) return false;
  }
  return true;
}

export function scanLegacyFastVizBlocks(markdown: string): ScannedLegacyBlock[] {
  const blocks: ScannedLegacyBlock[] = [];
  let offset = 0;
  let lineNo = 1;

  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;
  let fencePrefix = "";
  let fenceLang = "";
  let fenceStartOffset = 0;
  let fenceStartLine = 0;
  let bodyLines: string[] = [];

  while (offset <= markdown.length) {
    const nextNewline = markdown.indexOf("\n", offset);
    const lineEnd = nextNewline === -1 ? markdown.length : nextNewline;
    const rawLine = markdown.slice(offset, lineEnd);
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;

    if (!inFence) {
      const open = OPEN_FENCE_RE.exec(line);
      if (open?.[2] !== undefined) {
        const prefix = open[1] ?? "";
        const fence = open[2];
        const info = (open[3] ?? "").trim();
        const lang = (info.split(/\s+/)[0] ?? "").toLowerCase();
        inFence = true;
        fenceChar = fence[0] ?? "`";
        fenceLen = fence.length;
        fencePrefix = prefix;
        fenceLang = lang;
        fenceStartOffset = offset;
        fenceStartLine = lineNo;
        bodyLines = [];
      }
    } else if (isMatchingClosingFence(line, fenceChar, fenceLen, fencePrefix)) {
      if (LEGACY_LANGUAGE_SET.has(fenceLang)) {
        blocks.push({
          language: fenceLang,
          body: bodyLines.join("\n"),
          startOffset: fenceStartOffset,
          endOffset: lineEnd,
          line: fenceStartLine,
          indent: fencePrefix,
        });
      }
      inFence = false;
      fenceLang = "";
      bodyLines = [];
    } else {
      bodyLines.push(stripBlockquotePrefix(line, fencePrefix));
    }

    if (nextNewline === -1) break;
    offset = nextNewline + 1;
    lineNo += 1;
  }

  return blocks;
}

function normalizeVaultRef(rawPath: string, options?: ConvertLegacyOptions): string {
  const trimmed = rawPath.trim();
  if (trimmed.length === 0 || options?.app === undefined || options.sourceNotePath === undefined) {
    return trimmed;
  }
  const resolved = resolveVaultFile(options.app, options.sourceNotePath, trimmed);
  return resolved !== null ? resolved.path : trimmed;
}

function createDummyIo(): TemplateLoadContext["io"] {
  return {
    readText: () => Promise.reject(new FastVizError("INTERNAL", "迁移转换阶段不读取外部文件。")),
    services: undefined as unknown as TemplateLoadContext["io"]["services"],
  };
}

function serializeTreeNode(node: TreeNodeData): Record<string, unknown> {
  const out: Record<string, unknown> = { id: node.id, label: node.label };
  if (node.keys !== undefined && node.keys.length > 0) out.keys = [...node.keys];
  if (node.color !== undefined) out.color = node.color;
  if (node.badge !== undefined) out.badge = node.badge;
  if (node.range !== undefined) out.range = [node.range[0], node.range[1]];
  if (node.lazy !== undefined) out.lazy = node.lazy;
  if (node.edgeLabel !== undefined) out.edgeLabel = node.edgeLabel;
  if (node.highlighted === true) out.highlighted = true;
  if (node.isTerminal === true) out.terminal = true;
  if (node.left !== undefined || node.right !== undefined) {
    if (node.left !== null && node.left !== undefined) out.left = serializeTreeNode(node.left);
    if (node.right !== null && node.right !== undefined) out.right = serializeTreeNode(node.right);
  } else if (node.children !== undefined && node.children.length > 0) {
    out.children = node.children.map((child) => serializeTreeNode(child));
  }
  return out;
}

function parseTreeBracketItems(rawBody: string): Array<string | number | null> {
  const trimmed = rawBody.trim();
  const tokens = splitTreeArrayTokens(trimmed);
  return tokens.map((token) => {
    const clean = token.trim();
    if (isTreeNullToken(clean)) return null;
    if (/^[+-]?\d+(?:\.\d+)?$/.test(clean)) {
      const n = Number(clean);
      if (Number.isFinite(n)) return n;
    }
    if ((clean.startsWith("\"") && clean.endsWith("\"")) || (clean.startsWith("'") && clean.endsWith("'"))) {
      return clean.slice(1, -1);
    }
    return clean;
  });
}

function templateIdToFastVizType(templateId: string): FastVizDocumentType {
  if (templateId === "pipeline-schedule") return "pipeline";
  if (templateId === "venn" || templateId === "tree" || templateId === "ds" || templateId === "mem" || templateId === "matrix") {
    return templateId;
  }
  throw new FastVizError("CONFIG_INVALID", `不支持迁移的模板类型 “${templateId}”。`);
}

function buildShorthandSpec(
  type: FastVizDocumentType,
  rawSource: string,
  bodySource: string,
  directive: string | null,
): Record<string, unknown> {
  const ctx: TemplateLoadContext = {
    rawSource,
    bodySource,
    directive,
    parsedYaml: null,
    io: createDummyIo(),
  };

  if (type === "venn") {
    const spec = parseVennSource(ctx);
    const out: Record<string, unknown> = {
      sets: spec.sets.map((s) => {
        const entry: Record<string, unknown> = { id: s.id };
        if (s.label !== s.id) entry.label = s.label;
        if (s.elements.length > 0) entry.elements = [...s.elements];
        else if (s.size !== null) entry.size = s.size;
        return entry;
      }),
    };
    if (spec.layout === "euler") out.layout = "euler";
    return out;
  }

  if (type === "tree") {
    const spec = parseTreeSpec(ctx);
    const trimmed = bodySource.trim();
    if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
      return {
        kind: spec.kind,
        nodes: parseTreeBracketItems(trimmed),
      };
    }
    return {
      kind: spec.kind,
      root: serializeTreeNode(spec.root),
    };
  }

  if (type === "ds") {
    const spec = parseDsSpec(ctx);
    if (spec.type === "fsm") {
      const out: Record<string, unknown> = {
        type: "fsm",
        states: spec.nodes.map((n) => n.id),
        start: spec.startState,
        accept: [...spec.acceptStates],
        transitions: spec.edges.map((e) => [e.from, e.to, e.label ?? ""]),
      };
      if (spec.input.length > 0) out.input = spec.input;
      return out;
    }
    if (spec.type === "graph") {
      const out: Record<string, unknown> = {
        type: "graph",
        nodes: spec.nodes.map((n) => n.id),
        edges: spec.edges.map((e) => (e.label !== undefined ? [e.from, e.to, e.label] : [e.from, e.to])),
      };
      if (!spec.directed) out.directed = false;
      return out;
    }
    throw new FastVizError("CONFIG_INVALID", `暂不支持自动转换 ds 简写类型 “${spec.type}”。`);
  }

  if (type === "mem") {
    const spec = parseMemSpec(ctx);
    if (spec.mode === "memory" && spec.submode === "struct") {
      return {
        mode: "struct",
        struct: bodySource.trim(),
      };
    }
    throw new FastVizError("CONFIG_INVALID", `暂不支持自动转换 mem 简写模式 “${spec.mode}”。`);
  }

  if (type === "matrix") {
    parseMatrixSpec(ctx);
    const grid = parseGridFromText(bodySource);
    const out: Record<string, unknown> = {
      data: grid.data,
    };
    if (grid.rowSplits.length > 0) out.rowSplits = grid.rowSplits;
    if (grid.colSplits.length > 0) out.colSplits = grid.colSplits;
    return out;
  }

  throw new FastVizError("CONFIG_INVALID", `类型 “${type}” 不支持 L1 简写迁移。`);
}

function validateTemplateYamlSpec(
  type: FastVizDocumentType,
  spec: Record<string, unknown>,
  directive: string | null,
  stringifyYaml: YamlStringifier,
): void {
  if (type === "pipeline") {
    if (typeof spec.data !== "string" || spec.data.trim().length === 0) {
      throw new FastVizError("CONFIG_INVALID", "pipeline 配置缺少有效的 data 文件路径。");
    }
    return;
  }
  const ctx: TemplateLoadContext = {
    rawSource: stringifyYaml(spec),
    bodySource: stringifyYaml(spec),
    directive,
    parsedYaml: spec,
    io: createDummyIo(),
  };
  if (type === "venn") parseVennSource(ctx);
  else if (type === "tree") parseTreeSpec(ctx);
  else if (type === "ds") parseDsSpec(ctx);
  else if (type === "mem") parseMemSpec(ctx);
  else if (type === "matrix") parseMatrixSpec(ctx);
}

export function convertLegacyCodeBlockToFastViz(
  language: string,
  body: string,
  parseYaml: YamlParser = obsidianParseYaml,
  stringifyYaml: YamlStringifier = obsidianStringifyYaml,
  options?: ConvertLegacyOptions,
): FastVizDocument {
  const lang = language.trim().toLowerCase();
  if (!LEGACY_LANGUAGE_SET.has(lang)) {
    throw new FastVizError("CONFIG_INVALID", `不支持迁移的围栏语言 “${language}”。`);
  }

  let doc: FastVizDocument;

  if (lang === "plot") {
    const compiled = parsePlot2D(body, parseYaml);
    const form = detectSourceForm(body);
    let specObj: Record<string, unknown>;
    if (form.form === "L2") {
      const parsed: unknown = parseYaml(form.text);
      if (!isPlainRecord(parsed)) {
        throw new FastVizError("CONFIG_INVALID", "plot YAML 配置必须是键值对象。");
      }
      specObj = parsed;
    } else {
      specObj = plot2dToYamlObject(compiled.spec);
    }
    doc = packFastVizDocument({ type: "plot", spec: specObj });
  } else if (lang === "plot3d") {
    const compiled = parsePlot3D(body, parseYaml);
    const form = detectSourceForm(body);
    let specObj: Record<string, unknown>;
    if (form.form === "L2") {
      const parsed: unknown = parseYaml(form.text);
      if (!isPlainRecord(parsed)) {
        throw new FastVizError("CONFIG_INVALID", "plot3d YAML 配置必须是键值对象。");
      }
      specObj = parsed;
    } else {
      specObj = plot3dToYamlObject(compiled.spec);
    }
    doc = packFastVizDocument({ type: "plot3d", spec: specObj });
  } else if (lang === "fastviz-html") {
    parseSandboxConfig(body, parseYaml);
    let yamlCandidate: unknown;
    try {
      yamlCandidate = parseYaml(stripOuterObsidianCommentsPreservingLines(body));
    } catch {
      yamlCandidate = null;
    }
    if (
      isPlainRecord(yamlCandidate)
      && Object.keys(yamlCandidate).length > 0
      && Object.keys(yamlCandidate).every((key) => SANDBOX_YAML_KEYS.has(key))
    ) {
      const specObj: Record<string, unknown> = { ...yamlCandidate };
      if (typeof specObj.src === "string") {
        specObj.src = normalizeVaultRef(specObj.src, options);
      }
      doc = packFastVizDocument({ type: "html", spec: specObj });
    } else {
      doc = packFastVizDocument({ type: "html", spec: { html: body.trim() } });
    }
  } else {
    const defaultTemplateId = FENCE_ALIAS_MAP.get(lang);
    let parsed: ReturnType<typeof parseTemplateSource>;
    try {
      parsed = parseTemplateSource(body, parseYaml, defaultTemplateId);
    } catch (error) {
      const extracted = extractDirective(body);
      const resolved = extracted.directive !== null
        ? resolveTemplateId(extracted.directive)
        : (defaultTemplateId !== undefined ? resolveTemplateId(defaultTemplateId) : null);
      if (resolved?.templateId === "tree") {
        parsed = {
          templateId: "tree",
          directive: extracted.directive ?? resolved.aliasDirective,
          rawSource: body,
          bodySource: extracted.bodySource,
          parsedYaml: null,
        };
      } else {
        throw error;
      }
    }
    const type = templateIdToFastVizType(parsed.templateId);
    let specObj: Record<string, unknown>;

    if (parsed.parsedYaml !== null) {
      specObj = { ...parsed.parsedYaml };
      delete specObj.template;
      if (parsed.directive !== null) {
        const mapping = DIRECTIVE_TO_SUBTYPE_FIELD[parsed.directive];
        if (mapping !== undefined && !Object.hasOwn(specObj, mapping[0])) {
          specObj[mapping[0]] = mapping[1];
        }
      }
      if (type === "pipeline" && typeof specObj.data === "string") {
        specObj.data = normalizeVaultRef(specObj.data, options);
      }
      validateTemplateYamlSpec(type, specObj, parsed.directive, stringifyYaml);
    } else {
      specObj = buildShorthandSpec(type, body, parsed.bodySource, parsed.directive);
      validateTemplateYamlSpec(type, specObj, parsed.directive, stringifyYaml);
    }

    doc = packFastVizDocument({ type, spec: specObj });
  }

  // Mandatory round-trip validation to guarantee every generated .fastviz file parses cleanly.
  const serialized = serializeFastVizDocument(doc, stringifyYaml);
  parseFastVizDocument(serialized, parseYaml);
  return doc;
}

async function resolveUniqueBatchPath(
  app: App,
  sourceNotePath: string,
  suggestedName: string,
  settings: Pick<FastVizSettings, "assetStorageMode" | "assetsFolder">,
  reservedPaths: Set<string>,
): Promise<string> {
  const initial = await resolveNewFastVizPath(app, sourceNotePath, suggestedName, settings);
  if (!reservedPaths.has(initial)) {
    reservedPaths.add(initial);
    return initial;
  }
  const match = /^(.*?)(\.fastviz)$/i.exec(initial);
  const stem = match?.[1] ?? initial;
  const ext = match?.[2] ?? ".fastviz";
  let idx = 2;
  while (idx < 10_000) {
    const candidate = `${stem}-${idx}${ext}`;
    if (!reservedPaths.has(candidate) && app.vault.getAbstractFileByPath(candidate) === null) {
      reservedPaths.add(candidate);
      return candidate;
    }
    idx += 1;
  }
  const fallback = `${stem}-${Date.now()}${ext}`;
  reservedPaths.add(fallback);
  return fallback;
}

export async function planNoteMigration(
  app: App,
  noteFile: TFile,
  settings: Pick<FastVizSettings, "assetStorageMode" | "assetsFolder">,
  options: PlanMigrationOptions = {},
): Promise<MigrationBlockPlan[]> {
  const parseYaml = options.parseYaml ?? obsidianParseYaml;
  const stringifyYaml = options.stringifyYaml ?? obsidianStringifyYaml;
  const reserved = options.reservedPaths ?? new Set<string>();
  const markdown = await app.vault.read(noteFile);
  const blocks = scanLegacyFastVizBlocks(markdown);
  const plans: MigrationBlockPlan[] = [];

  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i];
    if (block === undefined) continue;
    try {
      const doc = convertLegacyCodeBlockToFastViz(
        block.language,
        block.body,
        parseYaml,
        stringifyYaml,
        { app, sourceNotePath: noteFile.path },
      );
      const serialized = serializeFastVizDocument(doc, stringifyYaml);
      const suggestedName = doc.title !== undefined && doc.title.trim().length > 0
        ? doc.title.trim()
        : `${noteFile.basename}-${doc.type}-${i + 1}`;
      const targetPath = await resolveUniqueBatchPath(app, noteFile.path, suggestedName, settings, reserved);
      plans.push({
        notePath: noteFile.path,
        block,
        status: "ready",
        doc,
        serialized,
        targetPath,
        suggestedName,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      plans.push({
        notePath: noteFile.path,
        block,
        status: "error",
        error: message,
      });
    }
  }

  return plans;
}

export async function planVaultMigration(
  app: App,
  settings: Pick<FastVizSettings, "assetStorageMode" | "assetsFolder">,
  options: PlanMigrationOptions = {},
): Promise<MigrationBlockPlan[]> {
  const reserved = options.reservedPaths ?? new Set<string>();
  const mdFiles = app.vault.getMarkdownFiles().slice().sort((a, b) => a.path.localeCompare(b.path));
  const allPlans: MigrationBlockPlan[] = [];
  for (const file of mdFiles) {
    const notePlans = await planNoteMigration(app, file, settings, { ...options, reservedPaths: reserved });
    allPlans.push(...notePlans);
  }
  return allPlans;
}

export async function executeMigrationPlans(
  app: App,
  plans: readonly MigrationBlockPlan[],
): Promise<MigrationExecutionResult> {
  const createdPaths: string[] = [];
  const modifiedNotes: string[] = [];
  const errors: Array<{ notePath: string; line: number; message: string }> = [];
  let migratedCount = 0;
  let skippedCount = 0;

  const readyByNote = new Map<string, Array<Extract<MigrationBlockPlan, { status: "ready" }>>>();
  for (const plan of plans) {
    if (plan.status !== "ready") {
      skippedCount += 1;
      continue;
    }
    const list = readyByNote.get(plan.notePath) ?? [];
    list.push(plan);
    readyByNote.set(plan.notePath, list);
  }

  for (const [notePath, notePlans] of readyByNote) {
    const noteFile = app.vault.getAbstractFileByPath(notePath);
    if (!(noteFile instanceof TFile)) {
      for (const p of notePlans) {
        skippedCount += 1;
        errors.push({ notePath, line: p.block.line, message: "Note file not found" });
      }
      continue;
    }

    const createdForNote: Array<Extract<MigrationBlockPlan, { status: "ready" }>> = [];
    for (const plan of notePlans) {
      try {
        const slashIdx = plan.targetPath.lastIndexOf("/");
        if (slashIdx > 0) {
          await ensureFolderExists(app, plan.targetPath.slice(0, slashIdx));
        }
        await app.vault.create(plan.targetPath, plan.serialized);
        createdPaths.push(plan.targetPath);
        createdForNote.push(plan);
      } catch (error) {
        skippedCount += 1;
        errors.push({
          notePath,
          line: plan.block.line,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }

    if (createdForNote.length === 0) continue;

    try {
      const original = await app.vault.read(noteFile);
      let updated = original;
      const sorted = createdForNote.slice().sort((a, b) => b.block.startOffset - a.block.startOffset);
      for (const plan of sorted) {
        const embed = `${plan.block.indent}![[${plan.targetPath}]]`;
        updated = `${updated.slice(0, plan.block.startOffset)}${embed}${updated.slice(plan.block.endOffset)}`;
      }
      await app.vault.modify(noteFile, updated);
      modifiedNotes.push(notePath);
      migratedCount += createdForNote.length;
    } catch (error) {
      skippedCount += createdForNote.length;
      errors.push({
        notePath,
        line: createdForNote[0]?.block.line ?? 1,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return {
    createdPaths,
    modifiedNotes,
    migratedCount,
    skippedCount,
    errors,
  };
}

export class FastVizMigrationModal extends Modal {
  private readonly selected = new Set<MigrationBlockPlan>();

  constructor(
    app: App,
    private readonly plans: readonly MigrationBlockPlan[],
    private readonly titleText: string,
    private readonly onDone?: (result: MigrationExecutionResult) => void,
  ) {
    super(app);
    for (const plan of plans) {
      if (plan.status === "ready") this.selected.add(plan);
    }
  }

  override onOpen(): void {
    const ui = getUiStrings().migration;
    const { contentEl } = this;
    contentEl.replaceChildren();
    contentEl.classList.add("fastviz-migration-modal");

    const okCount = this.plans.filter((p) => p.status === "ready").length;
    const errCount = this.plans.length - okCount;
    const noteCount = new Set(this.plans.map((p) => p.notePath)).size;

    contentEl.createEl("h3", { text: this.titleText });
    contentEl.createDiv({
      cls: "fastviz-migration-summary",
      text: ui.summary(okCount, errCount, noteCount),
    });

    const toolbar = contentEl.createDiv({ cls: "fastviz-migration-toolbar" });
    const selectAllBtn = toolbar.createEl("button", {
      cls: "fastviz-tool-button",
      text: ui.selectAll,
      attr: { type: "button" },
    });
    const deselectAllBtn = toolbar.createEl("button", {
      cls: "fastviz-tool-button",
      text: ui.deselectAll,
      attr: { type: "button" },
    });

    const listEl = contentEl.createDiv({ cls: "fastviz-migration-list" });
    const checkboxes: Array<{ plan: MigrationBlockPlan; input: HTMLInputElement }> = [];

    const actions = contentEl.createDiv({ cls: "fastviz-confirm-modal-actions" });
    const cancelBtn = actions.createEl("button", {
      cls: "fastviz-tool-button",
      text: ui.cancelBtn,
      attr: { type: "button" },
    });
    const migrateBtn = actions.createEl("button", {
      cls: "fastviz-tool-button mod-cta",
      attr: { type: "button" },
    });

    const syncMigrateBtn = (): void => {
      migrateBtn.textContent = ui.migrateBtn(this.selected.size);
      migrateBtn.disabled = this.selected.size === 0;
    };

    for (const plan of this.plans) {
      const row = listEl.createDiv({
        cls: `fastviz-migration-row${plan.status === "error" ? " is-error" : ""}`,
      });
      const input = row.createEl("input", {
        cls: "fastviz-migration-checkbox",
        attr: { type: "checkbox" },
      });
      input.checked = plan.status === "ready" && this.selected.has(plan);
      input.disabled = plan.status !== "ready";
      if (plan.status === "ready") {
        input.addEventListener("change", () => {
          if (input.checked) this.selected.add(plan);
          else this.selected.delete(plan);
          syncMigrateBtn();
        });
      }
      checkboxes.push({ plan, input });

      const meta = row.createDiv({ cls: "fastviz-migration-meta" });
      meta.createDiv({
        cls: "fastviz-migration-source",
        text: `${plan.notePath}:${plan.block.line} (${plan.block.language})`,
      });
      if (plan.status === "ready") {
        meta.createDiv({ cls: "fastviz-migration-target", text: `→ ${plan.targetPath}` });
      } else {
        meta.createDiv({ cls: "fastviz-migration-error", text: ui.statusError(plan.error) });
      }

      row.createSpan({
        cls: `fastviz-migration-badge${plan.status === "error" ? " is-error" : " is-ready"}`,
        text: plan.status === "ready" ? ui.statusReady : ui.statusError("").replace(/[:：]\s*$/, ""),
      });
    }

    selectAllBtn.addEventListener("click", () => {
      for (const { plan, input } of checkboxes) {
        if (plan.status === "ready") {
          this.selected.add(plan);
          input.checked = true;
        }
      }
      syncMigrateBtn();
    });
    deselectAllBtn.addEventListener("click", () => {
      this.selected.clear();
      for (const { input } of checkboxes) input.checked = false;
      syncMigrateBtn();
    });
    cancelBtn.addEventListener("click", () => this.close());

    migrateBtn.addEventListener("click", () => {
      const chosen = this.plans.filter((p) => p.status === "ready" && this.selected.has(p));
      if (chosen.length === 0) return;
      migrateBtn.disabled = true;
      void executeMigrationPlans(this.app, chosen)
        .then((result) => {
          new Notice(ui.doneNotice(result.migratedCount, result.skippedCount + errCount));
          this.onDone?.(result);
          this.close();
        })
        .catch((error: unknown) => {
          const message = error instanceof Error ? error.message : String(error);
          new Notice(ui.failedNotice(message));
          syncMigrateBtn();
        });
    });

    syncMigrateBtn();
  }

  override onClose(): void {
    this.contentEl.replaceChildren();
  }
}
