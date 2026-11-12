import { FastVizError } from "../errors";
import { percentileSorted } from "../math";
import type { Range, SurfaceData } from "../types";
import { LIMITS } from "./limits";
import type { RawSurface } from "./surface";

const MAX_RANGE_SAMPLES = 20_000;

function assertPercentiles(lowP: number, highP: number): void {
  if (!Number.isFinite(lowP) || !Number.isFinite(highP) || lowP < 0 || highP > 1 || lowP > highP) {
    throw new FastVizError("CONFIG_INVALID", "值域分位数必须满足 0 ≤ lowP ≤ highP ≤ 1。");
  }
}

function collectFiniteValues(values: ArrayLike<number>, valid: ArrayLike<number> | null): number[] {
  const collected: number[] = [];
  for (let i = 0; i < values.length; i += 1) {
    if (valid !== null && (valid[i] === undefined || valid[i] === 0)) continue;
    const value = values[i];
    if (value !== undefined && Number.isFinite(value)) collected.push(value);
  }
  return collected;
}

function evenlySample(values: number[], limit: number): number[] {
  if (values.length <= limit) return values;
  const sampled = new Array<number>(limit);
  const scale = (values.length - 1) / (limit - 1);
  for (let i = 0; i < limit; i += 1) {
    const sourceIndex = i === limit - 1 ? values.length - 1 : Math.floor(i * scale);
    sampled[i] = values[sourceIndex] ?? 0;
  }
  return sampled;
}

export function autoRange(
  values: ArrayLike<number>,
  valid: ArrayLike<number> | null,
  lowP = 0.01,
  highP = 0.99,
): Range {
  assertPercentiles(lowP, highP);
  const finite = collectFiniteValues(values, valid);
  if (finite.length === 0) return { min: -1, max: 1 };

  const sample = evenlySample(finite, MAX_RANGE_SAMPLES);
  sample.sort((a, b) => a - b);
  const min = percentileSorted(sample, lowP);
  const max = percentileSorted(sample, highP);
  const span = max - min;
  if (span < 1e-12) {
    const center = min + span / 2;
    return { min: center - 1, max: center + 1 };
  }

  const padding = span * 0.05;
  const expanded = { min: min - padding, max: max + padding };
  if (!Number.isFinite(expanded.min) || !Number.isFinite(expanded.max)) {
    throw new FastVizError("CONFIG_INVALID", "自动值域超出有限数范围。");
  }
  return expanded;
}

function assertRange(range: Range): void {
  if (!Number.isFinite(range.min) || !Number.isFinite(range.max) || !(range.min < range.max)) {
    throw new FastVizError("CONFIG_INVALID", "固定 zRange 必须是有限且递增的范围。");
  }
}

interface BoundsAccumulator {
  min: number;
  max: number;
}

function extend(bounds: BoundsAccumulator, value: number): void {
  bounds.min = Math.min(bounds.min, value);
  bounds.max = Math.max(bounds.max, value);
}

function boundsOrDefault(bounds: BoundsAccumulator): Range {
  return Number.isFinite(bounds.min) && Number.isFinite(bounds.max)
    ? { min: bounds.min, max: bounds.max }
    : { min: -1, max: 1 };
}

export function finalizeSurfaces(raw: RawSurface[], zFixed: Range | null): SurfaceData[] {
  if (raw.length > LIMITS.maxSurfaces) {
    throw new FastVizError("CONFIG_LIMIT", `曲面数量不能超过 ${LIMITS.maxSurfaces} 个。`);
  }
  const zValues: number[] = [];
  let totalVertices = 0;
  for (const surface of raw) {
    if (!Number.isInteger(surface.nu) || !Number.isInteger(surface.nv)
      || surface.nu < 1 || surface.nv < 1
      || surface.positions.length !== surface.valid.length * 3
      || surface.nu * surface.nv !== surface.valid.length) {
      throw new FastVizError("DATA_INVALID", "曲面 positions 与 valid 长度不匹配。");
    }
    totalVertices += surface.valid.length;
    if (totalVertices > LIMITS.maxEval3D) {
      throw new FastVizError("CONFIG_LIMIT", "单次曲面求值次数超过上限。");
    }
    for (let i = 0; i < surface.valid.length; i += 1) {
      const z = surface.positions[i * 3 + 2];
      if (surface.valid[i] !== 0 && z !== undefined && Number.isFinite(z)) zValues.push(z);
    }
  }

  if (zFixed !== null) assertRange(zFixed);
  const zRange = zFixed === null ? autoRange(zValues, null) : { min: zFixed.min, max: zFixed.max };
  const span = zRange.max - zRange.min;
  if (!Number.isFinite(span) || !(span > 0)) {
    throw new FastVizError("CONFIG_INVALID", "zRange 跨度必须是有限正数。");
  }
  const clipMin = zRange.min - span * 0.5;
  const clipMax = zRange.max + span * 0.5;
  if (!Number.isFinite(clipMin) || !Number.isFinite(clipMax)) {
    throw new FastVizError("CONFIG_INVALID", "zRange 裁剪边界必须是有限数。");
  }

  return raw.map((source) => {
    const positions = source.positions.slice();
    const valid = source.valid.slice();
    const xBounds: BoundsAccumulator = { min: Number.POSITIVE_INFINITY, max: Number.NEGATIVE_INFINITY };
    const yBounds: BoundsAccumulator = { min: Number.POSITIVE_INFINITY, max: Number.NEGATIVE_INFINITY };
    const zBounds: BoundsAccumulator = { min: Number.POSITIVE_INFINITY, max: Number.NEGATIVE_INFINITY };

    for (let i = 0; i < valid.length; i += 1) {
      const offset = i * 3;
      const x = positions[offset];
      const y = positions[offset + 1];
      const z = positions[offset + 2];
      if (valid[i] === 0 || x === undefined || y === undefined || z === undefined
        || !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)
        || z < clipMin || z > clipMax) {
        valid[i] = 0;
        continue;
      }
      extend(xBounds, x);
      extend(yBounds, y);
      extend(zBounds, z);
    }

    const zBoundsOutput = Number.isFinite(zBounds.min) && Number.isFinite(zBounds.max)
      ? { min: zBounds.min, max: zBounds.max }
      : { ...zRange };
    return {
      nu: source.nu,
      nv: source.nv,
      positions,
      valid,
      zRange: { min: zRange.min, max: zRange.max },
      bounds: {
        x: boundsOrDefault(xBounds),
        y: boundsOrDefault(yBounds),
        z: zBoundsOutput,
      },
    };
  });
}
