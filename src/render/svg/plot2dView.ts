import { FastVizError } from "../../core/errors";
import { formatTick } from "../../core/math";
import type { Diagnostics } from "../../core/runtime/diagnostics";
import type { FrameScheduler, Renderable } from "../../core/runtime/frameScheduler";
import { resolvePlot2DStyle, samplePlot2D, samplePlot2DExtras, type Plot2DModel } from "../../core/runtime/plotModel";
import { ResourceBag } from "../../core/runtime/resourceBag";
import type { PlotStyle, Range, ThemeInfo, ThemeSource } from "../../core/types";
import { getPlotStylePreset } from "../styles";
import { drawAxes, type Plot2DGeometry } from "./axes2d";
import { createSvgElement, setSvgAttributes } from "./svgUtil";

const MIN_VIEW_SPAN = 1e-12;
const MAX_VIEW_SPAN = 1e12;
const SNAP_THRESHOLD_PX = 28;

interface DragState {
  pointerId: number;
  clientX: number;
  clientY: number;
  x: Range;
  y: Range;
}

interface SnapResult {
  curveIndex: number;
  x: number;
  y: number;
  screenX: number;
  screenY: number;
  color: string;
}

export interface Plot2DViewOptions {
  model: Plot2DModel;
  root?: HTMLDivElement;
  stage: HTMLDivElement;
  staticLayer: HTMLDivElement;
  badge?: HTMLSpanElement;
  scheduler: FrameScheduler;
  clipId: string;
  diagnostics?: Diagnostics;
  theme?: ThemeSource;
  defaultStyle?: () => PlotStyle;
  showDiagnosticsBadge?: () => boolean;
}

const FALLBACK_THEME: ThemeInfo = {
  mode: "light",
  textColor: "#1e293b",
  mutedColor: "#64748b",
  gridColor: "#e2e8f0",
  accentColor: "#0284c7",
  backgroundColor: "#ffffff",
  fontFamily: "sans-serif",
};

function rangeSpan(range: Range): number {
  return range.max - range.min;
}

function isValidRange(range: Range): boolean {
  return Number.isFinite(range.min) && Number.isFinite(range.max)
    && range.min < range.max && Number.isFinite(range.max - range.min);
}

function pathFromPoints(points: Float64Array, geometry: Plot2DGeometry): string {
  const commands: string[] = [];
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
    commands.push(`${drawing ? "L" : "M"}${screenX} ${screenY}`);
    drawing = true;
  }
  return commands.join(" ");
}

function formatReadoutNumber(value: number, span: number): string {
  const step = Math.max(1e-9, span / 200);
  return formatTick(value, step);
}

function curveExpressionLabel(curve: Plot2DModel["compiled"]["spec"]["curves"][number]): string {
  if (curve.type === "function") {
    return curve.y.length > 26 ? `y = ${curve.y.slice(0, 24)}…` : `y = ${curve.y}`;
  }
  const combined = `(${curve.x}, ${curve.y})`;
  return combined.length > 28 ? `${combined.slice(0, 26)}…` : combined;
}

export class Plot2DView implements Renderable {
  private readonly resources: ResourceBag;
  private readonly svg: SVGSVGElement;
  private readonly geometry: { current: Plot2DGeometry | null } = { current: null };
  private overlayLayer: SVGGElement | null = null;
  private hudElement: HTMLDivElement | null = null;
  private legendElement: HTMLDivElement | null = null;
  private readoutElement: HTMLDivElement | null = null;
  private readoutSwatch: HTMLSpanElement | null = null;
  private readoutText: HTMLSpanElement | null = null;
  private drag: DragState | null = null;
  private zoomEnabled = false;
  private pendingSample = false;
  private hintTimer: number | null = null;
  private fadeTimer: number | null = null;
  private lastHoverClient: { x: number; y: number } | null = null;
  private disposed = false;

