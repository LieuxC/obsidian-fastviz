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

function cleanTickValue(value: number, step: number): number {
  if (Math.abs(value) < step * 1e-9) return 0;
  const stepExp = Math.floor(Math.log10(step));
  if (stepExp >= -12 && stepExp <= 15 && Math.abs(value) < 1e15) {
    const decimals = Math.max(0, Math.min(20, -stepExp + 2));
    return Number(value.toFixed(decimals));
  }
  const absVal = Math.abs(value);
  if (absVal > 0 && absVal / step < 1e11) {
    return Number(value.toPrecision(12));
  }
  return value;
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
  const firstIndex = Math.ceil(min / step);
  const first = firstIndex * step;
  const tolerance = max + step * 1e-9;
  const upperBound = Number.isFinite(tolerance) ? tolerance : max;

  let previous = Number.NEGATIVE_INFINITY;
  for (let k = 0; k < 2048; k += 1) {
    const value = first + k * step;
    if (!Number.isFinite(value) || value > upperBound) break;
    if (k > 0 && value <= previous) invalidBounds();
    previous = value;
    ticks.push(cleanTickValue(value, step));
  }

  if (ticks.length === 0) {
    ticks.push(cleanTickValue(min, step));
    if (max !== min) ticks.push(cleanTickValue(max, step));
  }

  return { step, ticks };
}

function normalizeNegativeZeroText(text: string): string {
  return /^-0(?:\.0+)?(?:e[+-]?\d+)?$/i.test(text) ? "0" : text;
}

function trimDecimalText(text: string): string {
  if (!text.includes(".")) return normalizeNegativeZeroText(text);
  const trimmed = text.replace(/\.?0+$/, "");
  return normalizeNegativeZeroText(trimmed === "" || trimmed === "-" ? "0" : trimmed);
}

function formatCompactExponential(value: number, sigDigits: number): string {
  if (value === 0) return "0";
  const clamped = Math.max(1, Math.min(15, sigDigits));
  const raw = value.toExponential(clamped - 1);
  const match = /^(-?\d+)(?:\.(\d+))?e([+-]?\d+)$/i.exec(raw);
  if (match === null) return normalizeNegativeZeroText(raw);
  const intPart = match[1];
  const fracPart = (match[2] ?? "").replace(/0+$/, "");
  const expNum = Number(match[3]);
  const mantissa = fracPart.length > 0 ? `${intPart}.${fracPart}` : intPart;
  return normalizeNegativeZeroText(`${mantissa}e${expNum}`);
}

function formatPlainNumber(value: number, digits: number, trimZeros: boolean): string {
  if (value === 0) return "0";
  const clamped = Math.max(0, Math.min(20, digits));
  const fixed = value.toFixed(clamped);
  if (trimZeros) return trimDecimalText(fixed);
  return /^-?0(?:\.0+)?$/.test(fixed) ? "0" : fixed;
}

function formatOffsetToken(offset: number): string {
  const sign = offset >= 0 ? "+" : "-";
  const absVal = Math.abs(offset);
  if (absVal >= 1e5 || (absVal > 0 && absVal < 1e-3)) {
    return `${sign}${formatCompactExponential(absVal, 6)}`;
  }
  return `${sign}${trimDecimalText(absVal.toFixed(6))}`;
}

function hasCollisionsOrFakeZeros(
  rawValues: readonly number[],
  workValues: readonly number[],
  labels: readonly string[],
  workStep: number,
): boolean {
  const seen = new Map<string, number>();
  for (let i = 0; i < rawValues.length; i += 1) {
    const raw = rawValues[i];
    const work = workValues[i];
    const label = labels[i];
    if (label === "0" && Math.abs(work) > workStep * 1e-9) {
      return true;
    }
    const existing = seen.get(label);
    if (existing !== undefined && existing !== raw) {
      return true;
    }
    seen.set(label, raw);
  }
  return false;
}

export interface FormatAxisTicksOptions {
  /** Available axis length in CSS pixels used to thin crowded ticks. */
  availablePx?: number;
  /** Minimum spacing between adjacent tick labels in CSS pixels. */
  minSpacingPx?: number;
  /** Allow hoisting a shared multiplier or base offset into `factorLabel`. Defaults to true. */
  allowAxisFactor?: boolean;
}

export interface FormattedTickItem {
  readonly value: number;
  readonly label: string;
  readonly index: number;
}

