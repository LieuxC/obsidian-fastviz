import type { Plot2DSpec, Plot3DSpec, Range } from "../types";
import type { BinaryOp, Node } from "./ast";
import { FUNCTIONS } from "./functions";
import { tokenize } from "./lexer";
import { Parser } from "./parser";

export interface FormulaEntry {
  readonly latex: string;
  readonly plainText: string;
  readonly label?: string;
}

export interface FormulaPopoverModel {
  readonly formulas: readonly FormulaEntry[];
  readonly domainsLatex: string | null;
  readonly domainsText: string | null;
  readonly overflowCount: number;
}

const GREEK_AND_CONSTANTS: Readonly<Record<string, string>> = {
  pi: "\\pi",
  tau: "\\tau",
  alpha: "\\alpha",
  beta: "\\beta",
  gamma: "\\gamma",
  delta: "\\delta",
  epsilon: "\\varepsilon",
  eps: "\\varepsilon",
  zeta: "\\zeta",
  eta: "\\eta",
  theta: "\\theta",
  iota: "\\iota",
  kappa: "\\kappa",
  lambda: "\\lambda",
  mu: "\\mu",
  nu: "\\nu",
  xi: "\\xi",
  rho: "\\rho",
  sigma: "\\sigma",
  upsilon: "\\upsilon",
  phi: "\\phi",
  chi: "\\chi",
  psi: "\\psi",
  omega: "\\omega",
  inf: "\\infty",
  infinity: "\\infty",
};

const STANDARD_FUNCS: ReadonlySet<string> = new Set([
  "sin",
  "cos",
  "tan",
  "sinh",
  "cosh",
  "tanh",
  "ln",
  "log",
  "min",
  "max",
]);

const INVERSE_TRIG_FUNCS: Readonly<Record<string, string>> = {
  asin: "\\arcsin",
  acos: "\\arccos",
  atan: "\\arctan",
};

const COMPARISON_OPS: Readonly<Record<string, string>> = {
  "<": "<",
  "<=": "\\le",
  ">": ">",
  ">=": "\\ge",
  "==": "=",
  "!=": "\\ne",
};