  constructor(private readonly options: Plot2DViewOptions) {
    this.resources = new ResourceBag(options.diagnostics);
    const doc = options.stage.ownerDocument;
    try {
      this.svg = createSvgElement(doc, "svg");
      this.svg.classList.add("fastviz-plot2d-svg");
      this.svg.setAttribute("role", "img");
      this.svg.setAttribute("aria-label", options.stage.getAttribute("aria-label") ?? "2D 函数图");
      options.staticLayer.replaceChildren(this.svg);

      this.buildHud(doc);
      this.installInteractions();
      if (options.theme !== undefined) {
        this.resources.add(options.theme.subscribe(() => {
          this.rebuildLegend();
          this.requestRender(false);
        }));
      }
      this.syncBadge();
      this.renderSvg();
      this.rebuildLegend();
      this.showHint("悬停查看坐标 · 拖拽平移 · 点击后滚轮缩放");

      const ResizeObserverType = doc.defaultView?.ResizeObserver;
      if (ResizeObserverType !== undefined) {
        const observer = new ResizeObserverType(() => this.requestRender(false));
        observer.observe(options.stage);
        this.resources.observe(observer);
      }
    } catch (error) {
      this.resources.dispose();
      throw error;
    }
  }

  renderFrame(): void {
    if (this.disposed) return;
    if (this.pendingSample) {
      this.pendingSample = false;
      this.options.model.data = samplePlot2D(
        this.options.model.compiled,
        this.options.model.paramValues,
        this.options.model.xView,
        this.options.model.yView,
      );
      const extras = samplePlot2DExtras(
        this.options.model.compiled,
        this.options.model.paramValues,
      );
      this.options.model.vectorsData = extras.vectors;
      this.options.model.pointsData = extras.points;
    }
    this.renderSvg();
    if (this.lastHoverClient !== null && this.drag === null) {
      this.updateCrosshair(this.lastHoverClient.x, this.lastHoverClient.y);
    }
  }

  resetView(): void {
    this.options.model.xView = { ...this.options.model.initialView.x };
    this.options.model.yView = { ...this.options.model.initialView.y };
    this.requestRender(true);
  }

  equalizeAspect(): void {
    const geometry = this.geometry.current;
    if (geometry === null || geometry.plotWidth <= 0 || geometry.plotHeight <= 0) return;
    const xSpan = rangeSpan(this.options.model.xView);
    const targetYSpan = xSpan * (geometry.plotHeight / geometry.plotWidth);
    const yCenter = (this.options.model.yView.min + this.options.model.yView.max) / 2;
    const nextY = { min: yCenter - targetYSpan / 2, max: yCenter + targetYSpan / 2 };
    if (isValidRange(nextY)) {
      this.options.model.yView = nextY;
      this.requestRender(true);
    }
  }

  zoomCenter(factor: number): void {
    const xCenter = (this.options.model.xView.min + this.options.model.xView.max) / 2;
    const yCenter = (this.options.model.yView.min + this.options.model.yView.max) / 2;
    const nextX = this.zoomRange(this.options.model.xView, xCenter, factor);
    const nextY = this.zoomRange(this.options.model.yView, yCenter, factor);
    if (isValidRange(nextX) && isValidRange(nextY)) {
      this.options.model.xView = nextX;
      this.options.model.yView = nextY;
      this.requestRender(true);
    }
  }

  setParamValues(values: number[]): void {
    if (values.length !== this.options.model.compiled.paramNames.length || values.some((value) => !Number.isFinite(value))) {
      throw new FastVizError("CONFIG_INVALID", "参数值必须是有限数且与参数数量一致。");
    }
    this.options.model.paramValues = [...values];
    this.requestRender(true);
  }

  setStyleOverride(style: PlotStyle | null): void {
    if (this.disposed) return;
    this.options.model.styleOverride = style;
    this.syncStyleDataset();
    this.rebuildLegend();
    this.requestRender(false);
  }

  refreshSettings(): void {
    if (this.disposed) return;
    this.syncStyleDataset();
    this.syncBadge();
    this.rebuildLegend();
    this.requestRender(false);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.options.scheduler.cancel(this);
    if (this.hintTimer !== null) {
      this.resources.clearTimeout(this.hintTimer);
      this.hintTimer = null;
    }
    if (this.fadeTimer !== null) {
      this.resources.clearTimeout(this.fadeTimer);
      this.fadeTimer = null;
    }
    this.resources.dispose();
    this.drag = null;
    this.hudElement?.remove();
    this.legendElement?.remove();
    this.readoutElement?.remove();
    this.svg.remove();
  }

  private activeTheme(): ThemeInfo {
    return this.options.theme?.current ?? FALLBACK_THEME;
  }

  private activeStyle(): PlotStyle {
    return resolvePlot2DStyle(this.options.model, this.options.defaultStyle?.() ?? "fresh");
  }

