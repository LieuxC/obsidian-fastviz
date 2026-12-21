import { FastVizError } from "../../core/errors";
import { getActiveLocale, getUiStrings } from "../../core/i18n";
import type { Diagnostics } from "../../core/runtime/diagnostics";
import type { FrameScheduler, Renderable } from "../../core/runtime/frameScheduler";
import {
  buildPlot2DReadouts,
  commitPlot2DFrame,
  createFrameCommitState,
  resolvePlot2DStyle,
  sameParamValues,
  samplePlot2DFrameCommit,
  type Plot2DModel,
} from "../../core/runtime/plotModel";
import { ResourceBag } from "../../core/runtime/resourceBag";
import type { VisibilityManager } from "../../core/runtime/visibility";
import { LIMITS } from "../../core/sampling/limits";
import type { FrameCommitState, FrameQuality, FrameVersionToken, PlotStyle, Range, ThemeInfo, ThemeSource } from "../../core/types";
import { getPlotStylePreset } from "../styles";
import { isContainerZeroWidth, updateReadoutBar } from "../ui/container";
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
  p: number;
  cx: number;
  cy: number;
  x: Range;
  y: Range;
  m: boolean;
  t: boolean;
}

interface PinchState {
  s: number;
  x: Range;
  y: Range;
  ax: number;
  ay: number;
}

interface TapCandidate {
  p: number;
  cx: number;
  cy: number;
  m: boolean;
}

export interface Plot2DLockedTarget {
  readonly paramValues: readonly number[];
  readonly xView: Range;
  readonly yView: Range;
  readonly userSeeds: ReadonlyArray<readonly [number, number]>;
  readonly hiddenCurves: ReadonlySet<number>;
  readonly styleOverride: PlotStyle | null;
  readonly styleReset: boolean;
  readonly revision: number;
  readonly generation: number;
}

export interface Plot2DViewOptions {
  model: Plot2DModel;
  root?: HTMLDivElement;
  stage: HTMLDivElement;
  staticLayer: HTMLDivElement;
  legendBar?: HTMLDivElement;
  hint?: HTMLDivElement;
  statusBar?: HTMLDivElement;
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
  /** Unique per-mount runtime instance ID. */
  instanceId?: string;
  /** Mount generation incremented on each mount/recovery. */
  generation?: number;
  /** Deferred initial materialization callback invoked when near-viewport or exported. */
  materializeModel?: () => void;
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
let nextPlot2DViewInstanceSeq = 0;

export class Plot2DView implements Renderable {
  readonly instanceId: string;
  private readonly _a: FrameCommitState;
  private _b: readonly number[];
  private readonly _c: ResourceBag;
  private readonly _s0: SVGSVGElement;
  private readonly _d: Plot2DSvgLayers;
  private readonly _e: SVGGElement;
  private readonly _f: SVGGElement;
  private readonly _g: SVGGElement;
  private readonly _h: SVGGElement;
  private readonly _i: SVGGElement;
  private readonly _j: SVGGElement;
  private readonly _k = new CurvePathPool();
  private readonly _h0: Plot2DHud;
  private readonly _l: { current: Plot2DGeometry | null } = { current: null };
  private readonly _m = new Map<number, { x: number; y: number }>();
  private _n: DragState | null = null;
  private _o: PinchState | null = null;
  private _p: TapCandidate | null = null;
  private _q = false;
  private _r = false;
  private _s: ResampleMode = "none";
  private _t: FrameQuality = "final";
  private _u: { x: number; y: number } | null = null;
  private _v: number | null = null;
  private _w = 0;
  private _x = true;
  private _y = false;

