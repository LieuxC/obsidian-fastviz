import { FastVizError } from "../errors";
import type { CompiledExpression } from "../expr";
import { LIMITS } from "./limits";
import type { CurveData, Range } from "../types";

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

function assertRange(range: Range, label: string): void {
  if (!Number.isFinite(range.min) || !Number.isFinite(range.max) || !(range.min < range.max)) {
    throw new FastVizError("CONFIG_INVALID", `${label}必须是有限且递增的范围。`);
  }
}

function interpFraction(va: number, vb: number): number {
  const denom = va - vb;
  if (!Number.isFinite(denom) || Math.abs(denom) < 1e-15) return 0.5;
  const t = va / denom;
  return t <= 0 ? 0 : t >= 1 ? 1 : t;
}

/**
 * 2D 隐式等值线采样（Marching Squares）：
 * 1. 在 (res + 1) × (res + 1) 网格上求值 F(x, y) - iso；
 * 2. 对鞍点单元（Case 5 / 10）求取单元中心精确符号消歧；
 * 3. 基于网格边 ID 精确邻接表将离散线段拼接为连续折线（以 NaN 分隔分支）。
 */
export function sampleImplicit2D(
  expr: CompiledExpression,
  xRange: Range,
  yRange: Range,
  iso: number,
  resolution: number,
  paramValues: number[],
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
  const dx = (xRange.max - xRange.min) / nx;
  const dy = (yRange.max - yRange.min) / ny;

  const field = new Float64Array(cols * rows);
  for (let j = 0; j < rows; j += 1) {
    const y = j === ny ? yRange.max : yRange.min + j * dy;
    vars[1] = y;
    const rowOffset = j * cols;
    for (let i = 0; i < cols; i += 1) {
      vars[0] = i === nx ? xRange.max : xRange.min + i * dx;
      field[rowOffset + i] = expr.evaluate(vars) - iso;
    }
  }

  const horizontalCount = rows * nx;
  const edgeToVertex = new Map<number, number>();
  const vertexX: number[] = [];
  const vertexY: number[] = [];
  const segStart: number[] = [];
  const segEnd: number[] = [];

  const getEdgeVertex = (
    edgeId: number,
    ax: number,
    ay: number,
    bx: number,
    by: number,
    va: number,
    vb: number,
  ): number => {
    const existing = edgeToVertex.get(edgeId);
    if (existing !== undefined) return existing;
    const t = interpFraction(va, vb);
    const idx = vertexX.length;
    vertexX.push(ax + t * (bx - ax));
    vertexY.push(ay + t * (by - ay));
    edgeToVertex.set(edgeId, idx);
    return idx;
  };

  const evaluateCenter = (cx: number, cy: number, fallback: number): number => {
    vars[0] = cx;
    vars[1] = cy;
    const value = expr.evaluate(vars) - iso;
    return Number.isFinite(value) ? value : fallback;
  };

  for (let j = 0; j < ny; j += 1) {
    const y0 = yRange.min + j * dy;
    const y1 = j === ny - 1 ? yRange.max : yRange.min + (j + 1) * dy;
    const row0 = j * cols;
    const row1 = (j + 1) * cols;

    for (let i = 0; i < nx; i += 1) {
      const v00 = field[row0 + i]!;
      const v10 = field[row0 + i + 1]!;
      const v11 = field[row1 + i + 1]!;
      const v01 = field[row1 + i]!;

      if (!Number.isFinite(v00) || !Number.isFinite(v10) || !Number.isFinite(v11) || !Number.isFinite(v01)) {
        continue;
      }

      const mask = (v00 >= 0 ? 1 : 0)
        | (v10 >= 0 ? 2 : 0)
        | (v11 >= 0 ? 4 : 0)
        | (v01 >= 0 ? 8 : 0);

      if (mask === 0 || mask === 15) continue;

      const x0 = xRange.min + i * dx;
      const x1 = i === nx - 1 ? xRange.max : xRange.min + (i + 1) * dx;

      let pairs: ReadonlyArray<readonly [number, number]>;
      if (mask === 5) {
        const vc = evaluateCenter((x0 + x1) * 0.5, (y0 + y1) * 0.5, (v00 + v10 + v11 + v01) * 0.25);
        pairs = vc >= 0 ? [[0, 1], [2, 3]] : [[3, 0], [1, 2]];
      } else if (mask === 10) {
        const vc = evaluateCenter((x0 + x1) * 0.5, (y0 + y1) * 0.5, (v00 + v10 + v11 + v01) * 0.25);
        pairs = vc >= 0 ? [[3, 0], [1, 2]] : [[0, 1], [2, 3]];
      } else {
        pairs = CASE_SEGMENTS[mask]!;
      }

      const resolveEdge = (edge: number): number => {
        switch (edge) {
          case 0: // bottom: v00 -> v10
            return getEdgeVertex(j * nx + i, x0, y0, x1, y0, v00, v10);
          case 1: // right: v10 -> v11
            return getEdgeVertex(horizontalCount + j * cols + (i + 1), x1, y0, x1, y1, v10, v11);
          case 2: // top: v01 -> v11
            return getEdgeVertex((j + 1) * nx + i, x0, y1, x1, y1, v01, v11);
          default: // 3: left: v00 -> v01
            return getEdgeVertex(horizontalCount + j * cols + i, x0, y0, x0, y1, v00, v01);
        }
      };

      for (const [edgeA, edgeB] of pairs) {
        const u = resolveEdge(edgeA);
        const v = resolveEdge(edgeB);
        if (u !== v) {
          segStart.push(u);
          segEnd.push(v);
        }
      }
    }
  }

  const segCount = segStart.length;
  if (segCount === 0) {
    return { points: new Float64Array(0), yFinite: null };
  }

  // Build vertex adjacency lists for exact O(E) polyline stitching
  const vertCount = vertexX.length;
  const adj: number[][] = Array.from({ length: vertCount }, () => []);
  for (let s = 0; s < segCount; s += 1) {
    const u = segStart[s]!;
    const v = segEnd[s]!;
    adj[u]!.push(s);
    adj[v]!.push(s);
  }

  const used = new Uint8Array(segCount);
  const out: number[] = [];
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  const pushVertex = (vIdx: number): void => {
    const x = vertexX[vIdx]!;
    const y = vertexY[vIdx]!;
    out.push(x, y);
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  };

  const traceFrom = (startVertex: number, firstSeg: number): void => {
    if (out.length > 0) {
      out.push(Number.NaN, Number.NaN);
    }
    used[firstSeg] = 1;
    let current = segStart[firstSeg] === startVertex ? segEnd[firstSeg]! : segStart[firstSeg]!;
    pushVertex(startVertex);
    pushVertex(current);

    while (true) {
      const incident = adj[current]!;
      let nextSeg = -1;
      for (let k = 0; k < incident.length; k += 1) {
        const cand = incident[k]!;
        if (used[cand] === 0) {
          nextSeg = cand;
          break;
        }
      }
      if (nextSeg === -1) break;
      used[nextSeg] = 1;
      const nextVert = segStart[nextSeg] === current ? segEnd[nextSeg]! : segStart[nextSeg]!;
      pushVertex(nextVert);
      current = nextVert;
    }
  };

  // Pass 1: open contours (start from degree-1 vertices)
  for (let v = 0; v < vertCount; v += 1) {
    const incident = adj[v]!;
    if (incident.length === 1) {
      const s = incident[0]!;
      if (used[s] === 0) {
        traceFrom(v, s);
      }
    }
  }

  // Pass 2: closed contours and remaining branches
  for (let s = 0; s < segCount; s += 1) {
    if (used[s] === 0) {
      traceFrom(segStart[s]!, s);
    }
  }

  const yFinite = Number.isFinite(minY) && Number.isFinite(maxY) ? { min: minY, max: maxY } : null;
  return { points: Float64Array.from(out), yFinite };
}
