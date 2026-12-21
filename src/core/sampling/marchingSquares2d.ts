import { FastVizError } from "../errors";
import type { CompiledExpression } from "../expr";
import type { CurveData, ImplicitSamplingMeta, ImplicitSamplingStatus, Range } from "../types";
import { resolveImplicitEdge } from "./implicitEdge";
import { resolveSameSignEdgeRoot } from "./implicitSameSign";
import { LIMITS } from "./limits";

export interface SampleImplicit2DOptions {
  /** Experimental isolated path for same-sign even-multiplicity roots (default: false). */
  experimentalSameSignRoots?: boolean;
}

const CASE_SEGMENTS: ReadonlyArray<ReadonlyArray<readonly [number, number]>> = [
  [],                 // 0: 0000
  [[3, 0]],           // 1: 0001 (v00 >= 0)
  [[0, 1]],           // 2: 0010 (v10 >= 0)
  [[3, 1]],           // 3: 0011 (v00, v10)
  [[1, 2]],           // 4: 0100 (v11 >= 0)
  [],                 // 5: 0101 (saddle, disambiguated via cell center)
  [[0, 2]],           // 6: 0110 (v10, v11)
  [[3, 2]],           // 7: 0111 (only v01 < 0)
  [[2, 3]],           // 8: 1000 (v01 >= 0)
  [[2, 0]],           // 9: 1001 (v00, v01)
  [],                 // 10: 1010 (saddle, disambiguated via cell center)
  [[2, 1]],           // 11: 1011 (only v11 < 0)
  [[1, 3]],           // 12: 1100 (v01, v11)
  [[1, 0]],           // 13: 1101 (only v10 < 0)
  [[0, 3]],           // 14: 1110 (only v00 < 0)
  [],                 // 15: 1111
];

const EDGE_UNRESOLVED = -1;
const EDGE_NONE = -2;

