import { getActiveLocale, getUiStrings } from "../../core/i18n";
import { formatTick } from "../../core/math";
import type { Renderable } from "../../core/runtime/frameScheduler";
import { ResourceBag } from "../../core/runtime/resourceBag";
import type { PlotStyle, ThemeInfo } from "../../core/types";
import { getPlotStylePreset, getSandboxStylePalette, type SandboxPalette } from "../../render/styles";
import { applyCssProps, appendSvg, createSvgElement, setSvgAttributes } from "../../render/svg/svgUtil";
import { prefersReducedMotion } from "../../render/ui/printContext";
import type { TemplateInstance, TemplateIO } from "../index";
import { createTemplateFrame, type TemplateFrameElements } from "../shared/templateFrame";
import {
  analyzeMat2,
  formatScalar,
  interpolateMat2,
  type Eigen2DAnalysis,
  type Mat2,
} from "./eigen2d";
import type { Transform2DSpec } from "./schema";
import {
  clientDeltaToStageDeltaPure,
  clientToStagePointPure,
  computeDefaultTransformCamera,
  zoomTransformCameraAtAnchor,
} from "./transformCamera";
import { buildTransformReadouts } from "./transformReadoutModel";
import {
  acquireTransformPoolLine,
  acquireTransformPoolTick,
  hideUnusedTransformPool,
} from "./transformSvgPool";
import {
  clampTransformCamera,
  clipInfiniteLineToRect,
  computeDeformedGridSegments,
  computeWorldViewport,
  pickNiceStep,
  placeQuadrantLabels,
  type LabelPlacementInput,
  type TransformCamera,
  type WorldViewportMetrics,
} from "./transformGridMath";

const ANIM_CYCLE_SECONDS = 3.2;
const DEFAULT_STAGE_W = 580;
const DEFAULT_STAGE_H = 400;
const UNIT_CIRCLE_SEGS = 72;
const DRAG_THRESHOLD_PX = 5;
const WHEEL_ZOOM_STEP = 1.15;
const HUD_ZOOM_STEP = 1.25;
const MAX_DEFORMED_LINES_PER_AXIS = 41;

// Precomputed unit circle samples to keep 60fps updates allocation-light
const UNIT_CIRCLE_COS = new Float64Array(UNIT_CIRCLE_SEGS + 1);
const UNIT_CIRCLE_SIN = new Float64Array(UNIT_CIRCLE_SEGS + 1);
for (let i = 0; i <= UNIT_CIRCLE_SEGS; i += 1) {
  const theta = (i / UNIT_CIRCLE_SEGS) * Math.PI * 2;
  UNIT_CIRCLE_COS[i] = Math.cos(theta);
  UNIT_CIRCLE_SIN[i] = Math.sin(theta);
}

interface TransformSnapshot {
  style: PlotStyle;
  t: number;
  matrix: Mat2;
  camera?: TransformCamera;
}

interface CachedEigenSlot {
  readonly vx: number;
  readonly vy: number;
  readonly spanLine: SVGLineElement;
  readonly arrowLine: SVGLineElement;
  readonly arrowHead: SVGPolygonElement;
  readonly leaderLine: SVGLineElement;
  readonly label: SVGTextElement;
}

interface CachedUserVector {
  readonly vx: number;
  readonly vy: number;
  readonly origLine: SVGLineElement;
  readonly transLine: SVGLineElement;
  readonly arrowHead: SVGPolygonElement;
  readonly leaderLine: SVGLineElement | null;
  readonly label: SVGTextElement | null;
}

interface CachedBasisVector {
  readonly name: string;
  readonly line: SVGLineElement;
  readonly arrowHead: SVGPolygonElement;
  readonly leaderLine: SVGLineElement;
  readonly label: SVGTextElement;
}

interface DesktopDragState {
  pointerId: number;
  startX: number;
  startY: number;
  startCamera: TransformCamera;
  moved: boolean;
}

type TouchGestureState =
  | {
    mode: "single";
    pointerId: number;
    startX: number;
    startY: number;
    startCamera: TransformCamera;
    moved: boolean;
  }
  | {
    mode: "pinch";
    startDist: number;
    startAnchorWorld: { x: number; y: number };
    startCamera: TransformCamera;
  };

interface TransformStageDom {
  readonly svg: SVGSVGElement;
  readonly refGridGroup: SVGGElement;
  readonly deformedGridGroup: SVGGElement;
  readonly eigenGroup: SVGGElement;
  readonly ticksGroup: SVGGElement;
  readonly refGridPool: SVGLineElement[];
  readonly deformedGridPool: SVGLineElement[];
  readonly tickLabelPool: SVGTextElement[];
  readonly detPoly: SVGPolygonElement;
  readonly origCircle: SVGCircleElement | null;
  readonly ellipsePath: SVGPathElement | null;
  eigenSlots: CachedEigenSlot[];
  readonly userVectors: readonly CachedUserVector[];
  readonly basisI: CachedBasisVector;
  readonly basisJ: CachedBasisVector;
  readonly originDot: SVGCircleElement;
  readonly colorI: string;
  readonly colorJ: string;
  readonly colorAccent: string;
  readonly colorFlip: string;
  readonly colorEigen: string;
  readonly detFillOpacity: string;
  readonly isDark: boolean;
  readonly monoFont: string;
  readonly uiFont: string;
  readonly palette: SandboxPalette;
}

function isZh(): boolean {
  return getActiveLocale() !== "en";
}

function addLeaderAndLabel(
  parent: SVGElement,
  color: string,
  surface: string,
  font: string,
  size: number,
  cls?: string,
  text?: string,
): { leaderLine: SVGLineElement; label: SVGTextElement } {
  const leaderLine = appendSvg(parent, "line", {
    class: "fv-transform-leader-line",
    stroke: color,
    "stroke-width": 1.1,
    "stroke-dasharray": "2 2",
    "stroke-opacity": 0.78,
    opacity: 0,
  });
  const attrs: Record<string, string | number> = {
    fill: color,
    stroke: surface,
    "stroke-width": 3,
    "paint-order": "stroke",
    "font-family": font,
    "font-size": size,
    "font-weight": 700,
  };
  if (cls !== undefined) attrs.class = cls;
  const label = appendSvg(parent, "text", attrs, text);
  return { leaderLine, label };
}

function ownerResizeObserver(win: Window | null): typeof ResizeObserver | null {
  if (win === null) return null;
  return (win as Window & { ResizeObserver?: typeof ResizeObserver }).ResizeObserver ?? null;
}

function computeDefaultCamera(spec: Transform2DSpec, matrix: Mat2): TransformCamera {
  return computeDefaultTransformCamera(spec, matrix);
}

