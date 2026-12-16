export interface Renderable {
  renderFrame(): void;
}

type Raf = (callback: FrameRequestCallback) => number;
type Caf = (id: number) => void;

export class FrameScheduler {
  private readonly pending = new Set<Renderable>();
  private frameId: number | null = null;
  private isDisposed = false;

  constructor(
    private readonly raf: Raf = (callback) => window.requestAnimationFrame(callback),
    private readonly caf: Caf = (id) => window.cancelAnimationFrame(id),
  ) {}

  request(renderable: Renderable): void {
    if (this.isDisposed) return;
    this.pending.add(renderable);
    if (this.frameId === null) this.frameId = this.raf(this.flush);
  }

  cancel(renderable: Renderable): void {
    this.pending.delete(renderable);
    if (this.pending.size === 0 && this.frameId !== null) {
      this.caf(this.frameId);
      this.frameId = null;
    }
  }

  dispose(): void {
    if (this.isDisposed) return;
    this.isDisposed = true;
    if (this.frameId !== null) {
      this.caf(this.frameId);
      this.frameId = null;
    }
    this.pending.clear();
  }

  private readonly flush: FrameRequestCallback = (): void => {
    this.frameId = null;
    if (this.isDisposed) return;
    const work = [...this.pending];
    this.pending.clear();
    for (const renderable of work) {
      try {
        renderable.renderFrame();
      } catch (error) {
        console.error("[FastViz]", error);
      }
    }
  };
}
