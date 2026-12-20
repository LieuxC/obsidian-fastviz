import type { YamlParser } from "../../core/config/detect";
import type { CandidateValidationResult, ValidationIssue } from "../../core/config/validateCandidate";
import type { PlotStyle } from "../../core/types";
import type { ParsedTemplateSource, TemplateIO } from "../index";
import { compileBoolExpr, type VennSetRef } from "./boolExpr";
import { parseVennSource } from "./parser";
import type { VennSpec } from "./schema";

export type TemplateSourceParser = (
  source: string,
  parseYaml: YamlParser,
  defaultTemplateId?: string,
) => ParsedTemplateSource;

export interface VennAllowedChanges {
  highlight?: string | null;
  style?: PlotStyle | null;
}

export interface VennSavePreparation {
  mode: "in-place" | "needs-manual";
  candidateBody: string;
  reason?: string;
}

interface TopLevelEntry {
  key: string;
  startLine: number;
  endLine: number; // inclusive
  colonIndex: number;
  rawRest: string;
  isMultiline: boolean;
  isBlockScalar: boolean;
  hasUnclosedQuote: boolean;
  hasAnchorOrAlias: boolean;
}

const DIRECTIVE_RE = /^@[a-zA-Z][a-zA-Z0-9_-]*\s*$/;
const TOP_LEVEL_KEY_RE = /^([A-Za-z_][A-Za-z0-9_-]*)([ \t]*):(.*)$/;
const BLOCK_SCALAR_RE = /^[|>][+-]?\d*[ \t]*(?:#.*)?$/;
const ANCHOR_ALIAS_RE = /(?:^|[ \t:,[\]{}])([&*][A-Za-z0-9_-]+)|^<<[ \t]*:/;

function splitValueAndComment(rawRest: string): {
  leadingWs: string;
  valuePart: string;
  trailingComment: string;
  hasUnclosedQuote: boolean;
} {
  const leadingMatch = /^([ \t]*)/.exec(rawRest);
  const leadingWs = leadingMatch?.[1] ?? "";
  const afterWs = rawRest.slice(leadingWs.length);
  let quote: "'" | "\"" | null = null;
  let commentStart = -1;
  for (let i = 0; i < afterWs.length; i += 1) {
    const ch = afterWs[i];
    if (quote === "\"") {
      if (ch === "\\") {
        i += 1;
        continue;
      }
      if (ch === "\"") quote = null;
      continue;
    }
    if (quote === "'") {
      if (ch === "'") {
        if (afterWs[i + 1] === "'") {
          i += 1;
          continue;
        }
        quote = null;
      }
      continue;
    }
    if (ch === "\"" || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === "#" && (i === 0 || afterWs[i - 1] === " " || afterWs[i - 1] === "\t")) {
      commentStart = i;
      break;
    }
  }
  if (commentStart === -1) {
    return {
      leadingWs,
      valuePart: afterWs.trimEnd(),
      trailingComment: "",
      hasUnclosedQuote: quote !== null,
    };
  }
  const beforeComment = afterWs.slice(0, commentStart);
  const valuePart = beforeComment.trimEnd();
  const gap = beforeComment.slice(valuePart.length);
  return {
    leadingWs,
    valuePart,
    trailingComment: `${gap}${afterWs.slice(commentStart)}`,
    hasUnclosedQuote: quote !== null,
  };
}

function scanTopLevelEntries(lines: readonly string[], startIndex: number): {
  entries: TopLevelEntry[];
  hasAnyAnchorOrAlias: boolean;
  hasNonYamlContent: boolean;
} {
  const entries: TopLevelEntry[] = [];
  let hasAnyAnchorOrAlias = false;
  let hasNonYamlContent = false;
  let i = startIndex;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    if (trimmed.length === 0 || trimmed.startsWith("#")) {
      i += 1;
      continue;
    }
    if (ANCHOR_ALIAS_RE.test(line)) {
      hasAnyAnchorOrAlias = true;
    }
    if (/^[ \t]/.test(line)) {
      // Orphan indented line before any key
      hasNonYamlContent = true;
      i += 1;
      continue;
    }
    const keyMatch = TOP_LEVEL_KEY_RE.exec(line);
    if (keyMatch === null) {
      hasNonYamlContent = true;
      i += 1;
      continue;
    }
    const key = keyMatch[1];
    const rawRest = keyMatch[3];
    const colonIndex = key.length + keyMatch[2].length;
    const { valuePart, hasUnclosedQuote } = splitValueAndComment(rawRest);
    const isBlockScalar = BLOCK_SCALAR_RE.test(valuePart);

    let endLine = i;
    let j = i + 1;
    while (j < lines.length) {
      const next = lines[j];
      const nextTrim = next.trim();
      if (nextTrim.length === 0) {
        j += 1;
        continue;
      }
      if (/^[ \t]/.test(next)) {
        if (ANCHOR_ALIAS_RE.test(next)) hasAnyAnchorOrAlias = true;
        endLine = j;
        j += 1;
        continue;
      }
      if (nextTrim.startsWith("#")) {
        // Column-0 comment does not belong to the scalar entry
        break;
      }
      break;
    }

    const isMultiline = endLine > i || isBlockScalar || hasUnclosedQuote;
    entries.push({
      key,
      startLine: i,
      endLine,
      colonIndex,
      rawRest,
      isMultiline,
      isBlockScalar,
      hasUnclosedQuote,
      hasAnchorOrAlias: ANCHOR_ALIAS_RE.test(line),
    });
    i = endLine + 1;
  }

  return { entries, hasAnyAnchorOrAlias, hasNonYamlContent };
}

