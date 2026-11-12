import { formatTick, niceTicks } from "../../core/math";
import type { Range } from "../../core/types";
import { createSvgElement, setSvgAttributes } from "./svgUtil";

export const PLOT_2D_MARGIN = { left: 54, right: 16, top: 16, bottom: 30 } as const;

export interface Plot2DGeometry {
  width: number;
  height: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
  plotWidth: number;
  plotHeight: number;
  mapX(value: number): number;
  mapY(value: number): number;
}

export interface AxesLayer {
  geometry: Plot2DGeometry;
  curveLayer: SVGGElement;
  overlayLayer: SVGGElement;
}

function appendLine(
  parent: SVGGElement,
  doc: Document,
  className: string,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): void {
  const line = createSvgElement(doc, "line");
  line.setAttribute("class", className);
  setSvgAttributes(line, { x1, y1, x2, y2 });
  parent.append(line);
}

function buildMinorTicks(min: number, max: number, majorTicks: number[], step: number): number[] {
  if (!(step > 0) || !Number.isFinite(step)) return [];
  const half = step / 2;
  const minors: number[] = [];
  const first = majorTicks[0] !== undefined ? majorTicks[0] - step : Math.floor(min / step) * step;
  const last = majorTicks.at(-1) !== undefined ? (majorTicks.at(-1) ?? max) + step : max;
  for (let base = first; base <= last + half * 0.5; base += step) {
    const candidate = base + half;
    if (candidate > min && candidate < max) {
      minors.push(candidate);
    }
  }
  return minors;
}

export function drawAxes(
  svg: SVGSVGElement,
  options: { width: number; height: number; x: Range; y: Range; clipId: string },
): AxesLayer {
  const { width, height, x, y, clipId } = options;
  const left = PLOT_2D_MARGIN.left;
  const right = width - PLOT_2D_MARGIN.right;
  const top = PLOT_2D_MARGIN.top;
  const bottom = height - PLOT_2D_MARGIN.bottom;
  const plotWidth = Math.max(1, right - left);
  const plotHeight = Math.max(1, bottom - top);
  const geometry: Plot2DGeometry = {
    width,
    height,
    left,
    right,
    top,
    bottom,
    plotWidth,
    plotHeight,
    mapX: (value) => left + (value - x.min) / (x.max - x.min) * plotWidth,
    mapY: (value) => bottom - (value - y.min) / (y.max - y.min) * plotHeight,
  };

  const doc = svg.ownerDocument;
  svg.replaceChildren();
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.setAttribute("width", String(width));
  svg.setAttribute("height", String(height));

  const defs = createSvgElement(doc, "defs");
  const clip = createSvgElement(doc, "clipPath");
  clip.setAttribute("id", clipId);
  clip.setAttribute("clipPathUnits", "userSpaceOnUse");
  const clipRect = createSvgElement(doc, "rect");
  setSvgAttributes(clipRect, { x: left, y: top, width: plotWidth, height: plotHeight });
  clip.append(clipRect);
  defs.append(clip);
  svg.append(defs);

  const xTicks = niceTicks(x.min, x.max, 6);
  const yTicks = niceTicks(y.min, y.max, 5);
  const minorGrid = createSvgElement(doc, "g");
  for (const minor of buildMinorTicks(x.min, x.max, xTicks.ticks, xTicks.step)) {
    const position = geometry.mapX(minor);
    appendLine(minorGrid, doc, "fastviz-grid-minor", position, top, position, bottom);
  }
  for (const minor of buildMinorTicks(y.min, y.max, yTicks.ticks, yTicks.step)) {
    const position = geometry.mapY(minor);
    appendLine(minorGrid, doc, "fastviz-grid-minor", left, position, right, position);
  }
  svg.append(minorGrid);

  const grid = createSvgElement(doc, "g");
  for (const tick of xTicks.ticks) {
    const position = geometry.mapX(tick);
    appendLine(grid, doc, "fastviz-grid", position, top, position, bottom);
  }
  for (const tick of yTicks.ticks) {
    const position = geometry.mapY(tick);
    appendLine(grid, doc, "fastviz-grid", left, position, right, position);
  }
  svg.append(grid);

  const frame = createSvgElement(doc, "rect");
  frame.setAttribute("class", "fastviz-plot-frame");
  setSvgAttributes(frame, { x: left, y: top, width: plotWidth, height: plotHeight });
  svg.append(frame);

  const axes = createSvgElement(doc, "g");
  if (y.min <= 0 && y.max >= 0) {
    const zeroY = geometry.mapY(0);
    appendLine(axes, doc, "fastviz-axis", left, zeroY, right, zeroY);
  }
  if (x.min <= 0 && x.max >= 0) {
    const zeroX = geometry.mapX(0);
    appendLine(axes, doc, "fastviz-axis", zeroX, top, zeroX, bottom);
  }
  svg.append(axes);

  const curveLayer = createSvgElement(doc, "g");
  curveLayer.setAttribute("clip-path", `url(#${clipId})`);
  svg.append(curveLayer);

  const labels = createSvgElement(doc, "g");
  for (const tick of xTicks.ticks) {
    const label = createSvgElement(doc, "text");
    label.setAttribute("class", "fastviz-tick");
    setSvgAttributes(label, {
      x: geometry.mapX(tick),
      y: bottom + 18,
      "text-anchor": "middle",
    });
    label.textContent = formatTick(tick, xTicks.step);
    labels.append(label);
  }
  for (const tick of yTicks.ticks) {
    const label = createSvgElement(doc, "text");
    label.setAttribute("class", "fastviz-tick");
    setSvgAttributes(label, {
      x: left - 8,
      y: geometry.mapY(tick) + 4,
      "text-anchor": "end",
    });
    label.textContent = formatTick(tick, yTicks.step);
    labels.append(label);
  }
  svg.append(labels);

  const overlayLayer = createSvgElement(doc, "g");
  overlayLayer.setAttribute("clip-path", `url(#${clipId})`);
  overlayLayer.setAttribute("pointer-events", "none");
  svg.append(overlayLayer);

  return { geometry, curveLayer, overlayLayer };
}
