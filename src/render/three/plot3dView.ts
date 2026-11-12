import type { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { cameraPosition, formatTick, makeBoxTransform } from "../../core/math";
import {
  clearLiveSnapshot,
  resolvePlot3DColormap,
  resolvePlot3DStyle,
  samplePlot3D,
  samplePlot3DExtras,
  type Plot3DModel,
} from "../../core/runtime/plotModel";
import { ResourceBag } from "../../core/runtime/resourceBag";
import type { Colormap, PlotStyle, Range, ThemeInfo, View3D } from "../../core/types";
import type { Services } from "../../main";
import { colormapCssGradient } from "../colormap";
import { getPlotStylePreset, resolveSurfaceAppearance } from "../styles";
import { createSvgElement, setSvgAttributes } from "../svg/svgUtil";
import type { PlotContainerElements } from "../ui/container";
import { createAxes3D, type Axes3D } from "./axes3d";
import { loadThree, type ThreeModules } from "./loadThree";
import {
  buildCurve3DGeometry,
  buildSurfaceBorderGeometry,
  buildSurfaceGeometry,
  buildSurfaceGridGeometry,
  disposeSurfaceGeometry,
  updateSurfaceGeometry,
} from "./surfaceGeometry";

type ThreeNamespace = typeof import("three");
type ControllerState = "STATIC" | "ACTIVATING" | "LIVE" | "DISPOSED";
type Vec3 = [number, number, number];

declare const __FASTVIZ_DEV__: boolean;

let nextControllerId = 1;
const BOX_RADIUS = Math.sqrt(1 + 1 + 0.49);
const ACTIVATION_RETRY_COOLDOWN_MS = 30_000;

interface GizmoAxisElements {
  axis: "x" | "y" | "z";
  vec: Vec3;
  color: string;
  label: string;
  targetView: Pick<View3D, "yaw" | "pitch">;
  line: SVGLineElement;
  tip: SVGCircleElement;
  text: SVGTextElement;
  group: SVGGElement;
}

interface SurfaceRuntimeEntry {
  solidGeometry: import("three").BufferGeometry;
  gridGeometry: import("three").BufferGeometry;
  borderGeometry: import("three").BufferGeometry | null;
  solidMaterial: import("three").MeshPhongMaterial;
  gridMaterial: import("three").LineBasicMaterial;
  borderMaterial: import("three").LineBasicMaterial | null;
  solidMesh: import("three").Mesh;
  gridLines: import("three").LineSegments;
  borderLines: import("three").LineSegments | null;
}

interface CurveRuntimeEntry {
  geometry: import("three").BufferGeometry;
  material: import("three").LineBasicMaterial;
  lines: import("three").LineSegments;
}

interface PointRuntimeEntry {
  texture: import("three").CanvasTexture;
  material: import("three").SpriteMaterial;
  sprite: import("three").Sprite;
}

function unionRange(ranges: Range[]): Range {
  if (ranges.length === 0) return { min: -1, max: 1 };
  return {
    min: Math.min(...ranges.map((range) => range.min)),
    max: Math.max(...ranges.map((range) => range.max)),
  };
}

function zRangeForModel(model: Plot3DModel): Range {
  return model.data[0]?.zRange ?? model.baseZRange ?? model.compiled.spec.z ?? { min: -1, max: 1 };
}

function rangesForModel(model: Plot3DModel): { x: Range; y: Range; z: Range } {
  const xSpec = model.compiled.spec.x;
  const ySpec = model.compiled.spec.y;
  const surfaceX = model.data.map((surface) => surface.bounds.x);
  const surfaceY = model.data.map((surface) => surface.bounds.y);
  return {
    x: surfaceX.length > 0 ? unionRange([xSpec, ...surfaceX]) : { ...xSpec },
    y: surfaceY.length > 0 ? unionRange([ySpec, ...surfaceY]) : { ...ySpec },
    z: zRangeForModel(model),
  };
}

function rangesApproximatelyEqual(
  a: { x: Range; y: Range; z: Range },
  b: { x: Range; y: Range; z: Range },
): boolean {
  const eps = 1e-6;
  return Math.abs(a.x.min - b.x.min) < eps
    && Math.abs(a.x.max - b.x.max) < eps
    && Math.abs(a.y.min - b.y.min) < eps
    && Math.abs(a.y.max - b.y.max) < eps
    && Math.abs(a.z.min - b.z.min) < eps
    && Math.abs(a.z.max - b.z.max) < eps;
}

function resizeObserverFor(win: Window): typeof ResizeObserver | null {
  const ownerWindow = win as Window & { ResizeObserver?: typeof ResizeObserver };
  return ownerWindow.ResizeObserver ?? null;
}

function crossVec(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function dotVec(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function normalizeVec(v: Vec3, fallback: Vec3): Vec3 {
  const length = Math.hypot(v[0], v[1], v[2]);
  if (!(length > 1e-6) || !Number.isFinite(length)) return fallback;
  return [v[0] / length, v[1] / length, v[2] / length];
}

export interface Plot3DControllerOptions {
  model: Plot3DModel;
  elements: PlotContainerElements;
  services: Services;
  drawStatic(theme: ThemeInfo): void;
}

/** Owns the optional WebGL view and 3D stage HUD while PlotChild owns its static fallback. */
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
  private surfaceEntries: SurfaceRuntimeEntry[] = [];
  private curveEntries: CurveRuntimeEntry[] = [];
  private pointEntries: PointRuntimeEntry[] = [];
  private legendElement: HTMLDivElement | null = null;
  private legendChips: Array<{ chip: HTMLButtonElement; dot: HTMLSpanElement; index: number }> = [];
  private hudElement: HTMLDivElement | null = null;
  private gizmoAxes: GizmoAxisElements[] = [];
  private gizmoRootGroup: SVGGElement | null = null;
  private colorbarElement: HTMLDivElement | null = null;
  private colorbarSwatches: HTMLSpanElement | null = null;
  private colorbarMinLabel: HTMLSpanElement | null = null;
  private colorbarMaxLabel: HTMLSpanElement | null = null;
  private zoomRequested = false;
  private pointerInside = false;
  private hintTimer: number | null = null;
  private fadeTimer: number | null = null;
  private idleTimer: number | null = null;
  private pendingParamUpdate: { values: number[]; resolution: number } | null = null;
  private suppressContextLoss = false;
  private failedUntil = 0;
  private fallbackBadgeText: string | null = null;
  private lastStaticWidth = 0;

  constructor(private readonly options: Plot3DControllerOptions) {
    this.resources = new ResourceBag(options.services.diagnostics);
    this.ranges = rangesForModel(options.model);
    try {
      this.buildHud();
      this.buildLegend();
      this.registerEvents();
      this.registerVisibility();
      this.resources.add(options.services.theme.subscribe((theme) => this.handleTheme(theme)));
      this.updateHud();
      this.syncBadge();
      this.showHint("拖拽旋转 · 点击轴标切换视角");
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
    this.hudElement?.remove();
    this.colorbarElement?.remove();
    this.legendElement?.remove();
    this.hudElement = null;
    this.colorbarElement = null;
    this.legendElement = null;
    this.legendChips = [];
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
    this.touchLease();
    this.pendingParamUpdate = {
      values: paramValues,
      resolution: fullResolution ? spec.resolution : Math.max(20, Math.floor(spec.resolution / 2)),
    };
    if (this.state === "STATIC") {
      void this.activate("user");
    }
    this.options.services.scheduler.request(this);
    this.scheduleIdleRelease();
  }

  resetView(): void {
    this.applyView({ ...this.options.model.compiled.spec.view });
  }

  zoomBy(factor: number): void {
    const view = { ...this.options.model.view };
    view.distance = Math.min(10, Math.max(1.2, view.distance * factor));
    this.applyView(view);
  }

  setWireframe(enabled: boolean): void {
    if (this.state === "DISPOSED" || this.options.model.wireframe === enabled) return;
    this.options.model.wireframe = enabled;
    clearLiveSnapshot(this.options.model);
    if (this.state === "LIVE") {
      this.updateRuntimeData(true);
      this.options.services.scheduler.request(this);
    } else {
      this.drawStaticSafely();
    }
  }

  setStyleOverride(style: PlotStyle | null): void {
    if (this.state === "DISPOSED") return;
    this.options.model.styleOverride = style;
    clearLiveSnapshot(this.options.model);
    this.refreshAppearance();
  }

  refreshSettings(): void {
    if (this.state === "DISPOSED") return;
    this.syncBadge();
    if (this.renderer !== null) {
      const win = this.options.elements.stage.ownerDocument.defaultView;
      if (win !== null) {
        this.renderer.setPixelRatio(Math.min(win.devicePixelRatio || 1, this.options.services.settings().maxPixelRatio));
      }
    }
    this.refreshAppearance();
    this.scheduleIdleRelease();
  }

  async exportBlob(): Promise<Blob | null> {
    if (this.state !== "LIVE" || this.canvas === null || this.renderer === null) return null;
    this.renderFrameOnce();
    const sourceCanvas = this.canvas;
    const doc = sourceCanvas.ownerDocument;
    const exportCanvas = doc.createElement("canvas");
    exportCanvas.width = Math.max(1, sourceCanvas.width);
    exportCanvas.height = Math.max(1, sourceCanvas.height);
    const ctx = exportCanvas.getContext("2d");
    if (ctx === null) return null;
    ctx.fillStyle = this.options.services.theme.current.backgroundColor;
    ctx.fillRect(0, 0, exportCanvas.width, exportCanvas.height);
    ctx.drawImage(sourceCanvas, 0, 0);
    return new Promise((resolve, reject) => {
      exportCanvas.toBlob((blob) => {
        if (blob === null) reject(new Error("浏览器未能生成 PNG 数据。"));
        else resolve(blob);
      }, "image/png");
    });
  }

  private activeStyle(): PlotStyle {
    return resolvePlot3DStyle(this.options.model, this.options.services.settings().defaultPlotStyle);
  }

  private activeColormap(): Colormap {
    return resolvePlot3DColormap(this.options.model, this.options.services.settings().defaultPlotStyle);
  }

  private refreshAppearance(): void {
    const style = this.activeStyle();
    this.options.elements.root.dataset.plotStyle = style;
    this.updateColorbar();
    this.updateLegendAppearance();
    if (this.state === "LIVE") {
      this.syncRuntimeMaterials();
      this.updateRuntimeData(false);
      this.rebuildPointEntries();
      this.options.services.scheduler.request(this);
    } else {
      this.drawStaticSafely();
    }
  }

  private buildHud(): void {
    const { stage } = this.options.elements;
    const doc = stage.ownerDocument;
    this.options.elements.root.dataset.plotStyle = this.activeStyle();

    const hud = doc.createElement("div");
    hud.className = "fastviz-hud-3d";
    const swallowPointer = (event: Event): void => {
      event.stopPropagation();
    };
    this.resources.listen(hud, "pointerdown", swallowPointer);
    this.resources.listen(hud, "dblclick", swallowPointer);

    // Interactive SVG 3D Orientation Gizmo
    const gizmoSvg = createSvgElement(doc, "svg");
    gizmoSvg.classList.add("fastviz-gizmo");
    setSvgAttributes(gizmoSvg, {
      viewBox: "0 0 56 56",
      width: 56,
      height: 56,
      role: "group",
      "aria-label": "3D 坐标轴方向指示器（点击轴端点对齐视角）",
    });
    const ring = createSvgElement(doc, "circle");
    ring.classList.add("fastviz-gizmo-ring");
    setSvgAttributes(ring, { cx: 28, cy: 28, r: 24 });
    const rootGroup = createSvgElement(doc, "g");
    this.gizmoRootGroup = rootGroup;
    gizmoSvg.append(ring, rootGroup);

    const axisConfigs: Array<{
      axis: "x" | "y" | "z";
      vec: Vec3;
      color: string;
      label: string;
      targetView: Pick<View3D, "yaw" | "pitch">;
    }> = [
      { axis: "x", vec: [1, 0, 0], color: "#f43f5e", label: "X", targetView: { yaw: 0, pitch: 10 } },
      { axis: "y", vec: [0, 1, 0], color: "#10b981", label: "Y", targetView: { yaw: 90, pitch: 10 } },
      { axis: "z", vec: [0, 0, 1], color: "#0ea5e9", label: "Z", targetView: { yaw: -90, pitch: 88 } },
    ];

    this.gizmoAxes = axisConfigs.map((cfg) => {
      const group = createSvgElement(doc, "g");
      group.classList.add("fastviz-gizmo-axis");
      group.setAttribute("role", "button");
      group.setAttribute("tabindex", "0");
      group.setAttribute("aria-label", `对齐 ${cfg.label} 轴视角`);

      const line = createSvgElement(doc, "line");
      setSvgAttributes(line, { x1: 28, y1: 28, x2: 28, y2: 28, stroke: cfg.color, "stroke-width": 1.8, "stroke-linecap": "round" });
      const tip = createSvgElement(doc, "circle");
      setSvgAttributes(tip, { cx: 28, cy: 28, r: 6.2, fill: cfg.color });
      const text = createSvgElement(doc, "text");
      text.classList.add("fastviz-gizmo-label");
      setSvgAttributes(text, { x: 28, y: 28, "text-anchor": "middle", "dominant-baseline": "central" });
      text.textContent = cfg.label;

      group.append(line, tip, text);
      rootGroup.append(group);

      const snapToAxis = (event: Event): void => {
        event.preventDefault();
        event.stopPropagation();
        this.applyView({
          yaw: cfg.targetView.yaw,
          pitch: cfg.targetView.pitch,
          distance: this.options.model.view.distance,
        });
      };
      this.resources.listen(group, "click", snapToAxis);
      this.resources.listen(group, "keydown", ((event: KeyboardEvent) => {
        if (event.key === "Enter" || event.key === " ") snapToAxis(event);
      }) as EventListener);

      return { ...cfg, line, tip, text, group };
    });

    // Camera preset & zoom strip
    const controlsRow = doc.createElement("div");
    controlsRow.className = "fastviz-hud-pills";
    const presets: Array<{ label: string; title: string; onClick: () => void }> = [
      {
        label: "ISO",
        title: "等轴测视角",
        onClick: () => this.resetView(),
      },
      {
        label: "XY",
        title: "俯视图（XY 平面）",
        onClick: () => this.applyView({ yaw: -90, pitch: 88, distance: this.options.model.view.distance }),
      },
      {
        label: "XZ",
        title: "正视图（XZ 平面）",
        onClick: () => this.applyView({ yaw: -90, pitch: 6, distance: this.options.model.view.distance }),
      },
      {
        label: "+",
        title: "放大视图",
        onClick: () => this.zoomBy(1 / 1.18),
      },
      {
        label: "−",
        title: "缩小视图",
        onClick: () => this.zoomBy(1.18),
      },
    ];

    for (const item of presets) {
      const btn = doc.createElement("button");
      btn.type = "button";
      btn.className = "fastviz-hud-btn";
      btn.textContent = item.label;
      btn.title = item.title;
      btn.setAttribute("aria-label", item.title);
      this.resources.listen(btn, "click", (event) => {
        event.stopPropagation();
        item.onClick();
      });
      controlsRow.append(btn);
    }

    hud.append(gizmoSvg, controlsRow);
    stage.append(hud);
    this.hudElement = hud;

    // Bottom-right mini Z colorbar
    const colorbar = doc.createElement("div");
    colorbar.className = "fastviz-colorbar";
    colorbar.setAttribute("aria-hidden", "true");
    const minLabel = doc.createElement("span");
    minLabel.className = "fastviz-colorbar-label";
    const swatch = doc.createElement("span");
    swatch.className = "fastviz-colorbar-bar";
    const maxLabel = doc.createElement("span");
    maxLabel.className = "fastviz-colorbar-label";
    colorbar.append(minLabel, swatch, maxLabel);
    stage.append(colorbar);
    this.colorbarElement = colorbar;
    this.colorbarSwatches = swatch;
    this.colorbarMinLabel = minLabel;
    this.colorbarMaxLabel = maxLabel;
  }

  private updateHud(): void {
    this.updateGizmo();
    this.updateColorbar();
  }

  private updateGizmo(): void {
    if (this.gizmoRootGroup === null || this.gizmoAxes.length === 0) return;
    const camPos = cameraPosition(this.options.model.view, 1);
    const forward = normalizeVec([-camPos[0], -camPos[1], -camPos[2]], [0, 1, 0]);
    const right = normalizeVec(crossVec(forward, [0, 0, 1]), [1, 0, 0]);
    const up = normalizeVec(crossVec(right, forward), [0, 0, 1]);

    const center = 28;
    const arm = 16.5;
    const projected = this.gizmoAxes.map((item) => {
      const sx = center + arm * dotVec(item.vec, right);
      const sy = center - arm * dotVec(item.vec, up);
      const depth = dotVec(item.vec, forward);
      return { item, sx, sy, depth };
    });

    // Painter sort back-to-front so front-facing axis cap sits on top
    projected.sort((left, rightItem) => rightItem.depth - left.depth);
    for (const { item, sx, sy, depth } of projected) {
      const opacity = depth > 0.35 ? 0.52 : 0.96;
      setSvgAttributes(item.line, { x2: sx.toFixed(2), y2: sy.toFixed(2), opacity: opacity.toFixed(2) });
      setSvgAttributes(item.tip, { cx: sx.toFixed(2), cy: sy.toFixed(2), opacity: opacity.toFixed(2) });
      setSvgAttributes(item.text, { x: sx.toFixed(2), y: sy.toFixed(2), opacity: opacity.toFixed(2) });
      this.gizmoRootGroup.append(item.group);
    }
  }

  private updateColorbar(): void {
    if (this.colorbarSwatches === null || this.colorbarMinLabel === null || this.colorbarMaxLabel === null) return;
    const zRange = zRangeForModel(this.options.model);
    const step = Math.max(1e-6, (zRange.max - zRange.min) / 4);
    this.colorbarSwatches.style.background = colormapCssGradient(this.activeColormap(), "to right");
    this.colorbarMinLabel.textContent = formatTick(zRange.min, step);
    this.colorbarMaxLabel.textContent = formatTick(zRange.max, step);
  }

  private buildLegend(): void {
    const { stage } = this.options.elements;
    const spec = this.options.model.compiled.spec;
    this.legendElement?.remove();
    this.legendElement = null;
    this.legendChips = [];
    if (spec.surfaces.length <= 1) {
      return;
    }

    const doc = stage.ownerDocument;
    const legend = doc.createElement("div");
    legend.className = "fastviz-legend";
    const theme = this.options.services.theme.current;
    const preset = getPlotStylePreset(this.activeStyle(), theme);
    stage.append(legend);
    this.legendElement = legend;

    spec.surfaces.forEach((_, index) => {
      const visual = resolveSurfaceAppearance(spec, index, preset);
      const chip = doc.createElement("button");
      chip.type = "button";
      chip.className = "fastviz-legend-chip";
      const hidden = this.options.model.hiddenSurfaces.has(index);
      if (hidden) chip.classList.add("is-muted");
      chip.setAttribute("aria-pressed", String(!hidden));
      chip.title = "点击显示/隐藏该曲面";

      const dot = doc.createElement("span");
      dot.className = "fastviz-legend-dot";
      dot.style.backgroundColor = visual.legendColor;

      const label = doc.createElement("span");
      label.textContent = visual.label;
      chip.append(dot, label);

      this.resources.listen(chip, "click", (event) => {
        event.stopPropagation();
        const hiddenSet = this.options.model.hiddenSurfaces;
        if (hiddenSet.has(index)) {
          hiddenSet.delete(index);
        } else if (hiddenSet.size < spec.surfaces.length - 1) {
          hiddenSet.add(index);
        } else {
          return;
        }
        const nowHidden = hiddenSet.has(index);
        chip.classList.toggle("is-muted", nowHidden);
        chip.setAttribute("aria-pressed", String(!nowHidden));
        clearLiveSnapshot(this.options.model);
        if (this.state === "LIVE") {
          this.syncSurfaceVisibility();
          this.options.services.scheduler.request(this);
        } else {
          this.drawStaticSafely();
        }
      });

      this.resources.listen(chip, "pointerdown", (event) => {
        event.stopPropagation();
      });

      legend.append(chip);
      this.legendChips.push({ chip, dot, index });
    });
  }

  private updateLegendAppearance(): void {
    if (this.legendChips.length === 0) return;
    const spec = this.options.model.compiled.spec;
    const preset = getPlotStylePreset(this.activeStyle(), this.options.services.theme.current);
    for (const item of this.legendChips) {
      const visual = resolveSurfaceAppearance(spec, item.index, preset);
      item.dot.style.backgroundColor = visual.legendColor;
    }
  }

  private syncSurfaceVisibility(): void {
    const theme = this.options.services.theme.current;
    const preset = getPlotStylePreset(this.activeStyle(), theme);
    const spec = this.options.model.compiled.spec;
    const hidden = this.options.model.hiddenSurfaces;

    this.surfaceEntries.forEach((entry, index) => {
      const surfaceVisible = !hidden.has(index);
      const visual = resolveSurfaceAppearance(spec, index, preset);
      const effectiveWire = spec.surfaces[index]?.wireframe ?? this.options.model.wireframe;
      const showGrid = surfaceVisible && (effectiveWire || preset.contourOpacity > 0);
      entry.solidMesh.visible = surfaceVisible;
      entry.gridLines.visible = showGrid;
      if (entry.borderLines !== null) {
        entry.borderLines.visible = surfaceVisible && visual.emphasizeBorder;
      }
    });
  }

  private registerEvents(): void {
    const { stage, params } = this.options.elements;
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
      this.showHint("滚轮缩放已启用 · 双击重置");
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

    // Keep WebGL active and responsive while interacting with parameter sliders / play buttons
    this.resources.listen(params, "pointerenter", () => {
      this.pointerInside = true;
      this.clearIdleTimer();
      this.touchLease();
      void this.activate("user");
    });
    this.resources.listen(params, "pointerdown", () => {
      this.pointerInside = true;
      this.clearIdleTimer();
      this.touchLease();
      void this.activate("user");
    });
    this.resources.listen(params, "pointerleave", () => {
      this.pointerInside = false;
      this.scheduleIdleRelease();
    });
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
      this.fallbackBadgeText = "静态预览";
      this.release(false);
      this.syncBadge();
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

    scene.add(new THREE.HemisphereLight(0xffffff, 0x334155, 0.94));
    const keyLight = new THREE.DirectionalLight(0xffffff, 0.64);
    keyLight.position.set(0.55, 0.95, 1.15);
    const fillLight = new THREE.DirectionalLight(0xe0f2fe, 0.24);
    fillLight.position.set(-0.8, -0.6, 0.4);
    camera.add(keyLight);
    camera.add(fillLight);
    scene.add(camera);

    const theme = this.options.services.theme.current;
    this.axes = createAxes3D(
      THREE,
      this.ranges,
      theme,
      doc,
      this.options.services.diagnostics,
    );
    this.axes.object.renderOrder = 0;
    scene.add(this.axes.object);

    this.buildSceneObjects();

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

  private buildSceneObjects(): void {
    const THREE = this.THREE;
    const scene = this.scene;
    if (THREE === null || scene === null) return;

    const theme = this.options.services.theme.current;
    const style = this.activeStyle();
    const colormap = this.activeColormap();
    const preset = getPlotStylePreset(style, theme);
    const spec = this.options.model.compiled.spec;
    const box = makeBoxTransform(this.ranges);
    const zRange = zRangeForModel(this.options.model);
    const diagnostics = this.options.services.diagnostics;

    this.options.model.data.forEach((surface, index) => {
      const visual = resolveSurfaceAppearance(spec, index, preset);
      const effectiveWire = spec.surfaces[index]?.wireframe ?? this.options.model.wireframe;
      const solidRgb = visual.useColormap ? null : visual.solidRgb;
      const isTranslucent = visual.opacity < 0.995;

      const solidGeometry = buildSurfaceGeometry(THREE, surface, box, zRange, colormap, diagnostics, solidRgb);
      const gridGeometry = buildSurfaceGridGeometry(THREE, surface, box, effectiveWire, diagnostics);
      const borderGeometry = visual.emphasizeBorder
        ? buildSurfaceBorderGeometry(THREE, surface, box, diagnostics)
        : null;

      const solidMaterial = new THREE.MeshPhongMaterial({
        vertexColors: true,
        side: THREE.DoubleSide,
        shininess: preset.shininess,
        specular: new THREE.Color(preset.specularColor),
        transparent: isTranslucent,
        opacity: visual.opacity,
        // Sheer floor patches (<0.72) skip depthWrite so floor grid shows through;
        // auxiliary solid/semi-solid patches render before translucent primary surface so both above & below blend cleanly.
        depthWrite: index === 0 ? true : visual.opacity >= 0.72,
        polygonOffset: true,
        polygonOffsetFactor: index === 0 ? 1.5 : 0.4 - index * 0.5,
        polygonOffsetUnits: index === 0 ? 2 : -index * 2,
      });

      const gridMaterial = new THREE.LineBasicMaterial({
        color: effectiveWire ? theme.mutedColor : preset.contourColor,
        transparent: true,
        opacity: (effectiveWire ? 0.36 : preset.contourOpacity) * Math.min(1, visual.opacity + 0.15),
        depthWrite: false,
      });

      const borderMaterial = borderGeometry !== null
        ? new THREE.LineBasicMaterial({
          color: visual.solidHex,
          transparent: true,
          opacity: 0.95,
          depthWrite: false,
        })
        : null;

      const solidMesh = new THREE.Mesh(solidGeometry, solidMaterial);
      solidMesh.renderOrder = index === 0
        ? (isTranslucent ? 8 : 1)
        : (visual.opacity >= 0.72 ? 2 : 4);

      const gridLines = new THREE.LineSegments(gridGeometry, gridMaterial);
      gridLines.renderOrder = 9;

      const borderLines = borderGeometry !== null && borderMaterial !== null
        ? new THREE.LineSegments(borderGeometry, borderMaterial)
        : null;
      if (borderLines !== null) {
        borderLines.renderOrder = 10;
      }

      scene.add(solidMesh);
      scene.add(gridLines);
      if (borderLines !== null) scene.add(borderLines);

      this.surfaceEntries.push({
        solidGeometry,
        gridGeometry,
        borderGeometry,
        solidMaterial,
        gridMaterial,
        borderMaterial,
        solidMesh,
        gridLines,
        borderLines,
      });
    });

    this.syncSurfaceVisibility();

    const curvesSpec = spec.curves ?? [];
    this.options.model.curvesData.forEach((curve, index) => {
      const curveSpec = curvesSpec[index];
      const stroke = curveSpec?.color ?? preset.curveColors[(index + 2) % preset.curveColors.length] ?? theme.accentColor;
      const geometry = buildCurve3DGeometry(THREE, curve, box, curveSpec?.dashed === true, diagnostics);
      const material = new THREE.LineBasicMaterial({
        color: stroke,
        transparent: true,
        opacity: 0.95,
        depthWrite: false,
      });
      const lines = new THREE.LineSegments(geometry, material);
      lines.renderOrder = 3;
      scene.add(lines);
      this.curveEntries.push({ geometry, material, lines });
    });

    this.rebuildPointEntries();
  }

  private rebuildPointEntries(): void {
    const THREE = this.THREE;
    const scene = this.scene;
    this.disposePointEntries();
    if (THREE === null || scene === null) return;

    const spec = this.options.model.compiled.spec;
    const pointsSpec = spec.points ?? [];
    if (pointsSpec.length === 0) return;

    const doc = this.options.elements.stage.ownerDocument;
    const theme = this.options.services.theme.current;
    const preset = getPlotStylePreset(this.activeStyle(), theme);
    const box = makeBoxTransform(this.ranges);
    const diagnostics = this.options.services.diagnostics;
    const posBuf = new Float32Array(3);

    this.options.model.pointsData.forEach((point, index) => {
      const ptSpec = pointsSpec[index];
      const color = ptSpec?.color ?? preset.curveColors[(index + 2) % preset.curveColors.length] ?? "#f43f5e";
      const radiusPx = Math.round((ptSpec?.size ?? 5) * 2.8);
      const labelText = ptSpec?.label;

      const canvas = doc.createElement("canvas");
      const ctx = canvas.getContext("2d");
      if (ctx === null) return;

      const dotPad = 32;
      const heightPx = 64;
      const fontSpec = `600 24px ${theme.fontFamily || "sans-serif"}`;
      let textWidth = 0;
      if (labelText !== undefined) {
        ctx.font = fontSpec;
        textWidth = Math.ceil(ctx.measureText(labelText).width);
      }
      canvas.height = heightPx;
      canvas.width = labelText !== undefined ? dotPad * 2 + textWidth + 24 : dotPad * 2;

      const drawCtx = canvas.getContext("2d");
      if (drawCtx === null) return;
      const cx = dotPad;
      const cy = heightPx / 2;

      // Soft outer halo
      drawCtx.beginPath();
      drawCtx.arc(cx, cy, radiusPx + 7, 0, Math.PI * 2);
      drawCtx.fillStyle = color;
      drawCtx.globalAlpha = 0.26;
      drawCtx.fill();

      // Crisp solid dot + background contrast ring
      drawCtx.globalAlpha = 1;
      drawCtx.beginPath();
      drawCtx.arc(cx, cy, radiusPx, 0, Math.PI * 2);
      drawCtx.fillStyle = color;
      drawCtx.fill();
      drawCtx.lineWidth = 4;
      drawCtx.strokeStyle = theme.backgroundColor;
      drawCtx.stroke();

      if (labelText !== undefined) {
        drawCtx.font = fontSpec;
        drawCtx.textAlign = "left";
        drawCtx.textBaseline = "middle";
        drawCtx.lineWidth = 5;
        drawCtx.strokeStyle = theme.backgroundColor;
        drawCtx.strokeText(labelText, cx + radiusPx + 10, cy);
        drawCtx.fillStyle = theme.textColor;
        drawCtx.fillText(labelText, cx + radiusPx + 10, cy);
      }

      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.needsUpdate = true;
      diagnostics.inc("textures");

      const material = new THREE.SpriteMaterial({
        map: texture,
        transparent: true,
        depthTest: false,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(material);
      const worldHeight = 0.115;
      sprite.scale.set((canvas.width / canvas.height) * worldHeight, worldHeight, 1);
      sprite.center.set(cx / canvas.width, 0.5);
      sprite.renderOrder = 12;

      if (point.valid) {
        box.apply(point.x, point.y, point.z, posBuf, 0);
        sprite.position.set(posBuf[0] ?? 0, posBuf[1] ?? 0, posBuf[2] ?? 0);
        sprite.visible = true;
      } else {
        sprite.visible = false;
      }

      scene.add(sprite);
      this.pointEntries.push({ texture, material, sprite });
    });
  }

  private syncRuntimeMaterials(): void {
    const theme = this.options.services.theme.current;
    const preset = getPlotStylePreset(this.activeStyle(), theme);
    const spec = this.options.model.compiled.spec;

    this.surfaceEntries.forEach((entry, index) => {
      const visual = resolveSurfaceAppearance(spec, index, preset);
      const effectiveWire = spec.surfaces[index]?.wireframe ?? this.options.model.wireframe;
      entry.solidMaterial.shininess = preset.shininess;
      entry.solidMaterial.specular.setHex(preset.specularColor);
      entry.solidMaterial.opacity = visual.opacity;
      entry.solidMaterial.transparent = visual.opacity < 0.995;
      entry.solidMaterial.needsUpdate = true;

      entry.gridMaterial.color.set(effectiveWire ? theme.mutedColor : preset.contourColor);
      entry.gridMaterial.opacity = (effectiveWire ? 0.36 : preset.contourOpacity) * Math.min(1, visual.opacity + 0.15);
      if (entry.borderMaterial !== null) {
        entry.borderMaterial.color.set(visual.solidHex);
      }
    });

    const curvesSpec = spec.curves ?? [];
    this.curveEntries.forEach((entry, index) => {
      const curveSpec = curvesSpec[index];
      const stroke = curveSpec?.color ?? preset.curveColors[(index + 2) % preset.curveColors.length] ?? theme.accentColor;
      entry.material.color.set(stroke);
    });

    this.syncSurfaceVisibility();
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
    this.updateGizmo();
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
    this.options.model.view = view;
    this.updateGizmo();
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
    const width = this.stageWidth();
    const height = this.stageHeight();
    if (width <= 0 || height <= 0) return;

    if (this.renderer === null || this.camera === null) {
      if (this.options.model.liveSnapshot === null && Math.abs(width - this.lastStaticWidth) >= 1) {
        this.lastStaticWidth = width;
        this.drawStaticSafely();
      }
      return;
    }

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
      const model = this.options.model;
      model.data = samplePlot3D(
        model.compiled,
        pending.values,
        pending.resolution,
        model.baseZRange,
      );
      const extras = samplePlot3DExtras(model.compiled, pending.values);
      model.curvesData = extras.curves;
      model.pointsData = extras.points;
      model.dataResolution = pending.resolution;

      const nextRanges = rangesForModel(model);
      const rangesChanged = !rangesApproximatelyEqual(this.ranges, nextRanges);
      this.ranges = nextRanges;

      this.updateColorbar();
      this.updateRuntimeData(rangesChanged);
      if (this.state !== "LIVE") {
        this.options.drawStatic(this.options.services.theme.current);
      }
    } catch (error) {
      console.error("[FastViz] parameter resampling failed", error);
    }
  }

  private updateRuntimeData(rebuildAxes: boolean): void {
    const THREE = this.THREE;
    const scene = this.scene;
    if (THREE === null || scene === null) return;
    const box = makeBoxTransform(this.ranges);
    const zRange = zRangeForModel(this.options.model);
    const colormap = this.activeColormap();
    const theme = this.options.services.theme.current;
    const preset = getPlotStylePreset(this.activeStyle(), theme);
    const spec = this.options.model.compiled.spec;
    const diagnostics = this.options.services.diagnostics;

    for (let index = 0; index < this.options.model.data.length; index += 1) {
      const surface = this.options.model.data[index];
      const entry = this.surfaceEntries[index];
      if (surface === undefined || entry === undefined) continue;

      const visual = resolveSurfaceAppearance(spec, index, preset);
      const effectiveWire = spec.surfaces[index]?.wireframe ?? this.options.model.wireframe;
      const solidRgb = visual.useColormap ? null : visual.solidRgb;

      const updatedSolid = updateSurfaceGeometry(
        THREE,
        entry.solidGeometry,
        surface,
        box,
        zRange,
        colormap,
        diagnostics,
        solidRgb,
      );
      if (updatedSolid !== entry.solidGeometry) {
        entry.solidGeometry = updatedSolid;
        entry.solidMesh.geometry = updatedSolid;
      }

      const nextGrid = buildSurfaceGridGeometry(THREE, surface, box, effectiveWire, diagnostics);
      disposeSurfaceGeometry(entry.gridGeometry, diagnostics);
      entry.gridGeometry = nextGrid;
      entry.gridLines.geometry = nextGrid;

      if (entry.borderLines !== null && entry.borderGeometry !== null) {
        const nextBorder = buildSurfaceBorderGeometry(THREE, surface, box, diagnostics);
        disposeSurfaceGeometry(entry.borderGeometry, diagnostics);
        entry.borderGeometry = nextBorder;
        entry.borderLines.geometry = nextBorder;
      }
    }

    const curvesSpec = spec.curves ?? [];
    for (let index = 0; index < this.options.model.curvesData.length; index += 1) {
      const curve = this.options.model.curvesData[index];
      const entry = this.curveEntries[index];
      if (curve === undefined || entry === undefined) continue;
      const nextGeo = buildCurve3DGeometry(THREE, curve, box, curvesSpec[index]?.dashed === true, diagnostics);
      disposeSurfaceGeometry(entry.geometry, diagnostics);
      entry.geometry = nextGeo;
      entry.lines.geometry = nextGeo;
    }

    const posBuf = new Float32Array(3);
    for (let index = 0; index < this.options.model.pointsData.length; index += 1) {
      const pt = this.options.model.pointsData[index];
      const entry = this.pointEntries[index];
      if (pt === undefined || entry === undefined) continue;
      if (pt.valid) {
        box.apply(pt.x, pt.y, pt.z, posBuf, 0);
        entry.sprite.position.set(posBuf[0] ?? 0, posBuf[1] ?? 0, posBuf[2] ?? 0);
        entry.sprite.visible = true;
      } else {
        entry.sprite.visible = false;
      }
    }

    this.syncRuntimeMaterials();

    if (rebuildAxes && this.axes !== null) {
      scene.remove(this.axes.object);
      this.axes.dispose();
      this.axes = createAxes3D(
        THREE,
        this.ranges,
        theme,
        this.options.elements.stage.ownerDocument,
        diagnostics,
      );
      this.axes.object.renderOrder = 0;
      scene.add(this.axes.object);
    }
  }

  private handleTheme(theme: ThemeInfo): void {
    if (this.axes !== null) this.axes.updateTheme(theme);
    this.updateLegendAppearance();
    if (this.options.model.liveSnapshot !== null && this.options.model.liveSnapshot.mode !== theme.mode) {
      clearLiveSnapshot(this.options.model);
    }
    if (this.state === "LIVE") {
      this.syncRuntimeMaterials();
      this.rebuildPointEntries();
      this.options.services.scheduler.request(this);
    }
  }

  private handleContextLost = (event: Event): void => {
    event.preventDefault();
    if (this.suppressContextLoss || this.state === "DISPOSED") return;
    clearLiveSnapshot(this.options.model);
    this.release(false);
  };

  private disposePointEntries(): void {
    const scene = this.scene;
    const diagnostics = this.options.services.diagnostics;
    for (const entry of this.pointEntries) {
      scene?.remove(entry.sprite);
      this.runCleanup(() => entry.material.dispose(), "3D point material disposal failed");
      this.runCleanup(() => {
        entry.texture.dispose();
        diagnostics.dec("textures");
      }, "3D point texture disposal failed");
    }
    this.pointEntries = [];
  }

  private disposeSceneContent(): void {
    const diagnostics = this.options.services.diagnostics;
    for (const entry of this.surfaceEntries) {
      this.runCleanup(() => disposeSurfaceGeometry(entry.solidGeometry, diagnostics), "3D solid geometry disposal failed");
      this.runCleanup(() => disposeSurfaceGeometry(entry.gridGeometry, diagnostics), "3D grid geometry disposal failed");
      if (entry.borderGeometry !== null) {
        this.runCleanup(() => {
          if (entry.borderGeometry !== null) disposeSurfaceGeometry(entry.borderGeometry, diagnostics);
        }, "3D border geometry disposal failed");
      }
      this.runCleanup(() => entry.solidMaterial.dispose(), "3D solid material disposal failed");
      this.runCleanup(() => entry.gridMaterial.dispose(), "3D grid material disposal failed");
      if (entry.borderMaterial !== null) {
        this.runCleanup(() => entry.borderMaterial?.dispose(), "3D border material disposal failed");
      }
    }
    this.surfaceEntries = [];

    for (const entry of this.curveEntries) {
      this.runCleanup(() => disposeSurfaceGeometry(entry.geometry, diagnostics), "3D curve geometry disposal failed");
      this.runCleanup(() => entry.material.dispose(), "3D curve material disposal failed");
    }
    this.curveEntries = [];

    this.disposePointEntries();
  }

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
          style: this.activeStyle(),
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
    this.disposeSceneContent();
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
    this.canvas = null;
    this.options.elements.liveLayer.replaceChildren();
    this.options.elements.liveLayer.hidden = true;
    this.options.elements.staticLayer.hidden = false;
    if (!snapshotCaptured) {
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
    this.syncBadge();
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

  private syncBadge(): void {
    const badge = this.options.elements.badge;
    const showDiag = this.options.services.settings().showDiagnosticsBadge;
    if (this.fallbackBadgeText !== null && showDiag) {
      badge.textContent = `${this.fallbackBadgeText} · ${this.state}`;
      badge.hidden = false;
    } else if (this.fallbackBadgeText !== null) {
      badge.textContent = this.fallbackBadgeText;
      badge.hidden = false;
    } else if (showDiag) {
      badge.textContent = this.state;
      badge.hidden = false;
    } else {
      badge.hidden = true;
    }
  }

  private drawStaticSafely(): void {
    try {
      this.lastStaticWidth = this.stageWidth();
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
