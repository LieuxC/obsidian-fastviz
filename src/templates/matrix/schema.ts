import { FastVizError } from "../../core/errors";
import { COLORMAPS, PLOT_STYLES, type Colormap, type PlotStyle } from "../../core/types";
import type { TemplateLoadContext } from "../index";
import { composeMat2, type Mat2 } from "./eigen2d";
import {
  addMatrices,
  findMatrixEquationMismatch,
  isNumericGrid,
  multiplyMatrices,
  type HeatmapNormalization,
  type MatrixCellValue,
} from "./matrixMath";

export type MatrixMode = "matrix" | "transform";
export type MatrixBrackets = "square" | "round" | "det" | "norm" | "none";
export type MatrixEquationOp = "*" | "+" | "-";

export interface MatrixBlockSpec {
  id: string;
  label: string | null;
  data: MatrixCellValue[][];
  rows: number;
  cols: number;
  brackets: MatrixBrackets;
  rowSplits: number[];
  colSplits: number[];
  rowLabels: string[] | null;
  colLabels: string[] | null;
  heatmap: boolean;
  colormap?: Colormap;
}

export type MatrixEquationResultSource = "computed" | "manual-verified" | "manual-symbolic";

export interface MatrixEquationSpec {
  op: MatrixEquationOp;
  leftIndex: number;
  rightIndex: number;
  resultIndex: number;
  resultSource?: MatrixEquationResultSource;
}

export interface MatrixViewSpec {
  mode: "matrix";
  title: string | null;
  subtitle: string | null;
  style?: PlotStyle;
  height?: number;
  colormap?: Colormap;
  heatmapScale: HeatmapNormalization;
  precision: number;
  showValues: boolean;
  matrices: MatrixBlockSpec[];
  equation: MatrixEquationSpec | null;
}

export interface TransformVectorSpec {
  x: number;
  y: number;
  label: string | null;
  color?: string;
}

export interface TransformPresetSpec {
  label: string;
  matrix: Mat2;
}

export interface Transform2DSpec {
  mode: "transform";
  title: string | null;
  subtitle: string | null;
  style?: PlotStyle;
  height?: number;
  /** Final composed 2x2 transformation matrix M. */
  matrix: Mat2;
  /** Optional factor matrices [M1, M2, ...] whose composition is M = Mk...M1. */
  factors: Mat2[];
  vectors: TransformVectorSpec[];
  showUnitCircle: boolean;
  showEigenvectors: boolean;
  initialT: number;
  range: number | null;
  presets: TransformPresetSpec[];
}

export type MatrixTemplateSpec = MatrixViewSpec | Transform2DSpec;

export const DEFAULT_TRANSFORM_PRESETS: readonly TransformPresetSpec[] = [
  { label: "Shear", matrix: [[1, 1], [0, 1]] },
  { label: "Rot 60°", matrix: [[0.5, -0.8660254], [0.8660254, 0.5]] },
  { label: "Reflect", matrix: [[1, 0], [0, -1]] },
  { label: "Project", matrix: [[0.5, 0.5], [0.5, 0.5]] },
  { label: "Stretch", matrix: [[2, 1], [1, 2]] },
];

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseStyle(raw: unknown): PlotStyle | undefined {
  if (typeof raw !== "string") return undefined;
  const s = raw.trim().toLowerCase();
  return (PLOT_STYLES as readonly string[]).includes(s) ? (s as PlotStyle) : undefined;
}

function parseColormap(raw: unknown): Colormap | undefined {
  if (typeof raw !== "string") return undefined;
  const s = raw.trim().toLowerCase();
  return (COLORMAPS as readonly string[]).includes(s) ? (s as Colormap) : undefined;
}

