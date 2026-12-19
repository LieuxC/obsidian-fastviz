import { FastVizError } from "../../core/errors";
import type { VennPreset } from "./schema";

export interface VennSetRef {
  readonly index: number;
  readonly id: string;
  readonly label?: string;
}

export type BoolAstNode =
  | { readonly type: "set"; readonly index: number; readonly name: string }
  | { readonly type: "universe" }
  | { readonly type: "empty" }
  | { readonly type: "not"; readonly operand: BoolAstNode }
  | { readonly type: "binary"; readonly op: "and" | "or" | "xor" | "diff"; readonly left: BoolAstNode; readonly right: BoolAstNode };

type TokenKind =
  | "ident"
  | "not"
  | "prime"
  | "and"
  | "or"
  | "xor"
  | "diff"
  | "lparen"
  | "rparen"
  | "universe"
  | "empty"
  | "eof";

interface Token {
  readonly kind: TokenKind;
  readonly value: string;
  readonly pos: number;
}

const SIMPLE_IDENT_RE = /^[A-Za-z_\u00C0-\u024F\u4E00-\u9FFF][A-Za-z0-9_\u00C0-\u024F\u4E00-\u9FFF]*$/;
const IDENT_START_RE = /[A-Za-z0-9_\u00C0-\u024F\u4E00-\u9FFF]/;
const IDENT_CONT_RE = /[A-Za-z0-9_.\u00C0-\u024F\u4E00-\u9FFF]/;
const POSITIONAL_ALIASES = ["A", "B", "C", "D"] as const;

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const len = source.length;

  while (i < len) {
    const ch = source[i]!;
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }

    const start = i;
    if (ch === "(") {
      tokens.push({ kind: "lparen", value: ch, pos: start });
      i += 1;
      continue;
    }
    if (ch === ")") {
      tokens.push({ kind: "rparen", value: ch, pos: start });
      i += 1;
      continue;
    }
    if (ch === "!" || ch === "~" || ch === "¬") {
      tokens.push({ kind: "not", value: ch, pos: start });
      i += 1;
      continue;
    }
    if (ch === "′") {
      tokens.push({ kind: "prime", value: ch, pos: start });
      i += 1;
      continue;
    }
    if (ch === "'") {
      // Distinguish postfix complement A' from single-quoted identifier 'Set A'.
      const prev = tokens[tokens.length - 1];
      const isPostfix = prev !== undefined && (
        prev.kind === "ident" || prev.kind === "rparen" || prev.kind === "universe"
        || prev.kind === "empty" || prev.kind === "prime"
      );
      if (isPostfix) {
        tokens.push({ kind: "prime", value: ch, pos: start });
        i += 1;
        continue;
      }
      i += 1;
      let buf = "";
      while (i < len && source[i] !== "'") {
        buf += source[i]!;
        i += 1;
      }
      if (i >= len) {
        throw new FastVizError("EXPR_SYNTAX", "集合表达式存在未闭合的单引号。", { column: start + 1 });
      }
      i += 1;
      tokens.push({ kind: "ident", value: buf.trim(), pos: start });
      continue;
    }
    if (ch === "\"") {
      i += 1;
      let buf = "";
      while (i < len && source[i] !== "\"") {
        buf += source[i]!;
        i += 1;
      }
      if (i >= len) {
        throw new FastVizError("EXPR_SYNTAX", "集合表达式存在未闭合的双引号。", { column: start + 1 });
      }
      i += 1;
      tokens.push({ kind: "ident", value: buf.trim(), pos: start });
      continue;
    }
    if (ch === "&") {
      if (source[i + 1] === "&") i += 2;
      else i += 1;
      tokens.push({ kind: "and", value: "&", pos: start });
      continue;
    }
    if (ch === "∩" || ch === "*") {
      tokens.push({ kind: "and", value: ch, pos: start });
      i += 1;
      continue;
    }
    if (ch === "|") {
      if (source[i + 1] === "|") i += 2;
      else i += 1;
      tokens.push({ kind: "or", value: "|", pos: start });
      continue;
    }
    if (ch === "∪" || ch === "+") {
      tokens.push({ kind: "or", value: ch, pos: start });
      i += 1;
      continue;
    }
    if (ch === "^" || ch === "⊕" || ch === "△") {
      tokens.push({ kind: "xor", value: ch, pos: start });
      i += 1;
      continue;
    }
    if (ch === "-" || ch === "\\") {
      tokens.push({ kind: "diff", value: ch, pos: start });
      i += 1;
      continue;
    }
    if (ch === "∅") {
      tokens.push({ kind: "empty", value: ch, pos: start });
      i += 1;
      continue;
    }
    if (ch === "Ω") {
      tokens.push({ kind: "universe", value: ch, pos: start });
      i += 1;
      continue;
    }

    if (IDENT_START_RE.test(ch)) {
      let end = i + 1;
      while (end < len && IDENT_CONT_RE.test(source[end]!)) {
        end += 1;
      }
      const word = source.slice(start, end);
      const lower = word.toLowerCase();
      if (lower === "and") {
        tokens.push({ kind: "and", value: word, pos: start });
      } else if (lower === "or") {
        tokens.push({ kind: "or", value: word, pos: start });
      } else if (lower === "xor") {
        tokens.push({ kind: "xor", value: word, pos: start });
      } else if (lower === "diff") {
        tokens.push({ kind: "diff", value: word, pos: start });
      } else if (lower === "not") {
        tokens.push({ kind: "not", value: word, pos: start });
      } else if (word === "0") {
        tokens.push({ kind: "empty", value: word, pos: start });
      } else if (word === "1") {
        tokens.push({ kind: "universe", value: word, pos: start });
      } else {
        tokens.push({ kind: "ident", value: word, pos: start });
      }
      i = end;
      continue;
    }

    throw new FastVizError(
      "EXPR_SYNTAX",
      `集合表达式包含无法识别的符号 “${ch}”。`,
      { column: start + 1 },
    );
  }

  tokens.push({ kind: "eof", value: "", pos: len });
  return tokens;
}

