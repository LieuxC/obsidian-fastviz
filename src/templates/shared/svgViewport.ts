import { getUiStrings } from "../../core/i18n";
import type { Diagnostics } from "../../core/runtime/diagnostics";
import type { FrameScheduler, Renderable } from "../../core/runtime/frameScheduler";
import { ResourceBag } from "../../core/runtime/resourceBag";
import type { VisibilityManager } from "../../core/runtime/visibility";
import { applyCssProps, clientToSvgPoint, type SvgViewBox } from "../../render/svg/svgUtil";

export interface SvgNaturalBox {
  x?: number;
  y?: number;
  width: number;
  height: number;
  padding?: number;
}

export interface SvgViewportOptions {
  stage: HTMLDivElement;
  staticLayer: HTMLDivElement;
  explicitHeight?: number;
  minHeight?: number;
  maxHeight?: number;
  scheduler?: FrameScheduler;
  visibility?: VisibilityManager;
  diagnostics?: Diagnostics;
  isMobile?: boolean;
  showZoomHud?: boolean;
  /** When true, the caller feeds container widths via handleContainerWidth() instead of registering a duplicate ResizeObserver. */
  externalWidthObserver?: boolean;
}

interface DesktopDragState {
  pointerId: number;
  startX: number;
  startY: number;
  startBox: SvgViewBox;
  moved: boolean;
}

type TouchGestureState =
  | {
    mode: "single";
    pointerId: number;
    startX: number;
    startY: number;
    startBox: SvgViewBox;
    moved: boolean;
  }
  | {
    mode: "pinch";
    startDist: number;
    startAnchorLogical: { x: number; y: number };
    startBox: SvgViewBox;
  };

const DEFAULT_MIN_HEIGHT = 180;
const DEFAULT_MAX_HEIGHT = 560;
const DEFAULT_PADDING = 8;
const DRAG_THRESHOLD_PX = 5;
const MIN_ZOOM_SCALE = 0.2;
const MAX_ZOOM_SCALE = 6;
const WHEEL_ZOOM_STEP = 1.15;
const HUD_ZOOM_STEP = 1.25;

function ownerResizeObserver(win: Window | null): typeof ResizeObserver | null {
  if (win === null) return null;
  return (win as Window & { ResizeObserver?: typeof ResizeObserver }).ResizeObserver ?? null;
}

