import { FastVizError } from "../../core/errors";
import { computePlot3DFraming, DEFAULT_CAMERA_RADIUS } from "../../core/math";
import { resolvePlot3DBounds } from "../../core/runtime/plotModel";
import { collectAdaptiveGridPrimitives } from "../../core/sampling/surface";
import type {
  Colormap,
  Plot3DFinish,
  PlotStyle,
  Range,
  SurfaceData,
  ThemeInfo,
  View3D,
} from "../../core/types";
import { linearChannelToSrgb, normalizeZToT, sampleColormap, srgbChannelToLinear } from "../colormap";
import { extractMeshFloorContourSegments } from "../floorContour";
import {
  DATA_CONTOUR_DIVISIONS,
  DATA_CONTOUR_MAJOR_EVERY,
  evaluateSurfaceFloorEligibility,
  getPlotStylePreset,
  resolveSurfaceAidLayers,
  resolveSurfaceAppearance,
  type ResolvedSurfaceAppearance,
  type SurfaceAidDecision,
} from "../styles";
import {
  computePoint3DSpriteMetrics,
  cross,
  drawAxesForeground,
  drawBackFrameAndFloor,
  drawSurfaceBorder2D,
  makeProjector,
  normalize,
  normalizeAxis,
  unionRange,
  type Paint3DExtras,
  type Projector3D,
  type ScreenPoint,
  type Vec3,
} from "./softwareAxes";

export type { Paint3DExtras };

interface Quad {
  a: ScreenPoint;
  b: ScreenPoint;
  c: ScreenPoint;
  d: ScreenPoint | null;
  ha: number;
  hb: number;
  hc: number;
  hd: number;
  depth: number;
  color: string;
  opacity: number;
  showMesh: boolean;
  meshAlpha: number;
  meshColor: string;
  contourAlpha: number;
  contourColor: string;
}

const MAX_CELLS_PER_SIDE = 48;

// Reusable typed scratch buffers to avoid GC churn during static orbit dragging.
let sortDepthScratch = new Float64Array(4096);
let sortIndexScratch = new Int32Array(4096);
const colorScratch = new Float32Array(3);

function ensureSortCapacity(count: number): void {
  if (sortDepthScratch.length >= count) return;
  let nextCap = sortDepthScratch.length;
  while (nextCap < count) nextCap *= 2;
  sortDepthScratch = new Float64Array(nextCap);
  sortIndexScratch = new Int32Array(nextCap);
}

function sortIndicesByDepthDesc(indices: Int32Array, depths: Float64Array, count: number): void {
  if (count <= 1) return;
  indices.subarray(0, count).sort((a, b) => depths[b] - depths[a]);
}

type DepthDrawable =
  | { kind: "quad"; depth: number; quad: Quad }
  | { kind: "curveSeg"; depth: number; a: ScreenPoint; b: ScreenPoint; color: string; width: number; dashed: boolean }
  | { kind: "point"; depth: number; p: ScreenPoint; color: string; size: number; label?: string }
  | { kind: "vector"; depth: number; start: ScreenPoint; end: ScreenPoint; color: string; width: number; dashed: boolean; label?: string };

function computeFacetLighting(
  nx: number,
  ny: number,
  nz: number,
  viewDir: Vec3,
  keyLight: Vec3,
  halfVec: Vec3,
): { diffuse: number; specular: number; ndotv: number; ndotl: number } {
  const normalLength = Math.hypot(nx, ny, nz);
  if (!(normalLength > 1e-12) || !Number.isFinite(normalLength)) {
    return { diffuse: 0.78, specular: 0, ndotv: 0.85, ndotl: 0.6 };
  }
  const ux = nx / normalLength;
  const uy = ny / normalLength;
  const uz = nz / normalLength;
  const rawView = ux * viewDir[0] + uy * viewDir[1] + uz * viewDir[2];
  const sign = rawView < 0 ? -1 : 1;
  const fnx = ux * sign;
  const fny = uy * sign;
  const fnz = uz * sign;
  const ndotv = Math.min(1, Math.max(0, Math.abs(rawView)));
  const ndotl = Math.max(0, fnx * keyLight[0] + fny * keyLight[1] + fnz * keyLight[2]);
  const sky = 0.5 + 0.5 * fnz;
  const diffuse = 0.54 + 0.16 * sky + 0.34 * ndotl;
  const ndoth = Math.max(0, fnx * halfVec[0] + fny * halfVec[1] + fnz * halfVec[2]);
  const specular = Math.pow(ndoth, 28) * 0.14;
  return { diffuse, specular, ndotv, ndotl };
}

function triLighting(
  vertices: Float32Array,
  a: number,
  b: number,
  c: number,
  viewDir: Vec3,
  keyLight: Vec3,
  halfVec: Vec3,
): { diffuse: number; specular: number; ndotv: number; ndotl: number } {
  const oa = a * 3;
  const ob = b * 3;
  const oc = c * 3;
  const e1x = (vertices[ob] ?? 0) - (vertices[oa] ?? 0);
  const e1y = (vertices[ob + 1] ?? 0) - (vertices[oa + 1] ?? 0);
  const e1z = (vertices[ob + 2] ?? 0) - (vertices[oa + 2] ?? 0);
  const e2x = (vertices[oc] ?? 0) - (vertices[oa] ?? 0);
  const e2y = (vertices[oc + 1] ?? 0) - (vertices[oa + 1] ?? 0);
  const e2z = (vertices[oc + 2] ?? 0) - (vertices[oa + 2] ?? 0);
  return computeFacetLighting(e1y * e2z - e1z * e2y, e1z * e2x - e1x * e2z, e1x * e2y - e1y * e2x, viewDir, keyLight, halfVec);
}

function quadLighting(
  vertices: Float32Array,
  a: number,
  b: number,
  c: number,
  d: number,
  viewDir: Vec3,
  keyLight: Vec3,
  halfVec: Vec3,
): { diffuse: number; specular: number; ndotv: number; ndotl: number } {
  const oa = a * 3;
  const ob = b * 3;
  const oc = c * 3;
  const od = d * 3;
  const abx = (vertices[od] ?? 0) - (vertices[oa] ?? 0);
  const aby = (vertices[od + 1] ?? 0) - (vertices[oa + 1] ?? 0);
  const abz = (vertices[od + 2] ?? 0) - (vertices[oa + 2] ?? 0);
  const bcx = (vertices[oc] ?? 0) - (vertices[ob] ?? 0);
  const bcy = (vertices[oc + 1] ?? 0) - (vertices[ob + 1] ?? 0);
  const bcz = (vertices[oc + 2] ?? 0) - (vertices[ob + 2] ?? 0);
  return computeFacetLighting(aby * bcz - abz * bcy, abz * bcx - abx * bcz, abx * bcy - aby * bcx, viewDir, keyLight, halfVec);
}

