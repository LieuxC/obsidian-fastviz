import { FastVizError, type FastVizErrorDetail } from "../errors";
import { normalizeLineEndings } from "./normalizeSource";

export type SourceForm = { form: "L1"; lines: string[] } | { form: "L2"; text: string };
export type YamlParser = (text: string) => unknown;

export interface L1SourceLine {
  text: string;
  rawLine: string;
  /** 1-based line number in the original source. */
  line: number;
  /** 0-based character offset of `text` within `rawLine`. */
  columnOffset: number;
}

export type DetectedSourceForm =
  | { form: "L1"; lines: string[]; entries: L1SourceLine[] }
  | { form: "L2"; text: string; rawText: string; lineOffset: number };

const YAML_MAPPING_KEY_LINE_RE = /^\s*[A-Za-z_][A-Za-z0-9_-]*\s*:(?:\s|$)/;
const YAML_BLOCK_SCALAR_HEADER_RE = /^\s*(?:-\s+)?[A-Za-z_][A-Za-z0-9_-]*\s*:\s*[|>][+-]?\d*\s*(?:#.*)?$/;

function countLeadingIndent(line: string): number {
  let n = 0;
  while (n < line.length && (line[n] === " " || line[n] === "\t")) {
    n += line[n] === "\t" ? 2 : 1;
  }
  return n;
}

export function isYamlMappingKeyLine(line: string): boolean {
  return YAML_MAPPING_KEY_LINE_RE.test(line);
}

/**
 * Computes which lines are inside a YAML block scalar (`|` / `>`), so outer comment
 * stripping and probing never delete or misclassify content inside multi-line strings.
 */
function markBlockScalarLines(lines: readonly string[]): boolean[] {
  const inside = new Array<boolean>(lines.length).fill(false);
  let blockIndent: number | null = null;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    const trimmed = line.trim();

    if (blockIndent !== null) {
      if (trimmed.length === 0) {
        inside[i] = true;
        continue;
      }
      const indent = countLeadingIndent(line);
      if (indent > blockIndent) {
        inside[i] = true;
        continue;
      }
      blockIndent = null;
    }

    if (trimmed.length === 0 || trimmed.startsWith("#") || trimmed.startsWith("%%")) {
      continue;
    }

    if (YAML_BLOCK_SCALAR_HEADER_RE.test(line)) {
      blockIndent = countLeadingIndent(line);
    }
  }
  return inside;
}

/**
 * Replaces outer Obsidian `%%` comment lines (outside YAML block scalars) with empty
 * lines so YAML parsers ignore them without shifting any line numbers or touching
 * `#`, `%%`, colons, or blank lines inside block scalars.
 */
export function stripOuterObsidianCommentsPreservingLines(source: string): string {
  const normalized = normalizeLineEndings(source);
  const lines = normalized.split("\n");
  const insideBlock = markBlockScalarLines(lines);
  let changed = false;
  const out = lines.map((line, idx) => {
    if (!insideBlock[idx] && line.trim().startsWith("%%")) {
      changed = true;
      return "";
    }
    return line;
  });
  return changed ? out.join("\n") : normalized;
}

export function hasYamlMappingKey(source: string): boolean {
  const lines = normalizeLineEndings(source).split("\n");
  const insideBlock = markBlockScalarLines(lines);
  for (let i = 0; i < lines.length; i += 1) {
    if (insideBlock[i]) continue;
    const line = lines[i] ?? "";
    const trimmed = line.trim();
    if (trimmed.length === 0 || trimmed.startsWith("#") || trimmed.startsWith("%%")) continue;
    if (isYamlMappingKeyLine(line)) return true;
  }
  return false;
}

/**
 * Separates form probing from the text passed to YAML / L1 parsers so:
 * - L2 text preserves original line numbers and block scalar contents (only outer `%%`
 *   comment lines are blanked in-place);
 * - L1 entries retain their original 1-based line numbers and column offsets.
 */
