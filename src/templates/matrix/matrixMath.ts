import { FastVizError } from "../../core/errors";
import { formatAxisTicks } from "../../core/math";
import type { Colormap } from "../../core/types";
import { sampleColormap } from "../../render/colormap";
import { pickAccessibleTextColor } from "../../render/theme";

export type MatrixCellValue = number | string;

export function isMissingOrNonNumericCell(val: MatrixCellValue): boolean {
  return typeof val !== "number" || !Number.isFinite(val);
}

/** Estimates monospace/UI visual width units, treating CJK/wide glyphs as 1.75× ASCII. */
export function measureTextWidthUnits(text: string): number {
  let units = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    units += code >= 0x2e80 ? 1.75 : 1;
  }
  return units;
}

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
      let absSum = 0;
      for (let k = 0; k < kA; k += 1) {
        const term = (a[i]?.[k] ?? 0) * (b[k]?.[j] ?? 0);
        sum += term;
        absSum += Math.abs(term);
      }
      const cleaned = absSum > 0 && Math.abs(sum) <= absSum * 1e-12 ? 0 : (Object.is(sum, -0) ? 0 : sum);
      row.push(cleaned);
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
      const rhs = b[i]?.[j] ?? 0;
      const res = val + sign * rhs;
      const scale = Math.abs(val) + Math.abs(rhs);
      if (scale > 0 && Math.abs(res) <= scale * 1e-12) return 0;
      return Object.is(res, -0) ? 0 : res;
    }),
  );
}

export interface MatrixCellMismatch {
  readonly row: number;
  readonly col: number;
  readonly expected: number;
  readonly actual: number;
}

export const MATRIX_RESULT_ABS_TOL = 1e-9;
export const MATRIX_RESULT_REL_TOL = 1e-6;

/** Compares a hand-filled numeric result matrix C against exact A op B cell-by-cell with abs+rel tolerance. */
export function findMatrixEquationMismatch(
  op: "*" | "+" | "-",
  a: readonly (readonly number[])[],
  b: readonly (readonly number[])[],
  c: readonly (readonly number[])[],
): MatrixCellMismatch | null {
  const expected = op === "*"
    ? multiplyMatrices(a, b)
    : addMatrices(a, b, op === "+" ? 1 : -1);
  for (let i = 0; i < expected.length; i += 1) {
    const expRow = expected[i];
    const actRow = c[i];
    for (let j = 0; j < expRow.length; j += 1) {
      const expVal = expRow[j];
      const actVal = actRow?.[j] ?? Number.NaN;
      const scale = Math.max(Math.abs(expVal), Math.abs(actVal));
      const tol = MATRIX_RESULT_ABS_TOL + MATRIX_RESULT_REL_TOL * scale;
      if (!Number.isFinite(actVal) || Math.abs(actVal - expVal) > tol) {
        return { row: i, col: j, expected: expVal, actual: actVal };
      }
    }
  }
  return null;
}

export function formatCellValue(cell: MatrixCellValue, precision: number): string {
  if (typeof cell === "string") return cell.length > 0 ? cell : "—";
  if (!Number.isFinite(cell)) return String(cell);
  if (cell === 0) return "0";
  const absVal = Math.abs(cell);
  const cutoff = 0.5 * Math.pow(10, -Math.max(0, precision));
  if (absVal < cutoff || absVal >= 1e9) {
    const sig = Math.max(2, Math.min(12, precision + 1));
    const raw = cell.toExponential(sig - 1);
    const match = /^(-?\d+)(?:\.(\d+))?e([+-]?\d+)$/i.exec(raw);
    if (match !== null) {
      const frac = (match[2] ?? "").replace(/0+$/, "");
      const mantissa = frac.length > 0 ? `${match[1]}.${frac}` : match[1];
      return `${mantissa}e${Number(match[3])}`;
    }
    return raw;
  }
  if (Number.isInteger(cell) && absVal < 1e9) {
    return String(cell);
  }
  const fixed = cell.toFixed(precision);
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
    const aStr = formatCellValue(aRow[k], precision);
    const bStr = formatCellValue(bCol[k], precision);
    const aFmt = aStr.startsWith("-") ? `(${aStr})` : aStr;
    const bFmt = bStr.startsWith("-") ? `(${bStr})` : bStr;
    terms.push(`${aFmt}·${bFmt}`);
  }
  return `${terms.join(" + ")} = ${formatCellValue(result, precision)}`;
}