function computeGridVertexNormals(surface: SurfaceData, vertices: Float32Array): Float32Array {
  const nu = surface.nu;
  const nv = surface.nv;
  const normals = new Float32Array(surface.valid.length * 3);
  const valid = surface.valid;
  for (let j = 0; j < nv; j += 1) {
    for (let i = 0; i < nu; i += 1) {
      const idx = j * nu + i;
      if (valid[idx] !== 1) continue;
      // Only use valid neighbor vertices (never interpolate across invalid/hole regions)
      const iL = i > 0 && valid[idx - 1] === 1 ? idx - 1 : idx;
      const iR = i + 1 < nu && valid[idx + 1] === 1 ? idx + 1 : idx;
      const jD = j > 0 && valid[idx - nu] === 1 ? idx - nu : idx;
      const jU = j + 1 < nv && valid[idx + nu] === 1 ? idx + nu : idx;
      if (iL === iR || jD === jU) continue;
      const oL = iL * 3;
      const oR = iR * 3;
      const oD = jD * 3;
      const oU = jU * 3;
      const ux = (vertices[oR] ?? 0) - (vertices[oL] ?? 0);
      const uy = (vertices[oR + 1] ?? 0) - (vertices[oL + 1] ?? 0);
      const uz = (vertices[oR + 2] ?? 0) - (vertices[oL + 2] ?? 0);
      const vx = (vertices[oU] ?? 0) - (vertices[oD] ?? 0);
      const vy = (vertices[oU + 1] ?? 0) - (vertices[oD + 1] ?? 0);
      const vz = (vertices[oU + 2] ?? 0) - (vertices[oD + 2] ?? 0);
      const nx = uy * vz - uz * vy;
      const ny = uz * vx - ux * vz;
      const nz = ux * vy - uy * vx;
      const len = Math.hypot(nx, ny, nz);
      if (len > 1e-12 && Number.isFinite(len)) {
        const o = idx * 3;
        normals[o] = nx / len;
        normals[o + 1] = ny / len;
        normals[o + 2] = nz / len;
      }
    }
  }
  return normals;
}

function quadSmoothLighting(
  normals: Float32Array,
  vertices: Float32Array,
  a: number,
  b: number,
  c: number,
  d: number,
  viewDir: Vec3,
  keyLight: Vec3,
  halfVec: Vec3,
): { diffuse: number; specular: number; ndotv: number; ndotl: number } {
  const oa = a * 3;
  const ob = b * 3;
  const oc = c * 3;
  const od = d * 3;
  const nx = (normals[oa] ?? 0) + (normals[ob] ?? 0) + (normals[oc] ?? 0) + (normals[od] ?? 0);
  const ny = (normals[oa + 1] ?? 0) + (normals[ob + 1] ?? 0) + (normals[oc + 1] ?? 0) + (normals[od + 1] ?? 0);
  const nz = (normals[oa + 2] ?? 0) + (normals[ob + 2] ?? 0) + (normals[oc + 2] ?? 0) + (normals[od + 2] ?? 0);
  if (Math.hypot(nx, ny, nz) > 1e-6) {
    return computeFacetLighting(nx, ny, nz, viewDir, keyLight, halfVec);
  }
  return quadLighting(vertices, a, b, c, d, viewDir, keyLight, halfVec);
}

function tracePoly(ctx: CanvasRenderingContext2D, a: ScreenPoint, b: ScreenPoint, c: ScreenPoint, d: ScreenPoint | null): void {
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.lineTo(c.x, c.y);
  if (d !== null) ctx.lineTo(d.x, d.y);
  ctx.closePath();
}

function rgbStr(r: number, g: number, b: number): string {
  return `rgb(${Math.min(255, Math.max(0, Math.round(r * 255)))},${Math.min(255, Math.max(0, Math.round(g * 255)))},${Math.min(255, Math.max(0, Math.round(b * 255)))})`;
}

function quadContourParams(finish: Plot3DFinish, aids: SurfaceAidDecision, isDark: boolean, contourColor: string, accentColor: string): { alpha: number; color: string } {
  const alpha = aids.showContours
    ? (finish === "holo" ? 0.68 : finish === "glass" ? 0.52 : finish === "jelly" ? 0.32 : 0.38)
    : (aids.showHoloDecorRings ? 0.24 : 0);
  const color = finish === "holo" ? accentColor : (finish === "editorial" ? (isDark ? "#f1f5f9" : "#1e293b") : contourColor);
  return { alpha, color };
}

function normalizedVertices(
  surface: SurfaceData,
  xRange: Range,
  yRange: Range,
  zRange: Range,
): Float32Array {
  const output = new Float32Array(surface.positions.length);
  for (let index = 0; index < surface.valid.length; index += 1) {
    if (surface.valid[index] === 0) continue;
    const offset = index * 3;
    const x = surface.positions[offset];
    const y = surface.positions[offset + 1];
    const z = surface.positions[offset + 2];
    if (x === undefined || y === undefined || z === undefined) continue;
    output[offset] = normalizeAxis(x, xRange, 1);
    output[offset + 1] = normalizeAxis(y, yRange, 1);
    output[offset + 2] = normalizeAxis(z, zRange, 0.7);
  }
  return output;
}