export function detectSourceForm(source: string): DetectedSourceForm {
  const normalized = normalizeLineEndings(source);
  const rawLines = normalized.split("\n");
  const insideBlock = markBlockScalarLines(rawLines);

  const probeEntries: L1SourceLine[] = [];
  let hasYamlKey = false;

  for (let i = 0; i < rawLines.length; i += 1) {
    if (insideBlock[i]) continue;
    const rawLine = rawLines[i] ?? "";
    const trimmed = rawLine.trim();
    if (trimmed.length === 0 || trimmed.startsWith("#") || trimmed.startsWith("%%")) {
      continue;
    }
    if (isYamlMappingKeyLine(rawLine)) {
      hasYamlKey = true;
    }
    const leadingMatch = /^\s*/.exec(rawLine);
    probeEntries.push({
      text: trimmed,
      rawLine,
      line: i + 1,
      columnOffset: leadingMatch !== null ? leadingMatch[0].length : 0,
    });
  }

  if (hasYamlKey) {
    return {
      form: "L2",
      text: stripOuterObsidianCommentsPreservingLines(normalized),
      rawText: normalized,
      lineOffset: 0,
    };
  }

  return {
    form: "L1",
    lines: probeEntries.map((entry) => entry.text),
    entries: probeEntries,
  };
}

export function detectForm(source: string): SourceForm {
  const normalized = normalizeLineEndings(source);
  const rawLines = normalized.split("\n");
  const insideBlock = markBlockScalarLines(rawLines);

  const kept: string[] = [];
  let hasYamlKey = false;

  for (let i = 0; i < rawLines.length; i += 1) {
    const line = rawLines[i] ?? "";
    if (insideBlock[i]) {
      kept.push(line);
      continue;
    }
    const trimmed = line.trim();
    if (trimmed.length === 0 || trimmed.startsWith("#") || trimmed.startsWith("%%")) {
      continue;
    }
    if (isYamlMappingKeyLine(line)) {
      hasYamlKey = true;
    }
    kept.push(line);
  }

  if (hasYamlKey) {
    return { form: "L2", text: kept.join("\n") };
  }
  return { form: "L1", lines: kept.map((line) => line.trim()) };
}

interface YamlErrorLike {
  message?: unknown;
  reason?: unknown;
  mark?: {
    line?: unknown;
    column?: unknown;
  };
}

function extractRawYamlMark(error: unknown): { line0?: number; column0?: number; cleanMessage: string } {
  const rawMessage = error instanceof Error ? error.message : String(error);
  const obj = typeof error === "object" && error !== null ? (error as YamlErrorLike) : null;
  const reason = typeof obj?.reason === "string" && obj.reason.trim().length > 0 ? obj.reason.trim() : null;

  if (obj?.mark !== undefined && typeof obj.mark === "object" && obj.mark !== null) {
    const line0 = typeof obj.mark.line === "number" && Number.isInteger(obj.mark.line) && obj.mark.line >= 0
      ? obj.mark.line
      : undefined;
    const column0 = typeof obj.mark.column === "number" && Number.isInteger(obj.mark.column) && obj.mark.column >= 0
      ? obj.mark.column
      : undefined;
    if (line0 !== undefined) {
      return {
        line0,
        column0,
        cleanMessage: reason ?? rawMessage.split("\n")[0].replace(/\s*\(\d+:\d+\)\s*$/, "").trim(),
      };
    }
  }

  // Fallback: extract `(line:col)` or `line N, column M` from parser message when mark is absent
  const firstLine = rawMessage.split("\n")[0];
  const parenMatch = /\((\d+):(\d+)\)/.exec(firstLine);
  if (parenMatch !== null && parenMatch[1] !== undefined && parenMatch[2] !== undefined) {
    const l = Number(parenMatch[1]);
    const c = Number(parenMatch[2]);
    if (Number.isInteger(l) && l >= 1 && Number.isInteger(c) && c >= 1) {
      return {
        line0: l - 1,
        column0: c - 1,
        cleanMessage: reason ?? firstLine.replace(/\s*\(\d+:\d+\)\s*$/, "").trim(),
      };
    }
  }

  const wordMatch = /\bline\s+(\d+)(?:[,\s]+column\s+(\d+))?/i.exec(firstLine);
  if (wordMatch !== null && wordMatch[1] !== undefined) {
    const l = Number(wordMatch[1]);
    const c = wordMatch[2] !== undefined ? Number(wordMatch[2]) : undefined;
    if (Number.isInteger(l) && l >= 1) {
      return {
        line0: l - 1,
        column0: c !== undefined && Number.isInteger(c) && c >= 1 ? c - 1 : undefined,
        cleanMessage: reason ?? firstLine.trim(),
      };
    }
  }

  return { cleanMessage: reason ?? firstLine.trim() };
}

/**
 * Wraps a YAML parser error with 1-based original source line/column mapped across
 * stripped directives/headers. For EOF errors pointing past the last line, clamps back
 * to the last non-empty source line and omits column instead of reporting a bogus EOF column.
 */
