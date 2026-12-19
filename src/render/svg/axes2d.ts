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

export interface Plot2DSvgLayers {
  defs: SVGDefsElement;
  clipRect: SVGRectElement;
  minorGridLayer: SVGGElement;
  gridLayer: SVGGElement;
  polarLayer: SVGGElement;
  frameRect: SVGRectElement;
  axesLayer: SVGGElement;
  curveLayer: SVGGElement;
  labelsLayer: SVGGElement;
  overlayLayer: SVGGElement;
}

export interface DrawAxesOptions {
  width: number;
  height: number;
  x: Range;
  y: Range;
  clipId: string;
  polarGrid?: boolean;
  gridColor?: string;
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

/** Creates persistent layered SVG `<g>` structure once so pan/zoom/slider frames reuse layers. */
export function ensurePlot2DLayers(svg: SVGSVGElement, clipId: string): Plot2DSvgLayers {
  const doc = svg.ownerDocument;
  svg.replaceChildren();

  const defs = createSvgElement(doc, "defs");
  const clip = createSvgElement(doc, "clipPath");
  clip.setAttribute("id", clipId);
  clip.setAttribute("clipPathUnits", "userSpaceOnUse");
  const clipRect = createSvgElement(doc, "rect");
  clip.append(clipRect);
  defs.append(clip);

  const minorGridLayer = createSvgElement(doc, "g");
  const gridLayer = createSvgElement(doc, "g");
  const polarLayer = createSvgElement(doc, "g");
  polarLayer.setAttribute("class", "fastviz-polar-grid");
  polarLayer.setAttribute("clip-path", `url(#${clipId})`);

  const frameRect = createSvgElement(doc, "rect");
  frameRect.setAttribute("class", "fastviz-plot-frame");

  const axesLayer = createSvgElement(doc, "g");

  const curveLayer = createSvgElement(doc, "g");
  curveLayer.setAttribute("clip-path", `url(#${clipId})`);

  const labelsLayer = createSvgElement(doc, "g");

  const overlayLayer = createSvgElement(doc, "g");
  overlayLayer.setAttribute("clip-path", `url(#${clipId})`);
  overlayLayer.setAttribute("pointer-events", "none");

  svg.append(
    defs,
    minorGridLayer,
    gridLayer,
    polarLayer,
    frameRect,
    axesLayer,
    curveLayer,
    labelsLayer,
    overlayLayer,
  );

  return {
    defs,
    clipRect,
    minorGridLayer,
    gridLayer,
    polarLayer,
    frameRect,
    axesLayer,
    curveLayer,
    labelsLayer,
    overlayLayer,
  };
}

/** Updates axes, grid, frame, polar grid, and tick labels in-place within persistent layers. */
export function updateAxes(
  svg: SVGSVGElement,
  layers: Plot2DSvgLayers,
  options: DrawAxesOptions,
): Plot2DGeometry {
  const { width, height, x, y, polarGrid = false, gridColor } = options;
  const left = PLOT_2D_MARGIN.left;
  const right = width - PLOT_2D_MARGIN.right;
  const top = PLOT_2D_MARGIN.top;
  const bottom = height - PLOT_2D_MARGIN.bottom;
  const plotWidth = Math.max(1, right - left);
  const plotHeight = Math.max(1, bottom - top);
  const xSpan = x.max - x.min;
  const ySpan = y.max - y.min;
  const geometry: Plot2DGeometry = {
    width,
    height,
    left,
    right,
    top,
    bottom,
    plotWidth,
    plotHeight,
    mapX: (value) => left + (value - x.min) / xSpan * plotWidth,
    mapY: (value) => bottom - (value - y.min) / ySpan * plotHeight,
  };

  const doc = svg.ownerDocument;
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.setAttribute("width", String(width));
  svg.setAttribute("height", String(height));

  setSvgAttributes(layers.clipRect, { x: left, y: top, width: plotWidth, height: plotHeight });
  setSvgAttributes(layers.frameRect, { x: left, y: top, width: plotWidth, height: plotHeight });

  const xTicks = niceTicks(x.min, x.max, 6);
  const yTicks = niceTicks(y.min, y.max, 5);

  layers.minorGridLayer.replaceChildren();
  for (const minor of buildMinorTicks(x.min, x.max, xTicks.ticks, xTicks.step)) {
    const position = geometry.mapX(minor);
    appendLine(layers.minorGridLayer, doc, "fastviz-grid-minor", position, top, position, bottom);
  }
  for (const minor of buildMinorTicks(y.min, y.max, yTicks.ticks, yTicks.step)) {
    const position = geometry.mapY(minor);
    appendLine(layers.minorGridLayer, doc, "fastviz-grid-minor", left, position, right, position);
  }

  layers.gridLayer.replaceChildren();
  for (const tick of xTicks.ticks) {
    const position = geometry.mapX(tick);
    appendLine(layers.gridLayer, doc, "fastviz-grid", position, top, position, bottom);
  }
  for (const tick of yTicks.ticks) {
    const position = geometry.mapY(tick);
    appendLine(layers.gridLayer, doc, "fastviz-grid", left, position, right, position);
  }

  layers.polarLayer.replaceChildren();
  if (polarGrid) {
    const stroke = gridColor ?? "var(--background-modifier-border, #cbd5e1)";
    const ox = geometry.mapX(0);
    const oy = geometry.mapY(0);
    const pxPerX = plotWidth / xSpan;
    const pxPerY = plotHeight / ySpan;

    const maxAbsX = Math.max(Math.abs(x.min), Math.abs(x.max));
    const maxAbsY = Math.max(Math.abs(y.min), Math.abs(y.max));
    const maxR = Math.hypot(maxAbsX, maxAbsY);
    const clampX = Math.min(x.max, Math.max(x.min, 0));
    const clampY = Math.min(y.max, Math.max(y.min, 0));
    const minR = Math.hypot(clampX, clampY);

    if (Number.isFinite(maxR) && maxR > 0) {
      const radialTicks = niceTicks(0, maxR, 5);
      const step = radialTicks.step;
      if (Number.isFinite(step) && step > 0) {
        const startIndex = Math.max(1, Math.floor(minR / step));
        const maxRings = 28;
        for (let k = 0; k < maxRings; k += 1) {
          const r = (startIndex + k) * step;
          if (r > maxR + step * 0.5) break;
          const rx = r * pxPerX;
          const ry = r * pxPerY;
          if (!Number.isFinite(rx) || !Number.isFinite(ry) || rx <= 0 || ry <= 0) continue;
          const ring = createSvgElement(doc, "ellipse");
          ring.setAttribute("class", "fastviz-polar-ring");
          setSvgAttributes(ring, {
            cx: ox.toFixed(2),
            cy: oy.toFixed(2),
            rx: rx.toFixed(2),
            ry: ry.toFixed(2),
            fill: "none",
            stroke,
            "stroke-width": "1",
            "stroke-opacity": "0.55",
            "stroke-dasharray": "3 3",
          });
          layers.polarLayer.append(ring);
        }
      }

      for (let deg = 0; deg < 360; deg += 30) {
        const rad = (deg * Math.PI) / 180;
        const ex = geometry.mapX(maxR * Math.cos(rad));
        const ey = geometry.mapY(maxR * Math.sin(rad));
        if (!Number.isFinite(ex) || !Number.isFinite(ey)) continue;
        const ray = createSvgElement(doc, "line");
        ray.setAttribute("class", "fastviz-polar-ray");
        setSvgAttributes(ray, {
          x1: ox.toFixed(2),
          y1: oy.toFixed(2),
          x2: ex.toFixed(2),
          y2: ey.toFixed(2),
          stroke,
          "stroke-width": "0.9",
          "stroke-opacity": "0.45",
          "stroke-dasharray": "2 4",
        });
        layers.polarLayer.append(ray);
      }
    }
  }

  layers.axesLayer.replaceChildren();
  if (y.min <= 0 && y.max >= 0) {
    const zeroY = geometry.mapY(0);
    appendLine(layers.axesLayer, doc, "fastviz-axis", left, zeroY, right, zeroY);
  }
  if (x.min <= 0 && x.max >= 0) {
    const zeroX = geometry.mapX(0);
    appendLine(layers.axesLayer, doc, "fastviz-axis", zeroX, top, zeroX, bottom);
  }

  layers.labelsLayer.replaceChildren();
  for (const tick of xTicks.ticks) {
    const label = createSvgElement(doc, "text");
    label.setAttribute("class", "fastviz-tick");
    setSvgAttributes(label, {
      x: geometry.mapX(tick),
      y: bottom + 18,
      "text-anchor": "middle",
    });
    label.textContent = formatTick(tick, xTicks.step);
    layers.labelsLayer.append(label);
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
    layers.labelsLayer.append(label);
  }

  return geometry;
}

export function drawAxes(svg: SVGSVGElement, options: DrawAxesOptions): AxesLayer {
  const layers = ensurePlot2DLayers(svg, options.clipId);
  const geometry = updateAxes(svg, layers, options);
  return { geometry, curveLayer: layers.curveLayer, overlayLayer: layers.overlayLayer };
}
