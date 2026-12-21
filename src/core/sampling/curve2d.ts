import { FastVizError } from "../errors";
import type { CompiledExpression } from "../expr";
import { autoRange } from "./autoRange";
import { LIMITS } from "./limits";
import type {
  CurveData,
  Fill2DData,
  FillCondition2D,
  FillPolygon2D,
  Point2DData,
  Range,
  ReferenceIntegralResult,
  Riemann2DData,
  RiemannCell2D,
  RiemannMethod,
  RiemannSumStatus,
  Vector2DData,
} from "../types";

const FILL_SAMPLES = 256;
const INITIAL_ADAPTIVE_PANELS = 8;
const ASYMMETRIC_PROBE_T1 = 0.317;
const ASYMMETRIC_PROBE_T2 = 0.731;

function assertRange(range: Range, label: string): void {
  if (!Number.isFinite(range.min) || !Number.isFinite(range.max) || !(range.min < range.max)) {
    throw new FastVizError("CONFIG_INVALID", `${label}必须是有限且递增的范围。`);
  }
}

function makeVariables(expression: CompiledExpression, paramValues: number[], first: number): Float64Array {
  if (expression.variables.length !== paramValues.length + 1) {
    throw new FastVizError("DATA_INVALID", "表达式变量数量与参数值数量不匹配。");
  }
  const vars = new Float64Array(expression.variables.length);
  vars[0] = first;
  for (let i = 0; i < paramValues.length; i += 1) {
    const value = paramValues[i];
    if (value === undefined || !Number.isFinite(value)) {
      throw new FastVizError("CONFIG_INVALID", "参数值必须是有限数。");
    }
    vars[i + 1] = value;
  }
  return vars;
}

function finiteRange(points: readonly number[]): Range | null {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (let index = 1; index < points.length; index += 2) {
    const value = points[index];
    if (value !== undefined && Number.isFinite(value)) {
      min = Math.min(min, value);
      max = Math.max(max, value);
    }
  }
  return Number.isFinite(min) && Number.isFinite(max) ? { min, max } : null;
}

function toCurveData(points: number[]): CurveData {
  return { points: Float64Array.from(points), yFinite: finiteRange(points) };
}

/** 对显式函数 y=f(x) 做有界自适应采样，并在定义域边界和跳跃处写入断点。 */
export function sampleFunction2D(
  expr: CompiledExpression,
  x: Range,
  paramValues: number[],
  yHint: Range | null,
): CurveData {
  assertRange(x, "x");
  if (yHint !== null) assertRange(yHint, "y");
  const vars = makeVariables(expr, paramValues, x.min);
  const evaluate = (value: number): number => {
    vars[0] = value;
    return expr.evaluate(vars);
  };

  const initialX = new Float64Array(LIMITS.initialSamples2D + 1);
  const initialY = new Float64Array(LIMITS.initialSamples2D + 1);
  const initialFinite: number[] = [];
  for (let index = 0; index <= LIMITS.initialSamples2D; index += 1) {
    const value = x.min + (x.max - x.min) * index / LIMITS.initialSamples2D;
    const y = evaluate(value);
    initialX[index] = value;
    initialY[index] = y;
    if (Number.isFinite(y)) initialFinite.push(y);
  }

  const estimatedRange = yHint ?? autoRange(initialFinite, null, 0.02, 0.98);
  const visibleSpan = estimatedRange.max - estimatedRange.min;
  if (!Number.isFinite(visibleSpan) || !(visibleSpan > 0)) {
    throw new FastVizError("CONFIG_INVALID", "y 范围跨度必须是有限正数。");
  }

  const points: number[] = [];
  let capped = false;
  const appendPoint = (pointX: number, pointY: number): void => {
    if (points.length / 2 >= LIMITS.maxSamples2D) {
      capped = true;
      return;
    }
    points.push(pointX, pointY);
    if (points.length / 2 >= LIMITS.maxSamples2D) capped = true;
  };
  const appendBreak = (pointX: number): void => {
    const lastY = points.at(-1);
    if (lastY !== undefined && Number.isNaN(lastY)) return;
    appendPoint(pointX, Number.NaN);
  };

  const refine = (a: number, ya: number, b: number, yb: number, depth: number): void => {
    if (capped) return;
    const midpoint = a + (b - a) / 2;
    const ym = evaluate(midpoint);
    if (![ya, yb, ym].every(Number.isFinite)) {
      if (depth < LIMITS.maxSubdivisionDepth) {
        refine(a, ya, midpoint, ym, depth + 1);
        refine(midpoint, ym, b, yb, depth + 1);
      } else {
        if (Number.isFinite(ya)) appendPoint(a, ya);
        appendBreak(midpoint);
      }
      return;
    }

    const low = Math.min(ya, yb) - 0.1 * visibleSpan;
    const high = Math.max(ya, yb) + 0.1 * visibleSpan;
    const jump = Math.abs(yb - ya) > 0.5 * visibleSpan && (ym < low || ym > high);
    if (jump) {
      if (depth < LIMITS.maxSubdivisionDepth) {
        refine(a, ya, midpoint, ym, depth + 1);
        refine(midpoint, ym, b, yb, depth + 1);
      } else {
        appendPoint(a, ya);
        appendBreak(midpoint);
      }
      return;
    }

    const linearMidpoint = (ya + yb) / 2;
    const error = Math.abs(ym - linearMidpoint);
    if (error > 0.002 * visibleSpan && depth < LIMITS.maxSubdivisionDepth) {
      refine(a, ya, midpoint, ym, depth + 1);
      refine(midpoint, ym, b, yb, depth + 1);
      return;
    }
    appendPoint(a, ya);
  };

  for (let index = 0; index < LIMITS.initialSamples2D && !capped; index += 1) {
    const a = initialX[index];
    const ya = initialY[index];
    const b = initialX[index + 1];
    const yb = initialY[index + 1];
    if (a === undefined || ya === undefined || b === undefined || yb === undefined) continue;
    refine(a, ya, b, yb, 0);
  }

  const lastX = initialX[LIMITS.initialSamples2D];
  const lastY = initialY[LIMITS.initialSamples2D];
  if (lastX !== undefined && lastY !== undefined && !capped && Number.isFinite(lastY)) {
    appendPoint(lastX, lastY);
  }

  return toCurveData(points);
}