  private syncStyleDataset(): void {
    const style = this.activeStyle();
    if (this.options.root !== undefined) {
      this.options.root.dataset.plotStyle = style;
    }
  }

  private syncBadge(): void {
    const badge = this.options.badge;
    if (badge === undefined) return;
    if (this.options.showDiagnosticsBadge?.() === true) {
      badge.textContent = "SVG";
      badge.hidden = false;
    } else {
      badge.hidden = true;
    }
  }

  private buildHud(doc: Document): void {
    this.syncStyleDataset();
    const { stage } = this.options;
    const swallow = (event: Event): void => {
      event.stopPropagation();
    };

    // Top-left interactive legend (for multi-curve plots)
    const legend = doc.createElement("div");
    legend.className = "fastviz-legend";
    legend.hidden = true;
    this.resources.listen(legend, "pointerdown", swallow);
    this.resources.listen(legend, "dblclick", swallow);
    this.resources.listen(legend, "click", (event) => {
      const target = event.target as HTMLElement | null;
      const chip = target !== null && typeof target.closest === "function"
        ? target.closest<HTMLButtonElement>("[data-curve-index]")
        : null;
      if (chip === null) return;
      event.stopPropagation();
      const index = Number(chip.dataset.curveIndex);
      if (!Number.isInteger(index) || index < 0) return;
      if (this.options.model.hiddenCurves.has(index)) {
        this.options.model.hiddenCurves.delete(index);
      } else {
        this.options.model.hiddenCurves.add(index);
      }
      this.rebuildLegend();
      this.requestRender(false);
    });
    stage.append(legend);
    this.legendElement = legend;

    // Top-right floating zoom controls
    const hud = doc.createElement("div");
    hud.className = "fastviz-hud-2d";
    this.resources.listen(hud, "pointerdown", swallow);
    this.resources.listen(hud, "dblclick", swallow);
    const zoomIn = doc.createElement("button");
    zoomIn.type = "button";
    zoomIn.className = "fastviz-hud-btn";
    zoomIn.textContent = "+";
    zoomIn.title = "放大视图";
    zoomIn.setAttribute("aria-label", "放大视图");
    this.resources.listen(zoomIn, "click", (event) => {
      event.stopPropagation();
      this.zoomCenter(1 / 1.25);
    });

    const zoomOut = doc.createElement("button");
    zoomOut.type = "button";
    zoomOut.className = "fastviz-hud-btn";
    zoomOut.textContent = "−";
    zoomOut.title = "缩小视图";
    zoomOut.setAttribute("aria-label", "缩小视图");
    this.resources.listen(zoomOut, "click", (event) => {
      event.stopPropagation();
      this.zoomCenter(1.25);
    });

    hud.append(zoomIn, zoomOut);
    stage.append(hud);
    this.hudElement = hud;

    // Floating coordinate readout pill
    const readout = doc.createElement("div");
    readout.className = "fastviz-readout";
    readout.hidden = true;
    const swatch = doc.createElement("span");
    swatch.className = "fastviz-readout-dot";
    swatch.hidden = true;
    const text = doc.createElement("span");
    text.className = "fastviz-readout-text";
    readout.append(swatch, text);
    stage.append(readout);
    this.readoutElement = readout;
    this.readoutSwatch = swatch;
    this.readoutText = text;
  }

  private rebuildLegend(): void {
    const legend = this.legendElement;
    if (legend === null) return;
    const curves = this.options.model.compiled.spec.curves;
    legend.replaceChildren();
    if (curves.length <= 1) {
      legend.hidden = true;
      return;
    }
    legend.hidden = false;
    const doc = legend.ownerDocument;
    const preset = getPlotStylePreset(this.activeStyle(), this.activeTheme());
    curves.forEach((curve, index) => {
      const chip = doc.createElement("button");
      chip.type = "button";
      const hidden = this.options.model.hiddenCurves.has(index);
      chip.className = `fastviz-legend-chip${hidden ? " is-muted" : ""}`;
      chip.dataset.curveIndex = String(index);
      chip.setAttribute("aria-pressed", String(!hidden));
      chip.title = hidden ? "点击显示该曲线" : "点击隐藏该曲线";

      const dot = doc.createElement("span");
      dot.className = "fastviz-legend-dot";
      const color = preset.curveColors[index % preset.curveColors.length] ?? preset.curveColors[0] ?? "#0284c7";
      dot.style.background = color;

      const label = doc.createElement("span");
      label.className = "fastviz-legend-text";
      label.textContent = curveExpressionLabel(curve);

      chip.append(dot, label);
      legend.append(chip);
    });
  }