function updateArrowElements(
  line: SVGLineElement,
  head: SVGPolygonElement,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  headLen: number,
  halfW: number,
  minLen: number,
): boolean {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len <= minLen) {
    line.setAttribute("opacity", "0");
    head.setAttribute("opacity", "0");
    return false;
  }
  const ux = dx / len;
  const uy = dy / len;
  const effectiveHead = Math.min(headLen, len * 0.65);
  const shaftEndX = x2 - ux * (effectiveHead * 0.72);
  const shaftEndY = y2 - uy * (effectiveHead * 0.72);
  const baseX = x2 - ux * effectiveHead;
  const baseY = y2 - uy * effectiveHead;
  const px = -uy * halfW;
  const py = ux * halfW;

  line.setAttribute("x1", x1.toFixed(1));
  line.setAttribute("y1", y1.toFixed(1));
  line.setAttribute("x2", shaftEndX.toFixed(1));
  line.setAttribute("y2", shaftEndY.toFixed(1));
  line.setAttribute("opacity", "1");

  head.setAttribute(
    "points",
    `${x2.toFixed(1)},${y2.toFixed(1)} ${(baseX + px).toFixed(1)},${(baseY + py).toFixed(1)} ${(baseX - px).toFixed(1)},${(baseY - py).toFixed(1)}`,
  );
  head.setAttribute("opacity", "1");
  return true;
}

export class Transform2DViewInstance implements TemplateInstance {
  private readonly spec: Transform2DSpec;
  private readonly io: TemplateIO;
  private readonly isMobile: boolean;
  private frame: TemplateFrameElements<null> | null = null;
  private resources: ResourceBag | null = null;
  private style: PlotStyle;

  private activeMatrix: Mat2;
  private currentT: number;
  private camera: TransformCamera;
  private stageWidth = DEFAULT_STAGE_W;
  private stageHeight = DEFAULT_STAGE_H;

  private playing = false;
  private animPhase = 0;
  private lastTickSec = 0;
  private isVisible = true;
  private pausedByVisibility = false;

  private cameraDirty = false;
  private zoomEnabled = false;
  private touchActive = false;
  private suppressNextClick = false;
  private desktopDrag: DesktopDragState | null = null;
  private readonly activeTouches = new Map<number, { x: number; y: number }>();
  private touchGesture: TouchGestureState | null = null;

  private hudEl: HTMLDivElement | null = null;
  private stageDom: TransformStageDom | null = null;
  private sliderEl: HTMLInputElement | null = null;
  private valueLabelEl: HTMLSpanElement | null = null;
  private playBtnEl: HTMLButtonElement | null = null;

  private readonly viewTask: Renderable = {
    renderFrame: () => {
      if (!this.cameraDirty || this.stageDom === null) return;
      this.cameraDirty = false;
      this.renderFullView();
    },
  };

  private readonly animTask: Renderable = {
    renderFrame: () => {
      if (!this.playing) return;
      const now = performance.now() / 1000;
      const dt = Math.min(0.1, Math.max(0, now - this.lastTickSec));
      this.lastTickSec = now;
      this.animPhase = (this.animPhase + dt / ANIM_CYCLE_SECONDS) % 1;
      // Smooth ease-in-out ping-pong in [0, 1]
      const rawWave = this.animPhase < 0.5 ? this.animPhase * 2 : 2 - this.animPhase * 2;
      const smooth = rawWave * rawWave * (3 - 2 * rawWave);
      this.currentT = Math.round(smooth * 100) / 100;
      this.syncSliderUi();
      if (this.cameraDirty) {
        this.cameraDirty = false;
        this.renderFullView();
      } else {
        this.updateDynamicGeometry();
      }
      this.io.services.scheduler.request(this.animTask);
    },
  };

  constructor(spec: Transform2DSpec, io: TemplateIO) {
    this.spec = spec;
    this.io = io;
    this.isMobile = Boolean(io.services.isMobile);
    this.style = spec.style ?? io.services.settings().defaultPlotStyle;
    this.activeMatrix = spec.matrix;
    this.currentT = spec.initialT;
    this.camera = computeDefaultCamera(spec, spec.matrix);
    this.stageHeight = spec.height ?? DEFAULT_STAGE_H;
  }

  mount(host: HTMLElement): void {
    this.dispose();
    const resources = new ResourceBag(this.io.services.diagnostics);
    this.resources = resources;

    const frame = createTemplateFrame(host, {
      kind: "matrix",
      viewportMode: "custom",
      title: this.spec.title,
      subtitle: this.spec.subtitle,
      ariaLabel: this.spec.title ?? "2D linear transformation stage",
      height: this.spec.height ?? DEFAULT_STAGE_H,
      minHeight: 240,
      style: this.style,
      diagnostics: this.io.services.diagnostics,
      scheduler: this.io.services.scheduler,
      visibility: this.io.services.visibility,
      isMobile: this.isMobile,
      onStyleChange: (nextStyle) => {
        this.style = nextStyle;
        this.buildSvg();
      },
      onReset: () => {
        this.stopPlayback();
        this.activeMatrix = this.spec.matrix;
        this.currentT = this.spec.initialT;
        this.camera = computeDefaultCamera(this.spec, this.spec.matrix);
        this.syncSliderUi();
        if (this.stageDom === null) {
          this.buildSvg();
        } else {
          this.renderFullView();
        }
      },
      onCopyPng: this.io.onCopyPng !== undefined
        ? () => {
          void this.io.onCopyPng?.(frame.staticLayer);
        }
        : undefined,
      onExportPng: this.io.onExportPng !== undefined
        ? (opts) => {
          void this.io.onExportPng?.(frame.staticLayer, "transform2d", opts);
        }
        : undefined,
    });
    this.frame = frame;

    if (this.isMobile) {
      frame.stage.classList.add("is-mobile-guard");
    }

    this.buildZoomHud(frame.stage, resources);
    this.bindStageInteractions(frame.stage, resources);

    resources.add(
      this.io.services.theme.subscribe(() => {
        this.buildSvg();
      }),
    );

    // Pause animation & deactivate touch/zoom automatically when scrolled off-screen
    resources.add(
      this.io.services.visibility.observe(frame.root, (visible) => {
        this.isVisible = visible;
        if (!visible) {
          this.zoomEnabled = false;
          this.setTouchActive(false);
          if (this.playing) {
            this.pausedByVisibility = true;
            this.stopPlayback();
          }
        } else if (this.pausedByVisibility) {
          this.pausedByVisibility = false;
          this.startPlayback();
        }
      }),
    );

    const Observer = ownerResizeObserver(frame.stage.ownerDocument?.defaultView ?? null);
    if (Observer !== null) {
      const observer = new Observer((entries) => {
        if (this.frame === null) return;
        const rect = entries[0]?.contentRect;
        const nextW = Math.round(rect !== undefined && rect.width > 0 ? rect.width : this.measureStageWidth());
        const nextH = Math.round(rect !== undefined && rect.height > 0 ? rect.height : this.measureStageHeight());
        if (nextW > 0 && nextH > 0 && (nextW !== this.stageWidth || nextH !== this.stageHeight)) {
          this.stageWidth = nextW;
          this.stageHeight = nextH;
          this.scheduleCameraRender();
        }
      });
      observer.observe(frame.stage);
      resources.observe(observer);
    }

    this.buildControls();
    this.buildSvg();
  }

  dispose(): void {
    this.stopPlayback();
    this.io.services.scheduler.cancel(this.viewTask);
    this.cameraDirty = false;
    this.pausedByVisibility = false;
    this.zoomEnabled = false;
    this.touchActive = false;
    this.desktopDrag = null;
    this.touchGesture = null;
    this.activeTouches.clear();
    this.hudEl?.remove();
    this.hudEl = null;
    this.resources?.dispose();
    this.resources = null;
    this.frame?.dispose();
    this.frame = null;
    this.stageDom = null;
    this.sliderEl = null;
    this.valueLabelEl = null;
    this.playBtnEl = null;
  }

