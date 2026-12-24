import type { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { getActiveLocale, getUiStrings } from "../../core/i18n";
import {
  CAMERA_MAX_DISTANCE,
  CAMERA_MAX_PITCH,
  CAMERA_MIN_DISTANCE,
  CAMERA_MIN_PITCH,
  clamp,
  clampView3D,
  cloneView3D,
  computePlot3DFraming,
  DEFAULT_CAMERA_RADIUS,
  DEFAULT_FOV_3D,
  DEFAULT_VIEW_3D,
  isDefaultView3D,
  isNonZeroTarget,
  resolveViewTarget,
  type Plot3DFraming,
} from "../../core/math";
import {
  buildPlot3DFrameCommit,
  clearLiveSnapshot,
  commitPlot3DFrame,
  computeStablePlot3DZRange,
  createFrameCommitState,
  isFrameUpdating,
  resolvePlot3DBounds,
  resolvePlot3DColormap,
  resolvePlot3DFinish,
  resolvePlot3DStyle,
  resolvePreviewResolution3D,
  sameParamValues,
  samplePlot3D,
  samplePlot3DExtras,
  type Plot3DFrameCommit,
  type Plot3DModel,
} from "../../core/runtime/plotModel";
import { ResourceBag } from "../../core/runtime/resourceBag";
import { allocateSamplingInstanceId, buildPlot3DCompileKey } from "../../core/runtime/samplingWorkerPool";
import type {
  Colormap, FrameCommitState, FrameQuality, FrameVersionToken,
  Plot3DFinish, PlotStyle, Range, ThemeInfo, View3D,
} from "../../core/types";
import type { Services } from "../../main";
import { isContainerZeroWidth, type PlotContainerElements } from "../ui/container";
import type { ParamInputSource } from "../ui/paramControls";
import { loadThree, type ThreeModules } from "./loadThree";
import { Plot3DHud } from "./plot3dHud";
import { Plot3DScene } from "./plot3dScene";
import { Plot3DStaticOrbit } from "./plot3dStaticOrbit";
import type { PerspectiveCamera, Scene, ThreeNamespace, WebGLRenderer } from "./threeSubset";

type ControllerState = "STATIC" | "ACTIVATING" | "LIVE" | "DISPOSED";
declare const __FASTVIZ_DEV__: boolean;

let nextControllerId = 1;
const BOX_RADIUS = DEFAULT_CAMERA_RADIUS;
const ACTIVATION_RETRY_COOLDOWN_MS = 30_000;

function rangesForModel(model: Plot3DModel): { x: Range; y: Range; z: Range } {
  return resolvePlot3DBounds(
    model.compiled.spec, model.data, model.curvesData, model.pointsData, model.vectorsData, model.baseZRange,
  );
}

function rangesEqual(a: { x: Range; y: Range; z: Range }, b: { x: Range; y: Range; z: Range }): boolean {
  const eps = 1e-6;
  return Math.abs(a.x.min - b.x.min) < eps && Math.abs(a.x.max - b.x.max) < eps
    && Math.abs(a.y.min - b.y.min) < eps && Math.abs(a.y.max - b.y.max) < eps
    && Math.abs(a.z.min - b.z.min) < eps && Math.abs(a.z.max - b.z.max) < eps;
}

export interface Plot3DLockedTarget {
  readonly paramValues: readonly number[];
  readonly view: View3D;
  readonly wireframe: boolean;
  readonly contours: boolean;
  readonly floorProjection: boolean;
  readonly styleOverride: PlotStyle | null;
  readonly styleReset: boolean;
  readonly finishOverride: Plot3DFinish | null;
  readonly finishReset: boolean;
  readonly colormapReset: boolean;
  readonly hiddenSurfaces: ReadonlySet<number>;
  readonly revision: number;
  readonly generation: number;
  readonly resolution: number;
}

function sameView3D(a: View3D, b: View3D): boolean {
  const ta = resolveViewTarget(a);
  const tb = resolveViewTarget(b);
  return Math.abs(a.yaw - b.yaw) <= 1e-6
    && Math.abs(a.pitch - b.pitch) <= 1e-6
    && Math.abs(a.distance - b.distance) <= 1e-6
    && Math.abs(ta[0] - tb[0]) <= 1e-6
    && Math.abs(ta[1] - tb[1]) <= 1e-6
    && Math.abs(ta[2] - tb[2]) <= 1e-6;
}

function sameHiddenSet(a: ReadonlySet<number>, b: ReadonlySet<number>): boolean {
  if (a.size !== b.size) return false;
  for (const item of a) {
    if (!b.has(item)) return false;
  }
  return true;
}

export interface Plot3DControllerOptions {
  model: Plot3DModel;
  elements: PlotContainerElements;
  services: Services;
  drawStatic(theme: ThemeInfo): void;
  /** Unique per-mount runtime instance ID for async worker queuing. */
  instanceId?: string;
  /** Immutable compile cache key shared across identical specs. */
  compileKey?: string;
  /** Mount generation incremented on each mount/recovery. */
  generation?: number;
  /** Reuses Plot3DController's single VisibilityManager subscription without adding a second observer. */
  onVisibilityChange?: (visible: boolean) => void;
  /** Notifies toolbar when surface visibility, params, or theme may change floor projection availability. */
  onFloorAvailabilityChange?: () => void;
}

/** Coordinates the WebGL context lease state machine, HUD, static orbit, and parameter updates. */
export class Plot3DController {
  readonly id = `fastviz-3d-${nextControllerId++}`;
  readonly instanceId: string;
  readonly compileKey: string;
  private readonly _a: FrameCommitState;
  private _b: readonly number[];
  private readonly _c: ResourceBag;
  private readonly _h0: Plot3DHud;
  private readonly _d: Plot3DStaticOrbit;
  private _e: { x: Range; y: Range; z: Range };
  private readonly _f = BOX_RADIUS;
  private _g: ControllerState = "STATIC";
  private _h = 0;
  private _i: ReturnType<Services["contextPool"]["request"]> = null;
  private _j: WebGLRenderer | null = null;
  private _k: Scene | null = null;
  private _l: Plot3DScene | null = null;
  private _m: PerspectiveCamera | null = null;
  private _n: OrbitControls | null = null;
  private _o: (() => void) | null = null;
  private _p: HTMLCanvasElement | null = null;
  private _q = false;
  private _r = false;
  private _s = true;
  private _t = false;
  private _u = false;
  private _v: number | null = null;
  private _w: { token: FrameVersionToken; values: readonly number[]; resolution: number } | null = null;
  private _x = false;
  private _y = 0;
  private _z: string | null = null;
  private _A = 0;
  private _B = 0;
  private _C: View3D | null = null;

  private readonly _0: Plot3DControllerOptions;
  private readonly _1: Plot3DModel;
  private readonly _2: Services;
  private readonly _3: PlotContainerElements;
  constructor(options: Plot3DControllerOptions) {
    this._0 = options;
    this._1 = options.model;
    this._2 = options.services;
    this._3 = options.elements;
    this.instanceId = options.instanceId ?? allocateSamplingInstanceId("plot3d");
    this.compileKey = options.compileKey ?? buildPlot3DCompileKey(options.model.compiled.spec);
    const generation = options.generation ?? options.model.mountGeneration ?? 1;
    const initialQuality: FrameQuality = options.model.presentedQuality ?? "final";
    this._a = createFrameCommitState(this.instanceId, initialQuality, generation);
    this._s = !(options.model.needsRecompute === true && options.model.data.length === 0);
    this._b = Object.freeze([...(options.model.targetParamValues ?? options.model.paramValues)]);
    this._c = new ResourceBag(options.services.diagnostics);
    this._e = rangesForModel(options.model);
    this._A = Math.round(this._ah());
    this._B = Math.round(this._ai());
    try {
      this._h0 = new Plot3DHud({
        root: options.elements.root, stage: options.elements.stage,
        hint: options.elements.hint, badge: options.elements.badge,
        readoutBar: options.elements.readoutBar,
        legendBar: options.elements.legendBar,
        model: options.model, resources: this._c,
        getStyle: () => this._H(), getFinish: () => this._I(),
        getColormap: () => this._J(), getTheme: () => this._2.theme.current,
        onApplyView: (view) => this._X(view), onResetView: () => this.resetView(),
        onZoomBy: (factor) => this.zoomBy(factor),
        onSurfaceVisibilityChange: () => {
          clearLiveSnapshot(this._1);
          this._h0.updateColorbar(this._e.z);
          this._h0.syncReadouts();
          this._0.onFloorAvailabilityChange?.();
          if (this._g === "LIVE") {
            this._l?.syncMaterials();
            this._2.scheduler.request(this);
          } else {
            this._ao();
          }
        },
      });
      this._d = new Plot3DStaticOrbit({
        root: options.elements.root, stage: options.elements.stage, params: options.elements.params,
        model: options.model, resources: this._c, isMobile: Boolean(options.services.isMobile),
        isStaticOrActivating: () => this._g === "STATIC" || this._g === "ACTIVATING",
        getLiveCanvas: () => this._p,
        onStaticViewChange: () => this._P(),
        onApplyView: (view) => this._X(view), onResetView: () => this.resetView(),
        onUserActivate: () => { this._ak(); this._al(); void this._T("user"); },
        onPointerPresenceChange: (inside, zoomEnabled) => this._K(inside, zoomEnabled),
      });
      this._Q();
      this._c.add(options.services.theme.subscribe((theme) => this._ad(theme)));
      this._h0.updateHud(options.model.view, this._e.z);
      this._an();
      this._h0.showHint(getUiStrings().hud.hint3dDefault);
    } catch (error) {
      this._c.dispose();
      throw error;
    }
  }

  get currentState(): ControllerState { return this._g; }
  get currentCommitState(): Readonly<FrameCommitState> { return this._a; }
  get currentTargetParamValues(): readonly number[] { return this._b; }
  onRevoke(): void { this._af(true); }

  dispose(): void {
    if (this._g === "DISPOSED") return;
    const isComplete = !isFrameUpdating(this._a) && this._1.needsRecompute !== true;
    this._a.disposed = true;
    this._w = null;
    this._2.samplingWorker?.cancelInstance(this.instanceId);
    if (!isComplete) {
      this._1.needsRecompute = true;
      clearLiveSnapshot(this._1);
    }
    this._af(isComplete);
    this._g = "DISPOSED";
    this._am();
    this._c.dispose();
    this._h0.dispose();
  }

  renderFrame(): void {
    this._ab();
    if (this._g !== "LIVE" || this._j === null || this._k === null || this._m === null) {
      if (this._u) {
        this._u = false;
        this._ao();
      }
      return;
    }
    this._u = false;
    this._D();
    this._j.render(this._k, this._m);
  }

  private _D(): void {
    if (this._l === null || this._m === null) return;
    const width = this._A > 0 ? this._A : Math.round(this._ah());
    const height = this._B > 0 ? this._B : Math.round(this._ai());
    const t = this._n?.target;
    this._l.syncAxesLayout(
      [this._m.position.x, this._m.position.y, this._m.position.z],
      t !== undefined ? [t.x, t.y, t.z] : [0, 0, 0],
      width,
      height,
      this._m.fov,
    );
  }

  queueParameterUpdate(
    values: readonly number[],
    fullResolution: boolean,
    source: ParamInputSource = "user",
  ): void {
    if (this._g === "DISPOSED" || this._a.disposed) return;
    if (source === "autoplay" && !this._s) return;
    const model = this._1;
    const spec = model.compiled.spec;
    const requestParams = Object.freeze(values.map((v, i) => {
      const p = spec.params[i];
      return p === undefined ? v : Math.min(p.max, Math.max(p.min, v));
    }));
    const quality: FrameQuality = fullResolution ? "final" : "preview";
    const resolution = fullResolution
      ? spec.resolution
      : resolvePreviewResolution3D(spec.resolution, spec.surfaces.length);

    const targetChanged = !sameParamValues(this._b, requestParams);
    if (!targetChanged) {
      const alreadyFinal = this._a.committedRevision === this._a.targetRevision
        && this._a.committedQuality === "final";
      if (alreadyFinal) return;
      if (quality === "preview" && this._a.committedRevision === this._a.targetRevision) return;
    } else {
      this._a.targetRevision += 1;
      this._b = requestParams;
      model.targetParamValues = [...requestParams];
      model.targetRevision = this._a.targetRevision;
    }

    const token: FrameVersionToken = Object.freeze({
      instanceId: this.instanceId,
      generation: this._a.generation,
      revision: this._a.targetRevision,
      quality,
    });
    model.needsRecompute = true;
    this._am();
    if (source === "user") {
      this._al();
      if (this._g === "STATIC" && this._s) void this._T("user");
    } else if (this._g === "LIVE" && this._s) {
      this._al();
    }

    const workerPool = this._2.samplingWorker;
    if (workerPool !== undefined) {
      this._w = null;
      if (__FASTVIZ_DEV__) console.debug(`[FastViz] worker sample ${this.instanceId} (${this.compileKey})`);
      void workerPool.samplePlot3DAsync(
        this.instanceId,
        model.compiled,
        requestParams,
        resolution,
        model.baseZRange,
        { compileKey: this.compileKey, token },
      ).then((res) => {
        if (res.superseded || this._g === "DISPOSED" || this._a.disposed) return;
        if (res.error !== undefined) {
          console.error("[FastViz] sampling and sync fallback failed:", res.error);
          this._ac(res.error);
          return;
        }
        const frame = buildPlot3DFrameCommit(
          model,
          token,
          requestParams,
          res.data,
          res.curvesData,
          res.pointsData,
          res.vectorsData,
          resolution,
        );
        this._aa(frame);
      }).catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        console.error("[FastViz] async parameter resampling failed", error);
        this._ac(message);
      });
    } else {
      this._w = { token, values: requestParams, resolution };
      this._2.scheduler.request(this);
    }
    this._aj();
  }

  resetView(): void {
    const specView = cloneView3D(this._1.compiled.spec.view);
    this._1.autoFrame = isDefaultView3D(specView) ? true : false;
    this._Y(specView, this._1.autoFrame);
  }

  zoomBy(factor: number): void {
    const base = this._M() && this._C !== null
      ? this._C
      : this._1.view;
    this._X({
      ...base,
      distance: clamp(base.distance * factor, CAMERA_MIN_DISTANCE, CAMERA_MAX_DISTANCE),
    });
  }

  setWireframe(enabled: boolean): void {
    if (this._g === "DISPOSED") return;
    const changed = this._1.wireframe !== enabled || this._1.wireframeExplicit !== true;
    if (!changed) return;
    this._1.wireframe = enabled;
    this._1.wireframeExplicit = true;
    clearLiveSnapshot(this._1);
    if (this._g === "LIVE") {
      this._l?.updateData(this._e, true);
      this._2.scheduler.request(this);
    } else {
      this._ao();
    }
  }

  private _E<T>(
    value: T | null, specValue: T | null, resetToDefault: boolean,
    assign: (ov: T | null, reset: boolean) => void,
  ): void {
    if (this._g === "DISPOSED") return;
    if (value === null) assign(null, resetToDefault);
    else assign(specValue !== null && value === specValue ? null : value, false);
    clearLiveSnapshot(this._1);
    this._L();
  }

  setStyleOverride(style: PlotStyle | null, options?: { resetToDefault?: boolean }): void {
    this._E(style, this._1.compiled.spec.style ?? null, options?.resetToDefault === true, (ov, reset) => {
      this._1.styleOverride = ov;
      this._1.styleReset = reset;
    });
  }

  setFinishOverride(finish: Plot3DFinish | null, options?: { resetToDefault?: boolean }): void {
    this._E(finish, this._1.compiled.spec.finish ?? null, options?.resetToDefault === true, (ov, reset) => {
      this._1.finishOverride = ov;
      this._1.finishReset = reset;
    });
  }

  setColormapReset(reset: boolean): void {
    if (this._g === "DISPOSED") return;
    this._1.colormapReset = reset;
    clearLiveSnapshot(this._1);
    this._L();
  }

  private _F(key: "contours" | "floorProjection", expKey: "contoursExplicit" | "floorProjectionExplicit", enabled: boolean): void {
    if (this._g === "DISPOSED") return;
    const m = this._1;
    if (m[key] === enabled && m[expKey] === true) return;
    m[key] = enabled;
    m[expKey] = true;
    clearLiveSnapshot(m);
    this._L();
  }

  setContours(enabled: boolean): void { this._F("contours", "contoursExplicit", enabled); }
  setFloorProjection(enabled: boolean): void { this._F("floorProjection", "floorProjectionExplicit", enabled); }

  refreshSettings(): void {
    if (this._g === "DISPOSED") return;
    this._an();
    const win = this._3.stage.ownerDocument.defaultView;
    if (this._j !== null && win !== null) this._j.setPixelRatio(this._G(win));
    this._L();
    this._aj();
  }

  captureLockedTarget(): Plot3DLockedTarget {
    const model = this._1;
    return {
      paramValues: Object.freeze([...this._b]),
      view: cloneView3D(model.view),
      wireframe: model.wireframe,
      contours: model.contours,
      floorProjection: model.floorProjection,
      styleOverride: model.styleOverride,
      styleReset: model.styleReset === true,
      finishOverride: model.finishOverride,
      finishReset: model.finishReset === true,
      colormapReset: model.colormapReset === true,
      hiddenSurfaces: new Set(model.hiddenSurfaces),
      revision: this._a.targetRevision,
      generation: this._a.generation,
      resolution: model.compiled.spec.resolution,
    };
  }

  matchesLockedTarget(target: Plot3DLockedTarget): boolean {
    if (this._g === "DISPOSED" || this._a.disposed) return false;
    const model = this._1;
    return this._a.generation === target.generation
      && this._a.committedQuality === "final"
      && model.dataResolution === target.resolution
      && sameParamValues(model.paramValues, target.paramValues)
      && sameView3D(model.view, target.view)
      && model.wireframe === target.wireframe
      && model.contours === target.contours
      && model.floorProjection === target.floorProjection
      && model.styleOverride === target.styleOverride
      && (model.styleReset === true) === target.styleReset
      && model.finishOverride === target.finishOverride
      && (model.finishReset === true) === target.finishReset
      && (model.colormapReset === true) === target.colormapReset
      && sameHiddenSet(model.hiddenSurfaces, target.hiddenSurfaces);
  }

  async exportBlob(lockedTarget?: Plot3DLockedTarget): Promise<Blob | null> {
    if (this._g !== "LIVE" || this._p === null || this._j === null) return null;
    if (lockedTarget !== undefined && !this.matchesLockedTarget(lockedTarget)) {
      return null;
    }
    this._ag();
    return Plot3DHud.exportCanvasPngBlob(this._p, this._2.theme.current.backgroundColor);
  }

  private _G(win: Window): number {
    const maxRatio = this._2.settings().maxPixelRatio;
    return Math.min(win.devicePixelRatio || 1, this._2.isMobile ? Math.min(maxRatio, 2) : maxRatio);
  }

  private _H(): PlotStyle { return resolvePlot3DStyle(this._1, this._2.settings().defaultPlotStyle); }
  private _I(): Plot3DFinish { return resolvePlot3DFinish(this._1, this._2.settings().defaultPlot3DFinish); }
  private _J(): Colormap { return resolvePlot3DColormap(this._1, this._2.settings().defaultPlotStyle); }

  private _K(inside: boolean, zoomEnabled?: boolean): void {
    this._r = inside;
    if (inside) {
      this._ak();
      this._al();
      if (zoomEnabled === true) {
        this._q = true;
        if (this._n !== null) this._n.enableZoom = true;
        this._h0.showHint(getUiStrings().hud.hintZoomEnabled);
      }
    } else {
      if (zoomEnabled === false) {
        this._q = false;
        if (this._n !== null) this._n.enableZoom = false;
        this._h0.hideHint();
      }
      this._aj();
    }
  }

  private _L(): void {
    this._h0.syncDataset();
    this._h0.updateColorbar(this._e.z);
    this._h0.updateLegendAppearance();
    if (this._g === "LIVE") {
      this._l?.syncMaterials();
      this._l?.updateData(this._e, false);
      this._l?.rebuildPointEntries();
      this._l?.rebuildVectorLabels();
      this._2.scheduler.request(this);
    } else {
      this._ao();
    }
  }

  private _M(): boolean {
    const model = this._1;
    return model.autoFrame ?? isDefaultView3D(model.view);
  }

  private _N(width: number, height: number): Plot3DFraming {
    const autoFrame = this._M();
    const framing = computePlot3DFraming(this._1.view, width, height, {
      fovDeg: DEFAULT_FOV_3D,
      radius: this._f,
      autoFrame,
    });
    this._C = autoFrame ? framing.view : null;
    return framing;
  }

  private _O(framing: Plot3DFraming): void {
    if (this._m === null || this._n === null) return;
    const t = framing.target;
    this._n.target.set(t[0], t[1], t[2]);
    this._m.position.fromArray(framing.cameraPosition);
    this._m.lookAt(t[0], t[1], t[2]);
    this._n.update();
  }

  private _P(): void {
    let rawView = this._1.view;
    if (this._M() && this._C !== null) {
      const ratio = rawView.distance / DEFAULT_VIEW_3D.distance;
      rawView = {
        ...this._C,
        yaw: rawView.yaw,
        pitch: rawView.pitch,
        distance: clamp(this._C.distance * ratio, CAMERA_MIN_DISTANCE, CAMERA_MAX_DISTANCE),
      };
    }
    const view = clampView3D(rawView);
    this._1.autoFrame = false;
    this._C = null;
    this._1.view = view;
    this._h0.updateGizmo(view);
    if (this._g === "LIVE" && this._m !== null && this._n !== null) {
      this._O(this._N(Math.round(this._ah()), Math.round(this._ai())));
      this._al();
      this._2.scheduler.request(this);
      this._aj();
      return;
    }
    this._u = true;
    this._2.scheduler.request(this);
  }

  private _Q(): void {
    this._c.add(this._2.visibility.observe(this._3.stage, (visible) => {
      this._s = visible;
      this._0.onVisibilityChange?.(visible);
      if (visible) {
        this._S();
        if (!this._R() && !this._2.isMobile && this._2.settings().autoActivate) void this._T("auto");
      } else {
        this._d.setTouchActive(false);
        this._t = false;
        this._w = null;
        this._u = false;
        this._2.samplingWorker?.cancelInstance(this.instanceId);
        this._2.scheduler.cancel(this);
        if (this._g === "LIVE" || this._g === "ACTIVATING") this._af(true);
      }
    }));

    const win = this._3.stage.ownerDocument.defaultView as (Window & { ResizeObserver?: typeof ResizeObserver }) | null;
    const Observer = win?.ResizeObserver ?? null;
    if (Observer === null) return;
    const observer = new Observer(() => this._Z());
    this._c.observe(observer);
    observer.observe(this._3.stage);
  }

  private _R(): boolean {
    const model = this._1;
    return model.needsRecompute === true
      && (model.data.length !== model.compiled.surfaces.length || model.dataResolution < model.compiled.spec.resolution);
  }

  private _S(): void {
    if (this._g === "DISPOSED" || this._a.disposed || !this._s) return;
    if (this._t || !this._R()) return;
    if (isContainerZeroWidth(this._3.stage, this._3.root)) return;

    const model = this._1;
    const spec = model.compiled.spec;
    const targetParams = this._b;
    if (model.baseZRange === null) {
      model.baseZRange = computeStablePlot3DZRange(model.compiled);
    }

    const token: FrameVersionToken = Object.freeze({
      instanceId: this.instanceId,
      generation: this._a.generation,
      revision: this._a.targetRevision,
      quality: "final",
    });
    this._t = true;
    this._am();

    const workerPool = this._2.samplingWorker;
    if (workerPool !== undefined) {
      void workerPool.samplePlot3DAsync(
        this.instanceId,
        model.compiled,
        targetParams,
        spec.resolution,
        model.baseZRange,
        { compileKey: this.compileKey, token },
      ).then((res) => {
        this._t = false;
        if (res.superseded || this._g === "DISPOSED" || this._a.disposed || !this._s) return;
        if (res.error !== undefined) {
          console.error("[FastViz] initial worker sampling failed:", res.error);
          this._ac(res.error);
          return;
        }
        const frame = buildPlot3DFrameCommit(
          model,
          token,
          targetParams,
          res.data,
          res.curvesData,
          res.pointsData,
          res.vectorsData,
          spec.resolution,
        );
        this._aa(frame);
      }).catch((error: unknown) => {
        this._t = false;
        const message = error instanceof Error ? error.message : String(error);
        console.error("[FastViz] initial async sampling failed", error);
        this._ac(message);
      });
      return;
    }

    this._w = { token, values: targetParams, resolution: spec.resolution };
    this._2.scheduler.request(this);
  }

  private async _T(priority: "auto" | "user"): Promise<void> {
    if (this._g !== "STATIC") return;
    if (priority === "auto" && performance.now() < this._y) return;
    this._g = "ACTIVATING";
    this._an();
    const id = ++this._h;
    const lease = this._2.contextPool.request(this, priority);
    if (lease === null) {
      this._g = "STATIC";
      this._an();
      return;
    }
    this._i = lease;
    this._2.diagnostics.inc("liveContexts");

    try {
      const modules = await loadThree();
      if (!this._U(id)) return;
      this._V(modules.THREE, modules.OrbitControls);
      if (!this._U(id)) {
        this._af(false);
        return;
      }
      this._ag();
      this._g = "LIVE";
      this._y = 0;
      this._z = null;
      this._3.staticLayer.hidden = true;
      this._3.liveLayer.hidden = false;
      this._an();
      this._2.scheduler.request(this);
      this._aj();
    } catch (error) {
      if (!this._U(id)) return;
      console.warn("[FastViz] WebGL activation failed; keeping the static preview", error);
      this._y = performance.now() + ACTIVATION_RETRY_COOLDOWN_MS;
      this._z = getUiStrings().hud.staticPreview;
      this._af(false);
      this._an();
    }
  }

  private _U(id: number): boolean { return id === this._h && this._g === "ACTIVATING"; }

  private _V(THREE: ThreeNamespace, OrbitControlsCtor: ThreeModules["OrbitControls"]): void {
    const { stage, liveLayer } = this._3;
    const doc = stage.ownerDocument;
    const win = doc.defaultView;
    if (win === null) throw new Error("3D 图表没有所属窗口。");

    liveLayer.replaceChildren();
    const descId = stage.dataset?.fvAriaDescId;
    const canvas = liveLayer.createEl("canvas", {
      cls: "fastviz-canvas",
      attr: descId !== undefined && descId.length > 0
        ? { role: "img", "aria-labelledby": descId }
        : { role: "img" },
    });
    this._p = canvas;
    canvas.addEventListener("webglcontextlost", this._ae);

    const width = Math.round(this._ah());
    const height = Math.round(this._ai());
    this._A = width;
    this._B = height;

    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: false });
    this._j = renderer;
    renderer.setPixelRatio(this._G(win));
    renderer.setSize(width, height, false);

    const scene = new THREE.Scene();
    this._k = scene;
    const initialView = clampView3D(this._1.view);
    this._1.view = initialView;
    const framing = this._N(width, height);
    const initialTarget = framing.target;
    const camera = new THREE.PerspectiveCamera(DEFAULT_FOV_3D, width / height, 0.01, 100);
    camera.up.set(0, 0, 1);
    camera.position.fromArray(framing.cameraPosition);
    camera.lookAt(initialTarget[0], initialTarget[1], initialTarget[2]);
    this._m = camera;

    scene.add(new THREE.HemisphereLight(0xffffff, 0x334155, 0.94));
    const keyLight = new THREE.DirectionalLight(0xffffff, 0.64);
    keyLight.position.set(0.55, 0.95, 1.15);
    const fillLight = new THREE.DirectionalLight(0xe0f2fe, 0.24);
    fillLight.position.set(-0.8, -0.6, 0.4);
    camera.add(keyLight);
    camera.add(fillLight);
    scene.add(camera);

    this._l = new Plot3DScene({
      THREE, renderer, scene, doc, model: this._1,
      diagnostics: this._2.diagnostics, ranges: this._e,
      getTheme: () => this._2.theme.current, getStyle: () => this._H(),
      getFinish: () => this._I(), getColormap: () => this._J(), getZRange: () => this._e.z,
    });

    const controls = new OrbitControlsCtor(camera, canvas);
    this._n = controls;
    controls.target.set(initialTarget[0], initialTarget[1], initialTarget[2]);
    controls.enableDamping = false;
    controls.enableZoom = this._q;
    controls.minDistance = CAMERA_MIN_DISTANCE * this._f;
    controls.maxDistance = CAMERA_MAX_DISTANCE * this._f;
    controls.minPolarAngle = (90 - CAMERA_MAX_PITCH) * Math.PI / 180;
    controls.maxPolarAngle = (90 - CAMERA_MIN_PITCH) * Math.PI / 180;
    const onChange = (): void => this._W();
    controls.update();
    controls.addEventListener("change", onChange);
    this._o = () => controls.removeEventListener("change", onChange);
  }

  private _W(): void {
    if (this._m === null || this._n === null || this._g === "DISPOSED") return;
    const targetVec = this._n.target;
    const offset = this._m.position.clone().sub(targetVec);
    const distance = offset.length();
    if (!(distance > 0)) return;
    const targetTuple: [number, number, number] = [targetVec.x, targetVec.y, targetVec.z];
    this._1.autoFrame = false;
    this._C = null;
    this._1.view = clampView3D({
      yaw: Math.atan2(offset.y, offset.x) * 180 / Math.PI,
      pitch: Math.asin(Math.max(-1, Math.min(1, offset.z / distance))) * 180 / Math.PI,
      distance: distance / this._f,
      ...(isNonZeroTarget(targetTuple) ? { target: targetTuple } : {}),
    });
    this._h0.updateGizmo(this._1.view);
    this._al();
    this._2.scheduler.request(this);
    this._aj();
  }

  private _X(view: View3D): void {
    this._Y(view, false);
  }

  private _Y(view: View3D, autoFrame: boolean): void {
    const nextView = clampView3D(view);
    this._1.autoFrame = autoFrame;
    if (!autoFrame) this._C = null;
    this._1.view = nextView;
    this._h0.updateGizmo(nextView);
    if (this._m === null || this._n === null) {
      clearLiveSnapshot(this._1);
      this._ao();
      return;
    }
    this._O(this._N(Math.round(this._ah()), Math.round(this._ai())));
    this._2.scheduler.request(this);
  }

  private _Z(): void {
    if (this._g === "DISPOSED") return;
    if (isContainerZeroWidth(this._3.stage, this._3.root)) return;
    if (this._s && this._R()) {
      this._S();
    }
    const width = Math.round(this._ah());
    const height = Math.round(this._ai());
    if (width <= 0 || height <= 0 || (width === this._A && height === this._B)) return;
    this._A = width;
    this._B = height;

    if (this._j === null || this._m === null) {
      clearLiveSnapshot(this._1);
      this._ao();
      return;
    }
    this._j.setSize(width, height, false);
    this._m.aspect = width / height;
    this._m.updateProjectionMatrix();
    if (this._M() && this._n !== null) {
      this._O(this._N(width, height));
    }
    this._2.scheduler.request(this);
  }

  private _aa(frame: Plot3DFrameCommit): boolean {
    const model = this._1;
    if (!commitPlot3DFrame(model, this._a, frame)) return false;

    const rangesChanged = !rangesEqual(this._e, frame.ranges);
    this._e = frame.ranges;
    this._h0.updateColorbar(this._e.z);
    this._h0.syncReadouts();
    this._0.onFloorAvailabilityChange?.();
    this._l?.updateData(this._e, rangesChanged);
    this._am();
    if (frame.token.quality === "final" && this._2.diagnostics.isEnabled()) {
      this._2.diagnostics.recordStage("finalFrame", 0, {
        instanceId: this.instanceId,
        generation: frame.token.generation,
        revision: frame.token.revision,
        quality: "final",
        outcome: "ok",
        work: frame.resolution,
      });
    }
    if (this._g === "LIVE") {
      this._2.scheduler.request(this);
    } else {
      this._0.drawStatic(this._2.theme.current);
      if (this._g === "STATIC" && this._s && !this._R() && !this._2.isMobile && this._2.settings().autoActivate) {
        void this._T("auto");
      }
    }
    return true;
  }

  private _ab(): void {
    const pending = this._w;
    if (pending === null) return;
    this._w = null;
    this._t = false;
    if (this._g === "DISPOSED" || this._a.disposed) return;
    try {
      if (__FASTVIZ_DEV__) console.debug(`[FastViz] sample ${this.instanceId}`);
      const model = this._1;
      const paramsCopy = [...pending.values];
      const data = samplePlot3D(model.compiled, paramsCopy, pending.resolution, model.baseZRange, {
        quality: pending.token.quality,
      });
      const extras = samplePlot3DExtras(model.compiled, paramsCopy);
      const frame = buildPlot3DFrameCommit(
        model,
        pending.token,
        pending.values,
        data,
        extras.curves,
        extras.points,
        extras.vectors,
        pending.resolution,
      );
      this._aa(frame);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error("[FastViz] parameter resampling failed", error);
      this._ac(message);
    }
  }

  private _ac(message: string): void {
    if (this._g === "DISPOSED" || this._a.disposed) return;
    delete this._3.root.dataset.updating;
    this._3.root.removeAttribute("aria-busy");
    const feedback = getActiveLocale() === "zh"
      ? `采样回退失败：${message}`
      : `Sampling fallback failed: ${message}`;
    this._h0.showHint(feedback);
    this._an();
  }

  private _ad(theme: ThemeInfo): void {
    this._l?.updateAxesTheme(theme);
    this._h0.updateColorbar(this._e.z);
    this._h0.updateLegendAppearance();
    this._0.onFloorAvailabilityChange?.();
    if (this._1.liveSnapshot !== null && this._1.liveSnapshot.mode !== theme.mode) {
      clearLiveSnapshot(this._1);
    }
    if (this._g === "LIVE") {
      this._l?.syncMaterials();
      this._l?.rebuildPointEntries();
      this._l?.rebuildVectorLabels();
      this._2.scheduler.request(this);
    }
  }

  private readonly _ae = (event: Event): void => {
    event.preventDefault();
    if (this._x || this._g === "DISPOSED") return;
    clearLiveSnapshot(this._1);
    this._af(false);
  };

  private _af(captureSnapshot: boolean): void {
    if (this._g === "DISPOSED") return;
    this._h += 1;
    this._ak();
    this._ab();
    this._u = false;

    let snapshotCaptured = false;
    if (captureSnapshot && this._g === "LIVE" && this._j !== null && this._k !== null && this._m !== null && this._p !== null) {
      try {
        this._D();
        this._j.render(this._k, this._m);
        clearLiveSnapshot(this._1);
        this._1.liveSnapshot = {
          url: this._p.toDataURL("image/png"),
          mode: this._2.theme.current.mode, style: this._H(),
          finish: this._I(), contours: this._1.contours,
          floorProjection: this._1.floorProjection,
          width: this._p.width, height: this._p.height,
        };
        snapshotCaptured = true;
        this._ao();
      } catch (error) {
        clearLiveSnapshot(this._1);
        console.warn("[FastViz] could not capture the last 3D frame", error);
      }
    }

    this._2.scheduler.cancel(this);
    if (this._o !== null) this._ap(this._o, "OrbitControls listener cleanup failed");
    this._o = null;
    if (this._n !== null) {
      this._ap(() => this._n?.dispose(), "OrbitControls disposal failed");
      this._n = null;
    }
    this._p?.removeEventListener("webglcontextlost", this._ae);
    this._l?.dispose();
    this._l = null;
    if (this._j !== null) {
      this._ap(() => this._j?.dispose(), "WebGL renderer disposal failed");
      this._x = true;
      this._ap(() => this._j?.forceContextLoss(), "WebGL context release failed");
      this._x = false;
    }
    this._j = null;
    this._k = null;
    this._m = null;
    this._p = null;
    this._3.liveLayer.replaceChildren();
    this._3.liveLayer.hidden = true;
    this._3.staticLayer.hidden = false;
    if (!snapshotCaptured && this._1.liveSnapshot === null) this._ao();

    const lease = this._i;
    this._i = null;
    if (lease !== null) {
      try { this._2.contextPool.release(lease); }
      catch (error) { console.error("[FastViz] failed to release a WebGL context lease", error); }
      finally { this._2.diagnostics.dec("liveContexts"); }
    }
    this._g = "STATIC";
    this._an();
  }

  private _ag(): void {
    if (this._j !== null && this._k !== null && this._m !== null) {
      this._D();
      this._j.render(this._k, this._m);
    }
  }

  private _ah(): number { return this._3.stage.clientWidth || this._3.root.clientWidth || 640; }
  private _ai(): number { return this._3.stage.clientHeight || this._1.compiled.spec.height; }

  private _aj(): void {
    this._ak();
    const idleReleaseMs = this._2.settings().idleReleaseMs;
    if (this._g !== "LIVE" || this._r || idleReleaseMs === 0) return;
    this._v = this._c.timeout(() => {
      this._v = null;
      if (!this._r && this._g === "LIVE") this._af(true);
    }, idleReleaseMs);
  }

  private _ak(): void {
    if (this._v === null) return;
    this._c.clearTimeout(this._v);
    this._v = null;
  }

  private _al(): void { if (this._i !== null) this._2.contextPool.touch(this._i); }

  private _am(): void {
    const updating = this._g !== "DISPOSED" && isFrameUpdating(this._a);
    if (updating) {
      this._3.root.dataset.updating = "true";
      this._3.root.setAttribute("aria-busy", "true");
    } else {
      delete this._3.root.dataset.updating;
      this._3.root.removeAttribute("aria-busy");
    }
    this._an();
  }

  private _an(): void {
    const updating = this._g !== "DISPOSED" && isFrameUpdating(this._a);
    const updatingText = updating ? (getActiveLocale() === "zh" ? "更新中…" : "Updating…") : null;
    const statusText = this._z !== null && updatingText !== null
      ? `${this._z} · ${updatingText}`
      : (updatingText ?? this._z);
    this._h0.syncBadge(this._g, statusText, this._2.settings().showDiagnosticsBadge);
  }

  private _ao(): void {
    try {
      this._A = Math.round(this._ah());
      this._B = Math.round(this._ai());
      this._0.drawStatic(this._2.theme.current);
    } catch (error) {
      console.error("[FastViz] failed to redraw the static 3D preview", error);
    }
  }

  private _ap(cleanup: () => void, message: string): void {
    try { cleanup(); } catch (error) { console.error(`[FastViz] ${message}`, error); }
  }
}
