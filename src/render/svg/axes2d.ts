import { formatAxisTicks, niceTicks } from "../../core/math";
import type { Range } from "../../core/types";
import { appendSvg, setSvgAttributes } from "./svgUtil";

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
  fillLayer: SVGGElement;
  frameRect: SVGRectElement;
  axesLayer: SVGGElement;
  curveLayer: SVGGElement;
  labelsLayer: SVGGElement;
  overlayLayer: SVGGElement;
  lastAxesKey?: string;
  lastGeometry?: Plot2DGeometry;
}

export interface DrawAxesOptions {
  width: number;
  height: number;
  x: Range;
  y: Range;
  clipId: string;
  polarGrid?: boolean;
  gridColor?: string;
  fontFamily?: string;
  themeMode?: "light" | "dark";
  locale?: string;
}

function appendLine(
  parent: SVGGElement,
  _doc: Document,
  className: string,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): void {
  appendSvg(parent, "line", { class: className, x1, y1, x2, y2 });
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
  const defs = appendSvg(svg, "defs");
  const clip = appendSvg(defs, "clipPath", { id: clipId, clipPathUnits: "userSpaceOnUse" });
  const clipRect = appendSvg(clip, "rect");
  const minorGridLayer = appendSvg(svg, "g");
  const gridLayer = appendSvg(svg, "g");
  const polarLayer = appendSvg(svg, "g", { class: "fastviz-polar-grid", "clip-path": `url(#${clipId})` });
  const fillLayer = appendSvg(svg, "g", { class: "fastviz-fill-layer", "clip-path": `url(#${clipId})` });
  const frameRect = appendSvg(svg, "rect", { class: "fastviz-plot-frame" });
  const axesLayer = appendSvg(svg, "g");
  const curveLayer = appendSvg(svg, "g", { "clip-path": `url(#${clipId})` });
  const labelsLayer = appendSvg(svg, "g");
  const overlayLayer = appendSvg(svg, "g", { "clip-path": `url(#${clipId})`, "pointer-events": "none" });

  return {
    defs,
    clipRect,
    minorGridLayer,
    gridLayer,
    polarLayer,
    fillLayer,
    frameRect,
    axesLayer,
    curveLayer,
    labelsLayer,
    overlayLayer,
  };
}

function estimateLabelWidthPx(label: string): number {
  return Math.max(8, label.length * 7.2);
}

