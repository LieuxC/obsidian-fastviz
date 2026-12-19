import { FastVizError } from "../errors";
import type { CompiledExpression } from "../expr";
import { LIMITS } from "./limits";
import type {
  Range,
  VectorField2DData,
  VectorFieldArrow2D,
  VectorFieldStreamline2D,
} from "../types";

const STREAMLINE_STEP_NORM = 0.015;
const STREAMLINE_MAX_STEPS = 240;
const OCCUPANCY_GRID_RES = 28;
const AUTO_SEED_GRID = 5;

function assertRange(range: Range, label: string): void {
  if (!Number.isFinite(range.min) || !Number.isFinite(range.max) || !(range.min < range.max)) {
    throw new FastVizError("CONFIG_INVALID", `${label}必须是有限且递增的范围。`);
  }
}

export interface VectorFieldSampleOptions {
  density?: number;
  streamlines?: boolean;
  seeds?: ReadonlyArray<readonly [number, number]>;
  userSeeds?: ReadonlyArray<readonly [number, number]>;
}

/**
 * 采样 2D 向量场方向网格与可选 RK4 双向相图积分流线。
 * - 自动流线使用占格网格防止视觉重叠；
 * - 配置 seeds 与交互 Shift+Click userSeeds 始终追踪完整相轨迹。
 */
