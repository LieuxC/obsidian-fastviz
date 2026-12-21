import type { Mat2 } from "./eigen2d";

export interface TransformCamera {
  centerX: number;
  centerY: number;
  /** World half-span mapped to Math.min(stageWidth, stageHeight) / 2 (1:1 isotropic scale). */
  worldHalfSpan: number;
}

export interface WorldRect {
  readonly xMin: number;
  readonly xMax: number;
  readonly yMin: number;
  readonly yMax: number;
}

export interface WorldViewportMetrics extends WorldRect {
  readonly width: number;
  readonly height: number;
  readonly pxPerUnit: number;
  worldToScreenX(x: number): number;
  worldToScreenY(y: number): number;
  screenToWorldX(px: number): number;
  screenToWorldY(py: number): number;
}

export interface DeformedGridSegment {
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly isVertical: boolean;
  readonly isAxis: boolean;
}

export const MIN_WORLD_HALF_SPAN = 0.05;
export const MAX_WORLD_HALF_SPAN = 5000;
const LINE_EPS = 1e-9;

export function clampTransformCamera(camera: TransformCamera): TransformCamera {
  const centerX = Number.isFinite(camera.centerX) ? camera.centerX : 0;
  const centerY = Number.isFinite(camera.centerY) ? camera.centerY : 0;
  const rawSpan = Number.isFinite(camera.worldHalfSpan) && camera.worldHalfSpan > 0
    ? camera.worldHalfSpan
    : 3;
  const worldHalfSpan = Math.min(MAX_WORLD_HALF_SPAN, Math.max(MIN_WORLD_HALF_SPAN, rawSpan));
  return { centerX, centerY, worldHalfSpan };
}

export function computeWorldViewport(
  camera: TransformCamera,
  width: number,
  height: number,
): WorldViewportMetrics {
  const safeW = Math.max(1, Number.isFinite(width) ? width : 580);
  const safeH = Math.max(1, Number.isFinite(height) ? height : 400);
  const cam = clampTransformCamera(camera);
  const minDim = Math.min(safeW, safeH);
  const pxPerUnit = minDim / (2 * cam.worldHalfSpan);
  const halfW = (safeW * 0.5) / pxPerUnit;
  const halfH = (safeH * 0.5) / pxPerUnit;
  const cx = safeW * 0.5;
  const cy = safeH * 0.5;

  return {
    width: safeW,
    height: safeH,
    pxPerUnit,
    xMin: cam.centerX - halfW,
    xMax: cam.centerX + halfW,
    yMin: cam.centerY - halfH,
    yMax: cam.centerY + halfH,
    worldToScreenX: (x: number): number => cx + (x - cam.centerX) * pxPerUnit,
    worldToScreenY: (y: number): number => cy - (y - cam.centerY) * pxPerUnit,
    screenToWorldX: (px: number): number => cam.centerX + (px - cx) / pxPerUnit,
    screenToWorldY: (py: number): number => cam.centerY - (py - cy) / pxPerUnit,
  };
}

/** Picks the smallest 1-2-5 × 10^n step >= minStep. */
export function pickNiceStep(minStep: number): number {
  if (!Number.isFinite(minStep) || minStep <= 0) return 1;
  const exp = Math.floor(Math.log10(minStep));
  const pow10 = Math.pow(10, exp);
  const norm = minStep / pow10;
  if (norm <= 1) return pow10;
  if (norm <= 2) return 2 * pow10;
  if (norm <= 5) return 5 * pow10;
  return 10 * pow10;
}

/**
 * Clips an infinite parametric line P(s) = (p0x, p0y) + s * (dirX, dirY)
 * against a world-space rectangle using Liang–Barsky slab intersection.
 */
export function clipInfiniteLineToRect(
  p0x: number,
  p0y: number,
  dirX: number,
  dirY: number,
  rect: WorldRect,
  pad = 0,
): readonly [number, number, number, number] | null {
  if (Math.hypot(dirX, dirY) <= LINE_EPS) return null;

  const xMin = rect.xMin - pad;
  const xMax = rect.xMax + pad;
  const yMin = rect.yMin - pad;
  const yMax = rect.yMax + pad;

  let sMin = Number.NEGATIVE_INFINITY;
  let sMax = Number.POSITIVE_INFINITY;

  if (Math.abs(dirX) <= LINE_EPS) {
    if (p0x < xMin || p0x > xMax) return null;
  } else {
    const sx1 = (xMin - p0x) / dirX;
    const sx2 = (xMax - p0x) / dirX;
    sMin = Math.max(sMin, Math.min(sx1, sx2));
    sMax = Math.min(sMax, Math.max(sx1, sx2));
  }

  if (Math.abs(dirY) <= LINE_EPS) {
    if (p0y < yMin || p0y > yMax) return null;
  } else {
    const sy1 = (yMin - p0y) / dirY;
    const sy2 = (yMax - p0y) / dirY;
    sMin = Math.max(sMin, Math.min(sy1, sy2));
    sMax = Math.min(sMax, Math.max(sy1, sy2));
  }

  if (!Number.isFinite(sMin) || !Number.isFinite(sMax) || sMax < sMin) return null;

  return [
    p0x + sMin * dirX,
    p0y + sMin * dirY,
    p0x + sMax * dirX,
    p0y + sMax * dirY,
  ];
}

