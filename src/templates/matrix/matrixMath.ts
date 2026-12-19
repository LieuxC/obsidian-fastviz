import { FastVizError } from "../../core/errors";
import type { Colormap } from "../../core/types";
import { sampleColormap } from "../../render/colormap";

export type MatrixCellValue = number | string;

export function isNumericGrid(grid: readonly (readonly MatrixCellValue[])[]): grid is number[][] {
  return grid.length > 0 && grid.every((row) => row.every((cell) => typeof cell === "number" && Number.isFinite(cell)));
}

export function multiplyMatrices(
  a: readonly (readonly number[])[],
  b: readonly (readonly number[])[],
): number[][] {
  const m = a.length;
  const kA = a[0]?.length ?? 0;
  const kB = b.length;
  const n = b[0]?.length ?? 0;
  if (m === 0 || kA === 0 || n === 0) {
    throw new FastVizError("CONFIG_INVALID", "参与乘法的矩阵不能为空。");
  }
  if (kA !== kB) {
    throw new FastVizError(
      "CONFIG_INVALID",
      `矩阵乘法维度不匹配：A 为 ${m}×${kA}，B 为 ${kB}×${n}（需要 A 的列数等于 B 的行数）。`,
    );
  }
  const out: number[][] = [];
  for (let i = 0; i < m; i += 1) {
    const row: number[] = [];
    for (let j = 0; j < n; j += 1) {
      let sum = 0;
      for (let k = 0; k < kA; k += 1) {
        sum += (a[i]?.[k] ?? 0) * (b[k]?.[j] ?? 0);
      }
      row.push(Math.abs(sum) < 1e-12 ? 0 : sum);
    }
    out.push(row);
  }
  return out;
}

export function addMatrices(
  a: readonly (readonly number[])[],
  b: readonly (readonly number[])[],
  sign: 1 | -1 = 1,
): number[][] {
  const m = a.length;
  const n = a[0]?.length ?? 0;
  if (m === 0 || n === 0 || b.length !== m || (b[0]?.length ?? 0) !== n) {
    throw new FastVizError(
      "CONFIG_INVALID",
      `矩阵${sign === 1 ? "加法" : "减法"}维度不匹配：A 为 ${m}×${n}，B 为 ${b.length}×${b[0]?.length ?? 0}。`,
    );
  }
  return a.map((row, i) =>
    row.map((val, j) => {
      const res = val + sign * (b[i]?.[j] ?? 0);
      return Math.abs(res) < 1e-12 ? 0 : res;
    }),
  );
}

export function formatCellValue(cell: MatrixCellValue, precision: number): string {
  if (typeof cell === "string") return cell;
  if (!Number.isFinite(cell)) return String(cell);
  const cleaned = Math.abs(cell) < 1e-11 ? 0 : cell;
  if (Number.isInteger(cleaned) && Math.abs(cleaned) < 1e9) {
    return String(cleaned);
  }
  const fixed = cleaned.toFixed(precision);
  return fixed.includes(".") ? fixed.replace(/\.?0+$/, "") : fixed;
}

export function formatDotProductExpansion(
  aRow: readonly MatrixCellValue[],
  bCol: readonly MatrixCellValue[],
  result: MatrixCellValue,
  precision: number,
): string {
  const len = Math.min(aRow.length, bCol.length);
  const terms: string[] = [];
  for (let k = 0; k < len; k += 1) {
    const aStr = formatCellValue(aRow[k]!, precision);
    const bStr = formatCellValue(bCol[k]!, precision);
    const aFmt = aStr.startsWith("-") ? `(${aStr})` : aStr;
    const bFmt = bStr.startsWith("-") ? `(${bStr})` : bStr;
    terms.push(`${aFmt}·${bFmt}`);
  }
  return `${terms.join(" + ")} = ${formatCellValue(result, precision)}`;
}

export function computeNumericRange(grid: readonly (readonly MatrixCellValue[])[]): { min: number; max: number } | null {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const row of grid) {
    for (const cell of row) {
      if (typeof cell === "number" && Number.isFinite(cell)) {
        if (cell < min) min = cell;
        if (cell > max) max = cell;
      }
    }
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return null;
  return { min, max };
}

function srgbChannelToLinear(c: number): number {
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function sampleHeatmapCellStyle(colormap: Colormap, t: number): { fill: string; text: string } {
  const buf = new Float32Array(3);
  const clamped = Math.min(1, Math.max(0, Number.isFinite(t) ? t : 0.5));
  sampleColormap(colormap, clamped, buf, 0);
  const r = buf[0] ?? 0;
  const g = buf[1] ?? 0;
  const b = buf[2] ?? 0;
  const hex = (v: number): string =>
    Math.min(255, Math.max(0, Math.round(v * 255)))
      .toString(16)
      .padStart(2, "0");
  const fill = `#${hex(r)}${hex(g)}${hex(b)}`;

  // WCAG relative luminance for automatic high-contrast text
  const luminance =
    0.2126 * srgbChannelToLinear(r) +
    0.7152 * srgbChannelToLinear(g) +
    0.0722 * srgbChannelToLinear(b);
  const text = luminance > 0.36 ? "#0f172a" : "#f8fafc";
  return { fill, text };
}
