import { FastVizError } from "./errors";
import type { Range, View3D } from "./types";

const MATH_MESSAGES = {
  finite: "计算参数必须是有限数。",
  bounds: "数值范围无效。",
  percentile: "分位数必须介于 0 和 1 之间。",
  emptyValues: "无法从空数组计算分位数。",
  sortedValues: "分位数输入必须按升序排列。",
  tickCount: "刻度数量必须大于 0。",
  outputOffset: "输出缓冲区空间不足或偏移无效。",
  transformResult: "归一化变换结果不是有限数。",
  cameraDistance: "相机距离和包围盒半径必须大于 0。",
} as const;

function assertFinite(value: number): void {
  if (!Number.isFinite(value)) {
    throw new FastVizError("CONFIG_INVALID", MATH_MESSAGES.finite);
  }
}

function invalidBounds(): never {
  throw new FastVizError("CONFIG_INVALID", MATH_MESSAGES.bounds);
}

export function clamp(value: number, min: number, max: number): number {
  assertFinite(value);
  assertFinite(min);
  assertFinite(max);
  if (min > max) invalidBounds();

  return Math.min(Math.max(value, min), max);
}

export function lerp(a: number, b: number, t: number): number {
  assertFinite(a);
  assertFinite(b);
  assertFinite(t);

  const result = a + (b - a) * t;
  assertFinite(result);
  return result;
}

/** 在已升序排列的数列上按 [0, 1] 分位位置作线性插值。 */
export function percentileSorted(values: readonly number[], percentile: number): number {
  assertFinite(percentile);
  if (percentile < 0 || percentile > 1) {
    throw new FastVizError("CONFIG_INVALID", MATH_MESSAGES.percentile);
  }
  if (values.length === 0) {
    throw new FastVizError("CONFIG_INVALID", MATH_MESSAGES.emptyValues);
  }

  let previous = Number.NEGATIVE_INFINITY;
  for (const value of values) {
    assertFinite(value);
    if (value < previous) {
      throw new FastVizError("CONFIG_INVALID", MATH_MESSAGES.sortedValues);
    }
    previous = value;
  }

  const position = (values.length - 1) * percentile;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  return lerp(values[lower], values[upper], position - lower);
}

export function niceTicks(
  min: number,
  max: number,
  count = 5,
): { step: number; ticks: number[] } {
  assertFinite(min);
  assertFinite(max);
  assertFinite(count);
  if (count <= 0) {
    throw new FastVizError("CONFIG_INVALID", MATH_MESSAGES.tickCount);
  }

  const span = max - min;
  assertFinite(span);
  if (!(span > 0)) return { step: 1, ticks: [min] };

  const raw = span / count;
  assertFinite(raw);
  const magnitude = Math.pow(10, Math.floor(Math.log10(raw)));
  assertFinite(magnitude);
  if (!(magnitude > 0)) invalidBounds();

  const normalized = raw / magnitude;
  const step = (normalized < 1.5 ? 1 : normalized < 3 ? 2 : normalized < 7 ? 5 : 10)
    * magnitude;
  assertFinite(step);
  if (!(step > 0)) invalidBounds();

  const ticks: number[] = [];
  const first = Math.ceil(min / step) * step;
  const tolerance = max + step * 1e-9;
  const upperBound = Number.isFinite(tolerance) ? tolerance : max;

  for (let value = first; value <= upperBound;) {
    ticks.push(Number(value.toFixed(12)));
    const next = value + step;
    if (!Number.isFinite(next) || next <= value) invalidBounds();
    value = next;
  }

  return { step, ticks };
}

export function formatTick(value: number, step: number): string {
  assertFinite(value);
  assertFinite(step);
  if (!(step > 0)) invalidBounds();

  const digits = Math.min(6, Math.max(0, -Math.floor(Math.log10(step))));
  const formatted = value.toFixed(digits);
  return /^-?0(?:\.0+)?$/.test(formatted) ? "0" : formatted;
}

export interface BoxTransform {
  apply(x: number, y: number, z: number, out: Float32Array, offset: number): void;
}

interface AxisTransform {
  center: number;
  scale: number;
}

function makeAxisTransform(range: Range, targetHalfSpan: number): AxisTransform {
  assertFinite(range.min);
  assertFinite(range.max);
  if (range.max < range.min) invalidBounds();

  const span = range.max - range.min;
  assertFinite(span);
  const center = range.min + span / 2;
  const scale = span === 0 ? 0 : (2 * targetHalfSpan) / span;
  assertFinite(center);
  assertFinite(scale);

  return { center, scale };
}

export function makeBoxTransform(bounds: { x: Range; y: Range; z: Range }): BoxTransform {
  const xTransform = makeAxisTransform(bounds.x, 1);
  const yTransform = makeAxisTransform(bounds.y, 1);
  const zTransform = makeAxisTransform(bounds.z, 0.7);

  return {
    apply(x, y, z, out, offset): void {
      assertFinite(x);
      assertFinite(y);
      assertFinite(z);
      assertFinite(offset);
      if (!Number.isInteger(offset) || offset < 0 || offset + 2 >= out.length) {
        throw new FastVizError("CONFIG_INVALID", MATH_MESSAGES.outputOffset);
      }

      const normalizedX = (x - xTransform.center) * xTransform.scale;
      const normalizedY = (y - yTransform.center) * yTransform.scale;
      const normalizedZ = (z - zTransform.center) * zTransform.scale;
      if (![normalizedX, normalizedY, normalizedZ].every(Number.isFinite)) {
        throw new FastVizError("CONFIG_INVALID", MATH_MESSAGES.transformResult);
      }

      out[offset] = normalizedX;
      out[offset + 1] = normalizedY;
      out[offset + 2] = normalizedZ;
    },
  };
}

export function cameraPosition(
  view: View3D,
  radius = Math.sqrt(1 + 1 + 0.49),
): [number, number, number] {
  assertFinite(view.yaw);
  assertFinite(view.pitch);
  assertFinite(view.distance);
  assertFinite(radius);
  if (!(view.distance > 0) || !(radius > 0)) {
    throw new FastVizError("CONFIG_INVALID", MATH_MESSAGES.cameraDistance);
  }

  const yaw = view.yaw * Math.PI / 180;
  const pitch = view.pitch * Math.PI / 180;
  const distance = view.distance * radius;
  const position: [number, number, number] = [
    distance * Math.cos(pitch) * Math.cos(yaw),
    distance * Math.cos(pitch) * Math.sin(yaw),
    distance * Math.sin(pitch),
  ];
  if (!position.every(Number.isFinite)) {
    throw new FastVizError("CONFIG_INVALID", MATH_MESSAGES.transformResult);
  }

  return position;
}
