import { FastVizError } from "../../core/errors";
import { cameraPosition } from "../../core/math";
import type { Range, SurfaceData, ThemeInfo, View3D, Colormap } from "../../core/types";
import { sampleColormap } from "../colormap";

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

function quadShade(vertices: Float32Array, a: number, b: number, c: number, d: number, light: Vec3): number {
  const offsetA = a * 3;
  const offsetB = b * 3;
  const offsetC = c * 3;
  const offsetD = d * 3;
  const abx = (vertices[offsetD] ?? 0) - (vertices[offsetA] ?? 0);
  const aby = (vertices[offsetD + 1] ?? 0) - (vertices[offsetA + 1] ?? 0);
  const abz = (vertices[offsetD + 2] ?? 0) - (vertices[offsetA + 2] ?? 0);
  const bcx = (vertices[offsetC] ?? 0) - (vertices[offsetB] ?? 0);
  const bcy = (vertices[offsetC + 1] ?? 0) - (vertices[offsetB + 1] ?? 0);
  const bcz = (vertices[offsetC + 2] ?? 0) - (vertices[offsetB + 2] ?? 0);
  const nx = aby * bcz - abz * bcy;
  const ny = abz * bcx - abx * bcz;
  const nz = abx * bcy - aby * bcx;
  const normalLength = Math.hypot(nx, ny, nz);
  if (!(normalLength > 0) || !Number.isFinite(normalLength)) return 0.55;
  const facing = Math.abs((nx * light[0] + ny * light[1] + nz * light[2]) / normalLength);
  return 0.55 + 0.45 * facing;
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
  if (span === 0) return 0;
  const center = range.min + span / 2;
  return (value - center) * (2 * halfSpan / span);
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
  shade: number,
  color: Float32Array,
): string {
  const span = zRange.max - zRange.min;
  const t = span > 0 ? Math.min(1, Math.max(0, (z - zRange.min) / span)) : 0.5;
  sampleColormap(colormap, t, color, 0);
  return `rgb(${Math.round((color[0] ?? 0) * shade * 255)}, ${Math.round((color[1] ?? 0) * shade * 255)}, ${Math.round((color[2] ?? 0) * shade * 255)})`;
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
  const lightDirection = normalize(camera);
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

      const shade = quadShade(vertices, a, b, c, d, lightDirection);
      const averageZ = (zAt(a) + zAt(b) + zAt(c) + zAt(d)) / 4;
      const depth = (screenA.distance + screenB.distance + screenC.distance + screenD.distance) / 4;
      quads.push({
        a: screenA,
        b: screenB,
        c: screenD,
        d: screenC,
        depth,
        color: colorForQuad(averageZ, zRange, colormap, shade, color),
      });
    }
  }
  return quads;
}

function drawAxes(
  ctx: CanvasRenderingContext2D,
  project: (point: Vec3) => ScreenPoint | null,
  theme: ThemeInfo,
): void {
  const edges: Array<[Vec3, Vec3]> = [];
  for (const y of [-1, 1]) {
    for (const z of [-0.7, 0.7]) edges.push([[-1, y, z], [1, y, z]]);
  }
  for (const x of [-1, 1]) {
    for (const z of [-0.7, 0.7]) edges.push([[x, -1, z], [x, 1, z]]);
  }
  for (const x of [-1, 1]) {
    for (const y of [-1, 1]) edges.push([[x, y, -0.7], [x, y, 0.7]]);
  }

  ctx.save();
  ctx.strokeStyle = theme.gridColor;
  ctx.lineWidth = 1;
  for (const [from, to] of edges) {
    const a = project(from);
    const b = project(to);
    if (a === null || b === null) continue;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }

  ctx.fillStyle = theme.textColor;
  ctx.font = `12px ${theme.fontFamily || "sans-serif"}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const labels: Array<[Vec3, string]> = [
    [[1.08, -1, -0.7], "x"],
    [[1, 1.08, -0.7], "y"],
    [[-1, -1, 0.78], "z"],
  ];
  for (const [position, label] of labels) {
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

  const xRange = unionRange(surfaces.map((surface) => surface.bounds.x));
  const yRange = unionRange(surfaces.map((surface) => surface.bounds.y));
  const zBounds = unionRange(surfaces.map((surface) => surface.bounds.z));
  const camera = cameraPosition(view, Math.sqrt(1 + 1 + 0.49));
  const project = makeProjector(camera, width, height);

  const allQuads: Quad[] = [];
  for (const surface of surfaces) {
    const vertices = normalizedVertices(surface, xRange, yRange, zBounds);
    allQuads.push(...makeQuads(surface, vertices, camera, project, zRange, colormap));
  }
  allQuads.sort((a, b) => b.depth - a.depth);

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
    ctx.lineWidth = 0.6;
    ctx.stroke();

    if (wireframe) {
      ctx.save();
      ctx.globalAlpha = 0.35;
      ctx.strokeStyle = theme.mutedColor;
      ctx.lineWidth = 0.6;
      ctx.stroke();
      ctx.restore();
    }
  }

  drawAxes(ctx, project, theme);
}