  snapshot(): TransformSnapshot {
    return {
      style: this.style,
      t: this.currentT,
      matrix: this.activeMatrix,
      camera: { ...this.camera },
    };
  }

  restore(snapshot: unknown): void {
    if (typeof snapshot !== "object" || snapshot === null) return;
    const snap = snapshot as Partial<TransformSnapshot>;
    let needsThemeRebuild = false;
    let cameraChanged = false;

    if (typeof snap.style === "string" && snap.style !== this.style) {
      this.style = snap.style;
      this.frame?.setStyle(this.style);
      needsThemeRebuild = true;
    }
    if (typeof snap.t === "number" && Number.isFinite(snap.t)) {
      this.currentT = Math.min(1, Math.max(0, snap.t));
    }
    if (Array.isArray(snap.matrix) && snap.matrix.length === 2) {
      this.activeMatrix = snap.matrix as Mat2;
    }
    if (snap.camera !== undefined && typeof snap.camera === "object" && snap.camera !== null) {
      this.camera = clampTransformCamera(snap.camera);
      cameraChanged = true;
    }

    if (this.frame !== null) {
      this.syncSliderUi();
      if (needsThemeRebuild || this.stageDom === null) {
        this.buildSvg();
      } else if (cameraChanged) {
        this.renderFullView();
      } else {
        this.updateDynamicGeometry();
      }
    }
  }

  private measureStageWidth(): number {
    const frame = this.frame;
    if (frame === null) return DEFAULT_STAGE_W;
    return Math.max(1, Math.round(frame.stage.clientWidth || frame.staticLayer.clientWidth || DEFAULT_STAGE_W));
  }

  private measureStageHeight(): number {
    const frame = this.frame;
    const fallback = this.spec.height ?? DEFAULT_STAGE_H;
    if (frame === null) return fallback;
    return Math.max(1, Math.round(frame.stage.clientHeight || frame.staticLayer.clientHeight || fallback));
  }

  private currentMetrics(): WorldViewportMetrics {
    return computeWorldViewport(this.camera, this.stageWidth, this.stageHeight);
  }

  private scheduleCameraRender(): void {
    this.cameraDirty = true;
    this.io.services.scheduler.request(this.viewTask);
  }

  private isInsideHud(target: EventTarget | null): boolean {
    if (this.hudEl === null || target === null) return false;
    if (typeof this.hudEl.contains === "function") {
      return this.hudEl.contains(target as Node);
    }
    return false;
  }

  private setTouchActive(active: boolean): void {
    const stage = this.frame?.stage;
    if (stage === undefined || this.touchActive === active) return;
    this.touchActive = active;
    if (active) {
      stage.classList.remove("is-mobile-guard");
      stage.classList.add("is-touch-active");
    } else {
      stage.classList.remove("is-touch-active");
      if (this.isMobile) {
        stage.classList.add("is-mobile-guard");
      }
    }
  }

  private clientToStagePoint(clientX: number, clientY: number): { x: number; y: number } {
    const svg = this.stageDom?.svg ?? this.frame?.stage;
    const rect = svg !== undefined ? svg.getBoundingClientRect() : null;
    return clientToStagePointPure(clientX, clientY, rect, this.stageWidth, this.stageHeight);
  }

  private clientDeltaToStageDelta(dx: number, dy: number): { dx: number; dy: number } {
    const svg = this.stageDom?.svg ?? this.frame?.stage;
    const rect = svg !== undefined ? svg.getBoundingClientRect() : null;
    return clientDeltaToStageDeltaPure(dx, dy, rect, this.stageWidth, this.stageHeight);
  }

  private zoomBy(factor: number, anchorClient?: { x: number; y: number }): void {
    if (!Number.isFinite(factor) || factor <= 0) return;
    const metricsBefore = this.currentMetrics();
    const anchorStage = anchorClient !== undefined
      ? this.clientToStagePoint(anchorClient.x, anchorClient.y)
      : { x: this.stageWidth * 0.5, y: this.stageHeight * 0.5 };
    this.camera = zoomTransformCameraAtAnchor(this.camera, metricsBefore, factor, anchorStage);
    this.scheduleCameraRender();
  }

  private resetCameraOnly(): void {
    this.camera = computeDefaultCamera(this.spec, this.activeMatrix);
    this.scheduleCameraRender();
  }

  private buildZoomHud(stage: HTMLDivElement, resources: ResourceBag): void {
    const hudStrings = getUiStrings().hud;
    const hud = stage.createDiv({ cls: "fv-viewport-hud" });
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
    resources.listen(hud, "pointerdown", swallow);
    resources.listen(hud, "dblclick", swallow);
    resources.listen(zoomInBtn, "click", (event) => {
      event.stopPropagation();
      this.zoomBy(HUD_ZOOM_STEP);
    });
    resources.listen(zoomOutBtn, "click", (event) => {
      event.stopPropagation();
      this.zoomBy(1 / HUD_ZOOM_STEP);
    });
    this.hudEl = hud;
  }

  private bindStageInteractions(stage: HTMLDivElement, resources: ResourceBag): void {
    resources.listen(
      stage,
      "click",
      (event) => {
        if (this.isInsideHud(event.target)) {
          this.suppressNextClick = false;
          return;
        }
        if (this.suppressNextClick) {
          this.suppressNextClick = false;
          event.preventDefault();
          event.stopPropagation();
          if (typeof event.stopImmediatePropagation === "function") {
            event.stopImmediatePropagation();
          }
          return;
        }
        this.zoomEnabled = true;
      },
      { capture: true },
    );

    resources.listen(stage, "pointerdown", ((event: PointerEvent) => {
      if (this.stageDom === null || this.isInsideHud(event.target)) return;
      this.suppressNextClick = false;

      if (event.pointerType === "touch") {
        this.onTouchDown(event, stage);
        return;
      }

      if (event.button !== undefined && event.button !== 0) return;
      this.zoomEnabled = true;
      this.desktopDrag = {
        pointerId: event.pointerId ?? 1,
        startX: event.clientX,
        startY: event.clientY,
        startCamera: { ...this.camera },
        moved: false,
      };
    }) as EventListener);

    resources.listen(stage, "pointermove", ((event: PointerEvent) => {
      if (this.stageDom === null) return;
      if (event.pointerType === "touch") {
        this.onTouchMove(event);
        return;
      }
      this.onDesktopMove(event, stage);
    }) as EventListener);

    const endPointer = ((event: PointerEvent) => {
      if (event.pointerType === "touch") {
        this.onTouchEnd(event, stage);
        return;
      }
      this.onDesktopEnd(event, stage);
    }) as EventListener;

    resources.listen(stage, "pointerup", endPointer);
    resources.listen(stage, "pointercancel", endPointer);

    resources.listen(stage, "pointerleave", () => {
      this.zoomEnabled = false;
    });

    resources.listen(
      stage,
      "wheel",
      ((event: WheelEvent) => {
        if (!this.zoomEnabled || this.stageDom === null) return;
        event.preventDefault();
        const factor = event.deltaY < 0 ? WHEEL_ZOOM_STEP : 1 / WHEEL_ZOOM_STEP;
        this.zoomBy(factor, { x: event.clientX, y: event.clientY });
      }) as EventListener,
      { passive: false },
    );

    resources.listen(stage, "dblclick", ((event: MouseEvent) => {
      if (this.isInsideHud(event.target)) return;
      event.preventDefault();
      this.resetCameraOnly();
    }) as EventListener);

    const doc = stage.ownerDocument;
    if (doc !== null && typeof doc.addEventListener === "function") {
      resources.listen(doc, "pointerdown", ((event: PointerEvent) => {
        if (!this.touchActive) return;
        const target = event.target as Node | null;
        if (target !== null && typeof stage.contains === "function" && stage.contains(target)) {
          return;
        }
        this.setTouchActive(false);
      }) as EventListener);
    }
  }