function buildSetLookup(sets: readonly VennSetRef[]): (name: string) => number | "universe" | "empty" | null {
  const exactId = new Map<string, number>();
  const lowerId = new Map<string, number>();
  const exactLabel = new Map<string, number>();
  const lowerLabel = new Map<string, number>();

  for (const s of sets) {
    exactId.set(s.id, s.index);
    const lid = s.id.toLowerCase();
    if (!lowerId.has(lid)) lowerId.set(lid, s.index);
    if (s.label !== undefined && s.label.length > 0) {
      if (!exactLabel.has(s.label)) exactLabel.set(s.label, s.index);
      const llab = s.label.toLowerCase();
      if (!lowerLabel.has(llab)) lowerLabel.set(llab, s.index);
    }
  }

  return (rawName: string): number | "universe" | "empty" | null => {
    const name = rawName.trim();
    if (exactId.has(name)) return exactId.get(name)!;
    if (exactLabel.has(name)) return exactLabel.get(name)!;
    const lower = name.toLowerCase();
    if (lowerId.has(lower)) return lowerId.get(lower)!;
    if (lowerLabel.has(lower)) return lowerLabel.get(lower)!;

    // Positional fallback A / B / C / D when not shadowed by an explicit set id.
    const upper = name.toUpperCase();
    const aliasIdx = POSITIONAL_ALIASES.indexOf(upper as (typeof POSITIONAL_ALIASES)[number]);
    if (aliasIdx >= 0 && aliasIdx < sets.length) {
      return sets[aliasIdx]!.index;
    }
    if (upper === "U" || lower === "universe" || lower === "all") return "universe";
    if (lower === "empty") return "empty";
    return null;
  };
}

function infixBindingPower(kind: TokenKind): [number, number] | null {
  switch (kind) {
    case "or":
    case "diff":
      return [20, 21];
    case "xor":
      return [30, 31];
    case "and":
      return [40, 41];
    default:
      return null;
  }
}