  private readonly _0: Plot2DViewOptions;
  private readonly _1: Plot2DModel;
  constructor(options: Plot2DViewOptions) {
    this._0 = options;
    this._1 = options.model;
    this.instanceId = options.instanceId ?? `plot2d-view-${++nextPlot2DViewInstanceSeq}`;
    const generation = options.generation ?? options.model.mountGeneration ?? 1;
    this._a = createFrameCommitState(this.instanceId, options.model.presentedQuality ?? "final", generation);
    this._b = Object.freeze([...(options.model.targetParamValues ?? options.model.paramValues)]);
    this._c = new ResourceBag(options.diagnostics);
    const doc = options.stage.ownerDocument;
    try {
      this._s0 = createSvgElement(doc, "svg");
      this._s0.classList.add("fastviz-plot2d-svg");
      this._s0.setAttribute("role", "img");
      this._s0.setAttribute("aria-label", options.stage.getAttribute("aria-label") ?? getUiStrings().chartNames.plot);
      options.staticLayer.replaceChildren(this._s0);

      this._d = ensurePlot2DLayers(this._s0, options.clipId);
      this._e = createSvgElement(doc, "g");
      this._f = createSvgElement(doc, "g");
      this._g = createSvgElement(doc, "g");
      this._h = createSvgElement(doc, "g");
      this._i = createSvgElement(doc, "g");
      this._j = createSvgElement(doc, "g");
      this._d.fillLayer.append(
        this._e,
        this._f,
      );
      this._d.curveLayer.append(
        this._g,
        this._h,
        this._i,
        this._j,
      );

      if (options.isMobile === true) options.stage.classList.add("is-mobile-guard");
      this._D();
      this._h0 = new Plot2DHud({
        root: options.root,
        stage: options.stage,
        legendBar: options.legendBar,
        hint: options.hint,
        statusBar: options.statusBar,
        model: options.model,
        resources: this._c,
        getPreset: () => getPlotStylePreset(this._C(), this._B()),
        getTheme: () => this._B(),
        onZoomCenter: (factor) => this.zoomCenter(factor),
        onLegendToggle: () => {
          if (this._v !== null && this._1.hiddenCurves.has(this._v)) {
            this._v = null;
          }
          if (this._0.readoutBar !== undefined) {
            updateReadoutBar(this._0.readoutBar, buildPlot2DReadouts(this._1));
          }
          this._I("none");
        },
        onLegendFocus: (curveIndex) => {
          if (this._v === curveIndex) return;
          this._v = curveIndex;
          this._I("none");
        },
        onSeedModeChange: (enabled) => {
          if (enabled && this._0.isMobile === true) this._F(true);
        },
      });
      this._K();
      if (options.theme !== undefined) {
        this._c.add(options.theme.subscribe(() => {
          this._h0.rebuildLegend();
          this._I("none");
        }));
      }
      const deferred = options.model.needsRecompute === true && options.materializeModel !== undefined;
      this._x = !deferred;
      if (options.visibility !== undefined && (options.isMobile === true || deferred)) {
        this._c.add(options.visibility.observe(options.stage, (visible) => {
          this._x = visible;
          if (visible) {
            this._z();
          } else {
            if (options.isMobile === true) this._F(false);
            this._0.scheduler.cancel(this);
          }
        }));
      }
      this._E();
      if (!deferred && !isContainerZeroWidth(options.stage, options.root)) {
        this._J();
      }
      this._h0.rebuildLegend();
      if (options.readoutBar !== undefined) {
        updateReadoutBar(options.readoutBar, buildPlot2DReadouts(options.model));
      }
      const firstWarning = options.model.compiled.warnings?.[0];
      if (firstWarning !== undefined) {
        const hudStrings = getUiStrings().hud;
        const msg = firstWarning.interpretedAs === "reference"
          ? hudStrings.fillBoundAmbiguousRef(firstWarning.field, firstWarning.value, firstWarning.curveExpr ?? "")
          : hudStrings.fillBoundAmbiguousConstant(firstWarning.field, firstWarning.value);
        this._h0.showHint(msg);
      } else {
        this._h0.showHint(getUiStrings().hud.hint2dDefault);
      }

      const ResizeObserverType = doc.defaultView?.ResizeObserver;
      if (ResizeObserverType !== undefined) {
        const observer = new ResizeObserverType(() => {
          if (isContainerZeroWidth(options.stage, options.root)) return;
          if (this._x && this._1.needsRecompute === true && this._0.materializeModel !== undefined) {
            this._z();
            return;
          }
          if (this._A() === this._w) return;
          this._I("none");
        });
        observer.observe(options.stage);
        this._c.observe(observer);
      }
    } catch (error) {
      this._c.dispose();
      throw error;
    }
  }

  get currentCommitState(): Readonly<FrameCommitState> {
    return this._a;
  }

  get currentTargetParamValues(): readonly number[] {
    return this._b;
  }