function formatHighlightYamlScalar(expr: string): string {
  return JSON.stringify(expr);
}

export function prepareVennSaveCandidate(
  rawSource: string,
  changes: VennAllowedChanges,
): VennSavePreparation {
  const eol = rawSource.includes("\r\n") ? "\r\n" : "\n";
  const lines = rawSource.length > 0 ? rawSource.split(/\r?\n/) : [];
  const hasDirective = lines.length > 0 && DIRECTIVE_RE.test(lines[0].trim());
  const scanStart = hasDirective ? 1 : 0;

  const { entries, hasAnyAnchorOrAlias, hasNonYamlContent } = scanTopLevelEntries(lines, scanStart);

  const requestedKeys: Array<{ key: "highlight" | "style"; value: string | null }> = [];
  if (changes.style !== undefined) {
    requestedKeys.push({ key: "style", value: changes.style });
  }
  if (changes.highlight !== undefined) {
    const trimmed = changes.highlight !== null ? changes.highlight.trim() : null;
    requestedKeys.push({
      key: "highlight",
      value: trimmed !== null && trimmed.length > 0 ? formatHighlightYamlScalar(trimmed) : null,
    });
  }

  let needsManualReason: string | undefined;
  if (hasNonYamlContent) {
    needsManualReason = "原代码块不是标准 YAML 键值格式，无法安全局部改写，请复制候选配置手动更新。";
  } else if (hasAnyAnchorOrAlias) {
    needsManualReason = "原代码块包含 YAML 锚点或别名，无法安全局部改写，请复制候选配置手动更新。";
  }

  for (const { key } of requestedKeys) {
    const matches = entries.filter((e) => e.key === key);
    if (matches.length > 1) {
      needsManualReason ??= `原代码块包含重复键 “${key}”，无法安全局部改写，请复制候选配置手动更新。`;
    } else if (matches.length === 1) {
      const entry = matches[0];
      if (entry.isMultiline || entry.isBlockScalar || entry.hasUnclosedQuote || entry.hasAnchorOrAlias) {
        needsManualReason ??= `字段 “${key}” 使用了多行或复杂 YAML 标量，无法无损局部改写，请复制候选配置手动更新。`;
      }
    }
  }

  const nextLines = [...lines];
  // Apply updates in reverse line order for existing keys so indices stay valid
  const replacements: Array<{ start: number; end: number; lines: string[] }> = [];
  const insertions: string[] = [];

  for (const { key, value } of requestedKeys) {
    const matches = entries.filter((e) => e.key === key);
    if (matches.length === 0) {
      if (value !== null) {
        insertions.push(`${key}: ${value}`);
      }
      continue;
    }
    // In fallback candidate mode, remove duplicate trailing entries too so the candidate is clean YAML
    for (let idx = 0; idx < matches.length; idx += 1) {
      const entry = matches[idx];
      if (idx > 0 || value === null) {
        replacements.push({ start: entry.startLine, end: entry.endLine, lines: [] });
      } else {
        const line = lines[entry.startLine];
        const prefix = line.slice(0, entry.colonIndex + 1);
        const { leadingWs, trailingComment } = splitValueAndComment(entry.rawRest);
        const space = leadingWs.length > 0 ? leadingWs : " ";
        const comment = entry.isMultiline ? "" : trailingComment;
        replacements.push({
          start: entry.startLine,
          end: entry.endLine,
          lines: [`${prefix}${space}${value}${comment}`],
        });
      }
    }
  }

  replacements.sort((a, b) => b.start - a.start);
  for (const rep of replacements) {
    nextLines.splice(rep.start, rep.end - rep.start + 1, ...rep.lines);
  }

  if (insertions.length > 0) {
    let insertAt = hasDirective ? 1 : 0;
    while (insertAt < nextLines.length) {
      const trimmed = nextLines[insertAt].trim();
      if (trimmed.startsWith("#") || trimmed.length === 0) {
        insertAt += 1;
        continue;
      }
      if (/^template[ \t]*:/.test(nextLines[insertAt])) {
        insertAt += 1;
        continue;
      }
      break;
    }
    nextLines.splice(insertAt, 0, ...insertions);
  }

  const candidateBody = nextLines.join(eol).trimEnd();
  if (needsManualReason !== undefined) {
    return {
      mode: "needs-manual",
      candidateBody,
      reason: needsManualReason,
    };
  }
  return {
    mode: "in-place",
    candidateBody,
  };
}

