import { FastVizError } from "../errors";
import type { CompiledExpression } from "../expr";
import { autoRange } from "./autoRange";
import { LIMITS } from "./limits";
import type { CurveData, Point2DData, Range, Vector2DData } from "../types";

const PARAMETRIC_SAMPLES = 1024;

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

/** 对参数曲线 (x(t), y(t)) 均匀采样；跨度过大的相邻点之间插入断点。 */
export function sampleParametric2D(
  xExpr: CompiledExpression,
  yExpr: CompiledExpression,
  t: Range,
  paramValues: number[],
  view: { x: Range; y: Range },
): CurveData {
  assertRange(t, "t");
  assertRange(view.x, "x");
  assertRange(view.y, "y");
  const xVars = makeVariables(xExpr, paramValues, t.min);
  const yVars = makeVariables(yExpr, paramValues, t.min);
  const viewDiagonal = Math.hypot(view.x.max - view.x.min, view.y.max - view.y.min);
  const breakDistance = viewDiagonal * 0.5;
  if (!Number.isFinite(breakDistance)) {
    throw new FastVizError("CONFIG_INVALID", "视图范围跨度必须是有限数。");
  }

  const points: number[] = [];
  let previousX: number | null = null;
  let previousY: number | null = null;
  for (let index = 0; index < PARAMETRIC_SAMPLES; index += 1) {
    const value = t.min + (t.max - t.min) * index / (PARAMETRIC_SAMPLES - 1);
    xVars[0] = value;
    yVars[0] = value;
    const xValue = xExpr.evaluate(xVars);
    const yValue = yExpr.evaluate(yVars);
    if (!Number.isFinite(xValue) || !Number.isFinite(yValue)) {
      appendParametricBreak(points, value);
      previousX = null;
      previousY = null;
      continue;
    }
    if (previousX !== null && previousY !== null
      && Math.hypot(xValue - previousX, yValue - previousY) > breakDistance) {
      appendParametricBreak(points, value);
    }
    points.push(xValue, yValue);
    previousX = xValue;
    previousY = yValue;
  }
  return toCurveData(points);
}

function appendParametricBreak(points: number[], value: number): void {
  if (points.length > 0 && Number.isNaN(points.at(-1))) return;
  points.push(value, Number.NaN);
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
