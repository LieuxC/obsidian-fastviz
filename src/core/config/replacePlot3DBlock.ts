import { normalizeSource } from "./normalizeSource";
import {
  isWritableBlockLanguage,
  WRITABLE_BLOCK_LANGUAGES,
  type FastVizBlockLanguage,
} from "./templateCatalog";

export { isWritableBlockLanguage, WRITABLE_BLOCK_LANGUAGES, type FastVizBlockLanguage };

export interface BlockReplacementResult {
  content: string;
  matched: boolean;
}

interface LineSpan {
  text: string;
  start: number;
  end: number;
  eol: string;
  nextStart: number;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function splitLinesWithSpans(data: string): LineSpan[] {
  const spans: LineSpan[] = [];
  let pos = 0;
  while (pos <= data.length) {
    const lf = data.indexOf("\n", pos);
    if (lf === -1) {
      spans.push({
        text: data.slice(pos),
        start: pos,
        end: data.length,
        eol: "",
        nextStart: data.length,
      });
      break;
    }
    const isCrlf = lf > pos && data[lf - 1] === "\r";
    const end = isCrlf ? lf - 1 : lf;
    spans.push({
      text: data.slice(pos, end),
      start: pos,
      end,
      eol: isCrlf ? "\r\n" : "\n",
      nextStart: lf + 1,
    });
    pos = lf + 1;
    if (pos === data.length) {
      spans.push({
        text: "",
        start: pos,
        end: pos,
        eol: "",
        nextStart: pos,
      });
      break;
    }
  }
  return spans;
}

function normalizeBody(lines: string[], indent: string): string {
  return normalizeSource(lines.map((line) => line.startsWith(indent) ? line.slice(indent.length) : line).join("\n"));
}

export function replacePlotBlock(
  data: string,
  info: { lineStart: number; lineEnd: number },
  originalSource: string,
  newBody: string,
  language: FastVizBlockLanguage = "plot3d",
): BlockReplacementResult {
  if (
    !Number.isInteger(info.lineStart)
    || !Number.isInteger(info.lineEnd)
    || info.lineStart < 0
    || info.lineEnd <= info.lineStart
  ) {
    return { content: data, matched: false };
  }

  const spans = splitLinesWithSpans(data);
  const first = spans[info.lineStart];
  const last = spans[info.lineEnd];
  if (first === undefined || last === undefined) {
    return { content: data, matched: false };
  }

  const openPattern = new RegExp(`^([ \\t]*)(\`{3,}|~{3,})[ \\t]*${escapeRegExp(language)}(?:[ \\t]|$)`);
  const open = first.text.match(openPattern);
  if (open === null) return { content: data, matched: false };
  const indent = open[1] ?? "";
  const fence = open[2] ?? "";
  if (fence.length < 3) return { content: data, matched: false };
  const fenceChar = fence[0];
  if (fenceChar !== "`" && fenceChar !== "~") return { content: data, matched: false };
  const closePattern = new RegExp(`^${escapeRegExp(indent)}${escapeRegExp(fenceChar)}{${fence.length},}[ \\t]*$`);
  if (!closePattern.test(last.text)) return { content: data, matched: false };

  const bodyLines = spans.slice(info.lineStart + 1, info.lineEnd).map((span) => span.text);
  if (bodyLines.some((line) => closePattern.test(line))) {
    return { content: data, matched: false };
  }
  if (normalizeBody(bodyLines, indent) !== normalizeSource(originalSource)) {
    return { content: data, matched: false };
  }

  const trimmedNewBody = newBody.trimEnd();
  const replacementLines = trimmedNewBody.length === 0
    ? []
    : trimmedNewBody.split(/\r?\n/).map((line) => (line.length === 0 ? "" : `${indent}${line}`));
  if (replacementLines.some((line) => closePattern.test(line))) {
    return { content: data, matched: false };
  }

  const blockEol = first.eol.length > 0 ? first.eol : (data.includes("\r\n") ? "\r\n" : "\n");
  const bodyStartOffset = first.nextStart;
  const bodyEndOffset = last.start;
  const replacementText = replacementLines.map((line) => `${line}${blockEol}`).join("");
  const updated = `${data.slice(0, bodyStartOffset)}${replacementText}${data.slice(bodyEndOffset)}`;
  return { content: updated, matched: true };
}

export function replacePlot3DBlock(
  data: string,
  info: { lineStart: number; lineEnd: number },
  originalSource: string,
  newBody: string,
): BlockReplacementResult {
  return replacePlotBlock(data, info, originalSource, newBody, "plot3d");
}
