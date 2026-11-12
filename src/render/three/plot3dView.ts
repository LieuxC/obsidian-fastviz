import type { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { cameraPosition, makeBoxTransform } from "../../core/math";
import { clearLiveSnapshot, samplePlot3D, type Plot3DModel } from "../../core/runtime/plotModel";
import { ResourceBag } from "../../core/runtime/resourceBag";
import type { Range, ThemeInfo, View3D } from "../../core/types";
import type { Services } from "../../main";
import type { PlotContainerElements } from "../ui/container";
import { createAxes3D, type Axes3D } from "./axes3d";
import { loadThree, type ThreeModules } from "./loadThree";
import { buildSurfaceGeometry, disposeSurfaceGeometry, updateSurfaceGeometry } from "./surfaceGeometry";

type ThreeNamespace = typeof import("three");
type ControllerState = "STATIC" | "ACTIVATING" | "LIVE" | "DISPOSED";

declare const __FASTVIZ_DEV__: boolean;

let nextControllerId = 1;
const BOX_RADIUS = Math.sqrt(1 + 1 + 0.49);

function unionRange(ranges: Range[]): Range {
  if (ranges.length === 0) return { min: -1, max: 1 };
  return {
    min: Math.min(...ranges.map((range) => range.min)),
    max: Math.max(...ranges.map((range) => range.max)),
  };
}

function rangesForModel(model: Plot3DModel): { x: Range; y: Range; z: Range } {
  return {
    x: unionRange(model.data.map((surface) => surface.bounds.x)),
    y: unionRange(model.data.map((surface) => surface.bounds.y)),
    z: unionRange(model.data.map((surface) => surface.bounds.z)),
  };
}

function resizeObserverFor(win: Window): typeof ResizeObserver | null {
  const ownerWindow = win as Window & { ResizeObserver?: typeof ResizeObserver };
  return ownerWindow.ResizeObserver ?? null;
}

export interface Plot3DControllerOptions {
  model: Plot3DModel;
  elements: PlotContainerElements;
  services: Services;
  drawStatic(theme: ThemeInfo): void;
}

/** Owns the optional WebGL view while the PlotChild owns its static fallback. */
export class Plot3DController {
  readonly id = `fastviz-3d-${nextControllerId++}`;
  private readonly resources: ResourceBag;
  private ranges: { x: Range; y: Range; z: Range };
  private readonly radius = BOX_RADIUS;
  private state: ControllerState = "STATIC";
  private activationId = 0;
  private lease: ReturnType<Services["contextPool"]["request"]> = null;
  private renderer: import("three").WebGLRenderer | null = null;
  private scene: import("three").Scene | null = null;
  private camera: import("three").PerspectiveCamera | null = null;
  private THREE: ThreeNamespace | null = null;
  private controls: OrbitControls | null = null;
  private controlsChangeCleanup: (() => void) | null = null;
  private axes: Axes3D | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private surfaceGeometries: import("three").BufferGeometry[] = [];
  private surfaceMeshes: Array<{ solid: import("three").Mesh; wire: import("three").Mesh | null }> = [];
  private materials: import("three").Material[] = [];
  private wireMaterial: import("three").MeshBasicMaterial | null = null;
  private zoomRequested = false;
  private pointerInside = false;
  private hintTimer: number | null = null;
  private fadeTimer: number | null = null;
  private idleTimer: number | null = null;
  private pendingParamUpdate: { values: number[]; resolution: number } | null = null;
  private suppressContextLoss = false;

  constructor(private readonly options: Plot3DControllerOptions) {
    this.resources = new ResourceBag(options.services.diagnostics);
    this.ranges = rangesForModel(options.model);
    try {
      this.registerEvents();
      this.registerVisibility();
      this.resources.add(options.services.theme.subscribe((theme) => this.handleTheme(theme)));
      this.showHint("点击后可滚轮缩放");
    } catch (error) {
      this.resources.dispose();
      throw error;
    }
  }

  get currentState(): ControllerState {
    return this.state;
  }

  onRevoke(): void {
    this.release(true);
  }

  dispose(): void {
    if (this.state === "DISPOSED") return;
    this.release(true);
    this.state = "DISPOSED";
    this.resources.dispose();
  }

  renderFrame(): void {
    this.processPendingParamUpdate();
    if (this.state !== "LIVE" || this.renderer === null || this.scene === null || this.camera === null) return;
    this.renderer.render(this.scene, this.camera);
  }

  queueParameterUpdate(values: number[], fullResolution: boolean): void {
    if (this.state === "DISPOSED") return;
    const spec = this.options.model.compiled.spec;
    const paramValues = values.map((value, index) => {
      const param = spec.params[index];
      return param === undefined ? value : Math.min(param.max, Math.max(param.min, value));
    });
    this.options.model.paramValues = paramValues;
    clearLiveSnapshot(this.options.model);
    this.pendingParamUpdate = {
      values: paramValues,
      resolution: fullResolution ? spec.resolution : Math.max(20, Math.floor(spec.resolution / 2)),
    };
    this.options.services.scheduler.request(this);
  }

  resetView(): void {
    this.applyView({ ...this.options.model.compiled.spec.view });
  }

  async exportBlob(): Promise<Blob | null> {
    if (this.state !== "LIVE" || this.canvas === null || this.renderer === null) return null;
    this.renderFrameOnce();
    const canvas = this.canvas;
    return new Promise((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob === null) reject(new Error("浏览器未能生成 PNG 数据。"));
        else resolve(blob);
      }, "image/png");
    });
  }

  private registerEvents(): void {
    const { stage } = this.options.elements;
    this.resources.listen(stage, "pointerenter", () => {
      this.pointerInside = true;
      this.clearIdleTimer();
      this.touchLease();
      void this.activate("user");
    });
    this.resources.listen(stage, "pointerdown", () => {
      this.pointerInside = true;
      this.zoomRequested = true;
      this.touchLease();
      if (this.controls !== null) this.controls.enableZoom = true;
      this.showHint("滚轮缩放已启用");
      void this.activate("user");
    });
    this.resources.listen(stage, "pointerleave", () => {
      this.pointerInside = false;
      this.zoomRequested = false;
      if (this.controls !== null) this.controls.enableZoom = false;
      this.hideHint();
      this.scheduleIdleRelease();
    });
    this.resources.listen(stage, "focus", () => {
      void this.activate("user");
    });
    this.resources.listen(stage, "dblclick", ((event: MouseEvent) => {
      event.preventDefault();
      this.resetView();
    }) as EventListener);
    this.resources.listen(stage, "keydown", ((event: KeyboardEvent) => this.handleKeyDown(event)) as EventListener);
  }

  private registerVisibility(): void {
    const unobserve = this.options.services.visibility.observe(
      this.options.elements.stage,
      (visible) => {
        if (visible) {
          if (this.options.services.settings().autoActivate) void this.activate("auto");
        } else if (this.state === "LIVE" || this.state === "ACTIVATING") {
          this.release(true);
        }
      },
    );
    this.resources.add(unobserve);

    const win = this.options.elements.stage.ownerDocument.defaultView;
    if (win === null) return;
    const Observer = resizeObserverFor(win);
    if (Observer === null) return;
    const observer = new Observer(() => this.handleResize());
    this.resources.observe(observer);
    observer.observe(this.options.elements.stage);
  }

  private async activate(priority: "auto" | "user"): Promise<void> {
    if (this.state !== "STATIC") return;
    this.state = "ACTIVATING";
    const id = ++this.activationId;
    const lease = this.options.services.contextPool.request(this, priority);
    if (lease === null) {
      this.state = "STATIC";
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
      this.options.elements.staticLayer.hidden = true;
      this.options.elements.liveLayer.hidden = false;
      this.options.elements.badge.hidden = true;
      this.options.services.scheduler.request(this);
      this.scheduleIdleRelease();
    } catch (error) {
      if (!this.isActivationCurrent(id)) return;
      console.warn("[FastViz] WebGL activation failed; keeping the static preview", error);
      this.release(false);
      this.showBadge("静态预览");
    }
  }

  private isActivationCurrent(id: number): boolean {
    return id === this.activationId && this.state === "ACTIVATING";
  }

  private createRuntime(THREE: ThreeNamespace, OrbitControlsCtor: ThreeModules["OrbitControls"]): void {
    const { stage, liveLayer } = this.options.elements;
    const doc = stage.ownerDocument;
    const win = doc.defaultView;
    if (win === null) throw new Error("3D 图表没有所属窗口。");

    const canvas = doc.createElement("canvas");
    canvas.className = "fastviz-canvas";
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", stage.getAttribute("aria-label") ?? "可交互 3D 曲面图");
    liveLayer.replaceChildren(canvas);
    this.canvas = canvas;
    canvas.addEventListener("webglcontextlost", this.handleContextLost);

    const settings = this.options.services.settings();
    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: false,
    });
    this.renderer = renderer;
    renderer.setPixelRatio(Math.min(win.devicePixelRatio || 1, settings.maxPixelRatio));
    renderer.setSize(this.stageWidth(), this.stageHeight(), false);

    const scene = new THREE.Scene();
    this.scene = scene;
    this.THREE = THREE;
    const camera = new THREE.PerspectiveCamera(35, this.stageWidth() / this.stageHeight(), 0.01, 100);
    camera.up.set(0, 0, 1);
    camera.position.fromArray(cameraPosition(this.options.model.view, this.radius));
    camera.lookAt(0, 0, 0);
    this.camera = camera;
    scene.add(new THREE.HemisphereLight(0xffffff, 0x444444, 0.9));
    const directional = new THREE.DirectionalLight(0xffffff, 0.6);
    directional.position.set(0.5, 1, 1);
    camera.add(directional);
    scene.add(camera);

    const spec = this.options.model.compiled.spec;
    const surfaceMaterial = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    this.materials.push(surfaceMaterial);
    const wireMaterial = spec.wireframe
      ? new THREE.MeshBasicMaterial({
        wireframe: true,
        color: this.options.services.theme.current.mutedColor,
        transparent: true,
        opacity: 0.35,
      })
      : null;
    if (wireMaterial !== null) {
      this.materials.push(wireMaterial);
      this.wireMaterial = wireMaterial;
    }

    const box = makeBoxTransform(this.ranges);
    const zRange = this.options.model.data[0]?.zRange ?? spec.z ?? { min: -1, max: 1 };
    for (const surface of this.options.model.data) {
      const geometry = buildSurfaceGeometry(
        THREE,
        surface,
        box,
        zRange,
        spec.colormap,
        this.options.services.diagnostics,
      );
      this.surfaceGeometries.push(geometry);
      const solid = new THREE.Mesh(geometry, surfaceMaterial);
      const wire = wireMaterial === null ? null : new THREE.Mesh(geometry, wireMaterial);
      this.surfaceMeshes.push({ solid, wire });
      scene.add(solid);
      if (wire !== null) scene.add(wire);
    }

    this.axes = createAxes3D(
      THREE,
      this.ranges,
      this.options.services.theme.current,
      doc,
      this.options.services.diagnostics,
    );
    scene.add(this.axes.object);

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
    const position = this.camera.position;
    const offset = position.clone().sub(this.controls.target);
    const distance = offset.length();
    if (!(distance > 0)) return;
    this.options.model.view = {
      yaw: Math.atan2(offset.y, offset.x) * 180 / Math.PI,
      pitch: Math.asin(Math.max(-1, Math.min(1, offset.z / distance))) * 180 / Math.PI,
      distance: distance / this.radius,
    };
    this.touchLease();
    this.options.services.scheduler.request(this);
    this.scheduleIdleRelease();
  }

  private handleKeyDown(event: KeyboardEvent): void {
    const view = { ...this.options.model.view };
    switch (event.key) {
      case "ArrowLeft": view.yaw -= 5; break;
      case "ArrowRight": view.yaw += 5; break;
      case "ArrowUp": view.pitch = Math.min(89, view.pitch + 5); break;
      case "ArrowDown": view.pitch = Math.max(-89, view.pitch - 5); break;
      case "+":
      case "=": view.distance = Math.max(1.2, view.distance / 1.1); break;
      case "-": view.distance = Math.min(10, view.distance * 1.1); break;
      case "0":
        event.preventDefault();
        this.resetView();
        return;
      default: return;
    }
    event.preventDefault();
    this.applyView(view);
  }

  private applyView(view: View3D): void {
    if (this.camera === null || this.controls === null) {
      this.options.model.view = view;
      this.options.drawStatic(this.options.services.theme.current);
      return;
    }
    this.options.model.view = view;
    this.controls.target.set(0, 0, 0);
    this.camera.position.fromArray(cameraPosition(view, this.radius));
    this.camera.lookAt(0, 0, 0);
    this.controls.update();
    this.options.services.scheduler.request(this);
  }

  private handleResize(): void {
    if (this.renderer === null || this.camera === null || this.state === "DISPOSED") return;
    const width = this.stageWidth();
    const height = this.stageHeight();
    if (width <= 0 || height <= 0) return;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.options.services.scheduler.request(this);
  }

  private processPendingParamUpdate(): void {
    const pending = this.pendingParamUpdate;
    if (pending === null) return;
    this.pendingParamUpdate = null;
    try {
      if (__FASTVIZ_DEV__) console.debug(`[FastViz] sample ${this.options.model.key}`);
      this.options.model.data = samplePlot3D(
        this.options.model.compiled,
        pending.values,
        pending.resolution,
      );
      this.options.model.dataResolution = pending.resolution;
      this.ranges = rangesForModel(this.options.model);
      this.updateRuntimeData();
      this.options.drawStatic(this.options.services.theme.current);
    } catch (error) {
      console.error("[FastViz] parameter resampling failed", error);
    }
  }

  private updateRuntimeData(): void {
    const THREE = this.THREE;
    const scene = this.scene;
    if (THREE === null || scene === null) return;
    const spec = this.options.model.compiled.spec;
    const box = makeBoxTransform(this.ranges);
    const zRange = this.options.model.data[0]?.zRange ?? spec.z ?? { min: -1, max: 1 };

    for (let index = 0; index < this.options.model.data.length; index += 1) {
      const surface = this.options.model.data[index];
      const geometry = this.surfaceGeometries[index];
      const meshes = this.surfaceMeshes[index];
      if (surface === undefined || geometry === undefined || meshes === undefined) continue;
      const updated = updateSurfaceGeometry(
        THREE,
        geometry,
        surface,
        box,
        zRange,
        spec.colormap,
        this.options.services.diagnostics,
      );
      if (updated !== geometry) {
        this.surfaceGeometries[index] = updated;
        meshes.solid.geometry = updated;
        if (meshes.wire !== null) meshes.wire.geometry = updated;
      }
    }

    if (this.axes !== null) {
      scene.remove(this.axes.object);
      this.axes.dispose();
      this.axes = createAxes3D(
        THREE,
        this.ranges,
        this.options.services.theme.current,
        this.options.elements.stage.ownerDocument,
        this.options.services.diagnostics,
      );
      scene.add(this.axes.object);
    }
  }

  private handleTheme(theme: ThemeInfo): void {
    if (this.axes !== null) this.axes.updateTheme(theme);
    if (this.options.model.liveSnapshot !== null && this.options.model.liveSnapshot.mode !== theme.mode) {
      clearLiveSnapshot(this.options.model);
    }
    if (this.state === "LIVE" && this.options.model.compiled.spec.wireframe) {
      this.wireMaterial?.color.set(theme.mutedColor);
    }
    if (this.state === "LIVE") this.options.services.scheduler.request(this);
  }

  private handleContextLost = (event: Event): void => {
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
    const wasLive = this.state === "LIVE";

    let snapshotCaptured = false;
    if (captureSnapshot && wasLive && this.renderer !== null && this.scene !== null && this.camera !== null && this.canvas !== null) {
      try {
        this.renderer.render(this.scene, this.camera);
        const url = this.canvas.toDataURL("image/png");
        clearLiveSnapshot(this.options.model);
        this.options.model.liveSnapshot = {
          url,
          mode: this.options.services.theme.current.mode,
          width: this.canvas.width,
          height: this.canvas.height,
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
    if (this.canvas !== null) {
      this.canvas.removeEventListener("webglcontextlost", this.handleContextLost);
    }
    if (this.axes !== null) this.runCleanup(() => this.axes?.dispose(), "3D axes disposal failed");
    this.axes = null;
    for (const geometry of this.surfaceGeometries) {
      this.runCleanup(() => disposeSurfaceGeometry(geometry, this.options.services.diagnostics), "3D geometry disposal failed");
    }
    this.surfaceGeometries = [];
    for (const material of this.materials) this.runCleanup(() => material.dispose(), "3D material disposal failed");
    this.materials = [];
    if (this.renderer !== null) this.runCleanup(() => this.renderer?.dispose(), "WebGL renderer disposal failed");
    if (this.renderer !== null) {
      this.suppressContextLoss = true;
      this.runCleanup(() => this.renderer?.forceContextLoss(), "WebGL context release failed");
      this.suppressContextLoss = false;
    }
    this.renderer = null;
    this.scene = null;
    this.camera = null;
    this.THREE = null;
    this.wireMaterial = null;
    this.canvas = null;
    this.surfaceMeshes = [];
    this.options.elements.liveLayer.replaceChildren();
    this.options.elements.liveLayer.hidden = true;
    this.options.elements.staticLayer.hidden = false;
    if (!snapshotCaptured) {
      this.options.elements.badge.hidden = true;
      if (this.options.model.liveSnapshot === null) this.drawStaticSafely();
    }

    const lease = this.lease;
    this.lease = null;
    if (lease !== null) {
      try {
        this.options.services.contextPool.release(lease);
      } catch (error) {
        console.error("[FastViz] failed to release a WebGL context lease", error);
      } finally {
        this.options.services.diagnostics.dec("liveContexts");
      }
    }
    this.state = "STATIC";
  }

  private renderFrameOnce(): void {
    if (this.renderer !== null && this.scene !== null && this.camera !== null) {
      this.renderer.render(this.scene, this.camera);
    }
  }

  private stageWidth(): number {
    return this.options.elements.stage.clientWidth || this.options.elements.root.clientWidth || 640;
  }

  private stageHeight(): number {
    return this.options.elements.stage.clientHeight || this.options.model.compiled.spec.height;
  }

  private showHint(message: string): void {
    const hint = this.options.elements.hint;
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

  private hideHint(): void {
    if (this.hintTimer !== null) this.resources.clearTimeout(this.hintTimer);
    if (this.fadeTimer !== null) this.resources.clearTimeout(this.fadeTimer);
    this.hintTimer = null;
    this.fadeTimer = null;
    const hint = this.options.elements.hint;
    hint.hidden = true;
    hint.classList.remove("fastviz-hint-visible");
  }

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

  private touchLease(): void {
    if (this.lease !== null) this.options.services.contextPool.touch(this.lease);
  }

  private showBadge(message: string): void {
    this.options.elements.badge.textContent = message;
    this.options.elements.badge.hidden = false;
  }

  private drawStaticSafely(): void {
    try {
      this.options.drawStatic(this.options.services.theme.current);
    } catch (error) {
      console.error("[FastViz] failed to redraw the static 3D preview", error);
    }
  }

  private runCleanup(cleanup: () => void, message: string): void {
    try {
      cleanup();
    } catch (error) {
      console.error(`[FastViz] ${message}`, error);
    }
  }
}
