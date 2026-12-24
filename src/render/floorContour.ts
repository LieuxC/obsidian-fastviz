import type { Range } from "../core/types";
import { normalizeZToT } from "./colormap";
import { computeDataContourLevels } from "./styles";

export const MESH_FLOOR_CONTOUR_DIVISIONS = 8;
export const MESH_FLOOR_MAJOR_EVERY = 2;

export interface MeshFloorContourSegment {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly t: number;
  readonly major: boolean;
}

/**
 * Slices a triangle mesh by horizontal z-contour levels and projects the
 * resulting iso-contour line segments onto the XY plane.
 * Uses normalized XY coordinates from `positions` and raw Z heights from `zPositions`.
 */
export function extractMeshFloorContourSegments(
  positions: Float32Array,
  valid: Uint8Array,
  indices: Uint32Array,
  zPositions: Float32Array,
  zRange: Range,
  divisions = MESH_FLOOR_CONTOUR_DIVISIONS,
  majorEvery = MESH_FLOOR_MAJOR_EVERY,
): MeshFloorContourSegment[] {
  if (indices.length < 3) return [];
  const levels = computeDataContourLevels(zRange, divisions, majorEvery);
  if (levels.length === 0) return [];

  const segments: MeshFloorContourSegment[] = [];
  const triVerts = [0, 0, 0];
  const triHeights = [0, 0, 0];
  const ptsX = [0, 0, 0];
  const ptsY = [0, 0, 0];

  for (let i = 0; i + 2 < indices.length; i += 3) {
    const i0 = indices[i];
    const i1 = indices[i + 1];
    const i2 = indices[i + 2];
    if (i0 === undefined || i1 === undefined || i2 === undefined) continue;
    if (valid[i0] !== 1 || valid[i1] !== 1 || valid[i2] !== 1) continue;

    const z0 = zPositions[i0 * 3 + 2];
    const z1 = zPositions[i1 * 3 + 2];
    const z2 = zPositions[i2 * 3 + 2];
    if (z0 === undefined || z1 === undefined || z2 === undefined) continue;
    if (!Number.isFinite(z0) || !Number.isFinite(z1) || !Number.isFinite(z2)) continue;

    const h0 = normalizeZToT(z0, zRange);
    const h1 = normalizeZToT(z1, zRange);
    const h2 = normalizeZToT(z2, zRange);
    const minH = Math.min(h0, h1, h2);
    const maxH = Math.max(h0, h1, h2);
    if (maxH - minH <= 1e-5) continue;

    triVerts[0] = i0;
    triVerts[1] = i1;
    triVerts[2] = i2;
    triHeights[0] = h0;
    triHeights[1] = h1;
    triHeights[2] = h2;

    for (let li = 0; li < levels.length; li += 1) {
      const level = levels[li];
      if (level === undefined) continue;
      const iso = level.t;
      if (iso < minH || iso > maxH) continue;

      let count = 0;
      for (let edge = 0; edge < 3; edge += 1) {
        const nextEdge = (edge + 1) % 3;
        const ha = triHeights[edge] ?? 0;
        const hb = triHeights[nextEdge] ?? 0;
        if ((ha <= iso && hb > iso) || (hb <= iso && ha > iso)) {
          const denom = hb - ha;
          if (Math.abs(denom) < 1e-9) continue;
          const u = (iso - ha) / denom;
          const va = triVerts[edge] ?? 0;
          const vb = triVerts[nextEdge] ?? 0;
          const oa = va * 3;
          const ob = vb * 3;
          const xa = positions[oa] ?? 0;
          const ya = positions[oa + 1] ?? 0;
          const xb = positions[ob] ?? 0;
          const yb = positions[ob + 1] ?? 0;
          if (count < 3) {
            ptsX[count] = xa + (xb - xa) * u;
            ptsY[count] = ya + (yb - ya) * u;
            count += 1;
          }
        }
      }

      if (count >= 2) {
        segments.push({
          x0: ptsX[0] ?? 0,
          y0: ptsY[0] ?? 0,
          x1: ptsX[1] ?? 0,
          y1: ptsY[1] ?? 0,
          t: iso,
          major: level.major,
        });
      }
    }
  }

  return segments;
}