/** 内部自适应 2D 参数曲线细分引擎（初始 192 段 + 最大深度 6 递归中点细分，上限 maxSamples2D）。 */
function sampleAdaptiveParametric2D(
  evaluatePoint: (param: number, out: Float64Array) => void,
  range: Range,
  label: string,
  view: { x: Range; y: Range },
): CurveData {
  assertRange(range, label);
  assertRange(view.x, "x");
  assertRange(view.y, "y");
  const xViewSpan = view.x.max - view.x.min;
  const yViewSpan = view.y.max - view.y.min;
  const viewDiagonal = Math.hypot(xViewSpan, yViewSpan);
  const breakDistance = viewDiagonal * 0.5;
  if (!Number.isFinite(breakDistance) || !(viewDiagonal > 0)) {
    throw new FastVizError("CONFIG_INVALID", "视图范围跨度必须是有限正数。");
  }

  const initialCount = LIMITS.initialParametricSamples2D;
  const initialT = new Float64Array(initialCount + 1);
  const initialX = new Float64Array(initialCount + 1);
  const initialY = new Float64Array(initialCount + 1);
  const pair = new Float64Array(2);

  let curveMinX = Number.POSITIVE_INFINITY;
  let curveMaxX = Number.NEGATIVE_INFINITY;
  let curveMinY = Number.POSITIVE_INFINITY;
  let curveMaxY = Number.NEGATIVE_INFINITY;

  for (let index = 0; index <= initialCount; index += 1) {
    const param = range.min + (range.max - range.min) * index / initialCount;
    evaluatePoint(param, pair);
    const px = pair[0] ?? Number.NaN;
    const py = pair[1] ?? Number.NaN;
    initialT[index] = param;
    initialX[index] = px;
    initialY[index] = py;
    if (Number.isFinite(px) && Number.isFinite(py)) {
      if (px < curveMinX) curveMinX = px;
      if (px > curveMaxX) curveMaxX = px;
      if (py < curveMinY) curveMinY = py;
      if (py > curveMaxY) curveMaxY = py;
    }
  }

  const curveXSpan = Number.isFinite(curveMaxX - curveMinX) && curveMaxX > curveMinX
    ? curveMaxX - curveMinX
    : xViewSpan;
  const curveYSpan = Number.isFinite(curveMaxY - curveMinY) && curveMaxY > curveMinY
    ? curveMaxY - curveMinY
    : yViewSpan;
  const normX = Math.max(1e-9, Math.min(xViewSpan, curveXSpan));
  const normY = Math.max(1e-9, Math.min(yViewSpan, curveYSpan));
  const minChordForSagitta = 1e-7 * Math.min(viewDiagonal, Math.hypot(curveXSpan, curveYSpan) || viewDiagonal);

  const points: number[] = [];
  let capped = false;
  const appendPoint = (pointX: number, pointY: number): void => {
    if (points.length / 2 >= LIMITS.maxSamples2D) {
      capped = true;
      return;
    }
    points.push(pointX, pointY);
    if (points.length / 2 >= LIMITS.maxSamples2D) capped = true;
  };
  const appendBreak = (paramValue: number): void => {
    if (capped) return;
    if (points.length > 0 && Number.isNaN(points.at(-1))) return;
    appendPoint(paramValue, Number.NaN);
  };

  const refine = (
    ta: number,
    xa: number,
    ya: number,
    tb: number,
    xb: number,
    yb: number,
    depth: number,
  ): void => {
    if (capped) return;
    const tm = ta + (tb - ta) * 0.5;
    evaluatePoint(tm, pair);
    const xm = pair[0] ?? Number.NaN;
    const ym = pair[1] ?? Number.NaN;

    const aFinite = Number.isFinite(xa) && Number.isFinite(ya);
    const bFinite = Number.isFinite(xb) && Number.isFinite(yb);
    const mFinite = Number.isFinite(xm) && Number.isFinite(ym);

    if (!aFinite || !bFinite || !mFinite) {
      if (depth < LIMITS.maxSubdivisionDepth) {
        refine(ta, xa, ya, tm, xm, ym, depth + 1);
        refine(tm, xm, ym, tb, xb, yb, depth + 1);
      } else {
        if (aFinite) appendPoint(xa, ya);
        appendBreak(tm);
      }
      return;
    }

    const chord = Math.hypot(xb - xa, yb - ya);
    if (chord > breakDistance) {
      if (depth < LIMITS.maxSubdivisionDepth) {
        refine(ta, xa, ya, tm, xm, ym, depth + 1);
        refine(tm, xm, ym, tb, xb, yb, depth + 1);
      } else {
        appendPoint(xa, ya);
        appendBreak(tm);
      }
      return;
    }

    const dxErr = xm - (xa + xb) * 0.5;
    const dyErr = ym - (ya + yb) * 0.5;
    const viewDev = Math.hypot(dxErr / normX, dyErr / normY);
    const chordErr = Math.hypot(dxErr, dyErr);
    const relSagitta = chord > minChordForSagitta ? chordErr / chord : 0;

    if (depth < LIMITS.maxSubdivisionDepth && (viewDev > 0.0015 || relSagitta > 0.001)) {
      refine(ta, xa, ya, tm, xm, ym, depth + 1);
      refine(tm, xm, ym, tb, xb, yb, depth + 1);
      return;
    }

    appendPoint(xa, ya);
  };

  for (let index = 0; index < initialCount && !capped; index += 1) {
    const ta = initialT[index];
    const xa = initialX[index];
    const ya = initialY[index];
    const tb = initialT[index + 1];
    const xb = initialX[index + 1];
    const yb = initialY[index + 1];
    if (
      ta === undefined || xa === undefined || ya === undefined
      || tb === undefined || xb === undefined || yb === undefined
    ) {
      continue;
    }
    refine(ta, xa, ya, tb, xb, yb, 0);
  }

  const lastX = initialX[initialCount];
  const lastY = initialY[initialCount];
  if (lastX !== undefined && lastY !== undefined && !capped && Number.isFinite(lastX) && Number.isFinite(lastY)) {
    appendPoint(lastX, lastY);
  }

  return toCurveData(points);
}