function buildIndexRange(minVal: number, maxVal: number, step: number, maxCount: number): number[] {
  const kMin = Math.floor(minVal / step);
  const kMax = Math.ceil(maxVal / step);
  if (kMax < kMin) return [];
  const total = kMax - kMin + 1;
  if (total <= maxCount) {
    const out: number[] = [];
    for (let k = kMin; k <= kMax; k += 1) out.push(k);
    return out;
  }
  const mid = Math.round((kMin + kMax) * 0.5);
  const half = Math.floor((maxCount - 1) * 0.5);
  const start = mid - half;
  const end = start + maxCount - 1;
  const out: number[] = [];
  for (let k = start; k <= end; k += 1) out.push(k);
  if (kMin <= 0 && kMax >= 0 && (start > 0 || end < 0)) {
    out.push(0);
  }
  return out;
}

/**
 * Computes screen-clipped deformed grid segments under M = [[a, b], [c, d]]
 * covering the full current viewport with O(1) bounded line count.
 */
export function computeDeformedGridSegments(
  m: Mat2,
  metrics: WorldViewportMetrics,
  maxLinesPerAxis = 41,
  minSpacingPx = 32,
): DeformedGridSegment[] {
  const a = m[0][0];
  const b = m[0][1];
  const c = m[1][0];
  const d = m[1][1];
  const det = a * d - b * c;
  const len1 = Math.hypot(a, c);
  const len2 = Math.hypot(b, d);
  const pad = 4 / metrics.pxPerUnit;
  const segments: DeformedGridSegment[] = [];

  const pushClipped = (
    p0x: number,
    p0y: number,
    dirX: number,
    dirY: number,
    isVertical: boolean,
    isAxis: boolean,
  ): void => {
    const clipped = clipInfiniteLineToRect(p0x, p0y, dirX, dirY, metrics, pad);
    if (clipped === null) return;
    segments.push({
      x1: clipped[0],
      y1: clipped[1],
      x2: clipped[2],
      y2: clipped[3],
      isVertical,
      isAxis,
    });
  };

  const scaleNorm = len1 * len2 + 1;
  if (Math.abs(det) > 1e-6 * scaleNorm && len1 > LINE_EPS && len2 > LINE_EPS) {
    // Project the 4 padded viewport corners through M⁻¹ to get exact pre-image bounds [uMin, uMax] × [vMin, vMax]
    const x0 = metrics.xMin - pad;
    const x1 = metrics.xMax + pad;
    const y0 = metrics.yMin - pad;
    const y1 = metrics.yMax + pad;
    const corners: readonly [number, number][] = [
      [x0, y0],
      [x1, y0],
      [x0, y1],
      [x1, y1],
    ];
    let uMin = Number.POSITIVE_INFINITY;
    let uMax = Number.NEGATIVE_INFINITY;
    let vMin = Number.POSITIVE_INFINITY;
    let vMax = Number.NEGATIVE_INFINITY;
    const invDet = 1 / det;
    for (const [cx, cy] of corners) {
      const u = (d * cx - b * cy) * invDet;
      const v = (-c * cx + a * cy) * invDet;
      if (u < uMin) uMin = u;
      if (u > uMax) uMax = u;
      if (v < vMin) vMin = v;
      if (v > vMax) vMax = v;
    }

    const usableSlots = Math.max(4, maxLinesPerAxis - 2);
    const minWorldSpacing = minSpacingPx / metrics.pxPerUnit;

    // Family 1: pre-image vertical lines u = k * stepU -> parallel to column 2 (b, d)
    const perpUnitU = Math.abs(det) / len2;
    const stepU = pickNiceStep(Math.max(minWorldSpacing / perpUnitU, (uMax - uMin) / usableSlots));
    for (const k of buildIndexRange(uMin, uMax, stepU, maxLinesPerAxis)) {
      const u = k * stepU;
      pushClipped(a * u, c * u, b, d, true, k === 0);
    }

    // Family 2: pre-image horizontal lines v = k * stepV -> parallel to column 1 (a, c)
    const perpUnitV = Math.abs(det) / len1;
    const stepV = pickNiceStep(Math.max(minWorldSpacing / perpUnitV, (vMax - vMin) / usableSlots));
    for (const k of buildIndexRange(vMin, vMax, stepV, maxLinesPerAxis)) {
      const v = k * stepV;
      pushClipped(b * v, d * v, a, c, false, k === 0);
    }
    return segments;
  }

  // Singular / near-singular fallback (e.g. rank-1 projection or det = 0 mid-flip at t = 0.5)
  if (len2 > LINE_EPS) {
    pushClipped(0, 0, b, d, true, true);
  }
  if (len1 > LINE_EPS) {
    pushClipped(0, 0, a, c, false, true);
  }
  return segments;
}

