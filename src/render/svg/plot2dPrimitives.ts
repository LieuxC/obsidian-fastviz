import type { Plot2DModel } from "../../core/runtime/plotModel";
import type { Range, ThemeInfo } from "../../core/types";
import { sampleColormap } from "../colormap";
import type { PlotStylePreset } from "../styles";
import type { Plot2DGeometry } from "./axes2d";
import { resolveCurveColor } from "./plot2dSnap";
import { createSvgElement, setSvgAttributes } from "./svgUtil";

const rgbScratch = new Float32Array(3);

interface CurvePoolEntry {
  glow: SVGPathElement | null;
  path: SVGPathElement;
}

interface CurveDescriptor {
  d: string;
  color: string;
  strokeWidth: number;
  curveOpacity: number | undefined;
  dashed: boolean;
  hasGlow: boolean;
  glowOpacity: number;
}

function rangeSpan(range: Range): number {
  return range.max - range.min;
}

function rgb01ToHex(r: number, g: number, b: number): string {
  const channel = (v: number): string => Math.min(255, Math.max(0, Math.round(v * 255)))
    .toString(16)
    .padStart(2, "0");
  return `#${channel(r)}${channel(g)}${channel(b)}`;
}

/** Fast pre-allocated array SVG path builder for sampled 2D polylines. */
export function pathFromPoints(points: Float64Array, geometry: Plot2DGeometry): string {
  const pairCount = points.length >>> 1;
  if (pairCount === 0) return "";
  const commands = new Array<string>(pairCount);
  let count = 0;
  let drawing = false;
  for (let index = 0; index + 1 < points.length; index += 2) {
    const x = points[index];
    const y = points[index + 1];
    if (x === undefined || y === undefined || !Number.isFinite(x) || !Number.isFinite(y)) {
      drawing = false;
      continue;
    }
    const screenX = geometry.mapX(x).toFixed(2);
    const screenY = geometry.mapY(y).toFixed(2);
    commands[count] = `${drawing ? "L" : "M"}${screenX} ${screenY}`;
    count += 1;
    drawing = true;
  }
  if (count === 0) return "";
  commands.length = count;
  return commands.join(" ");
}

/** Fast pre-allocated array SVG polygon path builder for shaded regions. */
export function polygonPathFromPoints(points: Float64Array, geometry: Plot2DGeometry): string {
  const pairCount = points.length >>> 1;
  if (pairCount < 3) return "";
  const commands = new Array<string>(pairCount + 1);
  let count = 0;
  for (let index = 0; index + 1 < points.length; index += 2) {
    const x = points[index];
    const y = points[index + 1];
    if (x === undefined || y === undefined || !Number.isFinite(x) || !Number.isFinite(y)) continue;
    const screenX = geometry.mapX(x).toFixed(2);
    const screenY = geometry.mapY(y).toFixed(2);
    commands[count] = `${count === 0 ? "M" : "L"}${screenX} ${screenY}`;
    count += 1;
  }
  if (count < 3) return "";
  commands[count] = "Z";
  commands.length = count + 1;
  return commands.join(" ");
}

/** Pools curve `<path>` elements across pan/zoom/slider frames, updating `d` in-place. */
export class CurvePathPool {
  private pool: CurvePoolEntry[] = [];