  private onDesktopMove(event: PointerEvent, stage: HTMLDivElement): void {
    const drag = this.desktopDrag;
    const pointerId = event.pointerId ?? 1;
    if (drag === null || drag.pointerId !== pointerId) return;

    const rawDx = event.clientX - drag.startX;
    const rawDy = event.clientY - drag.startY;
    if (!drag.moved) {
      if (Math.hypot(rawDx, rawDy) < DRAG_THRESHOLD_PX) return;
      drag.moved = true;
      stage.classList.add("is-panning");
      try {
        stage.setPointerCapture?.(pointerId);
      } catch {
        // Ignore unsupported capture
      }
    }

    const startMetrics = computeWorldViewport(drag.startCamera, this.stageWidth, this.stageHeight);
    const { dx, dy } = this.clientDeltaToStageDelta(rawDx, rawDy);
    this.camera = clampTransformCamera({
      centerX: drag.startCamera.centerX - dx / startMetrics.pxPerUnit,
      centerY: drag.startCamera.centerY + dy / startMetrics.pxPerUnit,
      worldHalfSpan: drag.startCamera.worldHalfSpan,
    });
    this.scheduleCameraRender();
  }

  private onDesktopEnd(event: PointerEvent, stage: HTMLDivElement): void {
    const drag = this.desktopDrag;
    const pointerId = event.pointerId ?? 1;
    if (drag === null || drag.pointerId !== pointerId) return;
    if (drag.moved) {
      this.suppressNextClick = true;
      stage.classList.remove("is-panning");
      try {
        stage.releasePointerCapture?.(pointerId);
      } catch {
        // Ignore
      }
    }
    this.desktopDrag = null;
  }

  private onTouchDown(event: PointerEvent, stage: HTMLDivElement): void {
    const pointerId = event.pointerId ?? 1;
    this.activeTouches.set(pointerId, { x: event.clientX, y: event.clientY });

    if (this.isMobile && !this.touchActive) {
      this.setTouchActive(true);
      this.touchGesture = null;
      return;
    }

    if (this.activeTouches.size === 1) {
      this.touchGesture = {
        mode: "single",
        pointerId,
        startX: event.clientX,
        startY: event.clientY,
        startCamera: { ...this.camera },
        moved: false,
      };
    } else if (this.activeTouches.size >= 2) {
      const pts = [...this.activeTouches.values()];
      const p1 = pts[0];
      const p2 = pts[1];
      const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      if (dist > 4) {
        const midStage = this.clientToStagePoint((p1.x + p2.x) * 0.5, (p1.y + p2.y) * 0.5);
        const m = this.currentMetrics();
        this.touchGesture = {
          mode: "pinch",
          startDist: dist,
          startAnchorWorld: {
            x: m.screenToWorldX(midStage.x),
            y: m.screenToWorldY(midStage.y),
          },
          startCamera: { ...this.camera },
        };
        stage.classList.add("is-panning");
      }
    }
  }

  private onTouchMove(event: PointerEvent): void {
    const pointerId = event.pointerId ?? 1;
    if (this.activeTouches.has(pointerId)) {
      this.activeTouches.set(pointerId, { x: event.clientX, y: event.clientY });
    }
    const gesture = this.touchGesture;
    if (gesture === null) return;

    if (gesture.mode === "single" && gesture.pointerId === pointerId) {
      const rawDx = event.clientX - gesture.startX;
      const rawDy = event.clientY - gesture.startY;
      if (!gesture.moved && Math.hypot(rawDx, rawDy) < DRAG_THRESHOLD_PX) return;
      gesture.moved = true;
      const startMetrics = computeWorldViewport(gesture.startCamera, this.stageWidth, this.stageHeight);
      const { dx, dy } = this.clientDeltaToStageDelta(rawDx, rawDy);
      this.camera = clampTransformCamera({
        centerX: gesture.startCamera.centerX - dx / startMetrics.pxPerUnit,
        centerY: gesture.startCamera.centerY + dy / startMetrics.pxPerUnit,
        worldHalfSpan: gesture.startCamera.worldHalfSpan,
      });
      this.scheduleCameraRender();
      return;
    }

    if (gesture.mode === "pinch" && this.activeTouches.size >= 2) {
      const pts = [...this.activeTouches.values()];
      const p1 = pts[0];
      const p2 = pts[1];
      const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      if (!(dist > 4)) return;
      const factor = dist / gesture.startDist;
      const nextSpan = clampTransformCamera({
        ...gesture.startCamera,
        worldHalfSpan: gesture.startCamera.worldHalfSpan / factor,
      }).worldHalfSpan;
      const midStage = this.clientToStagePoint((p1.x + p2.x) * 0.5, (p1.y + p2.y) * 0.5);
      const nextPxPerUnit = Math.min(this.stageWidth, this.stageHeight) / (2 * nextSpan);
      const nextCenterX = gesture.startAnchorWorld.x - (midStage.x - this.stageWidth * 0.5) / nextPxPerUnit;
      const nextCenterY = gesture.startAnchorWorld.y + (midStage.y - this.stageHeight * 0.5) / nextPxPerUnit;
      this.camera = clampTransformCamera({
        centerX: nextCenterX,
        centerY: nextCenterY,
        worldHalfSpan: nextSpan,
      });
      this.scheduleCameraRender();
    }
  }

  private onTouchEnd(event: PointerEvent, stage: HTMLDivElement): void {
    const pointerId = event.pointerId ?? 1;
    this.activeTouches.delete(pointerId);
    if (this.touchGesture?.mode === "single" && this.touchGesture.moved) {
      this.suppressNextClick = true;
    }
    if (this.activeTouches.size === 0) {
      this.touchGesture = null;
      stage.classList.remove("is-panning");
    }
  }

  private startPlayback(): void {
    if (this.playing || !this.isVisible) return;
    if (prefersReducedMotion(this.frame?.root.ownerDocument?.defaultView ?? null)) return;
    this.playing = true;
    this.animPhase = this.currentT * 0.5;
    this.lastTickSec = performance.now() / 1000;
    if (this.playBtnEl !== null) {
      this.playBtnEl.textContent = "⏸";
      this.playBtnEl.setAttribute("aria-pressed", "true");
      this.playBtnEl.classList.add("is-playing");
    }
    this.io.services.scheduler.request(this.animTask);
  }

