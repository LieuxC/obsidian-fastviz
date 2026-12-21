import { detectForm, type YamlParser } from "./detect";
import {
  validatePlot2DCandidate,
  validatePlot3DCandidate,
  type CandidateValidationResult,
  type Plot2DAllowedChanges,
  type Plot3DAllowedChanges,
} from "./validateCandidate";
import type { Range, View3D } from "../types";

export interface OffsetEdit {
  start: number;
  end: number;
  text: string;
}

export type YamlPatchReason =
  | "l1-to-l2"
  | "complex-yaml"
  | "duplicate-key"
  | "block-scalar"
  | "inline-structure"
  | "ambiguous-indent"
  | "overlapping-edits"
  | "patch-validation-failed";

export interface YamlPatchResult {
  status: "applied" | "needs-preview";
  text?: string;
  edits?: OffsetEdit[];
  reason?: YamlPatchReason;
  reasonText?: string;
}

export interface PlotSavePlan {
  mode: "in-place" | "needs-preview" | "invalid";
  candidateBody: string;
  edits?: OffsetEdit[];
  reason?: YamlPatchReason;
  reasonText?: string;
  validation?: CandidateValidationResult;
}

interface RawLine {
  index: number;
  text: string;
  indent: string;
  indentLen: number;
  start: number;
  end: number; // excludes EOL
  eol: string;
  nextStart: number; // includes EOL
}

interface ParsedEntry {
  key: string;
  line: RawLine;
  endLineIndex: number; // inclusive
  colonOffset: number; // absolute offset in source of ':'
  valueStart: number; // absolute offset in source of value token start
  valueEnd: number; // absolute offset in source of value token end
  valueText: string;
  trailingComment: string;
  isBlockScalar: boolean;
  hasUnclosedQuote: boolean;
  hasNestedLines: boolean;
  hasCommentsInside: boolean;
}

const DEFAULT_VIEW: View3D = { yaw: -45, pitch: 30, distance: 2.6 };
const VIEW_PITCH_MIN = -89;
const VIEW_PITCH_MAX = 89;
const VIEW_DISTANCE_MIN = 1.2;
const VIEW_DISTANCE_MAX = 10;

const BLOCK_SCALAR_RE = /^[|>][+-]?\d*[ \t]*$/;
const DOC_MARKER_RE = /^(?:---|\.\.\.)(?:[ \t]|$)/;

function splitRawLines(source: string): RawLine[] {
  const lines: RawLine[] = [];
  let pos = 0;
  let index = 0;
  while (pos <= source.length) {
    const lf = source.indexOf("\n", pos);
    if (lf === -1) {
      const text = source.slice(pos);
      const indent = /^([ \t]*)/.exec(text)?.[1] ?? "";
      lines.push({
        index,
        text,
        indent,
        indentLen: indent.length,
        start: pos,
        end: source.length,
        eol: "",
        nextStart: source.length,
      });
      break;
    }
    const isCrlf = lf > pos && source[lf - 1] === "\r";
    const end = isCrlf ? lf - 1 : lf;
    const text = source.slice(pos, end);
    const indent = /^([ \t]*)/.exec(text)?.[1] ?? "";
    lines.push({
      index,
      text,
      indent,
      indentLen: indent.length,
      start: pos,
      end,
      eol: isCrlf ? "\r\n" : "\n",
      nextStart: lf + 1,
    });
    pos = lf + 1;
    index += 1;
    if (pos === source.length) break;
  }
  return lines;
}

function splitValueSpan(lineText: string, afterColonOffsetInLine: number): {
  valueStartInLine: number;
  valueEndInLine: number;
  valueText: string;
  trailingComment: string;
  hasUnclosedQuote: boolean;
} {
  const rest = lineText.slice(afterColonOffsetInLine);
  const leadWs = /^([ \t]*)/.exec(rest)?.[1] ?? "";
  const bodyStart = afterColonOffsetInLine + leadWs.length;
  const body = lineText.slice(bodyStart);

  let quote: "'" | "\"" | null = null;
  let commentRel = -1;
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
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
        if (body[i + 1] === "'") {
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
    if (ch === "#" && (i === 0 || body[i - 1] === " " || body[i - 1] === "\t")) {
      commentRel = i;
      break;
    }
  }

  const rawValueSegment = commentRel === -1 ? body : body.slice(0, commentRel);
  const valueText = rawValueSegment.trimEnd();
  const valueEndInLine = bodyStart + valueText.length;
  const trailingComment = commentRel === -1 ? "" : body.slice(commentRel);
  return {
    valueStartInLine: bodyStart,
    valueEndInLine,
    valueText,
    trailingComment,
    hasUnclosedQuote: quote !== null,
  };
}