/** 对参数曲线 (x(t), y(t)) 做自适应中点细分采样；在不连续或跳跃处插入断点。 */
export function sampleParametric2D(
  xExpr: CompiledExpression,
  yExpr: CompiledExpression,
  t: Range,
  paramValues: number[],
  view: { x: Range; y: Range },
): CurveData {
  const xVars = makeVariables(xExpr, paramValues, t.min);
  const yVars = makeVariables(yExpr, paramValues, t.min);
  return sampleAdaptiveParametric2D(
    (value, out) => {
      xVars[0] = value;
      yVars[0] = value;
      out[0] = xExpr.evaluate(xVars);
      out[1] = yExpr.evaluate(yVars);
    },
    t,
    "t",
    view,
  );
}

/** 对极坐标曲线 r(theta) 做自适应中点细分采样并转换为直角坐标 (r cos θ, r sin θ)。 */
export function samplePolar2D(
  rExpr: CompiledExpression,
  theta: Range,
  paramValues: number[],
  view: { x: Range; y: Range },
  angleVarCount = 1,
): CurveData {
  const expectedVars = angleVarCount + paramValues.length;
  if (rExpr.variables.length !== expectedVars) {
    throw new FastVizError("DATA_INVALID", "极坐标表达式变量数量与参数值数量不匹配。");
  }
  const vars = new Float64Array(expectedVars);
  for (let i = 0; i < paramValues.length; i += 1) {
    const value = paramValues[i];
    if (value === undefined || !Number.isFinite(value)) {
      throw new FastVizError("CONFIG_INVALID", "参数值必须是有限数。");
    }
    vars[angleVarCount + i] = value;
  }
  return sampleAdaptiveParametric2D(
    (angle, out) => {
      for (let k = 0; k < angleVarCount; k += 1) vars[k] = angle;
      const r = rExpr.evaluate(vars);
      if (!Number.isFinite(r)) {
        out[0] = Number.NaN;
        out[1] = Number.NaN;
        return;
      }
      out[0] = r * Math.cos(angle);
      out[1] = r * Math.sin(angle);
    },
    theta,
    "theta",
    view,
  );
}