export interface AxisTickFormat {
  readonly labels: readonly string[];
  readonly visible: readonly FormattedTickItem[];
  readonly factorLabel: string | null;
  readonly scaleExponent: number;
  readonly offset: number;
  readonly mode: "plain" | "scientific" | "scaled" | "offset" | "offset-scaled";
}

function selectVisibleTicks(
  ticks: readonly number[],
  labels: readonly string[],
  availablePx?: number,
  minSpacingPx?: number,
): FormattedTickItem[] {
  const all: FormattedTickItem[] = ticks.map((value, index) => ({
    value,
    label: labels[index],
    index,
  }));
  if (
    availablePx === undefined
    || !Number.isFinite(availablePx)
    || !(availablePx > 0)
    || all.length <= 1
  ) {
    return all;
  }

  const maxChars = Math.max(...labels.map((label) => label.length));
  const spacing = Math.max(minSpacingPx ?? 36, maxChars * 7.2 + 12);
  const maxVisible = Math.max(1, Math.floor(availablePx / spacing));
  if (all.length <= maxVisible) return all;

  if (maxVisible <= 1) {
    return [all[0]];
  }

  const stride = Math.max(2, Math.ceil((all.length - 1) / (maxVisible - 1)));
  const visible: FormattedTickItem[] = [];
  for (let i = 0; i < all.length; i += stride) {
    visible.push(all[i]);
  }
  const last = all[all.length - 1];
  const prev = visible[visible.length - 1];
  if (last.index !== prev.index) {
    const gapIndices = last.index - prev.index;
    if (gapIndices >= Math.max(1, Math.floor(stride * 0.65))) {
      visible.push(last);
    }
  }
  return visible;
}

/**
 * Formats an entire axis of tick values consistently so distinct values never
 * collapse to duplicate labels or fake zeros, using shared scale/offset factors
 * when helpful and thinning visible ticks when pixel space is tight.
 */
