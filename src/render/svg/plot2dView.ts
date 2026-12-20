import { FastVizError } from "../../core/errors";
import { getUiStrings } from "../../core/i18n";
import type { Diagnostics } from "../../core/runtime/diagnostics";
import type { FrameScheduler, Renderable } from "../../core/runtime/frameScheduler";
import {
  buildPlot2DReadouts,
  resamplePlot2D,
  resolvePlot2DStyle,
  type Plot2DModel,
} from "../../core/runtime/plotModel";
import { ResourceBag } from "../../core/runtime/resourceBag";
import type { VisibilityManager } from "../../core/runtime/visibility";
import { LIMITS } from "../../core/sampling/limits";
import type { PlotStyle, Range, ThemeInfo, ThemeSource } from "../../core/types";
import { getPlotStylePreset } from "../styles";
import { updateReadoutBar } from "../ui/container";
import { ensurePlot2DLayers, updateAxes, type Plot2DGeometry, type Plot2DSvgLayers } from "./axes2d";
import {
  CurvePathPool,
  renderFills,
  renderPoints,
  renderRiemann,
  renderVectorField,
  renderVectors,
} from "./plot2dPrimitives";
import {
  clientToData,
  clientToPlotRatios,
  isValidRange,
  MAX_VIEW_SPAN,
  MIN_VIEW_SPAN,
  Plot2DHud,
  rangeSpan,
  zoomRange,
} from "./plot2dSnap";
import { createSvgElement } from "./svgUtil";

const TAP_SLOP_PX = 10;

interface DragState {
  pointerId: number;
  clientX: number;
  clientY: number;
  x: Range;
  y: Range;
  moved: boolean;
  isTouch: boolean;
}

interface PinchState {
  initialSpan: number;
  xView: Range;
  yView: Range;
  anchorX: number;
  anchorY: number;
}

interface TapCandidate {
  pointerId: number;
  clientX: number;
  clientY: number;
  moved: boolean;
}

export interface Plot2DViewOptions {
  model: Plot2DModel;
  root?: HTMLDivElement;
  stage: HTMLDivElement;
  staticLayer: HTMLDivElement;
  badge?: HTMLSpanElement;
  readoutBar?: HTMLDivElement;
  scheduler: FrameScheduler;
  clipId: string;
  diagnostics?: Diagnostics;
  theme?: ThemeSource;
  defaultStyle?: () => PlotStyle;
  showDiagnosticsBadge?: () => boolean;
  isMobile?: boolean;
  visibility?: VisibilityManager;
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

type ResampleMode = "none" | "view" | "params";

export class Plot2DView implements Renderable {
  private readonly resources: ResourceBag;
  private readonly svg: SVGSVGElement;
  private readonly layers: Plot2DSvgLayers;
  private readonly fillsGroup: SVGGElement;
  private readonly riemannGroup: SVGGElement;
  private readonly vectorFieldGroup: SVGGElement;
  private readonly curvesGroup: SVGGElement;
  private readonly vectorsGroup: SVGGElement;
  private readonly pointsGroup: SVGGElement;
  private readonly curvePool = new CurvePathPool();
  private readonly hud: Plot2DHud;
  private readonly geometry: { current: Plot2DGeometry | null } = { current: null };
  private readonly activePointers = new Map<number, { x: number; y: number }>();
  private drag: DragState | null = null;
  private pinch: PinchState | null = null;
  private tapCandidate: TapCandidate | null = null;
  private touchActive = false;
  private zoomEnabled = false;
  private pendingResample: ResampleMode = "none";
  private lastHoverClient: { x: number; y: number } | null = null;
  private lastWidth = 0;
  private disposed = false;