function shadeQuadByFinish(
  z: number,
  zRange: Range,
  colormap: Colormap,
  solidRgb: [number, number, number] | null,
  lighting: { diffuse: number; specular: number; ndotv: number; ndotl: number },
  baseOpacity: number,
  finish: Plot3DFinish,
  isDark: boolean,
): { color: string; opacity: number } {
  const base: [number, number, number] = [0, 0, 0];
  if (solidRgb !== null) {
    base[0] = solidRgb[0]; base[1] = solidRgb[1]; base[2] = solidRgb[2];
  } else {
    sampleColormap(colormap, normalizeZToT(z, zRange), colorScratch, 0);
    base[0] = colorScratch[0] ?? 0; base[1] = colorScratch[1] ?? 0; base[2] = colorScratch[2] ?? 0;
  }

  const out: [number, number, number] = [
    linearChannelToSrgb(srgbChannelToLinear(base[0]) * lighting.diffuse + lighting.specular),
    linearChannelToSrgb(srgbChannelToLinear(base[1]) * lighting.diffuse + lighting.specular),
    linearChannelToSrgb(srgbChannelToLinear(base[2]) * lighting.diffuse + lighting.specular),
  ];
  let opacity = baseOpacity;

  if (finish === "glass") {
    const fresnel = 0.04 + 0.96 * Math.pow(1 - lighting.ndotv, 5);
    const rimWall = Math.pow(1 - lighting.ndotv, 2.8);
    const pathLen = 0.28 + rimWall * 1.65;
    const specNorm = Math.min(1, lighting.specular / 0.14);
    const studioBand = Math.min(0.42, Math.max(0, (specNorm - 0.28) / 0.36) * 0.42);
    const glint = Math.min(0.52, Math.pow(specNorm, 3.2) * 0.52);
    const absMin = [0.08, 0.05, 0.04];
    const absAdd = [0.06, 0.03, 0.02];
    const rimBias = isDark ? [0.50, 0.54, 0.58] : [0.08, 0.14, 0.22];
    const reflCol = isDark ? [0.94, 0.96, 0.99] : [0.98, 0.99, 1.0];
    const m = isDark ? Math.min(0.82, fresnel * 0.72 + rimWall * 0.38) : Math.min(0.84, rimWall * 0.76);
    const refl = isDark
      ? Math.min(0.68, studioBand * (0.45 + 0.55 * fresnel) + glint * 0.62)
      : Math.min(0.62, studioBand * (0.35 + 0.55 * fresnel) + glint * 0.54);
    for (let c = 0; c < 3; c += 1) {
      const tr = Math.exp(-Math.max(absMin[c], (1 - base[c]) * 1.3 + absAdd[c]) * pathLen);
      const body = tr * (isDark ? 0.58 : 0.74) + base[c] * (isDark ? 0.32 : 0.24);
      const rim = base[c] * (isDark ? 0.44 : 0.28) + rimBias[c];
      out[c] = (body * (1 - m) + rim * m) * (1 - refl) + reflCol[c] * refl;
    }
    opacity = isDark
      ? Math.min(0.84, Math.max(0.10, baseOpacity * 0.14 + rimWall * 0.46 + fresnel * 0.32 + studioBand * 0.30 + glint * 0.32))
      : Math.min(0.86, Math.max(0.14, baseOpacity * 0.18 + rimWall * 0.58 + fresnel * 0.24 + studioBand * 0.24));
  } else if (finish === "jelly") {
    const wrap = Math.min(1, Math.max(0, (lighting.ndotl + 0.58) / 1.58));
    const edgeThickness = Math.pow(1 - lighting.ndotv, 1.7);
    const specNorm = Math.min(1, lighting.specular / 0.14);
    const clearcoatPin = Math.min(0.42, Math.pow(specNorm, 2.8) * 0.42);
    const softGelSheen = Math.min(0.24, Math.pow(specNorm, 0.85) * 0.18);
    const gMix = Math.min(1, (1 - edgeThickness) * 0.24 * wrap + (1 - lighting.ndotl) * 0.28) * (isDark ? 0.36 : 0.22);
    const em = edgeThickness * (isDark ? 0.46 : 0.52);
    const eScale = isDark ? 0.82 : 0.70;
    const dScale = [0.94, 0.92, 0.98];
    const pinCol = [0.96, 0.98, 0.99];
    for (let c = 0; c < 3; c += 1) {
      const safe = Math.min(0.99, Math.max(0.02, base[c]));
      const deep = Math.pow(safe, 1.45) * dScale[c];
      const syrup = Math.min(1, Math.pow(safe, 0.82) * 1.08);
      const b0 = (deep * (1 - wrap) + syrup * wrap) * (1 - gMix) + syrup * gMix;
      const mixed = (b0 * (1 - em) + deep * eScale * em) * (1 - softGelSheen) + (syrup * 0.35 + 0.65) * softGelSheen;
      out[c] = mixed * (1 - clearcoatPin) + pinCol[c] * clearcoatPin;
    }
    opacity = Math.min(0.92, Math.max(0.52, baseOpacity * 0.62 + edgeThickness * 0.28 + clearcoatPin * 0.16));
  } else if (finish === "clay") {
    const lum = base[0] * 0.299 + base[1] * 0.587 + base[2] * 0.114;
    const key = Math.pow(0.5 + 0.5 * lighting.ndotl, 0.92);
    const studio = (isDark ? 0.40 + 0.66 * key : 0.46 + 0.62 * key) * (0.91 + 0.12 * Math.pow(lighting.ndotv, 0.55));
    const bounce = Math.max(0, 1 - lighting.ndotl) * (isDark ? 0.08 : 0.12);
    const tint = [1.03, 1.01, 0.97];
    const bTint = [0.45, 0.55, 0.65];
    for (let c = 0; c < 3; c += 1) {
      out[c] = (base[c] * 0.72 + lum * tint[c] * 0.28) * studio + bounce * bTint[c];
    }
  } else if (finish === "editorial") {
    const t = Math.min(1, Math.max(0, 0.5 + 0.5 * lighting.ndotl));
    const coolB = isDark ? [0.20, 0.30, 0.46] : [0.22, 0.34, 0.52];
    const warmB = isDark ? [0.94, 0.88, 0.76] : [0.93, 0.88, 0.77];
    const edge = lighting.ndotv < 0.24 ? Math.min(1, (0.24 - lighting.ndotv) / 0.18) * (isDark ? 0.60 : 0.66) : 0;
    const ink = isDark ? 0.94 : 0.12;
    for (let c = 0; c < 3; c += 1) {
      const cool = coolB[c] * 0.40 + base[c] * 0.82 * 0.60;
      const warm = warmB[c] * 0.42 + Math.min(1, base[c] * 1.06) * 0.58;
      const v = cool + (warm - cool) * t;
      out[c] = v * (1 - edge) + ink * edge;
    }
  } else if (finish === "holo") {
    const fresnel = Math.pow(1 - lighting.ndotv, 2.2);
    const m = isDark ? Math.min(0.84, fresnel * 0.82) : Math.min(0.78, fresnel * 0.74);
    const lift = isDark ? 0.78 + 0.22 * lighting.ndotv : 1;
    const bodyBias = isDark ? [0.05, 0.12, 0.22] : [0.86, 0.94, 0.99];
    const rimMul = isDark ? [1.24, 1.24, 1.24] : [0.48, 0.54, 0.66];
    const rimAdd = isDark ? [0.08, 0.08, 0.08] : [0, 0, 0.12];
    for (let c = 0; c < 3; c += 1) {
      const body = (bodyBias[c] * (isDark ? 0.34 : 0.24) + base[c] * (isDark ? 0.66 : 0.76)) * lift;
      const rim = Math.min(1, base[c] * rimMul[c] + rimAdd[c]);
      out[c] = body * (1 - m) + rim * m;
    }
    opacity = isDark
      ? Math.min(0.88, Math.max(0.22, baseOpacity * 0.36 + fresnel * 0.50))
      : Math.min(0.84, Math.max(0.20, baseOpacity * 0.32 + fresnel * 0.46));
  }

  return { color: rgbStr(out[0], out[1], out[2]), opacity };
}

