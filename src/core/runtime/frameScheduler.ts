import type { Diagnostics } from "./diagnostics";

export interface Renderable {
  renderFrame(): void;
}

type Raf = (callback: FrameRequestCallback) => number;
type Caf = (id: number) => void;

export interface WindowRafHost {
  requestAnimationFrame(callback: FrameRequestCallback): number;
  cancelAnimationFrame(id: number): void;
}

interface WindowBucket {
  readonly raf: Raf;
  readonly caf: Caf;
  readonly renderables: Set<Renderable>;
  rafId: number | null;
  readonly flush: FrameRequestCallback;
}

export class FrameScheduler {
  private readonly _a = new Set<Renderable>();
  private readonly _windows = new Map<WindowRafHost, WindowBucket>();
  private readonly _ownerByRenderable = new Map<Renderable, WindowRafHost>();
  private _b: number | null = null;
  private _c = false;

  constructor(
    private readonly raf: Raf = (callback) => window.requestAnimationFrame(callback),
    private readonly caf: Caf = (id) => window.cancelAnimationFrame(id),
    private readonly diagnostics?: Diagnostics,
  ) {}

  request(renderable: Renderable): void {
    if (this._c) return;
    this.detachFromWindowBucket(renderable);
    this._a.add(renderable);
    this.diagnostics?.observePeak("frameQueueLength", this.totalQueued());
    if (this._b === null) this._b = this.raf(this._d);
  }

  /**
   * Schedules a renderable using a specific ownerWindow's RAF/CAF so popout windows
   * never collide on numeric request IDs or cancel each other on close.
   */
  requestFor(renderable: Renderable, ownerWindow: WindowRafHost): void {
    if (this._c) return;
    const prevOwner = this._ownerByRenderable.get(renderable);
    if (prevOwner !== undefined && prevOwner !== ownerWindow) {
      this.detachFromWindowBucket(renderable);
    }
    this._a.delete(renderable);
    const bucket = this.getOrCreateWindowBucket(ownerWindow);
    this._ownerByRenderable.set(renderable, ownerWindow);
    bucket.renderables.add(renderable);
    this.diagnostics?.observePeak("frameQueueLength", this.totalQueued());
    if (bucket.rafId === null) bucket.rafId = bucket.raf(bucket.flush);
  }

  cancel(renderable: Renderable): void {
    this._a.delete(renderable);
    if (this._a.size === 0 && this._b !== null) {
      this.caf(this._b);
      this._b = null;
    }
    this.detachFromWindowBucket(renderable);
  }

  /** Cancels and disposes only the frame bucket belonging to a closed popout window. */
  disposeWindow(ownerWindow: WindowRafHost): void {
    const bucket = this._windows.get(ownerWindow);
    if (bucket === undefined) return;
    this._windows.delete(ownerWindow);
    if (bucket.rafId !== null) {
      bucket.caf(bucket.rafId);
      bucket.rafId = null;
    }
    for (const renderable of bucket.renderables) {
      if (this._ownerByRenderable.get(renderable) === ownerWindow) {
        this._ownerByRenderable.delete(renderable);
      }
    }
    bucket.renderables.clear();
  }

  dispose(): void {
    if (this._c) return;
    this._c = true;
    if (this._b !== null) {
      this.caf(this._b);
      this._b = null;
    }
    this._a.clear();
    for (const ownerWindow of [...this._windows.keys()]) {
      this.disposeWindow(ownerWindow);
    }
  }

  private totalQueued(): number {
    let count = this._a.size;
    for (const bucket of this._windows.values()) {
      count += bucket.renderables.size;
    }
    return count;
  }

  private detachFromWindowBucket(renderable: Renderable): void {
    const owner = this._ownerByRenderable.get(renderable);
    if (owner === undefined) return;
    this._ownerByRenderable.delete(renderable);
    const bucket = this._windows.get(owner);
    if (bucket === undefined) return;
    bucket.renderables.delete(renderable);
    if (bucket.renderables.size === 0 && bucket.rafId !== null) {
      bucket.caf(bucket.rafId);
      bucket.rafId = null;
    }
  }

  private getOrCreateWindowBucket(ownerWindow: WindowRafHost): WindowBucket {
    const existing = this._windows.get(ownerWindow);
    if (existing !== undefined) return existing;
    const renderables = new Set<Renderable>();
    const bucket: WindowBucket = {
      raf: (cb) => ownerWindow.requestAnimationFrame(cb),
      caf: (id) => ownerWindow.cancelAnimationFrame(id),
      renderables,
      rafId: null,
      flush: () => {
        bucket.rafId = null;
        if (this._c) return;
        const work = [...renderables];
        renderables.clear();
        for (const r of work) {
          if (this._ownerByRenderable.get(r) === ownerWindow) {
            this._ownerByRenderable.delete(r);
          }
        }
        this.runWork(work);
      },
    };
    this._windows.set(ownerWindow, bucket);
    return bucket;
  }

  private runWork(work: readonly Renderable[]): void {
    const diag = this.diagnostics;
    const trace = diag !== undefined && diag.isEnabled();
    const t0 = trace ? diag.now() : 0;
    for (const renderable of work) {
      try {
        renderable.renderFrame();
      } catch (error) {
        console.error("[FastViz]", error);
      }
    }
    if (trace) {
      diag.recordStage("draw", diag.now() - t0, {
        outcome: "ok",
        work: work.length,
      });
    }
  }

  private readonly _d: FrameRequestCallback = (): void => {
    this._b = null;
    if (this._c) return;
    const work = [...this._a];
    this._a.clear();
    this.runWork(work);
  };
}