export function formatAxisTicks(
  ticks: readonly number[],
  step: number,
  options: FormatAxisTicksOptions = {},
): AxisTickFormat {
  assertFinite(step);
  if (!(step > 0)) invalidBounds();
  for (const tick of ticks) {
    assertFinite(tick);
  }

  if (ticks.length === 0) {
    return {
      labels: [],
      visible: [],
      factorLabel: null,
      scaleExponent: 0,
      offset: 0,
      mode: "plain",
    };
  }

  const allowAxisFactor = options.allowAxisFactor !== false;
  let minVal = ticks[0];
  let maxVal = ticks[0];
  let maxAbs = Math.abs(ticks[0]);
  for (let i = 1; i < ticks.length; i += 1) {
    const v = ticks[i];
    if (v < minVal) minVal = v;
    if (v > maxVal) maxVal = v;
    const absV = Math.abs(v);
    if (absV > maxAbs) maxAbs = absV;
  }
  const span = maxVal - minVal;

  // Detect large base with tiny span (e.g. [1e9, 1e9 + 1e-3])
  let offset = 0;
  if (allowAxisFactor && ticks.length >= 2 && span > 0 && maxAbs >= 1e5 && span / maxAbs < 1e-3) {
    const spanExp = Math.floor(Math.log10(Math.max(span, step)));
    const baseUnit = Math.pow(10, Math.max(0, spanExp + 2));
    const anchor = minVal + span / 2;
    let candidate = Math.round(anchor / baseUnit) * baseUnit;
    if (candidate === 0) candidate = Math.trunc(anchor / baseUnit) * baseUnit;
    if (Number.isFinite(candidate) && candidate !== 0) {
      offset = candidate;
    }
  }

  const rebased = offset === 0 ? [...ticks] : ticks.map((t) => t - offset);
  let workMaxAbs = 0;
  for (const v of rebased) {
    const absV = Math.abs(v);
    if (absV > workMaxAbs) workMaxAbs = absV;
  }

  const needsScientificScale =
    workMaxAbs > 0
    && (workMaxAbs < 1e-3 || workMaxAbs >= 1e6 || step < 1e-4 || step >= 1e5);

  let mode: AxisTickFormat["mode"] = offset !== 0 ? "offset" : "plain";
  let scaleExponent = 0;
  let factorLabel: string | null = offset !== 0 ? formatOffsetToken(offset) : null;
  let labels: string[];

  if (needsScientificScale && allowAxisFactor) {
    scaleExponent = Math.floor(Math.log10(workMaxAbs));
    const divisor = Math.pow(10, scaleExponent);
    const scaled = rebased.map((v) => v / divisor);
    const scaledStep = step / divisor;
    const baseDigits = Math.max(0, -Math.floor(Math.log10(scaledStep)));
    let chosen: string[] | null = null;
    for (let extra = 0; extra <= 8; extra += 1) {
      const candidate = scaled.map((v) => formatPlainNumber(v, baseDigits + extra, true));
      if (!hasCollisionsOrFakeZeros(ticks, scaled, candidate, scaledStep)) {
        chosen = candidate;
        break;
      }
    }
    labels = chosen ?? scaled.map((v) => formatCompactExponential(v, 6));
    mode = offset !== 0 ? "offset-scaled" : "scaled";
    const expToken = `×1e${scaleExponent}`;
    factorLabel = offset !== 0 ? `${formatOffsetToken(offset)} · ${expToken}` : expToken;
  } else if (needsScientificScale && !allowAxisFactor) {
    mode = "scientific";
    const isLargeBaseSmallSpan = ticks.length >= 2 && span > 0 && maxAbs >= 1e5 && span / maxAbs < 1e-3;
    if (isLargeBaseSmallSpan) {
      const baseDigits = Math.max(0, -Math.floor(Math.log10(step)));
      let chosen: string[] | null = null;
      for (let extra = 0; extra <= 8; extra += 1) {
        const digits = Math.min(20, baseDigits + extra);
        const candidate = ticks.map((v) => formatPlainNumber(v, digits, true));
        if (!hasCollisionsOrFakeZeros(ticks, ticks, candidate, step)) {
          chosen = candidate;
          break;
        }
      }
      labels = chosen ?? ticks.map((v) => formatCompactExponential(v, 12));
    } else {
      const ratioDigits = workMaxAbs > 0 ? Math.max(1, Math.ceil(Math.log10(workMaxAbs / step)) + 1) : 3;
      let chosen: string[] | null = null;
      for (let sig = Math.min(15, Math.max(2, ratioDigits)); sig <= 15; sig += 1) {
        const candidate = ticks.map((v) => formatCompactExponential(v, sig));
        if (!hasCollisionsOrFakeZeros(ticks, ticks, candidate, step)) {
          chosen = candidate;
          break;
        }
      }
      labels = chosen ?? ticks.map((v) => formatCompactExponential(v, 15));
    }
  } else {
    const baseDigits = Math.max(0, -Math.floor(Math.log10(step)));
    let chosen: string[] | null = null;
    for (let extra = 0; extra <= 10; extra += 1) {
      const digits = Math.min(20, baseDigits + extra);
      const trim = extra > 0 || offset !== 0;
      const candidate = rebased.map((v) => formatPlainNumber(v, digits, trim));
      if (!hasCollisionsOrFakeZeros(ticks, rebased, candidate, step)) {
        chosen = candidate;
        break;
      }
    }
    if (chosen === null) {
      mode = offset !== 0 ? "offset" : "scientific";
      chosen = rebased.map((v) => formatCompactExponential(v, 12));
    }
    labels = chosen;
  }

  const visible = selectVisibleTicks(ticks, labels, options.availablePx, options.minSpacingPx);
  return {
    labels,
    visible,
    factorLabel,
    scaleExponent,
    offset,
    mode,
  };
}