function parseHeatmapScale(raw: unknown): HeatmapNormalization {
  if (raw === undefined || raw === null) return "local";
  if (typeof raw !== "string") {
    throw new FastVizError(
      "CONFIG_INVALID",
      "heatmapScale 必须是字符串，仅支持 local、shared 或 symmetric。",
      { field: "heatmapScale" },
    );
  }
  const s = raw.trim().toLowerCase();
  if (s === "local" || s === "shared" || s === "symmetric") return s;
  throw new FastVizError(
    "CONFIG_INVALID",
    `不支持的 heatmapScale 值「${raw.trim() || "(空)"}」：仅支持 local、shared 或 symmetric。`,
    { field: "heatmapScale" },
  );
}

function parseBrackets(raw: unknown, fallback: MatrixBrackets): MatrixBrackets {
  if (typeof raw !== "string") return fallback;
  const s = raw.trim().toLowerCase();
  if (s === "square" || s === "[]" || s === "bracket") return "square";
  if (s === "round" || s === "()" || s === "paren") return "round";
  if (s === "det" || s === "|" || s === "||" || s === "bar") return "det";
  if (s === "norm" || s === "double") return "norm";
  if (s === "none" || s === "plain") return "none";
  return fallback;
}

function parseOptionalHeight(raw: unknown): number | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "number" || !Number.isFinite(raw) || !Number.isInteger(raw)) {
    throw new FastVizError("CONFIG_INVALID", "height 必须是有限整数。");
  }
  if (raw < 120 || raw > 2400) {
    throw new FastVizError("CONFIG_LIMIT", "height 必须在 120 到 2400 像素之间。");
  }
  return raw;
}

function parseOptionalString(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function isUnknownArray(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

function parseCellToken(raw: unknown): MatrixCellValue {
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (raw === null || raw === undefined) return "";
  let rawText: string;
  if (typeof raw === "string") {
    rawText = raw;
  } else if (typeof raw === "boolean" || typeof raw === "bigint") {
    rawText = String(raw);
  } else {
    try {
      rawText = JSON.stringify(raw) ?? "";
    } catch {
      rawText = "";
    }
  }
  const str = rawText.trim();
  if (str.length === 0) return "";
  if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(str)) {
    const n = Number(str);
    if (Number.isFinite(n)) return n;
  }
  return str;
}

export function parseGridFromText(text: string): {
  data: MatrixCellValue[][];
  rowSplits: number[];
  colSplits: number[];
} {
  const lines = text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"));

  const rows: MatrixCellValue[][] = [];
  const rowSplits: number[] = [];
  const colSplitSet = new Set<number>();

  for (const line of lines) {
    if (/^[-─=]+$/.test(line)) {
      if (rows.length > 0) rowSplits.push(rows.length);
      continue;
    }
    // Strip optional outer brackets `[...]` on each row
    const cleanedLine = line.replace(/^\[/, "").replace(/\]\s*,?$/, "").trim();
    if (cleanedLine.length === 0) continue;

    // Detect `|` block column separator
    if (cleanedLine.includes("|")) {
      const blocks = cleanedLine.split("|");
      const rowCells: MatrixCellValue[] = [];
      blocks.forEach((blk, idx) => {
        const tokens = blk.trim().split(/[\s,;]+/).filter((t) => t.length > 0);
        for (const token of tokens) {
          rowCells.push(parseCellToken(token));
        }
        if (idx < blocks.length - 1 && rowCells.length > 0) {
          colSplitSet.add(rowCells.length);
        }
      });
      if (rowCells.length > 0) rows.push(rowCells);
      continue;
    }

    const tokens = cleanedLine.split(/[\s,;]+/).filter((t) => t.length > 0);
    if (tokens.length > 0) {
      rows.push(tokens.map((t) => parseCellToken(t)));
    }
  }

  if (rows.length === 0) {
    throw new FastVizError("CONFIG_INVALID", "矩阵内容不能为空。");
  }
  const cols = rows[0].length;
  if (cols === 0 || rows.some((r) => r.length !== cols)) {
    throw new FastVizError("CONFIG_INVALID", "矩阵每一行的列数必须一致。");
  }
  if (rows.length > 24 || cols > 24) {
    throw new FastVizError("CONFIG_LIMIT", "矩阵最大支持 24×24 维度。");
  }

  return {
    data: rows,
    rowSplits: rowSplits.filter((s) => s > 0 && s < rows.length),
    colSplits: [...colSplitSet].filter((s) => s > 0 && s < cols).sort((a, b) => a - b),
  };
}

function parseGridFromUnknown(raw: unknown): {
  data: MatrixCellValue[][];
  rowSplits: number[];
  colSplits: number[];
} {
  if (typeof raw === "string") {
    return parseGridFromText(raw);
  }
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new FastVizError("CONFIG_INVALID", "矩阵 data 必须是非空二维数组或文本行。");
  }

  // Handle 1D array of numbers as 1xN row vector
  if (!Array.isArray(raw[0])) {
    const row = raw.map((item) => parseCellToken(item));
    return { data: [row], rowSplits: [], colSplits: [] };
  }

  const rows: MatrixCellValue[][] = [];
  for (const r of raw) {
    if (!Array.isArray(r) || r.length === 0) {
      throw new FastVizError("CONFIG_INVALID", "矩阵每一行必须是非空数组。");
    }
    rows.push(r.map((cell) => parseCellToken(cell)));
  }
  const cols = rows[0].length;
  if (rows.some((r) => r.length !== cols)) {
    throw new FastVizError("CONFIG_INVALID", "矩阵每一行的列数必须一致。");
  }
  if (rows.length > 24 || cols > 24) {
    throw new FastVizError("CONFIG_LIMIT", "矩阵最大支持 24×24 维度。");
  }
  return { data: rows, rowSplits: [], colSplits: [] };
}

