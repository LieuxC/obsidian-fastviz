import { getActiveLocale, getUiStrings } from "../../core/i18n";
import { formatTick } from "../../core/math";
import type { Renderable } from "../../core/runtime/frameScheduler";
import { ResourceBag } from "../../core/runtime/resourceBag";
import type { PlotStyle, ReadoutValue, ThemeInfo } from "../../core/types";
import { getPlotStylePreset, getSandboxStylePalette, type SandboxPalette } from "../../render/styles";
import { applyCssProps, createSvgElement, setSvgAttributes } from "../../render/svg/svgUtil";
import type { TemplateInstance, TemplateIO } from "../index";
import { createTemplateFrame, type TemplateFrameElements } from "../shared/templateFrame";
import {
  analyzeMat2,
  applyMat2,
  formatScalar,
  interpolateMat2,
  type Eigen2DAnalysis,
  type Mat2,
} from "./eigen2d";
import type { Transform2DSpec } from "./schema";
import {
  clampTransformCamera,
  clipInfiniteLineToRect,
  computeDeformedGridSegments,
  computeWorldViewport,
  pickNiceStep,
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
const BADGE_X = 12;
const BADGE_Y = 12;
const BADGE_W = 136;
const BADGE_H = 54;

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
  readonly label: SVGTextElement;
}

interface CachedUserVector {
  readonly vx: number;
  readonly vy: number;
  readonly origLine: SVGLineElement;
  readonly transLine: SVGLineElement;
  readonly arrowHead: SVGPolygonElement;
  readonly label: SVGTextElement | null;
}