  private stopPlayback(): void {
    if (!this.playing) return;
    this.playing = false;
    this.io.services.scheduler.cancel(this.animTask);
    if (this.playBtnEl !== null) {
      this.playBtnEl.textContent = "▶";
      this.playBtnEl.setAttribute("aria-pressed", "false");
      this.playBtnEl.classList.remove("is-playing");
    }
  }

  private syncSliderUi(): void {
    if (this.sliderEl !== null) {
      this.sliderEl.value = String(this.currentT);
      applyCssProps(this.sliderEl, { "--fv-progress": `${(this.currentT * 100).toFixed(1)}%` });
    }
    if (this.valueLabelEl !== null) {
      this.valueLabelEl.textContent = `t = ${this.currentT.toFixed(2)}`;
    }
  }

  private applyMatrixPreset(nextMatrix: Mat2): void {
    this.stopPlayback();
    this.activeMatrix = nextMatrix;
    this.currentT = 1;
    this.syncSliderUi();
    if (this.stageDom === null) {
      this.buildSvg();
      return;
    }
    // Preserve current world camera & existing <svg>; updateDynamicGeometry syncs eigen slots & readouts from M(t)
    this.updateDynamicGeometry();
  }

  private buildControls(): void {
    const frame = this.frame;
    const resources = this.resources;
    if (frame === null || resources === null) return;

    frame.controls.replaceChildren();
    const zh = isZh();

    const sliderRow = frame.controls.createDiv({ cls: "fastviz-param-row" });

    const playBtn = sliderRow.createEl("button", {
      cls: "fastviz-param-play",
      text: "▶",
      title: zh ? "播放/暂停变换动画" : "Play/pause transformation animation",
      attr: {
        type: "button",
        "aria-label": zh ? "播放变换动画" : "Play transformation animation",
        "aria-pressed": "false",
        "data-transform-action": "play",
      },
    });
    this.playBtnEl = playBtn;

    resources.listen(playBtn, "click", () => {
      this.pausedByVisibility = false;
      if (this.playing) this.stopPlayback();
      else this.startPlayback();
    });

    const stepBtn = sliderRow.createEl("button", {
      cls: "fastviz-param-play",
      text: "⏭",
      title: zh ? "单步推进 t (+0.10)" : "Step t (+0.10)",
      attr: {
        type: "button",
        "aria-label": zh ? "单步推进变换参数 t" : "Step transformation parameter t",
        "data-transform-action": "step",
      },
    });
    resources.listen(stepBtn, "click", () => {
      this.pausedByVisibility = false;
      this.stopPlayback();
      this.currentT = this.currentT >= 0.995 ? 0 : Math.min(1, Math.round((this.currentT + 0.1) * 100) / 100);
      this.syncSliderUi();
      this.updateDynamicGeometry();
    });

    sliderRow.createSpan({ cls: "fastviz-param-name", text: "t" });

    const slider = sliderRow.createEl("input", {
      cls: "fastviz-param-input",
      type: "range",
      value: String(this.currentT),
      attr: {
        "aria-label": zh ? "线性变换插值参数 t" : "Linear transformation interpolation t",
        "data-transform-slider": "t",
      },
    });
    slider.min = "0";
    slider.max = "1";
    slider.step = "0.01";
    applyCssProps(slider, { "--fv-progress": `${(this.currentT * 100).toFixed(1)}%` });
    this.sliderEl = slider;

    const valLabel = sliderRow.createSpan({
      cls: "fastviz-step-counter",
      text: `t = ${this.currentT.toFixed(2)}`,
    });
    this.valueLabelEl = valLabel;

    resources.listen(slider, "input", () => {
      this.stopPlayback();
      const v = Number(slider.value);
      if (Number.isFinite(v)) {
        this.currentT = Math.min(1, Math.max(0, v));
        this.syncSliderUi();
        this.updateDynamicGeometry();
      }
    });

    if (this.spec.presets.length > 0) {
      const presetBar = frame.controls.createDiv({ cls: "fastviz-param-presets" });

      const origBtn = presetBar.createEl("button", {
        cls: "fastviz-param-preset-btn",
        text: zh ? "初始矩阵" : "Initial",
        attr: { type: "button", "data-transform-preset": "initial" },
      });
      resources.listen(origBtn, "click", () => {
        this.applyMatrixPreset(this.spec.matrix);
      });

      for (const preset of this.spec.presets) {
        const btn = presetBar.createEl("button", {
          cls: "fastviz-param-preset-btn",
          text: preset.label,
          attr: { type: "button", "data-transform-preset": preset.label },
        });
        resources.listen(btn, "click", () => {
          this.applyMatrixPreset(preset.matrix);
        });
      }
    }
  }

