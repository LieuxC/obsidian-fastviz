import { FastVizError } from "../../core/errors";
import { cameraPosition, formatTick, niceTicks } from "../../core/math";
import { resolvePlot3DBounds } from "../../core/runtime/plotModel";
import type {
  Colormap,
  Curve3DData,
  Plot3DFinish,
  Plot3DSpec,
  PlotStyle,
  Point3DData,
  Range,
  SurfaceData,
  ThemeInfo,
  Vector3DData,
  View3D,
} from "../../core/types";
import { sampleColormap } from "../colormap";
import { getPlotStylePreset, resolveSurfaceAppearance, type ResolvedSurfaceAppearance } from "../styles";

type Vec3 = [number, number, number];
type ScreenPoint = { x: number; y: number; depth: number; distance: number };
type Quad = {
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
};

export interface Paint3DExtras {
  spec?: Plot3DSpec;
  hiddenSurfaces?: ReadonlySet<number>;
  curvesData?: readonly Curve3DData[];
  pointsData?: readonly Point3DData[];
  vectorsData?: readonly Vector3DData[];
  finish?: Plot3DFinish;
  contours?: boolean;
  floorProjection?: boolean;
}

const MAX_CELLS_PER_SIDE = 48;
const FOV_RADIANS = 35 * Math.PI / 180;

