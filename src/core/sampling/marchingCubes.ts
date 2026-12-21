import { FastVizError } from "../errors";
import type { CompiledExpression } from "../expr";
import type { ImplicitSamplingMeta, ImplicitSamplingStatus, Range, SurfaceData } from "../types";
import { resolveImplicitEdge } from "./implicitEdge";
import { resolveSameSignEdgeRoot } from "./implicitSameSign";
import { LIMITS } from "./limits";

export interface SampleImplicit3DOptions {
  /** Experimental isolated path for same-sign even-multiplicity roots (default: false). */
  experimentalSameSignRoots?: boolean;
}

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

const EDGE_UNRESOLVED = -1;
const EDGE_NONE = -2;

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

function classifyImplicitStatus(
  hasGeometry: boolean,
  unresolvedEdges: number,
  budgetExhaustedEdges: number,
  nonFiniteCells: number,
): ImplicitSamplingStatus {
  if (budgetExhaustedEdges > 0) return "budget-exhausted";
  if (hasGeometry) {
    return unresolvedEdges > 0 || nonFiniteCells > 0 ? "partial" : "detected";
  }
  return unresolvedEdges > 0 || nonFiniteCells > 0 ? "unresolved" : "empty";
}

/**
 * Sample a 3D scalar field F(x, y, z) = iso on a bounded (N+1)^3 voxel grid
 * using Kuhn 6-tetrahedra decomposition and shared residual-verified edge intersections.
 */
