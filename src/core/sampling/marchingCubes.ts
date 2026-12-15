import { FastVizError } from "../errors";
import type { CompiledExpression } from "../expr";
import type { Range, SurfaceData } from "../types";
import { LIMITS } from "./limits";

/**
 * Watertight 6-tetrahedra Kuhn decomposition of each unit cube [0,1]^3.
 * Corners are indexed by bitmask: (dx) | (dy << 1) | (dz << 2).
 * All 6 tetrahedra share the main diagonal 0->7 and matching face diagonals across neighbor cubes,
 * guaranteeing a crack-free, topologically unambiguous manifold isosurface.
 */
const KUHN_TETS: ReadonlyArray<readonly [number, number, number, number]> = [
  [0, 1, 3, 7],
  [0, 5, 1, 7],
  [0, 3, 2, 7],
  [0, 2, 6, 7],
  [0, 4, 5, 7],
  [0, 6, 4, 7],
];

const CORNER_OFFSETS: ReadonlyArray<readonly [number, number, number]> = [
  [0, 0, 0],
  [1, 0, 0],
  [0, 1, 0],
  [1, 1, 0],
  [0, 0, 1],
  [1, 0, 1],
  [0, 1, 1],
  [1, 1, 1],
];

function assertRange(range: Range, label: string): void {
  if (!Number.isFinite(range.min) || !Number.isFinite(range.max) || !(range.min < range.max)
    || !Number.isFinite(range.max - range.min)) {
    throw new FastVizError("CONFIG_INVALID", `${label} 范围必须是有限且递增的。`);
  }
}

function assertImplicitResolution(resolution: number): void {
  if (!Number.isFinite(resolution)
    || resolution < LIMITS.minImplicitResolution3D
    || resolution > LIMITS.maxImplicitResolution3D) {
    throw new FastVizError(
      "CONFIG_LIMIT",
      `隐式曲面 resolution 必须在 ${LIMITS.minImplicitResolution3D} 到 ${LIMITS.maxImplicitResolution3D} 之间。`,
    );
  }
  if (!Number.isInteger(resolution)) {
    throw new FastVizError("CONFIG_INVALID", "隐式曲面 resolution 必须是整数。");
  }
}

/**
 * Sample a 3D scalar field F(x, y, z) = iso on a bounded (N+1)^3 voxel grid
 * and extract a smooth indexed triangle mesh with central-difference gradient normals.
 */