  getLegendDescriptors() {
    return this._h0.getLegendDescriptors();
  }

  captureLockedTarget(): Plot2DLockedTarget {
    const model = this._1;
    return {
      paramValues: Object.freeze([...this._b]),
      xView: { min: model.xView.min, max: model.xView.max },
      yView: { min: model.yView.min, max: model.yView.max },
      userSeeds: Object.freeze(model.userSeeds.map(([sx, sy]) => Object.freeze([sx, sy] as const))),
      hiddenCurves: new Set(model.hiddenCurves),
      styleOverride: model.styleOverride,
      styleReset: model.styleReset === true,
      revision: this._a.targetRevision,
      generation: this._a.generation,
    };
  }

  /**
   * Synchronously commits the currently locked target before export/copy/save
   * so mid-drag or pre-RAF parameter/view updates are reflected in the exported image & readouts.
   */
  flushLockedTarget(target: Plot2DLockedTarget): boolean {
    if (this._y || this._a.disposed) return false;
    if (target.generation !== this._a.generation || target.revision !== this._a.targetRevision) {
      return false;
    }
    if (this._1.needsRecompute === true && this._1.data.length === 0 && this._0.materializeModel !== undefined) {
      this._0.materializeModel();
      this._a.committedQuality = "final";
      this._J();
    }
    if (this._s !== "none" || this._a.committedRevision < target.revision || this._a.committedQuality !== "final") {
      if (this._s === "none") this._s = "params";
      this._t = "final";
      this.renderFrame();
    }
    this._h0.clearCrosshair(this._d.overlayLayer);
    return !this._y
      && this._a.committedRevision === target.revision
      && sameParamValues(this._1.paramValues, target.paramValues);
  }

  private _z(): void {
    if (this._y || this._a.disposed || !this._x) return;
    if (isContainerZeroWidth(this._0.stage, this._0.root)) return;
    if (this._1.needsRecompute === true && this._0.materializeModel !== undefined) {
      this._0.materializeModel();
      this._a.committedQuality = "final";
      if (this._0.readoutBar !== undefined) {
        updateReadoutBar(this._0.readoutBar, buildPlot2DReadouts(this._1));
      }
      if (this._0.diagnostics?.isEnabled()) {
        this._0.diagnostics.recordStage("finalFrame", 0, {
          instanceId: this.instanceId,
          generation: this._a.generation,
          revision: this._a.committedRevision,
          quality: "final",
          outcome: "ok",
          work: this._1.data.length,
        });
      }
    }
    this._J();
  }

  renderFrame(): void {
    if (this._y || this._a.disposed) return;
    const model = this._1;
    if (this._s !== "none") {
      const mode = this._s;
      const quality = this._t;
      this._s = "none";
      this._t = "final";
      const targetParams = this._b;
      const xSnapshot: Range = { min: model.xView.min, max: model.xView.max };
      const ySnapshot: Range = { min: model.yView.min, max: model.yView.max };
      const seedsSnapshot = model.userSeeds.map(([sx, sy]) => [sx, sy] as const);
      const token: FrameVersionToken = Object.freeze({
        instanceId: this.instanceId,
        generation: this._a.generation,
        revision: this._a.targetRevision,
        quality,
      });
      const frame = samplePlot2DFrameCommit(
        model,
        token,
        targetParams,
        xSnapshot,
        ySnapshot,
        seedsSnapshot,
        mode,
      );
      if (this._y || this._a.disposed) return;
      if (!commitPlot2DFrame(model, this._a, frame, { x: model.xView, y: model.yView })) {
        return;
      }
      if (this._0.readoutBar !== undefined) {
        updateReadoutBar(this._0.readoutBar, frame.readouts);
      }
    }
    this._J();
    if (this._u !== null && this._n === null && this._o === null) {
      this._h0.updateCrosshairAtClient(
        this._s0,
        this._d.overlayLayer,
        this._l.current,
        this._u.x,
        this._u.y,
      );
    }
  }

  resetView(): void {
    if (this._y) return;
    this._1.xView = { ...this._1.initialView.x };
    this._1.yView = { ...this._1.initialView.y };
    this._1.userSeeds = [];
    this._G();
    this._I("view");
  }