  /**
   * Builds the persistent SVG layer hierarchy ONCE (on mount or theme/style change)
   * and caches all dynamic geometry elements & pools for zero-allocation 60fps updates.
   */
  private buildSvg(): void {
    const frame = this.frame;
    if (frame === null) return;

    this.stageWidth = this.measureStageWidth();
    this.stageHeight = this.measureStageHeight();

    const theme: ThemeInfo = this.io.services.theme.current;
    const preset = getPlotStylePreset(this.style, theme);
    const palette = getSandboxStylePalette(this.style, theme);
    const isDark = theme.mode === "dark";

    const colorI = preset.curveColors[0] ?? palette.c1;
    const colorJ = isDark ? "#fb923c" : "#c2410c";
    const colorFlip = isDark ? "#fb7185" : "#e11d48";
    const colorEigen = preset.curveColors[4] ?? palette.c5;
    const colorCircle = preset.curveColors[3] ?? palette.c4;

    const monoFont = "var(--font-monospace, ui-monospace, SFMono-Regular, Menlo, monospace)";
    const uiFont = theme.fontFamily || "sans-serif";

    const svg = createSvgElement("svg");
    setSvgAttributes(svg, {
      class: "fv-matrix-svg fv-transform-svg",
      width: this.stageWidth,
      height: this.stageHeight,
      viewBox: `0 0 ${this.stageWidth} ${this.stageHeight}`,
      role: "img",
      "aria-label": this.spec.title ?? "2D Linear Transformation",
    });

    const refGridGroup = appendSvg(svg, "g", { class: "fv-transform-ref-grid" });
    const deformedGridGroup = appendSvg(svg, "g", { class: "fv-transform-deformed-grid" });
    const geometryGroup = appendSvg(svg, "g", { class: "fv-transform-geometry" });

    const detFillOpacity = isDark ? "0.24" : "0.16";
    const detPoly = appendSvg(geometryGroup, "polygon", {
      class: "fv-transform-det-parallelogram",
      "fill-opacity": detFillOpacity,
      "stroke-opacity": 0.65,
      "stroke-width": 1.2,
    });

    let origCircle: SVGCircleElement | null = null;
    let ellipsePath: SVGPathElement | null = null;
    if (this.spec.showUnitCircle) {
      origCircle = appendSvg(geometryGroup, "circle", {
        fill: "none", stroke: palette.muted, "stroke-opacity": 0.35, "stroke-width": 1, "stroke-dasharray": "4 3",
      });
      ellipsePath = appendSvg(geometryGroup, "path", {
        class: "fv-transform-unit-ellipse", fill: "none", stroke: colorCircle, "stroke-width": 1.8, "stroke-opacity": 0.9,
      });
    }

    const eigenGroup = appendSvg(geometryGroup, "g", { class: "fv-transform-eigen-group" });

    const userVectors: CachedUserVector[] = this.spec.vectors.map((vec, idx) => {
      const vecColor = vec.color ?? preset.curveColors[(idx + 2) % preset.curveColors.length] ?? palette.c3;
      const origLine = appendSvg(geometryGroup, "line", { stroke: vecColor, "stroke-width": 1.2, "stroke-dasharray": "3 3", "stroke-opacity": 0.45 });
      const transLine = appendSvg(geometryGroup, "line", { class: "fv-transform-user-vector", stroke: vecColor, "stroke-width": 2.2, "stroke-linecap": "round" });
      const arrowHead = appendSvg(geometryGroup, "polygon", { class: "fv-transform-user-vector-head", fill: vecColor });
      const ll = vec.label !== null ? addLeaderAndLabel(geometryGroup, vecColor, palette.surface, uiFont, 12, undefined, vec.label) : null;
      return { vx: vec.x, vy: vec.y, origLine, transLine, arrowHead, leaderLine: ll?.leaderLine ?? null, label: ll?.label ?? null };
    });

    const makeBasis = (name: string, color: string, hollowHead: boolean): CachedBasisVector => {
      const tag = name === "î" ? "i" : "j";
      const line = appendSvg(geometryGroup, "line", {
        class: "fv-transform-basis-vector", "data-basis": tag, stroke: color, "stroke-width": 2.8, "stroke-linecap": "round",
        ...(hollowHead ? { "stroke-dasharray": "7 3" } : {}),
      });
      const arrowHead = appendSvg(geometryGroup, "polygon", {
        class: "fv-transform-basis-head", "data-basis": tag, fill: hollowHead ? palette.surface : color, stroke: color, "stroke-width": hollowHead ? 1.8 : 0.6,
      });
      const { leaderLine, label } = addLeaderAndLabel(geometryGroup, color, palette.surface, monoFont, 12, "fv-transform-basis-label");
      label.setAttribute("data-basis", tag);
      return { name, line, arrowHead, leaderLine, label };
    };

    const basisI = makeBasis("î", colorI, false);
    const basisJ = makeBasis("ĵ", colorJ, true);
    const originDot = appendSvg(geometryGroup, "circle", { r: 3.5, fill: palette.text });
    const ticksGroup = appendSvg(svg, "g", { class: "fv-transform-ticks" });

    const dom: TransformStageDom = {
      svg,
      refGridGroup,
      deformedGridGroup,
      eigenGroup,
      ticksGroup,
      refGridPool: [],
      deformedGridPool: [],
      tickLabelPool: [],
      detPoly,
      origCircle,
      ellipsePath,
      eigenSlots: [],
      userVectors,
      basisI,
      basisJ,
      originDot,
      colorI,
      colorJ,
      colorAccent: palette.accent,
      colorFlip,
      colorEigen,
      detFillOpacity,
      isDark,
      monoFont,
      uiFont,
      palette,
    };
    this.stageDom = dom;

    frame.mountSvg(svg, { x: 0, y: 0, width: this.stageWidth, height: this.stageHeight, padding: 0 }, false);
    this.renderFullView();
  }

  private rebuildEigenSlots(dom: TransformStageDom, eigenFull: Eigen2DAnalysis): void {
    dom.eigenGroup.replaceChildren();
    const slots: CachedEigenSlot[] = [];
    if (this.spec.showEigenvectors && eigenFull.eigenvectors.length > 0) {
      eigenFull.eigenvectors.forEach((ev, idx) => {
        const spanLine = appendSvg(dom.eigenGroup, "line", { class: "fv-transform-eigenspan", stroke: dom.colorEigen, "stroke-opacity": 0.42, "stroke-width": 1.3, "stroke-dasharray": "5 4" });
        const arrowLine = appendSvg(dom.eigenGroup, "line", { class: "fv-transform-eigenvector", stroke: dom.colorEigen, "stroke-width": 2, "stroke-linecap": "round" });
        const arrowHead = appendSvg(dom.eigenGroup, "polygon", { class: "fv-transform-eigenvector-head", fill: dom.colorEigen });
        const { leaderLine, label } = addLeaderAndLabel(dom.eigenGroup, dom.colorEigen, dom.palette.surface, dom.monoFont, 11.5, "fv-transform-eigen-label", `λ${idx + 1}=${formatScalar(ev.lambda, 2)}`);
        slots.push({ vx: ev.x, vy: ev.y, spanLine, arrowLine, arrowHead, leaderLine, label });
      });
    }
    dom.eigenSlots = slots;
  }

  private acquirePoolLine(
    pool: SVGLineElement[],
    parent: SVGGElement,
    index: number,
    className?: string,
  ): SVGLineElement {
    return acquireTransformPoolLine(pool, parent, index, className);
  }

  private acquirePoolTick(dom: TransformStageDom, index: number): SVGTextElement {
    return acquireTransformPoolTick(dom.tickLabelPool, dom.ticksGroup, index, {
      fill: dom.palette.muted,
      surface: dom.palette.surface,
      monoFont: dom.monoFont,
    });
  }

  private hideUnusedPool(pool: readonly SVGElement[], usedCount: number): void {
    hideUnusedTransformPool(pool, usedCount);
  }

  /** Updates SVG dimensions, infinite reference grid, smart ticks, static world overlays, and dynamic M(t) geometry. */
  private renderFullView(): void {
    const dom = this.stageDom;
    if (dom === null) return;

    const metrics = this.currentMetrics();
    dom.svg.setAttribute("width", String(metrics.width));
    dom.svg.setAttribute("height", String(metrics.height));
    dom.svg.setAttribute("viewBox", `0 0 ${metrics.width} ${metrics.height}`);

    this.updateReferenceGridAndTicks(dom, metrics);
    this.updateDynamicGeometry(metrics);
  }