export function parseBoolExpr(expr: string, sets: readonly VennSetRef[]): BoolAstNode {
  const trimmed = expr.trim();
  if (trimmed.length === 0) {
    throw new FastVizError("EXPR_SYNTAX", "集合表达式不能为空。");
  }
  const tokens = tokenize(trimmed);
  const resolveSet = buildSetLookup(sets);
  let cursor = 0;

  const peek = (): Token => tokens[cursor] ?? tokens[tokens.length - 1]!;
  const consume = (): Token => {
    const tok = peek();
    if (cursor < tokens.length - 1) cursor += 1;
    return tok;
  };

  const parseBp = (minBp: number): BoolAstNode => {
    const tok = consume();
    let lhs: BoolAstNode;

    if (tok.kind === "not") {
      const operand = parseBp(50);
      lhs = { type: "not", operand };
    } else if (tok.kind === "lparen") {
      lhs = parseBp(0);
      const close = peek();
      if (close.kind !== "rparen") {
        throw new FastVizError("EXPR_SYNTAX", "集合表达式缺少右括号 “)”。", { column: close.pos + 1 });
      }
      consume();
    } else if (tok.kind === "universe") {
      lhs = { type: "universe" };
    } else if (tok.kind === "empty") {
      lhs = { type: "empty" };
    } else if (tok.kind === "ident") {
      const resolved = resolveSet(tok.value);
      if (resolved === "universe") {
        lhs = { type: "universe" };
      } else if (resolved === "empty") {
        lhs = { type: "empty" };
      } else if (resolved !== null) {
        lhs = { type: "set", index: resolved, name: tok.value };
      } else {
        const available = sets.map((s) => s.id).join(", ");
        throw new FastVizError(
          "EXPR_UNKNOWN_SYMBOL",
          `集合表达式包含未知集合 “${tok.value}”。`,
          { column: tok.pos + 1, hint: `可用集合：${available}` },
        );
      }
    } else {
      throw new FastVizError(
        "EXPR_SYNTAX",
        tok.kind === "eof"
          ? "集合表达式意外结束。"
          : `集合表达式在 “${tok.value}” 处语法错误。`,
        { column: tok.pos + 1 },
      );
    }

    while (true) {
      const next = peek();
      if (next.kind === "prime") {
        if (60 < minBp) break;
        consume();
        lhs = { type: "not", operand: lhs };
        continue;
      }
      const bp = infixBindingPower(next.kind);
      if (bp === null) break;
      const [leftBp, rightBp] = bp;
      if (leftBp < minBp) break;
      consume();
      const rhs = parseBp(rightBp);
      const op = next.kind as "and" | "or" | "xor" | "diff";
      lhs = { type: "binary", op, left: lhs, right: rhs };
    }

    return lhs;
  };

  const ast = parseBp(0);
  const trailing = peek();
  if (trailing.kind !== "eof") {
    throw new FastVizError(
      "EXPR_SYNTAX",
      `集合表达式在 “${trailing.value}” 处存在多余内容。`,
      { column: trailing.pos + 1 },
    );
  }
  return ast;
}

/**
 * Compute the 2^n-bit mask of atomic regions satisfied by set `setIndex`.
 * Bit `m` is 1 iff `((m >> setIndex) & 1) === 1`.
 */
export function singleSetRegionBitmask(setIndex: number, setCount: number): number {
  const totalRegions = 1 << setCount;
  let mask = 0;
  for (let m = 0; m < totalRegions; m += 1) {
    if (((m >> setIndex) & 1) === 1) {
      mask |= 1 << m;
    }
  }
  return mask;
}

/**
 * Evaluate a parsed set-algebra AST over `setCount` sets (2..4) into a 2^n-bit region mask.
 * Bit `m` of the returned integer is 1 iff atomic region `m ∈ [0, (1 << setCount) - 1]` belongs to the expression.
 */
export function evaluateBoolAst(node: BoolAstNode, setCount: number): number {
  const fullMask = (1 << (1 << setCount)) - 1;

  const evalNode = (curr: BoolAstNode): number => {
    switch (curr.type) {
      case "universe":
        return fullMask;
      case "empty":
        return 0;
      case "set":
        return singleSetRegionBitmask(curr.index, setCount);
      case "not":
        return (~evalNode(curr.operand)) & fullMask;
      case "binary": {
        const left = evalNode(curr.left);
        const right = evalNode(curr.right);
        switch (curr.op) {
          case "and":
            return left & right;
          case "or":
            return left | right;
          case "xor":
            return left ^ right;
          case "diff":
            return left & (~right) & fullMask;
        }
      }
    }
  };

  return evalNode(node) & fullMask;
}

export function compileBoolExpr(expr: string, sets: readonly VennSetRef[]): { ast: BoolAstNode; regionBitmask: number } {
  const ast = parseBoolExpr(expr, sets);
  const regionBitmask = evaluateBoolAst(ast, sets.length);
  return { ast, regionBitmask };
}

/**
 * Format an atomic region bitmask `m` (0..(1<<n)-1) as a readable set algebra expression,
 * e.g. `A ∩ B \ C`, or `¬(A ∪ B)` for `m === 0`.
 */