  private requestRender(resample: boolean): void {
    if (this.disposed) return;
    this.pendingSample ||= resample;
    this.options.scheduler.request(this);
  }

  private renderSvg(): void {
    const model = this.options.model;
    const width = Math.max(1, Math.round(
      this.options.stage.clientWidth || this.options.staticLayer.clientWidth || 640,
    ));
    const height = model.compiled.spec.height;
    const { geometry, curveLayer, overlayLayer } = drawAxes(this.svg, {
      width,
      height,
      x: model.xView,
      y: model.yView,
      clipId: this.options.clipId,
    });
    this.geometry.current = geometry;
    this.overlayLayer = overlayLayer;

    const preset = getPlotStylePreset(this.activeStyle(), this.activeTheme());
    const doc = this.svg.ownerDocument;
    model.data.forEach((curve, index) => {
      if (model.hiddenCurves.has(index)) return;
      const d = pathFromPoints(curve.points, geometry);
      if (d.length === 0) return;
      const color = preset.curveColors[index % preset.curveColors.length] ?? preset.curveColors[0] ?? "#0284c7";

      if (preset.curveGlowOpacity > 0) {
        const glow = createSvgElement(doc, "path");
        glow.setAttribute("class", "fastviz-curve-glow");
        setSvgAttributes(glow, {
          stroke: color,
          "stroke-width": (preset.curveStrokeWidth * 2.8).toFixed(2),
          opacity: preset.curveGlowOpacity.toFixed(2),
          d,
        });
        curveLayer.append(glow);
      }

      const path = createSvgElement(doc, "path");
      path.setAttribute("class", "fastviz-curve");
      setSvgAttributes(path, {
        stroke: color,
        "stroke-width": preset.curveStrokeWidth.toFixed(2),
        d,
      });
      curveLayer.append(path);
    });

    const theme = this.activeTheme();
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
      if (spec?.dashed === true) {
        line.setAttribute("stroke-dasharray", "5 4");
      }
      curveLayer.append(line);

      if (screenLength > 2) {
        const halfWidth = headLen * 0.42;
        const px = -uy;
        const py = ux;
        const bx = ex - ux * headLen;
        const by = ey - uy * headLen;
        const head = createSvgElement(doc, "polygon");
        head.setAttribute("class", "fastviz-vector-head");
        setSvgAttributes(head, {
          points: [
            `${ex.toFixed(2)},${ey.toFixed(2)}`,
            `${(bx + px * halfWidth).toFixed(2)},${(by + py * halfWidth).toFixed(2)}`,
            `${(bx - px * halfWidth).toFixed(2)},${(by - py * halfWidth).toFixed(2)}`,
          ].join(" "),
          fill: color,
        });
        curveLayer.append(head);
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
        curveLayer.append(label);
      }
    });

    const pointsSpec = model.compiled.spec.points ?? [];
    model.pointsData.forEach((pt, index) => {
      if (!pt.valid) return;
      const spec = pointsSpec[index];
      const color = spec?.color ?? preset.curveColors[(index + model.data.length + vectorsSpec.length) % preset.curveColors.length] ?? "#f43f5e";
      const radius = spec?.size ?? 4.5;
      const sx = geometry.mapX(pt.x);
      const sy = geometry.mapY(pt.y);
      if (!Number.isFinite(sx) || !Number.isFinite(sy)) return;

      const halo = createSvgElement(doc, "circle");
      halo.setAttribute("class", "fastviz-point-halo");
      setSvgAttributes(halo, {
        cx: sx.toFixed(2),
        cy: sy.toFixed(2),
        r: (radius + 3).toFixed(2),
        fill: color,
        opacity: "0.24",
      });
      curveLayer.append(halo);

      const dot = createSvgElement(doc, "circle");
      dot.setAttribute("class", "fastviz-point-dot");
      setSvgAttributes(dot, {
        cx: sx.toFixed(2),
        cy: sy.toFixed(2),
        r: radius.toFixed(2),
        fill: color,
        stroke: theme.backgroundColor,
        "stroke-width": "1.6",
      });
      curveLayer.append(dot);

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
        curveLayer.append(label);
      }
    });
  }

  private installInteractions(): void {
    const { stage } = this.options;
    this.resources.listen(stage, "pointerdown", this.handlePointerDown);
    this.resources.listen(stage, "pointermove", this.handlePointerMove);
    this.resources.listen(stage, "pointerup", this.handlePointerEnd);
    this.resources.listen(stage, "pointercancel", this.handlePointerEnd);
    this.resources.listen(stage, "pointerleave", this.handlePointerLeave);
    this.resources.listen(stage, "wheel", this.handleWheel, { passive: false });
    this.resources.listen(stage, "dblclick", this.handleDoubleClick);
    this.resources.listen(stage, "keydown", this.handleKeyDown);
  }

  private readonly handlePointerDown = (event: Event): void => {
    const pointer = event as PointerEvent;
    if (pointer.button !== 0 || this.geometry.current === null) return;
    this.zoomEnabled = true;
    this.clearCrosshair();
    this.drag = {
      pointerId: pointer.pointerId,
      clientX: pointer.clientX,
      clientY: pointer.clientY,
      x: { ...this.options.model.xView },
      y: { ...this.options.model.yView },
    };
    const capture = this.options.stage.setPointerCapture;
    if (typeof capture === "function") {
      try {
        capture.call(this.options.stage, pointer.pointerId);
      } catch {
        // Pointer capture can be unavailable in embedded or synthetic DOMs.
      }
    }
    this.showHint("滚轮缩放已启用 · 双击重置");
  };

  private readonly handlePointerMove = (event: Event): void => {
    const pointer = event as PointerEvent;
    const drag = this.drag;
    const geometry = this.geometry.current;
    if (geometry === null) return;

    if (drag !== null && pointer.pointerId === drag.pointerId) {
      const rect = this.svg.getBoundingClientRect();
      const scaleX = rect.width > 0 ? geometry.width / rect.width : 1;
      const scaleY = rect.height > 0 ? geometry.height / rect.height : 1;
      const dx = (pointer.clientX - drag.clientX) * scaleX;
      const dy = (pointer.clientY - drag.clientY) * scaleY;
      const xDelta = -dx / geometry.plotWidth * rangeSpan(drag.x);
      const yDelta = dy / geometry.plotHeight * rangeSpan(drag.y);
      const nextX = { min: drag.x.min + xDelta, max: drag.x.max + xDelta };
      const nextY = { min: drag.y.min + yDelta, max: drag.y.max + yDelta };
      if (isValidRange(nextX) && isValidRange(nextY)) {
        this.options.model.xView = nextX;
        this.options.model.yView = nextY;
        this.requestRender(true);
      }
      return;
    }

    if (drag === null) {
      this.lastHoverClient = { x: pointer.clientX, y: pointer.clientY };
      this.updateCrosshair(pointer.clientX, pointer.clientY);
    }
  };

  private readonly handlePointerEnd = (event: Event): void => {
    const pointer = event as PointerEvent;
    if (this.drag?.pointerId !== pointer.pointerId) return;
    const release = this.options.stage.releasePointerCapture;
    if (typeof release === "function") {
      try {
        release.call(this.options.stage, pointer.pointerId);
      } catch {
        // Capture may already have been released by the browser.
      }
    }
    this.drag = null;
  };

  private readonly handlePointerLeave = (): void => {
    this.zoomEnabled = false;
    this.lastHoverClient = null;
    this.clearCrosshair();
  };

  private readonly handleWheel = (event: Event): void => {
    const wheel = event as WheelEvent;
    if (!this.zoomEnabled || this.geometry.current === null) return;
    wheel.preventDefault();
    const anchor = this.eventCoordinates(wheel);
    if (anchor === null) return;
    const delta = wheel.deltaY * (wheel.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1);
    const factor = Math.min(4, Math.max(0.25, Math.exp(delta * 0.001)));
    const nextX = this.zoomRange(this.options.model.xView, anchor.x, factor);
    const nextY = this.zoomRange(this.options.model.yView, anchor.y, factor);
    if (isValidRange(nextX) && isValidRange(nextY)) {
      this.options.model.xView = nextX;
      this.options.model.yView = nextY;
      this.requestRender(true);
    }
  };

  private readonly handleDoubleClick = (event: Event): void => {
    event.preventDefault();
    this.resetView();
  };

  private readonly handleKeyDown = (event: Event): void => {
    const keyboard = event as KeyboardEvent;
    const xSpan = rangeSpan(this.options.model.xView);
    const ySpan = rangeSpan(this.options.model.yView);
    switch (keyboard.key) {
      case "ArrowLeft":
        keyboard.preventDefault();
        this.panBy(-0.1 * xSpan, 0);
        break;
      case "ArrowRight":
        keyboard.preventDefault();
        this.panBy(0.1 * xSpan, 0);
        break;
      case "ArrowUp":
        keyboard.preventDefault();
        this.panBy(0, 0.1 * ySpan);
        break;
      case "ArrowDown":
        keyboard.preventDefault();
        this.panBy(0, -0.1 * ySpan);
        break;
      case "+":
      case "=":
        keyboard.preventDefault();
        this.zoomCenter(1 / 1.2);
        break;
      case "-":
        keyboard.preventDefault();
        this.zoomCenter(1.2);
        break;
      case "0":
        keyboard.preventDefault();
        this.resetView();
        break;
      default:
        break;
    }
  };

  private panBy(dx: number, dy: number): void {
    const nextX = { min: this.options.model.xView.min + dx, max: this.options.model.xView.max + dx };
    const nextY = { min: this.options.model.yView.min + dy, max: this.options.model.yView.max + dy };
    if (isValidRange(nextX) && isValidRange(nextY)) {
      this.options.model.xView = nextX;
      this.options.model.yView = nextY;
      this.requestRender(true);
    }
  }

  private updateCrosshair(clientX: number, clientY: number): void {
    const geometry = this.geometry.current;
    const overlay = this.overlayLayer;
    if (geometry === null || overlay === null) return;
    const rect = this.svg.getBoundingClientRect();
    if (!(rect.width > 0) || !(rect.height > 0)) return;
    const scaleX = geometry.width / rect.width;
    const scaleY = geometry.height / rect.height;
    const px = (clientX - rect.left) * scaleX;
    const py = (clientY - rect.top) * scaleY;

    if (px < geometry.left || px > geometry.right || py < geometry.top || py > geometry.bottom) {
      this.clearCrosshair();
      return;
    }

    const xView = this.options.model.xView;
    const yView = this.options.model.yView;
    const cursorX = xView.min + ((px - geometry.left) / geometry.plotWidth) * rangeSpan(xView);
    const cursorY = yView.max - ((py - geometry.top) / geometry.plotHeight) * rangeSpan(yView);

    const snap = this.findNearestSnap(px, py, cursorX, geometry);
    const targetScreenX = snap !== null ? snap.screenX : px;
    const targetScreenY = snap !== null ? snap.screenY : py;
    const displayX = snap !== null ? snap.x : cursorX;
    const displayY = snap !== null ? snap.y : cursorY;

    const doc = this.svg.ownerDocument;
    overlay.replaceChildren();

    const vLine = createSvgElement(doc, "line");
    vLine.setAttribute("class", "fastviz-crosshair");
    setSvgAttributes(vLine, {
      x1: targetScreenX.toFixed(2),
      y1: geometry.top,
      x2: targetScreenX.toFixed(2),
      y2: geometry.bottom,
    });
    const hLine = createSvgElement(doc, "line");
    hLine.setAttribute("class", "fastviz-crosshair");
    setSvgAttributes(hLine, {
      x1: geometry.left,
      y1: targetScreenY.toFixed(2),
      x2: geometry.right,
      y2: targetScreenY.toFixed(2),
    });
    overlay.append(vLine, hLine);

    if (snap !== null) {
      const halo = createSvgElement(doc, "circle");
      halo.setAttribute("class", "fastviz-snap-halo");
      setSvgAttributes(halo, { cx: snap.screenX.toFixed(2), cy: snap.screenY.toFixed(2), r: 7, fill: snap.color });
      const dot = createSvgElement(doc, "circle");
      dot.setAttribute("class", "fastviz-snap-dot");
      setSvgAttributes(dot, { cx: snap.screenX.toFixed(2), cy: snap.screenY.toFixed(2), r: 4.2, fill: snap.color });
      overlay.append(halo, dot);
    }

    if (this.readoutElement !== null && this.readoutText !== null && this.readoutSwatch !== null) {
      const xText = formatReadoutNumber(displayX, rangeSpan(xView));
      const yText = formatReadoutNumber(displayY, rangeSpan(yView));
      this.readoutText.textContent = `(${xText}, ${yText})`;
      if (snap !== null) {
        this.readoutSwatch.style.background = snap.color;
        this.readoutSwatch.hidden = false;
      } else {
        this.readoutSwatch.hidden = true;
      }
      this.readoutElement.hidden = false;
    }
  }

  private findNearestSnap(px: number, py: number, cursorX: number, geometry: Plot2DGeometry): SnapResult | null {
    const model = this.options.model;
    const preset = getPlotStylePreset(this.activeStyle(), this.activeTheme());
    const vars = new Float64Array(1 + model.paramValues.length);
    vars[0] = cursorX;
    for (let p = 0; p < model.paramValues.length; p += 1) {
      vars[p + 1] = model.paramValues[p] ?? 0;
    }
    let best: SnapResult | null = null;
    let bestDist = SNAP_THRESHOLD_PX;

    model.compiled.curves.forEach((compiledCurve, index) => {
      if (model.hiddenCurves.has(index)) return;
      const color = preset.curveColors[index % preset.curveColors.length] ?? preset.curveColors[0] ?? "#0284c7";

      if (compiledCurve.type === "function") {
        const y = compiledCurve.y.evaluate(vars);
        if (!Number.isFinite(y)) return;
        const sy = geometry.mapY(y);
        if (sy < geometry.top - 4 || sy > geometry.bottom + 4) return;
        const dist = Math.abs(sy - py);
        if (dist < bestDist) {
          bestDist = dist;
          best = { curveIndex: index, x: cursorX, y, screenX: px, screenY: sy, color };
        }
        return;
      }

      const sampled = model.data[index];
      if (sampled === undefined) return;
      for (let i = 0; i + 1 < sampled.points.length; i += 2) {
        const cx = sampled.points[i];
        const cy = sampled.points[i + 1];
        if (cx === undefined || cy === undefined || !Number.isFinite(cx) || !Number.isFinite(cy)) continue;
        const sx = geometry.mapX(cx);
        const sy = geometry.mapY(cy);
        const dist = Math.hypot(sx - px, sy - py);
        if (dist < bestDist) {
          bestDist = dist;
          best = { curveIndex: index, x: cx, y: cy, screenX: sx, screenY: sy, color };
        }
      }
    });

    return best;
  }

  private clearCrosshair(): void {
    this.overlayLayer?.replaceChildren();
    if (this.readoutElement !== null) {
      this.readoutElement.hidden = true;
    }
  }

  private eventCoordinates(event: MouseEvent): { x: number; y: number } | null {
    const geometry = this.geometry.current;
    if (geometry === null) return null;
    const rect = this.svg.getBoundingClientRect();
    const scaleX = rect.width > 0 ? geometry.width / rect.width : 1;
    const scaleY = rect.height > 0 ? geometry.height / rect.height : 1;
    const pixelX = (event.clientX - rect.left) * scaleX;
    const pixelY = (event.clientY - rect.top) * scaleY;
    const xRatio = Math.min(1, Math.max(0, (pixelX - geometry.left) / geometry.plotWidth));
    const yRatio = Math.min(1, Math.max(0, (pixelY - geometry.top) / geometry.plotHeight));
    const xView = this.options.model.xView;
    const yView = this.options.model.yView;
    return {
      x: xView.min + xRatio * rangeSpan(xView),
      y: yView.max - yRatio * rangeSpan(yView),
    };
  }

  private zoomRange(range: Range, anchor: number, factor: number): Range {
    const currentSpan = rangeSpan(range);
    const nextSpan = Math.min(MAX_VIEW_SPAN, Math.max(MIN_VIEW_SPAN, currentSpan * factor));
    const scale = nextSpan / currentSpan;
    return {
      min: anchor - (anchor - range.min) * scale,
      max: anchor + (range.max - anchor) * scale,
    };
  }

  private showHint(message: string): void {
    const hint = this.options.stage.querySelector<HTMLDivElement>(".fastviz-hint");
    if (hint === null) return;
    if (this.hintTimer !== null) this.resources.clearTimeout(this.hintTimer);
    if (this.fadeTimer !== null) this.resources.clearTimeout(this.fadeTimer);
    hint.textContent = message;
    hint.hidden = false;
    hint.classList.add("fastviz-hint-visible");
    this.hintTimer = this.resources.timeout(() => {
      this.hintTimer = null;
      hint.classList.remove("fastviz-hint-visible");
      this.fadeTimer = this.resources.timeout(() => {
        this.fadeTimer = null;
        hint.hidden = true;
      }, 250);
    }, 3000);
  }
}
