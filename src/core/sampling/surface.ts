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

export interface AdaptiveGridQuad {
  a: number;
  b: number;
  c: number;
  d: number;
  cellRow: number;
  cellCol: number;
}

export interface AdaptiveGridTriangle {
  a: number;
  b: number;
  c: number;
  cellRow: number;
  cellCol: number;
}

export interface AdaptiveGridPrimitives {
  quads: AdaptiveGridQuad[];
  triangles: AdaptiveGridTriangle[];
}

/**
 * Shared valid-triangle emission for one fine grid cell [i, i+1] × [j, j+1].
 * Preserves [a, b, d] and [a, d, c] when all 4 corners are valid, and emits the single valid
 * triangle whenever exactly 3 of the 4 corners are valid (never bridging any invalid vertex).
 */
export function appendValidFineCellTriangles(
  valid: Uint8Array,
  nu: number,
  i: number,
  j: number,
  out: number[],
): void {
  const a = j * nu + i;
  const b = a + 1;
  const c = a + nu;
  const d = c + 1;
  const va = valid[a] === 1;
  const vb = valid[b] === 1;
  const vc = valid[c] === 1;
  const vd = valid[d] === 1;
  if (va && vb && vd && vc) {
    out.push(a, b, d, a, d, c);
  } else if (va && vb && vd) {
    out.push(a, b, d);
  } else if (va && vd && vc) {
    out.push(a, d, c);
  } else if (va && vb && vc) {
    out.push(a, b, c);
  } else if (vb && vd && vc) {
    out.push(b, d, c);
  }
}

/**
 * Builds the exact fine-grid triangle index buffer shared by WebGL and index-level verification.
 */
export function collectValidGridTriangles(valid: Uint8Array, nu: number, nv: number): Uint32Array {
  if (nu < 2 || nv < 2) return new Uint32Array(0);
  const indices: number[] = [];
  for (let j = 0; j < nv - 1; j += 1) {
    for (let i = 0; i < nu - 1; i += 1) {
      appendValidFineCellTriangles(valid, nu, i, j, indices);
    }
  }
  return new Uint32Array(indices);
}

/**
 * Adaptive coarse-cell decomposition for static Canvas 2D surface & floor projection rendering:
 * - Inspects EVERY raw vertex in [i..nextI] × [j..nextJ] (not just the 4 corners!).
 * - All valid -> simplifies into 1 coarse quad (a, b, c, d).
 * - All invalid -> skips cleanly.
 * - Mixed -> falls back to exact fine-cell valid triangles inside [i..nextI] × [j..nextJ],
 *   so narrow undefined gaps (e.g. a single invalid column) are never bridged.
 */
export function collectAdaptiveGridPrimitives(
  valid: Uint8Array,
  nu: number,
  nv: number,
  stride: number,
): AdaptiveGridPrimitives {
  const quads: AdaptiveGridQuad[] = [];
  const triangles: AdaptiveGridTriangle[] = [];
  if (nu < 2 || nv < 2) return { quads, triangles };
  const step = Math.max(1, Math.floor(stride));
  const fineTriScratch: number[] = [];

  let cellRow = 0;
  for (let j = 0; j < nv - 1; j += step) {
    const nextJ = Math.min(j + step, nv - 1);
    let cellCol = 0;
    for (let i = 0; i < nu - 1; i += step) {
      const nextI = Math.min(i + step, nu - 1);
      let validCount = 0;
      const totalVerts = (nextI - i + 1) * (nextJ - j + 1);
      for (let jj = j; jj <= nextJ; jj += 1) {
        const rowOff = jj * nu;
        for (let ii = i; ii <= nextI; ii += 1) {
          if (valid[rowOff + ii] === 1) validCount += 1;
        }
      }

      if (validCount === totalVerts) {
        quads.push({
          a: j * nu + i,
          b: j * nu + nextI,
          c: nextJ * nu + i,
          d: nextJ * nu + nextI,
          cellRow,
          cellCol,
        });
      } else if (validCount > 0) {
        for (let jj = j; jj < nextJ; jj += 1) {
          for (let ii = i; ii < nextI; ii += 1) {
            fineTriScratch.length = 0;
            appendValidFineCellTriangles(valid, nu, ii, jj, fineTriScratch);
            for (let t = 0; t + 2 < fineTriScratch.length; t += 3) {
              triangles.push({
                a: fineTriScratch[t],
                b: fineTriScratch[t + 1],
                c: fineTriScratch[t + 2],
                cellRow,
                cellCol,
              });
            }
          }
        }
      }
      cellCol += 1;
    }
    cellRow += 1;
  }

  return { quads, triangles };
}

/**
 * Flattens adaptive grid primitives into a triangle index list (each quad split as [a, b, d, a, d, c])
 * for deterministic index/coverage verification across backends.
 */
export function adaptivePrimitivesToTriangleIndices(primitives: AdaptiveGridPrimitives): Uint32Array {
  const out = new Uint32Array(primitives.quads.length * 6 + primitives.triangles.length * 3);
  let cursor = 0;
  for (const q of primitives.quads) {
    out[cursor++] = q.a;
    out[cursor++] = q.b;
    out[cursor++] = q.d;
    out[cursor++] = q.a;
    out[cursor++] = q.d;
    out[cursor++] = q.c;
  }
  for (const t of primitives.triangles) {
    out[cursor++] = t.a;
    out[cursor++] = t.b;
    out[cursor++] = t.c;
  }
  return out;
}