function parseSplits(raw: unknown, limit: number): number[] {
  if (typeof raw === "number" && Number.isInteger(raw) && raw > 0 && raw < limit) {
    return [raw];
  }
  if (!Array.isArray(raw)) return [];
  const valid = new Set<number>();
  for (const item of raw) {
    const n = Number(item);
    if (Number.isInteger(n) && n > 0 && n < limit) {
      valid.add(n);
    }
  }
  return [...valid].sort((a, b) => a - b);
}

function parseLabelList(raw: unknown): string[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  return raw.map((item) => String(item ?? ""));
}

function parseMat2FromUnknown(raw: unknown): Mat2 {
  let rows: MatrixCellValue[][];
  if (typeof raw === "string") {
    rows = parseGridFromText(raw).data;
  } else if (Array.isArray(raw)) {
    if (raw.length === 4 && !Array.isArray(raw[0])) {
      const nums = raw.map((x) => Number(x));
      if (nums.some((n) => !Number.isFinite(n))) {
        throw new FastVizError("CONFIG_INVALID", "2×2 变换矩阵的所有元素必须是有限数值。");
      }
      return [
        [nums[0], nums[1]],
        [nums[2], nums[3]],
      ];
    }
    rows = parseGridFromUnknown(raw).data;
  } else {
    throw new FastVizError("CONFIG_INVALID", "transform 模式需要一个 2×2 数值矩阵。");
  }

  if (rows.length !== 2 || rows[0]?.length !== 2 || rows[1]?.length !== 2) {
    throw new FastVizError("CONFIG_INVALID", `transform 模式仅支持 2×2 矩阵，当前为 ${rows.length}×${rows[0]?.length ?? 0}。`);
  }
  const a = Number(rows[0][0]);
  const b = Number(rows[0][1]);
  const c = Number(rows[1][0]);
  const d = Number(rows[1][1]);
  if (![a, b, c, d].every((v) => Number.isFinite(v))) {
    throw new FastVizError("CONFIG_INVALID", "2×2 变换矩阵的所有元素必须是有限数值。");
  }
  return [
    [a, b],
    [c, d],
  ];
}

