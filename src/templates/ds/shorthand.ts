import { FastVizError } from "../../core/errors";
import type { DsType } from "./schema";

export function stripDsQuotes(raw: string): string {
  const t = raw.trim();
  if (
    (t.startsWith("\"") && t.endsWith("\"") && t.length >= 2)
    || (t.startsWith("'") && t.endsWith("'") && t.length >= 2)
  ) {
    return t.slice(1, -1);
  }
  return t;
}

export function formatDsUnknownScalar(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") {
    return String(value);
  }
  try {
    return JSON.stringify(value) ?? "";
  } catch {
    return "";
  }
}

export function parseSimpleBracketArray(text: string): Array<string | number | null> {
  const inner = text.trim().slice(1, -1).trim();
  if (inner.length === 0) return [];
  return inner.split(",").map((part) => {
    const t = stripDsQuotes(part.trim());
    if (t === "" || t.toLowerCase() === "null") return null;
    const num = Number(t);
    return Number.isFinite(num) && t !== "" ? num : t;
  });
}

export function parse2DBracketArray(text: string): Array<Array<string | number | null>> | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith("[[") || !trimmed.endsWith("]]")) return null;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (Array.isArray(parsed) && parsed.every((row) => Array.isArray(row))) {
      return (parsed as unknown[][]).map((row) =>
        row.map((cell) =>
          cell === null || cell === undefined ? null : (typeof cell === "number" ? cell : formatDsUnknownScalar(cell)),
        ),
      );
    }
  } catch {
    // Fall through to manual row split
  }
  return null;
}

/** Pure L1 DS shorthand type detector. Zero DOM/Vault dependencies. */
export function detectDsTypeFromBody(body: string): DsType {
  const lines = body
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("#") && !l.startsWith("//"));

  if (lines.length === 0) {
    throw new FastVizError("CONFIG_INVALID", "fv-ds 内容不能为空。");
  }

  for (const line of lines) {
    if (/^->\s*\S+/.test(line) || /\(\([^()]+\)\)/.test(line)) {
      return "fsm";
    }
  }

  if (lines.length === 1) {
    const only = lines[0];
    if (only.startsWith("[") && only.endsWith("]")) return "array";
    const arrowCount = (only.match(/<->|<=>|->|=>|→|⇄/g) ?? []).length;
    if (arrowCount >= 2 || /<->|⇄/.test(only)) return "linked-list";
    if (/->|--/.test(only)) return "graph";
  }

  for (const line of lines) {
    if (/(?:->|--)/.test(line)) return "graph";
  }

  if (lines[0].startsWith("[")) return "array";
  return "graph";
}
