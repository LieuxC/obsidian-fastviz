import type { Diagnostics } from "./diagnostics";

const OBSERVER_OPTIONS: IntersectionObserverInit = {
  root: null,
  rootMargin: "200px 0px",
  threshold: 0,
};

interface Subscription {
  callback: (visible: boolean) => void;
  active: boolean;
}

interface ElementState {
  observer: IntersectionObserver;
  window: Window;
  visible: boolean | undefined;
  subscriptions: Set<Subscription>;
}

interface WindowObserver {
  observer: IntersectionObserver;
  elements: Set<HTMLElement>;
}

type ObserverFactory = (win: Window, cb: IntersectionObserverCallback) => IntersectionObserver;
type WindowWithIntersectionObserver = Window & { IntersectionObserver: typeof IntersectionObserver };

export class VisibilityManager {
  private readonly _a = new Map<Window, WindowObserver>();
  private readonly _b = new Map<HTMLElement, ElementState>();
  private readonly _c: ObserverFactory;
  private readonly _d: boolean;
  private _e = false;

  constructor(
    makeObserver?: ObserverFactory,
    private readonly diag?: Diagnostics,
  ) {
    this._d = makeObserver !== undefined;
    this._c = makeObserver ?? ((win, callback) =>
      new (win as WindowWithIntersectionObserver).IntersectionObserver(callback, OBSERVER_OPTIONS));
  }

  canObserve(el: HTMLElement): boolean {
    if (this._e) return false;
    const win = el.ownerDocument?.defaultView ?? null;
    if (win === null) return false;
    if (this._d) return true;
    return typeof (win as Partial<WindowWithIntersectionObserver>).IntersectionObserver === "function";
  }

  isVisible(el: HTMLElement): boolean | undefined {
    return this._b.get(el)?.visible;
  }

  observe(el: HTMLElement, cb: (visible: boolean) => void): () => void {
    if (this._e) {
      console.warn("[FastViz] VisibilityManager is disposed; observation was ignored.");
      return () => undefined;
    }

    const win = el.ownerDocument.defaultView;
    if (win === null) {
      console.warn("[FastViz] Cannot observe an element without an owning window.");
      return () => undefined;
    }

    let state = this._b.get(el);
    if (state === undefined) {
      const windowObserver = this._f(win);
      state = {
        observer: windowObserver.observer,
        window: win,
        visible: undefined,
        subscriptions: new Set(),
      };
      this._b.set(el, state);
      windowObserver.elements.add(el);
      try {
        windowObserver.observer.observe(el);
      } catch (error) {
        this._b.delete(el);
        windowObserver.elements.delete(el);
        this._i(win, windowObserver);
        throw error;
      }
    }

    const subscription: Subscription = { callback: cb, active: true };
    state.subscriptions.add(subscription);
    if (state.visible !== undefined) this._j(subscription, state.visible);
    return () => this._h(el, subscription);
  }

  dispose(): void {
    if (this._e) return;
    this._e = true;
    for (const state of this._b.values()) {
      for (const subscription of state.subscriptions) subscription.active = false;
    }
    for (const { observer } of this._a.values()) {
      try {
        observer.disconnect();
      } catch (error) {
        console.error("[FastViz]", error);
      } finally {
        this.diag?.dec("observers");
      }
    }
    this._b.clear();
    this._a.clear();
  }

  private _f(win: Window): WindowObserver {
    const existing = this._a.get(win);
    if (existing !== undefined) return existing;

    const observer = this._c(win, (entries) => this._g(entries));
    const created = { observer, elements: new Set<HTMLElement>() };
    this._a.set(win, created);
    this.diag?.inc("observers");
    return created;
  }

  private _g(entries: IntersectionObserverEntry[]): void {
    for (const entry of entries) {
      const state = this._b.get(entry.target as HTMLElement);
      if (state === undefined || state.visible === entry.isIntersecting) continue;
      state.visible = entry.isIntersecting;
      for (const subscription of [...state.subscriptions]) {
        this._j(subscription, entry.isIntersecting);
      }
    }
  }

  private _h(el: HTMLElement, subscription: Subscription): void {
    if (!subscription.active) return;
    subscription.active = false;
    const state = this._b.get(el);
    if (state === undefined) return;
    state.subscriptions.delete(subscription);
    if (state.subscriptions.size > 0) return;

    this._b.delete(el);
    const windowObserver = this._a.get(state.window);
    if (windowObserver === undefined) return;
    windowObserver.elements.delete(el);
    try {
      windowObserver.observer.unobserve(el);
    } catch (error) {
      console.error("[FastViz]", error);
    }
    this._i(state.window, windowObserver);
  }

  private _i(win: Window, state: WindowObserver): void {
    if (state.elements.size > 0 || this._a.get(win) !== state) return;
    this._a.delete(win);
    try {
      state.observer.disconnect();
    } catch (error) {
      console.error("[FastViz]", error);
    } finally {
      this.diag?.dec("observers");
    }
  }

  private _j(subscription: Subscription, visible: boolean): void {
    if (!subscription.active || this._e) return;
    try {
      subscription.callback(visible);
    } catch (error) {
      console.error("[FastViz]", error);
    }
  }
}
