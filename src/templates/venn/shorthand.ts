import { FastVizError } from "../../core/errors";

export function splitVennListText(text: string): string[] {
  const trimmed = text.trim();
  const unwrapped =
    (trimmed.startsWith("[") && trimmed.endsWith("]"))
    || (trimmed.startsWith("{") && trimmed.endsWith("}"))
      ? trimmed.slice(1, -1)
      : trimmed;

  const items: string[] = [];
  let buf = "";
  let quote: string | null = null;
  for (let i = 0; i < unwrapped.length; i += 1) {
    const ch = unwrapped[i];
    if (quote !== null) {
      if (ch === quote) quote = null;
      else buf += ch;
      continue;
    }
    if (ch === "\"" || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === "," || ch === "，" || ch === ";") {
      const token = buf.trim();
      if (token.length > 0) items.push(token);
      buf = "";
      continue;
    }
    buf += ch;
  }
  const last = buf.trim();
  if (last.length > 0) items.push(last);
  return items;
}

export function dedupeVennStrings(items: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const cleaned = raw.trim();
    if (cleaned.length === 0 || seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
  }
  return out;
}

/**
 * Fallback line-by-line parser for L1 plain-text Venn blocks when YAML parsing returns null.
 * Pure module with zero DOM or Vault dependencies.
 */
export function parseVennL1FallbackText(source: string): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed.length === 0 || trimmed.startsWith("#")) continue;
    const colonIdx = trimmed.indexOf(":");
    const eqIdx = trimmed.indexOf("=");
    let sepIdx = -1;
    if (colonIdx > 0 && (eqIdx === -1 || colonIdx < eqIdx)) sepIdx = colonIdx;
    else if (eqIdx > 0) sepIdx = eqIdx;
    if (sepIdx <= 0) {
      throw new FastVizError("CONFIG_INVALID", `无法解析行 “${trimmed}”，请使用 “集合名: [元素1, 元素2]” 或 YAML 格式。`);
    }
    const key = trimmed.slice(0, sepIdx).trim().replace(/^["']|["']$/g, "");
    const valStr = trimmed.slice(sepIdx + 1).trim();
    if (key.length === 0) continue;

    if (
      (valStr.startsWith("[") && valStr.endsWith("]"))
      || (valStr.startsWith("{") && valStr.endsWith("}"))
    ) {
      result[key] = splitVennListText(valStr);
    } else if (/^-?\d+(?:\.\d+)?$/.test(valStr)) {
      result[key] = Number(valStr);
    } else {
      result[key] = valStr.replace(/^["']|["']$/g, "");
    }
  }
  return result;
}