function formatNumber(n: number): string {
  const rounded = Math.round(n * 100) / 100;
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

function formatViewBox(box: SvgViewBox): string {
  return `${formatNumber(box.x)} ${formatNumber(box.y)} ${formatNumber(box.width)} ${formatNumber(box.height)}`;
}

export class SvgViewportController implements Renderable {
  private readonly stage: HTMLDivElement;
  private readonly staticLayer: HTMLDivElement;
  private readonly resources: ResourceBag;
  private readonly minHeight: number;
  private readonly maxHeight: number;
  private readonly isMobile: boolean;
  private hudBar: HTMLDivElement | null = null;
  private hud: HTMLDivElement | null = null;
  private svg: SVGSVGElement | null = null;
  private baseBox: SvgViewBox | null = null;
  private cameraBox: SvgViewBox | null = null;
  private lastMeasuredWidth = -1;
  private zoomEnabled = false;
  private touchActive = false;
  private suppressNextClick = false;
  private desktopDrag: DesktopDragState | null = null;
  private readonly activeTouches = new Map<number, { x: number; y: number }>();
  private touchGesture: TouchGestureState | null = null;
  private viewBoxDirty = false;
  private resizeRafId: number | null = null;
  private pendingResizeWidth: number | null = null;
  private disposed = false;

  constructor(private readonly options: SvgViewportOptions) {
    this.stage = options.stage;
    this.staticLayer = options.staticLayer;
    this.resources = new ResourceBag(options.diagnostics);
    this.minHeight = Math.max(80, options.minHeight ?? DEFAULT_MIN_HEIGHT);
    this.maxHeight = Math.max(this.minHeight, options.maxHeight ?? DEFAULT_MAX_HEIGHT);
    this.isMobile = options.isMobile === true;

    const initialProps: Record<string, string> = {};
    if (options.explicitHeight !== undefined) {
      initialProps["--fv-stage-height"] = `${options.explicitHeight}px`;
    }
    if (options.minHeight !== undefined) {
      initialProps["--fv-stage-min-height"] = `${options.minHeight}px`;
    }
    if (Object.keys(initialProps).length > 0) {
      applyCssProps(this.stage, initialProps);
    }

    if (this.isMobile) {
      this.stage.classList.add("is-mobile-guard");
    }

    if (options.showZoomHud !== false) {
      this.buildHud();
    }

    this.bindEvents();
    this.bindObservers();
  }

  attachSvg(
    svg: SVGSVGElement,
    naturalBox: SvgNaturalBox,
    preserveCamera = false,
  ): void {
    if (this.disposed) return;

    const pad = naturalBox.padding ?? DEFAULT_PADDING;
    const rawX = Number.isFinite(naturalBox.x) ? (naturalBox.x as number) : 0;
    const rawY = Number.isFinite(naturalBox.y) ? (naturalBox.y as number) : 0;
    const rawW = Math.max(1, Number.isFinite(naturalBox.width) ? naturalBox.width : 1);
    const rawH = Math.max(1, Number.isFinite(naturalBox.height) ? naturalBox.height : 1);
    const nextBase: SvgViewBox = {
      x: rawX - pad,
      y: rawY - pad,
      width: rawW + pad * 2,
      height: rawH + pad * 2,
    };

    svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
    applyCssProps(svg, { width: "100%", height: "100%" });

    if (svg.parentElement !== this.staticLayer) {
      this.staticLayer.replaceChildren(svg);
    }

    this.svg = svg;
    this.baseBox = nextBase;
    if (!preserveCamera || this.cameraBox === null) {
      this.cameraBox = { ...nextBase };
    }

    this.applyViewBoxImmediate();
    this.syncStageHeight();
  }

  reset(): void {
    if (this.disposed || this.baseBox === null) return;
    this.cameraBox = { ...this.baseBox };
    this.applyViewBoxImmediate();
  }

  zoomBy(factor: number, anchor?: { x: number; y: number }): void {
    if (
      this.disposed
      || this.svg === null
      || this.baseBox === null
      || this.cameraBox === null
      || !Number.isFinite(factor)
      || factor <= 0
    ) {
      return;
    }

    const cur = this.cameraBox;
    const minW = this.baseBox.width / MAX_ZOOM_SCALE;
    const maxW = this.baseBox.width / MIN_ZOOM_SCALE;
    const targetW = cur.width / factor;
    const nextW = Math.min(maxW, Math.max(minW, targetW));
    const scaleRatio = nextW / cur.width;
    const nextH = cur.height * scaleRatio;

    const ax = anchor !== undefined && Number.isFinite(anchor.x) ? anchor.x : cur.x + cur.width * 0.5;
    const ay = anchor !== undefined && Number.isFinite(anchor.y) ? anchor.y : cur.y + cur.height * 0.5;
    const nextX = ax - (ax - cur.x) * scaleRatio;
    const nextY = ay - (ay - cur.y) * scaleRatio;

    this.cameraBox = { x: nextX, y: nextY, width: nextW, height: nextH };
    this.scheduleViewBox();
  }

  getCameraBox(): SvgViewBox | null {
    return this.cameraBox === null ? null : { ...this.cameraBox };
  }

  getBaseBox(): SvgViewBox | null {
    return this.baseBox === null ? null : { ...this.baseBox };
  }

  isTouchActive(): boolean {
    return this.touchActive;
  }

  clientToLogical(clientX: number, clientY: number): { x: number; y: number } | null {
    if (this.svg === null || this.cameraBox === null) return null;
    return clientToSvgPoint(this.svg, this.cameraBox, clientX, clientY);
  }

  handleContainerWidth(width: number): void {
    if (this.disposed || this.options.explicitHeight !== undefined) return;
    const rounded = Math.round(width);
    if (!(rounded > 0) || rounded === this.lastMeasuredWidth) return;
    this.syncStageHeight(rounded);
  }

  renderFrame(): void {
    if (this.disposed || !this.viewBoxDirty) return;
    this.flushViewBox();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const win = this.stage.ownerDocument?.defaultView ?? null;
    if (this.resizeRafId !== null && win !== null && typeof win.cancelAnimationFrame === "function") {
      win.cancelAnimationFrame(this.resizeRafId);
    }
    this.resizeRafId = null;
    this.pendingResizeWidth = null;
    this.options.scheduler?.cancel(this);
    this.activeTouches.clear();
    this.desktopDrag = null;
    this.touchGesture = null;
    this.stage.classList.remove("is-panning", "is-touch-active", "is-mobile-guard");
    this.hudBar?.remove();
    this.hudBar = null;
    this.hud?.remove();
    this.hud = null;
    this.svg = null;
    this.resources.dispose();
  }

  private buildHud(): void {
    const hudStrings = getUiStrings().hud;
    const bar = this.stage.createDiv({ cls: "fv-viewport-bar" });
    bar.createDiv({ cls: "fv-viewport-status" });
    const hud = bar.createDiv({ cls: "fv-viewport-hud" });
    const zoomInBtn = hud.createEl("button", {
      cls: "fastviz-hud-btn fv-viewport-zoom-in",
      text: "+",
      title: hudStrings.zoomIn,
      attr: { type: "button", "aria-label": hudStrings.zoomIn },
    });
    const zoomOutBtn = hud.createEl("button", {
      cls: "fastviz-hud-btn fv-viewport-zoom-out",
      text: "−",
      title: hudStrings.zoomOut,
      attr: { type: "button", "aria-label": hudStrings.zoomOut },
    });

    const swallow = (event: Event): void => {
      event.stopPropagation();
    };
    this.resources.listen(bar, "pointerdown", swallow);
    this.resources.listen(bar, "dblclick", swallow);
    this.resources.listen(zoomInBtn, "click", (event) => {
      event.stopPropagation();
      this.zoomBy(HUD_ZOOM_STEP);
    });
    this.resources.listen(zoomOutBtn, "click", (event) => {
      event.stopPropagation();
      this.zoomBy(1 / HUD_ZOOM_STEP);
    });
    this.hudBar = bar;
    this.hud = hud;
  }

  private isInsideHud(target: EventTarget | null): boolean {
    const container = this.hudBar ?? this.hud;
    if (container === null || target === null) return false;
    if (typeof container.contains === "function") {
      return container.contains(target as Node);
    }
    return false;
  }

  private setTouchActive(active: boolean): void {
    if (this.touchActive === active) return;
    this.touchActive = active;
    if (active) {
      this.stage.classList.remove("is-mobile-guard");
      this.stage.classList.add("is-touch-active");
    } else {
      this.stage.classList.remove("is-touch-active");
      if (this.isMobile) {
        this.stage.classList.add("is-mobile-guard");
      }
    }
  }

  private bindEvents(): void {
    this.resources.listen(
      this.stage,
      "click",
      (event) => {
        if (this.suppressNextClick) {
          this.suppressNextClick = false;
          event.preventDefault();
          event.stopPropagation();
          if (typeof event.stopImmediatePropagation === "function") {
            event.stopImmediatePropagation();
          }
          return;
        }
        if (!this.isInsideHud(event.target)) {
          this.zoomEnabled = true;
        }
      },
      { capture: true },
    );

    this.resources.listen(this.stage, "pointerdown", ((event: PointerEvent) => {
      if (this.disposed || this.svg === null || this.cameraBox === null) return;
      if (this.isInsideHud(event.target)) return;
      this.suppressNextClick = false;

      if (event.pointerType === "touch") {
        this.onTouchDown(event);
        return;
      }

      if (event.button !== undefined && event.button !== 0) return;
      this.zoomEnabled = true;
      this.desktopDrag = {
        pointerId: event.pointerId ?? 1,
        startX: event.clientX,
        startY: event.clientY,
        startBox: { ...this.cameraBox },
        moved: false,
      };
    }) as EventListener);

    this.resources.listen(this.stage, "pointermove", ((event: PointerEvent) => {
      if (this.disposed || this.svg === null) return;
      if (event.pointerType === "touch") {
        this.onTouchMove(event);
        return;
      }
      this.onDesktopMove(event);
    }) as EventListener);

    const endPointer = ((event: PointerEvent) => {
      if (event.pointerType === "touch") {
        this.onTouchEnd(event);
        return;
      }
      this.onDesktopEnd(event);
    }) as EventListener;

    this.resources.listen(this.stage, "pointerup", endPointer);
    this.resources.listen(this.stage, "pointercancel", endPointer);

    this.resources.listen(this.stage, "pointerleave", () => {
      this.zoomEnabled = false;
    });

    this.resources.listen(
      this.stage,
      "wheel",
      ((event: WheelEvent) => {
        if (!this.zoomEnabled || this.svg === null || this.cameraBox === null) return;
        event.preventDefault();
        const factor = event.deltaY < 0 ? WHEEL_ZOOM_STEP : 1 / WHEEL_ZOOM_STEP;
        const anchor = clientToSvgPoint(this.svg, this.cameraBox, event.clientX, event.clientY) ?? undefined;
        this.zoomBy(factor, anchor);
      }) as EventListener,
      { passive: false },
    );

    this.resources.listen(this.stage, "dblclick", ((event: MouseEvent) => {
      if (this.isInsideHud(event.target)) return;
      event.preventDefault();
      this.reset();
    }) as EventListener);

    this.resources.listen(this.stage, "focusin", () => {
      this.zoomEnabled = true;
    });
    this.resources.listen(this.stage, "keydown", ((event: KeyboardEvent) => {
      if (event.key === "Escape") {
        this.zoomEnabled = false;
        this.setTouchActive(false);
      }
    }) as EventListener);

    const doc = this.stage.ownerDocument;
    if (doc !== null && typeof doc.addEventListener === "function") {
      this.resources.listen(doc, "pointerdown", ((event: PointerEvent) => {
        if (!this.touchActive) return;
        const target = event.target as Node | null;
        if (target !== null && typeof this.stage.contains === "function" && this.stage.contains(target)) {
          return;
        }
        this.setTouchActive(false);
      }) as EventListener);
    }
  }

  private bindObservers(): void {
    if (this.options.visibility !== undefined) {
      this.resources.add(this.options.visibility.observe(this.stage, (visible) => {
        if (!visible) {
          this.zoomEnabled = false;
          this.setTouchActive(false);
        }
      }));
    }

    if (this.options.externalWidthObserver === true) return;

    const win = this.stage.ownerDocument?.defaultView ?? null;
    const Observer = ownerResizeObserver(win);
    if (Observer !== null) {
      const target = this.stage.parentElement ?? this.stage;
      const observer = new Observer((entries) => {
        if (this.disposed || this.options.explicitHeight !== undefined) return;
        const entry = entries[0];
        const boxSize = entry?.contentBoxSize;
        const entryWidth = boxSize !== undefined && boxSize.length > 0 && boxSize[0] !== undefined && boxSize[0].inlineSize > 0
          ? boxSize[0].inlineSize
          : entry?.contentRect?.width;
        const rawWidth = entryWidth !== undefined && entryWidth > 0 ? entryWidth : this.stage.clientWidth;
        const rounded = Math.round(rawWidth);
        if (!(rounded > 0) || rounded === this.lastMeasuredWidth) return;
        this.pendingResizeWidth = rounded;
        if (this.resizeRafId !== null) return;
        if (win !== null && typeof win.requestAnimationFrame === "function") {
          this.resizeRafId = win.requestAnimationFrame(() => {
            this.resizeRafId = null;
            const nextWidth = this.pendingResizeWidth;
            this.pendingResizeWidth = null;
            if (!this.disposed && nextWidth !== null && nextWidth > 0 && nextWidth !== this.lastMeasuredWidth) {
              this.syncStageHeight(nextWidth);
            }
          });
        } else {
          this.pendingResizeWidth = null;
          this.syncStageHeight(rounded);
        }
      });
      observer.observe(target);
      this.resources.observe(observer);
    }
  }

  private onDesktopMove(event: PointerEvent): void {
    const drag = this.desktopDrag;
    const pointerId = event.pointerId ?? 1;
    if (drag === null || drag.pointerId !== pointerId || this.svg === null) return;

    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (!drag.moved) {
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
      drag.moved = true;
      this.stage.classList.add("is-panning");
      this.safeCapturePointer(pointerId);
    }

    this.applyPan(drag.startBox, dx, dy);
  }

  private onDesktopEnd(event: PointerEvent): void {
    const drag = this.desktopDrag;
    const pointerId = event.pointerId ?? 1;
    if (drag === null || drag.pointerId !== pointerId) return;
    this.desktopDrag = null;
    if (drag.moved) {
      this.safeReleasePointer(pointerId);
      this.stage.classList.remove("is-panning");
      if (event.type === "pointerup") {
        this.suppressNextClick = true;
      }
    }
  }

  private onTouchDown(event: PointerEvent): void {
    if (this.svg === null || this.cameraBox === null) return;
    const pointerId = event.pointerId ?? 1;
    this.activeTouches.set(pointerId, { x: event.clientX, y: event.clientY });

    if (this.activeTouches.size >= 2) {
      const pair = this.firstTwoTouches();
      if (pair === null) return;
      const [p1, p2] = pair;
      const startDist = Math.max(1, Math.hypot(p2.x - p1.x, p2.y - p1.y));
      const midX = (p1.x + p2.x) * 0.5;
      const midY = (p1.y + p2.y) * 0.5;
      const anchor = clientToSvgPoint(this.svg, this.cameraBox, midX, midY) ?? {
        x: this.cameraBox.x + this.cameraBox.width * 0.5,
        y: this.cameraBox.y + this.cameraBox.height * 0.5,
      };
      this.touchGesture = {
        mode: "pinch",
        startDist,
        startAnchorLogical: anchor,
        startBox: { ...this.cameraBox },
      };
      this.stage.classList.add("is-panning");
      return;
    }

    this.touchGesture = {
      mode: "single",
      pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startBox: { ...this.cameraBox },
      moved: false,
    };
  }

  private onTouchMove(event: PointerEvent): void {
    const pointerId = event.pointerId ?? 1;
    if (!this.activeTouches.has(pointerId) || this.svg === null) return;
    this.activeTouches.set(pointerId, { x: event.clientX, y: event.clientY });

    if (this.touchGesture?.mode === "pinch" && this.activeTouches.size >= 2 && this.baseBox !== null) {
      const pair = this.firstTwoTouches();
      if (pair === null) return;
      const [p1, p2] = pair;
      const dist = Math.max(1, Math.hypot(p2.x - p1.x, p2.y - p1.y));
      const midX = (p1.x + p2.x) * 0.5;
      const midY = (p1.y + p2.y) * 0.5;
      const pinchRatio = dist / this.touchGesture.startDist;

      const minW = this.baseBox.width / MAX_ZOOM_SCALE;
      const maxW = this.baseBox.width / MIN_ZOOM_SCALE;
      const nextW = Math.min(maxW, Math.max(minW, this.touchGesture.startBox.width / pinchRatio));
      const scaleRatio = nextW / this.touchGesture.startBox.width;
      const nextH = this.touchGesture.startBox.height * scaleRatio;

      const rect = this.svg.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const nextScale = Math.min(rect.width / nextW, rect.height / nextH);
        if (nextScale > 0) {
          const renderedW = nextW * nextScale;
          const renderedH = nextH * nextScale;
          const offsetX = rect.left + (rect.width - renderedW) * 0.5;
          const offsetY = rect.top + (rect.height - renderedH) * 0.5;
          const nextX = this.touchGesture.startAnchorLogical.x - (midX - offsetX) / nextScale;
          const nextY = this.touchGesture.startAnchorLogical.y - (midY - offsetY) / nextScale;
          this.cameraBox = { x: nextX, y: nextY, width: nextW, height: nextH };
          this.scheduleViewBox();
        }
      }
      return;
    }

    if (this.touchGesture?.mode === "single" && this.touchGesture.pointerId === pointerId) {
      const dx = event.clientX - this.touchGesture.startX;
      const dy = event.clientY - this.touchGesture.startY;
      if (!this.touchGesture.moved && Math.hypot(dx, dy) >= DRAG_THRESHOLD_PX) {
        this.touchGesture.moved = true;
      }
      if (this.touchActive && this.touchGesture.moved) {
        this.stage.classList.add("is-panning");
        this.applyPan(this.touchGesture.startBox, dx, dy);
      }
    }
  }

  private onTouchEnd(event: PointerEvent): void {
    const pointerId = event.pointerId ?? 1;
    this.activeTouches.delete(pointerId);

    if (this.touchGesture?.mode === "pinch") {
      if (this.activeTouches.size < 2) {
        this.stage.classList.remove("is-panning");
        this.suppressNextClick = true;
        this.touchGesture = null;
      }
      return;
    }

    if (this.touchGesture?.mode === "single" && this.touchGesture.pointerId === pointerId) {
      const wasMoved = this.touchGesture.moved;
      this.touchGesture = null;
      this.stage.classList.remove("is-panning");
      if (wasMoved && this.touchActive) {
        this.suppressNextClick = true;
      } else if (!wasMoved && !this.touchActive && event.type === "pointerup") {
        this.setTouchActive(true);
      }
    }
  }

  private firstTwoTouches(): [{ x: number; y: number }, { x: number; y: number }] | null {
    const values = [...this.activeTouches.values()];
    const first = values[0];
    const second = values[1];
    if (first === undefined || second === undefined) return null;
    return [first, second];
  }

  private applyPan(startBox: SvgViewBox, dx: number, dy: number): void {
    if (this.svg === null) return;
    const rect = this.svg.getBoundingClientRect();
    if (!(rect.width > 0) || !(rect.height > 0)) return;
    const unitsPerPx = Math.max(startBox.width / rect.width, startBox.height / rect.height);
    this.cameraBox = {
      ...startBox,
      x: startBox.x - dx * unitsPerPx,
      y: startBox.y - dy * unitsPerPx,
    };
    this.scheduleViewBox();
  }

  private syncStageHeight(measuredWidth?: number): void {
    if (this.disposed) return;
    if (this.options.explicitHeight !== undefined) {
      applyCssProps(this.stage, { "--fv-stage-height": `${this.options.explicitHeight}px` });
      return;
    }
    if (this.baseBox === null) return;
    const fallbackWidth = this.isMobile ? 340 : 640;
    const rawWidth = measuredWidth !== undefined && measuredWidth > 0
      ? measuredWidth
      : (this.stage.clientWidth || this.stage.parentElement?.clientWidth || fallbackWidth);
    const width = Math.max(1, Math.round(rawWidth));
    this.lastMeasuredWidth = width;
    const aspectHeight = Math.round((width * this.baseBox.height) / Math.max(1, this.baseBox.width));
    const clamped = Math.min(this.maxHeight, Math.max(this.minHeight, aspectHeight));
    applyCssProps(this.stage, { "--fv-stage-height": `${clamped}px` });
  }

  private scheduleViewBox(): void {
    this.viewBoxDirty = true;
    if (this.options.scheduler !== undefined) {
      this.options.scheduler.request(this);
    } else {
      this.flushViewBox();
    }
  }

  private applyViewBoxImmediate(): void {
    this.options.scheduler?.cancel(this);
    this.viewBoxDirty = false;
    if (this.svg !== null && this.cameraBox !== null) {
      this.svg.setAttribute("viewBox", formatViewBox(this.cameraBox));
    }
  }

  private flushViewBox(): void {
    this.viewBoxDirty = false;
    if (this.svg !== null && this.cameraBox !== null) {
      this.svg.setAttribute("viewBox", formatViewBox(this.cameraBox));
    }
  }

  private safeCapturePointer(pointerId: number): void {
    try {
      if (typeof this.stage.setPointerCapture === "function") {
        this.stage.setPointerCapture(pointerId);
      }
    } catch {
      // Synthetic or embedded DOM environments may reject pointer capture.
    }
  }

  private safeReleasePointer(pointerId: number): void {
    try {
      if (typeof this.stage.releasePointerCapture === "function") {
        this.stage.releasePointerCapture(pointerId);
      }
    } catch {
      // Pointer capture may already have been released.
    }
  }
}