export function formatTick(value: number, step: number): string {
  assertFinite(value);
  assertFinite(step);
  if (!(step > 0)) invalidBounds();

  if (value === 0) return "0";
  const absVal = Math.abs(value);
  if (absVal < step * 1e-6 && step >= 1e-4) {
    // Small residual around zero relative to a coarse step rounds cleanly to "0"
    const digits = Math.min(6, Math.max(0, -Math.floor(Math.log10(step))));
    const formatted = value.toFixed(digits);
    return /^-?0(?:\.0+)?$/.test(formatted) ? "0" : formatted;
  }
  if ((absVal < 1e-3 && step < 1e-4) || (absVal >= 1e7 && step >= 1e4)) {
    const sigDigits = Math.min(12, Math.max(2, Math.ceil(Math.log10(Math.max(1, absVal / step))) + 2));
    return formatCompactExponential(value, sigDigits);
  }
  const digits = Math.min(15, Math.max(0, -Math.floor(Math.log10(step))));
  const formatted = value.toFixed(digits);
  if (/^-?0(?:\.0+)?$/.test(formatted)) {
    // Only collapse to "0" when value is genuinely negligible relative to step
    if (absVal < step * 0.5) return "0";
    return formatCompactExponential(value, 3);
  }
  return formatted;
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

export const CAMERA_MIN_PITCH = -89;
export const CAMERA_MAX_PITCH = 89;
export const CAMERA_MIN_DISTANCE = 1.2;
export const CAMERA_MAX_DISTANCE = 10;
export const DEFAULT_CAMERA_RADIUS = Math.sqrt(1 + 1 + 0.49);
export const DEFAULT_FOV_3D = 35;
export const DEFAULT_VIEW_3D: Readonly<View3D> = { yaw: -45, pitch: 30, distance: 2.6 };
export const BOX_HALF_EXTENTS: readonly [number, number, number] = [1, 1, 0.7];

export interface Plot3DSafeRect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
}

export interface Plot3DProjectedPoint {
  readonly x: number;
  readonly y: number;
  readonly depth: number;
  readonly distance: number;
}

export interface Plot3DFramingOptions {
  fovDeg?: number;
  radius?: number;
  autoFrame?: boolean;
  labelPadX?: number;
  labelPadTop?: number;
  labelPadBottom?: number;
}

export interface Plot3DFraming {
  readonly view: View3D;
  readonly cameraPosition: [number, number, number];
  readonly cameraOffset: [number, number, number];
  readonly target: [number, number, number];
  readonly fovDeg: number;
  readonly radius: number;
  readonly width: number;
  readonly height: number;
  readonly autoFramed: boolean;
  readonly safeRect: Plot3DSafeRect;
  readonly corners: readonly Plot3DProjectedPoint[];
  readonly origin: Plot3DProjectedPoint | null;
  readonly axisEnds: {
    readonly x: Plot3DProjectedPoint | null;
    readonly y: Plot3DProjectedPoint | null;
    readonly z: Plot3DProjectedPoint | null;
  };
  readonly bounds2D: { readonly minX: number; readonly minY: number; readonly maxX: number; readonly maxY: number } | null;
}

export function isDefaultView3D(view: View3D): boolean {
  return Math.abs(view.yaw - DEFAULT_VIEW_3D.yaw) <= 1e-6
    && Math.abs(view.pitch - DEFAULT_VIEW_3D.pitch) <= 1e-6
    && Math.abs(view.distance - DEFAULT_VIEW_3D.distance) <= 1e-6
    && !isNonZeroTarget(resolveViewTarget(view));
}

function norm3(x: number, y: number, z: number): [number, number, number] {
  const len = Math.hypot(x, y, z);
  return len > 0 && Number.isFinite(len) ? [x / len, y / len, z / len] : [0, 0, 0];
}

export function makeCameraBasis(
  camera: readonly [number, number, number],
  target: readonly [number, number, number],
): {
  dir: [number, number, number];
  right: [number, number, number];
  up: [number, number, number];
} {
  const dir = norm3(target[0] - camera[0], target[1] - camera[1], target[2] - camera[2]);
  const right = norm3(dir[1], -dir[0], 0);
  const up = norm3(
    right[1] * dir[2] - right[2] * dir[1],
    right[2] * dir[0] - right[0] * dir[2],
    right[0] * dir[1] - right[1] * dir[0],
  );
  return { dir, right, up };
}

export function projectPoint3D(
  point: readonly [number, number, number],
  camera: readonly [number, number, number],
  target: readonly [number, number, number],
  width: number,
  height: number,
  fovDeg = DEFAULT_FOV_3D,
): Plot3DProjectedPoint | null {
  const { dir, right, up } = makeCameraBasis(camera, target);
  const f = (height / 2) / Math.tan((fovDeg * Math.PI / 180) / 2);
  const rx = point[0] - camera[0];
  const ry = point[1] - camera[1];
  const rz = point[2] - camera[2];
  const depth = rx * dir[0] + ry * dir[1] + rz * dir[2];
  if (!(depth > 0) || !Number.isFinite(depth)) return null;
  return {
    x: width / 2 + ((rx * right[0] + ry * right[1] + rz * right[2]) * f) / depth,
    y: height / 2 - ((rx * up[0] + ry * up[1] + rz * up[2]) * f) / depth,
    depth,
    distance: Math.hypot(rx, ry, rz),
  };
}