function evalParamExpr(expr: CompiledExpression, paramValues: readonly number[]): number {
  const vars = Float64Array.from(paramValues);
  return expr.evaluate(vars);
}

/** 对两条函数曲线 y1(x)、y2(x) 之间的区域进行采样并按条件切片为闭合多边形。 */
export function sampleFill2D(
  y1Expr: CompiledExpression,
  y2Expr: CompiledExpression,
  xView: Range,
  paramValues: number[],
  options: {
    domain?: [CompiledExpression, CompiledExpression];
    where?: FillCondition2D;
  } = {},
): Fill2DData {
  assertRange(xView, "x");
  let lo = xView.min;
  let hi = xView.max;
  if (options.domain !== undefined) {
    const a = evalParamExpr(options.domain[0], paramValues);
    const b = evalParamExpr(options.domain[1], paramValues);
    if (!Number.isFinite(a) || !Number.isFinite(b) || !(a < b)) {
      return { polygons: [] };
    }
    lo = Math.max(lo, a);
    hi = Math.min(hi, b);
    if (!(lo < hi)) return { polygons: [] };
  }

  const vars1 = makeVariables(y1Expr, paramValues, lo);
  const vars2 = makeVariables(y2Expr, paramValues, lo);
  const where = options.where ?? "all";

  const xs = new Float64Array(FILL_SAMPLES + 1);
  const y1s = new Float64Array(FILL_SAMPLES + 1);
  const y2s = new Float64Array(FILL_SAMPLES + 1);
  for (let i = 0; i <= FILL_SAMPLES; i += 1) {
    const x = lo + (hi - lo) * i / FILL_SAMPLES;
    vars1[0] = x;
    vars2[0] = x;
    xs[i] = x;
    y1s[i] = y1Expr.evaluate(vars1);
    y2s[i] = y2Expr.evaluate(vars2);
  }

  const matchesCondition = (v1: number, v2: number): boolean => {
    if (!Number.isFinite(v1) || !Number.isFinite(v2)) return false;
    if (where === "y1>=y2") return v1 >= v2;
    if (where === "y1<=y2") return v1 <= v2;
    return true;
  };

  const polygons: FillPolygon2D[] = [];
  let runX: number[] = [];
  let runY1: number[] = [];
  let runY2: number[] = [];

  const flushRun = (): void => {
    if (runX.length >= 2) {
      const spanX = (runX[runX.length - 1] ?? 0) - (runX[0] ?? 0);
      let hasArea = false;
      for (let i = 0; i < runX.length; i += 1) {
        if (Math.abs((runY1[i] ?? 0) - (runY2[i] ?? 0)) > 1e-12) {
          hasArea = true;
          break;
        }
      }
      if (spanX > 1e-12 && hasArea) {
        const count = runX.length;
        const pts = new Float64Array(count * 4);
        let offset = 0;
        for (let i = 0; i < count; i += 1) {
          pts[offset] = runX[i]!;
          pts[offset + 1] = runY1[i]!;
          offset += 2;
        }
        for (let i = count - 1; i >= 0; i -= 1) {
          pts[offset] = runX[i]!;
          pts[offset + 1] = runY2[i]!;
          offset += 2;
        }
        polygons.push({ points: pts });
      }
    }
    runX = [];
    runY1 = [];
    runY2 = [];
  };

  const evalPair = (xVal: number): [number, number] => {
    vars1[0] = xVal;
    vars2[0] = xVal;
    return [y1Expr.evaluate(vars1), y2Expr.evaluate(vars2)];
  };

  /** Refines a where-condition crossing on [ax, bx] via bounded bisection and rejects jump discontinuities. */
  const refineIntersection = (
    ax: number,
    ay1: number,
    ay2: number,
    bx: number,
    by1: number,
    by2: number,
  ): { x: number; y: number } | null => {
    let loX = ax;
    let hiX = bx;
    let dLo = ay1 - ay2;
    const dHi = by1 - by2;
    const initialScale = Math.max(1, Math.abs(ay1), Math.abs(ay2), Math.abs(by1), Math.abs(by2));
    if (dLo === 0) return { x: ax, y: ay1 };
    if (dHi === 0) return { x: bx, y: by1 };
    if ((dLo > 0) === (dHi > 0)) return null;

    let bestX = ax + (bx - ax) * (dLo / (dLo - dHi));
    let bestY = ay1 + (by1 - ay1) * ((bestX - ax) / (bx - ax));
    let bestAbsD = Math.min(Math.abs(dLo), Math.abs(dHi));
    for (let iter = 0; iter < 16; iter += 1) {
      const midX = 0.5 * (loX + hiX);
      const [m1, m2] = evalPair(midX);
      if (!Number.isFinite(m1) || !Number.isFinite(m2)) return null;
      const dMid = m1 - m2;
      if (Math.abs(dMid) < bestAbsD) {
        bestAbsD = Math.abs(dMid);
        bestX = midX;
        bestY = 0.5 * (m1 + m2);
      }
      if (Math.abs(dMid) <= 1e-9 * initialScale) {
        return { x: midX, y: 0.5 * (m1 + m2) };
      }
      if ((dLo > 0) === (dMid > 0)) {
        loX = midX;
        dLo = dMid;
      } else {
        hiX = midX;
      }
    }
    // Reject poles / step discontinuities where |y1 - y2| never approaches 0
    if (bestAbsD > 0.05 * initialScale && bestAbsD > 0.25 * Math.min(Math.abs(ay1 - ay2), Math.abs(by1 - by2))) {
      return null;
    }
    return { x: bestX, y: bestY };
  };

  /** Locates finite domain entry/exit edge when one endpoint is non-finite (e.g. sqrt(x) at x = 0). */
  const refineFiniteEdge = (invalidX: number, validX: number): { x: number; y1: number; y2: number } | null => {
    let bad = invalidX;
    let good = validX;
    let goodY1 = Number.NaN;
    let goodY2 = Number.NaN;
    for (let iter = 0; iter < 14; iter += 1) {
      const mid = 0.5 * (bad + good);
      const [m1, m2] = evalPair(mid);
      if (matchesCondition(m1, m2)) {
        good = mid;
        goodY1 = m1;
        goodY2 = m2;
      } else {
        bad = mid;
      }
    }
    return Number.isFinite(goodY1) && Number.isFinite(goodY2)
      ? { x: good, y1: goodY1, y2: goodY2 }
      : null;
  };

  for (let i = 0; i <= FILL_SAMPLES; i += 1) {
    const x = xs[i];
    const v1 = y1s[i];
    const v2 = y2s[i];
    const finite = Number.isFinite(v1) && Number.isFinite(v2);
    const ok = matchesCondition(v1, v2);

    if (i > 0) {
      const px = xs[i - 1];
      const pv1 = y1s[i - 1];
      const pv2 = y2s[i - 1];
      const prevFinite = Number.isFinite(pv1) && Number.isFinite(pv2);
      const prevOk = matchesCondition(pv1, pv2);

      if (!prevFinite && ok) {
        const edge = refineFiniteEdge(px, x);
        if (edge !== null) {
          runX.push(edge.x);
          runY1.push(edge.y1);
          runY2.push(edge.y2);
        }
      } else if (prevOk && !finite) {
        const edge = refineFiniteEdge(x, px);
        if (edge !== null) {
          runX.push(edge.x);
          runY1.push(edge.y1);
          runY2.push(edge.y2);
        }
        flushRun();
      } else if (where !== "all" && prevOk !== ok && prevFinite && finite) {
        const hit = refineIntersection(px, pv1, pv2, x, v1, v2);
        if (hit !== null) {
          if (prevOk) {
            runX.push(hit.x);
            runY1.push(hit.y);
            runY2.push(hit.y);
            flushRun();
          } else {
            runX.push(hit.x);
            runY1.push(hit.y);
            runY2.push(hit.y);
          }
        } else if (prevOk) {
          flushRun();
        }
      }
    }

    if (ok) {
      runX.push(x);
      runY1.push(v1);
      runY2.push(v2);
    } else {
      flushRun();
    }
  }
  flushRun();

  return { polygons };
}