  private updateReferenceGridAndTicks(dom: TransformStageDom, metrics: WorldViewportMetrics): void {
    const { width, height, pxPerUnit, xMin, xMax, yMin, yMax } = metrics;
    const step = pickNiceStep(64 / pxPerUnit);

    const kXMin = Math.floor(xMin / step);
    const kXMax = Math.ceil(xMax / step);
    const kYMin = Math.floor(yMin / step);
    const kYMax = Math.ceil(yMax / step);

    let lineCount = 0;

    // Vertical reference grid lines
    for (let k = kXMin; k <= kXMax; k += 1) {
      const worldX = k * step;
      const sx = metrics.worldToScreenX(worldX);
      if (sx < -2 || sx > width + 2) continue;
      const isAxis = k === 0;
      const line = this.acquirePoolLine(dom.refGridPool, dom.refGridGroup, lineCount++);
      setSvgAttributes(line, {
        x1: sx.toFixed(1),
        y1: 0,
        x2: sx.toFixed(1),
        y2: height,
        stroke: isAxis ? dom.palette.muted : dom.palette.grid,
        "stroke-opacity": isAxis ? 0.52 : 0.24,
        "stroke-width": isAxis ? 1.15 : 0.75,
      });
    }

    // Horizontal reference grid lines
    for (let k = kYMin; k <= kYMax; k += 1) {
      const worldY = k * step;
      const sy = metrics.worldToScreenY(worldY);
      if (sy < -2 || sy > height + 2) continue;
      const isAxis = k === 0;
      const line = this.acquirePoolLine(dom.refGridPool, dom.refGridGroup, lineCount++);
      setSvgAttributes(line, {
        x1: 0,
        y1: sy.toFixed(1),
        x2: width,
        y2: sy.toFixed(1),
        stroke: isAxis ? dom.palette.muted : dom.palette.grid,
        "stroke-opacity": isAxis ? 0.52 : 0.24,
        "stroke-width": isAxis ? 1.15 : 0.75,
      });
    }

    this.hideUnusedPool(dom.refGridPool, lineCount);

    // Smart GeoGebra-style tick labels (axis-attached when visible, edge-clamped when off-screen)
    const axisScreenX = metrics.worldToScreenX(0);
    const axisScreenY = metrics.worldToScreenY(0);
    const xLabelY = axisScreenY < 20
      ? 14
      : (axisScreenY > height - 22 ? height - 8 : axisScreenY + 14);
    const yOnLeftEdge = axisScreenX < 34;
    const yOnRightEdge = axisScreenX > width - 16;
    const yLabelX = yOnLeftEdge ? 8 : (yOnRightEdge ? width - 8 : axisScreenX - 6);
    const yAnchor = yOnLeftEdge ? "start" : "end";

    const collidesOverlay = (px: number, py: number): boolean => {
      // Avoid bottom-right zoom HUD
      if (px > width - 88 && py > height - 44) return true;
      return false;
    };

    let tickCount = 0;

    // X-axis numeric ticks
    for (let k = kXMin; k <= kXMax; k += 1) {
      if (k === 0) continue;
      const worldX = k * step;
      const sx = metrics.worldToScreenX(worldX);
      if (sx < 18 || sx > width - 18) continue;
      if (collidesOverlay(sx, xLabelY)) continue;
      const label = this.acquirePoolTick(dom, tickCount++);
      setSvgAttributes(label, {
        x: sx.toFixed(1),
        y: xLabelY.toFixed(1),
        "text-anchor": "middle",
        "dominant-baseline": "auto",
      });
      label.textContent = formatTick(worldX, step);
    }

    // Y-axis numeric ticks
    for (let k = kYMin; k <= kYMax; k += 1) {
      if (k === 0) continue;
      const worldY = k * step;
      const sy = metrics.worldToScreenY(worldY);
      if (sy < 14 || sy > height - 14) continue;
      if (collidesOverlay(yLabelX, sy)) continue;
      const label = this.acquirePoolTick(dom, tickCount++);
      setSvgAttributes(label, {
        x: yLabelX.toFixed(1),
        y: (sy + 3.5).toFixed(1),
        "text-anchor": yAnchor,
        "dominant-baseline": "auto",
      });
      label.textContent = formatTick(worldY, step);
    }

    // Single "0" near the origin when both axes intersect cleanly on screen
    if (
      axisScreenX >= 20
      && axisScreenX <= width - 16
      && axisScreenY >= 16
      && axisScreenY <= height - 20
      && !collidesOverlay(axisScreenX - 6, axisScreenY + 14)
    ) {
      const originLabel = this.acquirePoolTick(dom, tickCount++);
      setSvgAttributes(originLabel, {
        x: (axisScreenX - 6).toFixed(1),
        y: (axisScreenY + 14).toFixed(1),
        "text-anchor": "end",
        "dominant-baseline": "auto",
      });
      originLabel.textContent = "0";
    }

    this.hideUnusedPool(dom.tickLabelPool, tickCount);

    // Update camera-dependent static world geometry (origin dot, reference unit circle, user vector pre-images, eigen spans)
    dom.originDot.setAttribute("cx", axisScreenX.toFixed(1));
    dom.originDot.setAttribute("cy", axisScreenY.toFixed(1));

    if (dom.origCircle !== null) {
      dom.origCircle.setAttribute("cx", axisScreenX.toFixed(1));
      dom.origCircle.setAttribute("cy", axisScreenY.toFixed(1));
      dom.origCircle.setAttribute("r", pxPerUnit.toFixed(2));
    }

    for (const uv of dom.userVectors) {
      uv.origLine.setAttribute("x1", axisScreenX.toFixed(1));
      uv.origLine.setAttribute("y1", axisScreenY.toFixed(1));
      uv.origLine.setAttribute("x2", metrics.worldToScreenX(uv.vx).toFixed(1));
      uv.origLine.setAttribute("y2", metrics.worldToScreenY(uv.vy).toFixed(1));
    }
  }