  equalizeAspect(): void {
    if (this._y) return;
    const geometry = this._l.current;
    if (geometry === null || geometry.plotWidth <= 0 || geometry.plotHeight <= 0) return;
    const targetYSpan = rangeSpan(this._1.xView) * (geometry.plotHeight / geometry.plotWidth);
    const yCenter = (this._1.yView.min + this._1.yView.max) / 2;
    const nextY = { min: yCenter - targetYSpan / 2, max: yCenter + targetYSpan / 2 };
    if (isValidRange(nextY)) {
      this._1.yView = nextY;
      this._G();
      this._I("view");
    }
  }

  zoomCenter(factor: number): void {
    const xCenter = (this._1.xView.min + this._1.xView.max) / 2;
    const yCenter = (this._1.yView.min + this._1.yView.max) / 2;
    this._H(
      zoomRange(this._1.xView, xCenter, factor),
      zoomRange(this._1.yView, yCenter, factor),
    );
  }

  setParamValues(values: readonly number[], fullResolution = true): void {
    if (values.length !== this._1.compiled.paramNames.length || values.some((v) => !Number.isFinite(v))) {
      throw new FastVizError("CONFIG_INVALID", "参数值必须是有限数且与参数数量一致。");
    }
    if (this._y || this._a.disposed) return;
    const nextParams = Object.freeze([...values]);
    const quality: FrameQuality = fullResolution ? "final" : "preview";
    const changed = !sameParamValues(this._b, nextParams);
    if (
      !changed
      && this._s !== "params"
      && this._a.committedRevision === this._a.targetRevision
      && (quality === "preview" || this._a.committedQuality === "final")
    ) {
      this._I("none");
      return;
    }
    this._b = nextParams;
    this._1.targetParamValues = [...nextParams];
    if (changed) {
      this._G();
    }
    this._t = quality;
    this._1.needsRecompute = true;
    this._I("params");
  }

  setStyleOverride(style: PlotStyle | null, options?: { resetToDefault?: boolean }): void {
    if (this._y) return;
    const specStyle = this._1.compiled.spec.style ?? null;
    if (style === null) {
      this._1.styleOverride = null;
      this._1.styleReset = options?.resetToDefault === true;
    } else {
      this._1.styleReset = false;
      this._1.styleOverride = specStyle !== null && style === specStyle ? null : style;
    }
    this._D();
    this._h0.rebuildLegend();
    this._I("none");
  }

  refreshSettings(): void {
    if (this._y) return;
    this._D();
    this._E();
    this._h0.rebuildLegend();
    this._I("none");
  }

  dispose(): void {
    if (this._y) return;
    if (this._s !== "none" || this._a.committedRevision < this._a.targetRevision) {
      this._1.needsRecompute = true;
    }
    this._y = true;
    this._a.disposed = true;
    this._s = "none";
    this._0.scheduler.cancel(this);
    this._h0.dispose();
    this._c.dispose();
    this._m.clear();
    this._n = null;
    this._o = null;
    this._p = null;
    this._k.clear();
    this._s0.remove();
  }

  private _A(): number {
    return Math.max(1, Math.round(this._0.stage.clientWidth || this._0.staticLayer.clientWidth || 640));
  }

  private _B(): ThemeInfo {
    return this._0.theme?.current ?? FALLBACK_THEME;
  }

  private _C(): PlotStyle {
    return resolvePlot2DStyle(this._1, this._0.defaultStyle?.() ?? "fresh");
  }

  private _D(): void {
    if (this._0.root !== undefined) this._0.root.dataset.plotStyle = this._C();
  }

  private _E(): void {
    const badge = this._0.badge;
    if (badge === undefined) return;
    const show = this._0.showDiagnosticsBadge?.() === true;
    if (show) badge.textContent = "SVG";
    badge.hidden = !show;
  }

  private _F(active: boolean): void {
    if (this._0.isMobile !== true || this._q === active) return;
    this._q = active;
    this._0.stage.classList.toggle("is-touch-active", active);
    this._0.stage.classList.toggle("is-mobile-guard", !active);
    if (!active) {
      this._n = null;
      this._p = null;
    }
  }

  private _G(): void {
    this._a.targetRevision += 1;
    this._1.targetRevision = this._a.targetRevision;
    this._1.needsRecompute = true;
  }