export interface AdaptiveReferenceOptions {
  maxEvaluations?: number;
  maxDepth?: number;
  absTol?: number;
  relTol?: number;
}

interface AdaptiveInterval {
  lo: number;
  hi: number;
  fa: number;
  fm: number;
  fb: number;
  whole: number;
  depth: number;
  tol: number;
  parentMax: number;
}

function medianAbs(values: readonly number[]): number {
  if (values.length === 0) return 1;
  const sorted = [...values].sort((x, y) => x - y);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : 0.5 * (sorted[mid - 1] + sorted[mid]);
}

/**
 * 自适应 Simpson 参考积分（S3.2b）：
 * - 缓存端点与中点，按局部误差额度细分并受总求值数与最大深度保护；
 * - 对异号高幅值区间追加非对称独立探点，避免正负抵消误判；
 * - 遇到非有限值、幅值急增、持续不稳定或预算耗尽时返回明确的不确定状态。
 */
export function computeAdaptiveReferenceIntegral(
  evaluate: (x: number) => number,
  a: number,
  b: number,
  options: AdaptiveReferenceOptions = {},
): ReferenceIntegralResult {
  if (!Number.isFinite(a) || !Number.isFinite(b) || !(a < b)) {
    return {
      status: "invalid-input",
      estimate: null,
      estimatedError: null,
      evaluations: 0,
      reason: "invalid-domain",
    };
  }

  const maxEvaluations = Math.max(32, Math.floor(options.maxEvaluations ?? LIMITS.maxReferenceIntegralEvals));
  const maxDepth = Math.max(1, Math.floor(options.maxDepth ?? LIMITS.maxReferenceIntegralDepth));
  const absTol = options.absTol ?? LIMITS.referenceIntegralAbsTol;
  const relTol = options.relTol ?? LIMITS.referenceIntegralRelTol;

  let evaluations = 0;
  let budgetExhausted = false;

  const evalCounted = (x: number): number => {
    if (evaluations >= maxEvaluations) {
      budgetExhausted = true;
      return Number.NaN;
    }
    evaluations += 1;
    return evaluate(x);
  };

  const fail = (
    status: ReferenceIntegralResult["status"],
    reason: ReferenceIntegralResult["reason"],
  ): ReferenceIntegralResult => ({
    status,
    estimate: null,
    estimatedError: null,
    evaluations,
    reason,
  });

  // Initial coarse partition (8 panels -> 9 endpoints + 8 midpoints = 17 cached evaluations)
  const panelCount = INITIAL_ADAPTIVE_PANELS;
  const totalSpan = b - a;
  const panelWidth = totalSpan / panelCount;
  const edgeX = new Float64Array(panelCount + 1);
  const edgeY = new Float64Array(panelCount + 1);
  const midY = new Float64Array(panelCount);
  const absSamples: number[] = [];

  for (let i = 0; i <= panelCount; i += 1) {
    const x = i === panelCount ? b : a + i * panelWidth;
    const fx = evalCounted(x);
    if (budgetExhausted) return fail("budget-exhausted", "max-depth-or-budget");
    if (!Number.isFinite(fx)) return fail("suspected-discontinuity", "non-finite-sample");
    edgeX[i] = x;
    edgeY[i] = fx;
    absSamples.push(Math.abs(fx));
  }

  for (let i = 0; i < panelCount; i += 1) {
    const xm = 0.5 * (edgeX[i] + edgeX[i + 1]);
    const fm = evalCounted(xm);
    if (budgetExhausted) return fail("budget-exhausted", "max-depth-or-budget");
    if (!Number.isFinite(fm)) return fail("suspected-discontinuity", "non-finite-sample");
    midY[i] = fm;
    absSamples.push(Math.abs(fm));
  }

  const baselineScale = Math.max(1e-6, medianAbs(absSamples));
  const stack: AdaptiveInterval[] = [];
  for (let i = panelCount - 1; i >= 0; i -= 1) {
    const lo = edgeX[i];
    const hi = edgeX[i + 1];
    const fa = edgeY[i];
    const fm = midY[i];
    const fb = edgeY[i + 1];
    const whole = ((hi - lo) / 6) * (fa + 4 * fm + fb);
    stack.push({
      lo,
      hi,
      fa,
      fm,
      fb,
      whole,
      depth: 0,
      tol: absTol / panelCount,
      parentMax: Math.max(Math.abs(fa), Math.abs(fm), Math.abs(fb)),
    });
  }

  let totalEstimate = 0;
  let totalEstimatedError = 0;

  while (stack.length > 0) {
    const seg = stack.pop();
    if (seg === undefined) break;

    const { lo, hi, fa, fm, fb, whole, depth, tol, parentMax } = seg;
    const width = hi - lo;
    const mid = 0.5 * (lo + hi);
    const leftMid = 0.5 * (lo + mid);
    const rightMid = 0.5 * (mid + hi);

    if (leftMid === lo || rightMid === hi || mid === lo || mid === hi) {
      return fail("suspected-discontinuity", "unstable-refinement");
    }

    const fml = evalCounted(leftMid);
    if (budgetExhausted) return fail("budget-exhausted", "max-depth-or-budget");
    if (!Number.isFinite(fml)) return fail("suspected-discontinuity", "non-finite-sample");

    const fmr = evalCounted(rightMid);
    if (budgetExhausted) return fail("budget-exhausted", "max-depth-or-budget");
    if (!Number.isFinite(fmr)) return fail("suspected-discontinuity", "non-finite-sample");

    const leftEst = ((mid - lo) / 6) * (fa + 4 * fml + fm);
    const rightEst = ((hi - mid) / 6) * (fm + 4 * fmr + fb);
    const combined = leftEst + rightEst;
    if (!Number.isFinite(combined)) {
      return fail("suspected-discontinuity", "non-finite-sample");
    }

    const localSamples = [fa, fml, fm, fmr, fb];
    let localMax = 0;
    let hasPositive = false;
    let hasNegative = false;
    for (const s of localSamples) {
      const absS = Math.abs(s);
      if (absS > localMax) localMax = absS;
      if (s > 0) hasPositive = true;
      if (s < 0) hasNegative = true;
    }

    const delta = Math.abs(combined - whole);
    const richardsonErr = delta / 15;
    const localMagnitude = Math.abs(leftEst) + Math.abs(rightEst);
    const localTol = Math.max(tol, relTol * localMagnitude);

    // Check rapid unbounded growth (typical of interior/endpoint poles never hit exactly on dyadic grid)
    if (
      depth >= 5
      && localMax > Math.max(baselineScale * 5e3, 1e3)
      && localMax > parentMax * 1.6
      && richardsonErr > localTol
    ) {
      return fail("suspected-discontinuity", "rapid-growth");
    }

    // Asymmetric off-dyadic probe when opposite signs + steep amplitude risk cancellation
    let probeSuspicious = false;
    if (
      hasPositive
      && hasNegative
      && localMax > Math.max(baselineScale * 8, 8)
      && (richardsonErr <= localTol || depth >= 4)
    ) {
      const p1 = evalCounted(lo + ASYMMETRIC_PROBE_T1 * width);
      if (budgetExhausted) return fail("budget-exhausted", "max-depth-or-budget");
      if (!Number.isFinite(p1)) return fail("suspected-discontinuity", "non-finite-sample");

      const p2 = evalCounted(lo + ASYMMETRIC_PROBE_T2 * width);
      if (budgetExhausted) return fail("budget-exhausted", "max-depth-or-budget");
      if (!Number.isFinite(p2)) return fail("suspected-discontinuity", "non-finite-sample");

      const probeMax = Math.max(Math.abs(p1), Math.abs(p2));
      if (probeMax > Math.max(localMax * 2.5, baselineScale * 20)) {
        probeSuspicious = true;
        if (depth >= 6) {
          return fail("suspected-discontinuity", "asymmetric-probe-jump");
        }
      }
      // Also guard symmetric cancellation where |combined| << |leftEst| + |rightEst| while probes diverge
      const probeAvg = 0.5 * (p1 + p2) * width;
      if (
        Math.abs(combined) < 0.05 * localMagnitude
        && Math.abs(probeAvg - combined) > Math.max(localTol * 25, 0.25 * localMagnitude)
      ) {
        probeSuspicious = true;
        if (depth >= 8) {
          return fail("suspected-discontinuity", "asymmetric-probe-jump");
        }
      }
    }

    if (!probeSuspicious && richardsonErr <= localTol) {
      totalEstimate += combined + (combined - whole) / 15;
      totalEstimatedError += richardsonErr;
      continue;
    }

    if (depth >= maxDepth) {
      if (localMax > Math.max(baselineScale * 50, 500) && localMax > parentMax) {
        return fail("suspected-discontinuity", "rapid-growth");
      }
      if (probeSuspicious) {
        return fail("suspected-discontinuity", "asymmetric-probe-jump");
      }
      if (richardsonErr > localTol * 4) {
        return fail("suspected-discontinuity", "unstable-refinement");
      }
      return fail("budget-exhausted", "max-depth-or-budget");
    }

    const childTol = tol * 0.5;
    const nextParentMax = Math.max(parentMax, localMax);
    stack.push(
      {
        lo: mid,
        hi,
        fa: fm,
        fm: fmr,
        fb,
        whole: rightEst,
        depth: depth + 1,
        tol: childTol,
        parentMax: nextParentMax,
      },
      {
        lo,
        hi: mid,
        fa,
        fm: fml,
        fb: fm,
        whole: leftEst,
        depth: depth + 1,
        tol: childTol,
        parentMax: nextParentMax,
      },
    );
  }

  if (!Number.isFinite(totalEstimate) || !Number.isFinite(totalEstimatedError)) {
    return fail("suspected-discontinuity", "non-finite-sample");
  }

  return {
    status: "estimated",
    estimate: totalEstimate,
    estimatedError: totalEstimatedError,
    evaluations,
    reason: null,
  };
}

