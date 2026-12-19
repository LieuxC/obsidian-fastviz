import { formatTick, niceTicks } from "../../core/math";
import type {
  Curve3DData,
  Plot3DFinish,
  Plot3DSpec,
  Point3DData,
  Range,
  SurfaceData,
  ThemeInfo,
  Vector3DData,
} from "../../core/types";

export type Vec3 = [number, number, number];
export type ScreenPoint = { x: number; y: number; depth: number; distance: number };
export type Projector3D = (point: Vec3) => ScreenPoint | null;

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

const FOV_RADIANS = 35 * Math.PI / 180;

export function subtract(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

export function cross(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

export function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function normalize(vector: Vec3): Vec3 {
  const length = Math.hypot(vector[0], vector[1], vector[2]);
  if (!(length > 0) || !Number.isFinite(length)) return [0, 0, 0];
  return [vector[0] / length, vector[1] / length, vector[2] / length];
}

export function unionRange(ranges: Range[]): Range {
  if (ranges.length === 0) return { min: -1, max: 1 };
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const range of ranges) {
    if (range.min < min) min = range.min;
    if (range.max > max) max = range.max;
  }
  return { min, max };
}

export function normalizeAxis(value: number, range: Range, halfSpan: number): number {
  const span = range.max - range.min;
  if (!(span > 0)) return 0;
  const center = range.min + span / 2;
  return (value - center) * (2 * halfSpan / span);
}

export function fraction(value: number, range: Range): number {
  const span = range.max - range.min;
  return span > 0 ? (value - range.min) / span : 0.5;
}

export function makeProjector(
  camera: Vec3,
  width: number,
  height: number,
): Projector3D {
  const direction = normalize([-camera[0], -camera[1], -camera[2]]);
  const right = normalize(cross(direction, [0, 0, 1]));
  const up = normalize(cross(right, direction));
  const focalLength = (height / 2) / Math.tan(FOV_RADIANS / 2);
  const halfW = width / 2;
  const halfH = height / 2;
  const camX = camera[0];
  const camY = camera[1];
  const camZ = camera[2];
  const dirX = direction[0];
  const dirY = direction[1];
  const dirZ = direction[2];
  const rightX = right[0];
  const rightY = right[1];
  const rightZ = right[2];
  const upX = up[0];
  const upY = up[1];
  const upZ = up[2];

  return (point): ScreenPoint | null => {
    const rx = point[0] - camX;
    const ry = point[1] - camY;
    const rz = point[2] - camZ;
    const depth = rx * dirX + ry * dirY + rz * dirZ;
    if (!(depth > 0) || !Number.isFinite(depth)) return null;
    return {
      x: halfW + ((rx * rightX + ry * rightY + rz * rightZ) * focalLength) / depth,
      y: halfH - ((rx * upX + ry * upY + rz * upZ) * focalLength) / depth,
      depth,
      distance: Math.hypot(rx, ry, rz),
    };
  };
}

function strokeSegment(
  ctx: CanvasRenderingContext2D,
  project: Projector3D,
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

export function drawBackFrameAndFloor(
  ctx: CanvasRenderingContext2D,
  project: Projector3D,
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

  for (const tick of xTicks.ticks) {
    const x = fraction(tick, bounds.x) * 2 - 1;
    if (Math.abs(x) < 0.995) strokeSegment(ctx, project, [x, -1, -0.7], [x, 1, -0.7]);
  }
  for (const tick of yTicks.ticks) {
    const y = fraction(tick, bounds.y) * 2 - 1;
    if (Math.abs(y) < 0.995) strokeSegment(ctx, project, [-1, y, -0.7], [1, y, -0.7]);
  }

  strokeSegment(ctx, project, [-1, 1, -0.7], [-1, 1, 0.7]);
  strokeSegment(ctx, project, [1, 1, -0.7], [1, 1, 0.7]);
  strokeSegment(ctx, project, [-1, -1, 0.7], [-1, 1, 0.7]);
  strokeSegment(ctx, project, [-1, 1, 0.7], [1, 1, 0.7]);
  ctx.restore();
}

export function drawAxesForeground(
  ctx: CanvasRenderingContext2D,
  project: Projector3D,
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

export function drawSurfaceBorder2D(
  ctx: CanvasRenderingContext2D,
  surface: SurfaceData,
  vertices: Float32Array,
  project: Projector3D,
  color: string,
): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.globalAlpha = 0.92;
  ctx.lineWidth = 1.45;
  ctx.lineJoin = "round";

  const drawEdgeChain = (start: number, step: number, count: number): void => {
    let started = false;
    ctx.beginPath();
    for (let k = 0; k < count; k += 1) {
      const idx = start + k * step;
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
    drawEdgeChain(0, 1, surface.nu);
    if (surface.nv > 1) drawEdgeChain((surface.nv - 1) * surface.nu, 1, surface.nu);
  }
  if (surface.nv > 1 && surface.nu >= 1) {
    drawEdgeChain(0, surface.nu, surface.nv);
    if (surface.nu > 1) drawEdgeChain(surface.nu - 1, surface.nu, surface.nv);
  }
  ctx.restore();
}

export function drawCurvesAndPoints2D(
  ctx: CanvasRenderingContext2D,
  project: Projector3D,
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
      const pt = project([
        normalizeAxis(curve.positions[offset] ?? 0, bounds.x, 1),
        normalizeAxis(curve.positions[offset + 1] ?? 0, bounds.y, 1),
        normalizeAxis(curve.positions[offset + 2] ?? 0, bounds.z, 0.7),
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
    ctx.restore();
  });

  const pointsSpec = extras.spec?.points ?? [];
  const pointsData = extras.pointsData ?? [];
  pointsData.forEach((point, index) => {
    if (!point.valid) return;
    const spec = pointsSpec[index];
    const fill = spec?.color ?? presetColors[(index + 2) % presetColors.length] ?? "#f43f5e";
    const radius = spec?.size ?? 4.6;
    const screen = project([
      normalizeAxis(point.x, bounds.x, 1),
      normalizeAxis(point.y, bounds.y, 1),
      normalizeAxis(point.z, bounds.z, 0.7),
    ]);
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