function strokeQuadContours(
  ctx: CanvasRenderingContext2D,
  a: ScreenPoint,
  b: ScreenPoint,
  c: ScreenPoint,
  d: ScreenPoint | null,
  ha: number,
  hb: number,
  hc: number,
  hd: number,
  levels: number,
  strokeStyle: string,
  alpha: number,
): void {
  const minH = d !== null ? Math.min(ha, hb, hc, hd) : Math.min(ha, hb, hc);
  const maxH = d !== null ? Math.max(ha, hb, hc, hd) : Math.max(ha, hb, hc);
  if (maxH - minH < 1e-4) return;
  const firstLevel = Math.ceil(minH * levels);
  const lastLevel = Math.floor(maxH * levels);
  if (firstLevel > lastLevel) return;

  const corners: Array<[ScreenPoint, number]> = d !== null
    ? [[a, ha], [b, hb], [c, hc], [d, hd]]
    : [[a, ha], [b, hb], [c, hc]];
  const edgeCount = corners.length;

  ctx.save();
  ctx.strokeStyle = strokeStyle;
  ctx.lineCap = "round";

  for (let level = firstLevel; level <= lastLevel; level += 1) {
    if (level <= 0 || level >= levels) continue;
    const iso = level / levels;
    const pts: Array<[number, number]> = [];
    for (let edge = 0; edge < edgeCount; edge += 1) {
      const p0 = corners[edge];
      const p1 = corners[(edge + 1) % edgeCount];
      if (p0 === undefined || p1 === undefined) continue;
      const h0 = p0[1];
      const h1 = p1[1];
      if ((h0 <= iso && h1 > iso) || (h1 <= iso && h0 > iso)) {
        const denom = h1 - h0;
        if (Math.abs(denom) < 1e-9) continue;
        const t = (iso - h0) / denom;
        pts.push([
          p0[0].x + (p1[0].x - p0[0].x) * t,
          p0[0].y + (p1[0].y - p0[0].y) * t,
        ]);
      }
    }
    if (pts.length >= 2) {
      const isMajor = level % DATA_CONTOUR_MAJOR_EVERY === 0;
      ctx.globalAlpha = isMajor ? Math.min(0.92, alpha * 1.45) : alpha;
      ctx.lineWidth = isMajor ? 1.15 : 0.65;
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      ctx.lineTo(pts[1][0], pts[1][1]);
      if (pts.length === 4) {
        ctx.moveTo(pts[2][0], pts[2][1]);
        ctx.lineTo(pts[3][0], pts[3][1]);
      }
      ctx.stroke();
    }
  }
  ctx.restore();
}

function surfaceNormalizedSpan(vertices: Float32Array, valid: Uint8Array): number {
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < valid.length; i += 1) {
    if (valid[i] !== 1) continue;
    const ox = vertices[i * 3] ?? 0;
    const oy = vertices[i * 3 + 1] ?? 0;
    if (ox < minX) minX = ox;
    if (ox > maxX) maxX = ox;
    if (oy < minY) minY = oy;
    if (oy > maxY) maxY = oy;
  }
  const sx = Number.isFinite(maxX - minX) ? maxX - minX : 1;
  const sy = Number.isFinite(maxY - minY) ? maxY - minY : 1;
  return Math.max(sx, sy);
}