/** Updates axes, grid, frame, polar grid, and tick labels in-place within persistent layers. */
export function updateAxes(
  svg: SVGSVGElement,
  layers: Plot2DSvgLayers,
  options: DrawAxesOptions,
): Plot2DGeometry {
  const { width, height, x, y, clipId, polarGrid = false, gridColor, fontFamily, themeMode, locale } = options;
  const axesKey = `${width}|${height}|${x.min}|${x.max}|${y.min}|${y.max}|${clipId}|${polarGrid ? 1 : 0}|${gridColor ?? ""}|${fontFamily ?? ""}|${themeMode ?? ""}|${locale ?? ""}`;
  if (layers.lastAxesKey === axesKey && layers.lastGeometry !== undefined) {
    return layers.lastGeometry;
  }
  const xTicks = niceTicks(x.min, x.max, width < 380 ? 5 : 6);
  const yTicks = niceTicks(y.min, y.max, height < 220 ? 4 : 5);

  const preYFormat = formatAxisTicks(yTicks.ticks, yTicks.step, {
    availablePx: Math.max(60, height - PLOT_2D_MARGIN.top - PLOT_2D_MARGIN.bottom),
    minSpacingPx: 26,
  });
  const preXFormat = formatAxisTicks(xTicks.ticks, xTicks.step, {
    availablePx: Math.max(80, width - PLOT_2D_MARGIN.left - PLOT_2D_MARGIN.right),
    minSpacingPx: 44,
  });

  const maxYLabelW = preYFormat.visible.reduce((acc, item) => Math.max(acc, estimateLabelWidthPx(item.label)), 24);
  const lastXLabel = preXFormat.visible.at(-1)?.label ?? "";
  const firstXLabel = preXFormat.visible[0]?.label ?? "";
  const halfLastX = Math.ceil(estimateLabelWidthPx(lastXLabel) * 0.5) + 6;
  const halfFirstX = Math.ceil(estimateLabelWidthPx(firstXLabel) * 0.5) + 6;

  const left = Math.min(Math.max(PLOT_2D_MARGIN.left, Math.ceil(maxYLabelW + 14), halfFirstX), Math.max(PLOT_2D_MARGIN.left, Math.floor(width * 0.32)));
  const rightMargin = Math.min(Math.max(PLOT_2D_MARGIN.right, halfLastX), Math.max(PLOT_2D_MARGIN.right, Math.floor(width * 0.2)));
  const right = width - rightMargin;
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

  const hasXAxis = y.min <= 0 && y.max >= 0;
  const hasYAxis = x.min <= 0 && x.max >= 0;
  const isZeroTick = (val: number, step: number): boolean => Math.abs(val) <= Math.max(1e-12, step * 1e-6);

  // Drop minor grid when major grid cells are already narrow (< 38px)
  const majorXSpacingPx = xTicks.ticks.length >= 2
    ? Math.abs(geometry.mapX(xTicks.ticks[1]) - geometry.mapX(xTicks.ticks[0]))
    : plotWidth;
  const majorYSpacingPx = yTicks.ticks.length >= 2
    ? Math.abs(geometry.mapY(yTicks.ticks[1]) - geometry.mapY(yTicks.ticks[0]))
    : plotHeight;

  layers.minorGridLayer.replaceChildren();
  if (majorXSpacingPx >= 38) {
    for (const minor of buildMinorTicks(x.min, x.max, xTicks.ticks, xTicks.step)) {
      if (hasYAxis && isZeroTick(minor, xTicks.step)) continue;
      const position = geometry.mapX(minor);
      appendLine(layers.minorGridLayer, doc, "fastviz-grid-minor", position, top, position, bottom);
    }
  }
  if (majorYSpacingPx >= 34) {
    for (const minor of buildMinorTicks(y.min, y.max, yTicks.ticks, yTicks.step)) {
      if (hasXAxis && isZeroTick(minor, yTicks.step)) continue;
      const position = geometry.mapY(minor);
      appendLine(layers.minorGridLayer, doc, "fastviz-grid-minor", left, position, right, position);
    }
  }

  layers.gridLayer.replaceChildren();
  for (const tick of xTicks.ticks) {
    if (hasYAxis && isZeroTick(tick, xTicks.step)) continue;
    const position = geometry.mapX(tick);
    appendLine(layers.gridLayer, doc, "fastviz-grid", position, top, position, bottom);
  }
  for (const tick of yTicks.ticks) {
    if (hasXAxis && isZeroTick(tick, yTicks.step)) continue;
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
          appendSvg(layers.polarLayer, "ellipse", {
            class: "fastviz-polar-ring",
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
        }
      }

      for (let deg = 0; deg < 360; deg += 30) {
        const rad = (deg * Math.PI) / 180;
        const ex = geometry.mapX(maxR * Math.cos(rad));
        const ey = geometry.mapY(maxR * Math.sin(rad));
        if (!Number.isFinite(ex) || !Number.isFinite(ey)) continue;
        appendSvg(layers.polarLayer, "line", {
          class: "fastviz-polar-ray",
          x1: ox.toFixed(2),
          y1: oy.toFixed(2),
          x2: ex.toFixed(2),
          y2: ey.toFixed(2),
          stroke,
          "stroke-width": "0.9",
          "stroke-opacity": "0.45",
          "stroke-dasharray": "2 4",
        });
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

  const xFormat = formatAxisTicks(xTicks.ticks, xTicks.step, {
    availablePx: plotWidth,
    minSpacingPx: 44,
  });
  const yFormat = formatAxisTicks(yTicks.ticks, yTicks.step, {
    availablePx: plotHeight,
    minSpacingPx: 26,
  });

  // Enforce >= 4px horizontal gap between rendered x-tick labels
  const placedXLabels: Array<{ value: number; label: string }> = [];
  let prevRight = Number.NEGATIVE_INFINITY;
  for (const item of xFormat.visible) {
    const cx = geometry.mapX(item.value);
    const halfW = estimateLabelWidthPx(item.label) * 0.5;
    if (cx - halfW >= prevRight + 4) {
      placedXLabels.push(item);
      prevRight = cx + halfW;
    }
  }

  // Deduplicate shared origin "0" when x=0 sits at the left edge and y=0 sits at the bottom edge
  const xShowsOriginCorner = placedXLabels.some(
    (item) => item.label === "0" && Math.abs(geometry.mapX(item.value) - left) <= 18,
  );
  const suppressYOriginZero = xShowsOriginCorner && hasXAxis && Math.abs(geometry.mapY(0) - bottom) <= 18;

  layers.labelsLayer.replaceChildren();
  for (const item of placedXLabels) {
    appendSvg(layers.labelsLayer, "text", { class: "fastviz-tick", x: geometry.mapX(item.value), y: bottom + 18, "text-anchor": "middle" }, item.label);
  }
  if (xFormat.factorLabel !== null) {
    appendSvg(layers.labelsLayer, "text", { class: "fastviz-tick fastviz-axis-factor", x: right - 4, y: bottom - 6, "text-anchor": "end", "font-weight": "600", "data-axis": "x" }, xFormat.factorLabel);
  }
  for (const item of yFormat.visible) {
    if (suppressYOriginZero && item.label === "0" && Math.abs(geometry.mapY(item.value) - bottom) <= 18) continue;
    appendSvg(layers.labelsLayer, "text", { class: "fastviz-tick", x: left - 8, y: geometry.mapY(item.value) + 4, "text-anchor": "end" }, item.label);
  }
  if (yFormat.factorLabel !== null) {
    appendSvg(layers.labelsLayer, "text", { class: "fastviz-tick fastviz-axis-factor", x: left + 4, y: top + 12, "text-anchor": "start", "font-weight": "600", "data-axis": "y" }, yFormat.factorLabel);
  }

  layers.lastAxesKey = axesKey;
  layers.lastGeometry = geometry;
  return geometry;
}

export function drawAxes(svg: SVGSVGElement, options: DrawAxesOptions): AxesLayer {
  const layers = ensurePlot2DLayers(svg, options.clipId);
  const geometry = updateAxes(svg, layers, options);
  return { geometry, curveLayer: layers.curveLayer, overlayLayer: layers.overlayLayer };
}
