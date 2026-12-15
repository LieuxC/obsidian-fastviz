import { FastVizError } from "../errors";
import type { CompiledExpression } from "../expr";
import type { Curve3DData, Point3DData, Range, Vector3DData } from "../types";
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

function assertResolution(resolution: number, minResolution = 10): void {
  if (!Number.isFinite(resolution) || resolution < minResolution || resolution > LIMITS.maxResolution3D) {
    throw new FastVizError("CONFIG_LIMIT", `resolution 必须在 ${minResolution} 到 ${LIMITS.maxResolution3D} 之间。`);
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
  minResolution = 10,
): RawSurface {
  assertRange(x, "x");
  assertRange(y, "y");
  assertResolution(resolution, minResolution);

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
  minResolution = 10,
): RawSurface {
  assertRange(u, "u");
  assertRange(v, "v");
  assertResolution(resolution, minResolution);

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
        surface.positions[offset + 1] = 0;
        surface.positions[offset] = 0;
        surface.positions[offset + 2] = 0;
        surface.valid[vertex] = 0;
      }
    }
  }
  return surface;
}

export function sampleCurve3D(
  xExpr: CompiledExpression,
  yExpr: CompiledExpression,
  zExpr: CompiledExpression,
  t: Range,
  paramValues: number[],
  samples: number = LIMITS.curveSamples3D,
): Curve3DData {
  assertRange(t, "t");
  const count = Math.max(2, Math.min(512, Math.floor(samples)));
  const positions = new Float32Array(count * 3);
  const valid = new Uint8Array(count);
  const vars = new Float64Array(1 + paramValues.length);
  for (let p = 0; p < paramValues.length; p += 1) vars[p + 1] = paramValues[p] ?? Number.NaN;

  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;

  for (let i = 0; i < count; i += 1) {
    vars[0] = t.min + (t.max - t.min) * (i / (count - 1));
    const x = xExpr.evaluate(vars);
    const y = yExpr.evaluate(vars);
    const z = zExpr.evaluate(vars);
    const offset = i * 3;
    if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
      positions[offset] = x;
      positions[offset + 1] = y;
      positions[offset + 2] = z;
      valid[i] = 1;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
      minZ = Math.min(minZ, z);
      maxZ = Math.max(maxZ, z);
    }
  }

  return {
    positions,
    valid,
    bounds: {
      x: Number.isFinite(minX) && Number.isFinite(maxX) ? { min: minX, max: maxX } : { min: -1, max: 1 },
      y: Number.isFinite(minY) && Number.isFinite(maxY) ? { min: minY, max: maxY } : { min: -1, max: 1 },
      z: Number.isFinite(minZ) && Number.isFinite(maxZ) ? { min: minZ, max: maxZ } : { min: -1, max: 1 },
    },
  };
}

export function samplePoint3D(
  xExpr: CompiledExpression,
  yExpr: CompiledExpression,
  zExpr: CompiledExpression,
  paramValues: number[],
): Point3DData {
  const vars = new Float64Array(paramValues.length);
  for (let p = 0; p < paramValues.length; p += 1) vars[p] = paramValues[p] ?? Number.NaN;
  const x = xExpr.evaluate(vars);
  const y = yExpr.evaluate(vars);
  const z = zExpr.evaluate(vars);
  if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
    return { x, y, z, valid: true };
  }
  return { x: 0, y: 0, z: 0, valid: false };
}

export function sampleVector3D(
  xExpr: CompiledExpression,
  yExpr: CompiledExpression,
  zExpr: CompiledExpression,
  dxExpr: CompiledExpression,
  dyExpr: CompiledExpression,
  dzExpr: CompiledExpression,
  paramValues: number[],
): Vector3DData {
  const vars = new Float64Array(paramValues.length);
  for (let p = 0; p < paramValues.length; p += 1) vars[p] = paramValues[p] ?? Number.NaN;
  const x = xExpr.evaluate(vars);
  const y = yExpr.evaluate(vars);
  const z = zExpr.evaluate(vars);
  const dx = dxExpr.evaluate(vars);
  const dy = dyExpr.evaluate(vars);
  const dz = dzExpr.evaluate(vars);
  if (
    Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)
    && Number.isFinite(dx) && Number.isFinite(dy) && Number.isFinite(dz)
  ) {
    return { x, y, z, dx, dy, dz, valid: true };
  }
  return { x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 0, valid: false };
}