function inferMatrixMode(ctx: TemplateLoadContext): MatrixMode {
  const yaml = ctx.parsedYaml;
  if (yaml !== null && typeof yaml.mode === "string") {
    const m = yaml.mode.trim().toLowerCase();
    if (m === "transform" || m === "transform2d" || m === "linear-transform" || m === "eigen") {
      return "transform";
    }
    if (m === "matrix" || m === "heatmap" || m === "attention" || m === "equation") {
      return "matrix";
    }
  }
  if (ctx.directive === "transform") return "transform";
  if (yaml !== null) {
    if (
      yaml.factors !== undefined ||
      yaml.showUnitCircle !== undefined ||
      yaml.showEigenvectors !== undefined ||
      yaml.initialT !== undefined ||
      yaml.vectors !== undefined
    ) {
      return "transform";
    }
  }
  return "matrix";
}

function parseTransformSpec(ctx: TemplateLoadContext): Transform2DSpec {
  const yaml = ctx.parsedYaml;
  const factors: Mat2[] = [];

  if (yaml !== null && yaml.factors !== undefined) {
    if (!isUnknownArray(yaml.factors) || yaml.factors.length === 0) {
      throw new FastVizError("CONFIG_INVALID", "factors 必须是非空 2×2 矩阵数组。");
    }
    for (const item of yaml.factors) {
      const rawMat = isPlainRecord(item) ? (item.matrix ?? item.data) : item;
      factors.push(parseMat2FromUnknown(rawMat));
    }
  } else if (yaml !== null && isUnknownArray(yaml.matrices) && yaml.matrices.length > 0) {
    for (const item of yaml.matrices) {
      const rawMat = isPlainRecord(item) ? (item.matrix ?? item.data) : item;
      factors.push(parseMat2FromUnknown(rawMat));
    }
  } else if (yaml !== null && (yaml.matrix !== undefined || yaml.data !== undefined)) {
    factors.push(parseMat2FromUnknown(yaml.matrix ?? yaml.data));
  } else if (yaml === null && ctx.bodySource.trim().length > 0) {
    factors.push(parseMat2FromUnknown(ctx.bodySource));
  } else {
    factors.push([
      [2, 1],
      [1, 2],
    ]);
  }

  const matrix = composeMat2(factors);

  const vectors: TransformVectorSpec[] = [];
  if (yaml !== null && Array.isArray(yaml.vectors)) {
    for (const rawVec of yaml.vectors) {
      if (Array.isArray(rawVec) && rawVec.length >= 2) {
        const x = Number(rawVec[0]);
        const y = Number(rawVec[1]);
        if (Number.isFinite(x) && Number.isFinite(y)) {
          vectors.push({ x, y, label: null });
        }
      } else if (isPlainRecord(rawVec)) {
        const x = Number(rawVec.x);
        const y = Number(rawVec.y);
        if (Number.isFinite(x) && Number.isFinite(y)) {
          vectors.push({
            x,
            y,
            label: parseOptionalString(rawVec.label),
            color: typeof rawVec.color === "string" ? rawVec.color.trim() : undefined,
          });
        }
      }
    }
  }

  let initialT = 1;
  if (yaml !== null && typeof yaml.initialT === "number" && Number.isFinite(yaml.initialT)) {
    initialT = Math.min(1, Math.max(0, yaml.initialT));
  }

  let range: number | null = null;
  if (yaml !== null && typeof yaml.range === "number" && Number.isFinite(yaml.range) && yaml.range > 0) {
    range = Math.min(50, Math.max(1, yaml.range));
  }

  let presets: TransformPresetSpec[] = [...DEFAULT_TRANSFORM_PRESETS];
  if (yaml !== null && yaml.presets === false) {
    presets = [];
  } else if (yaml !== null && Array.isArray(yaml.presets)) {
    presets = [];
    for (const item of yaml.presets) {
      if (isPlainRecord(item) && typeof item.label === "string" && item.matrix !== undefined) {
        presets.push({
          label: item.label.trim(),
          matrix: parseMat2FromUnknown(item.matrix),
        });
      }
    }
  }

  return {
    mode: "transform",
    title: yaml !== null ? parseOptionalString(yaml.title) : null,
    subtitle: yaml !== null ? parseOptionalString(yaml.subtitle) : null,
    style: yaml !== null ? parseStyle(yaml.style) : undefined,
    height: yaml !== null ? parseOptionalHeight(yaml.height) : undefined,
    matrix,
    factors,
    vectors,
    showUnitCircle: yaml !== null && yaml.showUnitCircle === false ? false : true,
    showEigenvectors: yaml !== null && yaml.showEigenvectors === false ? false : true,
    initialT,
    range,
    presets,
  };
}