const BOX_CORNERS_3D: readonly (readonly [number, number, number])[] = [
  [-1, -1, -0.7], [1, -1, -0.7], [1, 1, -0.7], [-1, 1, -0.7],
  [-1, -1, 0.7], [1, -1, 0.7], [1, 1, 0.7], [-1, 1, 0.7],
];

const AXIS_ANCHORS_3D: readonly (readonly [number, number, number])[] = [
  [0, -1.24, -0.74], [1.24, 0, -0.74], [-1.06, -1.06, 0.82],
  [-1, -1.11, -0.72], [1, -1.11, -0.72], [1.11, -1, -0.72], [1.11, 1, -0.72],
  [-1.11, -1.11, -0.7], [-1.11, -1.11, 0.7],
];

const ALL_FRAMING_ANCHORS = [...BOX_CORNERS_3D, ...AXIS_ANCHORS_3D];

export function computePlot3DFraming(
  view: View3D,
  width: number,
  height: number,
  options: Plot3DFramingOptions = {},
): Plot3DFraming {
  const clamped = clampView3D(view);
  const fovDeg = options.fovDeg ?? DEFAULT_FOV_3D;
  const radius = options.radius ?? DEFAULT_CAMERA_RADIUS;
  const autoFrame = options.autoFrame ?? isDefaultView3D(clamped);

  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const left = Math.min(8 + Math.min(options.labelPadX ?? 16, Math.max(4, w * 0.07)), w * 0.22);
  const right = Math.max(left + 16, w - left);
  const top = Math.min(8 + Math.min(options.labelPadTop ?? 12, Math.max(4, h * 0.06)), h * 0.18);
  const bottom = Math.max(top + 16, h - Math.min(8 + Math.min(options.labelPadBottom ?? 14, Math.max(4, h * 0.07)), h * 0.20));
  const safeRect: Plot3DSafeRect = { left, top, right, bottom, width: right - left, height: bottom - top };

  let effDist = clamped.distance;
  let effTarget: [number, number, number] = resolveViewTarget(clamped);
  const f = (h / 2) / Math.tan((fovDeg * Math.PI / 180) / 2);

  if (autoFrame) {
    const tcx = (left + right) / 2;
    const tcy = (top + bottom) / 2;
    for (let iter = 0; iter < 6; iter += 1) {
      const off = cameraOffset({ yaw: clamped.yaw, pitch: clamped.pitch, distance: effDist }, radius);
      const cam: [number, number, number] = [effTarget[0] + off[0], effTarget[1] + off[1], effTarget[2] + off[2]];
      let minX = Number.POSITIVE_INFINITY;
      let maxX = Number.NEGATIVE_INFINITY;
      let minY = Number.POSITIVE_INFINITY;
      let maxY = Number.NEGATIVE_INFINITY;
      let allVis = true;
      for (const p of ALL_FRAMING_ANCHORS) {
        const pr = projectPoint3D(p, cam, effTarget, w, h, fovDeg);
        if (pr === null || pr.depth <= 1e-4) { allVis = false; continue; }
        if (pr.x < minX) minX = pr.x;
        if (pr.x > maxX) maxX = pr.x;
        if (pr.y < minY) minY = pr.y;
        if (pr.y > maxY) maxY = pr.y;
      }
      if (!allVis || !Number.isFinite(minX)) {
        effDist = clamp(effDist * 1.35, clamped.distance, CAMERA_MAX_DISTANCE);
        continue;
      }
      const errX = (minX + maxX) / 2 - tcx;
      const errY = (minY + maxY) / 2 - tcy;
      const { right: rVec, up: uVec } = makeCameraBasis(cam, effTarget);
      const md = effDist * radius;
      const sR = (errX * md / f) * 0.85;
      const sU = (-errY * md / f) * 0.85;
      effTarget = [
        effTarget[0] + rVec[0] * sR + uVec[0] * sU,
        effTarget[1] + rVec[1] * sR + uVec[1] * sU,
        effTarget[2] + rVec[2] * sR + uVec[2] * sU,
      ];
      const scale = Math.max((maxX - minX) / safeRect.width, (maxY - minY) / safeRect.height);
      if (minX >= left - 0.5 && maxX <= right + 0.5 && minY >= top - 0.5 && maxY <= bottom + 0.5 && Math.abs(errX) < 1 && Math.abs(errY) < 1) {
        break;
      }
      if (scale > 1.005 || (scale < 0.94 && effDist > clamped.distance)) {
        effDist = clamp(effDist * Math.max(0.75, Math.min(1.8, scale)), clamped.distance, CAMERA_MAX_DISTANCE);
      }
    }
  }

  const effView: View3D = {
    yaw: clamped.yaw,
    pitch: clamped.pitch,
    distance: effDist,
    ...(isNonZeroTarget(effTarget) ? { target: [effTarget[0], effTarget[1], effTarget[2]] } : {}),
  };
  const off = cameraOffset(effView, radius);
  const camPos: [number, number, number] = [effTarget[0] + off[0], effTarget[1] + off[1], effTarget[2] + off[2]];
  const corners: Plot3DProjectedPoint[] = [];
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const corner of BOX_CORNERS_3D) {
    const p = projectPoint3D(corner, camPos, effTarget, w, h, fovDeg);
    if (p !== null) {
      corners.push(p);
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
  }
  return {
    view: effView,
    cameraPosition: camPos,
    cameraOffset: off,
    target: effTarget,
    fovDeg,
    radius,
    width: w,
    height: h,
    autoFramed: autoFrame,
    safeRect,
    corners,
    origin: projectPoint3D([0, 0, 0], camPos, effTarget, w, h, fovDeg),
    axisEnds: {
      x: projectPoint3D([0, -1.24, -0.74], camPos, effTarget, w, h, fovDeg),
      y: projectPoint3D([1.24, 0, -0.74], camPos, effTarget, w, h, fovDeg),
      z: projectPoint3D([-1.06, -1.06, 0.82], camPos, effTarget, w, h, fovDeg),
    },
    bounds2D: corners.length > 0 ? { minX, minY, maxX, maxY } : null,
  };
}