  private _H(nextX: Range, nextY: Range): void {
    if (this._y || !isValidRange(nextX) || !isValidRange(nextY)) return;
    this._1.xView = nextX;
    this._1.yView = nextY;
    this._G();
    this._I("view");
  }

  private _I(mode: ResampleMode): void {
    if (this._y) return;
    if (mode === "params") this._s = "params";
    else if (mode === "view" && this._s === "none") this._s = "view";
    this._0.scheduler.request(this);
  }

  private _J(): void {
    const model = this._1;
    const theme = this._B();
    const width = this._A();
    this._w = width;
    const geometry = updateAxes(this._s0, this._d, {
      width,
      height: model.compiled.spec.height,
      x: model.xView,
      y: model.yView,
      clipId: this._0.clipId,
      polarGrid: model.compiled.spec.polarGrid === true,
      gridColor: theme.gridColor,
      fontFamily: theme.fontFamily,
      themeMode: theme.mode,
      locale: getActiveLocale(),
    });
    this._l.current = geometry;

    const preset = getPlotStylePreset(this._C(), theme);
    const doc = this._s0.ownerDocument;
    renderFills(this._e, doc, model, geometry, preset);
    renderRiemann(this._f, doc, model, geometry, preset, theme);
    renderVectorField(this._g, doc, model, geometry, preset, theme);
    this._k.render(this._h, doc, model, geometry, preset, theme, this._v);
    renderVectors(this._i, doc, model, geometry, preset, theme);
    renderPoints(this._j, doc, model, geometry, preset, theme);
  }

  private _K(): void {
    const { stage } = this._0;
    this._c.listen(stage, "pointerdown", this._Q);
    this._c.listen(stage, "pointermove", this._R);
    this._c.listen(stage, "pointerup", this._T);
    this._c.listen(stage, "pointercancel", this._T);
    this._c.listen(stage, "pointerleave", this._U);
    this._c.listen(stage, "wheel", this._W, { passive: false });
    this._c.listen(stage, "dblclick", this._X);
    this._c.listen(stage, "keydown", this._Y);
    this._c.listen(stage, "focusout", this._V);
    if (this._0.isMobile === true) {
      this._c.listen(stage, "click", this._N);
      if (typeof stage.ownerDocument?.addEventListener === "function") {
        this._c.listen(stage.ownerDocument, "pointerdown", this._M, { capture: true });
      }
    }
  }

  private _L(pointer: PointerEvent): boolean {
    return this._0.isMobile === true
      && (pointer.pointerType === "touch" || pointer.pointerType === "" || pointer.pointerType === undefined);
  }

  private readonly _M = (event: Event): void => {
    if (!this._q && !this._h0.isPinned) return;
    const guardRoot = this._0.root ?? this._0.stage;
    const target = event.target as Node | null;
    if (target !== null && guardRoot.contains(target)) return;
    this._F(false);
    this._h0.clearCrosshair(this._d.overlayLayer);
  };

  private readonly _N = (): void => {
    if (this._0.isMobile === true && !this._q) this._F(true);
  };

  private _O(clientX: number, clientY: number): void {
    if (this._y) return;
    const geometry = this._l.current;
    const coords = clientToData(this._s0, this._1, geometry, clientX, clientY, true);
    if (coords === null || geometry === null) return;
    // Toggle-remove an existing user seed when clicking within 12 CSS px of it
    const targetPx = geometry.mapX(coords.x);
    const targetPy = geometry.mapY(coords.y);
    const existingIdx = this._1.userSeeds.findIndex(([sx, sy]) =>
      Math.hypot(geometry.mapX(sx) - targetPx, geometry.mapY(sy) - targetPy) <= 12,
    );
    if (existingIdx !== -1) {
      this._1.userSeeds.splice(existingIdx, 1);
    } else {
      this._1.userSeeds.push([coords.x, coords.y]);
      if (this._1.userSeeds.length > LIMITS.maxUserSeeds) this._1.userSeeds.shift();
    }
    this._G();
    this._I("view");
  }