function lineHasUnsafeYamlSyntax(lineText: string): boolean {
  const trimmed = lineText.trim();
  if (trimmed.length === 0 || trimmed.startsWith("#")) return false;
  if (DOC_MARKER_RE.test(trimmed)) return true;

  // Scan outside quotes and comments for anchors (&), aliases (*), merge keys (<<:), or tags (!!)
  let quote: "'" | "\"" | null = null;
  let code = "";
  for (let i = 0; i < lineText.length; i += 1) {
    const ch = lineText[i];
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
        if (lineText[i + 1] === "'") {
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
    if (ch === "#" && (i === 0 || lineText[i - 1] === " " || lineText[i - 1] === "\t")) {
      break;
    }
    code += ch;
  }

  if (/(?:^|[ \t])<<[ \t]*:/.test(code)) return true;
  if (/(?:^|[:,\-[{])[ \t]*(?:&|\*)[A-Za-z0-9_-]+(?=$|[ \t,\]}#])/.test(code)) return true;
  if (/(?:^|[:,\-[{])[ \t]*!![A-Za-z0-9_-]+(?=$|[ \t,\]}#])/.test(code)) return true;
  return false;
}

function parseMappingEntries(
  lines: readonly RawLine[],
  startIdx: number,
  endIdxExclusive: number,
  expectedIndent: string,
): { entries: ParsedEntry[]; ambiguous: boolean; mixedIndent: boolean } {
  const entries: ParsedEntry[] = [];
  let ambiguous = false;
  let mixedIndent = false;
  let i = startIdx;

  while (i < endIdxExclusive) {
    const line = lines[i];
    const trimmed = line.text.trim();
    if (trimmed.length === 0 || trimmed.startsWith("#")) {
      i += 1;
      continue;
    }
    if (line.indent !== expectedIndent) {
      if (line.indent.length === expectedIndent.length) {
        mixedIndent = true;
      } else {
        ambiguous = true;
      }
      i += 1;
      continue;
    }
    const content = line.text.slice(expectedIndent.length);
    const keyMatch = /^([A-Za-z_][A-Za-z0-9_-]*)([ \t]*):(.*)$/.exec(content);
    if (keyMatch === null) {
      ambiguous = true;
      i += 1;
      continue;
    }
    const key = keyMatch[1];
    const colonOffsetInLine = expectedIndent.length + key.length + keyMatch[2].length;
    const valSpan = splitValueSpan(line.text, colonOffsetInLine + 1);
    const isBlockScalar = BLOCK_SCALAR_RE.test(valSpan.valueText);

    let endLineIndex = i;
    let hasCommentsInside = false;
    let j = i + 1;
    while (j < endIdxExclusive) {
      const next = lines[j];
      const nextTrim = next.text.trim();
      if (nextTrim.length === 0) {
        j += 1;
        continue;
      }
      if (next.indentLen > expectedIndent.length) {
        if (nextTrim.startsWith("#")) hasCommentsInside = true;
        endLineIndex = j;
        j += 1;
        continue;
      }
      break;
    }

    entries.push({
      key,
      line,
      endLineIndex,
      colonOffset: line.start + colonOffsetInLine,
      valueStart: line.start + valSpan.valueStartInLine,
      valueEnd: line.start + valSpan.valueEndInLine,
      valueText: valSpan.valueText,
      trailingComment: valSpan.trailingComment,
      isBlockScalar,
      hasUnclosedQuote: valSpan.hasUnclosedQuote,
      hasNestedLines: endLineIndex > i,
      hasCommentsInside,
    });
    i = endLineIndex + 1;
  }

  return { entries, ambiguous, mixedIndent };
}

function detectChildIndent(
  lines: readonly RawLine[],
  startIdx: number,
  endIdxExclusive: number,
  parentIndent: string,
): { indent: string | null; ambiguous: boolean } {
  let detected: string | null = null;
  for (let i = startIdx; i < endIdxExclusive; i += 1) {
    const line = lines[i];
    const trimmed = line.text.trim();
    if (trimmed.length === 0 || trimmed.startsWith("#")) continue;
    if (!line.indent.startsWith(parentIndent) || line.indent.length <= parentIndent.length) {
      return { indent: null, ambiguous: true };
    }
    if (detected === null) {
      detected = line.indent;
    } else if (line.indent.length < detected.length) {
      detected = line.indent;
    }
  }
  return { indent: detected, ambiguous: false };
}

function detectDocumentUnitIndent(lines: readonly RawLine[]): string {
  for (const line of lines) {
    const trimmed = line.text.trim();
    if (trimmed.length === 0 || trimmed.startsWith("#")) continue;
    if (line.indent.length > 0) {
      if (line.indent.includes("\t") && line.indent.includes(" ")) return "  ";
      return line.indent;
    }
  }
  return "  ";
}

function isSimpleSingleLineScalar(entry: ParsedEntry): boolean {
  if (entry.hasNestedLines || entry.isBlockScalar || entry.hasUnclosedQuote) return false;
  if (entry.valueText.length === 0) return false;
  // Reject multi-element / nested flow structures unless explicitly handled
  if (entry.valueText.startsWith("{") || entry.valueText.startsWith("[")) return false;
  return true;
}

function isSimpleFlowRange(entry: ParsedEntry): boolean {
  if (entry.hasNestedLines || entry.isBlockScalar || entry.hasUnclosedQuote) return false;
  return /^\[[^[\]{}\r\n]+\]$/.test(entry.valueText);
}

function formatNum(value: number): string {
  const clean = Object.is(value, -0) ? 0 : value;
  return String(clean);
}

function formatRangeFlow(range: Range): string {
  return `[${formatNum(range.min)}, ${formatNum(range.max)}]`;
}

function buildLineDeletionEdit(lines: readonly RawLine[], startLineIdx: number, endLineIdx: number): OffsetEdit {
  const first = lines[startLineIdx];
  const last = lines[endLineIdx];
  if (last.eol.length > 0) {
    return { start: first.start, end: last.nextStart, text: "" };
  }
  if (startLineIdx > 0) {
    const prev = lines[startLineIdx - 1];
    return { start: prev.end, end: last.end, text: "" };
  }
  return { start: first.start, end: last.end, text: "" };
}

function tryPatchJsonParamsLine(
  entry: ParsedEntry,
  paramValues: Record<string, number>,
): OffsetEdit | null {
  if (entry.hasNestedLines || entry.isBlockScalar || entry.hasUnclosedQuote) return null;
  const raw = entry.valueText;
  if (!raw.startsWith("{") || !raw.endsWith("}")) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  for (const [name, value] of Object.entries(paramValues)) {
    if (!Object.hasOwn(record, name)) return null;
    const item = record[name];
    const cleanVal = Object.is(value, -0) ? 0 : value;
    if (Array.isArray(item) && item.length === 3) {
      item[2] = cleanVal;
    } else if (typeof item === "object" && item !== null && !Array.isArray(item)) {
      (item as Record<string, unknown>).value = cleanVal;
    } else {
      return null;
    }
  }
  return {
    start: entry.valueStart,
    end: entry.valueEnd,
    text: JSON.stringify(record),
  };
}

function tryPatchInlineParamValue(entry: ParsedEntry, newValueText: string): OffsetEdit | null {
  if (entry.hasNestedLines || entry.isBlockScalar || entry.hasUnclosedQuote) return null;
  const val = entry.valueText;

  // Case 1: Inline flow mapping: {min: 0, max: 1, step: 0.00001} or {min: 0, max: 1, value: 0.5}
  if (val.startsWith("{") && val.endsWith("}")) {
    const inner = val.slice(1, -1);
    // Reject nested braces/brackets/quotes/anchors
    if (/[{}[\]"'&*]/.test(inner)) return null;
    const valueMatches = [...inner.matchAll(/(?:^|,)([ \t]*value[ \t]*:[ \t]*)([^,\s}][^,}]*)/g)];
    if (valueMatches.length > 1) return null;
    if (valueMatches.length === 1) {
      const m = valueMatches[0];
      const matchIndex = m.index ?? -1;
      if (matchIndex < 0) return null;
      const prefixLen = m[0].length - m[2].length;
      const valRelStart = 1 + matchIndex + prefixLen;
      const trimmedVal = m[2].trimEnd();
      return {
        start: entry.valueStart + valRelStart,
        end: entry.valueStart + valRelStart + trimmedVal.length,
        text: newValueText,
      };
    }
    // Insert `, value: <val>` right before closing `}`
    const innerTrimEnd = inner.trimEnd();
    const insertOffset = entry.valueStart + 1 + innerTrimEnd.length;
    const prefix = innerTrimEnd.length > 0 ? ", " : "";
    return {
      start: insertOffset,
      end: insertOffset,
      text: `${prefix}value: ${newValueText}`,
    };
  }

  // Case 2: Inline 3-element array shorthand: [min, max, value]
  if (val.startsWith("[") && val.endsWith("]")) {
    const inner = val.slice(1, -1);
    if (/[{}[\]"'&*]/.test(inner)) return null;
    const parts = inner.split(",");
    if (parts.length !== 3) return null;
    const thirdRaw = parts[2];
    const thirdLeadWs = /^([ \t]*)/.exec(thirdRaw)?.[1].length ?? 0;
    const thirdTrimmed = thirdRaw.trim();
    if (thirdTrimmed.length === 0) return null;
    const thirdStartRel = 1 + parts[0].length + 1 + parts[1].length + 1 + thirdLeadWs;
    return {
      start: entry.valueStart + thirdStartRel,
      end: entry.valueStart + thirdStartRel + thirdTrimmed.length,
      text: newValueText,
    };
  }

  return null;
}

function applyNonOverlappingEdits(source: string, edits: OffsetEdit[]): YamlPatchResult {
  const sorted = [...edits].sort((a, b) => a.start - b.start || a.end - b.end);
  for (let i = 0; i < sorted.length; i += 1) {
    const curr = sorted[i];
    if (curr.start < 0 || curr.end < curr.start || curr.end > source.length) {
      return {
        status: "needs-preview",
        reason: "overlapping-edits",
        reasonText: "局部编辑区间越界，已转入预览确认。",
      };
    }
    if (i > 0 && sorted[i - 1].end > curr.start) {
      return {
        status: "needs-preview",
        reason: "overlapping-edits",
        reasonText: "检测到重叠的编辑区间，已转入预览确认。",
      };
    }
  }

  let output = source;
  for (let i = sorted.length - 1; i >= 0; i -= 1) {
    const edit = sorted[i];
    output = `${output.slice(0, edit.start)}${edit.text}${output.slice(edit.end)}`;
  }
  return { status: "applied", text: output, edits: sorted };
}

interface ScalarOp {
  key: string;
  value: string | null;
  allowFlowRange?: boolean;
}

function patchYamlCommon(
  rawSource: string,
  ops: {
    topScalars: ScalarOp[];
    paramValues?: Record<string, number>;
    view?: View3D;
  },
): YamlPatchResult {
  const form = detectForm(rawSource);
  if (form.form !== "L2") {
    return {
      status: "needs-preview",
      reason: "l1-to-l2",
      reasonText: "原代码块使用简写语法，保存视图需要转换为 YAML 配置，请确认转换结果。",
    };
  }

  const lines = splitRawLines(rawSource);
  if (lines.some((line) => lineHasUnsafeYamlSyntax(line.text))) {
    return {
      status: "needs-preview",
      reason: "complex-yaml",
      reasonText: "原代码块包含 YAML 锚点、别名、合并键或文档标记，已转入差异预览。",
    };
  }

  const topParsed = parseMappingEntries(lines, 0, lines.length, "");
  if (topParsed.ambiguous || topParsed.mixedIndent) {
    return {
      status: "needs-preview",
      reason: "ambiguous-indent",
      reasonText: "原代码块缩进或顶层结构存在歧义，已转入差异预览。",
    };
  }

  // Check duplicate top-level keys anywhere in the block (safety first)
  const seenTopKeys = new Set<string>();
  for (const entry of topParsed.entries) {
    if (seenTopKeys.has(entry.key)) {
      return {
        status: "needs-preview",
        reason: "duplicate-key",
        reasonText: `原代码块包含重复顶层键 “${entry.key}”，已转入差异预览。`,
      };
    }
    seenTopKeys.add(entry.key);
  }

  const eol = rawSource.includes("\r\n") ? "\r\n" : "\n";
  const unitIndent = detectDocumentUnitIndent(lines);
  const edits: OffsetEdit[] = [];
  const appendLines: string[] = [];

  // 1. Top-level scalar / flow-range fields
  for (const op of ops.topScalars) {
    const entry = topParsed.entries.find((e) => e.key === op.key);
    if (entry === undefined) {
      if (op.value !== null) {
        appendLines.push(`${op.key}: ${op.value}`);
      }
      continue;
    }
    if (entry.isBlockScalar || entry.hasUnclosedQuote || entry.hasNestedLines) {
      return {
        status: "needs-preview",
        reason: "block-scalar",
        reasonText: `字段 “${op.key}” 使用了块标量或多行结构，已转入差异预览。`,
      };
    }
    const validTarget = op.allowFlowRange === true
      ? (isSimpleSingleLineScalar(entry) || isSimpleFlowRange(entry))
      : isSimpleSingleLineScalar(entry);
    if (!validTarget) {
      return {
        status: "needs-preview",
        reason: "inline-structure",
        reasonText: `字段 “${op.key}” 使用了复杂内联结构，已转入差异预览。`,
      };
    }
    if (op.value === null) {
      edits.push(buildLineDeletionEdit(lines, entry.line.index, entry.endLineIndex));
    } else {
      edits.push({ start: entry.valueStart, end: entry.valueEnd, text: op.value });
    }
  }

  // 2. Nested params.<name>.value edits
  if (ops.paramValues !== undefined && Object.keys(ops.paramValues).length > 0) {
    const paramsEntry = topParsed.entries.find((e) => e.key === "params");
    if (paramsEntry === undefined) {
      return {
        status: "needs-preview",
        reason: "inline-structure",
        reasonText: "无法在原文中定位 params 字段，已转入差异预览。",
      };
    }
    if (!paramsEntry.hasNestedLines && paramsEntry.valueText.length > 0) {
      const jsonParamsEdit = tryPatchJsonParamsLine(paramsEntry, ops.paramValues);
      if (jsonParamsEdit === null) {
        return {
          status: "needs-preview",
          reason: "inline-structure",
          reasonText: "params 使用了内联结构或无法定位父级缩进，已转入差异预览。",
        };
      }
      edits.push(jsonParamsEdit);
    } else if (!paramsEntry.hasNestedLines || paramsEntry.valueText.length > 0) {
      return {
        status: "needs-preview",
        reason: "inline-structure",
        reasonText: "params 使用了内联结构或无法定位父级缩进，已转入差异预览。",
      };
    } else {
      const paramsChildIndent = detectChildIndent(lines, paramsEntry.line.index + 1, paramsEntry.endLineIndex + 1, "");
      if (paramsChildIndent.ambiguous || paramsChildIndent.indent === null) {
        return {
          status: "needs-preview",
          reason: "ambiguous-indent",
          reasonText: "params 子级缩进不明确，已转入差异预览。",
        };
      }
      const paramEntriesParsed = parseMappingEntries(
        lines,
        paramsEntry.line.index + 1,
        paramsEntry.endLineIndex + 1,
        paramsChildIndent.indent,
      );
      if (paramEntriesParsed.ambiguous || paramEntriesParsed.mixedIndent) {
        return {
          status: "needs-preview",
          reason: "ambiguous-indent",
          reasonText: "params 映射缩进存在歧义，已转入差异预览。",
        };
      }
      const seenParamNames = new Set<string>();
      for (const pe of paramEntriesParsed.entries) {
        if (seenParamNames.has(pe.key)) {
          return {
            status: "needs-preview",
            reason: "duplicate-key",
            reasonText: `params 包含重复参数 “${pe.key}”，已转入差异预览。`,
          };
        }
        seenParamNames.add(pe.key);
      }

      for (const [paramName, paramVal] of Object.entries(ops.paramValues)) {
        const paramEntry = paramEntriesParsed.entries.find((e) => e.key === paramName);
        if (paramEntry === undefined) {
          return {
            status: "needs-preview",
            reason: "inline-structure",
            reasonText: `无法在原文中定位参数 “${paramName}”，已转入差异预览。`,
          };
        }
        const formattedVal = formatNum(paramVal);
        if (!paramEntry.hasNestedLines && paramEntry.valueText.length > 0) {
          const inlineEdit = tryPatchInlineParamValue(paramEntry, formattedVal);
          if (inlineEdit === null) {
            return {
              status: "needs-preview",
              reason: "inline-structure",
              reasonText: `参数 “${paramName}” 使用了复杂内联格式，已转入差异预览。`,
            };
          }
          edits.push(inlineEdit);
        } else if (paramEntry.hasNestedLines && paramEntry.valueText.length === 0) {
          const propIndent = detectChildIndent(
            lines,
            paramEntry.line.index + 1,
            paramEntry.endLineIndex + 1,
            paramsChildIndent.indent,
          );
          if (propIndent.ambiguous || propIndent.indent === null) {
            return {
              status: "needs-preview",
              reason: "ambiguous-indent",
              reasonText: `参数 “${paramName}” 属性缩进不明确，已转入差异预览。`,
            };
          }
          const propParsed = parseMappingEntries(
            lines,
            paramEntry.line.index + 1,
            paramEntry.endLineIndex + 1,
            propIndent.indent,
          );
          if (propParsed.ambiguous || propParsed.mixedIndent) {
            return {
              status: "needs-preview",
              reason: "ambiguous-indent",
              reasonText: `参数 “${paramName}” 属性结构存在歧义，已转入差异预览。`,
            };
          }
          const valMatches = propParsed.entries.filter((e) => e.key === "value");
          if (valMatches.length > 1) {
            return {
              status: "needs-preview",
              reason: "duplicate-key",
              reasonText: `参数 “${paramName}” 包含重复键 value，已转入差异预览。`,
            };
          }
          if (valMatches.length === 1) {
            const valEntry = valMatches[0];
            if (!isSimpleSingleLineScalar(valEntry)) {
              return {
                status: "needs-preview",
                reason: "block-scalar",
                reasonText: `参数 “${paramName}.value” 不是简单单行标量，已转入差异预览。`,
              };
            }
            edits.push({ start: valEntry.valueStart, end: valEntry.valueEnd, text: formattedVal });
          } else {
            // Insert value right after the last non-empty child line of this param
            const anchorLine = lines[paramEntry.endLineIndex];
            const insertPos = anchorLine.end;
            edits.push({
              start: insertPos,
              end: insertPos,
              text: `${eol}${propIndent.indent}value: ${formattedVal}`,
            });
          }
        } else {
          return {
            status: "needs-preview",
            reason: "inline-structure",
            reasonText: `参数 “${paramName}” 格式不受安全局部编辑支持，已转入差异预览。`,
          };
        }
      }
    }
  }

  // 3. Nested view (yaw, pitch, distance, target) edits
  if (ops.view !== undefined) {
    const yaw = ops.view.yaw;
    const pitch = Math.min(VIEW_PITCH_MAX, Math.max(VIEW_PITCH_MIN, ops.view.pitch));
    const distance = Math.min(VIEW_DISTANCE_MAX, Math.max(VIEW_DISTANCE_MIN, ops.view.distance));
    const rawTarget = ops.view.target;
    const validNonZeroTarget = Array.isArray(rawTarget)
      && rawTarget.length === 3
      && rawTarget.every((v) => typeof v === "number" && Number.isFinite(v))
      && Math.hypot(rawTarget[0], rawTarget[1], rawTarget[2]) > 1e-9;
    const targetText = validNonZeroTarget
      ? `[${formatNum(rawTarget[0])}, ${formatNum(rawTarget[1])}, ${formatNum(rawTarget[2])}]`
      : null;
    const desiredView: Array<{ key: "yaw" | "pitch" | "distance" | "target"; value: string | null; rawValue: string | null; allowFlow?: boolean }> = [
      { key: "yaw", value: yaw !== DEFAULT_VIEW.yaw ? formatNum(yaw) : null, rawValue: formatNum(yaw) },
      { key: "pitch", value: pitch !== DEFAULT_VIEW.pitch ? formatNum(pitch) : null, rawValue: formatNum(pitch) },
      { key: "distance", value: distance !== DEFAULT_VIEW.distance ? formatNum(distance) : null, rawValue: formatNum(distance) },
      { key: "target", value: targetText, rawValue: targetText, allowFlow: true },
    ];
    const nonNullView = desiredView.filter((item) => item.value !== null);

    const viewEntry = topParsed.entries.find((e) => e.key === "view");
    if (viewEntry === undefined) {
      if (nonNullView.length > 0) {
        appendLines.push("view:");
        for (const item of nonNullView) {
          appendLines.push(`${unitIndent}${item.key}: ${item.value!}`);
        }
      }
    } else if (!viewEntry.hasNestedLines || viewEntry.valueText.length > 0) {
      return {
        status: "needs-preview",
        reason: "inline-structure",
        reasonText: "view 使用了内联结构，已转入差异预览。",
      };
    } else if (nonNullView.length === 0) {
      if (viewEntry.hasCommentsInside) {
        return {
          status: "needs-preview",
          reason: "complex-yaml",
          reasonText: "清空 view 将影响块内注释，已转入差异预览。",
        };
      }
      edits.push(buildLineDeletionEdit(lines, viewEntry.line.index, viewEntry.endLineIndex));
    } else {
      const viewChildIndent = detectChildIndent(lines, viewEntry.line.index + 1, viewEntry.endLineIndex + 1, "");
      if (viewChildIndent.ambiguous || viewChildIndent.indent === null) {
        return {
          status: "needs-preview",
          reason: "ambiguous-indent",
          reasonText: "view 子级缩进不明确，已转入差异预览。",
        };
      }
      const viewParsed = parseMappingEntries(
        lines,
        viewEntry.line.index + 1,
        viewEntry.endLineIndex + 1,
        viewChildIndent.indent,
      );
      if (viewParsed.ambiguous || viewParsed.mixedIndent) {
        return {
          status: "needs-preview",
          reason: "ambiguous-indent",
          reasonText: "view 内部结构存在歧义，已转入差异预览。",
        };
      }
      const seenViewKeys = new Set<string>();
      for (const ve of viewParsed.entries) {
        if (seenViewKeys.has(ve.key)) {
          return {
            status: "needs-preview",
            reason: "duplicate-key",
            reasonText: `view 包含重复键 “${ve.key}”，已转入差异预览。`,
          };
        }
        seenViewKeys.add(ve.key);
      }

      const viewInsertions: string[] = [];
      let lastLineDeleted = false;
      for (const item of desiredView) {
        const existing = viewParsed.entries.find((e) => e.key === item.key);
        if (existing === undefined) {
          if (item.value !== null) {
            viewInsertions.push(`${viewChildIndent.indent}${item.key}: ${item.value}`);
          }
          continue;
        }
        const validScalar = item.allowFlow === true
          ? (isSimpleSingleLineScalar(existing) || isSimpleFlowRange(existing))
          : isSimpleSingleLineScalar(existing);
        if (!validScalar) {
          return {
            status: "needs-preview",
            reason: "block-scalar",
            reasonText: `view.${item.key} 不是简单单行标量，已转入差异预览。`,
          };
        }
        if (item.rawValue === null) {
          edits.push(buildLineDeletionEdit(lines, existing.line.index, existing.endLineIndex));
          if (existing.endLineIndex >= viewEntry.endLineIndex) lastLineDeleted = true;
        } else if (existing.valueText !== item.rawValue) {
          edits.push({ start: existing.valueStart, end: existing.valueEnd, text: item.rawValue });
        }
      }
      if (viewInsertions.length > 0) {
        const anchorLine = lastLineDeleted ? viewEntry.line : lines[viewEntry.endLineIndex];
        const insertPos = anchorLine.end;
        edits.push({
          start: insertPos,
          end: insertPos,
          text: `${eol}${viewInsertions.join(eol)}`,
        });
      }
    }
  }

  // 4. Append new top-level fields cleanly preserving original EOL
  if (appendLines.length > 0) {
    const endsWithNewline = rawSource.endsWith("\n");
    const insertPos = rawSource.length;
    const prefix = rawSource.length === 0 || endsWithNewline ? "" : eol;
    const suffix = endsWithNewline ? eol : "";
    edits.push({
      start: insertPos,
      end: insertPos,
      text: `${prefix}${appendLines.join(eol)}${suffix}`,
    });
  }

  return applyNonOverlappingEdits(rawSource, edits);
}

export function patchPlot3DYaml(rawSource: string, allowed: Plot3DAllowedChanges): YamlPatchResult {
  const topScalars: ScalarOp[] = [];
  if (allowed.style !== undefined) {
    topScalars.push({ key: "style", value: allowed.style });
  }
  if (allowed.finish !== undefined) {
    topScalars.push({ key: "finish", value: allowed.finish });
  }
  if (allowed.colormap !== undefined) {
    topScalars.push({ key: "colormap", value: allowed.colormap });
  }
  if (allowed.wireframe !== undefined) {
    topScalars.push({ key: "wireframe", value: allowed.wireframe ? "true" : null });
  }
  if (allowed.contours !== undefined) {
    topScalars.push({ key: "contours", value: allowed.contours ? "true" : null });
  }
  if (allowed.floorProjection !== undefined) {
    topScalars.push({ key: "floorProjection", value: allowed.floorProjection ? "true" : null });
  }
  return patchYamlCommon(rawSource, {
    topScalars,
    paramValues: allowed.paramValues,
    view: allowed.view,
  });
}

export function patchPlot2DYaml(rawSource: string, allowed: Plot2DAllowedChanges): YamlPatchResult {
  const topScalars: ScalarOp[] = [];
  if (allowed.x !== undefined) {
    topScalars.push({ key: "x", value: formatRangeFlow(allowed.x), allowFlowRange: true });
  }
  if (allowed.y !== undefined) {
    topScalars.push({
      key: "yRange",
      value: allowed.y !== null ? formatRangeFlow(allowed.y) : null,
      allowFlowRange: true,
    });
  }
  if (allowed.style !== undefined) {
    topScalars.push({ key: "style", value: allowed.style });
  }
  return patchYamlCommon(rawSource, {
    topScalars,
    paramValues: allowed.paramValues,
  });
}

export function planPlot3DSave(
  rawSource: string,
  allowed: Plot3DAllowedChanges,
  fullFallbackCandidate: string,
  parseYaml: YamlParser,
): PlotSavePlan {
  const patchResult = patchPlot3DYaml(rawSource, allowed);
  if (patchResult.status === "applied" && patchResult.text !== undefined) {
    const check = validatePlot3DCandidate(rawSource, patchResult.text, parseYaml, allowed);
    if (check.ok) {
      return {
        mode: "in-place",
        candidateBody: patchResult.text,
        edits: patchResult.edits,
        validation: check,
      };
    }
    const fallbackCheck = validatePlot3DCandidate(rawSource, fullFallbackCandidate, parseYaml, allowed);
    if (!fallbackCheck.ok) {
      return {
        mode: "invalid",
        candidateBody: fullFallbackCandidate,
        validation: fallbackCheck,
      };
    }
    return {
      mode: "needs-preview",
      candidateBody: fullFallbackCandidate,
      reason: "patch-validation-failed",
      reasonText: "局部编辑未通过语义复验，请确认完整 YAML 候选配置。",
      validation: fallbackCheck,
    };
  }

  const fallbackCheck = validatePlot3DCandidate(rawSource, fullFallbackCandidate, parseYaml, allowed);
  if (!fallbackCheck.ok) {
    return {
      mode: "invalid",
      candidateBody: fullFallbackCandidate,
      validation: fallbackCheck,
    };
  }
  return {
    mode: "needs-preview",
    candidateBody: fullFallbackCandidate,
    reason: patchResult.reason,
    reasonText: patchResult.reasonText,
    validation: fallbackCheck,
  };
}

export function planPlot2DSave(
  rawSource: string,
  allowed: Plot2DAllowedChanges,
  fullFallbackCandidate: string,
  parseYaml: YamlParser,
): PlotSavePlan {
  const patchResult = patchPlot2DYaml(rawSource, allowed);
  if (patchResult.status === "applied" && patchResult.text !== undefined) {
    const check = validatePlot2DCandidate(rawSource, patchResult.text, parseYaml, allowed);
    if (check.ok) {
      return {
        mode: "in-place",
        candidateBody: patchResult.text,
        edits: patchResult.edits,
        validation: check,
      };
    }
    const fallbackCheck = validatePlot2DCandidate(rawSource, fullFallbackCandidate, parseYaml, allowed);
    if (!fallbackCheck.ok) {
      return {
        mode: "invalid",
        candidateBody: fullFallbackCandidate,
        validation: fallbackCheck,
      };
    }
    return {
      mode: "needs-preview",
      candidateBody: fullFallbackCandidate,
      reason: "patch-validation-failed",
      reasonText: "局部编辑未通过语义复验，请确认完整 YAML 候选配置。",
      validation: fallbackCheck,
    };
  }

  const fallbackCheck = validatePlot2DCandidate(rawSource, fullFallbackCandidate, parseYaml, allowed);
  if (!fallbackCheck.ok) {
    return {
      mode: "invalid",
      candidateBody: fullFallbackCandidate,
      validation: fallbackCheck,
    };
  }
  return {
    mode: "needs-preview",
    candidateBody: fullFallbackCandidate,
    reason: patchResult.reason,
    reasonText: patchResult.reasonText,
    validation: fallbackCheck,
  };
}
