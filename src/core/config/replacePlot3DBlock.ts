import { normalizeSource } from "./normalizeSource";

export interface BlockReplacementResult {
  content: string;
  matched: boolean;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeBody(lines: string[], indent: string): string {
  return normalizeSource(lines.map((line) => line.startsWith(indent) ? line.slice(indent.length) : line).join("\n"));
}

export function replacePlot3DBlock(
  data: string,
  info: { lineStart: number; lineEnd: number },
  originalSource: string,
  newBody: string,
): BlockReplacementResult {
  const lineEnding = data.includes("\r\n") ? "\r\n" : "\n";
  const lines = data.split(/\r?\n/);
  const first = lines[info.lineStart];
  const last = lines[info.lineEnd];
  if (first === undefined || last === undefined || info.lineEnd <= info.lineStart) {
    return { content: data, matched: false };
  }

  const open = first.match(/^([ \t]*)(`{3,}|~{3,})\s*plot3d\b/);
  if (open === null) return { content: data, matched: false };
  const indent = open[1] ?? "";
  const fence = open[2] ?? "";
  if (fence.length < 3) return { content: data, matched: false };
  const closePattern = new RegExp(`^${escapeRegExp(indent)}${escapeRegExp(fence)}[ \\t]*$`);
  if (!closePattern.test(last)) return { content: data, matched: false };

  const bodyLines = lines.slice(info.lineStart + 1, info.lineEnd);
  if (normalizeBody(bodyLines, indent) !== normalizeSource(originalSource)) {
    return { content: data, matched: false };
  }

  const replacement = newBody
    .trimEnd()
    .split(/\r?\n/)
    .map((line) => line.length === 0 ? indent : `${indent}${line}`);
  lines.splice(info.lineStart + 1, info.lineEnd - info.lineStart - 1, ...replacement);
  return { content: lines.join(lineEnding), matched: true };
}