  render(
    layer: SVGGElement,
    doc: Document,
    model: Plot2DModel,
    geometry: Plot2DGeometry,
    preset: PlotStylePreset,
  ): void {
    const curvesSpec = model.compiled.spec.curves;
    const descriptors: CurveDescriptor[] = [];

    for (let index = 0; index < model.data.length; index += 1) {
      if (model.hiddenCurves.has(index)) continue;
      const curve = model.data[index];
      if (curve === undefined) continue;
      const d = pathFromPoints(curve.points, geometry);
      if (d.length === 0) continue;
      const curveSpec = curvesSpec[index];
      const color = resolveCurveColor(curveSpec, index, preset);
      const strokeWidth = curveSpec?.width ?? preset.curveStrokeWidth;
      const curveOpacity = curveSpec?.opacity;
      const dashed = curveSpec?.dashed === true;
      const hasGlow = preset.curveGlowOpacity > 0 && !dashed;
      const glowOpacity = curveOpacity !== undefined
        ? preset.curveGlowOpacity * curveOpacity
        : preset.curveGlowOpacity;
      descriptors.push({ d, color, strokeWidth, curveOpacity, dashed, hasGlow, glowOpacity });
    }

    const canReuse = this.pool.length === descriptors.length
      && descriptors.every((desc, i) => (this.pool[i].glow !== null) === desc.hasGlow);

    if (!canReuse) {
      layer.replaceChildren();
      this.pool = descriptors.map((desc) => {
        let glow: SVGPathElement | null = null;
        if (desc.hasGlow) {
          glow = createSvgElement(doc, "path");
          glow.setAttribute("class", "fastviz-curve-glow");
          layer.append(glow);
        }
        const path = createSvgElement(doc, "path");
        path.setAttribute("class", "fastviz-curve");
        layer.append(path);
        return { glow, path };
      });
    }

    for (let i = 0; i < descriptors.length; i += 1) {
      const desc = descriptors[i];
      const slot = this.pool[i];
      if (slot.glow !== null) {
        setSvgAttributes(slot.glow, {
          stroke: desc.color,
          "stroke-width": (desc.strokeWidth * 2.8).toFixed(2),
          opacity: desc.glowOpacity.toFixed(2),
          d: desc.d,
        });
      }
      setSvgAttributes(slot.path, {
        stroke: desc.color,
        "stroke-width": desc.strokeWidth.toFixed(2),
        d: desc.d,
      });
      if (desc.dashed) slot.path.setAttribute("stroke-dasharray", "6 4");
      else slot.path.removeAttribute("stroke-dasharray");
      if (desc.curveOpacity !== undefined) slot.path.setAttribute("opacity", desc.curveOpacity.toFixed(2));
      else slot.path.removeAttribute("opacity");
    }
  }

  clear(): void {
    this.pool = [];
  }
}

export function renderFills(
  layer: SVGGElement,
  doc: Document,
  model: Plot2DModel,
  geometry: Plot2DGeometry,
  preset: PlotStylePreset,
): void {
  layer.replaceChildren();
  const curvesSpec = model.compiled.spec.curves;
  const fillsSpec = model.compiled.spec.fills ?? [];
  model.fillsData.forEach((fillData, index) => {
    const spec = fillsSpec[index];
    const compiledFill = model.compiled.fills[index];
    if (
      (compiledFill?.y1Bound.kind === "reference" && model.hiddenCurves.has(compiledFill.y1Bound.curveIndex))
      || (compiledFill?.y2Bound.kind === "reference" && model.hiddenCurves.has(compiledFill.y2Bound.curveIndex))
    ) {
      return;
    }
    const refCurve = compiledFill?.refCurveIndex !== undefined ? curvesSpec[compiledFill.refCurveIndex] : undefined;
    const color = spec?.color
      ?? (compiledFill?.refCurveIndex !== undefined
        ? resolveCurveColor(refCurve, compiledFill.refCurveIndex, preset)
        : (preset.curveColors[index % preset.curveColors.length] ?? preset.curveColors[0] ?? "#0284c7"));
    const opacity = spec?.opacity ?? 0.22;
    for (const poly of fillData.polygons) {
      const d = polygonPathFromPoints(poly.points, geometry);
      if (d.length === 0) continue;
      const path = createSvgElement(doc, "path");
      path.setAttribute("class", "fastviz-fill");
      setSvgAttributes(path, { d, fill: color, "fill-opacity": opacity.toFixed(2), stroke: "none" });
      layer.append(path);
    }
  });
}

