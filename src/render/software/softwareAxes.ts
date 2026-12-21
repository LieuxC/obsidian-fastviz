import { DEFAULT_FOV_3D, formatAxisTicks, makeCameraBasis, niceTicks, type Plot3DFraming } from "../../core/math";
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
  contoursExplicit?: boolean;
  wireframeExplicit?: boolean;
  floorProjection?: boolean;
  autoFrame?: boolean;
  onFraming?: (framing: Plot3DFraming) => void;
}

const FOV_RADIANS = DEFAULT_FOV_3D * Math.PI / 180;

export function cross(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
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
  return (value - (range.min + span / 2)) * (2 * halfSpan / span);
}

export function fraction(value: number, range: Range): number {
  const span = range.max - range.min;
  return span > 0 ? (value - range.min) / span : 0.5;
}

export function makeProjector(
  camera: Vec3,
  width: number,
  height: number,
  target: Vec3 = [0, 0, 0],
): Projector3D {
  const { dir, right, up } = makeCameraBasis(camera, target);
  const f = (height / 2) / Math.tan(FOV_RADIANS / 2);
  const halfW = width / 2;
  const halfH = height / 2;
  return (point): ScreenPoint | null => {
    const rx = point[0] - camera[0];
    const ry = point[1] - camera[1];
    const rz = point[2] - camera[2];
    const depth = rx * dir[0] + ry * dir[1] + rz * dir[2];
    if (!(depth > 0) || !Number.isFinite(depth)) return null;
    return {
      x: halfW + ((rx * right[0] + ry * right[1] + rz * right[2]) * f) / depth,
      y: halfH - ((rx * up[0] + ry * up[1] + rz * up[2]) * f) / depth,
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

  const backEdges: Array<[Vec3, Vec3]> = [
    [[-1, 1, -0.7], [-1, 1, 0.7]], [[1, 1, -0.7], [1, 1, 0.7]],
    [[-1, -1, 0.7], [-1, 1, 0.7]], [[-1, 1, 0.7], [1, 1, 0.7]],
  ];
  for (const [a, b] of backEdges) strokeSegment(ctx, project, a, b);
  ctx.restore();
}

export const AXIS3D_TICK_FONT_PX = 12;
export const AXIS3D_TITLE_FONT_PX = 13.5;

export interface Axis3DLabelSpec {
  readonly id: string;
  readonly axis: "x" | "y" | "z";
  readonly text: string;
  readonly anchor: Vec3;
  readonly baseOffset: Vec3;
  readonly isTitle: boolean;
  readonly priority: 0 | 1 | 2 | 3;
}

export interface PlacedAxis3DLabel {
  readonly id: string;
  readonly axis: "x" | "y" | "z";
  readonly text: string;
  readonly isTitle: boolean;
  readonly visible: boolean;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  readonly side: 1 | -1;
}

interface LabelBox2D {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

function boxesOverlap(a: LabelBox2D, b: LabelBox2D): boolean {
  return a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
}

export function buildAxis3DLabelSpecs(bounds: { x: Range; y: Range; z: Range }): {
  xTicks: { step: number; ticks: number[] };
  yTicks: { step: number; ticks: number[] };
  zTicks: { step: number; ticks: number[] };
  labels: Axis3DLabelSpec[];
} {
  const xTicks = niceTicks(bounds.x.min, bounds.x.max, 5);
  const yTicks = niceTicks(bounds.y.min, bounds.y.max, 5);
  const zTicks = niceTicks(bounds.z.min, bounds.z.max, 5);

  const xFormat = formatAxisTicks(xTicks.ticks, xTicks.step);
  const yFormat = formatAxisTicks(yTicks.ticks, yTicks.step);
  const zFormat = formatAxisTicks(zTicks.ticks, zTicks.step);

  const labels: Axis3DLabelSpec[] = [
    {
      id: "title-x",
      axis: "x",
      text: xFormat.factorLabel !== null ? `x (${xFormat.factorLabel})` : "x",
      anchor: [0, -1, -0.7],
      baseOffset: [0, -0.24, -0.04],
      isTitle: true,
      priority: 0,
    },
    {
      id: "title-y",
      axis: "y",
      text: yFormat.factorLabel !== null ? `y (${yFormat.factorLabel})` : "y",
      anchor: [1, 0, -0.7],
      baseOffset: [0.24, 0, -0.04],
      isTitle: true,
      priority: 0,
    },
    {
      id: "title-z",
      axis: "z",
      text: zFormat.factorLabel !== null ? `z (${zFormat.factorLabel})` : "z",
      anchor: [-1, -1, 0.72],
      baseOffset: [-0.06, -0.06, 0.12],
      isTitle: true,
      priority: 0,
    },
  ];

  const pushAxisTicks = (
    axis: "x" | "y" | "z",
    range: Range,
    fmt: ReturnType<typeof formatAxisTicks>,
    toAnchor: (v: number) => Vec3,
    offset: Vec3,
  ): void => {
    const count = fmt.visible.length;
    fmt.visible.forEach((item, idx) => {
      const isOrigin = item.label === "0";
      const isEndpoint = idx === 0 || idx === count - 1;
      labels.push({
        id: `tick-${axis}-${idx}`,
        axis,
        text: item.label,
        anchor: toAnchor(item.value),
        baseOffset: offset,
        isTitle: false,
        priority: isOrigin ? 1 : (isEndpoint ? 2 : 3),
      });
    });
  };

  pushAxisTicks("x", bounds.x, xFormat, (v) => [fraction(v, bounds.x) * 2 - 1, -1, -0.7], [0, -0.11, -0.02]);
  pushAxisTicks("y", bounds.y, yFormat, (v) => [1, fraction(v, bounds.y) * 2 - 1, -0.7], [0.11, 0, -0.02]);
  pushAxisTicks("z", bounds.z, zFormat, (v) => [-1, -1, fraction(v, bounds.z) * 1.4 - 0.7], [-0.11, -0.11, 0]);

  return { xTicks, yTicks, zTicks, labels };
}

export function layoutAxisLabels3D(
  specs: readonly Axis3DLabelSpec[],
  project: Projector3D,
  width: number,
  height: number,
  options?: {
    prevSides?: Map<string, 1 | -1>;
    measureText?: (text: string, isTitle: boolean) => number;
  },
): PlacedAxis3DLabel[] {
  const prevSides = options?.prevSides;
  const measure = options?.measureText ?? ((text: string, isTitle: boolean) => text.length * (isTitle ? 8.2 : 7.0) + 6);
  const center = project([0, 0, 0]);

  const axisScreenLen = (a: Vec3, b: Vec3): number => {
    const pa = project(a);
    const pb = project(b);
    return pa !== null && pb !== null ? Math.hypot(pb.x - pa.x, pb.y - pa.y) : 0;
  };
  const axisLengths: Record<"x" | "y" | "z", number> = {
    x: axisScreenLen([-1, -1, -0.7], [1, -1, -0.7]),
    y: axisScreenLen([1, -1, -0.7], [1, 1, -0.7]),
    z: axisScreenLen([-1, -1, -0.7], [-1, -1, 0.7]),
  };

  const ordered = [...specs].sort((a, b) => a.priority - b.priority);
  const placedBoxes: LabelBox2D[] = [];
  const results = new Map<string, PlacedAxis3DLabel>();
  const edgePad = 4;

  const hiddenLabel = (spec: Axis3DLabelSpec, x = 0, y = 0, width = 0, height = 0, depth = 1, side: 1 | -1 = 1): PlacedAxis3DLabel => (
    { id: spec.id, axis: spec.axis, text: spec.text, isTitle: spec.isTitle, visible: false, x, y, width, height, depth, side }
  );

  for (const spec of ordered) {
    const basePt = project(spec.anchor);
    const offPt = project([
      spec.anchor[0] + spec.baseOffset[0],
      spec.anchor[1] + spec.baseOffset[1],
      spec.anchor[2] + spec.baseOffset[2],
    ]);
    if (basePt === null || offPt === null) {
      results.set(spec.id, hiddenLabel(spec));
      continue;
    }

    // Hide crowded interior ticks when axis is nearly head-on (very foreshortened)
    if (!spec.isTitle && spec.priority === 3 && axisLengths[spec.axis] < 54) {
      results.set(spec.id, hiddenLabel(spec, offPt.x, offPt.y, 0, 0, offPt.depth));
      continue;
    }

    const labelW = Math.max(12, Math.ceil(measure(spec.text, spec.isTitle)));
    const labelH = spec.isTitle ? AXIS3D_TITLE_FONT_PX + 4 : AXIS3D_TICK_FONT_PX + 3;
    const halfW = labelW / 2;
    const halfH = labelH / 2;

    // Outward 2D screen vector from anchor
    let ox = offPt.x - basePt.x;
    let oy = offPt.y - basePt.y;
    let oLen = Math.hypot(ox, oy);
    if (oLen < 2 && center !== null) {
      ox = basePt.x - center.x;
      oy = basePt.y - center.y;
      oLen = Math.hypot(ox, oy);
    }
    const ux = oLen > 1e-4 ? ox / oLen : (spec.axis === "z" ? 0 : 1);
    const uy = oLen > 1e-4 ? oy / oLen : (spec.axis === "z" ? -1 : 1);
    const minDist = spec.isTitle ? Math.max(oLen, 16) : Math.max(oLen, 11);

    const candidateFor = (side: 1 | -1): { x: number; y: number; box: LabelBox2D; inBounds: boolean; clear: boolean; penalty: number } => {
      const rawX = basePt.x + ux * minDist * side;
      const rawY = basePt.y + uy * minDist * side;
      const clampedX = Math.min(width - edgePad - halfW, Math.max(edgePad + halfW, rawX));
      const clampedY = Math.min(height - edgePad - halfH, Math.max(edgePad + halfH, rawY));
      const shift = Math.hypot(clampedX - rawX, clampedY - rawY);
      const useX = shift <= 12 ? clampedX : rawX;
      const useY = shift <= 12 ? clampedY : rawY;
      const inBounds = useX - halfW >= edgePad - 0.5 && useX + halfW <= width - edgePad + 0.5
        && useY - halfH >= edgePad - 0.5 && useY + halfH <= height - edgePad + 0.5;
      const box: LabelBox2D = {
        x0: useX - halfW - 2,
        y0: useY - halfH - 1,
        x1: useX + halfW + 2,
        y1: useY + halfH + 1,
      };
      const clear = !placedBoxes.some((existing) => boxesOverlap(existing, box));
      // Prefer outward (+1) and minimal viewport clamping shift
      const penalty = (side === 1 ? 0 : 8) + shift * 1.5;
      return { x: useX, y: useY, box, inBounds, clear, penalty };
    };

    const prevSide: 1 | -1 = prevSides?.get(spec.id) ?? 1;
    const altSide: 1 | -1 = prevSide === 1 ? -1 : 1;
    const primary = candidateFor(prevSide);
    const alternate = candidateFor(altSide);

    let chosenSide: 1 | -1 = prevSide;
    let chosen = primary;
    // Hysteresis: keep previous side unless primary fails (clips or collides) while alternate succeeds,
    // or alternate is dramatically better (> 24px penalty advantage) and clean.
    const primaryOk = primary.inBounds && primary.clear;
    const altOk = alternate.inBounds && alternate.clear;
    if (!primaryOk && altOk) {
      chosen = alternate;
      chosenSide = altSide;
    } else if (primaryOk && altOk && prevSide === -1 && primary.penalty - alternate.penalty > 24) {
      chosen = alternate;
      chosenSide = 1;
    } else if (!primaryOk && !altOk) {
      // Axis titles always stay visible (clamped inside stage); lower-priority colliding ticks hide
      if (spec.isTitle) {
        chosen = primary.inBounds ? primary : (alternate.inBounds ? alternate : primary);
        chosenSide = chosen === primary ? prevSide : altSide;
      } else {
        results.set(spec.id, hiddenLabel(spec, primary.x, primary.y, labelW, labelH, offPt.depth, prevSide));
        continue;
      }
    }

    prevSides?.set(spec.id, chosenSide);
    placedBoxes.push(chosen.box);
    results.set(spec.id, {
      id: spec.id,
      axis: spec.axis,
      text: spec.text,
      isTitle: spec.isTitle,
      visible: true,
      x: chosen.x,
      y: chosen.y,
      width: labelW,
      height: labelH,
      depth: offPt.depth,
      side: chosenSide,
    });
  }

  return specs.map((s) => results.get(s.id)!);
}

export function drawAxesForeground(
  ctx: CanvasRenderingContext2D,
  project: Projector3D,
  bounds: { x: Range; y: Range; z: Range },
  theme: ThemeInfo,
  viewport?: { width: number; height: number; prevSides?: Map<string, 1 | -1> },
): void {
  const { xTicks, yTicks, zTicks, labels } = buildAxis3DLabelSpecs(bounds);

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

  const fontFamily = theme.fontFamily || "sans-serif";
  const tickFont = `${AXIS3D_TICK_FONT_PX}px ${fontFamily}`;
  const titleFont = `600 ${AXIS3D_TITLE_FONT_PX}px ${fontFamily}`;
  const viewW = viewport?.width ?? (ctx.canvas.width || 640);
  const viewH = viewport?.height ?? (ctx.canvas.height || 400);
  const measureText = (text: string, isTitle: boolean): number => {
    ctx.font = isTitle ? titleFont : tickFont;
    return typeof ctx.measureText === "function" ? ctx.measureText(text).width + 4 : text.length * (isTitle ? 8.2 : 7.0) + 4;
  };
  const placed = layoutAxisLabels3D(labels, project, viewW, viewH, {
    prevSides: viewport?.prevSides,
    measureText,
  });

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const item of placed) {
    if (!item.visible) continue;
    ctx.globalAlpha = item.isTitle ? 0.96 : 0.88;
    ctx.fillStyle = item.isTitle ? theme.textColor : theme.mutedColor;
    ctx.font = item.isTitle ? titleFont : tickFont;
    ctx.fillText(item.text, item.x, item.y);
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

export interface Point3DSpriteMetrics {
  readonly radiusCss: number;
  readonly haloCss: number;
  readonly strokeCss: number;
  readonly outerR: number;
  readonly centerX: number;
  readonly centerY: number;
  readonly cssWidth: number;
  readonly cssHeight: number;
  readonly anchorX: number;
  readonly anchorY: number;
  readonly labelX: number;
}

/** Computes clip-free point sprite metrics so circle center is independent of label text length. */
export function computePoint3DSpriteMetrics(
  size: number,
  labelWidthCss: number,
  labelHeightCss: number,
): Point3DSpriteMetrics {
  const radiusCss = Math.max(2, Math.min(18, Number.isFinite(size) ? size : 5));
  const haloCss = Math.max(2.5, radiusCss * 0.32);
  const strokeCss = 1.6;
  const padCss = 3;
  const outerR = Math.ceil(radiusCss + haloCss + strokeCss + padCss);
  const cssHeight = Math.max(outerR * 2, labelHeightCss > 0 ? Math.ceil(labelHeightCss + padCss * 2) : 0);
  const centerX = outerR;
  const centerY = cssHeight / 2;
  const hasLabel = labelWidthCss > 0;
  const labelGap = hasLabel ? 6 : 0;
  const labelX = centerX + radiusCss + strokeCss + labelGap;
  const cssWidth = hasLabel
    ? Math.ceil(labelX + labelWidthCss + padCss)
    : outerR * 2;
  return {
    radiusCss,
    haloCss,
    strokeCss,
    outerR,
    centerX,
    centerY,
    cssWidth,
    cssHeight,
    anchorX: centerX / cssWidth,
    anchorY: 0.5,
    labelX,
  };
}
