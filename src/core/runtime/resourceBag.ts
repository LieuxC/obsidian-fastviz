import type { Diagnostics } from "./diagnostics";

interface TimerEntry {
  cleanup: () => void;
}

export interface TimerHost {
  setTimeout(handler: () => void, ms: number): number;
  clearTimeout(id: number): void;
  setInterval(handler: () => void, ms: number): number;
  clearInterval(id: number): void;
}

const DEFAULT_TIMER_HOST: TimerHost = {
  setTimeout: (fn, ms) => window.setTimeout(fn, ms),
  clearTimeout: (id) => window.clearTimeout(id),
  setInterval: (fn, ms) => window.setInterval(fn, ms),
  clearInterval: (id) => window.clearInterval(id),
};

export class ResourceBag {
  private cleanups: Array<() => void> = [];
  private readonly timers = new Map<number, TimerEntry>();
  private isDisposed = false;

  constructor(
    private readonly diag?: Diagnostics,
    private readonly timerHost: TimerHost = DEFAULT_TIMER_HOST,
  ) {}

  get disposed(): boolean {
    return this.isDisposed;
  }

  listen<K extends string>(
    target: EventTarget,
    type: K,
    fn: EventListener,
    opts?: AddEventListenerOptions,
  ): void {
    if (this.isDisposed) {
      console.warn("[FastViz] ResourceBag is disposed; listener was ignored.");
      return;
    }

    target.addEventListener(type, fn, opts);
    this.diag?.inc("listeners");
    let active = true;
    this.add(() => {
      if (!active) return;
      active = false;
      try {
        target.removeEventListener(type, fn, opts);
      } finally {
        this.diag?.dec("listeners");
      }
    });
  }

  timeout(fn: () => void, ms: number): number {
    if (this.isDisposed) {
      console.warn("[FastViz] ResourceBag is disposed; timeout was ignored.");
      return -1;
    }

    let id = -1;
    let active = true;
    const cleanup = (): void => {
      if (!active) return;
      active = false;
      this.timers.delete(id);
      try {
        this.timerHost.clearTimeout(id);
      } finally {
        this.removeCleanup(cleanup);
        this.diag?.dec("timers");
      }
    };
    const timer = this.timerHost.setTimeout(() => {
      if (!active) return;
      active = false;
      this.timers.delete(id);
      this.removeCleanup(cleanup);
      this.diag?.dec("timers");
      fn();
    }, ms);
    id = timer;
    this.timers.set(id, { cleanup });
    this.diag?.inc("timers");
    this.cleanups.push(cleanup);
    return id;
  }

  clearTimeout(id: number): void {
    this.timers.get(id)?.cleanup();
  }

  interval(fn: () => void, ms: number): number {
    if (this.isDisposed) {
      console.warn("[FastViz] ResourceBag is disposed; interval was ignored.");
      return -1;
    }

    const id = this.timerHost.setInterval(fn, ms);
    let active = true;
    const cleanup = (): void => {
      if (!active) return;
      active = false;
      this.timers.delete(id);
      try {
        this.timerHost.clearInterval(id);
      } finally {
        this.removeCleanup(cleanup);
        this.diag?.dec("timers");
      }
    };
    this.timers.set(id, { cleanup });
    this.diag?.inc("timers");
    this.cleanups.push(cleanup);
    return id;
  }

  observe(observer: { disconnect(): void }): void {
    if (this.isDisposed) {
      console.warn("[FastViz] ResourceBag is disposed; observer was disconnected immediately.");
      this.runCleanup(() => observer.disconnect());
      return;
    }

    this.diag?.inc("observers");
    let active = true;
    this.add(() => {
      if (!active) return;
      active = false;
      try {
        observer.disconnect();
      } finally {
        this.diag?.dec("observers");
      }
    });
  }

  add(dispose: () => void): void {
    if (this.isDisposed) {
      console.warn("[FastViz] ResourceBag is disposed; cleanup runs immediately.");
      this.runCleanup(dispose);
      return;
    }
    this.cleanups.push(dispose);
  }

  child(): ResourceBag {
    const child = new ResourceBag(this.diag, this.timerHost);
    this.add(() => child.dispose());
    return child;
  }

  dispose(): void {
    if (this.isDisposed) return;
    this.isDisposed = true;
    const cleanups = this.cleanups;
    this.cleanups = [];
    for (let index = cleanups.length - 1; index >= 0; index -= 1) {
      const cleanup = cleanups[index];
      if (cleanup !== undefined) this.runCleanup(cleanup);
    }
  }

  private removeCleanup(cleanup: () => void): void {
    const index = this.cleanups.indexOf(cleanup);
    if (index >= 0) this.cleanups.splice(index, 1);
  }

  private runCleanup(cleanup: () => void): void {
    try {
      cleanup();
    } catch (error) {
      console.error("[FastViz]", error);
    }
  }
}