export function renderRiemann(
  layer: SVGGElement,
  doc: Document,
  model: Plot2DModel,
  geometry: Plot2DGeometry,
  preset: PlotStylePreset,
  theme: ThemeInfo,
): void {
  layer.replaceChildren();
  if (model.riemannData === null || model.riemannData.cells.length === 0) return;
  const riemannSpec = model.compiled.spec.riemann;
  const color = riemannSpec?.color ?? preset.curveColors[0] ?? theme.accentColor;
  const opacity = riemannSpec?.opacity ?? 0.26;
  const yZeroStr = geometry.mapY(0).toFixed(2);
  for (const cell of model.riemannData.cells) {
    if (!cell.valid) continue;
    const x0 = geometry.mapX(cell.x0);
    const x1 = geometry.mapX(cell.x1);
    const yL = geometry.mapY(cell.yLeft);
    const yR = geometry.mapY(cell.yRight);
    if (!Number.isFinite(x0) || !Number.isFinite(x1) || !Number.isFinite(yL) || !Number.isFinite(yR)) continue;
    const x0Str = x0.toFixed(2);
    const x1Str = x1.toFixed(2);
    const poly = createSvgElement(doc, "polygon");
    poly.setAttribute("class", "fastviz-riemann-cell");
    setSvgAttributes(poly, {
      points: `${x0Str},${yZeroStr} ${x0Str},${yL.toFixed(2)} ${x1Str},${yR.toFixed(2)} ${x1Str},${yZeroStr}`,
      fill: color,
      "fill-opacity": opacity.toFixed(2),
      stroke: color,
      "stroke-opacity": "0.78",
      "stroke-width": "1",
    });
    layer.append(poly);
  }
}