export function sampleImplicit(
  expr: CompiledExpression,
  x: Range,
  y: Range,
  z: Range,
  iso: number,
  resolution: number,
  paramValues: number[],
): SurfaceData {
  assertRange(x, "x");
  assertRange(y, "y");
  assertRange(z, "z");
  assertImplicitResolution(resolution);
  if (!Number.isFinite(iso)) {
    throw new FastVizError("CONFIG_INVALID", "隐式曲面 iso 必须是有限数字。");
  }

  const n = resolution;
  const stride = n + 1;
  const sliceStride = stride * stride;
  const totalGridPoints = stride * sliceStride;
  const values = new Float64Array(totalGridPoints);

  const dx = (x.max - x.min) / n;
  const dy = (y.max - y.min) / n;
  const dz = (z.max - z.min) / n;

  const vars = new Float64Array(3 + paramValues.length);
  for (let p = 0; p < paramValues.length; p += 1) {
    vars[3 + p] = paramValues[p] ?? Number.NaN;
  }

  for (let k = 0; k <= n; k += 1) {
    vars[2] = z.min + dz * k;
    const kBase = k * sliceStride;
    for (let j = 0; j <= n; j += 1) {
      vars[1] = y.min + dy * j;
      const jkBase = kBase + j * stride;
      for (let i = 0; i <= n; i += 1) {
        vars[0] = x.min + dx * i;
        const val = expr.evaluate(vars);
        values[jkBase + i] = Number.isFinite(val) ? val - iso : Number.NaN;
      }
    }
  }

  const gridIdx = (i: number, j: number, k: number): number => k * sliceStride + j * stride + i;

  // Precompute smoothed central-difference gradients at grid nodes when needed (lazily cached)
  const sampleGradientAt = (wx: number, wy: number, wz: number, out: [number, number, number]): void => {
    const hx = dx * 0.25;
    const hy = dy * 0.25;
    const hz = dz * 0.25;

    vars[0] = wx + hx; vars[1] = wy; vars[2] = wz;
    const fxP = expr.evaluate(vars);
    vars[0] = wx - hx;
    const fxM = expr.evaluate(vars);

    vars[0] = wx; vars[1] = wy + hy;
    const fyP = expr.evaluate(vars);
    vars[1] = wy - hy;
    const fyM = expr.evaluate(vars);

    vars[1] = wy; vars[2] = wz + hz;
    const fzP = expr.evaluate(vars);
    vars[2] = wz - hz;
    const fzM = expr.evaluate(vars);

    const gx = Number.isFinite(fxP) && Number.isFinite(fxM) ? (fxP - fxM) / (2 * hx) : 0;
    const gy = Number.isFinite(fyP) && Number.isFinite(fyM) ? (fyP - fyM) / (2 * hy) : 0;
    const gz = Number.isFinite(fzP) && Number.isFinite(fzM) ? (fzP - fzM) / (2 * hz) : 0;
    const len = Math.hypot(gx, gy, gz);
    if (len > 1e-12 && Number.isFinite(len)) {
      out[0] = gx / len;
      out[1] = gy / len;
      out[2] = gz / len;
    } else {
      out[0] = 0;
      out[1] = 0;
      out[2] = 0;
    }
  };

  const edgeVertexMap = new Map<number, number>();
  const posList: number[] = [];
  const normList: number[] = [];
  const triList: number[] = [];
  const gradBuf: [number, number, number] = [0, 0, 0];

  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;

  const getEdgeVertex = (
    idxA: number,
    idxB: number,
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    va: number,
    vb: number,
  ): number => {
    const lo = idxA < idxB ? idxA : idxB;
    const hi = idxA < idxB ? idxB : idxA;
    // totalGridPoints <= 49^3 = 117,649; lo * 131072 + hi < 1.6e10 << Number.MAX_SAFE_INTEGER
    const edgeKey = lo * 131_072 + hi;
    const existing = edgeVertexMap.get(edgeKey);
    if (existing !== undefined) return existing;

    const denom = vb - va;
    const t = Math.abs(denom) > 1e-12 ? Math.min(1, Math.max(0, -va / denom)) : 0.5;
    const px = ax + (bx - ax) * t;
    const py = ay + (by - ay) * t;
    const pz = az + (bz - az) * t;

    const vIndex = posList.length / 3;
    posList.push(px, py, pz);
    sampleGradientAt(px, py, pz, gradBuf);
    normList.push(gradBuf[0], gradBuf[1], gradBuf[2]);
    edgeVertexMap.set(edgeKey, vIndex);

    if (px < minX) minX = px;
    if (px > maxX) maxX = px;
    if (py < minY) minY = py;
    if (py > maxY) maxY = py;
    if (pz < minZ) minZ = pz;
    if (pz > maxZ) maxZ = pz;

    return vIndex;
  };

  const pushOrientedTri = (v0: number, v1: number, v2: number): void => {
    const o0 = v0 * 3;
    const o1 = v1 * 3;
    const o2 = v2 * 3;
    const e1x = (posList[o1] ?? 0) - (posList[o0] ?? 0);
    const e1y = (posList[o1 + 1] ?? 0) - (posList[o0 + 1] ?? 0);
    const e1z = (posList[o1 + 2] ?? 0) - (posList[o0 + 2] ?? 0);
    const e2x = (posList[o2] ?? 0) - (posList[o0] ?? 0);
    const e2y = (posList[o2 + 1] ?? 0) - (posList[o0 + 1] ?? 0);
    const e2z = (posList[o2 + 2] ?? 0) - (posList[o0 + 2] ?? 0);
    const fnx = e1y * e2z - e1z * e2y;
    const fny = e1z * e2x - e1x * e2z;
    const fnz = e1x * e2y - e1y * e2x;
    const fLen = Math.hypot(fnx, fny, fnz);
    if (!(fLen > 1e-14)) return;

    const agx = (normList[o0] ?? 0) + (normList[o1] ?? 0) + (normList[o2] ?? 0);
    const agy = (normList[o0 + 1] ?? 0) + (normList[o1 + 1] ?? 0) + (normList[o2 + 1] ?? 0);
    const agz = (normList[o0 + 2] ?? 0) + (normList[o1 + 2] ?? 0) + (normList[o2 + 2] ?? 0);
    const gradDot = fnx * agx + fny * agy + fnz * agz;

    if (gradDot < 0) {
      triList.push(v0, v2, v1);
    } else {
      triList.push(v0, v1, v2);
    }
  };

  const cIdx = new Int32Array(8);
  const cVal = new Float64Array(8);
  const cX = new Float64Array(8);
  const cY = new Float64Array(8);
  const cZ = new Float64Array(8);

  for (let k = 0; k < n; k += 1) {
    const z0 = z.min + dz * k;
    const z1 = z0 + dz;
    for (let j = 0; j < n; j += 1) {
      const y0 = y.min + dy * j;
      const y1 = y0 + dy;
      for (let i = 0; i < n; i += 1) {
        const x0 = x.min + dx * i;
        const x1 = x0 + dx;

        let allNeg = true;
        let allPos = true;
        let hasNaN = false;
        for (let c = 0; c < 8; c += 1) {
          const off = CORNER_OFFSETS[c]!;
          const gi = gridIdx(i + off[0], j + off[1], k + off[2]);
          const val = values[gi]!;
          cIdx[c] = gi;
          cVal[c] = val;
          cX[c] = off[0] === 0 ? x0 : x1;
          cY[c] = off[1] === 0 ? y0 : y1;
          cZ[c] = off[2] === 0 ? z0 : z1;
          if (!Number.isFinite(val)) {
            hasNaN = true;
            break;
          }
          if (val < 0) allPos = false;
          else allNeg = false;
        }
        if (hasNaN || allNeg || allPos) continue;

        for (let tIdx = 0; tIdx < 6; tIdx += 1) {
          const tet = KUHN_TETS[tIdx]!;
          const inside: number[] = [];
          const outside: number[] = [];
          for (let m = 0; m < 4; m += 1) {
            const corner = tet[m]!;
            if ((cVal[corner] ?? 0) < 0) inside.push(corner);
            else outside.push(corner);
          }

          const inCount = inside.length;
          if (inCount === 0 || inCount === 4) continue;

          const edge = (ca: number, cb: number): number => getEdgeVertex(
            cIdx[ca]!,
            cIdx[cb]!,
            cX[ca]!,
            cY[ca]!,
            cZ[ca]!,
            cX[cb]!,
            cY[cb]!,
            cZ[cb]!,
            cVal[ca]!,
            cVal[cb]!,
          );

          if (inCount === 1) {
            const a = inside[0]!;
            const b = outside[0]!;
            const c = outside[1]!;
            const d = outside[2]!;
            pushOrientedTri(edge(a, b), edge(a, c), edge(a, d));
          } else if (inCount === 3) {
            const a = outside[0]!;
            const b = inside[0]!;
            const c = inside[1]!;
            const d = inside[2]!;
            pushOrientedTri(edge(a, b), edge(a, c), edge(a, d));
          } else {
            // 2 inside, 2 outside -> quad split into 2 triangles
            const a = inside[0]!;
            const b = inside[1]!;
            const c = outside[0]!;
            const d = outside[1]!;
            const eAC = edge(a, c);
            const eAD = edge(a, d);
            const eBC = edge(b, c);
            const eBD = edge(b, d);
            pushOrientedTri(eAC, eAD, eBD);
            pushOrientedTri(eAC, eBD, eBC);
          }
        }
      }
    }
  }

  const vertexCount = posList.length / 3;
  const positions = new Float32Array(posList);
  const normals = new Float32Array(normList);
  const indices = new Uint32Array(triList);
  const valid = new Uint8Array(vertexCount);
  valid.fill(1);

  // Fill any zero-length degenerate vertex normals by accumulating adjacent face normals
  let hasZeroNormal = false;
  for (let v = 0; v < vertexCount; v += 1) {
    const o = v * 3;
    if (Math.hypot(normals[o] ?? 0, normals[o + 1] ?? 0, normals[o + 2] ?? 0) < 1e-6) {
      hasZeroNormal = true;
      break;
    }
  }
  if (hasZeroNormal && indices.length >= 3) {
    const accum = new Float32Array(vertexCount * 3);
    for (let t = 0; t + 2 < indices.length; t += 3) {
      const i0 = indices[t]! * 3;
      const i1 = indices[t + 1]! * 3;
      const i2 = indices[t + 2]! * 3;
      const e1x = (positions[i1] ?? 0) - (positions[i0] ?? 0);
      const e1y = (positions[i1 + 1] ?? 0) - (positions[i0 + 1] ?? 0);
      const e1z = (positions[i1 + 2] ?? 0) - (positions[i0 + 2] ?? 0);
      const e2x = (positions[i2] ?? 0) - (positions[i0] ?? 0);
      const e2y = (positions[i2 + 1] ?? 0) - (positions[i0 + 1] ?? 0);
      const e2z = (positions[i2 + 2] ?? 0) - (positions[i0 + 2] ?? 0);
      const nx = e1y * e2z - e1z * e2y;
      const ny = e1z * e2x - e1x * e2z;
      const nz = e1x * e2y - e1y * e2x;
      accum[i0] = (accum[i0] ?? 0) + nx; accum[i0 + 1] = (accum[i0 + 1] ?? 0) + ny; accum[i0 + 2] = (accum[i0 + 2] ?? 0) + nz;
      accum[i1] = (accum[i1] ?? 0) + nx; accum[i1 + 1] = (accum[i1 + 1] ?? 0) + ny; accum[i1 + 2] = (accum[i1 + 2] ?? 0) + nz;
      accum[i2] = (accum[i2] ?? 0) + nx; accum[i2 + 1] = (accum[i2 + 1] ?? 0) + ny; accum[i2 + 2] = (accum[i2 + 2] ?? 0) + nz;
    }
    for (let v = 0; v < vertexCount; v += 1) {
      const o = v * 3;
      if (Math.hypot(normals[o] ?? 0, normals[o + 1] ?? 0, normals[o + 2] ?? 0) < 1e-6) {
        const len = Math.hypot(accum[o] ?? 0, accum[o + 1] ?? 0, accum[o + 2] ?? 0);
        if (len > 1e-12) {
          normals[o] = (accum[o] ?? 0) / len;
          normals[o + 1] = (accum[o + 1] ?? 0) / len;
          normals[o + 2] = (accum[o + 2] ?? 0) / len;
        } else {
          normals[o] = 0;
          normals[o + 1] = 0;
          normals[o + 2] = 1;
        }
      }
    }
  }

  return {
    kind: "mesh",
    nu: vertexCount,
    nv: vertexCount > 0 ? 1 : 0,
    positions,
    valid,
    indices,
    normals,
    zRange: { min: z.min, max: z.max },
    bounds: {
      x: Number.isFinite(minX) && Number.isFinite(maxX) ? { min: minX, max: maxX } : { ...x },
      y: Number.isFinite(minY) && Number.isFinite(maxY) ? { min: minY, max: maxY } : { ...y },
      z: Number.isFinite(minZ) && Number.isFinite(maxZ) ? { min: minZ, max: maxZ } : { ...z },
    },
  };
}