function buildMatrixBlock(
  id: string,
  rawData: unknown,
  opts: {
    label?: string | null;
    brackets?: unknown;
    rowSplits?: unknown;
    colSplits?: unknown;
    rowLabels?: unknown;
    colLabels?: unknown;
    heatmap?: boolean;
    colormap?: Colormap;
  },
): MatrixBlockSpec {
  const parsed = parseGridFromUnknown(rawData);
  const rows = parsed.data.length;
  const cols = parsed.data[0]?.length ?? 0;
  const heatmap = opts.heatmap === true;
  const defaultBrackets: MatrixBrackets = heatmap ? "none" : "square";
  const rowSplits = opts.rowSplits !== undefined ? parseSplits(opts.rowSplits, rows) : parsed.rowSplits;
  const colSplits = opts.colSplits !== undefined ? parseSplits(opts.colSplits, cols) : parsed.colSplits;

  return {
    id,
    label: opts.label ?? null,
    data: parsed.data,
    rows,
    cols,
    brackets: parseBrackets(opts.brackets, defaultBrackets),
    rowSplits,
    colSplits,
    rowLabels: parseLabelList(opts.rowLabels),
    colLabels: parseLabelList(opts.colLabels),
    heatmap,
    colormap: opts.colormap,
  };
}

function normalizeOp(raw: unknown, field = "op"): MatrixEquationOp {
  if (raw === undefined || raw === null) return "*";
  if (typeof raw !== "string") {
    throw new FastVizError(
      "CONFIG_INVALID",
      `矩阵运算符字段 ${field} 必须是字符串（支持 *、+、-）。`,
      { field },
    );
  }
  const s = raw.trim().toLowerCase();
  if (s === "+" || s === "add" || s === "plus") return "+";
  if (s === "-" || s === "−" || s === "sub" || s === "minus") return "-";
  if (s === "*" || s === "×" || s === "·" || s === "mul" || s === "multiply" || s === "times" || s === "matmul") {
    return "*";
  }
  throw new FastVizError(
    "CONFIG_INVALID",
    `不支持的矩阵运算符「${raw.trim() || "(空)"}」：仅支持乘法 (* / × / mul)、加法 (+ / add) 与减法 (- / sub)。`,
    { field },
  );
}

function validateEquationShapes(
  op: MatrixEquationOp,
  left: MatrixBlockSpec,
  right: MatrixBlockSpec,
): { expectedRows: number; expectedCols: number } {
  if (op === "*") {
    if (left.cols !== right.rows) {
      throw new FastVizError(
        "CONFIG_INVALID",
        `矩阵乘法维度不匹配：A 为 ${left.rows}×${left.cols}，B 为 ${right.rows}×${right.cols}（需要 A 的列数等于 B 的行数）。`,
        { field: "equation" },
      );
    }
    return { expectedRows: left.rows, expectedCols: right.cols };
  }
  if (left.rows !== right.rows || left.cols !== right.cols) {
    throw new FastVizError(
      "CONFIG_INVALID",
      `矩阵${op === "+" ? "加法" : "减法"}维度不匹配：A 为 ${left.rows}×${left.cols}，B 为 ${right.rows}×${right.cols}（需要形状相同）。`,
      { field: "equation" },
    );
  }
  return { expectedRows: left.rows, expectedCols: left.cols };
}

