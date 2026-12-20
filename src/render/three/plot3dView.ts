import type { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { getUiStrings } from "../../core/i18n";
import { cameraPosition } from "../../core/math";
import {
  clearLiveSnapshot, resolvePlot3DBounds, resolvePlot3DColormap, resolvePlot3DFinish,
  resolvePlot3DStyle, samplePlot3D, samplePlot3DExtras, type Plot3DModel,
} from "../../core/runtime/plotModel";
import { ResourceBag } from "../../core/runtime/resourceBag";
import type {
  Colormap, Curve3DData, Plot3DFinish, PlotStyle, Point3DData,
  Range, SurfaceData, ThemeInfo, Vector3DData, View3D,
} from "../../core/types";
import type { Services } from "../../main";
import type { PlotContainerElements } from "../ui/container";
import { loadThree, type ThreeModules } from "./loadThree";
import { Plot3DHud } from "./plot3dHud";
import { Plot3DScene } from "./plot3dScene";
import { Plot3DStaticOrbit } from "./plot3dStaticOrbit";
import type { PerspectiveCamera, Scene, ThreeNamespace, WebGLRenderer } from "./threeSubset";

type ControllerState = "STATIC" | "ACTIVATING" | "LIVE" | "DISPOSED";
declare const __FASTVIZ_DEV__: boolean;

let nextControllerId = 1;
const BOX_RADIUS = Math.sqrt(1 + 1 + 0.49);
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

export interface Plot3DControllerOptions {
  model: Plot3DModel;
  elements: PlotContainerElements;
  services: Services;
  drawStatic(theme: ThemeInfo): void;
}

/** Coordinates the WebGL context lease state machine, HUD, static orbit, and parameter updates. */
export class Plot3DController {
  readonly id = `fastviz-3d-${nextControllerId++}`;
  private readonly resources: ResourceBag;
  private readonly hud: Plot3DHud;
  private readonly staticOrbit: Plot3DStaticOrbit;
  private ranges: { x: Range; y: Range; z: Range };
  private readonly radius = BOX_RADIUS;
  private state: ControllerState = "STATIC";
  private activationId = 0;
  private lease: ReturnType<Services["contextPool"]["request"]> = null;
  private renderer: WebGLRenderer | null = null;
  private scene: Scene | null = null;
  private sceneManager: Plot3DScene | null = null;
  private camera: PerspectiveCamera | null = null;
  private controls: OrbitControls | null = null;
  private controlsChangeCleanup: (() => void) | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private zoomRequested = false;
  private pointerInside = false;
  private pendingStaticDraw = false;
  private idleTimer: number | null = null;
  private pendingParamUpdate: { values: number[]; resolution: number } | null = null;
  private paramRequestToken = 0;
  private latestAppliedParamToken = 0;
  private suppressContextLoss = false;
  private failedUntil = 0;
  private fallbackBadgeText: string | null = null;
  private lastWidth = 0;
  private lastHeight = 0;

  constructor(private readonly options: Plot3DControllerOptions) {
    this.resources = new ResourceBag(options.services.diagnostics);
    this.ranges = rangesForModel(options.model);
    this.lastWidth = Math.round(this.stageWidth());
    this.lastHeight = Math.round(this.stageHeight());
    try {
      this.hud = new Plot3DHud({
        root: options.elements.root, stage: options.elements.stage,
        hint: options.elements.hint, badge: options.elements.badge,
        model: options.model, resources: this.resources,
        getStyle: () => this.activeStyle(), getFinish: () => this.activeFinish(),
        getColormap: () => this.activeColormap(), getTheme: () => this.options.services.theme.current,
        onApplyView: (view) => this.applyView(view), onResetView: () => this.resetView(),
        onZoomBy: (factor) => this.zoomBy(factor),
        onSurfaceVisibilityChange: () => {
          clearLiveSnapshot(this.options.model);
          if (this.state === "LIVE") {
            this.sceneManager?.syncSurfaceVisibility();
            this.options.services.scheduler.request(this);
          } else {
            this.drawStaticSafely();
          }
        },
      });
      this.staticOrbit = new Plot3DStaticOrbit({
        root: options.elements.root, stage: options.elements.stage, params: options.elements.params,
        model: options.model, resources: this.resources, isMobile: Boolean(options.services.isMobile),
        isStaticOrActivating: () => this.state === "STATIC" || this.state === "ACTIVATING",
        getLiveCanvas: () => this.canvas,
        onStaticViewChange: () => this.handleStaticOrbitViewChange(),
        onApplyView: (view) => this.applyView(view), onResetView: () => this.resetView(),
        onUserActivate: () => { this.clearIdleTimer(); this.touchLease(); void this.activate("user"); },
        onPointerPresenceChange: (inside, zoomEnabled) => this.handlePointerPresence(inside, zoomEnabled),
      });
      this.registerVisibility();
      this.resources.add(options.services.theme.subscribe((theme) => this.handleTheme(theme)));
      this.hud.updateHud(options.model.view, this.ranges.z);
      this.syncBadge();
      this.hud.showHint(getUiStrings().hud.hint3dDefault);
    } catch (error) {
      this.resources.dispose();
      throw error;
    }
  }

  get currentState(): ControllerState { return this.state; }
  onRevoke(): void { this.release(true); }

  dispose(): void {
    if (this.state === "DISPOSED") return;
    this.release(true);
    this.state = "DISPOSED";
    this.resources.dispose();
    this.hud.dispose();
  }

  renderFrame(): void {
    this.processPendingParamUpdate();
    if (this.state !== "LIVE" || this.renderer === null || this.scene === null || this.camera === null) {
      if (this.pendingStaticDraw) {
        this.pendingStaticDraw = false;
        this.drawStaticSafely();
      }
      return;
    }
    this.pendingStaticDraw = false;
    this.renderer.render(this.scene, this.camera);
  }

  queueParameterUpdate(values: number[], fullResolution: boolean): void {
    if (this.state === "DISPOSED") return;
    const spec = this.options.model.compiled.spec;
    const paramValues = values.map((v, i) => {
      const p = spec.params[i];
      return p === undefined ? v : Math.min(p.max, Math.max(p.min, v));
    });
    const resolution = fullResolution ? spec.resolution : Math.max(20, Math.floor(spec.resolution / 2));
    this.options.model.paramValues = paramValues;
    clearLiveSnapshot(this.options.model);
    this.touchLease();
    if (this.state === "STATIC") void this.activate("user");

    const workerPool = this.options.services.samplingWorker;
    if (workerPool !== undefined) {
      this.pendingParamUpdate = null;
      const reqToken = ++this.paramRequestToken;
      if (__FASTVIZ_DEV__) console.debug(`[FastViz] worker sample ${this.options.model.key}`);
      void workerPool.samplePlot3DAsync(
        this.options.model.key, this.options.model.compiled, paramValues, resolution, this.options.model.baseZRange,
      ).then((res) => {
        if (res.superseded || this.state === "DISPOSED" || reqToken < this.latestAppliedParamToken) return;
        this.latestAppliedParamToken = reqToken;
        this.applySampledData(res.data, res.curvesData, res.pointsData, res.vectorsData, resolution);
        if (this.state === "LIVE") this.options.services.scheduler.request(this);
      }).catch((error: unknown) => { console.error("[FastViz] async parameter resampling failed", error); });
    } else {
      this.pendingParamUpdate = { values: paramValues, resolution };
      this.options.services.scheduler.request(this);
    }
    this.scheduleIdleRelease();
  }

  resetView(): void { this.applyView({ ...this.options.model.compiled.spec.view }); }

  zoomBy(factor: number): void {
    this.applyView({ ...this.options.model.view, distance: Math.min(10, Math.max(1.2, this.options.model.view.distance * factor)) });
  }

  setWireframe(enabled: boolean): void {
    if (this.state === "DISPOSED" || this.options.model.wireframe === enabled) return;
    this.options.model.wireframe = enabled;
    clearLiveSnapshot(this.options.model);
    if (this.state === "LIVE") {
      this.sceneManager?.updateData(this.ranges, true);
      this.options.services.scheduler.request(this);
    } else {
      this.drawStaticSafely();
    }
  }

  setStyleOverride(style: PlotStyle | null, options?: { resetToDefault?: boolean }): void {
    if (this.state === "DISPOSED") return;
    const specStyle = this.options.model.compiled.spec.style ?? null;
    if (style === null) {
      this.options.model.styleOverride = null;
      this.options.model.styleReset = options?.resetToDefault === true;
    } else {
      this.options.model.styleReset = false;
      this.options.model.styleOverride = specStyle !== null && style === specStyle ? null : style;
    }
    clearLiveSnapshot(this.options.model);
    this.refreshAppearance();
  }

  setFinishOverride(finish: Plot3DFinish | null, options?: { resetToDefault?: boolean }): void {
    if (this.state === "DISPOSED") return;
    const specFinish = this.options.model.compiled.spec.finish ?? null;
    if (finish === null) {
      this.options.model.finishOverride = null;
      this.options.model.finishReset = options?.resetToDefault === true;
    } else {
      this.options.model.finishReset = false;
      this.options.model.finishOverride = specFinish !== null && finish === specFinish ? null : finish;
    }
    clearLiveSnapshot(this.options.model);
    this.refreshAppearance();
  }

  setColormapReset(reset: boolean): void {
    if (this.state === "DISPOSED") return;
    this.options.model.colormapReset = reset;
    clearLiveSnapshot(this.options.model);
    this.refreshAppearance();
  }

  setContours(enabled: boolean): void {
    if (this.state === "DISPOSED" || this.options.model.contours === enabled) return;
    this.options.model.contours = enabled;
    clearLiveSnapshot(this.options.model);
    this.refreshAppearance();
  }

  setFloorProjection(enabled: boolean): void {
    if (this.state === "DISPOSED" || this.options.model.floorProjection === enabled) return;
    this.options.model.floorProjection = enabled;
    clearLiveSnapshot(this.options.model);
    this.refreshAppearance();
  }

  refreshSettings(): void {
    if (this.state === "DISPOSED") return;
    this.syncBadge();
    const win = this.options.elements.stage.ownerDocument.defaultView;
    if (this.renderer !== null && win !== null) this.renderer.setPixelRatio(this.effectivePixelRatio(win));
    this.refreshAppearance();
    this.scheduleIdleRelease();
  }

  async exportBlob(): Promise<Blob | null> {
    if (this.state !== "LIVE" || this.canvas === null || this.renderer === null) return null;
    this.renderFrameOnce();
    return Plot3DHud.exportCanvasPngBlob(this.canvas, this.options.services.theme.current.backgroundColor);
  }

  private effectivePixelRatio(win: Window): number {
    const maxRatio = this.options.services.settings().maxPixelRatio;
    return Math.min(win.devicePixelRatio || 1, this.options.services.isMobile ? Math.min(maxRatio, 2) : maxRatio);
  }

  private activeStyle(): PlotStyle { return resolvePlot3DStyle(this.options.model, this.options.services.settings().defaultPlotStyle); }
  private activeFinish(): Plot3DFinish { return resolvePlot3DFinish(this.options.model, this.options.services.settings().defaultPlot3DFinish); }
  private activeColormap(): Colormap { return resolvePlot3DColormap(this.options.model, this.options.services.settings().defaultPlotStyle); }

  private handlePointerPresence(inside: boolean, zoomEnabled?: boolean): void {
    this.pointerInside = inside;
    if (inside) {
      this.clearIdleTimer();
      this.touchLease();
      if (zoomEnabled === true) {
        this.zoomRequested = true;
        if (this.controls !== null) this.controls.enableZoom = true;
        this.hud.showHint(getUiStrings().hud.hintZoomEnabled);
      }
    } else {
      if (zoomEnabled === false) {
        this.zoomRequested = false;
        if (this.controls !== null) this.controls.enableZoom = false;
        this.hud.hideHint();
      }
      this.scheduleIdleRelease();
    }
  }

  private refreshAppearance(): void {
    this.hud.syncDataset();
    this.hud.updateColorbar(this.ranges.z);
    this.hud.updateLegendAppearance();
    if (this.state === "LIVE") {
      this.sceneManager?.syncMaterials();
      this.sceneManager?.updateData(this.ranges, false);
      this.sceneManager?.rebuildPointEntries();
      this.sceneManager?.rebuildVectorLabels();
      this.options.services.scheduler.request(this);
    } else {
      this.drawStaticSafely();
    }
  }

  private handleStaticOrbitViewChange(): void {
    const view = this.options.model.view;
    this.hud.updateGizmo(view);
    if (this.state === "LIVE" && this.camera !== null && this.controls !== null) {
      this.controls.target.set(0, 0, 0);
      this.camera.position.fromArray(cameraPosition(view, this.radius));
      this.camera.lookAt(0, 0, 0);
      this.controls.update();
      this.touchLease();
      this.options.services.scheduler.request(this);
      this.scheduleIdleRelease();
      return;
    }
    this.pendingStaticDraw = true;
    this.options.services.scheduler.request(this);
  }

  private registerVisibility(): void {
    this.resources.add(this.options.services.visibility.observe(this.options.elements.stage, (visible) => {
      if (visible) {
        if (!this.options.services.isMobile && this.options.services.settings().autoActivate) void this.activate("auto");
      } else {
        this.staticOrbit.setTouchActive(false);
        if (this.state === "LIVE" || this.state === "ACTIVATING") this.release(true);
      }
    }));

    const win = this.options.elements.stage.ownerDocument.defaultView as (Window & { ResizeObserver?: typeof ResizeObserver }) | null;
    const Observer = win?.ResizeObserver ?? null;
    if (Observer === null) return;
    const observer = new Observer(() => this.handleResize());
    this.resources.observe(observer);
    observer.observe(this.options.elements.stage);
  }

  private async activate(priority: "auto" | "user"): Promise<void> {
    if (this.state !== "STATIC") return;
    if (priority === "auto" && performance.now() < this.failedUntil) return;
    this.state = "ACTIVATING";
    this.syncBadge();
    const id = ++this.activationId;
    const lease = this.options.services.contextPool.request(this, priority);
    if (lease === null) {
      this.state = "STATIC";
      this.syncBadge();
      return;
    }
    this.lease = lease;
    this.options.services.diagnostics.inc("liveContexts");

    try {
      const modules = await loadThree();
      if (!this.isActivationCurrent(id)) return;
      this.createRuntime(modules.THREE, modules.OrbitControls);
      if (!this.isActivationCurrent(id)) {
        this.release(false);
        return;
      }
      this.renderFrameOnce();
      this.state = "LIVE";
      this.failedUntil = 0;
      this.fallbackBadgeText = null;
      this.options.elements.staticLayer.hidden = true;
      this.options.elements.liveLayer.hidden = false;
      this.syncBadge();
      this.options.services.scheduler.request(this);
      this.scheduleIdleRelease();
    } catch (error) {
      if (!this.isActivationCurrent(id)) return;
      console.warn("[FastViz] WebGL activation failed; keeping the static preview", error);
      this.failedUntil = performance.now() + ACTIVATION_RETRY_COOLDOWN_MS;
      this.fallbackBadgeText = getUiStrings().hud.staticPreview;
      this.release(false);
      this.syncBadge();
    }
  }

  private isActivationCurrent(id: number): boolean { return id === this.activationId && this.state === "ACTIVATING"; }

  private createRuntime(THREE: ThreeNamespace, OrbitControlsCtor: ThreeModules["OrbitControls"]): void {
    const { stage, liveLayer } = this.options.elements;
    const doc = stage.ownerDocument;
    const win = doc.defaultView;
    if (win === null) throw new Error("3D 图表没有所属窗口。");

    liveLayer.replaceChildren();
    const canvas = liveLayer.createEl("canvas", {
      cls: "fastviz-canvas",
      attr: { role: "img", "aria-label": stage.getAttribute("aria-label") ?? "可交互 3D 曲面图" },
    });
    this.canvas = canvas;
    canvas.addEventListener("webglcontextlost", this.handleContextLost);

    const width = Math.round(this.stageWidth());
    const height = Math.round(this.stageHeight());
    this.lastWidth = width;
    this.lastHeight = height;

    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: false });
    this.renderer = renderer;
    renderer.setPixelRatio(this.effectivePixelRatio(win));
    renderer.setSize(width, height, false);

    const scene = new THREE.Scene();
    this.scene = scene;
    const camera = new THREE.PerspectiveCamera(35, width / height, 0.01, 100);
    camera.up.set(0, 0, 1);
    camera.position.fromArray(cameraPosition(this.options.model.view, this.radius));
    camera.lookAt(0, 0, 0);
    this.camera = camera;

    scene.add(new THREE.HemisphereLight(0xffffff, 0x334155, 0.94));
    const keyLight = new THREE.DirectionalLight(0xffffff, 0.64);
    keyLight.position.set(0.55, 0.95, 1.15);
    const fillLight = new THREE.DirectionalLight(0xe0f2fe, 0.24);
    fillLight.position.set(-0.8, -0.6, 0.4);
    camera.add(keyLight);
    camera.add(fillLight);
    scene.add(camera);

    this.sceneManager = new Plot3DScene({
      THREE, renderer, scene, doc, model: this.options.model,
      diagnostics: this.options.services.diagnostics, ranges: this.ranges,
      getTheme: () => this.options.services.theme.current, getStyle: () => this.activeStyle(),
      getFinish: () => this.activeFinish(), getColormap: () => this.activeColormap(), getZRange: () => this.ranges.z,
    });

    const controls = new OrbitControlsCtor(camera, canvas);
    this.controls = controls;
    controls.target.set(0, 0, 0);
    controls.enableDamping = false;
    controls.enableZoom = this.zoomRequested;
    controls.minDistance = 1.2 * this.radius;
    controls.maxDistance = 10 * this.radius;
    const onChange = (): void => this.handleControlsChange();
    controls.update();
    controls.addEventListener("change", onChange);
    this.controlsChangeCleanup = () => controls.removeEventListener("change", onChange);
  }

  private handleControlsChange(): void {
    if (this.camera === null || this.controls === null || this.state === "DISPOSED") return;
    const offset = this.camera.position.clone().sub(this.controls.target);
    const distance = offset.length();
    if (!(distance > 0)) return;
    this.options.model.view = {
      yaw: Math.atan2(offset.y, offset.x) * 180 / Math.PI,
      pitch: Math.asin(Math.max(-1, Math.min(1, offset.z / distance))) * 180 / Math.PI,
      distance: distance / this.radius,
    };
    this.hud.updateGizmo(this.options.model.view);
    this.touchLease();
    this.options.services.scheduler.request(this);
    this.scheduleIdleRelease();
  }

  private applyView(view: View3D): void {
    this.options.model.view = view;
    this.hud.updateGizmo(view);
    if (this.camera === null || this.controls === null) {
      clearLiveSnapshot(this.options.model);
      this.drawStaticSafely();
      return;
    }
    this.controls.target.set(0, 0, 0);
    this.camera.position.fromArray(cameraPosition(view, this.radius));
    this.camera.lookAt(0, 0, 0);
    this.controls.update();
    this.options.services.scheduler.request(this);
  }

  private handleResize(): void {
    if (this.state === "DISPOSED") return;
    const width = Math.round(this.stageWidth());
    const height = Math.round(this.stageHeight());
    if (width <= 0 || height <= 0 || (width === this.lastWidth && height === this.lastHeight)) return;
    this.lastWidth = width;
    this.lastHeight = height;

    if (this.renderer === null || this.camera === null) {
      if (this.options.model.liveSnapshot === null) this.drawStaticSafely();
      return;
    }
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.options.services.scheduler.request(this);
  }

  private applySampledData(
    data: SurfaceData[], curvesData: Curve3DData[], pointsData: Point3DData[],
    vectorsData: Vector3DData[], resolution: number,
  ): void {
    const model = this.options.model;
    model.data = data;
    model.curvesData = curvesData;
    model.pointsData = pointsData;
    model.vectorsData = vectorsData;
    model.dataResolution = resolution;

    const nextRanges = rangesForModel(model);
    const rangesChanged = !rangesEqual(this.ranges, nextRanges);
    this.ranges = nextRanges;
    this.hud.updateColorbar(this.ranges.z);
    this.sceneManager?.updateData(this.ranges, rangesChanged);
    if (this.state !== "LIVE") this.options.drawStatic(this.options.services.theme.current);
  }

  private processPendingParamUpdate(): void {
    const pending = this.pendingParamUpdate;
    if (pending === null) return;
    this.pendingParamUpdate = null;
    try {
      if (__FASTVIZ_DEV__) console.debug(`[FastViz] sample ${this.options.model.key}`);
      const model = this.options.model;
      const data = samplePlot3D(model.compiled, pending.values, pending.resolution, model.baseZRange);
      const extras = samplePlot3DExtras(model.compiled, pending.values);
      this.applySampledData(data, extras.curves, extras.points, extras.vectors, pending.resolution);
    } catch (error) {
      console.error("[FastViz] parameter resampling failed", error);
    }
  }

  private handleTheme(theme: ThemeInfo): void {
    this.sceneManager?.updateAxesTheme(theme);
    this.hud.updateLegendAppearance();
    if (this.options.model.liveSnapshot !== null && this.options.model.liveSnapshot.mode !== theme.mode) {
      clearLiveSnapshot(this.options.model);
    }
    if (this.state === "LIVE") {
      this.sceneManager?.syncMaterials();
      this.sceneManager?.rebuildPointEntries();
      this.sceneManager?.rebuildVectorLabels();
      this.options.services.scheduler.request(this);
    }
  }

  private readonly handleContextLost = (event: Event): void => {
    event.preventDefault();
    if (this.suppressContextLoss || this.state === "DISPOSED") return;
    clearLiveSnapshot(this.options.model);
    this.release(false);
  };

  private release(captureSnapshot: boolean): void {
    if (this.state === "DISPOSED") return;
    this.activationId += 1;
    this.clearIdleTimer();
    this.processPendingParamUpdate();
    this.pendingStaticDraw = false;

    let snapshotCaptured = false;
    if (captureSnapshot && this.state === "LIVE" && this.renderer !== null && this.scene !== null && this.camera !== null && this.canvas !== null) {
      try {
        this.renderer.render(this.scene, this.camera);
        clearLiveSnapshot(this.options.model);
        this.options.model.liveSnapshot = {
          url: this.canvas.toDataURL("image/png"),
          mode: this.options.services.theme.current.mode, style: this.activeStyle(),
          finish: this.activeFinish(), contours: this.options.model.contours,
          floorProjection: this.options.model.floorProjection,
          width: this.canvas.width, height: this.canvas.height,
        };
        snapshotCaptured = true;
        this.drawStaticSafely();
      } catch (error) {
        clearLiveSnapshot(this.options.model);
        console.warn("[FastViz] could not capture the last 3D frame", error);
      }
    }

    this.options.services.scheduler.cancel(this);
    if (this.controlsChangeCleanup !== null) this.runCleanup(this.controlsChangeCleanup, "OrbitControls listener cleanup failed");
    this.controlsChangeCleanup = null;
    if (this.controls !== null) {
      this.runCleanup(() => this.controls?.dispose(), "OrbitControls disposal failed");
      this.controls = null;
    }
    this.canvas?.removeEventListener("webglcontextlost", this.handleContextLost);
    this.sceneManager?.dispose();
    this.sceneManager = null;
    if (this.renderer !== null) {
      this.runCleanup(() => this.renderer?.dispose(), "WebGL renderer disposal failed");
      this.suppressContextLoss = true;
      this.runCleanup(() => this.renderer?.forceContextLoss(), "WebGL context release failed");
      this.suppressContextLoss = false;
    }
    this.renderer = null;
    this.scene = null;
    this.camera = null;
    this.canvas = null;
    this.options.elements.liveLayer.replaceChildren();
    this.options.elements.liveLayer.hidden = true;
    this.options.elements.staticLayer.hidden = false;
    if (!snapshotCaptured && this.options.model.liveSnapshot === null) this.drawStaticSafely();

    const lease = this.lease;
    this.lease = null;
    if (lease !== null) {
      try { this.options.services.contextPool.release(lease); }
      catch (error) { console.error("[FastViz] failed to release a WebGL context lease", error); }
      finally { this.options.services.diagnostics.dec("liveContexts"); }
    }
    this.state = "STATIC";
    this.syncBadge();
  }

  private renderFrameOnce(): void {
    if (this.renderer !== null && this.scene !== null && this.camera !== null) this.renderer.render(this.scene, this.camera);
  }

  private stageWidth(): number { return this.options.elements.stage.clientWidth || this.options.elements.root.clientWidth || 640; }
  private stageHeight(): number { return this.options.elements.stage.clientHeight || this.options.model.compiled.spec.height; }

  private scheduleIdleRelease(): void {
    this.clearIdleTimer();
    const idleReleaseMs = this.options.services.settings().idleReleaseMs;
    if (this.state !== "LIVE" || this.pointerInside || idleReleaseMs === 0) return;
    this.idleTimer = this.resources.timeout(() => {
      this.idleTimer = null;
      if (!this.pointerInside && this.state === "LIVE") this.release(true);
    }, idleReleaseMs);
  }

  private clearIdleTimer(): void {
    if (this.idleTimer === null) return;
    this.resources.clearTimeout(this.idleTimer);
    this.idleTimer = null;
  }

  private touchLease(): void { if (this.lease !== null) this.options.services.contextPool.touch(this.lease); }
  private syncBadge(): void { this.hud.syncBadge(this.state, this.fallbackBadgeText, this.options.services.settings().showDiagnosticsBadge); }

  private drawStaticSafely(): void {
    try {
      this.lastWidth = Math.round(this.stageWidth());
      this.lastHeight = Math.round(this.stageHeight());
      this.options.drawStatic(this.options.services.theme.current);
    } catch (error) {
      console.error("[FastViz] failed to redraw the static 3D preview", error);
    }
  }

  private runCleanup(cleanup: () => void, message: string): void {
    try { cleanup(); } catch (error) { console.error(`[FastViz] ${message}`, error); }
  }
}
