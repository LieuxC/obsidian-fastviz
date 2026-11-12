import { FastVizError } from "../errors";
import type { CompiledExpression } from "../expr";
import type { Range } from "../types";
import { LIMITS } from "./limits";

export interface RawSurface {
  nu: number;
  nv: number;
  positions: Float32Array;
  valid: Uint8Array;
}

function assertRange(range: Range, label: string): void {
  if (!Number.isFinite(range.min) || !Number.isFinite(range.max) || !(range.min < range.max)
    || !Number.isFinite(range.max - range.min)) {
    throw new FastVizError("CONFIG_INVALID", `${label} 范围必须是有限且递增的。`);
  }
}

function assertResolution(resolution: number): void {
  if (!Number.isFinite(resolution) || resolution < 10 || resolution > LIMITS.maxResolution3D) {
    throw new FastVizError("CONFIG_LIMIT", `resolution 必须在 10 到 ${LIMITS.maxResolution3D} 之间。`);
  }
  if (!Number.isInteger(resolution)) {
    throw new FastVizError("CONFIG_INVALID", "resolution 必须是整数。");
  }
}

function allocateSurface(resolution: number): RawSurface {
  const nu = resolution + 1;
  const nv = resolution + 1;
  const vertexCount = nu * nv;
  if (!Number.isSafeInteger(vertexCount)) {
    throw new FastVizError("CONFIG_LIMIT", "曲面采样点数量超过上限。");
  }
  return {
    nu,
    nv,
    positions: new Float32Array(vertexCount * 3),
    valid: new Uint8Array(vertexCount),
  };
}

export function sampleExplicit(
  expr: CompiledExpression,
  x: Range,
  y: Range,
  resolution: number,
  paramValues: number[],
): RawSurface {
  assertRange(x, "x");
  assertRange(y, "y");
  assertResolution(resolution);

  const surface = allocateSurface(resolution);
  const vars = new Float64Array(2 + paramValues.length);
  for (let p = 0; p < paramValues.length; p += 1) vars[p + 2] = paramValues[p] ?? Number.NaN;

  for (let j = 0; j < surface.nv; j += 1) {
    vars[1] = y.min + (y.max - y.min) * (j / resolution);
    for (let i = 0; i < surface.nu; i += 1) {
      vars[0] = x.min + (x.max - x.min) * (i / resolution);
      const z = expr.evaluate(vars);
      const vertex = j * surface.nu + i;
      const offset = vertex * 3;
      surface.positions[offset] = vars[0] ?? 0;
      surface.positions[offset + 1] = vars[1] ?? 0;
      if (Number.isFinite(z)) {
        surface.positions[offset + 2] = z;
        surface.valid[vertex] = 1;
      } else {
        surface.positions[offset + 2] = 0;
        surface.valid[vertex] = 0;
      }
    }
  }
  return surface;
}

export function sampleParametric(
  xExpr: CompiledExpression,
  yExpr: CompiledExpression,
  zExpr: CompiledExpression,
  u: Range,
  v: Range,
  resolution: number,
  paramValues: number[],
): RawSurface {
  assertRange(u, "u");
  assertRange(v, "v");
  assertResolution(resolution);

  const surface = allocateSurface(resolution);
  const vars = new Float64Array(2 + paramValues.length);
  for (let p = 0; p < paramValues.length; p += 1) vars[p + 2] = paramValues[p] ?? Number.NaN;

  for (let j = 0; j < surface.nv; j += 1) {
    vars[1] = v.min + (v.max - v.min) * (j / resolution);
    for (let i = 0; i < surface.nu; i += 1) {
      vars[0] = u.min + (u.max - u.min) * (i / resolution);
      const x = xExpr.evaluate(vars);
      const y = yExpr.evaluate(vars);
      const z = zExpr.evaluate(vars);
      const vertex = j * surface.nu + i;
      const offset = vertex * 3;
      if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
        surface.positions[offset] = x;
        surface.positions[offset + 1] = y;
        surface.positions[offset + 2] = z;
        surface.valid[vertex] = 1;
      } else {
        surface.positions[offset] = 0;
        surface.positions[offset + 1] = 0;
        surface.positions[offset + 2] = 0;
        surface.valid[vertex] = 0;
      }
    }
  }
  return surface;
}
