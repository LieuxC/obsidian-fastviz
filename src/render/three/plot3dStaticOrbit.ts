import {
  CAMERA_MAX_DISTANCE,
  CAMERA_MAX_PITCH,
  CAMERA_MIN_DISTANCE,
  CAMERA_MIN_PITCH,
} from "../../core/math";
import { clearLiveSnapshot, type Plot3DModel } from "../../core/runtime/plotModel";
import type { ResourceBag } from "../../core/runtime/resourceBag";
import type { View3D } from "../../core/types";

const ORBIT_SENSITIVITY = 0.45;
const MIN_PITCH = CAMERA_MIN_PITCH;
const MAX_PITCH = CAMERA_MAX_PITCH;
const MIN_DISTANCE = CAMERA_MIN_DISTANCE;
const MAX_DISTANCE = CAMERA_MAX_DISTANCE;
const TAP_SLOP_PX = 10;

interface PointerPoint {
  x: number;
  y: number;
}

interface PinchState {
  initialSpan: number;
  initialDistance: number;
}

interface TapCandidate {
  pointerId: number;
  x: number;
  y: number;
  moved: boolean;
}

export interface Plot3DStaticOrbitOptions {
  root: HTMLDivElement;
  stage: HTMLDivElement;
  params: HTMLDivElement;
  model: Plot3DModel;
  resources: ResourceBag;
  isMobile: boolean;
  isStaticOrActivating: () => boolean;
  getLiveCanvas: () => HTMLCanvasElement | null;
  onStaticViewChange: () => void;
  onApplyView: (view: View3D) => void;
  onResetView: () => void;
  onUserActivate: () => void;
  onPointerPresenceChange: (inside: boolean, zoomEnabled?: boolean) => void;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function pointerPairDistance(pointers: Map<number, PointerPoint>): number {
  const iter = pointers.values();
  const first = iter.next().value;
  const second = iter.next().value;
  if (first === undefined || second === undefined) return 0;
  return Math.hypot(second.x - first.x, second.y - first.y);
}

/**
 * Provides zero-latency static 3D orbit dragging (before WebGL is ready),
 * two-finger pinch zoom, keyboard orbit shortcuts, pointer lifecycle, and mobile touch guard.
 */
export class Plot3DStaticOrbit {
  private readonly activePointers = new Map<number, PointerPoint>();
  private dragPointerId: number | null = null;
  private lastDragX = 0;
  private lastDragY = 0;
  private pinch: PinchState | null = null;
  private tapCandidate: TapCandidate | null = null;
  private touchActive = false;

  constructor(private readonly options: Plot3DStaticOrbitOptions) {
    if (options.isMobile) options.stage.classList.add("is-mobile-guard");
    this.installListeners();
  }

  get isTouchActive(): boolean {
    return this.touchActive;
  }

  setTouchActive(active: boolean): void {
    if (!this.options.isMobile || this.touchActive === active) return;
    this.touchActive = active;
    this.options.stage.classList.toggle("is-touch-active", active);
    this.options.stage.classList.toggle("is-mobile-guard", !active);
    if (!active) {
      this.dragPointerId = null;
      this.tapCandidate = null;
    }
  }

  private isTouchLike(pointer: PointerEvent): boolean {
    return this.options.isMobile
      && (pointer.pointerType === "touch" || pointer.pointerType === "" || pointer.pointerType === undefined);
  }

  private installListeners(): void {
    const { stage, params, resources, isMobile } = this.options;
    const enterHandler = (event: Event): void => {
      if (isMobile && (event as PointerEvent).pointerType !== "mouse") return;
      this.options.onPointerPresenceChange(true);
      this.options.onUserActivate();
    };

    resources.listen(stage, "pointerenter", enterHandler);
    resources.listen(stage, "pointerleave", () => this.options.onPointerPresenceChange(false, false));
    resources.listen(stage, "focus", () => {
      if (!isMobile) this.options.onUserActivate();
    });
    resources.listen(stage, "pointerdown", this.handlePointerDown);
    resources.listen(stage, "pointermove", this.handlePointerMove);
    resources.listen(stage, "pointerup", this.handlePointerEnd);
    resources.listen(stage, "pointercancel", this.handlePointerEnd);
    resources.listen(stage, "click", this.handleStageClick);
    resources.listen(stage, "dblclick", this.handleDoubleClick);
    resources.listen(stage, "keydown", this.handleKeyDown);

    resources.listen(params, "pointerenter", enterHandler);
    resources.listen(params, "pointerdown", this.handleParamsPointerDown);
    resources.listen(params, "pointerleave", () => this.options.onPointerPresenceChange(false));

    if (isMobile) {
      resources.listen(stage.ownerDocument, "pointerdown", this.handleDocumentPointerDown, { capture: true });
    }
  }

  private readonly handleParamsPointerDown = (): void => {
    if (this.options.isMobile) this.setTouchActive(true);
    this.options.onPointerPresenceChange(true);
    this.options.onUserActivate();
  };

