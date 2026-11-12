import { FastVizError } from "../../core/errors";
import { cameraPosition, formatTick, niceTicks } from "../../core/math";
import type {
  Colormap,
  Curve3DData,
  Plot3DSpec,
  PlotStyle,
  Point3DData,
  Range,
  SurfaceData,
  ThemeInfo,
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
  d: ScreenPoint;
  depth: number;
  color: string;
  opacity: number;
  showMesh: boolean;
  meshAlpha: number;
  meshColor: string;
};

export interface Paint3DExtras {
  spec?: Plot3DSpec;
  hiddenSurfaces?: ReadonlySet<number>;
  curvesData?: readonly Curve3DData[];
  pointsData?: readonly Point3DData[];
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
): { diffuse: number; specular: number } {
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
    return { diffuse: 0.78, specular: 0 };
  }
  const ux = nx / normalLength;
  const uy = ny / normalLength;
  const uz = nz / normalLength;
  const sign = (ux * viewDir[0] + uy * viewDir[1] + uz * viewDir[2]) < 0 ? -1 : 1;
  const fnx = ux * sign;
  const fny = uy * sign;
  const fnz = uz * sign;

  const ndotl = Math.max(0, fnx * keyLight[0] + fny * keyLight[1] + fnz * keyLight[2]);
  const sky = 0.5 + 0.5 * fnz;
  const diffuse = 0.54 + 0.16 * sky + 0.34 * ndotl;

  const halfVec = normalize([keyLight[0] + viewDir[0], keyLight[1] + viewDir[1], keyLight[2] + viewDir[2]]);
  const ndoth = Math.max(0, fnx * halfVec[0] + fny * halfVec[1] + fnz * halfVec[2]);
  const specular = Math.pow(ndoth, 28) * 0.14;
  return { diffuse, specular };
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

function colorForQuad(
  z: number,
  zRange: Range,
  colormap: Colormap,
  solidRgb: [number, number, number] | null,
  diffuse: number,
  specular: number,
  color: Float32Array,
): string {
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
  const r = Math.min(255, Math.round((baseR * diffuse + specular) * 255));
  const g = Math.min(255, Math.round((baseG * diffuse + specular) * 255));
  const b = Math.min(255, Math.round((baseB * diffuse + specular) * 255));
  return `rgb(${r}, ${g}, ${b})`;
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
  const solidRgb = visual.useColormap ? null : visual.solidRgb;
  const meshAlpha = visual.wireframe ? 0.34 : contourOpacity * 0.65;
  const meshColor = visual.wireframe ? mutedColor : contourColor;
  const meshEvery = visual.wireframe ? 1 : 3;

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

      const { diffuse, specular } = quadLighting(vertices, a, b, c, d, viewDir, keyLight);
      const averageZ = (zAt(a) + zAt(b) + zAt(c) + zAt(d)) / 4;
      const depth = (screenA.distance + screenB.distance + screenC.distance + screenD.distance) / 4 + depthBias;
      quads.push({
        a: screenA,
        b: screenB,
        c: screenD,
        d: screenC,
        depth,
        color: colorForQuad(averageZ, zRange, colormap, solidRgb, diffuse, specular, color),
        opacity: visual.opacity,
        showMesh: meshAlpha > 0 && (cellRow % meshEvery === 0 || cellCol % meshEvery === 0),
        meshAlpha,
        meshColor,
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
  const xRange = unionRange(surfaces.map((surface) => surface.bounds.x));
  const yRange = unionRange(surfaces.map((surface) => surface.bounds.y));
  const bounds = { x: xRange, y: yRange, z: zRange };
  const camera = cameraPosition(view, Math.sqrt(1 + 1 + 0.49));
  const project = makeProjector(camera, width, height);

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
    const depthBias = index > 0 ? -0.008 * index : 0;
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
      ),
    );
    if (visual.emphasizeBorder) {
      borders.push({ surface, vertices, color: visual.solidHex });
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
    ctx.lineTo(quad.d.x, quad.d.y);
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
      ctx.lineTo(quad.d.x, quad.d.y);
      ctx.closePath();
      ctx.stroke();
      ctx.restore();
    }
  }

  for (const item of borders) {
    drawSurfaceBorder2D(ctx, item.surface, item.vertices, project, item.color);
  }

  drawCurvesAndPoints2D(ctx, project, bounds, theme, preset.curveColors, extras);
  drawAxesForeground(ctx, project, bounds, theme);
}