  /**
   * Zero-allocation 60fps geometry update: mutates ONLY attributes/textContent
   * on cached SVG elements and pooled grid lines. ZERO replaceChildren().
   */
  private updateDynamicGeometry(metricsArg?: WorldViewportMetrics): void {
    const dom = this.stageDom;
    if (dom === null) return;

    const metrics = metricsArg ?? this.currentMetrics();
    const ox = metrics.worldToScreenX(0);
    const oy = metrics.worldToScreenY(0);
    const scale = metrics.pxPerUnit;

    const mNow = interpolateMat2(this.activeMatrix, this.currentT);
    const analysisNow = analyzeMat2(mNow);
    const a = mNow[0][0];
    const b = mNow[0][1];
    const c = mNow[1][0];
    const d = mNow[1][1];

    // 1. Update infinite deformed grid lines via M(t)⁻¹ inverse projection & Liang–Barsky clipping
    const segments = computeDeformedGridSegments(mNow, metrics, MAX_DEFORMED_LINES_PER_AXIS);
    for (let i = 0; i < segments.length; i += 1) {
      const seg = segments[i];
      const line = this.acquirePoolLine(dom.deformedGridPool, dom.deformedGridGroup, i, "fv-transform-grid-line");
      setSvgAttributes(line, {
        x1: metrics.worldToScreenX(seg.x1).toFixed(1),
        y1: metrics.worldToScreenY(seg.y1).toFixed(1),
        x2: metrics.worldToScreenX(seg.x2).toFixed(1),
        y2: metrics.worldToScreenY(seg.y2).toFixed(1),
        stroke: seg.isAxis ? (seg.isVertical ? dom.colorJ : dom.colorI) : dom.colorAccent,
        "stroke-opacity": seg.isAxis ? 0.68 : (dom.isDark ? 0.36 : 0.32),
        "stroke-width": seg.isAxis ? 1.55 : 1.05,
      });
    }
    this.hideUnusedPool(dom.deformedGridPool, segments.length);

    // 2. Update signed determinant parallelogram
    const ix = a;
    const iy = c;
    const jx = b;
    const jy = d;
    const pix = ox + ix * scale;
    const piy = oy - iy * scale;
    const pijx = ox + (ix + jx) * scale;
    const pijy = oy - (iy + jy) * scale;
    const pjx = ox + jx * scale;
    const pjy = oy - jy * scale;

    const isDegenerate = analysisNow.singular;
    const isFlipped = !analysisNow.singular && analysisNow.det < 0;
    const detColor = isFlipped ? dom.colorFlip : dom.colorAccent;
    dom.detPoly.setAttribute("data-orientation", isFlipped ? "flipped" : (isDegenerate ? "degenerate" : "positive"));
    dom.detPoly.setAttribute(
      "points",
      `${ox.toFixed(1)},${oy.toFixed(1)} ${pix.toFixed(1)},${piy.toFixed(1)} ${pijx.toFixed(1)},${pijy.toFixed(1)} ${pjx.toFixed(1)},${pjy.toFixed(1)}`,
    );
    dom.detPoly.setAttribute("fill", detColor);
    dom.detPoly.setAttribute("fill-opacity", dom.detFillOpacity);
    dom.detPoly.setAttribute("stroke", detColor);
    dom.detPoly.setAttribute("stroke-dasharray", isFlipped ? "4 2" : "none");

    // 3. Update unit-circle deformed ellipse path
    if (dom.ellipsePath !== null) {
      let dStr = "";
      for (let i = 0; i <= UNIT_CIRCLE_SEGS; i += 1) {
        const cosT = UNIT_CIRCLE_COS[i];
        const sinT = UNIT_CIRCLE_SIN[i];
        const px = ox + (a * cosT + b * sinT) * scale;
        const py = oy - (c * cosT + d * sinT) * scale;
        dStr += `${i === 0 ? "M " : " L "}${px.toFixed(1)} ${py.toFixed(1)}`;
      }
      dom.ellipsePath.setAttribute("d", `${dStr} Z`);
    }

    // 4-6. Update eigenvectors, user vectors, and basis vectors with unified 4-quadrant label avoidance
    this.rebuildEigenSlots(dom, analysisNow);
    const pad = 4 / scale;
    const labelInputs: LabelPlacementInput[] = [];
    const labelTargets = new Map<string, {
      ax: number;
      ay: number;
      text: SVGTextElement;
      leader: SVGLineElement | null;
    }>();

    // Basis vectors î(t) and ĵ(t) first so they get top quadrant priority
    const zeroBasisNotes: string[] = [];
    const registerBasis = (basis: CachedBasisVector, id: string, tx: number, ty: number, bx: number, by: number): void => {
      const isZero = Math.hypot(tx, ty) <= 1e-6;
      if (isZero) {
        basis.line.setAttribute("opacity", "0");
        basis.arrowHead.setAttribute("opacity", "0");
        basis.label.setAttribute("opacity", "0");
        basis.leaderLine.setAttribute("opacity", "0");
        zeroBasisNotes.push(`${basis.name}=(0, 0)`);
        return;
      }
      updateArrowElements(basis.line, basis.arrowHead, ox, oy, bx, by, 11, 4.4, 2);
      const text = `${basis.name} (${formatScalar(tx, 2)}, ${formatScalar(ty, 2)})`;
      basis.label.textContent = text;
      basis.label.setAttribute("opacity", "1");
      labelInputs.push({ id, ax: bx, ay: by, width: Math.ceil(text.length * 7.2), height: 15, ox, oy });
      labelTargets.set(id, { ax: bx, ay: by, text: basis.label, leader: basis.leaderLine });
    };

    registerBasis(dom.basisI, "basis-i", ix, iy, pix, piy);
    registerBasis(dom.basisJ, "basis-j", jx, jy, pjx, pjy);

    dom.eigenSlots.forEach((slot, idx) => {
      const spanClipped = clipInfiniteLineToRect(0, 0, slot.vx, slot.vy, metrics, pad);
      if (spanClipped !== null) {
        slot.spanLine.removeAttribute("display");
        slot.spanLine.setAttribute("x1", metrics.worldToScreenX(spanClipped[0]).toFixed(1));
        slot.spanLine.setAttribute("y1", metrics.worldToScreenY(spanClipped[1]).toFixed(1));
        slot.spanLine.setAttribute("x2", metrics.worldToScreenX(spanClipped[2]).toFixed(1));
        slot.spanLine.setAttribute("y2", metrics.worldToScreenY(spanClipped[3]).toFixed(1));
      } else {
        slot.spanLine.setAttribute("display", "none");
      }

      const etx = ox + (a * slot.vx + b * slot.vy) * scale;
      const ety = oy - (c * slot.vx + d * slot.vy) * scale;
      const visible = updateArrowElements(slot.arrowLine, slot.arrowHead, ox, oy, etx, ety, 9, 3.6, 4);
      if (visible) {
        const id = `eigen-${idx}`;
        const labelStr = slot.label.textContent ?? "";
        slot.label.setAttribute("opacity", "1");
        labelInputs.push({ id, ax: etx, ay: ety, width: Math.ceil(labelStr.length * 7), height: 14, ox, oy });
        labelTargets.set(id, { ax: etx, ay: ety, text: slot.label, leader: slot.leaderLine });
      } else {
        slot.label.setAttribute("opacity", "0");
        slot.leaderLine.setAttribute("opacity", "0");
      }
    });

    dom.userVectors.forEach((uv, idx) => {
      const ptx = ox + (a * uv.vx + b * uv.vy) * scale;
      const pty = oy - (c * uv.vx + d * uv.vy) * scale;
      const visible = updateArrowElements(uv.transLine, uv.arrowHead, ox, oy, ptx, pty, 9, 3.6, 2);
      if (uv.label !== null) {
        if (visible) {
          const id = `user-${idx}`;
          const labelStr = uv.label.textContent ?? "";
          uv.label.setAttribute("opacity", "1");
          labelInputs.push({ id, ax: ptx, ay: pty, width: Math.ceil(labelStr.length * 7.2), height: 15, ox, oy });
          labelTargets.set(id, { ax: ptx, ay: pty, text: uv.label, leader: uv.leaderLine });
        } else {
          uv.label.setAttribute("opacity", "0");
          uv.leaderLine?.setAttribute("opacity", "0");
        }
      }
    });

    const placements = placeQuadrantLabels(labelInputs, metrics.width, metrics.height);
    for (const p of placements) {
      const target = labelTargets.get(p.id);
      if (target === undefined) continue;
      target.text.setAttribute("x", p.x.toFixed(1));
      target.text.setAttribute("y", p.y.toFixed(1));
      target.text.setAttribute("text-anchor", p.anchor);
      if (target.leader !== null) {
        if (p.needsLeader) {
          setSvgAttributes(target.leader, {
            x1: target.ax.toFixed(1),
            y1: target.ay.toFixed(1),
            x2: p.x.toFixed(1),
            y2: (p.y - 4).toFixed(1),
            opacity: 0.8,
          });
        } else {
          target.leader.setAttribute("opacity", "0");
        }
      }
    }

    this.updateReadouts(analysisNow, mNow, zeroBasisNotes);
  }

  private updateReadouts(analysis: Eigen2DAnalysis, mNow: Mat2, zeroBasisNotes: readonly string[]): void {
    const frame = this.frame;
    if (frame === null) return;
    frame.setReadouts(buildTransformReadouts({
      analysis,
      matrix: mNow,
      t: this.currentT,
      zh: isZh(),
      zeroBasisNotes,
    }));
  }
}
