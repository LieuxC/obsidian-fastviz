import { FastVizError } from "../../core/errors";
import { cameraPosition, formatTick, niceTicks } from "../../core/math";
import type { Colormap, PlotStyle, Range, SurfaceData, ThemeInfo, View3D } from "../../core/types";
import { sampleColormap } from "../colormap";
import { getPlotStylePreset } from "../styles";

type Vec3 = [number, number, number];
type ScreenPoint = { x: number; y: number; depth: number; distance: number };
type Quad = {
  a: ScreenPoint;
  b: ScreenPoint;
  c: ScreenPoint;
  d: ScreenPoint;
  depth: number;
  color: string;
};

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
  diffuse: number,
  specular: number,
  color: Float32Array,
): string {
  const span = zRange.max - zRange.min;
  const t = span > 0 ? Math.min(1, Math.max(0, (z - zRange.min) / span)) : 0.5;
  sampleColormap(colormap, t, color, 0);
  const r = Math.min(255, Math.round(((color[0] ?? 0) * diffuse + specular) * 255));
  const g = Math.min(255, Math.round(((color[1] ?? 0) * diffuse + specular) * 255));
  const b = Math.min(255, Math.round(((color[2] ?? 0) * diffuse + specular) * 255));
  return `rgb(${r}, ${g}, ${b})`;
}

function makeQuads(
  surface: SurfaceData,
  vertices: Float32Array,
  camera: Vec3,
  project: (point: Vec3) => ScreenPoint | null,
  zRange: Range,
  colormap: Colormap,
): Quad[] {
  const quads: Quad[] = [];
  const stride = Math.max(1, Math.ceil((surface.nu - 1) / MAX_CELLS_PER_SIDE));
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

  for (let j = 0; j < surface.nv - 1; j += stride) {
    const nextJ = Math.min(j + stride, surface.nv - 1);
    for (let i = 0; i < surface.nu - 1; i += stride) {
      const nextI = Math.min(i + stride, surface.nu - 1);
      const a = j * surface.nu + i;
      const b = j * surface.nu + nextI;
      const c = nextJ * surface.nu + i;
      const d = nextJ * surface.nu + nextI;
      if (surface.valid[a] !== 1 || surface.valid[b] !== 1 || surface.valid[c] !== 1 || surface.valid[d] !== 1) continue;

      const screenA = projected[a];
      const screenB = projected[b];
      const screenC = projected[c];
      const screenD = projected[d];
      if (screenA == null || screenB == null || screenC == null || screenD == null) continue;

      const { diffuse, specular } = quadLighting(vertices, a, b, c, d, viewDir, keyLight);
      const averageZ = (zAt(a) + zAt(b) + zAt(c) + zAt(d)) / 4;
      const depth = (screenA.distance + screenB.distance + screenC.distance + screenD.distance) / 4;
      quads.push({
        a: screenA,
        b: screenB,
        c: screenD,
        d: screenC,
        depth,
        color: colorForQuad(averageZ, zRange, colormap, diffuse, specular, color),
      });
    }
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
  for (const surface of surfaces) {
    const vertices = normalizedVertices(surface, xRange, yRange, zRange);
    allQuads.push(...makeQuads(surface, vertices, camera, project, zRange, colormap));
  }
  allQuads.sort((a, b) => b.depth - a.depth);

  const meshOverlayAlpha = wireframe ? 0.36 : preset.contourOpacity * 0.85;
  const meshOverlayColor = wireframe ? theme.mutedColor : preset.contourColor;

  for (const quad of allQuads) {
    ctx.beginPath();
    ctx.moveTo(quad.a.x, quad.a.y);
    ctx.lineTo(quad.b.x, quad.b.y);
    ctx.lineTo(quad.c.x, quad.c.y);
    ctx.lineTo(quad.d.x, quad.d.y);
    ctx.closePath();
    ctx.fillStyle = quad.color;
    ctx.fill();
    ctx.strokeStyle = quad.color;
    ctx.lineWidth = 0.55;
    ctx.stroke();

    if (meshOverlayAlpha > 0) {
      ctx.save();
      ctx.globalAlpha = meshOverlayAlpha;
      ctx.strokeStyle = meshOverlayColor;
      ctx.lineWidth = wireframe ? 0.65 : 0.45;
      ctx.stroke();
      ctx.restore();
    }
  }

  drawAxesForeground(ctx, project, bounds, theme);
}