function escapeLatexText(raw: string): string {
  return raw
    .replace(/\\/g, "\\textbackslash{}")
    .replace(/([#$%&_{}])/g, "\\$1")
    .replace(/\^/g, "\\^{}")
    .replace(/~/g, "\\~{}");
}

function fallbackLatexText(source: string): string {
  return `\\mathrm{${escapeLatexText(source.trim())}}`;
}

function gcd(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x || 1;
}

function cleanNumberText(value: number): string {
  if (!Number.isFinite(value)) {
    if (Number.isNaN(value)) return "NaN";
    return value < 0 ? "-∞" : "∞";
  }
  if (Math.abs(value) < 1e-12) return "0";
  const rounded = Number(value.toPrecision(6));
  if (Object.is(rounded, -0)) return "0";
  return rounded.toString();
}

function formatNumberLatex(value: number): string {
  if (!Number.isFinite(value)) {
    if (Number.isNaN(value)) return "\\mathrm{NaN}";
    return value < 0 ? "-\\infty" : "\\infty";
  }
  if (Object.is(value, -0) || value === 0) return "0";
  const raw = Number(value.toPrecision(10)).toString();
  const expMatch = /^(-?\d+(?:\.\d+)?)e([+-]?\d+)$/i.exec(raw);
  if (expMatch !== null) {
    const coeff = expMatch[1] ?? "1";
    const exp = Number.parseInt(expMatch[2] ?? "0", 10);
    if (coeff === "1") return `10^{${exp}}`;
    if (coeff === "-1") return `-10^{${exp}}`;
    return `${coeff} \\times 10^{${exp}}`;
  }
  return raw;
}

function formatIdentBase(name: string): string {
  const mapped = GREEK_AND_CONSTANTS[name];
  if (mapped !== undefined) return mapped;
  if (name.length === 1) return name;
  return `\\mathrm{${escapeLatexText(name)}}`;
}

function formatVarLatex(name: string): string {
  const mapped = GREEK_AND_CONSTANTS[name];
  if (mapped !== undefined) return mapped;
  const underscoreIdx = name.indexOf("_");
  if (underscoreIdx > 0 && underscoreIdx < name.length - 1) {
    const base = name.slice(0, underscoreIdx);
    const sub = name.slice(underscoreIdx + 1);
    const subText = sub.length === 1 ? sub : `\\mathrm{${escapeLatexText(sub)}}`;
    return `${formatIdentBase(base)}_{${subText}}`;
  }
  return formatIdentBase(name);
}

function isTallLatex(latex: string): boolean {
  return latex.includes("\\frac")
    || latex.includes("\\sqrt")
    || latex.includes("\\begin{cases}")
    || latex.includes("\\left|")
    || latex.includes("\\left\\lfloor")
    || latex.includes("\\left\\lceil");
}

function wrapParens(latex: string): string {
  return isTallLatex(latex) ? `\\left(${latex}\\right)` : `(${latex})`;
}

function opPrecedence(op: BinaryOp): number {
  if (op === "+" || op === "-") return 2;
  if (op === "*" || op === "/") return 3;
  if (op === "^") return 4;
  return 1;
}

function startsWithNumber(node: Node): boolean {
  if (node.type === "num") return true;
  if (node.type === "binary" && (node.op === "*" || node.op === "^")) {
    return startsWithNumber(node.left);
  }
  return false;
}

function isSimpleSymbolFactor(node: Node): boolean {
  return node.type === "var";
}

function isCallOrPowerFactor(node: Node): boolean {
  if (node.type === "call") {
    return node.name !== "if" && node.name !== "select";
  }
  if (node.type === "binary" && node.op === "^") {
    return true;
  }
  return false;
}

function formatMulSeparator(left: Node, right: Node, rightWrapped: boolean): string {
  if (left.type === "num" && (isSimpleSymbolFactor(right) || isCallOrPowerFactor(right) || rightWrapped)) {
    return "";
  }
  if (right.type === "num" || startsWithNumber(right)) {
    return " \\cdot ";
  }
  if (left.type === "binary" && left.op === "/" ) {
    return " \\cdot ";
  }
  if (right.type === "binary" && right.op === "/") {
    return " \\cdot ";
  }
  if (isSimpleSymbolFactor(left) && (rightWrapped || isCallOrPowerFactor(right))) {
    return rightWrapped ? "" : "\\,";
  }
  if (isSimpleSymbolFactor(left) && isSimpleSymbolFactor(right)) {
    return "\\,";
  }
  if (left.type === "call" && (isSimpleSymbolFactor(right) || isCallOrPowerFactor(right) || rightWrapped)) {
    return "\\,";
  }
  if (right.type === "unary") {
    return " \\cdot ";
  }
  return " \\cdot ";
}

function needsMulParens(child: Node): boolean {
  return child.type === "unary"
    || (child.type === "binary" && opPrecedence(child.op) <= 2);
}

function needsPowerBaseParens(base: Node): boolean {
  if (base.type === "unary") return true;
  if (base.type === "binary") return true;
  if (base.type === "num" && base.value < 0) return true;
  if (base.type === "call" && (base.name === "if" || base.name === "select" || base.name === "exp")) return true;
  return false;
}

function formatNode(node: Node): string {
  switch (node.type) {
    case "num":
      return formatNumberLatex(node.value);
    case "var":
      return formatVarLatex(node.name);
    case "unary": {
      const inner = formatNode(node.arg);
      if (node.op === "+") return inner;
      if (node.arg.type === "binary" && opPrecedence(node.arg.op) <= 2) {
        return `-${wrapParens(inner)}`;
      }
      return `-${inner}`;
    }
    case "binary": {
      const { op, left, right } = node;
      if (op === "/") {
        return `\\frac{${formatNode(left)}}{${formatNode(right)}}`;
      }
      if (op === "^") {
        const rawBase = formatNode(left);
        const base = needsPowerBaseParens(left) ? wrapParens(rawBase) : rawBase;
        return `${base}^{${formatNode(right)}}`;
      }
      if (op === "*") {
        const leftWrapped = needsMulParens(left);
        const rightWrapped = needsMulParens(right);
        const leftLatex = leftWrapped ? wrapParens(formatNode(left)) : formatNode(left);
        const rightLatex = rightWrapped ? wrapParens(formatNode(right)) : formatNode(right);
        const sep = formatMulSeparator(left, right, rightWrapped);
        return `${leftLatex}${sep}${rightLatex}`;
      }
      const comp = COMPARISON_OPS[op];
      if (comp !== undefined) {
        return `${formatNode(left)} ${comp} ${formatNode(right)}`;
      }
      // + or -
      const leftLatex = left.type === "binary" && opPrecedence(left.op) < 2
        ? wrapParens(formatNode(left))
        : formatNode(left);
      const rightNeedsParens = op === "-"
        && (right.type === "unary" || (right.type === "binary" && opPrecedence(right.op) <= 2));
      const rightLatex = rightNeedsParens
        ? wrapParens(formatNode(right))
        : formatNode(right);
      return `${leftLatex} ${op} ${rightLatex}`;
    }
    case "call": {
      const { name, args } = node;
      const fmtArg = (idx: number): string => {
        const arg = args[idx];
        return arg !== undefined ? formatNode(arg) : "";
      };
      if (name === "sqrt" && args.length === 1) {
        return `\\sqrt{${fmtArg(0)}}`;
      }
      if (name === "cbrt" && args.length === 1) {
        return `\\sqrt[3]{${fmtArg(0)}}`;
      }
      if (name === "abs" && args.length === 1) {
        return `\\left|${fmtArg(0)}\\right|`;
      }
      if (name === "floor" && args.length === 1) {
        return `\\left\\lfloor ${fmtArg(0)}\\right\\rfloor`;
      }
      if (name === "ceil" && args.length === 1) {
        return `\\left\\lceil ${fmtArg(0)}\\right\\rceil`;
      }
      if (name === "pow" && args.length === 2) {
        const baseNode = args[0];
        if (baseNode === undefined) return "";
        const rawBase = formatNode(baseNode);
        const base = needsPowerBaseParens(baseNode) ? wrapParens(rawBase) : rawBase;
        return `${base}^{${fmtArg(1)}}`;
      }
      if (name === "exp" && args.length === 1) {
        const inner = fmtArg(0);
        return inner.length <= 24 ? `e^{${inner}}` : `\\exp${wrapParens(inner)}`;
      }
      if (name === "log10" && args.length === 1) {
        return `\\log_{10}${wrapParens(fmtArg(0))}`;
      }
      if (name === "log2" && args.length === 1) {
        return `\\log_{2}${wrapParens(fmtArg(0))}`;
      }
      if (name === "hypot" && args.length >= 1) {
        const terms = args.map((arg) => {
          const raw = formatNode(arg);
          const base = needsPowerBaseParens(arg) ? wrapParens(raw) : raw;
          return `${base}^{2}`;
        });
        return `\\sqrt{${terms.join(" + ")}}`;
      }
      if ((name === "if" || name === "select") && args.length === 3) {
        const condNode = args[0];
        if (condNode === undefined) return "";
        const isComparison = condNode.type === "binary" && COMPARISON_OPS[condNode.op] !== undefined;
        const condLatex = isComparison ? formatNode(condNode) : `${formatNode(condNode)} > 0`;
        return `\\begin{cases} ${fmtArg(1)}, & ${condLatex} \\\\ ${fmtArg(2)}, & \\text{otherwise} \\end{cases}`;
      }
      const argList = args.map((a) => formatNode(a)).join(", ");
      const inv = INVERSE_TRIG_FUNCS[name];
      if (inv !== undefined) {
        return `${inv}${wrapParens(argList)}`;
      }
      if (STANDARD_FUNCS.has(name)) {
        return `\\${name}${wrapParens(argList)}`;
      }
      return `\\operatorname{${escapeLatexText(name)}}${wrapParens(argList)}`;
    }
  }
}

export function exprToLatex(source: string): string {
  const trimmed = source.trim();
  if (trimmed.length === 0) return "";
  try {
    const tokens = tokenize(trimmed);
    const variables: string[] = [];
    const seen = new Set<string>();
    for (const token of tokens) {
      if (token.kind === "IDENT" && !Object.hasOwn(FUNCTIONS, token.text) && !seen.has(token.text)) {
        seen.add(token.text);
        variables.push(token.text);
      }
    }
    const ast = new Parser(tokens, { variables }).parse();
    return formatNode(ast);
  } catch {
    return fallbackLatexText(trimmed);
  }
}

function findTopLevelEquals(source: string): number {
  let depth = 0;
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === "(") {
      depth += 1;
    } else if (ch === ")") {
      depth = Math.max(0, depth - 1);
    } else if (ch === "=" && depth === 0) {
      const prev = source[i - 1];
      const next = source[i + 1];
      if (prev !== "!" && prev !== "<" && prev !== ">" && prev !== "=" && next !== "=") {
        return i;
      }
    }
  }
  return -1;
}

export function equationToLatex(source: string): string {
  const trimmed = source.trim();
  if (trimmed.length === 0) return "";
  const eqIndex = findTopLevelEquals(trimmed);
  if (eqIndex > 0 && eqIndex < trimmed.length - 1) {
    const lhs = trimmed.slice(0, eqIndex).trim();
    const rhs = trimmed.slice(eqIndex + 1).trim();
    return `${exprToLatex(lhs)} = ${exprToLatex(rhs)}`;
  }
  return exprToLatex(trimmed);
}

interface PiFraction {
  readonly num: number;
  readonly den: number;
}

const PI_DENOMINATORS = [1, 2, 3, 4, 6] as const;

function matchPiFraction(value: number): PiFraction | null {
  if (!Number.isFinite(value) || value === 0) return null;
  for (const den of PI_DENOMINATORS) {
    const rawK = (value * den) / Math.PI;
    const k = Math.round(rawK);
    if (k === 0 || Math.abs(k) > 12 * den) continue;
    const target = (k * Math.PI) / den;
    if (Math.abs(value - target) <= 1e-6) {
      const d = gcd(k, den);
      return { num: k / d, den: den / d };
    }
  }
  return null;
}

export function formatRangeBoundLatex(value: number): string {
  const piFrac = matchPiFraction(value);
  if (piFrac !== null) {
    const sign = piFrac.num < 0 ? "-" : "";
    const absNum = Math.abs(piFrac.num);
    const coeff = absNum === 1 ? "" : String(absNum);
    if (piFrac.den === 1) return `${sign}${coeff}\\pi`;
    return `${sign}\\frac{${coeff}\\pi}{${piFrac.den}}`;
  }
  return formatNumberLatex(value);
}

export function formatRangeBoundText(value: number): string {
  const piFrac = matchPiFraction(value);
  if (piFrac !== null) {
    const sign = piFrac.num < 0 ? "-" : "";
    const absNum = Math.abs(piFrac.num);
    const coeff = absNum === 1 ? "" : String(absNum);
    if (piFrac.den === 1) return `${sign}${coeff}π`;
    return `${sign}${coeff}π/${piFrac.den}`;
  }
  return cleanNumberText(value);
}

export function formatRangeLatex(axis: string, range: Range): string {
  return `${axis} \\in [${formatRangeBoundLatex(range.min)},\\, ${formatRangeBoundLatex(range.max)}]`;
}

export function formatRangeText(axis: string, range: Range): string {
  return `${axis} ∈ [${formatRangeBoundText(range.min)}, ${formatRangeBoundText(range.max)}]`;
}

export function buildPlot2DFormulaModel(spec: Plot2DSpec, maxVisible = 3): FormulaPopoverModel {
  const all: FormulaEntry[] = [];
  for (const curve of spec.curves) {
    const labelProp = curve.label !== undefined && curve.label.trim().length > 0
      ? { label: curve.label.trim() }
      : {};
    if (curve.type === "function") {
      all.push({
        latex: `y = ${exprToLatex(curve.y)}`,
        plainText: `y = ${curve.y}`,
        ...labelProp,
      });
    } else if (curve.type === "polar") {
      all.push({
        latex: `r = ${exprToLatex(curve.r)}`,
        plainText: `r = ${curve.r}`,
        ...labelProp,
      });
    } else if (curve.type === "implicit") {
      const raw = curve.expr.includes("=") ? curve.expr : `${curve.expr} = ${curve.iso ?? 0}`;
      all.push({
        latex: equationToLatex(raw),
        plainText: raw,
        ...labelProp,
      });
    } else {
      all.push({
        latex: `x(t) = ${exprToLatex(curve.x)},\\; y(t) = ${exprToLatex(curve.y)}`,
        plainText: `x(t) = ${curve.x}, y(t) = ${curve.y}`,
        ...labelProp,
      });
    }
  }

  if (spec.vectorField !== undefined) {
    all.push({
      latex: `\\mathbf{F}(x, y) = \\bigl(${exprToLatex(spec.vectorField.dx)},\\; ${exprToLatex(spec.vectorField.dy)}\\bigr)`,
      plainText: `F(x, y) = (${spec.vectorField.dx}, ${spec.vectorField.dy})`,
    });
  }

  const domainLatexParts = [formatRangeLatex("x", spec.x)];
  const domainTextParts = [formatRangeText("x", spec.x)];
  if (spec.y !== null) {
    domainLatexParts.push(formatRangeLatex("y", spec.y));
    domainTextParts.push(formatRangeText("y", spec.y));
  }

  const limit = Math.max(1, maxVisible);
  return {
    formulas: all.slice(0, limit),
    domainsLatex: all.length > 0 ? domainLatexParts.join(",\\quad ") : null,
    domainsText: all.length > 0 ? domainTextParts.join("；") : null,
    overflowCount: Math.max(0, all.length - limit),
  };
}

export function buildPlot3DFormulaModel(spec: Plot3DSpec, maxVisible = 3): FormulaPopoverModel {
  const all: FormulaEntry[] = [];
  for (const surface of spec.surfaces) {
    const labelProp = surface.label !== undefined && surface.label.trim().length > 0
      ? { label: surface.label.trim() }
      : {};
    if (surface.type === "explicit") {
      all.push({
        latex: `z = ${exprToLatex(surface.z)}`,
        plainText: `z = ${surface.z}`,
        ...labelProp,
      });
    } else if (surface.type === "implicit") {
      const raw = surface.expr.includes("=") ? surface.expr : `${surface.expr} = ${surface.iso ?? 0}`;
      all.push({
        latex: equationToLatex(raw),
        plainText: raw,
        ...labelProp,
      });
    } else {
      all.push({
        latex: `\\mathbf{r}(u, v) = \\bigl(${exprToLatex(surface.x)},\\; ${exprToLatex(surface.y)},\\; ${exprToLatex(surface.z)}\\bigr)`,
        plainText: `r(u, v) = (${surface.x}, ${surface.y}, ${surface.z})`,
        ...labelProp,
      });
    }
  }

  const domainLatexParts = [formatRangeLatex("x", spec.x), formatRangeLatex("y", spec.y)];
  const domainTextParts = [formatRangeText("x", spec.x), formatRangeText("y", spec.y)];
  if (spec.z !== null) {
    domainLatexParts.push(formatRangeLatex("z", spec.z));
    domainTextParts.push(formatRangeText("z", spec.z));
  }

  const limit = Math.max(1, maxVisible);
  return {
    formulas: all.slice(0, limit),
    domainsLatex: all.length > 0 ? domainLatexParts.join(",\\quad ") : null,
    domainsText: all.length > 0 ? domainTextParts.join("；") : null,
    overflowCount: Math.max(0, all.length - limit),
  };
}