export function renderVectorField(
  layer: SVGGElement,
  doc: Document,
  model: Plot2DModel,
  geometry: Plot2DGeometry,
  preset: PlotStylePreset,
  theme: ThemeInfo,
): void {
  layer.replaceChildren();
  if (model.vectorFieldData === null || model.compiled.spec.vectorField === undefined) return;
  const vfSpec = model.compiled.spec.vectorField;
  const vfData = model.vectorFieldData;
  const pxPerX = geometry.plotWidth / rangeSpan(model.xView);
  const pxPerY = geometry.plotHeight / rangeSpan(model.yView);
  const scale = vfSpec.scale ?? 1;
  const maxLenPx = Math.max(6, Math.min(vfData.cellWidth * pxPerX, vfData.cellHeight * pxPerY) * 0.72 * scale);
  const useColormap = vfSpec.colorByMagnitude ?? (vfSpec.color === undefined);
  const fixedColor = vfSpec.color ?? preset.curveColors[0] ?? theme.accentColor;

  for (const arrow of vfData.arrows) {
    const sx = geometry.mapX(arrow.x);
    const sy = geometry.mapY(arrow.y);
    const sdx = arrow.dx * pxPerX;
    const sdy = -arrow.dy * pxPerY;
    const sLen = Math.hypot(sdx, sdy);
    if (!Number.isFinite(sx) || !Number.isFinite(sy) || !(sLen > 1e-6)) continue;

    const ux = sdx / sLen;
    const uy = sdy / sLen;
    const len = maxLenPx * (0.35 + 0.65 * arrow.normalizedMagnitude);
    const x1 = sx - ux * len * 0.45;
    const y1 = sy - uy * len * 0.45;
    const ex = sx + ux * len * 0.55;
    const ey = sy + uy * len * 0.55;
    const headLen = Math.min(6.5, Math.max(3.5, len * 0.34));
    const halfW = headLen * 0.42;

    let arrowColor = fixedColor;
    if (useColormap) {
      sampleColormap(preset.colormap, arrow.normalizedMagnitude, rgbScratch, 0);
      arrowColor = rgb01ToHex(rgbScratch[0], rgbScratch[1], rgbScratch[2]);
    }

    const shaft = createSvgElement(doc, "line");
    shaft.setAttribute("class", "fastviz-vf-arrow");
    setSvgAttributes(shaft, {
      x1: x1.toFixed(2),
      y1: y1.toFixed(2),
      x2: (ex - ux * headLen * 0.7).toFixed(2),
      y2: (ey - uy * headLen * 0.7).toFixed(2),
      stroke: arrowColor,
      "stroke-width": "1.25",
      "stroke-opacity": "0.82",
      "stroke-linecap": "round",
    });
    layer.append(shaft);

    const px = -uy;
    const py = ux;
    const bx = ex - ux * headLen;
    const by = ey - uy * headLen;
    const head = createSvgElement(doc, "polygon");
    head.setAttribute("class", "fastviz-vf-head");
    setSvgAttributes(head, {
      points: `${ex.toFixed(2)},${ey.toFixed(2)} ${(bx + px * halfW).toFixed(2)},${(by + py * halfW).toFixed(2)} ${(bx - px * halfW).toFixed(2)},${(by - py * halfW).toFixed(2)}`,
      fill: arrowColor,
      "fill-opacity": "0.88",
    });
    layer.append(head);
  }

  const streamColor = vfSpec.color ?? preset.curveColors[0] ?? theme.accentColor;
  const userStreamColor = preset.curveColors[2] ?? theme.accentColor;
  for (const stream of vfData.streamlines) {
    const d = pathFromPoints(stream.points, geometry);
    if (d.length === 0) continue;
    const path = createSvgElement(doc, "path");
    path.setAttribute("class", stream.isUserSeed ? "fastviz-streamline fastviz-streamline-user" : "fastviz-streamline");
    setSvgAttributes(path, {
      d,
      fill: "none",
      stroke: stream.isUserSeed ? userStreamColor : streamColor,
      "stroke-width": stream.isUserSeed ? "2.20" : "1.45",
      "stroke-opacity": stream.isUserSeed ? "0.95" : "0.72",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
    });
    layer.append(path);

    if (stream.isUserSeed) {
      const sx = geometry.mapX(stream.seedX);
      const sy = geometry.mapY(stream.seedY);
      if (Number.isFinite(sx) && Number.isFinite(sy)) {
        const dot = createSvgElement(doc, "circle");
        dot.setAttribute("class", "fastviz-streamline-seed");
        setSvgAttributes(dot, {
          cx: sx.toFixed(2),
          cy: sy.toFixed(2),
          r: "4.00",
          fill: userStreamColor,
          stroke: theme.backgroundColor,
          "stroke-width": "1.5",
        });
        layer.append(dot);
      }
    }
  }
}