export type HeatmapNormalization = "local" | "shared" | "symmetric";

export interface HeatmapDomain {
  readonly min: number;
  readonly max: number;
  readonly span: number;
  readonly isConstant: boolean;
}

export interface HeatmapScaleDescriptor {
  readonly blockId: string;
  readonly label: string;
  readonly colormap: Colormap;
  readonly normalization: HeatmapNormalization;
  readonly domain: HeatmapDomain | null;
  readonly minLabel: string | null;
  readonly maxLabel: string | null;
  readonly zeroFraction: number | null;
}

export interface HeatmapLegendGroup {
  readonly key: string;
  readonly labels: readonly string[];
  readonly blockIds: readonly string[];
  readonly colormap: Colormap;
  readonly normalization: HeatmapNormalization;
  readonly domain: HeatmapDomain | null;
  readonly minLabel: string | null;
  readonly maxLabel: string | null;
  readonly zeroFraction: number | null;
}

export function buildHeatmapDomain(min: number, max: number): HeatmapDomain {
  const span = max - min;
  const isConstant = !(span > 0) || !Number.isFinite(span);
  return { min, max, span: isConstant ? 0 : span, isConstant };
}

export function normalizeHeatmapValue(value: number, domain: HeatmapDomain): number {
  if (domain.isConstant || !(domain.span > 0)) return 0.5;
  return Math.min(1, Math.max(0, (value - domain.min) / domain.span));
}

function trimTrailingZeros(label: string): string {
  if (!label.includes(".") || /e/i.test(label)) return label;
  const trimmed = label.replace(/\.?0+$/, "");
  return trimmed === "" || trimmed === "-" ? "0" : trimmed;
}

export function formatHeatmapDomainLabels(
  domain: HeatmapDomain | null,
  precision: number,
): { minLabel: string | null; maxLabel: string | null } {
  if (domain === null) return { minLabel: null, maxLabel: null };
  if (domain.isConstant) {
    const single = formatCellValue(domain.min, precision);
    return { minLabel: single, maxLabel: single };
  }
  const formatted = formatAxisTicks([domain.min, domain.max], domain.span / 4, {
    allowAxisFactor: false,
  });
  const rawMin = formatted.labels[0] ?? formatCellValue(domain.min, precision);
  const rawMax = formatted.labels[1] ?? formatCellValue(domain.max, precision);
  const cleanMin = trimTrailingZeros(rawMin);
  const cleanMax = trimTrailingZeros(rawMax);
  return cleanMin !== cleanMax
    ? { minLabel: cleanMin, maxLabel: cleanMax }
    : { minLabel: rawMin, maxLabel: rawMax };
}

export function createHeatmapScaleDescriptor(params: {
  blockId: string;
  label: string;
  colormap: Colormap;
  normalization: HeatmapNormalization;
  domain: HeatmapDomain | null;
  precision: number;
  zeroFraction?: number | null;
}): HeatmapScaleDescriptor {
  const { minLabel, maxLabel } = formatHeatmapDomainLabels(params.domain, params.precision);
  return {
    blockId: params.blockId,
    label: params.label,
    colormap: params.colormap,
    normalization: params.normalization,
    domain: params.domain,
    minLabel,
    maxLabel,
    zeroFraction: params.zeroFraction ?? null,
  };
}