function defaultParseVennTemplate(
  source: string,
  parseYaml: YamlParser,
  defaultTemplateId: string | undefined,
): ParsedTemplateSource {
  const normalized = source.replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");
  let directive: string | null = null;
  let bodySource = normalized;
  const firstNonEmptyIdx = lines.findIndex((line) => line.trim().length > 0);
  if (firstNonEmptyIdx >= 0) {
    const match = /^@([a-zA-Z][a-zA-Z0-9_-]*)\s*$/.exec(lines[firstNonEmptyIdx].trim());
    if (match !== null) {
      directive = match[1].toLowerCase();
      bodySource = lines.slice(firstNonEmptyIdx + 1).join("\n");
    }
  }
  let parsedYaml: Record<string, unknown> | null = null;
  if (bodySource.trim().length > 0) {
    const raw = parseYaml(bodySource);
    if (typeof raw === "object" && raw !== null && !Array.isArray(raw)) {
      parsedYaml = raw as Record<string, unknown>;
    }
  }
  let templateId = defaultTemplateId ?? "";
  if (directive === "venn" || directive === "euler") {
    templateId = "venn";
  } else if (typeof parsedYaml?.template === "string") {
    const lowered = parsedYaml.template.trim().toLowerCase();
    templateId = (lowered === "venn" || lowered === "euler") ? "venn" : lowered;
  } else if (directive !== null) {
    templateId = directive;
  }
  return {
    templateId,
    directive,
    rawSource: source,
    bodySource,
    parsedYaml,
  };
}

function parseVennFromRaw(
  source: string,
  parseYaml: YamlParser,
  defaultTemplateId: string | undefined,
  parseTemplate?: TemplateSourceParser,
): VennSpec {
  const parsed = (parseTemplate ?? defaultParseVennTemplate)(source, parseYaml, defaultTemplateId);
  if (parsed.templateId !== "venn") {
    throw new Error(`目标模板变为 “${parsed.templateId}”，而非 venn。`);
  }
  const stubIo = {} as TemplateIO;
  return parseVennSource({
    rawSource: parsed.rawSource,
    bodySource: parsed.bodySource,
    directive: parsed.directive,
    parsedYaml: parsed.parsedYaml,
    defaultTemplateId,
    io: stubIo,
  });
}

function diffScalar(issues: ValidationIssue[], path: string, expected: unknown, actual: unknown): void {
  if (expected !== actual) {
    issues.push({
      path,
      message: `${path} 发生未授权变化（期望 ${String(expected)}，实际 ${String(actual)}）`,
    });
  }
}

function diffStringArray(
  issues: ValidationIssue[],
  path: string,
  expected: readonly string[],
  actual: readonly string[],
): void {
  if (expected.length !== actual.length) {
    diffScalar(issues, `${path}.length`, expected.length, actual.length);
    return;
  }
  for (let i = 0; i < expected.length; i += 1) {
    diffScalar(issues, `${path}[${i}]`, expected[i], actual[i]);
  }
}

