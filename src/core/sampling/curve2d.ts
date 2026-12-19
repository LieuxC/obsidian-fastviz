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
  Riemann2DData,
  RiemannCell2D,
  RiemannMethod,
  Vector2DData,
} from "../types";

const FILL_SAMPLES = 256;
const SIMPSON_PANELS = 128;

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

  for (let i = 0; i <= FILL_SAMPLES; i += 1) {
    const x = xs[i]!;
    const v1 = y1s[i]!;
    const v2 = y2s[i]!;
    const ok = matchesCondition(v1, v2);

    if (i > 0 && where !== "all") {
      const px = xs[i - 1]!;
      const pv1 = y1s[i - 1]!;
      const pv2 = y2s[i - 1]!;
      const prevOk = matchesCondition(pv1, pv2);
      if (prevOk !== ok && Number.isFinite(pv1) && Number.isFinite(pv2) && Number.isFinite(v1) && Number.isFinite(v2)) {
        const dPrev = pv1 - pv2;
        const dCurr = v1 - v2;
        const denom = dPrev - dCurr;
        const frac = Math.abs(denom) > 1e-15 ? Math.min(1, Math.max(0, dPrev / denom)) : 0.5;
        const cx = px + frac * (x - px);
        const cy = pv1 + frac * (v1 - pv1);
        if (prevOk) {
          runX.push(cx);
          runY1.push(cy);
          runY2.push(cy);
          flushRun();
        } else {
          runX.push(cx);
          runY1.push(cy);
          runY2.push(cy);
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

/** 采样定积分黎曼和矩形/梯形分块，同时以 128 面板复合 Simpson 法计算高精度积分参考值。 */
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
    return {
      cells: [],
      n,
      method,
      domain: { min: Number.NaN, max: Number.NaN },
      sum: Number.NaN,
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
  let allCellsValid = true;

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
      sum += 0.5 * (yLeft + yRight) * (x1 - x0);
    } else {
      allCellsValid = false;
    }
  }

  const finalSum = allCellsValid ? sum : Number.NaN;

  // 128-panel composite Simpson's rule (256 subintervals)
  const subIntervals = SIMPSON_PANELS * 2;
  const h = (b - a) / subIntervals;
  const fa = evaluate(a);
  const fb = evaluate(b);
  let simpsonValid = Number.isFinite(fa) && Number.isFinite(fb);
  let simpsonAcc = fa + fb;
  for (let i = 1; i < subIntervals && simpsonValid; i += 1) {
    const fx = evaluate(a + i * h);
    if (!Number.isFinite(fx)) {
      simpsonValid = false;
      break;
    }
    simpsonAcc += (i % 2 === 1 ? 4 : 2) * fx;
  }
  const referenceIntegral = simpsonValid ? (h / 3) * simpsonAcc : Number.NaN;
  const error = Number.isFinite(finalSum) && Number.isFinite(referenceIntegral)
    ? Math.abs(finalSum - referenceIntegral)
    : Number.NaN;

  return {
    cells,
    n,
    method,
    domain: { min: a, max: b },
    sum: finalSum,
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