export interface LabelPlacementInput {
  readonly id: string;
  readonly ax: number;
  readonly ay: number;
  readonly width: number;
  readonly height: number;
  readonly ox: number;
  readonly oy: number;
}

export interface LabelPlacementResult {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly anchor: "start" | "end";
  readonly needsLeader: boolean;
  readonly boxX: number;
  readonly boxY: number;
}

/**
 * Places vector/eigen labels around their screen endpoints across 4 quadrants
 * (with progressive radial offsets on collision) and emits leader-line flags when displaced.
 */
export function placeQuadrantLabels(
  items: readonly LabelPlacementInput[],
  stageW: number,
  stageH: number,
): LabelPlacementResult[] {
  const placed: Array<{ x1: number; y1: number; x2: number; y2: number }> = [
    // Keep clear of bottom-right zoom HUD
    { x1: stageW - 92, y1: stageH - 46, x2: stageW, y2: stageH },
  ];
  const pad = 6;
  const results: LabelPlacementResult[] = [];

  for (const item of items) {
    const dirX = item.ax >= item.ox ? 1 : -1;
    const dirY = item.ay <= item.oy ? -1 : 1;
    const quadrants: Array<[number, number]> = [
      [dirX, dirY],
      [dirX, -dirY],
      [-dirX, dirY],
      [-dirX, -dirY],
    ];
    const radii = [10, 26, 44, 62];
    let best: LabelPlacementResult | null = null;
    let bestBox: { x1: number; y1: number; x2: number; y2: number } | null = null;
    let bestPenalty = Number.POSITIVE_INFINITY;

    for (const r of radii) {
      for (const [qx, qy] of quadrants) {
        const anchor: "start" | "end" = qx >= 0 ? "start" : "end";
        const rawX = item.ax + qx * r;
        const rawY = item.ay + qy * (r * 0.72 + (qy > 0 ? item.height * 0.65 : 2));
        const boxLeft = anchor === "start" ? rawX : rawX - item.width;
        const clampedLeft = Math.min(Math.max(pad, boxLeft), Math.max(pad, stageW - item.width - pad));
        const boxTop = Math.min(Math.max(pad, rawY - item.height + 3), Math.max(pad, stageH - item.height - pad));
        const x = anchor === "start" ? clampedLeft : clampedLeft + item.width;
        const y = boxTop + item.height - 3;
        const box = { x1: clampedLeft - 2, y1: boxTop - 2, x2: clampedLeft + item.width + 2, y2: boxTop + item.height + 2 };

        let overlap = 0;
        for (const p of placed) {
          const oxOverlap = Math.min(box.x2, p.x2) - Math.max(box.x1, p.x1);
          const oyOverlap = Math.min(box.y2, p.y2) - Math.max(box.y1, p.y1);
          if (oxOverlap > 0 && oyOverlap > 0) overlap += oxOverlap * oyOverlap;
        }
        const dist = Math.hypot((box.x1 + box.x2) * 0.5 - item.ax, (box.y1 + box.y2) * 0.5 - item.ay);
        const penalty = overlap * 100 + dist * 0.25 + (r > 10 ? 8 : 0);
        if (penalty < bestPenalty) {
          bestPenalty = penalty;
          bestBox = box;
          best = {
            id: item.id,
            x,
            y,
            anchor,
            needsLeader: r > 10 || Math.hypot(x - item.ax, y - item.ay) > 22,
            boxX: clampedLeft + item.width * 0.5,
            boxY: boxTop + item.height * 0.5,
          };
        }
        if (overlap === 0 && r === 10) break;
      }
      if (bestPenalty < 25) break;
    }

    if (best !== null && bestBox !== null) {
      placed.push(bestBox);
      results.push(best);
    }
  }
  return results;
}