export function renderVectors(
  layer: SVGGElement,
  doc: Document,
  model: Plot2DModel,
  geometry: Plot2DGeometry,
  preset: PlotStylePreset,
  theme: ThemeInfo,
): void {
  layer.replaceChildren();
  const vectorsSpec = model.compiled.spec.vectors ?? [];
  model.vectorsData.forEach((vec, index) => {
    if (!vec.valid) return;
    const spec = vectorsSpec[index];
    const color = spec?.color ?? preset.curveColors[(index + model.data.length) % preset.curveColors.length] ?? theme.accentColor;
    const width = spec?.width ?? 2.1;
    const sx = geometry.mapX(vec.x);
    const sy = geometry.mapY(vec.y);
    const ex = geometry.mapX(vec.x + vec.dx);
    const ey = geometry.mapY(vec.y + vec.dy);
    if (!Number.isFinite(sx) || !Number.isFinite(sy) || !Number.isFinite(ex) || !Number.isFinite(ey)) return;

    const sdx = ex - sx;
    const sdy = ey - sy;
    const screenLength = Math.hypot(sdx, sdy);
    if (!(screenLength > 1e-3)) return;

    const ux = sdx / screenLength;
    const uy = sdy / screenLength;
    const headLen = Math.min(12, Math.max(7, width * 3.6));
    const trim = screenLength > 2 ? Math.min(headLen * 0.72, screenLength * 0.45) : 0;

    const line = createSvgElement(doc, "line");
    line.setAttribute("class", "fastviz-vector-shaft");
    setSvgAttributes(line, {
      x1: sx.toFixed(2),
      y1: sy.toFixed(2),
      x2: (ex - ux * trim).toFixed(2),
      y2: (ey - uy * trim).toFixed(2),
      stroke: color,
      "stroke-width": width.toFixed(2),
      "stroke-linecap": "round",
    });
    if (spec?.dashed === true) line.setAttribute("stroke-dasharray", "5 4");
    layer.append(line);

    if (screenLength > 2) {
      const halfWidth = headLen * 0.42;
      const px = -uy;
      const py = ux;
      const bx = ex - ux * headLen;
      const by = ey - uy * headLen;
      const head = createSvgElement(doc, "polygon");
      head.setAttribute("class", "fastviz-vector-head");
      setSvgAttributes(head, {
        points: `${ex.toFixed(2)},${ey.toFixed(2)} ${(bx + px * halfWidth).toFixed(2)},${(by + py * halfWidth).toFixed(2)} ${(bx - px * halfWidth).toFixed(2)},${(by - py * halfWidth).toFixed(2)}`,
        fill: color,
      });
      layer.append(head);
    }

    if (spec?.label !== undefined) {
      const label = createSvgElement(doc, "text");
      label.setAttribute("class", "fastviz-vector-label");
      setSvgAttributes(label, {
        x: (ex + ux * 6 + 4).toFixed(2),
        y: (ey + uy * 6 - 4).toFixed(2),
        fill: theme.textColor,
        stroke: theme.backgroundColor,
        "stroke-width": 3,
        "paint-order": "stroke",
        "font-size": 12,
        "font-weight": 600,
      });
      label.textContent = spec.label;
      layer.append(label);
    }
  });
}

export function renderPoints(
  layer: SVGGElement,
  doc: Document,
  model: Plot2DModel,
  geometry: Plot2DGeometry,
  preset: PlotStylePreset,
  theme: ThemeInfo,
): void {
  layer.replaceChildren();
  const vectorsLen = model.compiled.spec.vectors?.length ?? 0;
  const pointsSpec = model.compiled.spec.points ?? [];
  model.pointsData.forEach((pt, index) => {
    if (!pt.valid) return;
    const spec = pointsSpec[index];
    const color = spec?.color ?? preset.curveColors[(index + model.data.length + vectorsLen) % preset.curveColors.length] ?? "#f43f5e";
    const radius = spec?.size ?? 4.5;
    const sx = geometry.mapX(pt.x);
    const sy = geometry.mapY(pt.y);
    if (!Number.isFinite(sx) || !Number.isFinite(sy)) return;

    const halo = createSvgElement(doc, "circle");
    halo.setAttribute("class", "fastviz-point-halo");
    setSvgAttributes(halo, { cx: sx.toFixed(2), cy: sy.toFixed(2), r: (radius + 3).toFixed(2), fill: color, opacity: "0.24" });
    layer.append(halo);

    const dot = createSvgElement(doc, "circle");
    dot.setAttribute("class", "fastviz-point-dot");
    setSvgAttributes(dot, { cx: sx.toFixed(2), cy: sy.toFixed(2), r: radius.toFixed(2), fill: color, stroke: theme.backgroundColor, "stroke-width": "1.6" });
    layer.append(dot);

    if (spec?.label !== undefined) {
      const label = createSvgElement(doc, "text");
      label.setAttribute("class", "fastviz-point-label");
      setSvgAttributes(label, {
        x: (sx + radius + 5).toFixed(2),
        y: (sy - 4).toFixed(2),
        fill: theme.textColor,
        stroke: theme.backgroundColor,
        "stroke-width": 3,
        "paint-order": "stroke",
        "font-size": 12,
        "font-weight": 600,
      });
      label.textContent = spec.label;
      layer.append(label);
    }
  });
}
