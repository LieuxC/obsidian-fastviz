import { FastVizError } from "../../core/errors";
import type { FrameScheduler, Renderable } from "../../core/runtime/frameScheduler";
import type { Plot2DModel } from "../../core/runtime/plotModel";
import { samplePlot2D } from "../../core/runtime/plotModel";
import { ResourceBag } from "../../core/runtime/resourceBag";
import type { Range } from "../../core/types";
import { drawAxes, type Plot2DGeometry } from "./axes2d";
import { createSvgElement } from "./svgUtil";

const CURVE_COLORS = ["#4C78A8", "#F58518", "#54A24B", "#E45756", "#72B7B2", "#B279A2", "#EECA3B", "#9D755D"] as const;
const MIN_VIEW_SPAN = 1e-12;
const MAX_VIEW_SPAN = 1e12;

interface DragState {
  pointerId: number;
  clientX: number;
  clientY: number;
  x: Range;
  y: Range;
}

export interface Plot2DViewOptions {
  model: Plot2DModel;
  stage: HTMLDivElement;
  staticLayer: HTMLDivElement;
  scheduler: FrameScheduler;
  clipId: string;
}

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

export class Plot2DView implements Renderable {
  private readonly resources = new ResourceBag();
  private readonly svg: SVGSVGElement;
  private readonly geometry: { current: Plot2DGeometry | null } = { current: null };
  private drag: DragState | null = null;
  private zoomEnabled = false;
  private pendingSample = false;
  private hintTimer: number | null = null;
  private disposed = false;

  constructor(private readonly options: Plot2DViewOptions) {
    const doc = options.stage.ownerDocument;
    this.svg = createSvgElement(doc, "svg");
    this.svg.classList.add("fastviz-plot2d-svg");
    this.svg.setAttribute("role", "img");
    this.svg.setAttribute("aria-label", options.stage.getAttribute("aria-label") ?? "2D 函数图");
    options.staticLayer.replaceChildren(this.svg);
    this.installInteractions();
    this.renderSvg();
    this.showHint("点击图表后可滚轮缩放");

    const ResizeObserverType = doc.defaultView?.ResizeObserver;
    if (ResizeObserverType !== undefined) {
      const observer = new ResizeObserverType(() => this.requestRender(true));
      observer.observe(options.stage);
      this.resources.observe(observer);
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
    }
    this.renderSvg();
  }

  resetView(): void {
    this.options.model.xView = { ...this.options.model.initialView.x };
    this.options.model.yView = { ...this.options.model.initialView.y };
    this.requestRender(true);
  }

  setParamValues(values: number[]): void {
    if (values.length !== this.options.model.compiled.paramNames.length || values.some((value) => !Number.isFinite(value))) {
      throw new FastVizError("CONFIG_INVALID", "参数值必须是有限数且与参数数量一致。");
    }
    this.options.model.paramValues = [...values];
    this.requestRender(true);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.options.scheduler.cancel(this);
    if (this.hintTimer !== null) {
      this.resources.clearTimeout(this.hintTimer);
      this.hintTimer = null;
    }
    this.resources.dispose();
    this.drag = null;
    this.svg.remove();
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
    const { geometry, curveLayer } = drawAxes(this.svg, {
      width,
      height,
      x: model.xView,
      y: model.yView,
      clipId: this.options.clipId,
    });
    this.geometry.current = geometry;
    model.data.forEach((curve, index) => {
      const path = createSvgElement(this.svg.ownerDocument, "path");
      path.setAttribute("class", "fastviz-curve");
      path.setAttribute("stroke", CURVE_COLORS[index % CURVE_COLORS.length] ?? CURVE_COLORS[0]);
      path.setAttribute("d", pathFromPoints(curve.points, geometry));
      curveLayer.append(path);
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
  }

  private readonly handlePointerDown = (event: Event): void => {
    const pointer = event as PointerEvent;
    if (pointer.button !== 0 || this.geometry.current === null) return;
    this.zoomEnabled = true;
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
    this.showHint("滚轮缩放已启用");
  };

  private readonly handlePointerMove = (event: Event): void => {
    const pointer = event as PointerEvent;
    const drag = this.drag;
    const geometry = this.geometry.current;
    if (drag === null || geometry === null || pointer.pointerId !== drag.pointerId) return;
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
    if (this.drag === null) this.showHint("点击图表后可滚轮缩放");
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
    hint.textContent = message;
    hint.hidden = false;
    hint.classList.add("fastviz-hint-visible");
    this.hintTimer = this.resources.timeout(() => {
      hint.classList.remove("fastviz-hint-visible");
      hint.hidden = true;
      this.hintTimer = null;
    }, 3000);
  }
}