function subtract(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function normalize(vector: Vec3): Vec3 {
  const length = Math.hypot(vector[0], vector[1], vector[2]);
  if (!(length > 0) || !Number.isFinite(length)) return [0, 0, 0];
  return [vector[0] / length, vector[1] / length, vector[2] / length];
}

function quadLighting(
  vertices: Float32Array,
  a: number,
  b: number,
  c: number,
  d: number,
  viewDir: Vec3,
  keyLight: Vec3,
): { diffuse: number; specular: number; ndotv: number; ndotl: number } {
  const offsetA = a * 3;
  const offsetB = b * 3;
  const offsetC = c * 3;
  const offsetD = d * 3;
  const abx = (vertices[offsetD] ?? 0) - (vertices[offsetA] ?? 0);
  const aby = (vertices[offsetD + 1] ?? 0) - (vertices[offsetA + 1] ?? 1);
  const abz = (vertices[offsetD + 2] ?? 0) - (vertices[offsetA + 2] ?? 0);
  const bcx = (vertices[offsetC] ?? 0) - (vertices[offsetB] ?? 0);
  const bcy = (vertices[offsetC + 1] ?? 0) - (vertices[offsetB + 1] ?? 0);
  const bcz = (vertices[offsetC + 2] ?? 0) - (vertices[offsetB + 2] ?? 0);
  const nx = aby * bcz - abz * bcy;
  const ny = abz * bcx - abx * bcz;
  const nz = abx * bcy - aby * bcx;
  const normalLength = Math.hypot(nx, ny, nz);
  if (!(normalLength > 0) || !Number.isFinite(normalLength)) {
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

  const halfVec = normalize([keyLight[0] + viewDir[0], keyLight[1] + viewDir[1], keyLight[2] + viewDir[2]]);
  const ndoth = Math.max(0, fnx * halfVec[0] + fny * halfVec[1] + fnz * halfVec[2]);
  const specular = Math.pow(ndoth, 28) * 0.14;
  return { diffuse, specular, ndotv, ndotl };
}

function unionRange(ranges: Range[]): Range {
  if (ranges.length === 0) return { min: -1, max: 1 };
  return {
    min: Math.min(...ranges.map((range) => range.min)),
    max: Math.max(...ranges.map((range) => range.max)),
  };
}

function normalizeAxis(value: number, range: Range, halfSpan: number): number {
  const span = range.max - range.min;
  if (!(span > 0)) return 0;
  const center = range.min + span / 2;
  return (value - center) * (2 * halfSpan / span);
}

function fraction(value: number, range: Range): number {
  const span = range.max - range.min;
  return span > 0 ? (value - range.min) / span : 0.5;
}

function makeProjector(
  camera: Vec3,
  width: number,
  height: number,
): (point: Vec3) => ScreenPoint | null {
  const direction = normalize([-camera[0], -camera[1], -camera[2]]);
  const right = normalize(cross(direction, [0, 0, 1]));
  const up = normalize(cross(right, direction));
  const focalLength = (height / 2) / Math.tan(FOV_RADIANS / 2);

  return (point): ScreenPoint | null => {
    const relative = subtract(point, camera);
    const depth = dot(relative, direction);
    if (!(depth > 0) || !Number.isFinite(depth)) return null;
    return {
      x: width / 2 + (dot(relative, right) * focalLength) / depth,
      y: height / 2 - (dot(relative, up) * focalLength) / depth,
      depth,
      distance: Math.hypot(relative[0], relative[1], relative[2]),
    };
  };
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
  color: Float32Array,
): { color: string; opacity: number } {
  let baseR: number;
  let baseG: number;
  let baseB: number;
  if (solidRgb !== null) {
    baseR = solidRgb[0];
    baseG = solidRgb[1];
    baseB = solidRgb[2];
  } else {
    const span = zRange.max - zRange.min;
    const t = span > 0 ? Math.min(1, Math.max(0, (z - zRange.min) / span)) : 0.5;
    sampleColormap(colormap, t, color, 0);
    baseR = color[0] ?? 0;
    baseG = color[1] ?? 0;
    baseB = color[2] ?? 0;
  }

  let r = baseR * lighting.diffuse + lighting.specular;
  let g = baseG * lighting.diffuse + lighting.specular;
  let b = baseB * lighting.diffuse + lighting.specular;
  let opacity = baseOpacity;

  if (finish === "glass") {
    const fresnel5 = Math.pow(1 - lighting.ndotv, 5);
    const fresnel = 0.04 + 0.96 * fresnel5;
    const rimWall = Math.pow(1 - lighting.ndotv, 3.4);
    const absR = Math.max(0.08, (1 - baseR) * 1.25 + 0.06);
    const absG = Math.max(0.05, (1 - baseG) * 1.25 + 0.03);
    const absB = Math.max(0.04, (1 - baseB) * 1.25 + 0.02);
    const pathLen = 0.22 + rimWall * 1.65;
    const trR = Math.exp(-absR * pathLen);
    const trG = Math.exp(-absG * pathLen);
    const trB = Math.exp(-absB * pathLen);
    const specNorm = Math.min(1, lighting.specular / 0.14);
    const studioBand = Math.min(1, Math.max(0, (specNorm - 0.34) / 0.24));
    const glint = Math.min(0.94, Math.pow(specNorm, 5.4) * 0.94);
    if (isDark) {
      const bR = trR * 0.72 * 0.78 + baseR * 0.72 * 0.22;
      const bG = trG * 0.72 * 0.78 + baseG * 0.72 * 0.22;
      const bB = trB * 0.72 * 0.78 + baseB * 0.72 * 0.22;
      const rimR = (baseR * 0.78 + 0.12) * 0.40 + 0.88 * 0.60;
      const rimG = (baseG * 0.78 + 0.12) * 0.40 + 0.96 * 0.60;
      const rimB = (baseB * 0.78 + 0.12) * 0.40 + 1.0 * 0.60;
      const m = Math.min(0.88, fresnel * 0.80 + rimWall * 0.36);
      const refl = Math.min(0.96, studioBand * (0.40 + 0.56 * fresnel) + glint * 0.94);
      r = (bR * (1 - m) + rimR * m) * (1 - refl) + 0.98 * refl;
      g = (bG * (1 - m) + rimG * m) * (1 - refl) + 0.99 * refl;
      b = (bB * (1 - m) + rimB * m) * (1 - refl) + 1.0 * refl;
      opacity = Math.min(0.92, Math.max(0.06, baseOpacity * 0.10 + rimWall * 0.48 + fresnel * 0.36 + studioBand * 0.38 + glint * 0.48));
    } else {
      const bR = trR * 0.84 + baseR * 0.88 * 0.16;
      const bG = trG * 0.84 + baseG * 0.88 * 0.16;
      const bB = trB * 0.84 + baseB * 0.88 * 0.16;
      const rimR = trR * 0.42 * 0.52 + 0.12 * 0.48;
      const rimG = trG * 0.42 * 0.52 + 0.20 * 0.48;
      const rimB = trB * 0.42 * 0.52 + 0.32 * 0.48;
      const m = Math.min(0.80, rimWall * 0.70);
      const refl = Math.min(0.95, studioBand * (0.34 + 0.60 * fresnel) + glint * 0.90);
      r = (bR * (1 - m) + rimR * m) * (1 - refl) + 0.99 * refl;
      g = (bG * (1 - m) + rimG * m) * (1 - refl) + 1.0 * refl;
      b = (bB * (1 - m) + rimB * m) * (1 - refl) + 1.0 * refl;
      opacity = Math.min(0.90, Math.max(0.07, baseOpacity * 0.11 + rimWall * 0.54 + fresnel * 0.26 + studioBand * 0.34 + glint * 0.46));
    }
  } else if (finish === "jelly") {
    const safeR = Math.min(0.99, Math.max(0.02, baseR));
    const safeG = Math.min(0.99, Math.max(0.02, baseG));
    const safeB = Math.min(0.99, Math.max(0.02, baseB));
    const deepR = Math.pow(safeR, 1.55) * 0.96;
    const deepG = Math.pow(safeG, 1.55) * 0.93;
    const deepB = Math.pow(safeB, 1.55) * 1.02;
    const syrupR = Math.min(1, Math.pow(safeR, 0.76) * 1.14);
    const syrupG = Math.min(1, Math.pow(safeG, 0.76) * 1.14);
    const syrupB = Math.min(1, Math.pow(safeB, 0.76) * 1.14);
    const coreR = safeR * 0.48 + (syrupR * 0.84 + 0.16) * 0.52;
    const coreG = safeG * 0.48 + (syrupG * 0.84 + 0.16) * 0.52;
    const coreB = safeB * 0.48 + (syrupB * 0.84 + 0.16) * 0.52;
    const wrap = Math.min(1, Math.max(0, (lighting.ndotl + 0.62) / 1.62));
    const edgeThickness = Math.pow(1 - lighting.ndotv, 1.68);
    const specNorm = Math.min(1, lighting.specular / 0.14);
    const clearcoatPin = Math.min(0.88, Math.pow(specNorm, 4.4) * 0.88);
    const softGelSheen = Math.min(0.20, Math.pow(specNorm, 0.9) * 0.12);
    const internalGlow = Math.min(1, (1 - edgeThickness) * 0.26 * wrap + (1 - lighting.ndotl) * 0.36);
    if (isDark) {
      let bR = deepR * 0.86 * (1 - wrap) + coreR * 0.96 * wrap;
      let bG = deepG * 0.86 * (1 - wrap) + coreG * 0.96 * wrap;
      let bB = deepB * 0.86 * (1 - wrap) + coreB * 0.96 * wrap;
      const gMix = internalGlow * 0.44;
      bR = bR * (1 - gMix) + syrupR * gMix;
      bG = bG * (1 - gMix) + syrupG * gMix;
      bB = bB * (1 - gMix) + syrupB * gMix;
      const eR = deepR * 0.95 * 0.56 + Math.min(1, syrupR * 1.04) * 0.44;
      const eG = deepG * 0.95 * 0.56 + Math.min(1, syrupG * 1.04) * 0.44;
      const eB = deepB * 0.95 * 0.56 + Math.min(1, syrupB * 1.04) * 0.44;
      const em = edgeThickness * 0.48;
      r = (bR * (1 - em) + eR * em) * (1 - softGelSheen) + (syrupR * 0.28 + 0.72) * softGelSheen;
      g = (bG * (1 - em) + eG * em) * (1 - softGelSheen) + (syrupG * 0.28 + 0.72) * softGelSheen;
      b = (bB * (1 - em) + eB * em) * (1 - softGelSheen) + (syrupB * 0.28 + 0.72) * softGelSheen;
      r = r * (1 - clearcoatPin) + 0.99 * clearcoatPin;
      g = g * (1 - clearcoatPin) + 1.0 * clearcoatPin;
      b = b * (1 - clearcoatPin) + 1.0 * clearcoatPin;
      opacity = Math.min(0.90, Math.max(0.30, baseOpacity * 0.48 + edgeThickness * 0.36 + clearcoatPin * 0.28));
    } else {
      let bR = deepR * 0.94 * (1 - wrap) + (coreR * 0.88 + 0.12) * wrap;
      let bG = deepG * 0.94 * (1 - wrap) + (coreG * 0.88 + 0.12) * wrap;
      let bB = deepB * 0.94 * (1 - wrap) + (coreB * 0.88 + 0.12) * wrap;
      const gMix = internalGlow * 0.24;
      bR = bR * (1 - gMix) + syrupR * gMix;
      bG = bG * (1 - gMix) + syrupG * gMix;
      bB = bB * (1 - gMix) + syrupB * gMix;
      const eR = deepR * 0.76 * 0.64 + safeR * 0.68 * 0.36;
      const eG = deepG * 0.76 * 0.64 + safeG * 0.68 * 0.36;
      const eB = deepB * 0.76 * 0.64 + safeB * 0.68 * 0.36;
      const em = edgeThickness * 0.54;
      r = (bR * (1 - em) + eR * em) * (1 - softGelSheen) + (syrupR * 0.18 + 0.82) * softGelSheen;
      g = (bG * (1 - em) + eG * em) * (1 - softGelSheen) + (syrupG * 0.18 + 0.82) * softGelSheen;
      b = (bB * (1 - em) + eB * em) * (1 - softGelSheen) + (syrupB * 0.18 + 0.82) * softGelSheen;
      r = r * (1 - clearcoatPin) + clearcoatPin;
      g = g * (1 - clearcoatPin) + clearcoatPin;
      b = b * (1 - clearcoatPin) + clearcoatPin;
      opacity = Math.min(0.92, Math.max(0.34, baseOpacity * 0.52 + edgeThickness * 0.34 + clearcoatPin * 0.26));
    }
  } else if (finish === "clay") {
    const lum = baseR * 0.299 + baseG * 0.587 + baseB * 0.114;
    const pR = baseR * 0.66 + lum * 1.04 * 0.34;
    const pG = baseG * 0.66 + lum * 1.01 * 0.34;
    const pB = baseB * 0.66 + lum * 0.96 * 0.34;
    const studio = 0.58 + 0.44 * Math.pow(0.5 + 0.5 * lighting.ndotl, 0.85);
    r = pR * studio;
    g = pG * studio;
    b = pB * studio;
  } else if (finish === "editorial") {
    const t = Math.min(1, Math.max(0, 0.5 + 0.5 * lighting.ndotl));
    const coolR = (isDark ? 0.16 : 0.24) * 0.42 + baseR * 0.78 * 0.58;
    const coolG = (isDark ? 0.25 : 0.36) * 0.42 + baseG * 0.78 * 0.58;
    const coolB = (isDark ? 0.40 : 0.54) * 0.42 + baseB * 0.78 * 0.58;
    const warmR = (isDark ? 0.96 : 0.99) * 0.46 + Math.min(1, baseR * 1.14) * 0.54;
    const warmG = (isDark ? 0.90 : 0.95) * 0.46 + Math.min(1, baseG * 1.14) * 0.54;
    const warmB = (isDark ? 0.78 : 0.85) * 0.46 + Math.min(1, baseB * 1.14) * 0.54;
    r = coolR + (warmR - coolR) * t;
    g = coolG + (warmG - coolG) * t;
    b = coolB + (warmB - coolB) * t;
    if (lighting.ndotv < 0.22) {
      const edge = Math.min(1, (0.22 - lighting.ndotv) / 0.16) * (isDark ? 0.58 : 0.62);
      const ink = isDark ? 0.94 : 0.12;
      r = r * (1 - edge) + ink * edge;
      g = g * (1 - edge) + ink * edge;
      b = b * (1 - edge) + ink * edge;
    }
  } else if (finish === "holo") {
    const fresnel = Math.pow(1 - lighting.ndotv, 1.8);
    if (isDark) {
      const bR = 0.03 * 0.52 + baseR * 0.48;
      const bG = 0.08 * 0.52 + baseG * 0.48;
      const bB = 0.16 * 0.52 + baseB * 0.48;
      const glowR = Math.min(1, baseR * 1.32 + 0.10);
      const glowG = Math.min(1, baseG * 1.32 + 0.10);
      const glowB = Math.min(1, baseB * 1.32 + 0.10);
      const m = Math.min(0.86, fresnel * 0.85);
      r = bR * (1 - m) + glowR * m;
      g = bG * (1 - m) + glowG * m;
      b = bB * (1 - m) + glowB * m;
      opacity = Math.min(0.88, Math.max(0.14, baseOpacity * 0.26 + fresnel * 0.56));
    } else {
      // Light mode: crisp energy-conserving translucent optical hologram (no white blowout)
      const bR = 0.88 * 0.30 + baseR * 0.70;
      const bG = 0.95 * 0.30 + baseG * 0.70;
      const bB = 0.99 * 0.30 + baseB * 0.70;
      const rimR = baseR * 0.52;
      const rimG = baseG * 0.56;
      const rimB = Math.min(1, baseB * 0.68 + 0.12);
      const m = Math.min(0.76, fresnel * 0.74);
      r = bR * (1 - m) + rimR * m;
      g = bG * (1 - m) + rimG * m;
      b = bB * (1 - m) + rimB * m;
      opacity = Math.min(0.82, Math.max(0.16, baseOpacity * 0.28 + fresnel * 0.46));
    }
  }

  const cr = Math.min(255, Math.max(0, Math.round(r * 255)));
  const cg = Math.min(255, Math.max(0, Math.round(g * 255)));
  const cb = Math.min(255, Math.max(0, Math.round(b * 255)));
  return { color: `rgb(${cr}, ${cg}, ${cb})`, opacity };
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
      const isMajor = level % 3 === 0;
      ctx.globalAlpha = isMajor ? Math.min(0.92, alpha * 1.45) : alpha;
      ctx.lineWidth = isMajor ? 1.15 : 0.65;
      ctx.beginPath();
      ctx.moveTo(pts[0]![0], pts[0]![1]);
      ctx.lineTo(pts[1]![0], pts[1]![1]);
      if (pts.length === 4) {
        ctx.moveTo(pts[2]![0], pts[2]![1]);
        ctx.lineTo(pts[3]![0], pts[3]![1]);
      }
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawFloorProjection2D(
  ctx: CanvasRenderingContext2D,
  surface: SurfaceData,
  vertices: Float32Array,
  project: (point: Vec3) => ScreenPoint | null,
  zRange: Range,
  colormap: Colormap,
  visual: ResolvedSurfaceAppearance,
  contourColor: string,
  isDark: boolean,
): void {
  const normSpan = surfaceNormalizedSpan(vertices, surface.valid);
  const maxCells = Math.max(4, Math.round(28 * Math.min(1, Math.max(0.22, normSpan / 1.8))));
  const stride = Math.max(1, Math.ceil((surface.nu - 1) / maxCells));
  const projected = new Array<ScreenPoint | null>(surface.nu * surface.nv);
  const zAt = (index: number): number => surface.positions[index * 3 + 2] ?? 0;
  const hAt = (index: number): number => {
    const span = zRange.max - zRange.min;
    return span > 0 ? Math.min(1, Math.max(0, (zAt(index) - zRange.min) / span)) : 0.5;
  };
  const colorBuf = new Float32Array(3);
  const solidRgb = visual.useColormap ? null : visual.solidRgb;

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

  for (let j = 0; j < surface.nv - 1; j += stride) {
    const nextJ = Math.min(j + stride, surface.nv - 1);
    for (let i = 0; i < surface.nu - 1; i += stride) {
      const nextI = Math.min(i + stride, surface.nu - 1);
      const a = j * surface.nu + i;
      const b = j * surface.nu + nextI;
      const c = nextJ * surface.nu + i;
      const d = nextJ * surface.nu + nextI;
      if (surface.valid[a] !== 1 || surface.valid[b] !== 1 || surface.valid[c] !== 1 || surface.valid[d] !== 1) continue;
      const pA = projectVertex(a);
      const pB = projectVertex(b);
      const pC = projectVertex(c);
      const pD = projectVertex(d);
      if (pA === null || pB === null || pC === null || pD === null) continue;

      const ha = hAt(a);
      const hb = hAt(b);
      const hc = hAt(c);
      const hd = hAt(d);
      const avgH = (ha + hb + hc + hd) / 4;

      let rgbR: number;
      let rgbG: number;
      let rgbB: number;
      if (solidRgb !== null) {
        rgbR = solidRgb[0];
        rgbG = solidRgb[1];
        rgbB = solidRgb[2];
      } else {
        sampleColormap(colormap, avgH, colorBuf, 0);
        rgbR = colorBuf[0] ?? 0;
        rgbG = colorBuf[1] ?? 0;
        rgbB = colorBuf[2] ?? 0;
      }

      ctx.save();
      ctx.globalAlpha = baseAlpha;
      ctx.fillStyle = `rgb(${Math.round(rgbR * 255)}, ${Math.round(rgbG * 255)}, ${Math.round(rgbB * 255)})`;
      ctx.beginPath();
      ctx.moveTo(pA.x, pA.y);
      ctx.lineTo(pB.x, pB.y);
      ctx.lineTo(pD.x, pD.y);
      ctx.lineTo(pC.x, pC.y);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      const lineScale = isDark ? 1.15 : 0.76;
      const lineColor = `rgb(${Math.min(255, Math.round(rgbR * lineScale * 255))}, ${Math.min(255, Math.round(rgbG * lineScale * 255))}, ${Math.min(255, Math.round(rgbB * lineScale * 255))})`;
      strokeQuadContours(ctx, pA, pB, pD, pC, ha, hb, hd, hc, 10, lineColor || contourColor, lineAlpha);
    }
  }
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
    minX = Math.min(minX, ox);
    maxX = Math.max(maxX, ox);
    minY = Math.min(minY, oy);
    maxY = Math.max(maxY, oy);
  }
  const sx = Number.isFinite(maxX - minX) ? maxX - minX : 1;
  const sy = Number.isFinite(maxY - minY) ? maxY - minY : 1;
  return Math.max(sx, sy);
}

function makeMeshTriangles(
  surface: SurfaceData,
  vertices: Float32Array,
  camera: Vec3,
  project: (point: Vec3) => ScreenPoint | null,
  zRange: Range,
  colormap: Colormap,
  visual: ResolvedSurfaceAppearance,
  contourColor: string,
  mutedColor: string,
  depthBias: number,
  finish: Plot3DFinish,
  contours: boolean,
  isDark: boolean,
  accentColor: string,
): Quad[] {
  const indices = surface.indices;
  if (indices === undefined || indices.length < 3) return [];
  const tris: Quad[] = [];
  const viewDir = normalize(camera);
  const right = normalize(cross([-viewDir[0], -viewDir[1], -viewDir[2]], [0, 0, 1]));
  const up = normalize(cross(right, [-viewDir[0], -viewDir[1], -viewDir[2]]));
  const keyLight = normalize([
    viewDir[0] + right[0] * 0.45 + up[0] * 0.65,
    viewDir[1] + right[1] * 0.45 + up[1] * 0.65,
    viewDir[2] + right[2] * 0.45 + up[2] * 0.65,
  ]);
  const color = new Float32Array(3);
  const solidRgb = visual.useColormap ? null : visual.solidRgb;
  const vertexCount = surface.valid.length;
  const projected = new Array<ScreenPoint | null>(vertexCount);
  for (let v = 0; v < vertexCount; v += 1) {
    if (surface.valid[v] !== 1) continue;
    const o = v * 3;
    projected[v] = project([vertices[o] ?? 0, vertices[o + 1] ?? 0, vertices[o + 2] ?? 0]);
  }
  const zSpan = zRange.max - zRange.min;
  const zAt = (v: number): number => surface.positions[v * 3 + 2] ?? 0;
  const hAt = (v: number): number => (zSpan > 0 ? Math.min(1, Math.max(0, (zAt(v) - zRange.min) / zSpan)) : 0.5);

  const quadContourAlpha = contours
    ? (finish === "holo" ? 0.68 : finish === "glass" ? 0.50 : finish === "jelly" ? 0.30 : 0.38)
    : (finish === "holo" ? 0.24 : 0);
  const quadContourColor = finish === "holo"
    ? accentColor
    : (finish === "editorial" ? (isDark ? "#f1f5f9" : "#1e293b") : contourColor);

  const totalTris = Math.floor(indices.length / 3);
  const triStep = totalTris > 6000 ? Math.ceil(totalTris / 6000) : 1;

  for (let t = 0; t < totalTris; t += triStep) {
    const a = indices[t * 3]!;
    const b = indices[t * 3 + 1]!;
    const c = indices[t * 3 + 2]!;
    const pA = projected[a];
    const pB = projected[b];
    const pC = projected[c];
    if (pA == null || pB == null || pC == null) continue;

    const oa = a * 3;
    const ob = b * 3;
    const oc = c * 3;
    let ux: number;
    let uy: number;
    let uz: number;
    if (surface.normals !== undefined && surface.normals.length === vertexCount * 3) {
      const gx = (surface.normals[oa] ?? 0) + (surface.normals[ob] ?? 0) + (surface.normals[oc] ?? 0);
      const gy = (surface.normals[oa + 1] ?? 0) + (surface.normals[ob + 1] ?? 0) + (surface.normals[oc + 1] ?? 0);
      const gz = (surface.normals[oa + 2] ?? 0) + (surface.normals[ob + 2] ?? 0) + (surface.normals[oc + 2] ?? 0);
      const nLen = Math.hypot(gx, gy, gz);
      if (nLen > 1e-9) {
        ux = gx / nLen;
        uy = gy / nLen;
        uz = gz / nLen;
      } else {
        ux = 0; uy = 0; uz = 1;
      }
    } else {
      const e1x = (vertices[ob] ?? 0) - (vertices[oa] ?? 0);
      const e1y = (vertices[ob + 1] ?? 0) - (vertices[oa + 1] ?? 0);
      const e1z = (vertices[ob + 2] ?? 0) - (vertices[oa + 2] ?? 0);
      const e2x = (vertices[oc] ?? 0) - (vertices[oa] ?? 0);
      const e2y = (vertices[oc + 1] ?? 0) - (vertices[oa + 1] ?? 0);
      const e2z = (vertices[oc + 2] ?? 0) - (vertices[oa + 2] ?? 0);
      const nx = e1y * e2z - e1z * e2y;
      const ny = e1z * e2x - e1x * e2z;
      const nz = e1x * e2y - e1y * e2x;
      const nLen = Math.hypot(nx, ny, nz);
      ux = nLen > 1e-12 ? nx / nLen : 0;
      uy = nLen > 1e-12 ? ny / nLen : 0;
      uz = nLen > 1e-12 ? nz / nLen : 1;
    }

    const rawView = ux * viewDir[0] + uy * viewDir[1] + uz * viewDir[2];
    const sign = rawView < 0 ? -1 : 1;
    const fnx = ux * sign;
    const fny = uy * sign;
    const fnz = uz * sign;
    const ndotv = Math.min(1, Math.max(0, Math.abs(rawView)));
    const ndotl = Math.max(0, fnx * keyLight[0] + fny * keyLight[1] + fnz * keyLight[2]);
    const sky = 0.5 + 0.5 * fnz;
    const diffuse = 0.54 + 0.16 * sky + 0.34 * ndotl;
    const halfVec = normalize([keyLight[0] + viewDir[0], keyLight[1] + viewDir[1], keyLight[2] + viewDir[2]]);
    const ndoth = Math.max(0, fnx * halfVec[0] + fny * halfVec[1] + fnz * halfVec[2]);
    const specular = Math.pow(ndoth, 28) * 0.14;

    const avgZ = (zAt(a) + zAt(b) + zAt(c)) / 3;
    const depth = (pA.distance + pB.distance + pC.distance) / 3 + depthBias;
    const shaded = shadeQuadByFinish(
      avgZ,
      zRange,
      colormap,
      solidRgb,
      { diffuse, specular, ndotv, ndotl },
      visual.opacity,
      finish,
      isDark,
      color,
    );
    tris.push({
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
  return tris;
}

function makeQuads(
  surface: SurfaceData,
  vertices: Float32Array,
  camera: Vec3,
  project: (point: Vec3) => ScreenPoint | null,
  zRange: Range,
  colormap: Colormap,
  visual: ResolvedSurfaceAppearance,
  contourColor: string,
  contourOpacity: number,
  mutedColor: string,
  depthBias: number,
  finish: Plot3DFinish,
  contours: boolean,
  isDark: boolean,
  accentColor: string,
): Quad[] {
  const quads: Quad[] = [];
  const normSpan = surfaceNormalizedSpan(vertices, surface.valid);
  const maxCells = Math.max(4, Math.round(MAX_CELLS_PER_SIDE * Math.min(1, Math.max(0.18, normSpan / 1.8))));
  const stride = Math.max(1, Math.ceil((surface.nu - 1) / maxCells));
  const viewDir = normalize(camera);
  const right = normalize(cross([-viewDir[0], -viewDir[1], -viewDir[2]], [0, 0, 1]));
  const up = normalize(cross(right, [-viewDir[0], -viewDir[1], -viewDir[2]]));
  const keyLight = normalize([
    viewDir[0] + right[0] * 0.45 + up[0] * 0.65,
    viewDir[1] + right[1] * 0.45 + up[1] * 0.65,
    viewDir[2] + right[2] * 0.45 + up[2] * 0.65,
  ]);
  const color = new Float32Array(3);
  const projected = new Array<ScreenPoint | null>(surface.nu * surface.nv);
  const zAt = (index: number): number => surface.positions[index * 3 + 2] ?? 0;
  const hAt = (index: number): number => {
    const span = zRange.max - zRange.min;
    return span > 0 ? Math.min(1, Math.max(0, (zAt(index) - zRange.min) / span)) : 0.5;
  };
  const solidRgb = visual.useColormap ? null : visual.solidRgb;
  const ambientGrid = finish === "standard" && !contours && contourOpacity > 0;
  const meshAlpha = visual.wireframe ? 0.34 : (ambientGrid ? contourOpacity * 0.65 : 0);
  const meshColor = visual.wireframe ? mutedColor : contourColor;
  const meshEvery = visual.wireframe ? 1 : 3;
  const quadContourAlpha = contours
    ? (finish === "holo" ? 0.68 : finish === "glass" ? 0.54 : finish === "jelly" ? 0.32 : 0.38)
    : (finish === "holo" ? 0.24 : 0);
  const quadContourColor = finish === "holo"
    ? accentColor
    : (finish === "editorial" ? (isDark ? "#f1f5f9" : "#1e293b") : contourColor);

  for (let j = 0; j < surface.nv; j += stride) {
    for (let i = 0; i < surface.nu; i += stride) {
      const index = j * surface.nu + i;
      if (surface.valid[index] !== 1) continue;
      const offset = index * 3;
      projected[index] = project([
        vertices[offset] ?? 0,
        vertices[offset + 1] ?? 0,
        vertices[offset + 2] ?? 0,
      ]);
    }
  }
  if ((surface.nu - 1) % stride !== 0 || (surface.nv - 1) % stride !== 0) {
    for (let j = 0; j < surface.nv; j += stride) {
      const index = j * surface.nu + surface.nu - 1;
      if (surface.valid[index] !== 1) continue;
      const offset = index * 3;
      projected[index] = project([
        vertices[offset] ?? 0,
        vertices[offset + 1] ?? 0,
        vertices[offset + 2] ?? 0,
      ]);
    }
    for (let i = 0; i < surface.nu; i += stride) {
      const index = (surface.nv - 1) * surface.nu + i;
      if (surface.valid[index] !== 1) continue;
      const offset = index * 3;
      projected[index] = project([
        vertices[offset] ?? 0,
        vertices[offset + 1] ?? 0,
        vertices[offset + 2] ?? 0,
      ]);
    }
    const lastIndex = surface.nu * surface.nv - 1;
    if (surface.valid[lastIndex] === 1) {
      const offset = lastIndex * 3;
      projected[lastIndex] = project([
        vertices[offset] ?? 0,
        vertices[offset + 1] ?? 0,
        vertices[offset + 2] ?? 0,
      ]);
    }
  }

  let cellRow = 0;
  for (let j = 0; j < surface.nv - 1; j += stride) {
    const nextJ = Math.min(j + stride, surface.nv - 1);
    let cellCol = 0;
    for (let i = 0; i < surface.nu - 1; i += stride) {
      const nextI = Math.min(i + stride, surface.nu - 1);
      const a = j * surface.nu + i;
      const b = j * surface.nu + nextI;
      const c = nextJ * surface.nu + i;
      const d = nextJ * surface.nu + nextI;
      if (surface.valid[a] !== 1 || surface.valid[b] !== 1 || surface.valid[c] !== 1 || surface.valid[d] !== 1) {
        cellCol += 1;
        continue;
      }

      const screenA = projected[a];
      const screenB = projected[b];
      const screenC = projected[c];
      const screenD = projected[d];
      if (screenA == null || screenB == null || screenC == null || screenD == null) {
        cellCol += 1;
        continue;
      }

      const lighting = quadLighting(vertices, a, b, c, d, viewDir, keyLight);
      const averageZ = (zAt(a) + zAt(b) + zAt(c) + zAt(d)) / 4;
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
        color,
      );
      quads.push({
        a: screenA,
        b: screenB,
        c: screenD,
        d: screenC,
        ha: hAt(a),
        hb: hAt(b),
        hc: hAt(d),
        hd: hAt(c),
        depth,
        color: shaded.color,
        opacity: shaded.opacity,
        showMesh: meshAlpha > 0 && (cellRow % meshEvery === 0 || cellCol % meshEvery === 0),
        meshAlpha,
        meshColor,
        contourAlpha: quadContourAlpha,
        contourColor: quadContourColor,
      });
      cellCol += 1;
    }
    cellRow += 1;
  }
  return quads;
}

function strokeSegment(
  ctx: CanvasRenderingContext2D,
  project: (point: Vec3) => ScreenPoint | null,
  from: Vec3,
  to: Vec3,
): void {
  const a = project(from);
  const b = project(to);
  if (a === null || b === null) return;
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.stroke();
}

function drawBackFrameAndFloor(
  ctx: CanvasRenderingContext2D,
  project: (point: Vec3) => ScreenPoint | null,
  bounds: { x: Range; y: Range; z: Range },
  theme: ThemeInfo,
  floorGridOpacity: number,
): void {
  const xTicks = niceTicks(bounds.x.min, bounds.x.max, 5);
  const yTicks = niceTicks(bounds.y.min, bounds.y.max, 5);

  ctx.save();
  ctx.strokeStyle = theme.gridColor;
  ctx.globalAlpha = floorGridOpacity;
  ctx.lineWidth = 1;

  // Floor interior grid
  for (const tick of xTicks.ticks) {
    const x = fraction(tick, bounds.x) * 2 - 1;
    if (Math.abs(x) < 0.995) strokeSegment(ctx, project, [x, -1, -0.7], [x, 1, -0.7]);
  }
  for (const tick of yTicks.ticks) {
    const y = fraction(tick, bounds.y) * 2 - 1;
    if (Math.abs(y) < 0.995) strokeSegment(ctx, project, [-1, y, -0.7], [1, y, -0.7]);
  }

  // Subtle rear pillars and top rear edges
  strokeSegment(ctx, project, [-1, 1, -0.7], [-1, 1, 0.7]);
  strokeSegment(ctx, project, [1, 1, -0.7], [1, 1, 0.7]);
  strokeSegment(ctx, project, [-1, -1, 0.7], [-1, 1, 0.7]);
  strokeSegment(ctx, project, [-1, 1, 0.7], [1, 1, 0.7]);
  ctx.restore();
}

function drawAxesForeground(
  ctx: CanvasRenderingContext2D,
  project: (point: Vec3) => ScreenPoint | null,
  bounds: { x: Range; y: Range; z: Range },
  theme: ThemeInfo,
): void {
  const xTicks = niceTicks(bounds.x.min, bounds.x.max, 5);
  const yTicks = niceTicks(bounds.y.min, bounds.y.max, 5);
  const zTicks = niceTicks(bounds.z.min, bounds.z.max, 5);

  ctx.save();
  ctx.strokeStyle = theme.mutedColor;
  ctx.globalAlpha = theme.mode === "dark" ? 0.72 : 0.68;
  ctx.lineWidth = 1.1;

  // Base perimeter and Z vertical axis
  strokeSegment(ctx, project, [-1, -1, -0.7], [1, -1, -0.7]);
  strokeSegment(ctx, project, [1, -1, -0.7], [1, 1, -0.7]);
  strokeSegment(ctx, project, [1, 1, -0.7], [-1, 1, -0.7]);
  strokeSegment(ctx, project, [-1, 1, -0.7], [-1, -1, -0.7]);
  strokeSegment(ctx, project, [-1, -1, -0.7], [-1, -1, 0.72]);

  for (const tick of xTicks.ticks) {
    const x = fraction(tick, bounds.x) * 2 - 1;
    strokeSegment(ctx, project, [x, -1, -0.7], [x, -1.035, -0.7]);
  }
  for (const tick of yTicks.ticks) {
    const y = fraction(tick, bounds.y) * 2 - 1;
    strokeSegment(ctx, project, [1, y, -0.7], [1.035, y, -0.7]);
  }
  for (const tick of zTicks.ticks) {
    const z = fraction(tick, bounds.z) * 1.4 - 0.7;
    strokeSegment(ctx, project, [-1, -1, z], [-1.03, -1.03, z]);
  }

  ctx.globalAlpha = 0.88;
  ctx.fillStyle = theme.mutedColor;
  ctx.font = `11px ${theme.fontFamily || "sans-serif"}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  for (const tick of xTicks.ticks) {
    const point = project([fraction(tick, bounds.x) * 2 - 1, -1.11, -0.72]);
    if (point !== null) ctx.fillText(formatTick(tick, xTicks.step), point.x, point.y);
  }
  for (const tick of yTicks.ticks) {
    const point = project([1.11, fraction(tick, bounds.y) * 2 - 1, -0.72]);
    if (point !== null) ctx.fillText(formatTick(tick, yTicks.step), point.x, point.y);
  }
  for (const tick of zTicks.ticks) {
    const point = project([-1.11, -1.11, fraction(tick, bounds.z) * 1.4 - 0.7]);
    if (point !== null) ctx.fillText(formatTick(tick, zTicks.step), point.x, point.y);
  }

  ctx.globalAlpha = 0.96;
  ctx.fillStyle = theme.textColor;
  ctx.font = `600 12px ${theme.fontFamily || "sans-serif"}`;
  const axisTitles: Array<[Vec3, string]> = [
    [[0, -1.24, -0.74], "x"],
    [[1.24, 0, -0.74], "y"],
    [[-1.06, -1.06, 0.82], "z"],
  ];
  for (const [position, label] of axisTitles) {
    const point = project(position);
    if (point !== null) ctx.fillText(label, point.x, point.y);
  }
  ctx.restore();
}

function drawSurfaceBorder2D(
  ctx: CanvasRenderingContext2D,
  surface: SurfaceData,
  vertices: Float32Array,
  project: (point: Vec3) => ScreenPoint | null,
  color: string,
): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.globalAlpha = 0.92;
  ctx.lineWidth = 1.45;
  ctx.lineJoin = "round";

  const drawEdgeChain = (indices: number[]): void => {
    let started = false;
    ctx.beginPath();
    for (const idx of indices) {
      if (surface.valid[idx] !== 1) {
        started = false;
        continue;
      }
      const offset = idx * 3;
      const pt = project([
        vertices[offset] ?? 0,
        vertices[offset + 1] ?? 0,
        vertices[offset + 2] ?? 0,
      ]);
      if (pt === null) {
        started = false;
        continue;
      }
      if (!started) {
        ctx.moveTo(pt.x, pt.y);
        started = true;
      } else {
        ctx.lineTo(pt.x, pt.y);
      }
    }
    ctx.stroke();
  };

  if (surface.nu > 1 && surface.nv >= 1) {
    drawEdgeChain(Array.from({ length: surface.nu }, (_, i) => i));
    if (surface.nv > 1) {
      const lastRow = (surface.nv - 1) * surface.nu;
      drawEdgeChain(Array.from({ length: surface.nu }, (_, i) => lastRow + i));
    }
  }
  if (surface.nv > 1 && surface.nu >= 1) {
    drawEdgeChain(Array.from({ length: surface.nv }, (_, j) => j * surface.nu));
    if (surface.nu > 1) {
      drawEdgeChain(Array.from({ length: surface.nv }, (_, j) => j * surface.nu + surface.nu - 1));
    }
  }
  ctx.restore();
}

function drawCurvesAndPoints2D(
  ctx: CanvasRenderingContext2D,
  project: (point: Vec3) => ScreenPoint | null,
  bounds: { x: Range; y: Range; z: Range },
  theme: ThemeInfo,
  presetColors: readonly string[],
  extras?: Paint3DExtras,
): void {
  if (extras === undefined) return;
  const curvesSpec = extras.spec?.curves ?? [];
  const curvesData = extras.curvesData ?? [];
  curvesData.forEach((curve, index) => {
    const spec = curvesSpec[index];
    const stroke = spec?.color ?? presetColors[(index + 2) % presetColors.length] ?? theme.accentColor;
    ctx.save();
    ctx.strokeStyle = stroke;
    ctx.lineWidth = spec?.width ?? 2.1;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    if (spec?.dashed === true) ctx.setLineDash([5, 3.8]);
    let started = false;
    ctx.beginPath();
    for (let i = 0; i < curve.valid.length; i += 1) {
      if (curve.valid[i] !== 1) {
        started = false;
        continue;
      }
      const offset = i * 3;
      const nx = normalizeAxis(curve.positions[offset] ?? 0, bounds.x, 1);
      const ny = normalizeAxis(curve.positions[offset + 1] ?? 0, bounds.y, 1);
      const nz = normalizeAxis(curve.positions[offset + 2] ?? 0, bounds.z, 0.7);
      const pt = project([nx, ny, nz]);
      if (pt === null) {
        started = false;
        continue;
      }
      if (!started) {
        ctx.moveTo(pt.x, pt.y);
        started = true;
      } else {
        ctx.lineTo(pt.x, pt.y);
      }
    }
    ctx.stroke();
    ctx.restore();
  });

  const pointsSpec = extras.spec?.points ?? [];
  const pointsData = extras.pointsData ?? [];
  pointsData.forEach((point, index) => {
    if (!point.valid) return;
    const spec = pointsSpec[index];
    const fill = spec?.color ?? presetColors[(index + 2) % presetColors.length] ?? "#f43f5e";
    const radius = spec?.size ?? 4.6;
    const nx = normalizeAxis(point.x, bounds.x, 1);
    const ny = normalizeAxis(point.y, bounds.y, 1);
    const nz = normalizeAxis(point.z, bounds.z, 0.7);
    const screen = project([nx, ny, nz]);
    if (screen === null) return;

    ctx.save();
    ctx.beginPath();
    ctx.arc(screen.x, screen.y, radius + 2.5, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.globalAlpha = 0.24;
    ctx.fill();

    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.arc(screen.x, screen.y, radius, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = theme.backgroundColor;
    ctx.stroke();

    if (spec?.label !== undefined) {
      ctx.font = `600 11px ${theme.fontFamily || "sans-serif"}`;
      ctx.fillStyle = theme.textColor;
      ctx.textAlign = "left";
      ctx.textBaseline = "bottom";
      ctx.fillText(spec.label, screen.x + radius + 4, screen.y - 3);
    }
    ctx.restore();
  });

  const vectorsSpec = extras.spec?.vectors ?? [];
  const vectorsData = extras.vectorsData ?? [];
  vectorsData.forEach((vec, index) => {
    if (!vec.valid) return;
    const spec = vectorsSpec[index];
    const color = spec?.color ?? presetColors[(index + 2) % presetColors.length] ?? theme.accentColor;
    const width = spec?.width ?? 2.1;

    const startScreen = project([
      normalizeAxis(vec.x, bounds.x, 1),
      normalizeAxis(vec.y, bounds.y, 1),
      normalizeAxis(vec.z, bounds.z, 0.7),
    ]);
    const endScreen = project([
      normalizeAxis(vec.x + vec.dx, bounds.x, 1),
      normalizeAxis(vec.y + vec.dy, bounds.y, 1),
      normalizeAxis(vec.z + vec.dz, bounds.z, 0.7),
    ]);
    if (startScreen === null || endScreen === null) return;

    const sdx = endScreen.x - startScreen.x;
    const sdy = endScreen.y - startScreen.y;
    const screenLength = Math.hypot(sdx, sdy);
    if (!(screenLength > 1e-3)) return;

    const ux = sdx / screenLength;
    const uy = sdy / screenLength;
    const headLen = Math.min(11, Math.max(7, width * 3.6));

    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    if (spec?.dashed === true) ctx.setLineDash([5, 3.8]);

    ctx.beginPath();
    ctx.moveTo(startScreen.x, startScreen.y);
    if (screenLength > 2) {
      const trim = Math.min(headLen * 0.7, screenLength * 0.45);
      ctx.lineTo(endScreen.x - ux * trim, endScreen.y - uy * trim);
    } else {
      ctx.lineTo(endScreen.x, endScreen.y);
    }
    ctx.stroke();

    if (screenLength > 2) {
      const halfWidth = headLen * 0.42;
      const px = -uy;
      const py = ux;
      const baseX = endScreen.x - ux * headLen;
      const baseY = endScreen.y - uy * headLen;
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(endScreen.x, endScreen.y);
      ctx.lineTo(baseX + px * halfWidth, baseY + py * halfWidth);
      ctx.lineTo(baseX - px * halfWidth, baseY - py * halfWidth);
      ctx.closePath();
      ctx.fill();
    }

    if (spec?.label !== undefined) {
      ctx.font = `600 11px ${theme.fontFamily || "sans-serif"}`;
      ctx.textAlign = "left";
      ctx.textBaseline = "bottom";
      const lx = endScreen.x + ux * 6 + 4;
      const ly = endScreen.y + uy * 6 - 3;
      ctx.lineWidth = 3;
      ctx.strokeStyle = theme.backgroundColor;
      ctx.strokeText(spec.label, lx, ly);
      ctx.fillStyle = theme.textColor;
      ctx.fillText(spec.label, lx, ly);
    }
    ctx.restore();
  });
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
  const resolvedBounds = surfaces.length === 0
    ? resolvePlot3DBounds(
      extras?.spec ?? { x: { min: -1, max: 1 }, y: { min: -1, max: 1 }, z: zRange },
      surfaces,
      extras?.curvesData ?? [],
      extras?.pointsData ?? [],
      extras?.vectorsData ?? [],
      zRange,
    )
    : {
      x: unionRange([
        ...(extras?.spec !== undefined ? [extras.spec.x] : []),
        ...surfaces.map((surface) => surface.bounds.x),
      ]),
      y: unionRange([
        ...(extras?.spec !== undefined ? [extras.spec.y] : []),
        ...surfaces.map((surface) => surface.bounds.y),
      ]),
      z: zRange,
    };
  const xRange = resolvedBounds.x;
  const yRange = resolvedBounds.y;
  const bounds = { x: xRange, y: yRange, z: zRange };
  const camera = cameraPosition(view, Math.sqrt(1 + 1 + 0.49));
  const project = makeProjector(camera, width, height);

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
        wireframe: (extras.spec.surfaces[index]?.wireframe ?? wireframe),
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
    const surfaceZSpan = surface.bounds.z.max - surface.bounds.z.min;
    const totalZSpan = Math.max(1e-6, zRange.max - zRange.min);
    if (floorProjection && surface.kind !== "mesh" && surfaceZSpan > totalZSpan * 1e-3 && (index === 0 || visual.useColormap)) {
      drawFloorProjection2D(
        ctx,
        surface,
        vertices,
        project,
        zRange,
        colormap,
        visual,
        preset.contourColor,
        isDark,
      );
    }
    const depthBias = index > 0 ? -0.008 * index : 0;
    if (surface.kind === "mesh") {
      allQuads.push(
        ...makeMeshTriangles(
          surface,
          vertices,
          camera,
          project,
          zRange,
          colormap,
          visual,
          preset.contourColor,
          theme.mutedColor,
          depthBias,
          finish,
          contours,
          isDark,
          theme.accentColor,
        ),
      );
    } else {
      allQuads.push(
        ...makeQuads(
          surface,
          vertices,
          camera,
          project,
          zRange,
          colormap,
          visual,
          preset.contourColor,
          preset.contourOpacity,
          theme.mutedColor,
          depthBias,
          finish,
          contours,
          isDark,
          theme.accentColor,
        ),
      );
      if (visual.emphasizeBorder) {
        borders.push({ surface, vertices, color: visual.solidHex });
      }
    }
  });
  allQuads.sort((a, b) => b.depth - a.depth);

  for (const quad of allQuads) {
    ctx.save();
    ctx.globalAlpha = quad.opacity;
    ctx.beginPath();
    ctx.moveTo(quad.a.x, quad.a.y);
    ctx.lineTo(quad.b.x, quad.b.y);
    ctx.lineTo(quad.c.x, quad.c.y);
    if (quad.d !== null) ctx.lineTo(quad.d.x, quad.d.y);
    ctx.closePath();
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
      ctx.beginPath();
      ctx.moveTo(quad.a.x, quad.a.y);
      ctx.lineTo(quad.b.x, quad.b.y);
      ctx.lineTo(quad.c.x, quad.c.y);
      if (quad.d !== null) ctx.lineTo(quad.d.x, quad.d.y);
      ctx.closePath();
      ctx.stroke();
      ctx.restore();
    }

    if (quad.contourAlpha > 0) {
      strokeQuadContours(
        ctx,
        quad.a,
        quad.b,
        quad.c,
        quad.d,
        quad.ha,
        quad.hb,
        quad.hc,
        quad.hd,
        12,
        quad.contourColor,
        quad.contourAlpha,
      );
    }
  }

  for (const item of borders) {
    drawSurfaceBorder2D(ctx, item.surface, item.vertices, project, item.color);
  }

  drawCurvesAndPoints2D(ctx, project, bounds, theme, preset.curveColors, extras);
  drawAxesForeground(ctx, project, bounds, theme);
}
