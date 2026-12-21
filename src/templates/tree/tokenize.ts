import type { TreeKind } from "./schema";

export interface ParsedTreeToken {
  label: string;
  color?: string;
  badge?: string;
  range?: [number, number];
  lazy?: string;
  highlighted?: boolean;
  isTerminal?: boolean;
  keys?: string[];
}

export function isTreeNullToken(raw: unknown): boolean {
  if (raw === null || raw === undefined) return true;
  if (typeof raw === "string") {
    const t = raw.trim().toLowerCase();
    return t === "" || t === "null" || t === "nil" || t === "none" || t === "_" || t === "∅";
  }
  return false;
}

/**
 * Pure inline node token decorator parser:
 * - "10:B" / "5:R" -> Red-Black color
 * - "15(bf=+1)" -> badge
 * - "8[-1]" -> badge (or segment range "[0,3]" when kind === "segment")
 * - "12*" -> highlighted
 * - "[10 | 20 | 30]" -> multi-key B-Tree node
 */
export function parseNodeToken(raw: string, kindHint?: TreeKind | null): ParsedTreeToken {
  let text = raw.trim();
  if (
    (text.startsWith("\"") && text.endsWith("\"") && text.length >= 2)
    || (text.startsWith("'") && text.endsWith("'") && text.length >= 2)
  ) {
    text = text.slice(1, -1).trim();
  }

  let highlighted = false;
  let isTerminal = false;
  let color: string | undefined;
  let badge: string | undefined;
  let range: [number, number] | undefined;
  let lazy: string | undefined;

  if (text.endsWith("*") && text.length > 1) {
    highlighted = true;
    text = text.slice(0, -1).trim();
  }

  if (text.startsWith("[") && text.endsWith("]") && text.includes("|")) {
    const inner = text.slice(1, -1);
    const keys = inner
      .split("|")
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    if (keys.length > 0) {
      return {
        label: keys.join(" | "),
        keys,
        highlighted: highlighted || undefined,
      };
    }
  }

  let changed = true;
  while (changed && text.length > 0) {
    changed = false;

    if (text.endsWith("*") && text.length > 1) {
      highlighted = true;
      text = text.slice(0, -1).trim();
      changed = true;
      continue;
    }

    if (text.endsWith("$") && kindHint === "trie" && text.length > 1) {
      isTerminal = true;
      text = text.slice(0, -1).trim();
      changed = true;
      continue;
    }

    const colorMatch = /:([RrBb]|red|black)$/i.exec(text);
    if (colorMatch !== null && colorMatch.index > 0) {
      const code = (colorMatch[1] ?? "").toLowerCase();
      color = code === "r" || code === "red" ? "red" : "black";
      text = text.slice(0, colorMatch.index).trim();
      changed = true;
      continue;
    }

    const parenMatch = /\(([^()]+)\)$/.exec(text);
    if (parenMatch !== null && parenMatch.index > 0) {
      const inner = (parenMatch[1] ?? "").trim();
      const lazyMatch = /^lazy\s*=\s*(.+)$/i.exec(inner);
      if (lazyMatch !== null && lazyMatch[1] !== undefined) {
        lazy = lazyMatch[1].trim();
      } else if (badge === undefined) {
        badge = inner;
      }
      text = text.slice(0, parenMatch.index).trim();
      changed = true;
      continue;
    }

    const bracketMatch = /\[([^[\]]+)\]$/.exec(text);
    if (bracketMatch !== null && bracketMatch.index > 0) {
      const inner = (bracketMatch[1] ?? "").trim();
      const rangeMatch = /^(-?\d+)\s*[,..:]+\s*(-?\d+)$/.exec(inner);
      if (rangeMatch !== null && kindHint === "segment") {
        range = [Number(rangeMatch[1]), Number(rangeMatch[2])];
      } else if (badge === undefined) {
        badge = inner;
      }
      text = text.slice(0, bracketMatch.index).trim();
      changed = true;
      continue;
    }
  }

  return {
    label: text.length > 0 ? text : raw.trim(),
    color,
    badge,
    range,
    lazy,
    highlighted: highlighted || undefined,
    isTerminal: isTerminal || undefined,
  };
}

/**
 * Splits a bracketed level-order list like "[10:B, 5:R, 15(bf=+1), null, 7*]"
 * without tripping on commas inside quotes, brackets, or parentheses.
 */
export function splitTreeArrayTokens(arrayText: string): string[] {
  const inner = arrayText.trim().slice(1, -1);
  const tokens: string[] = [];
  let current = "";
  let quote: string | null = null;
  let parenDepth = 0;
  let bracketDepth = 0;

  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i] ?? "";
    if (quote !== null) {
      current += ch;
      if (ch === quote && inner[i - 1] !== "\\") {
        quote = null;
      }
      continue;
    }
    if (ch === "\"" || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === "(") parenDepth += 1;
    else if (ch === ")" && parenDepth > 0) parenDepth -= 1;
    else if (ch === "[") bracketDepth += 1;
    else if (ch === "]" && bracketDepth > 0) bracketDepth -= 1;

    if (ch === "," && parenDepth === 0 && bracketDepth === 0) {
      tokens.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  if (current.trim().length > 0 || tokens.length > 0) {
    const last = current.trim();
    if (last.length > 0) tokens.push(last);
  }
  return tokens;
}