  private _P(): void {
    const iter = this._m.values();
    const first = iter.next().value;
    const second = iter.next().value;
    if (first === undefined || second === undefined) return;
    const span = Math.hypot(second.x - first.x, second.y - first.y);
    if (!(span > 4)) return;
    const anchor = clientToData(
      this._s0,
      this._1,
      this._l.current,
      (first.x + second.x) * 0.5,
      (first.y + second.y) * 0.5,
      false,
    );
    if (anchor === null) return;
    this._n = null;
    this._p = null;
    this._h0.clearCrosshair(this._d.overlayLayer);
    this._o = {
      s: span,
      x: { ...this._1.xView },
      y: { ...this._1.yView },
      ax: anchor.x,
      ay: anchor.y,
    };
  }

  private readonly _Q = (event: Event): void => {
    const pointer = event as PointerEvent;
    if ((pointer.pointerType === "mouse" && (pointer.button ?? 0) !== 0) || this._l.current === null) return;

    const pointerId = pointer.pointerId ?? 1;
    this._m.set(pointerId, { x: pointer.clientX, y: pointer.clientY });
    if (this._m.size === 2) {
      this._P();
      return;
    }
    if (this._m.size > 2) return;

    if ((pointer.shiftKey === true || this._h0.isSeedMode) && this._1.compiled.vectorField !== null) {
      this._O(pointer.clientX, pointer.clientY);
      return;
    }

    const touchLike = this._L(pointer);
    if (touchLike && !this._q) {
      this._p = { p: pointerId, cx: pointer.clientX, cy: pointer.clientY, m: false };
      return;
    }

    this._r = true;
    this._h0.clearCrosshair(this._d.overlayLayer);
    this._n = {
      p: pointerId, cx: pointer.clientX, cy: pointer.clientY,
      x: { ...this._1.xView }, y: { ...this._1.yView },
      m: false, t: touchLike,
    };
    try { this._0.stage.setPointerCapture(pointerId); } catch { /* noop */ }
    if (!touchLike) this._h0.showHint(getUiStrings().hud.hintZoomEnabled);
  };

  private readonly _R = (event: Event): void => {
    const pointer = event as PointerEvent;
    const geometry = this._l.current;
    if (geometry === null) return;

    const pointerId = pointer.pointerId ?? 1;
    if (this._m.has(pointerId)) {
      this._m.set(pointerId, { x: pointer.clientX, y: pointer.clientY });
    }
    if (this._o !== null && this._m.size >= 2) {
      this._S(geometry);
      return;
    }
    if (this._p !== null && this._p.p === pointerId) {
      if (Math.hypot(pointer.clientX - this._p.cx, pointer.clientY - this._p.cy) >= TAP_SLOP_PX) {
        this._p.m = true;
      }
      return;
    }

    const drag = this._n;
    if (drag !== null && pointerId === drag.p) {
      if (Math.hypot(pointer.clientX - drag.cx, pointer.clientY - drag.cy) >= 5) drag.m = true;
      const rect = this._s0.getBoundingClientRect();
      const dx = (pointer.clientX - drag.cx) * (rect.width > 0 ? geometry.width / rect.width : 1);
      const dy = (pointer.clientY - drag.cy) * (rect.height > 0 ? geometry.height / rect.height : 1);
      const xDelta = -dx / geometry.plotWidth * rangeSpan(drag.x);
      const yDelta = dy / geometry.plotHeight * rangeSpan(drag.y);
      this._H(
        { min: drag.x.min + xDelta, max: drag.x.max + xDelta },
        { min: drag.y.min + yDelta, max: drag.y.max + yDelta },
      );
      return;
    }

    if (drag === null && !this._L(pointer)) {
      this._u = { x: pointer.clientX, y: pointer.clientY };
      this._h0.updateCrosshairAtClient(this._s0, this._d.overlayLayer, geometry, pointer.clientX, pointer.clientY);
    }
  };

  private _S(geometry: Plot2DGeometry): void {
    const pinch = this._o;
    if (pinch === null) return;
    const iter = this._m.values();
    const first = iter.next().value;
    const second = iter.next().value;
    if (first === undefined || second === undefined) return;
    const currentSpan = Math.hypot(second.x - first.x, second.y - first.y);
    if (!(pinch.s > 4) || !(currentSpan > 4)) return;

    const zoomFactor = Math.min(4, Math.max(0.25, pinch.s / currentSpan));
    const nextXSpan = Math.min(MAX_VIEW_SPAN, Math.max(MIN_VIEW_SPAN, rangeSpan(pinch.x) * zoomFactor));
    const nextYSpan = Math.min(MAX_VIEW_SPAN, Math.max(MIN_VIEW_SPAN, rangeSpan(pinch.y) * zoomFactor));
    const ratios = clientToPlotRatios(this._s0, (first.x + second.x) * 0.5, (first.y + second.y) * 0.5, geometry);
    this._H(
      { min: pinch.ax - ratios.xRatio * nextXSpan, max: pinch.ax + (1 - ratios.xRatio) * nextXSpan },
      { min: pinch.ay - (1 - ratios.yRatio) * nextYSpan, max: pinch.ay + ratios.yRatio * nextYSpan },
    );
  }