interface CachedBasisVector {
  readonly name: string;
  readonly line: SVGLineElement;
  readonly arrowHead: SVGPolygonElement;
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
  readonly badgeTitle: SVGTextElement;
  readonly badgeM00: SVGTextElement;
  readonly badgeM01: SVGTextElement;
  readonly badgeM10: SVGTextElement;
  readonly badgeM11: SVGTextElement;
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

function ownerResizeObserver(win: Window | null): typeof ResizeObserver | null {
  if (win === null) return null;
  return (win as Window & { ResizeObserver?: typeof ResizeObserver }).ResizeObserver ?? null;
}

function computeViewportExtent(spec: Transform2DSpec, matrix: Mat2): number {
  if (spec.range !== null) return spec.range;
  const pts: Array<[number, number]> = [
    [1, 0],
    [0, 1],
    [1, 1],
    applyMat2(matrix, 1, 0),
    applyMat2(matrix, 0, 1),
    applyMat2(matrix, 1, 1),
  ];
  for (const v of spec.vectors) {
    pts.push([v.x, v.y], applyMat2(matrix, v.x, v.y));
  }
  let maxCoord = 2.5;
  for (const [x, y] of pts) {
    const m = Math.max(Math.abs(x), Math.abs(y));
    if (Number.isFinite(m) && m > maxCoord) maxCoord = m;
  }
  return Math.min(20, Math.ceil(maxCoord * 1.25));
}

function computeDefaultCamera(spec: Transform2DSpec, matrix: Mat2): TransformCamera {
  return clampTransformCamera({
    centerX: 0,
    centerY: 0,
    worldHalfSpan: computeViewportExtent(spec, matrix),
  });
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
        const matrixChanged = this.activeMatrix !== this.spec.matrix;
        this.activeMatrix = this.spec.matrix;
        this.currentT = this.spec.initialT;
        this.camera = computeDefaultCamera(this.spec, this.spec.matrix);
        this.syncSliderUi();
        if (this.stageDom === null) {
          this.buildSvg();
        } else {
          if (matrixChanged) {
            const eigenFull = analyzeMat2(this.activeMatrix);
            this.rebuildEigenSlots(this.stageDom, eigenFull);
            this.updateReadouts(eigenFull);
          }
          this.renderFullView();
        }
      },
      onCopyPng: this.io.onCopyPng !== undefined
        ? () => {
          void this.io.onCopyPng?.(frame.staticLayer);
        }
        : undefined,
      onExportPng: this.io.onExportPng !== undefined
        ? () => {
          void this.io.onExportPng?.(frame.staticLayer, "transform2d");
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
    let matrixChanged = false;
    let cameraChanged = false;

    if (typeof snap.style === "string" && snap.style !== this.style) {
      this.style = snap.style as PlotStyle;
      this.frame?.setStyle(this.style);
      needsThemeRebuild = true;
    }
    if (typeof snap.t === "number" && Number.isFinite(snap.t)) {
      this.currentT = Math.min(1, Math.max(0, snap.t));
    }
    if (Array.isArray(snap.matrix) && snap.matrix.length === 2) {
      this.activeMatrix = snap.matrix as Mat2;
      matrixChanged = true;
    }
    if (snap.camera !== undefined && typeof snap.camera === "object" && snap.camera !== null) {
      this.camera = clampTransformCamera(snap.camera);
      cameraChanged = true;
    }

    if (this.frame !== null) {
      this.syncSliderUi();
      if (needsThemeRebuild || this.stageDom === null) {
        this.buildSvg();
      } else {
        if (matrixChanged) {
          const eigenFull = analyzeMat2(this.activeMatrix);
          this.rebuildEigenSlots(this.stageDom, eigenFull);
          this.updateReadouts(eigenFull);
        }
        if (cameraChanged) {
          this.renderFullView();
        } else {
          this.updateDynamicGeometry();
        }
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
    if (svg === undefined) return { x: this.stageWidth * 0.5, y: this.stageHeight * 0.5 };
    const rect = svg.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      return {
        x: ((clientX - rect.left) / rect.width) * this.stageWidth,
        y: ((clientY - rect.top) / rect.height) * this.stageHeight,
      };
    }
    return { x: clientX, y: clientY };
  }

  private clientDeltaToStageDelta(dx: number, dy: number): { dx: number; dy: number } {
    const svg = this.stageDom?.svg ?? this.frame?.stage;
    if (svg === undefined) return { dx, dy };
    const rect = svg.getBoundingClientRect();
    const scaleX = rect.width > 0 ? this.stageWidth / rect.width : 1;
    const scaleY = rect.height > 0 ? this.stageHeight / rect.height : 1;
    return { dx: dx * scaleX, dy: dy * scaleY };
  }

  private zoomBy(factor: number, anchorClient?: { x: number; y: number }): void {
    if (!Number.isFinite(factor) || factor <= 0) return;
    const metricsBefore = this.currentMetrics();
    const anchorStage = anchorClient !== undefined
      ? this.clientToStagePoint(anchorClient.x, anchorClient.y)
      : { x: this.stageWidth * 0.5, y: this.stageHeight * 0.5 };
    const anchorWorldX = metricsBefore.screenToWorldX(anchorStage.x);
    const anchorWorldY = metricsBefore.screenToWorldY(anchorStage.y);

    const nextCam = clampTransformCamera({
      centerX: this.camera.centerX,
      centerY: this.camera.centerY,
      worldHalfSpan: this.camera.worldHalfSpan / factor,
    });
    const spanRatio = nextCam.worldHalfSpan / this.camera.worldHalfSpan;
    this.camera = clampTransformCamera({
      centerX: anchorWorldX - (anchorWorldX - this.camera.centerX) * spanRatio,
      centerY: anchorWorldY - (anchorWorldY - this.camera.centerY) * spanRatio,
      worldHalfSpan: nextCam.worldHalfSpan,
    });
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
      const p1 = pts[0]!;
      const p2 = pts[1]!;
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
      const p1 = pts[0]!;
      const p2 = pts[1]!;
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
    const eigenFull = analyzeMat2(this.activeMatrix);
    if (this.stageDom === null) {
      this.buildSvg();
      return;
    }
    // Preserve current world camera & existing <svg>
    this.rebuildEigenSlots(this.stageDom, eigenFull);
    this.updateDynamicGeometry();
    this.updateReadouts(eigenFull);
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

    const eigenFull = analyzeMat2(this.activeMatrix);

    const colorI = preset.curveColors[0] ?? palette.c1;
    const colorJ = preset.curveColors[1] ?? palette.c2;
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

    // 1. Infinite orthogonal reference grid layer (pooled <line> elements)
    const refGridGroup = createSvgElement("g");
    setSvgAttributes(refGridGroup, { class: "fv-transform-ref-grid" });
    svg.append(refGridGroup);

    // 2. Infinite deformed grid layer under M(t) (pooled <line> elements)
    const deformedGridGroup = createSvgElement("g");
    setSvgAttributes(deformedGridGroup, { class: "fv-transform-deformed-grid" });
    svg.append(deformedGridGroup);

    // 3. Geometric entities layer
    const geometryGroup = createSvgElement("g");
    setSvgAttributes(geometryGroup, { class: "fv-transform-geometry" });

    // 3a. Shaded signed determinant parallelogram spanned by î(t) and ĵ(t)
    const detFillOpacity = isDark ? "0.24" : "0.16";
    const detPoly = createSvgElement("polygon");
    setSvgAttributes(detPoly, {
      class: "fv-transform-det-parallelogram",
      "fill-opacity": detFillOpacity,
      "stroke-opacity": 0.65,
      "stroke-width": 1.2,
    });
    geometryGroup.append(detPoly);

    // 3b. Optional unit circle -> transformed ellipse
    let origCircle: SVGCircleElement | null = null;
    let ellipsePath: SVGPathElement | null = null;
    if (this.spec.showUnitCircle) {
      origCircle = createSvgElement("circle");
      setSvgAttributes(origCircle, {
        fill: "none",
        stroke: palette.muted,
        "stroke-opacity": 0.35,
        "stroke-width": 1,
        "stroke-dasharray": "4 3",
      });
      geometryGroup.append(origCircle);

      ellipsePath = createSvgElement("path");
      setSvgAttributes(ellipsePath, {
        class: "fv-transform-unit-ellipse",
        fill: "none",
        stroke: colorCircle,
        "stroke-width": 1.8,
        "stroke-opacity": 0.9,
      });
      geometryGroup.append(ellipsePath);
    }

    // 3c. Real eigenvector invariant spans & scaled eigenvector arrows
    const eigenGroup = createSvgElement("g");
    setSvgAttributes(eigenGroup, { class: "fv-transform-eigen-group" });
    geometryGroup.append(eigenGroup);

    // 3d. Optional user vectors (dashed original -> solid transformed arrow)
    const userVectors: CachedUserVector[] = [];
    this.spec.vectors.forEach((vec, idx) => {
      const vecColor = vec.color ?? preset.curveColors[(idx + 2) % preset.curveColors.length] ?? palette.c3;
      const origLine = createSvgElement("line");
      setSvgAttributes(origLine, {
        stroke: vecColor,
        "stroke-width": 1.2,
        "stroke-dasharray": "3 3",
        "stroke-opacity": 0.45,
      });
      geometryGroup.append(origLine);

      const transLine = createSvgElement("line");
      setSvgAttributes(transLine, {
        class: "fv-transform-user-vector",
        stroke: vecColor,
        "stroke-width": 2.2,
        "stroke-linecap": "round",
      });
      geometryGroup.append(transLine);

      const arrowHead = createSvgElement("polygon");
      setSvgAttributes(arrowHead, {
        class: "fv-transform-user-vector-head",
        fill: vecColor,
      });
      geometryGroup.append(arrowHead);

      let label: SVGTextElement | null = null;
      if (vec.label !== null) {
        label = createSvgElement("text");
        setSvgAttributes(label, {
          fill: vecColor,
          "font-family": uiFont,
          "font-size": 11,
          "font-weight": 700,
        });
        label.textContent = vec.label;
        geometryGroup.append(label);
      }

      userVectors.push({ vx: vec.x, vy: vec.y, origLine, transLine, arrowHead, label });
    });

    // 3e. Basis vectors î(t) and ĵ(t)
    const makeBasis = (name: string, color: string): CachedBasisVector => {
      const line = createSvgElement("line");
      setSvgAttributes(line, {
        class: "fv-transform-basis-vector",
        stroke: color,
        "stroke-width": 2.8,
        "stroke-linecap": "round",
      });
      geometryGroup.append(line);

      const arrowHead = createSvgElement("polygon");
      setSvgAttributes(arrowHead, {
        class: "fv-transform-basis-head",
        fill: color,
      });
      geometryGroup.append(arrowHead);

      const label = createSvgElement("text");
      setSvgAttributes(label, {
        fill: color,
        "font-family": monoFont,
        "font-size": 11.5,
        "font-weight": 700,
      });
      geometryGroup.append(label);

      return { name, line, arrowHead, label };
    };

    const basisI = makeBasis("î", colorI);
    const basisJ = makeBasis("ĵ", colorJ);

    // 3f. Origin dot
    const originDot = createSvgElement("circle");
    setSvgAttributes(originDot, {
      r: 3.5,
      fill: palette.text,
    });
    geometryGroup.append(originDot);
    svg.append(geometryGroup);

    // 4. Smart GeoGebra-style adaptive tick labels layer (pooled <text> elements)
    const ticksGroup = createSvgElement("g");
    setSvgAttributes(ticksGroup, { class: "fv-transform-ticks" });
    svg.append(ticksGroup);

    // 5. Fixed screen-space corner live matrix M(t) badge
    const hudOverlayGroup = createSvgElement("g");
    setSvgAttributes(hudOverlayGroup, { class: "fv-transform-hud-overlay" });

    const badgeBg = createSvgElement("rect");
    setSvgAttributes(badgeBg, {
      x: BADGE_X,
      y: BADGE_Y,
      width: BADGE_W,
      height: BADGE_H,
      rx: 6,
      fill: palette.surface,
      "fill-opacity": 0.9,
      stroke: palette.border,
      "stroke-width": 1,
    });
    hudOverlayGroup.append(badgeBg);

    const badgeTitle = createSvgElement("text");
    setSvgAttributes(badgeTitle, {
      x: BADGE_X + 8,
      y: BADGE_Y + 16,
      fill: palette.muted,
      "font-family": monoFont,
      "font-size": 10,
      "font-weight": 600,
    });
    hudOverlayGroup.append(badgeTitle);

    const makeBadgeCell = (x: number, y: number, color: string): SVGTextElement => {
      const tEl = createSvgElement("text");
      setSvgAttributes(tEl, {
        x,
        y,
        fill: color,
        "font-family": monoFont,
        "font-size": 11.5,
        "font-weight": 700,
        "text-anchor": "middle",
      });
      hudOverlayGroup.append(tEl);
      return tEl;
    };

    const col1X = BADGE_X + 64;
    const col2X = BADGE_X + 114;
    const row1Y = BADGE_Y + 23;
    const row2Y = BADGE_Y + 42;
    const badgeM00 = makeBadgeCell(col1X, row1Y, colorI);
    const badgeM01 = makeBadgeCell(col2X, row1Y, colorJ);
    const badgeM10 = makeBadgeCell(col1X, row2Y, colorI);
    const badgeM11 = makeBadgeCell(col2X, row2Y, colorJ);
    svg.append(hudOverlayGroup);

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
      badgeTitle,
      badgeM00,
      badgeM01,
      badgeM10,
      badgeM11,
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
    this.rebuildEigenSlots(dom, eigenFull);

    frame.mountSvg(svg, { x: 0, y: 0, width: this.stageWidth, height: this.stageHeight, padding: 0 }, false);
    this.renderFullView();
    this.updateReadouts(eigenFull);
  }

  private rebuildEigenSlots(dom: TransformStageDom, eigenFull: Eigen2DAnalysis): void {
    dom.eigenGroup.replaceChildren();
    const slots: CachedEigenSlot[] = [];
    if (this.spec.showEigenvectors && eigenFull.eigenvectors.length > 0) {
      eigenFull.eigenvectors.forEach((ev, idx) => {
        const spanLine = createSvgElement("line");
        setSvgAttributes(spanLine, {
          class: "fv-transform-eigenspan",
          stroke: dom.colorEigen,
          "stroke-opacity": 0.42,
          "stroke-width": 1.3,
          "stroke-dasharray": "5 4",
        });
        dom.eigenGroup.append(spanLine);

        const arrowLine = createSvgElement("line");
        setSvgAttributes(arrowLine, {
          class: "fv-transform-eigenvector",
          stroke: dom.colorEigen,
          "stroke-width": 2,
          "stroke-linecap": "round",
        });
        dom.eigenGroup.append(arrowLine);

        const arrowHead = createSvgElement("polygon");
        setSvgAttributes(arrowHead, {
          class: "fv-transform-eigenvector-head",
          fill: dom.colorEigen,
        });
        dom.eigenGroup.append(arrowHead);

        const label = createSvgElement("text");
        setSvgAttributes(label, {
          fill: dom.colorEigen,
          "font-family": dom.monoFont,
          "font-size": 10.5,
          "font-weight": 700,
        });
        label.textContent = `λ${idx + 1}=${formatScalar(ev.lambda, 2)}`;
        dom.eigenGroup.append(label);

        slots.push({ vx: ev.x, vy: ev.y, spanLine, arrowLine, arrowHead, label });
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
    let el = pool[index];
    if (el === undefined) {
      el = createSvgElement("line");
      if (className !== undefined) {
        el.setAttribute("class", className);
      }
      parent.append(el);
      pool.push(el);
    }
    el.removeAttribute("display");
    return el;
  }

  private acquirePoolTick(dom: TransformStageDom, index: number): SVGTextElement {
    let el = dom.tickLabelPool[index];
    if (el === undefined) {
      el = createSvgElement("text");
      setSvgAttributes(el, {
        class: "fv-transform-tick-label",
        fill: dom.palette.muted,
        stroke: dom.palette.surface,
        "stroke-width": 3,
        "paint-order": "stroke",
        "font-family": dom.monoFont,
        "font-size": 10,
        "font-weight": 500,
      });
      dom.ticksGroup.append(el);
      dom.tickLabelPool.push(el);
    }
    el.removeAttribute("display");
    return el;
  }

  private hideUnusedPool(pool: readonly SVGElement[], usedCount: number): void {
    for (let i = usedCount; i < pool.length; i += 1) {
      pool[i]!.setAttribute("display", "none");
    }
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
        "stroke-opacity": isAxis ? 0.65 : 0.42,
        "stroke-width": isAxis ? 1.3 : 0.85,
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
        "stroke-opacity": isAxis ? 0.65 : 0.42,
        "stroke-width": isAxis ? 1.3 : 0.85,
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
      // Avoid fixed top-left M(t) badge and bottom-right zoom HUD
      if (px < BADGE_X + BADGE_W + 10 && py < BADGE_Y + BADGE_H + 10) return true;
      if (px > width - 84 && py > height - 42) return true;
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
    const a = mNow[0][0];
    const b = mNow[0][1];
    const c = mNow[1][0];
    const d = mNow[1][1];
    const detNow = a * d - b * c;

    // 1. Update infinite deformed grid lines via M(t)⁻¹ inverse projection & Liang–Barsky clipping
    const segments = computeDeformedGridSegments(mNow, metrics, MAX_DEFORMED_LINES_PER_AXIS);
    for (let i = 0; i < segments.length; i += 1) {
      const seg = segments[i]!;
      const line = this.acquirePoolLine(dom.deformedGridPool, dom.deformedGridGroup, i, "fv-transform-grid-line");
      setSvgAttributes(line, {
        x1: metrics.worldToScreenX(seg.x1).toFixed(1),
        y1: metrics.worldToScreenY(seg.y1).toFixed(1),
        x2: metrics.worldToScreenX(seg.x2).toFixed(1),
        y2: metrics.worldToScreenY(seg.y2).toFixed(1),
        stroke: seg.isAxis ? (seg.isVertical ? dom.colorJ : dom.colorI) : dom.colorAccent,
        "stroke-opacity": seg.isAxis ? 0.45 : (dom.isDark ? 0.24 : 0.2),
        "stroke-width": seg.isAxis ? 1.35 : 1,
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

    const isFlipped = detNow < -1e-9;
    const isDegenerate = Math.abs(detNow) <= 1e-9;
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
        const cosT = UNIT_CIRCLE_COS[i]!;
        const sinT = UNIT_CIRCLE_SIN[i]!;
        const px = ox + (a * cosT + b * sinT) * scale;
        const py = oy - (c * cosT + d * sinT) * scale;
        dStr += `${i === 0 ? "M " : " L "}${px.toFixed(1)} ${py.toFixed(1)}`;
      }
      dom.ellipsePath.setAttribute("d", `${dStr} Z`);
    }

    // 4. Update eigenvector invariant spans (clipped cleanly to viewport) and scaled arrows
    const pad = 4 / scale;
    for (const slot of dom.eigenSlots) {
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
        slot.label.setAttribute("x", (etx + (etx >= ox ? 8 : -8)).toFixed(1));
        slot.label.setAttribute("y", (ety + (ety <= oy ? -6 : 12)).toFixed(1));
        slot.label.setAttribute("text-anchor", etx >= ox ? "start" : "end");
        slot.label.setAttribute("opacity", "1");
      } else {
        slot.label.setAttribute("opacity", "0");
      }
    }

    // 5. Update custom user vectors
    for (const uv of dom.userVectors) {
      const ptx = ox + (a * uv.vx + b * uv.vy) * scale;
      const pty = oy - (c * uv.vx + d * uv.vy) * scale;
      updateArrowElements(uv.transLine, uv.arrowHead, ox, oy, ptx, pty, 9, 3.6, 2);
      if (uv.label !== null) {
        uv.label.setAttribute("x", (ptx + 6).toFixed(1));
        uv.label.setAttribute("y", (pty - 6).toFixed(1));
      }
    }

    // 6. Update basis vectors î(t) and ĵ(t)
    const updateBasis = (basis: CachedBasisVector, tx: number, ty: number, bx: number, by: number): void => {
      updateArrowElements(basis.line, basis.arrowHead, ox, oy, bx, by, 10.5, 4.2, 2);
      basis.label.setAttribute("x", (bx + (bx >= ox ? 8 : -8)).toFixed(1));
      basis.label.setAttribute("y", (by + (by <= oy ? -8 : 14)).toFixed(1));
      basis.label.setAttribute("text-anchor", bx >= ox ? "start" : "end");
      basis.label.textContent = `${basis.name} (${formatScalar(tx, 2)}, ${formatScalar(ty, 2)})`;
    };

    updateBasis(dom.basisI, ix, iy, pix, piy);
    updateBasis(dom.basisJ, jx, jy, pjx, pjy);

    // 7. Update fixed corner M(t) badge entries
    dom.badgeTitle.textContent = this.currentT >= 0.999 ? "M =" : `M(${this.currentT.toFixed(2)}) =`;
    dom.badgeM00.textContent = formatScalar(a, 2);
    dom.badgeM01.textContent = formatScalar(b, 2);
    dom.badgeM10.textContent = formatScalar(c, 2);
    dom.badgeM11.textContent = formatScalar(d, 2);
  }

  private updateReadouts(eigenFull: Eigen2DAnalysis): void {
    const frame = this.frame;
    if (frame === null) return;

    const zh = isZh();
    const detNote = eigenFull.det < -1e-9
      ? (zh ? " (定向翻转)" : " (flipped)")
      : (Math.abs(eigenFull.det) <= 1e-9 ? (zh ? " (奇异)" : " (singular)") : "");
    const readouts: ReadoutValue[] = [
      {
        label: "det(M)",
        value: eigenFull.det,
        formatted: `${formatScalar(eigenFull.det, 3)}${detNote}`,
      },
      {
        label: "tr(M)",
        value: eigenFull.trace,
        formatted: formatScalar(eigenFull.trace, 3),
      },
      {
        label: zh ? "秩 Rank" : "Rank",
        value: eigenFull.rank,
        formatted: String(eigenFull.rank),
      },
      {
        label: zh ? "特征值" : "Eigenvalues",
        value: eigenFull.realEigenvalues[0] ?? 0,
        formatted: eigenFull.formattedEigenvalues,
      },
    ];
    frame.setReadouts(readouts);
  }
}