export function resolveViewTarget(view: View3D): [number, number, number] {
  const target = view.target;
  if (target === undefined) return [0, 0, 0];
  const tx = target[0];
  const ty = target[1];
  const tz = target[2];
  assertFinite(tx);
  assertFinite(ty);
  assertFinite(tz);
  return [tx, ty, tz];
}

export function isNonZeroTarget(target: readonly [number, number, number]): boolean {
  return Math.hypot(target[0], target[1], target[2]) > 1e-9;
}

export function cloneView3D(view: View3D): View3D {
  const target = view.target !== undefined ? resolveViewTarget(view) : null;
  return {
    yaw: view.yaw,
    pitch: view.pitch,
    distance: view.distance,
    ...(target !== null && isNonZeroTarget(target) ? { target: [target[0], target[1], target[2]] } : {}),
  };
}

export function clampView3D(view: View3D): View3D {
  assertFinite(view.yaw);
  assertFinite(view.pitch);
  assertFinite(view.distance);
  const target = view.target !== undefined ? resolveViewTarget(view) : null;
  return {
    yaw: view.yaw,
    pitch: clamp(view.pitch, CAMERA_MIN_PITCH, CAMERA_MAX_PITCH),
    distance: clamp(view.distance, CAMERA_MIN_DISTANCE, CAMERA_MAX_DISTANCE),
    ...(target !== null && isNonZeroTarget(target) ? { target: [target[0], target[1], target[2]] } : {}),
  };
}

export function cameraOffset(
  view: Pick<View3D, "yaw" | "pitch" | "distance">,
  radius = DEFAULT_CAMERA_RADIUS,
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
  const offset: [number, number, number] = [
    distance * Math.cos(pitch) * Math.cos(yaw),
    distance * Math.cos(pitch) * Math.sin(yaw),
    distance * Math.sin(pitch),
  ];
  if (!offset.every(Number.isFinite)) {
    throw new FastVizError("CONFIG_INVALID", MATH_MESSAGES.transformResult);
  }

  return offset;
}

export function cameraPosition(
  view: View3D,
  radius = DEFAULT_CAMERA_RADIUS,
): [number, number, number] {
  const offset = cameraOffset(view, radius);
  const target = resolveViewTarget(view);
  const position: [number, number, number] = [
    target[0] + offset[0],
    target[1] + offset[1],
    target[2] + offset[2],
  ];
  if (!position.every(Number.isFinite)) {
    throw new FastVizError("CONFIG_INVALID", MATH_MESSAGES.transformResult);
  }

  return position;
}