function parseMatrixViewSpec(ctx: TemplateLoadContext): MatrixViewSpec {
  const yaml = ctx.parsedYaml;
  const globalHeatmap = yaml !== null && yaml.heatmap === true;
  const globalColormap = yaml !== null ? parseColormap(yaml.colormap) : undefined;
  const heatmapScale = yaml !== null ? parseHeatmapScale(yaml.heatmapScale) : "local";
  const globalBrackets = yaml !== null ? yaml.brackets : undefined;
  const precision =
    yaml !== null && typeof yaml.precision === "number" && Number.isInteger(yaml.precision)
      ? Math.min(6, Math.max(0, yaml.precision))
      : 2;
  const showValues = yaml !== null && yaml.showValues === false ? false : true;

  // Equation mode: YAML `equation` or top-level `A` and `B`
  if (yaml !== null && (yaml.equation !== undefined || (yaml.A !== undefined && yaml.B !== undefined))) {
    const namedMap = new Map<string, MatrixBlockSpec>();
    if (isPlainRecord(yaml.matrices)) {
      for (const [key, val] of Object.entries(yaml.matrices)) {
        const raw = isPlainRecord(val) ? (val.data ?? val.matrix) : val;
        namedMap.set(
          key,
          buildMatrixBlock(key, raw, {
            label: isPlainRecord(val) ? parseOptionalString(val.label) ?? key : key,
            brackets: isPlainRecord(val) ? (val.brackets ?? globalBrackets) : globalBrackets,
            heatmap: isPlainRecord(val) && typeof val.heatmap === "boolean" ? val.heatmap : globalHeatmap,
            colormap: isPlainRecord(val) ? (parseColormap(val.colormap) ?? globalColormap) : globalColormap,
          }),
        );
      }
    }

    const resolveOperand = (raw: unknown, fallbackId: string, fallbackLabel: string | null): MatrixBlockSpec => {
      if (typeof raw === "string" && namedMap.has(raw.trim())) {
        return namedMap.get(raw.trim())!;
      }
      if (isPlainRecord(raw) && (raw.data !== undefined || raw.matrix !== undefined)) {
        return buildMatrixBlock(fallbackId, raw.data ?? raw.matrix, {
          label: parseOptionalString(raw.label) ?? fallbackLabel,
          brackets: raw.brackets ?? globalBrackets,
          rowSplits: raw.rowSplits,
          colSplits: raw.colSplits,
          rowLabels: raw.rowLabels,
          colLabels: raw.colLabels,
          heatmap: typeof raw.heatmap === "boolean" ? raw.heatmap : globalHeatmap,
          colormap: parseColormap(raw.colormap) ?? globalColormap,
        });
      }
      return buildMatrixBlock(fallbackId, raw, {
        label: fallbackLabel,
        brackets: globalBrackets,
        heatmap: globalHeatmap,
        colormap: globalColormap,
      });
    };

    let rawA: unknown;
    let rawB: unknown;
    let rawC: unknown;
    let op: MatrixEquationOp;
    let labelA: string | null = "A";
    let labelB: string | null = "B";
    let labelC: string | null = "C";

    if (Array.isArray(yaml.equation)) {
      // [A, "*", B] or [A, "*", B, "=", C]
      const eq = yaml.equation;
      if (eq.length < 3) {
        throw new FastVizError("CONFIG_INVALID", "equation 数组至少需要 3 项，例如 [A, '*', B]。");
      }
      rawA = eq[0];
      op = normalizeOp(eq[1], "equation[1]");
      rawB = eq[2];
      if (eq.length >= 5 && eq[3] === "=") {
        rawC = eq[4];
      } else if (eq.length === 4 && eq[3] !== "=") {
        rawC = eq[3];
      }
      if (typeof rawA === "string" && namedMap.has(rawA.trim())) labelA = rawA.trim();
      if (typeof rawB === "string" && namedMap.has(rawB.trim())) labelB = rawB.trim();
      if (typeof rawC === "string" && namedMap.has(rawC.trim())) labelC = rawC.trim();
    } else if (isPlainRecord(yaml.equation)) {
      const eq = yaml.equation;
      rawA = eq.A ?? eq.a ?? eq.left;
      rawB = eq.B ?? eq.b ?? eq.right;
      rawC = eq.C ?? eq.c ?? eq.result;
      const rawOp = eq.op !== undefined ? eq.op : eq.operator;
      const opField = eq.op !== undefined ? "equation.op" : "equation.operator";
      op = normalizeOp(rawOp, opField);
      labelA = parseOptionalString(eq.labelA) ?? "A";
      labelB = parseOptionalString(eq.labelB) ?? "B";
      labelC = parseOptionalString(eq.labelC) ?? (op === "*" ? "A·B" : (op === "+" ? "A+B" : "A−B"));
    } else {
      rawA = yaml.A;
      rawB = yaml.B;
      rawC = yaml.C;
      const rawOp = yaml.op !== undefined ? yaml.op : yaml.operator;
      const opField = yaml.op !== undefined ? "op" : "operator";
      op = normalizeOp(rawOp, opField);
      labelA = parseOptionalString(yaml.labelA) ?? "A";
      labelB = parseOptionalString(yaml.labelB) ?? "B";
      labelC = parseOptionalString(yaml.labelC) ?? (op === "*" ? "C = A·B" : `C = A ${op} B`);
    }

    const leftBlock = resolveOperand(rawA, "A", labelA);
    const rightBlock = resolveOperand(rawB, "B", labelB);
    const { expectedRows, expectedCols } = validateEquationShapes(op, leftBlock, rightBlock);

    let resultBlock: MatrixBlockSpec;
    let resultSource: MatrixEquationResultSource;
    if (rawC !== undefined && rawC !== null) {
      resultBlock = resolveOperand(rawC, "C", labelC);
      if (resultBlock.rows !== expectedRows || resultBlock.cols !== expectedCols) {
        throw new FastVizError(
          "CONFIG_INVALID",
          `手填结果矩阵 C 形状不匹配：期望 ${expectedRows}×${expectedCols}，实际为 ${resultBlock.rows}×${resultBlock.cols}。`,
          { field: "C" },
        );
      }
      if (
        isNumericGrid(leftBlock.data)
        && isNumericGrid(rightBlock.data)
        && isNumericGrid(resultBlock.data)
      ) {
        const mismatch = findMatrixEquationMismatch(op, leftBlock.data, rightBlock.data, resultBlock.data);
        if (mismatch !== null) {
          throw new FastVizError(
            "CONFIG_INVALID",
            `手填结果矩阵 C 第 ${mismatch.row + 1} 行第 ${mismatch.col + 1} 列（C[${mismatch.row + 1}, ${mismatch.col + 1}]）数值冲突：按运算结果应为 ${mismatch.expected}，手填为 ${mismatch.actual}。`,
            { field: "C" },
          );
        }
        resultSource = "manual-verified";
      } else {
        resultSource = "manual-symbolic";
      }
    } else {
      if (!isNumericGrid(leftBlock.data) || !isNumericGrid(rightBlock.data)) {
        throw new FastVizError(
          "CONFIG_INVALID",
          "省略结果矩阵 C 时，A 和 B 必须为纯数值矩阵以自动求值；若为符号教学示意，请显式提供结果矩阵 C。",
          { field: "C" },
        );
      }
      const computed = op === "*"
        ? multiplyMatrices(leftBlock.data, rightBlock.data)
        : addMatrices(leftBlock.data, rightBlock.data, op === "+" ? 1 : -1);
      resultBlock = buildMatrixBlock("C", computed, {
        label: labelC,
        brackets: globalBrackets,
        rowLabels: yaml.rowLabels ?? leftBlock.rowLabels,
        colLabels: yaml.colLabels ?? rightBlock.colLabels,
        heatmap: globalHeatmap,
        colormap: globalColormap,
      });
      resultSource = "computed";
    }

    return {
      mode: "matrix",
      title: parseOptionalString(yaml.title),
      subtitle: parseOptionalString(yaml.subtitle),
      style: parseStyle(yaml.style),
      height: parseOptionalHeight(yaml.height),
      colormap: globalColormap,
      heatmapScale,
      precision,
      showValues,
      matrices: [leftBlock, rightBlock, resultBlock],
      equation: {
        op,
        leftIndex: 0,
        rightIndex: 1,
        resultIndex: 2,
        ...(resultSource !== "computed" ? { resultSource } : {}),
      },
    };
  }

  // Multiple matrices array
  if (yaml !== null && Array.isArray(yaml.matrices) && yaml.matrices.length > 0) {
    const blocks: MatrixBlockSpec[] = yaml.matrices.map((item, idx) => {
      if (isPlainRecord(item)) {
        return buildMatrixBlock(`M${idx + 1}`, item.data ?? item.matrix, {
          label: parseOptionalString(item.label),
          brackets: item.brackets ?? globalBrackets,
          rowSplits: item.rowSplits,
          colSplits: item.colSplits,
          rowLabels: item.rowLabels,
          colLabels: item.colLabels,
          heatmap: typeof item.heatmap === "boolean" ? item.heatmap : globalHeatmap,
          colormap: parseColormap(item.colormap) ?? globalColormap,
        });
      }
      return buildMatrixBlock(`M${idx + 1}`, item, {
        brackets: globalBrackets,
        heatmap: globalHeatmap,
        colormap: globalColormap,
      });
    });
    return {
      mode: "matrix",
      title: parseOptionalString(yaml.title),
      subtitle: parseOptionalString(yaml.subtitle),
      style: parseStyle(yaml.style),
      height: parseOptionalHeight(yaml.height),
      colormap: globalColormap,
      heatmapScale,
      precision,
      showValues,
      matrices: blocks,
      equation: null,
    };
  }

  // Single matrix from YAML `data`/`matrix` or L1 raw text
  const rawSourceData = yaml !== null && (yaml.data !== undefined || yaml.matrix !== undefined)
    ? (yaml.data ?? yaml.matrix)
    : ctx.bodySource;

  const single = buildMatrixBlock("M", rawSourceData, {
    label: yaml !== null ? parseOptionalString(yaml.label) : null,
    brackets: globalBrackets,
    rowSplits: yaml !== null ? yaml.rowSplits : undefined,
    colSplits: yaml !== null ? yaml.colSplits : undefined,
    rowLabels: yaml !== null ? yaml.rowLabels : undefined,
    colLabels: yaml !== null ? yaml.colLabels : undefined,
    heatmap: globalHeatmap,
    colormap: globalColormap,
  });

  return {
    mode: "matrix",
    title: yaml !== null ? parseOptionalString(yaml.title) : null,
    subtitle: yaml !== null ? parseOptionalString(yaml.subtitle) : null,
    style: yaml !== null ? parseStyle(yaml.style) : undefined,
    height: yaml !== null ? parseOptionalHeight(yaml.height) : undefined,
    colormap: globalColormap,
    heatmapScale,
    precision,
    showValues,
    matrices: [single],
    equation: null,
  };
}

export function parseMatrixSpec(ctx: TemplateLoadContext): MatrixTemplateSpec {
  const mode = inferMatrixMode(ctx);
  if (mode === "transform") {
    return parseTransformSpec(ctx);
  }
  return parseMatrixViewSpec(ctx);
}