  private readonly handleDocumentPointerDown = (event: Event): void => {
    if (!this.touchActive) return;
    const target = event.target as Node | null;
    if (target !== null && this.options.root.contains(target)) return;
    this.setTouchActive(false);
  };

  private readonly handleStageClick = (): void => {
    if (!this.options.isMobile || this.touchActive) return;
    this.setTouchActive(true);
    this.options.onUserActivate();
  };

  private readonly handleDoubleClick = (event: Event): void => {
    event.preventDefault();
    this.options.onResetView();
  };

  private readonly handleKeyDown = (event: Event): void => {
    const keyboard = event as KeyboardEvent;
    const view = { ...this.options.model.view };
    switch (keyboard.key) {
      case "ArrowLeft": view.yaw -= 5; break;
      case "ArrowRight": view.yaw += 5; break;
      case "ArrowUp": view.pitch = Math.min(MAX_PITCH, view.pitch + 5); break;
      case "ArrowDown": view.pitch = Math.max(MIN_PITCH, view.pitch - 5); break;
      case "+":
      case "=": view.distance = Math.max(MIN_DISTANCE, view.distance / 1.1); break;
      case "-": view.distance = Math.min(MAX_DISTANCE, view.distance * 1.1); break;
      case "0":
        keyboard.preventDefault();
        this.options.onResetView();
        return;
      default:
        return;
    }
    keyboard.preventDefault();
    this.options.onApplyView(view);
  };

  private readonly handlePointerDown = (event: Event): void => {
    const pointer = event as PointerEvent;
    if (pointer.pointerType === "mouse" && (pointer.button ?? 0) !== 0) return;

    const pointerId = pointer.pointerId ?? 1;
    this.activePointers.set(pointerId, { x: pointer.clientX, y: pointer.clientY });

    if (this.activePointers.size === 2) {
      const liveCanvas = this.options.getLiveCanvas();
      const handledByLiveCanvas = !this.options.isStaticOrActivating()
        && liveCanvas !== null
        && event.target === liveCanvas;
      if (!handledByLiveCanvas) {
        this.dragPointerId = null;
        this.tapCandidate = null;
        const span = pointerPairDistance(this.activePointers);
        if (span > 4) {
          this.pinch = { initialSpan: span, initialDistance: this.options.model.view.distance };
        }
      }
      return;
    }

    if (this.activePointers.size > 2) return;

    if (this.isTouchLike(pointer) && !this.touchActive) {
      this.tapCandidate = { pointerId, x: pointer.clientX, y: pointer.clientY, moved: false };
      return;
    }

    this.options.onPointerPresenceChange(true, true);
    if (this.options.isStaticOrActivating()) {
      this.dragPointerId = pointerId;
      this.lastDragX = pointer.clientX;
      this.lastDragY = pointer.clientY;
      try {
        this.options.stage.setPointerCapture(pointerId);
      } catch {
        // Synthetic or embedded DOMs may not support pointer capture.
      }
    }
    this.options.onUserActivate();
  };

  private readonly handlePointerMove = (event: Event): void => {
    const pointer = event as PointerEvent;
    const pointerId = pointer.pointerId ?? 1;
    if (this.activePointers.has(pointerId)) {
      this.activePointers.set(pointerId, { x: pointer.clientX, y: pointer.clientY });
    }

    if (this.pinch !== null && this.activePointers.size >= 2) {
      const currentSpan = pointerPairDistance(this.activePointers);
      if (this.pinch.initialSpan > 4 && currentSpan > 4) {
        this.options.model.view = {
          ...this.options.model.view,
          distance: clamp(this.pinch.initialDistance * (this.pinch.initialSpan / currentSpan), MIN_DISTANCE, MAX_DISTANCE),
        };
        clearLiveSnapshot(this.options.model);
        this.options.onStaticViewChange();
      }
      return;
    }

    if (this.tapCandidate !== null && this.tapCandidate.pointerId === pointerId) {
      if (Math.hypot(pointer.clientX - this.tapCandidate.x, pointer.clientY - this.tapCandidate.y) >= TAP_SLOP_PX) {
        this.tapCandidate.moved = true;
      }
      return;
    }

    if (this.dragPointerId !== pointerId) return;
    const dx = pointer.clientX - this.lastDragX;
    const dy = pointer.clientY - this.lastDragY;
    this.lastDragX = pointer.clientX;
    this.lastDragY = pointer.clientY;
    if (dx === 0 && dy === 0) return;

    const current = this.options.model.view;
    this.options.model.view = {
      ...current,
      yaw: current.yaw - dx * ORBIT_SENSITIVITY,
      pitch: clamp(current.pitch + dy * ORBIT_SENSITIVITY, MIN_PITCH, MAX_PITCH),
      distance: current.distance,
    };
    clearLiveSnapshot(this.options.model);
    this.options.onStaticViewChange();
  };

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
        this.options.onUserActivate();
      }
    }

    if (this.dragPointerId === pointerId) {
      this.dragPointerId = null;
      try {
        this.options.stage.releasePointerCapture(pointerId);
      } catch {
        // Ignore if capture was already released.
      }
    }
  };
}