  constructor(private readonly options: Plot2DViewOptions) {
    this.resources = new ResourceBag(options.diagnostics);
    const doc = options.stage.ownerDocument;
    try {
      this.svg = createSvgElement(doc, "svg");
      this.svg.classList.add("fastviz-plot2d-svg");
      this.svg.setAttribute("role", "img");
      this.svg.setAttribute("aria-label", options.stage.getAttribute("aria-label") ?? getUiStrings().chartNames.plot);
      options.staticLayer.replaceChildren(this.svg);

      this.layers = ensurePlot2DLayers(this.svg, options.clipId);
      this.fillsGroup = createSvgElement(doc, "g");
      this.riemannGroup = createSvgElement(doc, "g");
      this.vectorFieldGroup = createSvgElement(doc, "g");
      this.curvesGroup = createSvgElement(doc, "g");
      this.vectorsGroup = createSvgElement(doc, "g");
      this.pointsGroup = createSvgElement(doc, "g");
      this.layers.curveLayer.append(
        this.fillsGroup,
        this.riemannGroup,
        this.vectorFieldGroup,
        this.curvesGroup,
        this.vectorsGroup,
        this.pointsGroup,
      );

      if (options.isMobile === true) options.stage.classList.add("is-mobile-guard");
      this.syncStyleDataset();
      this.hud = new Plot2DHud({
        stage: options.stage,
        model: options.model,
        resources: this.resources,
        getPreset: () => getPlotStylePreset(this.activeStyle(), this.activeTheme()),
        onZoomCenter: (factor) => this.zoomCenter(factor),
        onLegendToggle: () => this.requestRender("none"),
        onSeedModeChange: (enabled) => {
          if (enabled && this.options.isMobile === true) this.setTouchActive(true);
        },
      });
      this.installInteractions();
      if (options.theme !== undefined) {
        this.resources.add(options.theme.subscribe(() => {
          this.hud.rebuildLegend();
          this.requestRender("none");
        }));
      }
      if (options.isMobile === true && options.visibility !== undefined) {
        this.resources.add(options.visibility.observe(options.stage, (visible) => {
          if (!visible) this.setTouchActive(false);
        }));
      }
      this.syncBadge();
      this.renderSvg();
      this.hud.rebuildLegend();
      if (options.readoutBar !== undefined) {
        updateReadoutBar(options.readoutBar, buildPlot2DReadouts(options.model));
      }
      const firstWarning = options.model.compiled.warnings?.[0];
      if (firstWarning !== undefined) {
        const hudStrings = getUiStrings().hud;
        const msg = firstWarning.interpretedAs === "reference"
          ? hudStrings.fillBoundAmbiguousRef(firstWarning.field, firstWarning.value, firstWarning.curveExpr ?? "")
          : hudStrings.fillBoundAmbiguousConstant(firstWarning.field, firstWarning.value);
        this.hud.showHint(msg);
      } else {
        this.hud.showHint(getUiStrings().hud.hint2dDefault);
      }

      const ResizeObserverType = doc.defaultView?.ResizeObserver;
      if (ResizeObserverType !== undefined) {
        const observer = new ResizeObserverType(() => {
          if (this.measureWidth() === this.lastWidth) return;
          this.requestRender("none");
        });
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
    if (this.pendingResample !== "none") {
      const mode = this.pendingResample;
      this.pendingResample = "none";
      resamplePlot2D(this.options.model, mode);
      if (mode === "params" && this.options.readoutBar !== undefined) {
        updateReadoutBar(this.options.readoutBar, buildPlot2DReadouts(this.options.model));
      }
    }
    this.renderSvg();
    if (this.lastHoverClient !== null && this.drag === null && this.pinch === null) {
      this.hud.updateCrosshairAtClient(
        this.svg,
        this.layers.overlayLayer,
        this.geometry.current,
        this.lastHoverClient.x,
        this.lastHoverClient.y,
      );
    }
  }

  resetView(): void {
    this.options.model.xView = { ...this.options.model.initialView.x };
    this.options.model.yView = { ...this.options.model.initialView.y };
    this.options.model.userSeeds = [];
    this.requestRender("view");
  }

  equalizeAspect(): void {
    const geometry = this.geometry.current;
    if (geometry === null || geometry.plotWidth <= 0 || geometry.plotHeight <= 0) return;
    const targetYSpan = rangeSpan(this.options.model.xView) * (geometry.plotHeight / geometry.plotWidth);
    const yCenter = (this.options.model.yView.min + this.options.model.yView.max) / 2;
    const nextY = { min: yCenter - targetYSpan / 2, max: yCenter + targetYSpan / 2 };
    if (isValidRange(nextY)) {
      this.options.model.yView = nextY;
      this.requestRender("view");
    }
  }

  zoomCenter(factor: number): void {
    const xCenter = (this.options.model.xView.min + this.options.model.xView.max) / 2;
    const yCenter = (this.options.model.yView.min + this.options.model.yView.max) / 2;
    this.applyViewRanges(
      zoomRange(this.options.model.xView, xCenter, factor),
      zoomRange(this.options.model.yView, yCenter, factor),
    );
  }

  setParamValues(values: number[]): void {
    if (values.length !== this.options.model.compiled.paramNames.length || values.some((v) => !Number.isFinite(v))) {
      throw new FastVizError("CONFIG_INVALID", "参数值必须是有限数且与参数数量一致。");
    }
    this.options.model.paramValues = [...values];
    this.requestRender("params");
  }

  setStyleOverride(style: PlotStyle | null, options?: { resetToDefault?: boolean }): void {
    if (this.disposed) return;
    const specStyle = this.options.model.compiled.spec.style ?? null;
    if (style === null) {
      this.options.model.styleOverride = null;
      this.options.model.styleReset = options?.resetToDefault === true;
    } else {
      this.options.model.styleReset = false;
      this.options.model.styleOverride = specStyle !== null && style === specStyle ? null : style;
    }
    this.syncStyleDataset();
    this.hud.rebuildLegend();
    this.requestRender("none");
  }

  refreshSettings(): void {
    if (this.disposed) return;
    this.syncStyleDataset();
    this.syncBadge();
    this.hud.rebuildLegend();
    this.requestRender("none");
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.options.scheduler.cancel(this);
    this.hud.dispose();
    this.resources.dispose();
    this.activePointers.clear();
    this.drag = null;
    this.pinch = null;
    this.tapCandidate = null;
    this.curvePool.clear();
    this.svg.remove();
  }

  private measureWidth(): number {
    return Math.max(1, Math.round(this.options.stage.clientWidth || this.options.staticLayer.clientWidth || 640));
  }

  private activeTheme(): ThemeInfo {
    return this.options.theme?.current ?? FALLBACK_THEME;
  }

  private activeStyle(): PlotStyle {
    return resolvePlot2DStyle(this.options.model, this.options.defaultStyle?.() ?? "fresh");
  }

  private syncStyleDataset(): void {
    if (this.options.root !== undefined) this.options.root.dataset.plotStyle = this.activeStyle();
  }

  private syncBadge(): void {
    const badge = this.options.badge;
    if (badge === undefined) return;
    const show = this.options.showDiagnosticsBadge?.() === true;
    if (show) badge.textContent = "SVG";
    badge.hidden = !show;
  }

  private setTouchActive(active: boolean): void {
    if (this.options.isMobile !== true || this.touchActive === active) return;
    this.touchActive = active;
    this.options.stage.classList.toggle("is-touch-active", active);
    this.options.stage.classList.toggle("is-mobile-guard", !active);
    if (!active) {
      this.drag = null;
      this.tapCandidate = null;
    }
  }

  private applyViewRanges(nextX: Range, nextY: Range): void {
    if (!isValidRange(nextX) || !isValidRange(nextY)) return;
    this.options.model.xView = nextX;
    this.options.model.yView = nextY;
    this.requestRender("view");
  }

  private requestRender(mode: ResampleMode): void {
    if (this.disposed) return;
    if (mode === "params") this.pendingResample = "params";
    else if (mode === "view" && this.pendingResample === "none") this.pendingResample = "view";
    this.options.scheduler.request(this);
  }

  private renderSvg(): void {
    const model = this.options.model;
    const theme = this.activeTheme();
    const width = this.measureWidth();
    this.lastWidth = width;
    const geometry = updateAxes(this.svg, this.layers, {
      width,
      height: model.compiled.spec.height,
      x: model.xView,
      y: model.yView,
      clipId: this.options.clipId,
      polarGrid: model.compiled.spec.polarGrid === true,
      gridColor: theme.gridColor,
    });
    this.geometry.current = geometry;

    const preset = getPlotStylePreset(this.activeStyle(), theme);
    const doc = this.svg.ownerDocument;
    renderFills(this.fillsGroup, doc, model, geometry, preset);
    renderRiemann(this.riemannGroup, doc, model, geometry, preset, theme);
    renderVectorField(this.vectorFieldGroup, doc, model, geometry, preset, theme);
    this.curvePool.render(this.curvesGroup, doc, model, geometry, preset);
    renderVectors(this.vectorsGroup, doc, model, geometry, preset, theme);
    renderPoints(this.pointsGroup, doc, model, geometry, preset, theme);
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
    if (this.options.isMobile === true) {
      this.resources.listen(stage, "click", this.handleMobileStageClick);
      this.resources.listen(stage.ownerDocument, "pointerdown", this.handleDocumentPointerDown, { capture: true });
    }
  }

  private isTouchLike(pointer: PointerEvent): boolean {
    return this.options.isMobile === true
      && (pointer.pointerType === "touch" || pointer.pointerType === "" || pointer.pointerType === undefined);
  }

  private readonly handleDocumentPointerDown = (event: Event): void => {
    if (!this.touchActive) return;
    const guardRoot = this.options.root ?? this.options.stage;
    const target = event.target as Node | null;
    if (target !== null && guardRoot.contains(target)) return;
    this.setTouchActive(false);
  };

  private readonly handleMobileStageClick = (): void => {
    if (this.options.isMobile === true && !this.touchActive) this.setTouchActive(true);
  };

  private dropSeedAt(clientX: number, clientY: number): void {
    const coords = clientToData(this.svg, this.options.model, this.geometry.current, clientX, clientY, true);
    if (coords === null) return;
    this.options.model.userSeeds.push([coords.x, coords.y]);
    if (this.options.model.userSeeds.length > LIMITS.maxUserSeeds) this.options.model.userSeeds.shift();
    this.requestRender("view");
  }

  private startPinch(): void {
    const iter = this.activePointers.values();
    const first = iter.next().value;
    const second = iter.next().value;
    if (first === undefined || second === undefined) return;
    const span = Math.hypot(second.x - first.x, second.y - first.y);
    if (!(span > 4)) return;
    const anchor = clientToData(
      this.svg,
      this.options.model,
      this.geometry.current,
      (first.x + second.x) * 0.5,
      (first.y + second.y) * 0.5,
      false,
    );
    if (anchor === null) return;
    this.drag = null;
    this.tapCandidate = null;
    this.hud.clearCrosshair(this.layers.overlayLayer);
    this.pinch = {
      initialSpan: span,
      xView: { ...this.options.model.xView },
      yView: { ...this.options.model.yView },
      anchorX: anchor.x,
      anchorY: anchor.y,
    };
  }

  private readonly handlePointerDown = (event: Event): void => {
    const pointer = event as PointerEvent;
    if ((pointer.pointerType === "mouse" && (pointer.button ?? 0) !== 0) || this.geometry.current === null) return;

    const pointerId = pointer.pointerId ?? 1;
    this.activePointers.set(pointerId, { x: pointer.clientX, y: pointer.clientY });
    if (this.activePointers.size === 2) {
      this.startPinch();
      return;
    }
    if (this.activePointers.size > 2) return;

    if ((pointer.shiftKey === true || this.hud.isSeedMode) && this.options.model.compiled.vectorField !== null) {
      this.dropSeedAt(pointer.clientX, pointer.clientY);
      return;
    }

    const touchLike = this.isTouchLike(pointer);
    if (touchLike && !this.touchActive) {
      this.tapCandidate = { pointerId, clientX: pointer.clientX, clientY: pointer.clientY, moved: false };
      return;
    }

    this.zoomEnabled = true;
    this.hud.clearCrosshair(this.layers.overlayLayer);
    this.drag = {
      pointerId, clientX: pointer.clientX, clientY: pointer.clientY,
      x: { ...this.options.model.xView }, y: { ...this.options.model.yView },
      moved: false, isTouch: touchLike,
    };
    try { this.options.stage.setPointerCapture(pointerId); } catch { /* noop */ }
    if (!touchLike) this.hud.showHint(getUiStrings().hud.hintZoomEnabled);
  };

  private readonly handlePointerMove = (event: Event): void => {
    const pointer = event as PointerEvent;
    const geometry = this.geometry.current;
    if (geometry === null) return;

    const pointerId = pointer.pointerId ?? 1;
    if (this.activePointers.has(pointerId)) {
      this.activePointers.set(pointerId, { x: pointer.clientX, y: pointer.clientY });
    }
    if (this.pinch !== null && this.activePointers.size >= 2) {
      this.applyPinchMove(geometry);
      return;
    }
    if (this.tapCandidate !== null && this.tapCandidate.pointerId === pointerId) {
      if (Math.hypot(pointer.clientX - this.tapCandidate.clientX, pointer.clientY - this.tapCandidate.clientY) >= TAP_SLOP_PX) {
        this.tapCandidate.moved = true;
      }
      return;
    }

    const drag = this.drag;
    if (drag !== null && pointerId === drag.pointerId) {
      if (Math.hypot(pointer.clientX - drag.clientX, pointer.clientY - drag.clientY) >= 5) drag.moved = true;
      const rect = this.svg.getBoundingClientRect();
      const dx = (pointer.clientX - drag.clientX) * (rect.width > 0 ? geometry.width / rect.width : 1);
      const dy = (pointer.clientY - drag.clientY) * (rect.height > 0 ? geometry.height / rect.height : 1);
      const xDelta = -dx / geometry.plotWidth * rangeSpan(drag.x);
      const yDelta = dy / geometry.plotHeight * rangeSpan(drag.y);
      this.applyViewRanges(
        { min: drag.x.min + xDelta, max: drag.x.max + xDelta },
        { min: drag.y.min + yDelta, max: drag.y.max + yDelta },
      );
      return;
    }

    if (drag === null && !this.isTouchLike(pointer)) {
      this.lastHoverClient = { x: pointer.clientX, y: pointer.clientY };
      this.hud.updateCrosshairAtClient(this.svg, this.layers.overlayLayer, geometry, pointer.clientX, pointer.clientY);
    }
  };

  private applyPinchMove(geometry: Plot2DGeometry): void {
    const pinch = this.pinch;
    if (pinch === null) return;
    const iter = this.activePointers.values();
    const first = iter.next().value;
    const second = iter.next().value;
    if (first === undefined || second === undefined) return;
    const currentSpan = Math.hypot(second.x - first.x, second.y - first.y);
    if (!(pinch.initialSpan > 4) || !(currentSpan > 4)) return;

    const zoomFactor = Math.min(4, Math.max(0.25, pinch.initialSpan / currentSpan));
    const nextXSpan = Math.min(MAX_VIEW_SPAN, Math.max(MIN_VIEW_SPAN, rangeSpan(pinch.xView) * zoomFactor));
    const nextYSpan = Math.min(MAX_VIEW_SPAN, Math.max(MIN_VIEW_SPAN, rangeSpan(pinch.yView) * zoomFactor));
    const ratios = clientToPlotRatios(this.svg, (first.x + second.x) * 0.5, (first.y + second.y) * 0.5, geometry);
    this.applyViewRanges(
      { min: pinch.anchorX - ratios.xRatio * nextXSpan, max: pinch.anchorX + (1 - ratios.xRatio) * nextXSpan },
      { min: pinch.anchorY - (1 - ratios.yRatio) * nextYSpan, max: pinch.anchorY + ratios.yRatio * nextYSpan },
    );
  }

  private readonly handlePointerEnd = (event: Event): void => {
    const pointer = event as PointerEvent;
    const pointerId = pointer.pointerId ?? 1;
    this.activePointers.delete(pointerId);
    if (this.activePointers.size < 2) this.pinch = null;

    if (this.tapCandidate !== null && this.tapCandidate.pointerId === pointerId) {
      const wasTap = !this.tapCandidate.moved && event.type === "pointerup";
      this.tapCandidate = null;
      if (wasTap) {
        this.setTouchActive(true);
        this.hud.updateCrosshairAtClient(this.svg, this.layers.overlayLayer, this.geometry.current, pointer.clientX, pointer.clientY);
      }
      return;
    }

    const drag = this.drag;
    if (drag?.pointerId !== pointerId) return;
    try { this.options.stage.releasePointerCapture(pointerId); } catch { /* noop */ }
    const wasTapWhileActive = drag.isTouch && !drag.moved && event.type === "pointerup";
    this.drag = null;
    if (wasTapWhileActive) {
      this.hud.updateCrosshairAtClient(this.svg, this.layers.overlayLayer, this.geometry.current, pointer.clientX, pointer.clientY);
    }
  };

  private readonly handlePointerLeave = (): void => {
    this.zoomEnabled = false;
    this.lastHoverClient = null;
    this.hud.clearCrosshair(this.layers.overlayLayer);
  };

  private readonly handleWheel = (event: Event): void => {
    const wheel = event as WheelEvent;
    if (!this.zoomEnabled || this.geometry.current === null) return;
    wheel.preventDefault();
    const anchor = clientToData(this.svg, this.options.model, this.geometry.current, wheel.clientX, wheel.clientY, true);
    if (anchor === null) return;
    const delta = wheel.deltaY * (wheel.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1);
    const factor = Math.min(4, Math.max(0.25, Math.exp(delta * 0.001)));
    this.applyViewRanges(
      zoomRange(this.options.model.xView, anchor.x, factor),
      zoomRange(this.options.model.yView, anchor.y, factor),
    );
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
      case "ArrowLeft": keyboard.preventDefault(); this.panBy(-0.1 * xSpan, 0); break;
      case "ArrowRight": keyboard.preventDefault(); this.panBy(0.1 * xSpan, 0); break;
      case "ArrowUp": keyboard.preventDefault(); this.panBy(0, 0.1 * ySpan); break;
      case "ArrowDown": keyboard.preventDefault(); this.panBy(0, -0.1 * ySpan); break;
      case "+":
      case "=": keyboard.preventDefault(); this.zoomCenter(1 / 1.2); break;
      case "-": keyboard.preventDefault(); this.zoomCenter(1.2); break;
      case "0": keyboard.preventDefault(); this.resetView(); break;
      default: break;
    }
  };

  private panBy(dx: number, dy: number): void {
    this.applyViewRanges(
      { min: this.options.model.xView.min + dx, max: this.options.model.xView.max + dx },
      { min: this.options.model.yView.min + dy, max: this.options.model.yView.max + dy },
    );
  }
}