export function wrapYamlParseError(
  error: unknown,
  parsedText: string,
  lineOffset: number,
  prefix = "YAML 配置无法解析：",
): FastVizError {
  const { line0, column0, cleanMessage } = extractRawYamlMark(error);
  const parsedLines = normalizeLineEndings(parsedText).split("\n");
  const detail: FastVizErrorDetail = {};

  if (line0 !== undefined) {
    const isPastEnd = line0 >= parsedLines.length
      || (line0 === parsedLines.length - 1 && column0 === 0 && (parsedLines[line0] ?? "").trim().length === 0);

    if (isPastEnd) {
      let targetIdx = Math.min(line0, parsedLines.length - 1);
      while (targetIdx > 0) {
        const t = (parsedLines[targetIdx] ?? "").trim();
        if (t.length > 0 && !t.startsWith("#") && !t.startsWith("%%")) break;
        targetIdx -= 1;
      }
      detail.line = lineOffset + targetIdx + 1;
      // Do not attach EOF column 1 when clamping back to the offending line
    } else {
      detail.line = lineOffset + line0 + 1;
      if (column0 !== undefined) {
        detail.column = column0 + 1;
      }
    }
  }

  const hasDetail = detail.line !== undefined || detail.column !== undefined;
  return new FastVizError(
    "CONFIG_INVALID",
    `${prefix}${cleanMessage}`,
    hasDetail ? detail : undefined,
  );
}

/**
 * Best-effort, conservative locator for an expression string inside an L2 YAML block.
 * Only returns a column offset when the exact expression appears verbatim on the matched
 * YAML value line (so token column mapping is guaranteed accurate).
 */
export function locateYamlExpression(
  rawSource: string,
  fieldPath: string,
  expression: string,
): { line?: number; columnOffset?: number } {
  if (expression.length === 0 || expression.includes("\n")) return {};
  const lines = normalizeLineEndings(rawSource).split("\n");
  const insideBlock = markBlockScalarLines(lines);

  const keyName = fieldPath
    .split(".")
    .pop()
    ?.replace(/\[\d+\]$/, "") ?? "";

  const matches: Array<{ line: number; columnOffset?: number }> = [];
  const keyMatches: number[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    if (insideBlock[i]) continue;
    const line = lines[i] ?? "";
    const trimmed = line.trim();
    if (trimmed.length === 0 || trimmed.startsWith("#") || trimmed.startsWith("%%")) continue;

    if (keyName.length > 0) {
      const keyRe = new RegExp(`^\\s*(?:-\\s+)?${keyName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*:(.*)$`);
      const m = keyRe.exec(line);
      if (m !== null && m[1] !== undefined) {
        keyMatches.push(i + 1);
        const valuePart = m[1];
        const valueStart = line.length - valuePart.length;
        const rawTrimmed = valuePart.trim();
        const leadingWs = valuePart.length - valuePart.trimStart().length;

        if (rawTrimmed === expression) {
          matches.push({ line: i + 1, columnOffset: valueStart + leadingWs });
          continue;
        }
        if ((rawTrimmed === `"${expression}"` || rawTrimmed === `'${expression}'`)) {
          matches.push({ line: i + 1, columnOffset: valueStart + leadingWs + 1 });
          continue;
        }
        const quotedIdx = valuePart.indexOf(`"${expression}"`);
        if (quotedIdx !== -1 && valuePart.indexOf(`"${expression}"`, quotedIdx + 1) === -1) {
          matches.push({ line: i + 1, columnOffset: valueStart + quotedIdx + 1 });
          continue;
        }
        const singleIdx = valuePart.indexOf(`'${expression}'`);
        if (singleIdx !== -1 && valuePart.indexOf(`'${expression}'`, singleIdx + 1) === -1) {
          matches.push({ line: i + 1, columnOffset: valueStart + singleIdx + 1 });
          continue;
        }
        const bareIdx = valuePart.indexOf(expression);
        if (bareIdx !== -1 && valuePart.indexOf(expression, bareIdx + 1) === -1) {
          matches.push({ line: i + 1, columnOffset: valueStart + bareIdx });
          continue;
        }
      }
    }
  }

  if (matches.length === 1) {
    return matches[0];
  }
  if (matches.length > 1) {
    const idxMatch = /\[(\d+)\]/.exec(fieldPath);
    if (idxMatch !== null && idxMatch[1] !== undefined) {
      const idx = Number(idxMatch[1]);
      if (Number.isInteger(idx) && idx >= 0 && idx < matches.length) {
        return matches[idx];
      }
    }
  }
  if (keyMatches.length === 1) {
    return { line: keyMatches[0] };
  }
  return {};
}