export function sampleVectorField2D(
  dxExpr: CompiledExpression,
  dyExpr: CompiledExpression,
  xRange: Range,
  yRange: Range,
  paramValues: number[],
  options: VectorFieldSampleOptions = {},
): VectorField2DData {
  assertRange(xRange, "x");
  assertRange(yRange, "y");
  const density = options.density ?? LIMITS.defaultVectorFieldDensity;
  if (
    !Number.isInteger(density)
    || density < LIMITS.minVectorFieldDensity
    || density > LIMITS.maxVectorFieldDensity
  ) {
    throw new FastVizError(
      "CONFIG_LIMIT",
      `向量场密度 density 必须是 ${LIMITS.minVectorFieldDensity} 到 ${LIMITS.maxVectorFieldDensity} 之间的整数。`,
    );
  }
  if (dxExpr.variables.length !== 2 + paramValues.length || dyExpr.variables.length !== 2 + paramValues.length) {
    throw new FastVizError("DATA_INVALID", "向量场表达式变量数量与参数值数量不匹配。");
  }

  const vars = new Float64Array(2 + paramValues.length);
  for (let i = 0; i < paramValues.length; i += 1) {
    const val = paramValues[i];
    if (val === undefined || !Number.isFinite(val)) {
      throw new FastVizError("CONFIG_INVALID", "参数值必须是有限数。");
    }
    vars[2 + i] = val;
  }

  const xSpan = xRange.max - xRange.min;
  const ySpan = yRange.max - yRange.min;
  const cellWidth = xSpan / density;
  const cellHeight = ySpan / density;

  const evalField = (x: number, y: number, out: Float64Array): boolean => {
    vars[0] = x;
    vars[1] = y;
    const vx = dxExpr.evaluate(vars);
    const vy = dyExpr.evaluate(vars);
    if (!Number.isFinite(vx) || !Number.isFinite(vy)) return false;
    out[0] = vx;
    out[1] = vy;
    return true;
  };

  const rawArrows: Array<{ x: number; y: number; dx: number; dy: number; magnitude: number }> = [];
  const magnitudes: number[] = [];
  const pair = new Float64Array(2);

  for (let j = 0; j < density; j += 1) {
    const y = yRange.min + (j + 0.5) * cellHeight;
    for (let i = 0; i < density; i += 1) {
      const x = xRange.min + (i + 0.5) * cellWidth;
      if (!evalField(x, y, pair)) continue;
      const vx = pair[0]!;
      const vy = pair[1]!;
      const mag = Math.hypot(vx, vy);
      if (!(mag > 1e-12)) continue;
      rawArrows.push({ x, y, dx: vx, dy: vy, magnitude: mag });
      magnitudes.push(mag);
    }
  }

  let maxMagnitude = 0;
  let normScale = 1;
  if (magnitudes.length > 0) {
    magnitudes.sort((a, b) => a - b);
    maxMagnitude = magnitudes[magnitudes.length - 1] ?? 0;
    const p95Index = Math.min(magnitudes.length - 1, Math.floor(magnitudes.length * 0.95));
    const p95 = magnitudes[p95Index] ?? maxMagnitude;
    normScale = p95 > 1e-12 ? p95 : (maxMagnitude > 1e-12 ? maxMagnitude : 1);
  }

  const arrows: VectorFieldArrow2D[] = rawArrows.map((arrow) => ({
    ...arrow,
    normalizedMagnitude: Math.min(1, Math.max(0, arrow.magnitude / normScale)),
  }));

  const streamlines: VectorFieldStreamline2D[] = [];
  const padX = xSpan * 0.05;
  const padY = ySpan * 0.05;
  const minXBound = xRange.min - padX;
  const maxXBound = xRange.max + padX;
  const minYBound = yRange.min - padY;
  const maxYBound = yRange.max + padY;

  const unitDir = (x: number, y: number, out: Float64Array): boolean => {
    if (!evalField(x, y, out)) return false;
    const vx = out[0]!;
    const vy = out[1]!;
    const mag = Math.hypot(vx, vy);
    if (!(mag > 1e-9)) return false;
    // Normalize in viewport coordinates so every RK4 step advances constant normalized arc length.
    const sMag = Math.hypot(vx / xSpan, vy / ySpan);
    if (!(sMag > 1e-12)) return false;
    out[0] = vx / sMag;
    out[1] = vy / sMag;
    return true;
  };

  const k1 = new Float64Array(2);
  const k2 = new Float64Array(2);
  const k3 = new Float64Array(2);
  const k4 = new Float64Array(2);

  const occupancy = new Uint16Array(OCCUPANCY_GRID_RES * OCCUPANCY_GRID_RES);
  let nextLineId = 1;

  const occIndex = (x: number, y: number): number => {
    const gx = Math.floor(((x - xRange.min) / xSpan) * OCCUPANCY_GRID_RES);
    const gy = Math.floor(((y - yRange.min) / ySpan) * OCCUPANCY_GRID_RES);
    if (gx < 0 || gx >= OCCUPANCY_GRID_RES || gy < 0 || gy >= OCCUPANCY_GRID_RES) return -1;
    return gy * OCCUPANCY_GRID_RES + gx;
  };

  const traceHalf = (
    seedX: number,
    seedY: number,
    direction: 1 | -1,
    lineId: number,
    useOccupancy: boolean,
  ): number[] => {
    const h = direction * STREAMLINE_STEP_NORM;
    const pts: number[] = [];
    let x = seedX;
    let y = seedY;

    for (let step = 0; step < STREAMLINE_MAX_STEPS; step += 1) {
      if (!unitDir(x, y, k1)) break;
      const x1 = x + 0.5 * h * k1[0]!;
      const y1 = y + 0.5 * h * k1[1]!;
      if (!unitDir(x1, y1, k2)) break;
      const x2 = x + 0.5 * h * k2[0]!;
      const y2 = y + 0.5 * h * k2[1]!;
      if (!unitDir(x2, y2, k3)) break;
      const x3 = x + h * k3[0]!;
      const y3 = y + h * k3[1]!;
      if (!unitDir(x3, y3, k4)) break;

      const nx = x + (h / 6) * (k1[0]! + 2 * k2[0]! + 2 * k3[0]! + k4[0]!);
      const ny = y + (h / 6) * (k1[1]! + 2 * k2[1]! + 2 * k3[1]! + k4[1]!);
      if (!Number.isFinite(nx) || !Number.isFinite(ny)) break;
      if (nx < minXBound || nx > maxXBound || ny < minYBound || ny > maxYBound) {
        pts.push(nx, ny);
        break;
      }

      if (useOccupancy) {
        const idx = occIndex(nx, ny);
        if (idx !== -1) {
          const owner = occupancy[idx]!;
          if (owner !== 0 && owner !== lineId) {
            break;
          }
          occupancy[idx] = lineId;
        }
      }

      pts.push(nx, ny);
      x = nx;
      y = ny;

      // Closed orbit detection
      if (step >= 12 && Math.hypot((x - seedX) / xSpan, (y - seedY) / ySpan) < STREAMLINE_STEP_NORM * 0.9) {
        pts.push(seedX, seedY);
        break;
      }
    }
    return pts;
  };

  const traceSeed = (seedX: number, seedY: number, isUserSeed: boolean, useOccupancy: boolean): void => {
    if (!Number.isFinite(seedX) || !Number.isFinite(seedY)) return;
    if (seedX < minXBound || seedX > maxXBound || seedY < minYBound || seedY > maxYBound) return;
    if (useOccupancy) {
      const idx = occIndex(seedX, seedY);
      if (idx !== -1 && occupancy[idx] !== 0) return;
    }

    const lineId = nextLineId;
    nextLineId += 1;
    if (useOccupancy) {
      const idx = occIndex(seedX, seedY);
      if (idx !== -1) occupancy[idx] = lineId;
    }

    const backward = traceHalf(seedX, seedY, -1, lineId, useOccupancy);
    const forward = traceHalf(seedX, seedY, 1, lineId, useOccupancy);

    const backPoints = backward.length / 2;
    const fwdPoints = forward.length / 2;
    if (backPoints + fwdPoints < 1) return;

    const merged = new Float64Array((backPoints + 1 + fwdPoints) * 2);
    let offset = 0;
    for (let i = backPoints - 1; i >= 0; i -= 1) {
      merged[offset] = backward[i * 2]!;
      merged[offset + 1] = backward[i * 2 + 1]!;
      offset += 2;
    }
    merged[offset] = seedX;
    merged[offset + 1] = seedY;
    offset += 2;
    for (let i = 0; i < fwdPoints; i += 1) {
      merged[offset] = forward[i * 2]!;
      merged[offset + 1] = forward[i * 2 + 1]!;
      offset += 2;
    }

    streamlines.push({
      points: merged,
      seedX,
      seedY,
      isUserSeed,
    });
  };

  const configSeeds = options.seeds ?? [];
  if (configSeeds.length > 0 && options.streamlines !== false) {
    for (const [sx, sy] of configSeeds) {
      traceSeed(sx, sy, false, false);
    }
  } else if (options.streamlines === true) {
    for (let j = 0; j < AUTO_SEED_GRID; j += 1) {
      const sy = yRange.min + ((j + 0.5) / AUTO_SEED_GRID) * ySpan;
      for (let i = 0; i < AUTO_SEED_GRID; i += 1) {
        const sx = xRange.min + ((i + 0.5) / AUTO_SEED_GRID) * xSpan;
        traceSeed(sx, sy, false, true);
      }
    }
  }

  for (const [sx, sy] of options.userSeeds ?? []) {
    traceSeed(sx, sy, true, false);
  }

  return {
    arrows,
    streamlines,
    cellWidth,
    cellHeight,
    maxMagnitude,
  };
}