  private readonly _T = (event: Event): void => {
    const pointer = event as PointerEvent;
    const pointerId = pointer.pointerId ?? 1;
    this._m.delete(pointerId);
    if (this._m.size < 2) this._o = null;

    if (this._p !== null && this._p.p === pointerId) {
      const wasTap = !this._p.m && event.type === "pointerup";
      this._p = null;
      if (wasTap) {
        this._F(true);
        this._h0.updateCrosshairAtClient(this._s0, this._d.overlayLayer, this._l.current, pointer.clientX, pointer.clientY);
        this._h0.setPinned(true);
      }
      return;
    }

    const drag = this._n;
    if (drag?.p !== pointerId) return;
    try { this._0.stage.releasePointerCapture(pointerId); } catch { /* noop */ }
    const wasTapWhileActive = drag.t && !drag.m && event.type === "pointerup";
    this._n = null;
    if (wasTapWhileActive) {
      if (this._h0.isPinned) {
        this._h0.clearCrosshair(this._d.overlayLayer);
      } else {
        this._h0.updateCrosshairAtClient(this._s0, this._d.overlayLayer, this._l.current, pointer.clientX, pointer.clientY);
        this._h0.setPinned(true);
      }
    }
  };

  private readonly _U = (): void => {
    this._r = false;
    this._u = null;
    if (!this._h0.isPinned) {
      this._h0.clearCrosshair(this._d.overlayLayer);
    }
  };

  private readonly _V = (): void => {
    this._r = false;
    this._u = null;
    this._h0.clearCrosshair(this._d.overlayLayer);
  };

  private readonly _W = (event: Event): void => {
    const wheel = event as WheelEvent;
    if (!this._r || this._l.current === null) return;
    wheel.preventDefault();
    const anchor = clientToData(this._s0, this._1, this._l.current, wheel.clientX, wheel.clientY, true);
    if (anchor === null) return;
    const delta = wheel.deltaY * (wheel.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1);
    const factor = Math.min(4, Math.max(0.25, Math.exp(delta * 0.001)));
    this._H(
      zoomRange(this._1.xView, anchor.x, factor),
      zoomRange(this._1.yView, anchor.y, factor),
    );
  };

  private readonly _X = (event: Event): void => {
    event.preventDefault();
    this.resetView();
  };

  private readonly _Y = (event: Event): void => {
    const keyboard = event as KeyboardEvent;
    const xSpan = rangeSpan(this._1.xView);
    const ySpan = rangeSpan(this._1.yView);
    switch (keyboard.key) {
      case "ArrowLeft": keyboard.preventDefault(); this._Z(-0.1 * xSpan, 0); break;
      case "ArrowRight": keyboard.preventDefault(); this._Z(0.1 * xSpan, 0); break;
      case "ArrowUp": keyboard.preventDefault(); this._Z(0, 0.1 * ySpan); break;
      case "ArrowDown": keyboard.preventDefault(); this._Z(0, -0.1 * ySpan); break;
      case "+":
      case "=": keyboard.preventDefault(); this.zoomCenter(1 / 1.2); break;
      case "-": keyboard.preventDefault(); this.zoomCenter(1.2); break;
      case "0": keyboard.preventDefault(); this.resetView(); break;
      case "Escape":
        this._r = false;
        this._F(false);
        this._h0.clearCrosshair(this._d.overlayLayer);
        break;
      default: break;
    }
  };

  private _Z(dx: number, dy: number): void {
    this._H(
      { min: this._1.xView.min + dx, max: this._1.xView.max + dx },
      { min: this._1.yView.min + dy, max: this._1.yView.max + dy },
    );
  }
}