function drawFloorProjection2D(
  ctx: CanvasRenderingContext2D,
  surface: SurfaceData,
  vertices: Float32Array,
  project: Projector3D,
  zRange: Range,
  colormap: Colormap,
  visual: ResolvedSurfaceAppearance,
  contourColor: string,
  isDark: boolean,
): void {
  const solidRgb = visual.useColormap ? null : visual.solidRgb;

  if (surface.kind === "mesh") {
    const indices = surface.indices;
    if (indices === undefined || indices.length < 3) return;
    const zAtMesh = (index: number): number => surface.positions[index * 3 + 2] ?? 0;
    const hAtMesh = (index: number): number => normalizeZToT(zAtMesh(index), zRange);
    const projectedMesh = new Array<ScreenPoint | null>(surface.valid.length);
    const projectMeshVertex = (index: number): ScreenPoint | null => {
      const cached = projectedMesh[index];
      if (cached !== undefined) return cached;
      if (surface.valid[index] !== 1) {
        projectedMesh[index] = null;
        return null;
      }
      const offset = index * 3;
      const pt = project([vertices[offset] ?? 0, vertices[offset + 1] ?? 0, -0.695]);
      projectedMesh[index] = pt;
      return pt;
    };

    const footAlpha = isDark ? 0.035 : 0.025;
    ctx.save();
    ctx.globalAlpha = footAlpha;
    for (let i = 0; i + 2 < indices.length; i += 3) {
      const i0 = indices[i];
      const i1 = indices[i + 1];
      const i2 = indices[i + 2];
      if (i0 === undefined || i1 === undefined || i2 === undefined) continue;
      const p0 = projectMeshVertex(i0);
      const p1 = projectMeshVertex(i1);
      const p2 = projectMeshVertex(i2);
      if (p0 === null || p1 === null || p2 === null) continue;
      if (solidRgb !== null) {
        ctx.fillStyle = rgbStr(solidRgb[0], solidRgb[1], solidRgb[2]);
      } else {
        const avgH = (hAtMesh(i0) + hAtMesh(i1) + hAtMesh(i2)) / 3;
        sampleColormap(colormap, avgH, colorScratch, 0);
        ctx.fillStyle = rgbStr(colorScratch[0] ?? 0, colorScratch[1] ?? 0, colorScratch[2] ?? 0);
      }
      tracePoly(ctx, p0, p1, p2, null);
      ctx.fill();
    }
    ctx.restore();

    const segments = extractMeshFloorContourSegments(vertices, surface.valid, indices, surface.positions, zRange);
    if (segments.length === 0) return;

    ctx.save();
    ctx.lineCap = "round";
    for (let i = 0; i < segments.length; i += 1) {
      const seg = segments[i];
      if (seg === undefined) continue;
      const p0 = project([seg.x0, seg.y0, -0.693]);
      const p1 = project([seg.x1, seg.y1, -0.693]);
      if (p0 === null || p1 === null) continue;
      let rgbR: number;
      let rgbG: number;
      let rgbB: number;
      if (solidRgb !== null) {
        rgbR = solidRgb[0];
        rgbG = solidRgb[1];
        rgbB = solidRgb[2];
      } else {
        sampleColormap(colormap, seg.t, colorScratch, 0);
        rgbR = colorScratch[0] ?? 0;
        rgbG = colorScratch[1] ?? 0;
        rgbB = colorScratch[2] ?? 0;
      }
      const lineScale = isDark ? 1.15 : 0.78;
      ctx.strokeStyle = rgbStr(rgbR * lineScale, rgbG * lineScale, rgbB * lineScale) || contourColor;
      ctx.globalAlpha = seg.major ? (isDark ? 0.85 : 0.78) : (isDark ? 0.56 : 0.48);
      ctx.lineWidth = seg.major ? 1.25 : 0.75;
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  const normSpan = surfaceNormalizedSpan(vertices, surface.valid);
  const maxCells = Math.max(4, Math.round(28 * Math.min(1, Math.max(0.22, normSpan / 1.8))));
  const stride = Math.max(1, Math.ceil((surface.nu - 1) / maxCells));
  const projected = new Array<ScreenPoint | null>(surface.nu * surface.nv);
  const zAt = (index: number): number => surface.positions[index * 3 + 2] ?? 0;
  const hAt = (index: number): number => normalizeZToT(zAt(index), zRange);

  const projectVertex = (index: number): ScreenPoint | null => {
    if (projected[index] !== undefined) return projected[index] ?? null;
    if (surface.valid[index] !== 1) {
      projected[index] = null;
      return null;
    }
    const offset = index * 3;
    const pt = project([vertices[offset] ?? 0, vertices[offset + 1] ?? 0, -0.695]);
    projected[index] = pt;
    return pt;
  };

  const baseAlpha = isDark ? 0.065 : 0.045;
  const lineAlpha = isDark ? 0.72 : 0.68;
  const primitives = collectAdaptiveGridPrimitives(surface.valid, surface.nu, surface.nv, stride);

  const paintFloorCell = (
    pA: ScreenPoint,
    pB: ScreenPoint,
    pC: ScreenPoint,
    pD: ScreenPoint | null,
    ha: number,
    hb: number,
    hc: number,
    hd: number,
  ): void => {
    const avgH = pD !== null ? (ha + hb + hc + hd) / 4 : (ha + hb + hc) / 3;
    let rgbR: number;
    let rgbG: number;
    let rgbB: number;
    if (solidRgb !== null) {
      rgbR = solidRgb[0];
      rgbG = solidRgb[1];
      rgbB = solidRgb[2];
    } else {
      sampleColormap(colormap, avgH, colorScratch, 0);
      rgbR = colorScratch[0] ?? 0;
      rgbG = colorScratch[1] ?? 0;
      rgbB = colorScratch[2] ?? 0;
    }

    ctx.save();
    ctx.globalAlpha = baseAlpha;
    ctx.fillStyle = rgbStr(rgbR, rgbG, rgbB);
    tracePoly(ctx, pA, pB, pC, pD);
    ctx.fill();
    ctx.restore();

    const lineScale = isDark ? 1.15 : 0.76;
    const lineColor = rgbStr(rgbR * lineScale, rgbG * lineScale, rgbB * lineScale);
    strokeQuadContours(ctx, pA, pB, pC, pD, ha, hb, hc, hd, DATA_CONTOUR_DIVISIONS, lineColor || contourColor, lineAlpha);
  };

  for (const q of primitives.quads) {
    const pA = projectVertex(q.a);
    const pB = projectVertex(q.b);
    const pC = projectVertex(q.c);
    const pD = projectVertex(q.d);
    if (pA === null || pB === null || pC === null || pD === null) continue;
    paintFloorCell(pA, pB, pD, pC, hAt(q.a), hAt(q.b), hAt(q.d), hAt(q.c));
  }

  for (const t of primitives.triangles) {
    const pA = projectVertex(t.a);
    const pB = projectVertex(t.b);
    const pC = projectVertex(t.c);
    if (pA === null || pB === null || pC === null) continue;
    paintFloorCell(pA, pB, pC, null, hAt(t.a), hAt(t.b), hAt(t.c), hAt(t.c));
  }
}

function makeLightRig(camera: Vec3): { viewDir: Vec3; keyLight: Vec3; halfVec: Vec3 } {
  const viewDir = normalize(camera);
  const right = normalize(cross([-viewDir[0], -viewDir[1], -viewDir[2]], [0, 0, 1]));
  const up = normalize(cross(right, [-viewDir[0], -viewDir[1], -viewDir[2]]));
  const keyLight = normalize([
    viewDir[0] + right[0] * 0.45 + up[0] * 0.65,
    viewDir[1] + right[1] * 0.45 + up[1] * 0.65,
    viewDir[2] + right[2] * 0.45 + up[2] * 0.65,
  ]);
  const halfVec = normalize([keyLight[0] + viewDir[0], keyLight[1] + viewDir[1], keyLight[2] + viewDir[2]]);
  return { viewDir, keyLight, halfVec };
}

function appendMeshTriangles(
  out: Quad[],
  surface: SurfaceData,
  vertices: Float32Array,
  camera: Vec3,
  project: Projector3D,
  zRange: Range,
  colormap: Colormap,
  visual: ResolvedSurfaceAppearance,
  contourColor: string,
  mutedColor: string,
  depthBias: number,
  finish: Plot3DFinish,
  aids: SurfaceAidDecision,
  isDark: boolean,
  accentColor: string,
): void {
  const indices = surface.indices;
  if (indices === undefined || indices.length < 3) return;
  const { viewDir, keyLight, halfVec } = makeLightRig(camera);
  const solidRgb = visual.useColormap ? null : visual.solidRgb;
  const vertexCount = surface.valid.length;
  const projected = new Array<ScreenPoint | null>(vertexCount);
  for (let v = 0; v < vertexCount; v += 1) {
    if (surface.valid[v] !== 1) continue;
    const o = v * 3;
    projected[v] = project([vertices[o] ?? 0, vertices[o + 1] ?? 0, vertices[o + 2] ?? 0]);
  }
  const zAt = (v: number): number => surface.positions[v * 3 + 2] ?? 0;
  const hAt = (v: number): number => normalizeZToT(zAt(v), zRange);

  const { alpha: quadContourAlpha, color: quadContourColor } = quadContourParams(finish, aids, isDark, contourColor, accentColor);

  const totalTris = Math.floor(indices.length / 3);
  const triStep = totalTris > 6000 ? Math.ceil(totalTris / 6000) : 1;

  for (let t = 0; t < totalTris; t += triStep) {
    const a = indices[t * 3];
    const b = indices[t * 3 + 1];
    const c = indices[t * 3 + 2];
    const pA = projected[a];
    const pB = projected[b];
    const pC = projected[c];
    if (pA == null || pB == null || pC == null) continue;

    const oa = a * 3;
    const ob = b * 3;
    const oc = c * 3;
    let lighting: { diffuse: number; specular: number; ndotv: number; ndotl: number };
    if (surface.normals !== undefined && surface.normals.length === vertexCount * 3) {
      lighting = computeFacetLighting(
        (surface.normals[oa] ?? 0) + (surface.normals[ob] ?? 0) + (surface.normals[oc] ?? 0),
        (surface.normals[oa + 1] ?? 0) + (surface.normals[ob + 1] ?? 0) + (surface.normals[oc + 1] ?? 0),
        (surface.normals[oa + 2] ?? 0) + (surface.normals[ob + 2] ?? 0) + (surface.normals[oc + 2] ?? 0),
        viewDir,
        keyLight,
        halfVec,
      );
    } else {
      lighting = triLighting(vertices, a, b, c, viewDir, keyLight, halfVec);
    }

    const avgZ = (zAt(a) + zAt(b) + zAt(c)) / 3;
    const depth = (pA.distance + pB.distance + pC.distance) / 3 + depthBias;
    const shaded = shadeQuadByFinish(
      avgZ,
      zRange,
      colormap,
      solidRgb,
      lighting,
      visual.opacity,
      finish,
      isDark,
    );
    out.push({
      a: pA,
      b: pB,
      c: pC,
      d: null,
      ha: hAt(a),
      hb: hAt(b),
      hc: hAt(c),
      hd: hAt(c),
      depth,
      color: shaded.color,
      opacity: shaded.opacity,
      showMesh: visual.wireframe,
      meshAlpha: 0.22,
      meshColor: mutedColor,
      contourAlpha: quadContourAlpha,
      contourColor: quadContourColor,
    });
  }
}

function appendQuads(
  out: Quad[],
  surface: SurfaceData,
  vertices: Float32Array,
  camera: Vec3,
  project: Projector3D,
  zRange: Range,
  colormap: Colormap,
  visual: ResolvedSurfaceAppearance,
  contourColor: string,
  contourOpacity: number,
  mutedColor: string,
  depthBias: number,
  finish: Plot3DFinish,
  aids: SurfaceAidDecision,
  isDark: boolean,
  accentColor: string,
): void {
  const normSpan = surfaceNormalizedSpan(vertices, surface.valid);
  const maxCells = Math.max(4, Math.round(MAX_CELLS_PER_SIDE * Math.min(1, Math.max(0.18, normSpan / 1.8))));
  const stride = Math.max(1, Math.ceil((surface.nu - 1) / maxCells));
  const { viewDir, keyLight, halfVec } = makeLightRig(camera);
  const projected = new Array<ScreenPoint | null>(surface.nu * surface.nv);
  const zAt = (index: number): number => surface.positions[index * 3 + 2] ?? 0;
  const hAt = (index: number): number => normalizeZToT(zAt(index), zRange);
  const solidRgb = visual.useColormap ? null : visual.solidRgb;
  const meshAlpha = aids.showWireframe ? 0.34 : (aids.showAmbientGrid ? contourOpacity * 0.65 : 0);
  const meshColor = aids.showWireframe ? mutedColor : contourColor;
  const meshEvery = aids.showWireframe ? 1 : 3;
  const { alpha: quadContourAlpha, color: quadContourColor } = quadContourParams(finish, aids, isDark, contourColor, accentColor);

  const getProjected = (index: number): ScreenPoint | null => {
    const cached = projected[index];
    if (cached !== undefined) return cached;
    if (surface.valid[index] !== 1) {
      projected[index] = null;
      return null;
    }
    const offset = index * 3;
    const pt = project([vertices[offset] ?? 0, vertices[offset + 1] ?? 0, vertices[offset + 2] ?? 0]);
    projected[index] = pt;
    return pt;
  };

  const vertexNormals = computeGridVertexNormals(surface, vertices);
  const primitives = collectAdaptiveGridPrimitives(surface.valid, surface.nu, surface.nv, stride);

  for (const q of primitives.quads) {
    const screenA = getProjected(q.a);
    const screenB = getProjected(q.b);
    const screenC = getProjected(q.c);
    const screenD = getProjected(q.d);
    if (screenA === null || screenB === null || screenC === null || screenD === null) continue;

    const lighting = quadSmoothLighting(vertexNormals, vertices, q.a, q.b, q.c, q.d, viewDir, keyLight, halfVec);
    const averageZ = (zAt(q.a) + zAt(q.b) + zAt(q.c) + zAt(q.d)) / 4;
    const depth = (screenA.distance + screenB.distance + screenC.distance + screenD.distance) / 4 + depthBias;
    const shaded = shadeQuadByFinish(
      averageZ,
      zRange,
      colormap,
      solidRgb,
      lighting,
      visual.opacity,
      finish,
      isDark,
    );
    out.push({
      a: screenA,
      b: screenB,
      c: screenD,
      d: screenC,
      ha: hAt(q.a),
      hb: hAt(q.b),
      hc: hAt(q.d),
      hd: hAt(q.c),
      depth,
      color: shaded.color,
      opacity: shaded.opacity,
      showMesh: meshAlpha > 0 && (q.cellRow % meshEvery === 0 || q.cellCol % meshEvery === 0),
      meshAlpha,
      meshColor,
      contourAlpha: quadContourAlpha,
      contourColor: quadContourColor,
    });
  }

  for (const t of primitives.triangles) {
    const screenA = getProjected(t.a);
    const screenB = getProjected(t.b);
    const screenC = getProjected(t.c);
    if (screenA === null || screenB === null || screenC === null) continue;

    const lighting = triLighting(vertices, t.a, t.b, t.c, viewDir, keyLight, halfVec);
    const averageZ = (zAt(t.a) + zAt(t.b) + zAt(t.c)) / 3;
    const depth = (screenA.distance + screenB.distance + screenC.distance) / 3 + depthBias;
    const shaded = shadeQuadByFinish(
      averageZ,
      zRange,
      colormap,
      solidRgb,
      lighting,
      visual.opacity,
      finish,
      isDark,
    );
    out.push({
      a: screenA,
      b: screenB,
      c: screenC,
      d: null,
      ha: hAt(t.a),
      hb: hAt(t.b),
      hc: hAt(t.c),
      hd: hAt(t.c),
      depth,
      color: shaded.color,
      opacity: shaded.opacity,
      showMesh: false,
      meshAlpha,
      meshColor,
      contourAlpha: quadContourAlpha,
      contourColor: quadContourColor,
    });
  }
}

export function paintSurfaces(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  surfaces: SurfaceData[],
  zRange: Range,
  view: View3D,
  theme: ThemeInfo,
  colormap: Colormap,
  wireframe: boolean,
  style: PlotStyle = "fresh",
  extras?: Paint3DExtras,
): void {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new FastVizError("CONFIG_INVALID", "静态图画布尺寸必须是正的有限数。");
  }

  const doc = ctx.canvas.ownerDocument;
  const pixelRatio = Math.min(doc.defaultView?.devicePixelRatio ?? 1, 2);
  ctx.canvas.width = Math.max(1, Math.round(width * pixelRatio));
  ctx.canvas.height = Math.max(1, Math.round(height * pixelRatio));
  ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const preset = getPlotStylePreset(style, theme);
  const resolvedBounds = extras?.spec !== undefined
    ? resolvePlot3DBounds(
      extras.spec,
      surfaces,
      extras.curvesData ?? [],
      extras.pointsData ?? [],
      extras.vectorsData ?? [],
      zRange,
    )
    : surfaces.length === 0
      ? resolvePlot3DBounds(
        { x: { min: -1, max: 1 }, y: { min: -1, max: 1 }, z: zRange },
        surfaces,
        extras?.curvesData ?? [],
        extras?.pointsData ?? [],
        extras?.vectorsData ?? [],
        zRange,
      )
      : {
        x: unionRange(surfaces.map((surface) => surface.bounds.x)),
        y: unionRange(surfaces.map((surface) => surface.bounds.y)),
        z: zRange,
      };
  const xRange = resolvedBounds.x;
  const yRange = resolvedBounds.y;
  const bounds = { x: xRange, y: yRange, z: zRange };
  const framing = computePlot3DFraming(view, width, height, {
    radius: DEFAULT_CAMERA_RADIUS,
    autoFrame: extras?.autoFrame,
  });
  extras?.onFraming?.(framing);
  const target = framing.target;
  const camera = framing.cameraPosition;
  const viewOffset = framing.cameraOffset;
  const project = makeProjector(camera, width, height, target);

  const finish: Plot3DFinish = extras?.finish ?? extras?.spec?.finish ?? "standard";
  const contours = extras?.contours ?? (extras?.spec?.contours === true);
  const floorProjection = extras?.floorProjection ?? (extras?.spec?.floorProjection === true);
  const isDark = theme.mode === "dark";

  drawBackFrameAndFloor(ctx, project, bounds, theme, preset.floorGridOpacity);

  const allQuads: Quad[] = [];
  const borders: Array<{ surface: SurfaceData; vertices: Float32Array; color: string }> = [];
  const hidden = extras?.hiddenSurfaces;

  surfaces.forEach((surface, index) => {
    if (hidden?.has(index) === true) return;
    const vertices = normalizedVertices(surface, xRange, yRange, zRange);
    const visual: ResolvedSurfaceAppearance = extras?.spec !== undefined
      ? {
        ...resolveSurfaceAppearance(extras.spec, index, preset),
        wireframe: extras.spec.surfaces[index]?.wireframe ?? wireframe,
      }
      : {
        useColormap: index === 0,
        solidHex: preset.curveColors[index % preset.curveColors.length] ?? "#0ea5e9",
        solidRgb: [0.055, 0.647, 0.914],
        opacity: surfaces.length > 1 && index === 0 ? 0.8 : 1,
        wireframe,
        emphasizeBorder: surfaces.length > 1 && index > 0,
        legendColor: preset.curveColors[index % preset.curveColors.length] ?? "#0ea5e9",
        label: `曲面 ${index + 1}`,
      };
    const aids = resolveSurfaceAidLayers({
      finish,
      isMesh: surface.kind === "mesh",
      contourOpacity: preset.contourOpacity,
      contours,
      contoursExplicit: extras?.contoursExplicit ?? (extras?.spec?.contoursExplicit === true),
      wireframe,
      wireframeExplicit: extras?.wireframeExplicit ?? (extras?.spec?.wireframeExplicit === true),
      surfaceWireframe: extras?.spec?.surfaces[index]?.wireframe,
      floorProjection,
    });
    const floorCheck = evaluateSurfaceFloorEligibility(surface, index, visual.useColormap, zRange, false);
    if (aids.showFloorProjection && floorCheck.eligible) {
      drawFloorProjection2D(ctx, surface, vertices, project, zRange, colormap, visual, preset.contourColor, isDark);
    }
    const depthBias = index > 0 ? -0.008 * index : 0;
    if (surface.kind === "mesh") {
      appendMeshTriangles(
        allQuads,
        surface,
        vertices,
        viewOffset,
        project,
        zRange,
        colormap,
        visual,
        preset.contourColor,
        theme.mutedColor,
        depthBias,
        finish,
        aids,
        isDark,
        theme.accentColor,
      );
    } else {
      appendQuads(
        allQuads,
        surface,
        vertices,
        viewOffset,
        project,
        zRange,
        colormap,
        visual,
        preset.contourColor,
        preset.contourOpacity,
        theme.mutedColor,
        depthBias,
        finish,
        aids,
        isDark,
        theme.accentColor,
      );
      if (visual.emphasizeBorder) borders.push({ surface, vertices, color: visual.solidHex });
    }
  });

  const drawables: DepthDrawable[] = allQuads.map((quad) => ({ kind: "quad", depth: quad.depth, quad }));

  const projectDataPt = (x: number, y: number, z: number): ScreenPoint | null =>
    project([normalizeAxis(x, bounds.x, 1), normalizeAxis(y, bounds.y, 1), normalizeAxis(z, bounds.z, 0.7)]);

  // S7.4c: Depth-interleave 3D curves, points, and vectors with surface facets so occluded items stay behind opaque surfaces
  if (extras !== undefined) {
    const curvesSpec = extras.spec?.curves ?? [];
    (extras.curvesData ?? []).forEach((curve, index) => {
      const spec = curvesSpec[index];
      const stroke = spec?.color ?? preset.curveColors[(index + 2) % preset.curveColors.length] ?? theme.accentColor;
      const lineW = spec?.width ?? 2.1;
      const dashed = spec?.dashed === true;
      let prevPt: ScreenPoint | null = null;
      for (let i = 0; i < curve.valid.length; i += 1) {
        if (curve.valid[i] !== 1) {
          prevPt = null;
          continue;
        }
        const o = i * 3;
        const pt = projectDataPt(curve.positions[o] ?? 0, curve.positions[o + 1] ?? 0, curve.positions[o + 2] ?? 0);
        if (pt === null) {
          prevPt = null;
          continue;
        }
        if (prevPt !== null) {
          drawables.push({ kind: "curveSeg", depth: (prevPt.distance + pt.distance) * 0.5, a: prevPt, b: pt, color: stroke, width: lineW, dashed });
        }
        prevPt = pt;
      }
    });

    const pointsSpec = extras.spec?.points ?? [];
    (extras.pointsData ?? []).forEach((point, index) => {
      if (!point.valid) return;
      const spec = pointsSpec[index];
      const fill = spec?.color ?? preset.curveColors[(index + 2) % preset.curveColors.length] ?? "#f43f5e";
      const screen = projectDataPt(point.x, point.y, point.z);
      if (screen !== null) {
        drawables.push({ kind: "point", depth: screen.distance, p: screen, color: fill, size: spec?.size ?? 4.6, label: spec?.label });
      }
    });

    const vectorsSpec = extras.spec?.vectors ?? [];
    (extras.vectorsData ?? []).forEach((vec, index) => {
      if (!vec.valid) return;
      const spec = vectorsSpec[index];
      const color = spec?.color ?? preset.curveColors[(index + 2) % preset.curveColors.length] ?? theme.accentColor;
      const start = projectDataPt(vec.x, vec.y, vec.z);
      const end = projectDataPt(vec.x + vec.dx, vec.y + vec.dy, vec.z + vec.dz);
      if (start !== null && end !== null && Math.hypot(end.x - start.x, end.y - start.y) > 1e-3) {
        drawables.push({
          kind: "vector",
          depth: (start.distance + end.distance) * 0.5,
          start,
          end,
          color,
          width: spec?.width ?? 2.1,
          dashed: spec?.dashed === true,
          label: spec?.label,
        });
      }
    });
  }

  const itemCount = drawables.length;
  ensureSortCapacity(itemCount);
  for (let i = 0; i < itemCount; i += 1) {
    const d = drawables[i].depth;
    sortDepthScratch[i] = Number.isFinite(d) ? d : 0;
    sortIndexScratch[i] = i;
  }
  sortIndicesByDepthDesc(sortIndexScratch, sortDepthScratch, itemCount);

  for (let k = 0; k < itemCount; k += 1) {
    const item = drawables[sortIndexScratch[k]];
    if (item.kind === "quad") {
      const quad = item.quad;
      ctx.save();
      ctx.globalAlpha = quad.opacity;
      tracePoly(ctx, quad.a, quad.b, quad.c, quad.d);
      ctx.fillStyle = quad.color;
      ctx.fill();
      if (quad.opacity >= 0.96) {
        ctx.strokeStyle = quad.color;
        ctx.lineWidth = 0.5;
        ctx.stroke();
      }
      ctx.restore();

      if (quad.showMesh) {
        ctx.save();
        ctx.globalAlpha = quad.meshAlpha * quad.opacity;
        ctx.strokeStyle = quad.meshColor;
        ctx.lineWidth = wireframe ? 0.6 : 0.45;
        tracePoly(ctx, quad.a, quad.b, quad.c, quad.d);
        ctx.stroke();
        ctx.restore();
      }

      if (quad.contourAlpha > 0) {
        strokeQuadContours(
          ctx, quad.a, quad.b, quad.c, quad.d,
          quad.ha, quad.hb, quad.hc, quad.hd,
          DATA_CONTOUR_DIVISIONS, quad.contourColor, quad.contourAlpha,
        );
      }
    } else if (item.kind === "curveSeg") {
      ctx.save();
      ctx.strokeStyle = item.color;
      ctx.lineWidth = item.width;
      ctx.lineCap = "round";
      if (item.dashed) ctx.setLineDash([5, 3.8]);
      ctx.beginPath();
      ctx.moveTo(item.a.x, item.a.y);
      ctx.lineTo(item.b.x, item.b.y);
      ctx.stroke();
      ctx.restore();
    } else if (item.kind === "point") {
      const m = computePoint3DSpriteMetrics(item.size, 0, 0);
      ctx.save();
      ctx.beginPath();
      ctx.arc(item.p.x, item.p.y, m.radiusCss + m.haloCss, 0, Math.PI * 2);
      ctx.fillStyle = item.color;
      ctx.globalAlpha = 0.24;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.beginPath();
      ctx.arc(item.p.x, item.p.y, m.radiusCss, 0, Math.PI * 2);
      ctx.fillStyle = item.color;
      ctx.fill();
      ctx.lineWidth = m.strokeCss;
      ctx.strokeStyle = theme.backgroundColor;
      ctx.stroke();
      if (item.label !== undefined) {
        ctx.font = `600 12px ${theme.fontFamily || "sans-serif"}`;
        ctx.fillStyle = theme.textColor;
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillText(item.label, item.p.x + m.radiusCss + m.strokeCss + 5, item.p.y);
      }
      ctx.restore();
    } else {
      const sdx = item.end.x - item.start.x;
      const sdy = item.end.y - item.start.y;
      const screenLength = Math.hypot(sdx, sdy);
      const ux = sdx / screenLength;
      const uy = sdy / screenLength;
      const headLen = Math.min(18, Math.max(6, item.width * 3.2 + 3.5));
      ctx.save();
      ctx.strokeStyle = item.color;
      ctx.fillStyle = item.color;
      ctx.lineWidth = item.width;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      if (item.dashed) ctx.setLineDash([5, 3.8]);
      ctx.beginPath();
      ctx.moveTo(item.start.x, item.start.y);
      if (screenLength > 2) {
        const trim = Math.min(headLen * 0.85, screenLength * 0.55);
        ctx.lineTo(item.end.x - ux * trim, item.end.y - uy * trim);
      } else {
        ctx.lineTo(item.end.x, item.end.y);
      }
      ctx.stroke();
      if (screenLength > 2) {
        const clampedHead = Math.min(headLen, screenLength * 0.85);
        const halfWidth = Math.max(item.width * 0.7, clampedHead * 0.42);
        const baseX = item.end.x - ux * clampedHead;
        const baseY = item.end.y - uy * clampedHead;
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.moveTo(item.end.x, item.end.y);
        ctx.lineTo(baseX - uy * halfWidth, baseY + ux * halfWidth);
        ctx.lineTo(baseX + uy * halfWidth, baseY - ux * halfWidth);
        ctx.closePath();
        ctx.fill();
      }
      if (item.label !== undefined) {
        ctx.font = `600 12px ${theme.fontFamily || "sans-serif"}`;
        ctx.textAlign = "left";
        ctx.textBaseline = "bottom";
        const lx = item.end.x + ux * 6 + 4;
        const ly = item.end.y + uy * 6 - 3;
        ctx.lineWidth = 3;
        ctx.strokeStyle = theme.backgroundColor;
        ctx.strokeText(item.label, lx, ly);
        ctx.fillStyle = theme.textColor;
        ctx.fillText(item.label, lx, ly);
      }
      ctx.restore();
    }
  }

  for (const item of borders) {
    drawSurfaceBorder2D(ctx, item.surface, item.vertices, project, item.color);
  }

  drawAxesForeground(ctx, project, bounds, theme, { width, height });
}