export function sampleImplicit(
  expr: CompiledExpression,
  x: Range,
  y: Range,
  z: Range,
  iso: number,
  resolution: number,
  paramValues: number[],
  options?: SampleImplicit3DOptions,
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
    vars[2] = k === n ? z.max : z.min + dz * k;
    const kBase = k * sliceStride;
    for (let j = 0; j <= n; j += 1) {
      vars[1] = j === n ? y.max : y.min + dy * j;
      const jkBase = kBase + j * stride;
      for (let i = 0; i <= n; i += 1) {
        vars[0] = i === n ? x.max : x.min + dx * i;
        const val = expr.evaluate(vars);
        values[jkBase + i] = Number.isFinite(val) ? val - iso : Number.NaN;
      }
    }
  }

  const gridIdx = (i: number, j: number, k: number): number => k * sliceStride + j * stride + i;

  // Scale-invariant central-difference gradient normal at confirmed intersection point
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
    const maxG = Math.max(Math.abs(gx), Math.abs(gy), Math.abs(gz));
    if (maxG > 0 && Number.isFinite(maxG)) {
      const sx = gx / maxG;
      const sy = gy / maxG;
      const sz = gz / maxG;
      const sLen = Math.hypot(sx, sy, sz);
      if (sLen > 0 && Number.isFinite(sLen)) {
        out[0] = sx / sLen;
        out[1] = sy / sLen;
        out[2] = sz / sLen;
        return;
      }
    }
    out[0] = 0;
    out[1] = 0;
    out[2] = 0;
  };

  // Batch-scoped edge & exact-grid-vertex caches (never reused across sampleImplicit calls)
  const edgeVertexMap = new Map<number, number>();
  const exactNodeVertex = new Map<number, number>();
  const posList: number[] = [];
  const normList: number[] = [];
  const triList: number[] = [];
  const gradBuf: [number, number, number] = [0, 0, 0];

  let remainingBudget: number = LIMITS.maxImplicitEdgeEvals3D;
  let confirmedEdges = 0;
  let unresolvedEdges = 0;
  let budgetExhaustedEdges = 0;
  let nonFiniteCells = 0;
  let edgeEvaluations = 0;

  const pushVertex = (px: number, py: number, pz: number): number => {
    const vIndex = posList.length / 3;
    posList.push(px, py, pz);
    sampleGradientAt(px, py, pz, gradBuf);
    normList.push(gradBuf[0], gradBuf[1], gradBuf[2]);
    return vIndex;
  };

  const getExactNodeVertex = (nodeId: number, px: number, py: number, pz: number): number => {
    const existing = exactNodeVertex.get(nodeId);
    if (existing !== undefined) return existing;
    const vIndex = pushVertex(px, py, pz);
    exactNodeVertex.set(nodeId, vIndex);
    return vIndex;
  };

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
    let lo = idxA;
    let hi = idxB;
    let x0 = ax;
    let y0 = ay;
    let z0 = az;
    let x1 = bx;
    let y1 = by;
    let z1 = bz;
    let g0 = va;
    let g1 = vb;
    if (lo > hi) {
      lo = idxB;
      hi = idxA;
      x0 = bx;
      y0 = by;
      z0 = bz;
      x1 = ax;
      y1 = ay;
      z1 = az;
      g0 = vb;
      g1 = va;
    }

    // totalGridPoints <= 49^3 = 117,649; lo * 131072 + hi < 1.6e10 << Number.MAX_SAFE_INTEGER
    const edgeKey = lo * 131_072 + hi;
    const existing = edgeVertexMap.get(edgeKey);
    if (existing !== undefined) return existing;

    const spanX = x1 - x0;
    const spanY = y1 - y0;
    const spanZ = z1 - z0;
    const res = resolveImplicitEdge(
      g0,
      g1,
      (t) => {
        vars[0] = x0 + spanX * t;
        vars[1] = y0 + spanY * t;
        vars[2] = z0 + spanZ * t;
        const val = expr.evaluate(vars);
        return Number.isFinite(val) ? val - iso : Number.NaN;
      },
      remainingBudget,
    );
    edgeEvaluations += res.evaluations;
    remainingBudget = Math.max(0, remainingBudget - res.evaluations);

    if (res.status === "root") {
      confirmedEdges += 1;
      let vIndex: number;
      if (res.exactEndpoint === "start" || res.t <= 1e-12) {
        vIndex = getExactNodeVertex(lo, x0, y0, z0);
      } else if (res.exactEndpoint === "end" || res.t >= 1 - 1e-12) {
        vIndex = getExactNodeVertex(hi, x1, y1, z1);
      } else {
        vIndex = pushVertex(x0 + spanX * res.t, y0 + spanY * res.t, z0 + spanZ * res.t);
      }
      edgeVertexMap.set(edgeKey, vIndex);
      return vIndex;
    }

    if (res.status === "unresolved") {
      unresolvedEdges += 1;
      if (res.reason === "budget-exhausted") {
        budgetExhaustedEdges += 1;
      }
      edgeVertexMap.set(edgeKey, EDGE_UNRESOLVED);
      return EDGE_UNRESOLVED;
    }

    edgeVertexMap.set(edgeKey, EDGE_NONE);
    return EDGE_NONE;
  };

  const experimentalSameSign = options?.experimentalSameSignRoots === true;
  const sameSignEdgeMap = experimentalSameSign ? new Map<number, number>() : null;

  const getSameSignEdgeVertex = (
    iA: number,
    jA: number,
    kA: number,
    iB: number,
    jB: number,
    kB: number,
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
    if (sameSignEdgeMap === null) return EDGE_NONE;
    let lo = idxA;
    let hi = idxB;
    let ia = iA; let ja = jA; let ka = kA;
    let ib = iB; let jb = jB; let kb = kB;
    let x0 = ax; let y0 = ay; let z0 = az;
    let x1 = bx; let y1 = by; let z1 = bz;
    let g0 = va; let g1 = vb;
    if (lo > hi) {
      lo = idxB; hi = idxA;
      ia = iB; ja = jB; ka = kB;
      ib = iA; jb = jA; kb = kA;
      x0 = bx; y0 = by; z0 = bz;
      x1 = ax; y1 = ay; z1 = az;
      g0 = vb; g1 = va;
    }

    const edgeKey = lo * 131_072 + hi;
    const cached = sameSignEdgeMap.get(edgeKey);
    if (cached !== undefined) return cached;

    // 1D immediate neighbor values along the edge direction (di, dj, dk) for O(1) valley filter
    const di = ib - ia;
    const dj = jb - ja;
    const dk = kb - ka;
    const pi = ia - di; const pj = ja - dj; const pk = ka - dk;
    const ni = ib + di; const nj = jb + dj; const nk = kb + dk;
    const gPrev = (pi >= 0 && pi <= n && pj >= 0 && pj <= n && pk >= 0 && pk <= n)
      ? values[gridIdx(pi, pj, pk)]
      : undefined;
    const gNext = (ni >= 0 && ni <= n && nj >= 0 && nj <= n && nk >= 0 && nk <= n)
      ? values[gridIdx(ni, nj, nk)]
      : undefined;

    const spanX = x1 - x0;
    const spanY = y1 - y0;
    const spanZ = z1 - z0;
    const res = resolveSameSignEdgeRoot(
      g0,
      g1,
      (t) => {
        vars[0] = x0 + spanX * t;
        vars[1] = y0 + spanY * t;
        vars[2] = z0 + spanZ * t;
        const val = expr.evaluate(vars);
        return Number.isFinite(val) ? val - iso : Number.NaN;
      },
      remainingBudget,
      { gPrev, gNext },
    );
    edgeEvaluations += res.evaluations;
    remainingBudget = Math.max(0, remainingBudget - res.evaluations);

    if (res.status === "root") {
      confirmedEdges += 1;
      let vIndex: number;
      if (res.t <= 1e-12) {
        vIndex = getExactNodeVertex(lo, x0, y0, z0);
      } else if (res.t >= 1 - 1e-12) {
        vIndex = getExactNodeVertex(hi, x1, y1, z1);
      } else {
        vIndex = pushVertex(x0 + spanX * res.t, y0 + spanY * res.t, z0 + spanZ * res.t);
      }
      sameSignEdgeMap.set(edgeKey, vIndex);
      return vIndex;
    }

    if (res.status === "unresolved") {
      unresolvedEdges += 1;
      if (res.reason === "budget-exhausted") {
        budgetExhaustedEdges += 1;
      }
      sameSignEdgeMap.set(edgeKey, EDGE_UNRESOLVED);
      return EDGE_UNRESOLVED;
    }

    sameSignEdgeMap.set(edgeKey, EDGE_NONE);
    return EDGE_NONE;
  };

  const areaThreshold = Math.min(1e-14, (dx * dy + dy * dz + dz * dx) * 1e-10);

  const pushOrientedTri = (v0: number, v1: number, v2: number): void => {
    if (v0 < 0 || v1 < 0 || v2 < 0) return;
    if (v0 === v1 || v1 === v2 || v0 === v2) return;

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
    if (!(fLen > areaThreshold) || !Number.isFinite(fLen)) return;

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
    const z1 = k === n - 1 ? z.max : z.min + dz * (k + 1);
    for (let j = 0; j < n; j += 1) {
      const y0 = y.min + dy * j;
      const y1 = j === n - 1 ? y.max : y.min + dy * (j + 1);
      for (let i = 0; i < n; i += 1) {
        const x0 = x.min + dx * i;
        const x1 = i === n - 1 ? x.max : x.min + dx * (i + 1);

        let allNeg = true;
        let allPos = true;
        let hasNaN = false;
        for (let c = 0; c < 8; c += 1) {
          const off = CORNER_OFFSETS[c];
          const gi = gridIdx(i + off[0], j + off[1], k + off[2]);
          const val = values[gi];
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
        if (hasNaN) {
          nonFiniteCells += 1;
          continue;
        }
        if (allNeg || allPos) {
          if (!experimentalSameSign) continue;
          // Skip constant-zero cubes
          let allZero = true;
          for (let c = 0; c < 8; c += 1) {
            if (cVal[c] !== 0) { allZero = false; break; }
          }
          if (allZero) continue;

          // Extract single-layer even-multiplicity surface across the 6 Kuhn tetrahedra
          const tetEdgePairs: ReadonlyArray<readonly [number, number]> = [
            [0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [2, 3],
          ];
          for (let tIdx = 0; tIdx < 6; tIdx += 1) {
            const tet = KUHN_TETS[tIdx];
            // Check each of the 6 tetrahedron edges for a confirmed same-sign root
            const edgeHits: Array<{ u: number; v: number; vert: number }> = [];
            for (let e = 0; e < 6; e += 1) {
              const pair = tetEdgePairs[e];
              const ca = tet[pair[0]];
              const cb = tet[pair[1]];
              const va = cVal[ca];
              const vb = cVal[cb];
              if (va === 0 || vb === 0) continue;
              const offA = CORNER_OFFSETS[ca];
              const offB = CORNER_OFFSETS[cb];
              const vert = getSameSignEdgeVertex(
                i + offA[0], j + offA[1], k + offA[2],
                i + offB[0], j + offB[1], k + offB[2],
                cIdx[ca], cIdx[cb],
                cX[ca], cY[ca], cZ[ca],
                cX[cb], cY[cb], cZ[cb],
                va, vb,
              );
              if (vert >= 0) {
                edgeHits.push({ u: pair[0], v: pair[1], vert });
              }
            }

            // Include exact-zero tetrahedron vertices if any
            const zeroCorners: number[] = [];
            for (let m = 0; m < 4; m += 1) {
              if (cVal[tet[m]] === 0) zeroCorners.push(m);
            }

            if (zeroCorners.length === 0) {
              if (edgeHits.length === 3) {
                pushOrientedTri(edgeHits[0].vert, edgeHits[1].vert, edgeHits[2].vert);
              } else if (edgeHits.length === 4) {
                // Partition the 4 tet vertices into 2-vs-2 separated by the 4 crossed edges:
                // Every vertex in a valid 2-vs-2 cut has degree 2 in the crossed-edge graph.
                const deg = [0, 0, 0, 0];
                for (const h of edgeHits) {
                  deg[h.u] += 1;
                  deg[h.v] += 1;
                }
                if (deg[0] === 2 && deg[1] === 2 && deg[2] === 2 && deg[3] === 2) {
                  // Vertex 0 is connected to two opposite-side vertices (c, d) and NOT connected to its partner b
                  const adj0 = edgeHits.filter((h) => h.u === 0 || h.v === 0);
                  const c = adj0[0].u === 0 ? adj0[0].v : adj0[0].u;
                  const d = adj0[1].u === 0 ? adj0[1].v : adj0[1].u;
                  const b = 6 - c - d; // since 0 + b + c + d = 6
                  const findVert = (p: number, q: number): number => {
                    const hit = edgeHits.find((h) => (h.u === p && h.v === q) || (h.u === q && h.v === p));
                    return hit !== undefined ? hit.vert : -1;
                  };
                  const eAC = findVert(0, c);
                  const eAD = findVert(0, d);
                  const eBC = findVert(b, c);
                  const eBD = findVert(b, d);
                  pushOrientedTri(eAC, eAD, eBD);
                  pushOrientedTri(eAC, eBD, eBC);
                }
              }
            } else {
              // Mixed exact-zero corners + crossed edges: collect distinct surface vertices
              const surfVerts: number[] = [];
              for (const m of zeroCorners) {
                const c = tet[m];
                const vIdx = getExactNodeVertex(cIdx[c], cX[c], cY[c], cZ[c]);
                if (!surfVerts.includes(vIdx)) surfVerts.push(vIdx);
              }
              for (const h of edgeHits) {
                if (!surfVerts.includes(h.vert)) surfVerts.push(h.vert);
              }
              if (surfVerts.length === 3) {
                pushOrientedTri(surfVerts[0], surfVerts[1], surfVerts[2]);
              }
            }
          }
          continue;
        }

        for (let tIdx = 0; tIdx < 6; tIdx += 1) {
          const tet = KUHN_TETS[tIdx];
          const inside: number[] = [];
          const outside: number[] = [];
          for (let m = 0; m < 4; m += 1) {
            const corner = tet[m];
            if ((cVal[corner] ?? 0) < 0) inside.push(corner);
            else outside.push(corner);
          }

          const inCount = inside.length;
          if (inCount === 0 || inCount === 4) continue;

          const edge = (ca: number, cb: number): number => getEdgeVertex(
            cIdx[ca],
            cIdx[cb],
            cX[ca],
            cY[ca],
            cZ[ca],
            cX[cb],
            cY[cb],
            cZ[cb],
            cVal[ca],
            cVal[cb],
          );

          if (inCount === 1) {
            const a = inside[0];
            const b = outside[0];
            const c = outside[1];
            const d = outside[2];
            pushOrientedTri(edge(a, b), edge(a, c), edge(a, d));
          } else if (inCount === 3) {
            const a = outside[0];
            const b = inside[0];
            const c = inside[1];
            const d = inside[2];
            pushOrientedTri(edge(a, b), edge(a, c), edge(a, d));
          } else {
            // 2 inside, 2 outside -> quad split into 2 triangles
            const a = inside[0];
            const b = inside[1];
            const c = outside[0];
            const d = outside[1];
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

  const rawVertexCount = posList.length / 3;
  const hasTriangles = triList.length >= 3;

  // Compact out any vertices not referenced by a valid triangle (e.g. when adjacent edges were unresolved)
  let positions: Float32Array;
  let normals: Float32Array;
  let indices: Uint32Array;
  let vertexCount: number;

  if (!hasTriangles) {
    vertexCount = 0;
    positions = new Float32Array(0);
    normals = new Float32Array(0);
    indices = new Uint32Array(0);
  } else if (unresolvedEdges > 0) {
    const remap = new Int32Array(rawVertexCount);
    remap.fill(-1);
    const compactPos: number[] = [];
    const compactNorm: number[] = [];
    indices = new Uint32Array(triList.length);
    let nextIdx = 0;
    for (let t = 0; t < triList.length; t += 1) {
      const oldIdx = triList[t];
      let mapped = remap[oldIdx];
      if (mapped === -1) {
        mapped = nextIdx++;
        remap[oldIdx] = mapped;
        const o = oldIdx * 3;
        compactPos.push(posList[o], posList[o + 1], posList[o + 2]);
        compactNorm.push(normList[o], normList[o + 1], normList[o + 2]);
      }
      indices[t] = mapped;
    }
    vertexCount = nextIdx;
    positions = new Float32Array(compactPos);
    normals = new Float32Array(compactNorm);
  } else {
    vertexCount = rawVertexCount;
    positions = new Float32Array(posList);
    normals = new Float32Array(normList);
    indices = new Uint32Array(triList);
  }

  const valid = new Uint8Array(vertexCount);
  valid.fill(1);

  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  for (let v = 0; v < vertexCount; v += 1) {
    const o = v * 3;
    const px = positions[o];
    const py = positions[o + 1];
    const pz = positions[o + 2];
    if (px < minX) minX = px;
    if (px > maxX) maxX = px;
    if (py < minY) minY = py;
    if (py > maxY) maxY = py;
    if (pz < minZ) minZ = pz;
    if (pz > maxZ) maxZ = pz;
  }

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
      const i0 = indices[t] * 3;
      const i1 = indices[t + 1] * 3;
      const i2 = indices[t + 2] * 3;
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

  const implicitMeta: ImplicitSamplingMeta = {
    status: classifyImplicitStatus(hasTriangles, unresolvedEdges, budgetExhaustedEdges, nonFiniteCells),
    confirmedEdges,
    unresolvedEdges,
    budgetExhaustedEdges,
    nonFiniteCells,
    edgeEvaluations,
    resolution,
  };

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
    implicitMeta,
  };
}