export function validateVennCandidate(
  originalSource: string,
  candidateBody: string,
  parseYaml: YamlParser,
  defaultTemplateId: string | undefined,
  allowed: VennAllowedChanges = {},
  parseTemplate?: TemplateSourceParser,
): CandidateValidationResult {
  let orig: VennSpec;
  try {
    orig = parseVennFromRaw(originalSource, parseYaml, defaultTemplateId, parseTemplate);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, issues: [{ path: "<source>", message }], summary: `<source>：${message}` };
  }

  // Pre-validate authorized highlight expression before comparing
  let expectedHighlightExpr = orig.initialHighlightExpr;
  let expectedHighlightMask = orig.initialHighlightMask;
  if (allowed.highlight !== undefined) {
    const trimmed = allowed.highlight !== null ? allowed.highlight.trim() : "";
    if (trimmed.length === 0) {
      expectedHighlightExpr = null;
      expectedHighlightMask = 0;
    } else {
      const setRefs: VennSetRef[] = orig.sets.map((s) => ({ index: s.index, id: s.id, label: s.label }));
      try {
        const compiled = compileBoolExpr(trimmed, setRefs);
        expectedHighlightExpr = trimmed;
        expectedHighlightMask = compiled.regionBitmask;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return {
          ok: false,
          issues: [{ path: "highlight", message }],
          summary: `highlight：${message}`,
        };
      }
    }
  }

  let cand: VennSpec;
  try {
    cand = parseVennFromRaw(candidateBody, parseYaml, defaultTemplateId, parseTemplate);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, issues: [{ path: "<candidate>", message }], summary: `<candidate>：${message}` };
  }

  const issues: ValidationIssue[] = [];
  diffScalar(issues, "layout", orig.layout, cand.layout);
  diffScalar(issues, "title", orig.title, cand.title);
  diffScalar(issues, "subtitle", orig.subtitle, cand.subtitle);
  diffScalar(issues, "height", orig.height, cand.height);
  diffScalar(issues, "heightExplicit", orig.heightExplicit, cand.heightExplicit);
  diffScalar(issues, "hasNumericData", orig.hasNumericData, cand.hasNumericData);
  diffScalar(issues, "hasElements", orig.hasElements, cand.hasElements);
  diffScalar(issues, "totalCount", orig.totalCount, cand.totalCount);
  diffScalar(issues, "presetMode", orig.presetMode, cand.presetMode);

  const expectedStyle = allowed.style !== undefined ? allowed.style : orig.style;
  diffScalar(issues, "style", expectedStyle, cand.style);
  diffScalar(issues, "highlight", expectedHighlightExpr, cand.initialHighlightExpr);
  diffScalar(issues, "highlight.mask", expectedHighlightMask, cand.initialHighlightMask);

  if (orig.universe === null || cand.universe === null) {
    if (orig.universe !== cand.universe) {
      diffScalar(issues, "universe", orig.universe?.label ?? null, cand.universe?.label ?? null);
    }
  } else {
    diffScalar(issues, "universe.label", orig.universe.label, cand.universe.label);
    diffScalar(issues, "universe.size", orig.universe.size, cand.universe.size);
    diffStringArray(issues, "universe.elements", orig.universe.elements, cand.universe.elements);
  }

  if (orig.sets.length !== cand.sets.length) {
    diffScalar(issues, "sets.length", orig.sets.length, cand.sets.length);
  } else {
    for (let i = 0; i < orig.sets.length; i += 1) {
      const es = orig.sets[i];
      const as = cand.sets[i];
      diffScalar(issues, `sets[${i}].id`, es.id, as.id);
      diffScalar(issues, `sets[${i}].label`, es.label, as.label);
      diffScalar(issues, `sets[${i}].color`, es.color, as.color);
      diffScalar(issues, `sets[${i}].size`, es.size, as.size);
      diffStringArray(issues, `sets[${i}].elements`, es.elements, as.elements);
    }
  }

  if (orig.regions.length !== cand.regions.length) {
    diffScalar(issues, "regions.length", orig.regions.length, cand.regions.length);
  } else {
    for (let i = 0; i < orig.regions.length; i += 1) {
      const er = orig.regions[i];
      const ar = cand.regions[i];
      diffScalar(issues, `regions[${i}].mask`, er.mask, ar.mask);
      diffScalar(issues, `regions[${i}].size`, er.size, ar.size);
      diffScalar(issues, `regions[${i}].label`, er.label, ar.label);
      diffScalar(issues, `regions[${i}].expression`, er.expression, ar.expression);
      diffStringArray(issues, `regions[${i}].elements`, er.elements, ar.elements);
    }
  }

  if (orig.presets.length !== cand.presets.length) {
    diffScalar(issues, "presets.length", orig.presets.length, cand.presets.length);
  } else {
    for (let i = 0; i < orig.presets.length; i += 1) {
      diffScalar(issues, `presets[${i}].label`, orig.presets[i].label, cand.presets[i].label);
      diffScalar(issues, `presets[${i}].expr`, orig.presets[i].expr, cand.presets[i].expr);
      diffScalar(issues, `presets[${i}].regionBitmask`, orig.presets[i].regionBitmask, cand.presets[i].regionBitmask);
    }
  }

  if (issues.length === 0) {
    return { ok: true, issues: [], summary: "" };
  }
  const first = issues[0];
  const extra = issues.length > 1 ? `（另有 ${issues.length - 1} 处差异）` : "";
  return {
    ok: false,
    issues,
    summary: `${first.path}：${first.message}${extra}`,
  };
}