export function groupHeatmapLegends(
  descriptors: readonly HeatmapScaleDescriptor[],
): HeatmapLegendGroup[] {
  const groups: Array<{
    key: string;
    labels: string[];
    blockIds: string[];
    descriptor: HeatmapScaleDescriptor;
  }> = [];
  const byKey = new Map<string, number>();

  for (const desc of descriptors) {
    const domKey = desc.domain === null
      ? "empty"
      : `${desc.domain.min}:${desc.domain.max}:${desc.domain.isConstant ? "c" : "v"}`;
    const key = `${desc.colormap}|${desc.normalization}|${domKey}`;
    const existingIdx = byKey.get(key);
    if (existingIdx !== undefined) {
      groups[existingIdx].labels.push(desc.label);
      groups[existingIdx].blockIds.push(desc.blockId);
    } else {
      byKey.set(key, groups.length);
      groups.push({
        key,
        labels: [desc.label],
        blockIds: [desc.blockId],
        descriptor: desc,
      });
    }
  }

  return groups.map((g) => ({
    key: g.key,
    labels: g.labels,
    blockIds: g.blockIds,
    colormap: g.descriptor.colormap,
    normalization: g.descriptor.normalization,
    domain: g.descriptor.domain,
    minLabel: g.descriptor.minLabel,
    maxLabel: g.descriptor.maxLabel,
    zeroFraction: g.descriptor.zeroFraction,
  }));
}

export interface HeatmapScaleInput {
  readonly blockId: string;
  readonly label: string;
  readonly heatmap: boolean;
  readonly colormap: Colormap;
  readonly data: readonly (readonly MatrixCellValue[])[];
}

/**
 * Resolves per-block heatmap scale descriptors according to `mode`:
 * - `"local"` (default): independent min..max domain per heatmap block.
 * - `"shared"`: pooled min..max domain across blocks sharing the same colormap.
 * - `"symmetric"`: pooled [-M, M] zero-centered domain across blocks sharing the same colormap (constant 0 avoids /0).
 */
export function resolveHeatmapScales(
  inputs: readonly HeatmapScaleInput[],
  mode: HeatmapNormalization,
  precision: number,
): {
  scaleByBlockIndex: Array<HeatmapScaleDescriptor | null>;
  legendGroups: HeatmapLegendGroup[];
} {
  const rawRanges = inputs.map((item) => (item.heatmap ? computeNumericRange(item.data) : null));

  const pooledByColormap = new Map<Colormap, { min: number; max: number }>();
  if (mode === "shared" || mode === "symmetric") {
    inputs.forEach((item, idx) => {
      if (!item.heatmap) return;
      const r = rawRanges[idx];
      if (r === null) return;
      const existing = pooledByColormap.get(item.colormap);
      if (existing === undefined) {
        pooledByColormap.set(item.colormap, { min: r.min, max: r.max });
      } else {
        if (r.min < existing.min) existing.min = r.min;
        if (r.max > existing.max) existing.max = r.max;
      }
    });
  }

  const descriptors: HeatmapScaleDescriptor[] = [];
  const scaleByBlockIndex: Array<HeatmapScaleDescriptor | null> = inputs.map((item, idx) => {
    if (!item.heatmap) return null;
    const raw = rawRanges[idx];
    let domain: HeatmapDomain | null = null;
    let zeroFraction: number | null = null;

    if (raw !== null) {
      if (mode === "local") {
        domain = buildHeatmapDomain(raw.min, raw.max);
      } else if (mode === "shared") {
        const pooled = pooledByColormap.get(item.colormap) ?? raw;
        domain = buildHeatmapDomain(pooled.min, pooled.max);
      } else {
        const pooled = pooledByColormap.get(item.colormap) ?? raw;
        const maxAbs = Math.max(Math.abs(pooled.min), Math.abs(pooled.max));
        domain = maxAbs === 0 ? buildHeatmapDomain(0, 0) : buildHeatmapDomain(-maxAbs, maxAbs);
        zeroFraction = 0.5;
      }
    }

    const desc = createHeatmapScaleDescriptor({
      blockId: item.blockId,
      label: item.label,
      colormap: item.colormap,
      normalization: mode,
      domain,
      precision,
      zeroFraction,
    });
    descriptors.push(desc);
    return desc;
  });

  return {
    scaleByBlockIndex,
    legendGroups: groupHeatmapLegends(descriptors),
  };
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

  const picked = pickAccessibleTextColor(fill, { minRatio: 4.5 });
  return { fill, text: picked?.color ?? "#0f172a" };
}