/** 采样定积分黎曼和矩形/梯形分块，并将离散和与参考积分可信度分离。 */
export function sampleRiemann2D(
  expr: CompiledExpression,
  domainExprs: [CompiledExpression, CompiledExpression],
  nExpr: CompiledExpression | null,
  method: RiemannMethod,
  paramValues: number[],
): Riemann2DData {
  const a = evalParamExpr(domainExprs[0], paramValues);
  const b = evalParamExpr(domainExprs[1], paramValues);
  const rawN = nExpr !== null ? evalParamExpr(nExpr, paramValues) : 12;
  const n = Number.isFinite(rawN)
    ? Math.max(1, Math.min(LIMITS.maxRiemannN, Math.round(rawN)))
    : 12;

  if (!Number.isFinite(a) || !Number.isFinite(b) || !(a < b)) {
    const invalidReference: ReferenceIntegralResult = {
      status: "invalid-input",
      estimate: null,
      estimatedError: null,
      evaluations: 0,
      reason: "invalid-domain",
    };
    return {
      cells: [],
      n,
      validCellCount: 0,
      invalidCellCount: 0,
      method,
      domain: { min: Number.NaN, max: Number.NaN },
      sumStatus: "invalid-domain",
      sum: Number.NaN,
      reference: invalidReference,
      referenceIntegral: Number.NaN,
      error: Number.NaN,
    };
  }

  const vars = makeVariables(expr, paramValues, a);
  const evaluate = (x: number): number => {
    vars[0] = x;
    return expr.evaluate(vars);
  };

  const dx = (b - a) / n;
  const cells: RiemannCell2D[] = [];
  let sum = 0;
  let validCellCount = 0;
  let invalidCellCount = 0;

  for (let k = 0; k < n; k += 1) {
    const x0 = a + k * dx;
    const x1 = k === n - 1 ? b : a + (k + 1) * dx;
    let yLeft: number;
    let yRight: number;
    if (method === "left") {
      const h = evaluate(x0);
      yLeft = h;
      yRight = h;
    } else if (method === "right") {
      const h = evaluate(x1);
      yLeft = h;
      yRight = h;
    } else if (method === "midpoint") {
      const h = evaluate((x0 + x1) * 0.5);
      yLeft = h;
      yRight = h;
    } else {
      yLeft = evaluate(x0);
      yRight = evaluate(x1);
    }

    const valid = Number.isFinite(yLeft) && Number.isFinite(yRight);
    cells.push({ x0, x1, yLeft: valid ? yLeft : 0, yRight: valid ? yRight : 0, valid });
    if (valid) {
      validCellCount += 1;
      sum += 0.5 * (yLeft + yRight) * (x1 - x0);
    } else {
      invalidCellCount += 1;
    }
  }

  const sumStatus: RiemannSumStatus = invalidCellCount === 0 && Number.isFinite(sum) ? "valid" : "invalid-cell";
  const finalSum = sumStatus === "valid" ? sum : Number.NaN;

  const reference = computeAdaptiveReferenceIntegral(evaluate, a, b);
  const referenceIntegral = reference.status === "estimated" && reference.estimate !== null
    ? reference.estimate
    : Number.NaN;
  const error = sumStatus === "valid" && reference.status === "estimated" && reference.estimate !== null
    ? Math.abs(finalSum - reference.estimate)
    : Number.NaN;

  return {
    cells,
    n,
    validCellCount,
    invalidCellCount,
    method,
    domain: { min: a, max: b },
    sumStatus,
    sum: finalSum,
    reference,
    referenceIntegral,
    error,
  };
}