function assertRange(range: Range, label: string): void {
  if (!Number.isFinite(range.min) || !Number.isFinite(range.max) || !(range.min < range.max)) {
    throw new FastVizError("CONFIG_INVALID", `${label}必须是有限且递增的范围。`);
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
 * 2D 隐式等值线采样（Marching Squares）：
 * 1. 在 (res + 1) × (res + 1) 网格上求值 F(x, y) - iso；
 * 2. 按规范化端点网格 ID 缓存共享边求交（含残差回代与极点/跳变剔除），并统一去重精确网格顶点；
 * 3. 对鞍点单元（Case 5 / 10）求取单元中心精确符号消歧；
 * 4. 跳过依赖未决边的线段，保留其余有效分支，并基于邻接表将线段拼接为连续折线（以 NaN 分隔分支）。
 */
export function sampleImplicit2D(
  expr: CompiledExpression,
  xRange: Range,
  yRange: Range,
  iso: number,
  resolution: number,
  paramValues: number[],
  options?: SampleImplicit2DOptions,
): CurveData {
  assertRange(xRange, "x");
  assertRange(yRange, "y");
  if (!Number.isFinite(iso)) {
    throw new FastVizError("CONFIG_INVALID", "iso 等值面阈值必须是有限数。");
  }
  if (
    !Number.isInteger(resolution)
    || resolution < LIMITS.minImplicitResolution2D
    || resolution > LIMITS.maxImplicitResolution2D
  ) {
    throw new FastVizError(
      "CONFIG_LIMIT",
      `2D 隐函数分辨率必须是 ${LIMITS.minImplicitResolution2D} 到 ${LIMITS.maxImplicitResolution2D} 之间的整数。`,
    );
  }
  if (expr.variables.length !== 2 + paramValues.length) {
    throw new FastVizError("DATA_INVALID", "隐函数表达式变量数量与参数值数量不匹配。");
  }

  const vars = new Float64Array(2 + paramValues.length);
  for (let i = 0; i < paramValues.length; i += 1) {
    const val = paramValues[i];
    if (val === undefined || !Number.isFinite(val)) {
      throw new FastVizError("CONFIG_INVALID", "参数值必须是有限数。");
    }
    vars[2 + i] = val;
  }

  const nx = resolution;
  const ny = resolution;
  const cols = nx + 1;
  const rows = ny + 1;
  const totalNodes = cols * rows;
  const dx = (xRange.max - xRange.min) / nx;
  const dy = (yRange.max - yRange.min) / ny;

  const field = new Float64Array(totalNodes);
  for (let j = 0; j < rows; j += 1) {
    const y = j === ny ? yRange.max : yRange.min + j * dy;
    vars[1] = y;
    const rowOffset = j * cols;
    for (let i = 0; i < cols; i += 1) {
      vars[0] = i === nx ? xRange.max : xRange.min + i * dx;
      const val = expr.evaluate(vars);
      field[rowOffset + i] = Number.isFinite(val) ? val - iso : Number.NaN;
    }
  }

  const edgeCache = new Map<number, number>();
  const exactNodeVertex = new Map<number, number>();
  const vertexX: number[] = [];
  const vertexY: number[] = [];
  const segStart: number[] = [];
  const segEnd: number[] = [];

  let remainingBudget: number = LIMITS.maxImplicitEdgeEvals2D;
  let confirmedEdges = 0;
  let unresolvedEdges = 0;
  let budgetExhaustedEdges = 0;
  let nonFiniteCells = 0;
  let edgeEvaluations = 0;

  const getExactNodeVertex = (nodeId: number, x: number, y: number): number => {
    const existing = exactNodeVertex.get(nodeId);
    if (existing !== undefined) return existing;
    const idx = vertexX.length;
    vertexX.push(x);
    vertexY.push(y);
    exactNodeVertex.set(nodeId, idx);
    return idx;
  };

  const getEdgeVertex = (
    nodeA: number,
    nodeB: number,
    ax: number,
    ay: number,
    bx: number,
    by: number,
    va: number,
    vb: number,
  ): number => {
    let loNode = nodeA;
    let hiNode = nodeB;
    let x0 = ax;
    let y0 = ay;
    let x1 = bx;
    let y1 = by;
    let g0 = va;
    let g1 = vb;
    if (loNode > hiNode) {
      loNode = nodeB;
      hiNode = nodeA;
      x0 = bx;
      y0 = by;
      x1 = ax;
      y1 = ay;
      g0 = vb;
      g1 = va;
    }

    const edgeKey = loNode * totalNodes + hiNode;
    const cached = edgeCache.get(edgeKey);
    if (cached !== undefined) return cached;

    const spanX = x1 - x0;
    const spanY = y1 - y0;
    const res = resolveImplicitEdge(
      g0,
      g1,
      (t) => {
        vars[0] = x0 + t * spanX;
        vars[1] = y0 + t * spanY;
        const val = expr.evaluate(vars);
        return Number.isFinite(val) ? val - iso : Number.NaN;
      },
      remainingBudget,
    );
    edgeEvaluations += res.evaluations;
    remainingBudget = Math.max(0, remainingBudget - res.evaluations);

    if (res.status === "root") {
      confirmedEdges += 1;
      let vIdx: number;
      if (res.exactEndpoint === "start" || res.t <= 1e-12) {
        vIdx = getExactNodeVertex(loNode, x0, y0);
      } else if (res.exactEndpoint === "end" || res.t >= 1 - 1e-12) {
        vIdx = getExactNodeVertex(hiNode, x1, y1);
      } else {
        vIdx = vertexX.length;
        vertexX.push(x0 + res.t * spanX);
        vertexY.push(y0 + res.t * spanY);
      }
      edgeCache.set(edgeKey, vIdx);
      return vIdx;
    }

    if (res.status === "unresolved") {
      unresolvedEdges += 1;
      if (res.reason === "budget-exhausted") {
        budgetExhaustedEdges += 1;
      }
      edgeCache.set(edgeKey, EDGE_UNRESOLVED);
      return EDGE_UNRESOLVED;
    }

    edgeCache.set(edgeKey, EDGE_NONE);
    return EDGE_NONE;
  };

  const experimentalSameSign = options?.experimentalSameSignRoots === true;
  const sameSignEdgeCache = experimentalSameSign ? new Map<number, number>() : null;

  const getSameSignEdgeVertex = (
    nodeA: number,
    nodeB: number,
    ax: number,
    ay: number,
    bx: number,
    by: number,
    va: number,
    vb: number,
    gPrev: number | undefined,
    gNext: number | undefined,
  ): number => {
    if (sameSignEdgeCache === null) return EDGE_NONE;
    let loNode = nodeA;
    let hiNode = nodeB;
    let x0 = ax;
    let y0 = ay;
    let x1 = bx;
    let y1 = by;
    let g0 = va;
    let g1 = vb;
    let prevVal = gPrev;
    let nextVal = gNext;
    if (loNode > hiNode) {
      loNode = nodeB;
      hiNode = nodeA;
      x0 = bx;
      y0 = by;
      x1 = ax;
      y1 = ay;
      g0 = vb;
      g1 = va;
      prevVal = gNext;
      nextVal = gPrev;
    }

    const edgeKey = loNode * totalNodes + hiNode;
    const cached = sameSignEdgeCache.get(edgeKey);
    if (cached !== undefined) return cached;

    const spanX = x1 - x0;
    const spanY = y1 - y0;
    const res = resolveSameSignEdgeRoot(
      g0,
      g1,
      (t) => {
        vars[0] = x0 + t * spanX;
        vars[1] = y0 + t * spanY;
        const val = expr.evaluate(vars);
        return Number.isFinite(val) ? val - iso : Number.NaN;
      },
      remainingBudget,
      { gPrev: prevVal, gNext: nextVal },
    );
    edgeEvaluations += res.evaluations;
    remainingBudget = Math.max(0, remainingBudget - res.evaluations);

    if (res.status === "root") {
      confirmedEdges += 1;
      let vIdx: number;
      if (res.t <= 1e-12) {
        vIdx = getExactNodeVertex(loNode, x0, y0);
      } else if (res.t >= 1 - 1e-12) {
        vIdx = getExactNodeVertex(hiNode, x1, y1);
      } else {
        vIdx = vertexX.length;
        vertexX.push(x0 + res.t * spanX);
        vertexY.push(y0 + res.t * spanY);
      }
      sameSignEdgeCache.set(edgeKey, vIdx);
      return vIdx;
    }

    if (res.status === "unresolved") {
      unresolvedEdges += 1;
      if (res.reason === "budget-exhausted") {
        budgetExhaustedEdges += 1;
      }
      sameSignEdgeCache.set(edgeKey, EDGE_UNRESOLVED);
      return EDGE_UNRESOLVED;
    }

    sameSignEdgeCache.set(edgeKey, EDGE_NONE);
    return EDGE_NONE;
  };

  for (let j = 0; j < ny; j += 1) {
    const y0 = yRange.min + j * dy;
    const y1 = j === ny - 1 ? yRange.max : yRange.min + (j + 1) * dy;
    const row0 = j * cols;
    const row1 = (j + 1) * cols;

    for (let i = 0; i < nx; i += 1) {
      const id00 = row0 + i;
      const id10 = row0 + i + 1;
      const id11 = row1 + i + 1;
      const id01 = row1 + i;

      const v00 = field[id00];
      const v10 = field[id10];
      const v11 = field[id11];
      const v01 = field[id01];

      if (!Number.isFinite(v00) || !Number.isFinite(v10) || !Number.isFinite(v11) || !Number.isFinite(v01)) {
        nonFiniteCells += 1;
        continue;
      }

      const mask = (v00 >= 0 ? 1 : 0)
        | (v10 >= 0 ? 2 : 0)
        | (v11 >= 0 ? 4 : 0)
        | (v01 >= 0 ? 8 : 0);

      if (mask === 0 || mask === 15) {
        if (!experimentalSameSign) continue;

        const x0 = xRange.min + i * dx;
        const x1 = i === nx - 1 ? xRange.max : xRange.min + (i + 1) * dx;
        const hits: number[] = [];
        const addHit = (vIdx: number): void => {
          if (vIdx >= 0 && !hits.includes(vIdx)) hits.push(vIdx);
        };

        // Include exact-zero grid vertices if any (skip constant-zero cells where all 4 corners are 0)
        const zeroCount = (v00 === 0 ? 1 : 0) + (v10 === 0 ? 1 : 0) + (v11 === 0 ? 1 : 0) + (v01 === 0 ? 1 : 0);
        if (zeroCount === 4) continue;
        if (v00 === 0) addHit(getExactNodeVertex(id00, x0, y0));
        if (v10 === 0) addHit(getExactNodeVertex(id10, x1, y0));
        if (v11 === 0) addHit(getExactNodeVertex(id11, x1, y1));
        if (v01 === 0) addHit(getExactNodeVertex(id01, x0, y1));

        // Probe strictly same-sign edges with immediate 1D neighbor valley context
        if (v00 !== 0 && v10 !== 0) {
          addHit(getSameSignEdgeVertex(
            id00, id10, x0, y0, x1, y0, v00, v10,
            i > 0 ? field[row0 + i - 1] : undefined,
            i + 2 < cols ? field[row0 + i + 2] : undefined,
          ));
        }
        if (v10 !== 0 && v11 !== 0) {
          addHit(getSameSignEdgeVertex(
            id10, id11, x1, y0, x1, y1, v10, v11,
            j > 0 ? field[(j - 1) * cols + i + 1] : undefined,
            j + 2 < rows ? field[(j + 2) * cols + i + 1] : undefined,
          ));
        }
        if (v01 !== 0 && v11 !== 0) {
          addHit(getSameSignEdgeVertex(
            id01, id11, x0, y1, x1, y1, v01, v11,
            i > 0 ? field[row1 + i - 1] : undefined,
            i + 2 < cols ? field[row1 + i + 2] : undefined,
          ));
        }
        if (v00 !== 0 && v01 !== 0) {
          addHit(getSameSignEdgeVertex(
            id00, id01, x0, y0, x0, y1, v00, v01,
            j > 0 ? field[(j - 1) * cols + i] : undefined,
            j + 2 < rows ? field[(j + 2) * cols + i] : undefined,
          ));
        }

        if (hits.length === 2) {
          segStart.push(hits[0]);
          segEnd.push(hits[1]);
        }
        continue;
      }

      const x0 = xRange.min + i * dx;
      const x1 = i === nx - 1 ? xRange.max : xRange.min + (i + 1) * dx;

      let pairs: ReadonlyArray<readonly [number, number]>;
      if (mask === 5 || mask === 10) {
        vars[0] = (x0 + x1) * 0.5;
        vars[1] = (y0 + y1) * 0.5;
        const centerVal = expr.evaluate(vars);
        if (!Number.isFinite(centerVal)) {
          nonFiniteCells += 1;
          continue;
        }
        const vc = centerVal - iso;
        if (mask === 5) {
          pairs = vc >= 0 ? [[0, 1], [2, 3]] : [[3, 0], [1, 2]];
        } else {
          pairs = vc >= 0 ? [[3, 0], [1, 2]] : [[0, 1], [2, 3]];
        }
      } else {
        pairs = CASE_SEGMENTS[mask]!;
      }

      const resolveEdge = (edge: number): number => {
        switch (edge) {
          case 0: // bottom: v00 -> v10
            return getEdgeVertex(id00, id10, x0, y0, x1, y0, v00, v10);
          case 1: // right: v10 -> v11
            return getEdgeVertex(id10, id11, x1, y0, x1, y1, v10, v11);
          case 2: // top: v01 -> v11
            return getEdgeVertex(id01, id11, x0, y1, x1, y1, v01, v11);
          default: // 3: left: v00 -> v01
            return getEdgeVertex(id00, id01, x0, y0, x0, y1, v00, v01);
        }
      };

      for (const [edgeA, edgeB] of pairs) {
        const u = resolveEdge(edgeA);
        const v = resolveEdge(edgeB);
        if (u >= 0 && v >= 0 && u !== v) {
          segStart.push(u);
          segEnd.push(v);
        }
      }
    }
  }

  const segCount = segStart.length;
  const implicitMeta: ImplicitSamplingMeta = {
    status: classifyImplicitStatus(segCount > 0, unresolvedEdges, budgetExhaustedEdges, nonFiniteCells),
    confirmedEdges,
    unresolvedEdges,
    budgetExhaustedEdges,
    nonFiniteCells,
    edgeEvaluations,
    resolution,
  };

  if (segCount === 0) {
    return { points: new Float64Array(0), yFinite: null, implicitMeta };
  }

  // Build vertex adjacency lists for exact O(E) polyline stitching
  const vertCount = vertexX.length;
  const adj: number[][] = Array.from({ length: vertCount }, () => []);
  for (let s = 0; s < segCount; s += 1) {
    const u = segStart[s];
    const v = segEnd[s];
    adj[u].push(s);
    adj[v].push(s);
  }

  const used = new Uint8Array(segCount);
  const out: number[] = [];
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  const pushVertex = (vIdx: number): void => {
    const x = vertexX[vIdx];
    const y = vertexY[vIdx];
    out.push(x, y);
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  };

  const traceFrom = (startVertex: number, firstSeg: number): void => {
    if (out.length > 0) {
      out.push(Number.NaN, Number.NaN);
    }
    used[firstSeg] = 1;
    let current = segStart[firstSeg] === startVertex ? segEnd[firstSeg] : segStart[firstSeg];
    pushVertex(startVertex);
    pushVertex(current);

    while (true) {
      const incident = adj[current];
      let nextSeg = -1;
      for (let k = 0; k < incident.length; k += 1) {
        const cand = incident[k];
        if (used[cand] === 0) {
          nextSeg = cand;
          break;
        }
      }
      if (nextSeg === -1) break;
      used[nextSeg] = 1;
      const nextVert = segStart[nextSeg] === current ? segEnd[nextSeg] : segStart[nextSeg];
      pushVertex(nextVert);
      current = nextVert;
    }
  };

  // Pass 1: open contours (start from degree-1 vertices)
  for (let v = 0; v < vertCount; v += 1) {
    const incident = adj[v];
    if (incident.length === 1) {
      const s = incident[0];
      if (used[s] === 0) {
        traceFrom(v, s);
      }
    }
  }

  // Pass 2: closed contours and remaining branches
  for (let s = 0; s < segCount; s += 1) {
    if (used[s] === 0) {
      traceFrom(segStart[s], s);
    }
  }

  const yFinite = Number.isFinite(minY) && Number.isFinite(maxY) ? { min: minY, max: maxY } : null;
  return { points: Float64Array.from(out), yFinite, implicitMeta };
}