export function formatAtomicRegionExpression(mask: number, sets: readonly VennSetRef[]): string {
  const inside: string[] = [];
  const outside: string[] = [];
  for (const s of sets) {
    if (((mask >> s.index) & 1) === 1) inside.push(s.id);
    else outside.push(s.id);
  }
  if (inside.length === 0) {
    return `¬(${sets.map((s) => s.id).join(" ∪ ")})`;
  }
  const pos = inside.join(" ∩ ");
  if (outside.length === 0) return pos;
  const neg = outside.length === 1 ? outside[0]! : `(${outside.join(" ∪ ")})`;
  return `${pos} \\ ${neg}`;
}

/**
 * Format a set identifier safely for inclusion inside a generated Boolean expression string.
 */
export function formatExprIdent(id: string): string {
  if (SIMPLE_IDENT_RE.test(id)) {
    const lower = id.toLowerCase();
    if (
      lower !== "and"
      && lower !== "or"
      && lower !== "xor"
      && lower !== "not"
      && lower !== "diff"
      && lower !== "empty"
      && lower !== "universe"
      && lower !== "all"
    ) {
      return id;
    }
  }
  return `"${id.replace(/"/g, "")}"`;
}

export function generateVennPresets(
  mode: "set-ops" | "sql-join" | "none",
  sets: readonly VennSetRef[],
): VennPreset[] {
  if (mode === "none" || sets.length < 2) return [];
  const ids = sets.map((s) => s.id);
  const refs = sets.map((s) => formatExprIdent(s.id));

  const build = (entries: ReadonlyArray<{ label: string; expr: string }>): VennPreset[] =>
    entries.map((entry) => ({
      label: entry.label,
      expr: entry.expr,
      regionBitmask: compileBoolExpr(entry.expr, sets).regionBitmask,
    }));

  if (mode === "sql-join") {
    const a = refs[0]!;
    const b = refs[1]!;
    return build([
      { label: "INNER JOIN", expr: `${a} & ${b}` },
      { label: "LEFT JOIN", expr: `${a}` },
      { label: "LEFT ANTI JOIN", expr: `${a} - ${b}` },
      { label: "RIGHT JOIN", expr: `${b}` },
      { label: "RIGHT ANTI JOIN", expr: `${b} - ${a}` },
      { label: "FULL OUTER JOIN", expr: `${a} | ${b}` },
      { label: "FULL EXCLUDING", expr: `${a} ^ ${b}` },
    ]);
  }

  // mode === "set-ops"
  const [aId, bId, cId, dId] = ids;
  const [a, b, c, d] = refs;
  if (sets.length === 2) {
    return build([
      { label: `${aId} ∩ ${bId}`, expr: `${a} & ${b}` },
      { label: `${aId} ∪ ${bId}`, expr: `${a} | ${b}` },
      { label: `${aId} \\ ${bId}`, expr: `${a} - ${b}` },
      { label: `${bId} \\ ${aId}`, expr: `${b} - ${a}` },
      { label: `${aId} ⊕ ${bId}`, expr: `${a} ^ ${b}` },
      { label: `¬(${aId} ∪ ${bId})`, expr: `!(${a} | ${b})` },
    ]);
  }
  if (sets.length === 3) {
    return build([
      { label: `${aId} ∩ ${bId} ∩ ${cId}`, expr: `${a} & ${b} & ${c}` },
      { label: `${aId} ∩ ${bId}`, expr: `${a} & ${b}` },
      { label: `${aId} ∪ ${bId} ∪ ${cId}`, expr: `${a} | ${b} | ${c}` },
      { label: `${aId} \\ (${bId} ∪ ${cId})`, expr: `${a} - (${b} | ${c})` },
      { label: `${aId} ⊕ ${bId}`, expr: `${a} ^ ${b}` },
      { label: `¬(${aId} ∪ ${bId} ∪ ${cId})`, expr: `!(${a} | ${b} | ${c})` },
    ]);
  }
  return build([
    { label: `${aId} ∩ ${bId} ∩ ${cId} ∩ ${dId}`, expr: `${a} & ${b} & ${c} & ${d}` },
    { label: `${aId} ∩ ${bId}`, expr: `${a} & ${b}` },
    { label: `(${aId} ∪ ${bId}) \\ (${cId} ∪ ${dId})`, expr: `(${a} | ${b}) - (${c} | ${d})` },
    { label: `${aId} ⊕ ${bId} ⊕ ${cId} ⊕ ${dId}`, expr: `${a} ^ ${b} ^ ${c} ^ ${d}` },
    { label: `¬(${aId} ∪ ${bId} ∪ ${cId} ∪ ${dId})`, expr: `!(${a} | ${b} | ${c} | ${d})` },
  ]);
}