export function sampleVector2D(
  xExpr: CompiledExpression,
  yExpr: CompiledExpression,
  dxExpr: CompiledExpression,
  dyExpr: CompiledExpression,
  paramValues: number[],
): Vector2DData {
  const vars = new Float64Array(paramValues.length);
  for (let p = 0; p < paramValues.length; p += 1) vars[p] = paramValues[p] ?? Number.NaN;
  const x = xExpr.evaluate(vars);
  const y = yExpr.evaluate(vars);
  const dx = dxExpr.evaluate(vars);
  const dy = dyExpr.evaluate(vars);
  if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(dx) && Number.isFinite(dy)) {
    return { x, y, dx, dy, valid: true };
  }
  return { x: 0, y: 0, dx: 0, dy: 0, valid: false };
}

export function samplePoint2D(
  xExpr: CompiledExpression,
  yExpr: CompiledExpression,
  paramValues: number[],
): Point2DData {
  const vars = new Float64Array(paramValues.length);
  for (let p = 0; p < paramValues.length; p += 1) vars[p] = paramValues[p] ?? Number.NaN;
  const x = xExpr.evaluate(vars);
  const y = yExpr.evaluate(vars);
  if (Number.isFinite(x) && Number.isFinite(y)) {
    return { x, y, valid: true };
  }
  return { x: 0, y: 0, valid: false };
}
