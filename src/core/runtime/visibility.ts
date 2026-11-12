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
  private readonly observers = new Map<Window, WindowObserver>();
  private readonly elements = new Map<HTMLElement, ElementState>();
  private isDisposed = false;

  constructor(
    private readonly makeObserver: ObserverFactory = (win, callback) =>
      new (win as WindowWithIntersectionObserver).IntersectionObserver(callback, OBSERVER_OPTIONS),
    private readonly diag?: Diagnostics,
  ) {}

  observe(el: HTMLElement, cb: (visible: boolean) => void): () => void {
    if (this.isDisposed) {
      console.warn("[FastViz] VisibilityManager is disposed; observation was ignored.");
      return () => undefined;
    }

    const win = el.ownerDocument.defaultView;
    if (win === null) {
      console.warn("[FastViz] Cannot observe an element without an owning window.");
      return () => undefined;
    }

    let state = this.elements.get(el);
    if (state === undefined) {
      const windowObserver = this.getObserver(win);
      state = {
        observer: windowObserver.observer,
        window: win,
        visible: undefined,
        subscriptions: new Set(),
      };
      this.elements.set(el, state);
      windowObserver.elements.add(el);
      try {
        windowObserver.observer.observe(el);
      } catch (error) {
        this.elements.delete(el);
        windowObserver.elements.delete(el);
        this.disposeObserverIfUnused(win, windowObserver);
        throw error;
      }
    }

    const subscription: Subscription = { callback: cb, active: true };
    state.subscriptions.add(subscription);
    if (state.visible !== undefined) this.notify(subscription, state.visible);
    return () => this.unsubscribe(el, subscription);
  }

  dispose(): void {
    if (this.isDisposed) return;
    this.isDisposed = true;
    for (const state of this.elements.values()) {
      for (const subscription of state.subscriptions) subscription.active = false;
    }
    for (const { observer } of this.observers.values()) {
      try {
        observer.disconnect();
      } catch (error) {
        console.error("[FastViz]", error);
      } finally {
        this.diag?.dec("observers");
      }
    }
    this.elements.clear();
    this.observers.clear();
  }

  private getObserver(win: Window): WindowObserver {
    const existing = this.observers.get(win);
    if (existing !== undefined) return existing;

    const observer = this.makeObserver(win, (entries) => this.handleEntries(entries));
    const created = { observer, elements: new Set<HTMLElement>() };
    this.observers.set(win, created);
    this.diag?.inc("observers");
    return created;
  }

  private handleEntries(entries: IntersectionObserverEntry[]): void {
    for (const entry of entries) {
      const state = this.elements.get(entry.target as HTMLElement);
      if (state === undefined || state.visible === entry.isIntersecting) continue;
      state.visible = entry.isIntersecting;
      for (const subscription of [...state.subscriptions]) {
        this.notify(subscription, entry.isIntersecting);
      }
    }
  }

  private unsubscribe(el: HTMLElement, subscription: Subscription): void {
    if (!subscription.active) return;
    subscription.active = false;
    const state = this.elements.get(el);
    if (state === undefined) return;
    state.subscriptions.delete(subscription);
    if (state.subscriptions.size > 0) return;

    this.elements.delete(el);
    const windowObserver = this.observers.get(state.window);
    if (windowObserver === undefined) return;
    windowObserver.elements.delete(el);
    try {
      windowObserver.observer.unobserve(el);
    } catch (error) {
      console.error("[FastViz]", error);
    }
    this.disposeObserverIfUnused(state.window, windowObserver);
  }

  private disposeObserverIfUnused(win: Window, state: WindowObserver): void {
    if (state.elements.size > 0 || this.observers.get(win) !== state) return;
    this.observers.delete(win);
    try {
      state.observer.disconnect();
    } catch (error) {
      console.error("[FastViz]", error);
    } finally {
      this.diag?.dec("observers");
    }
  }

  private notify(subscription: Subscription, visible: boolean): void {
    if (!subscription.active || this.isDisposed) return;
    try {
      subscription.callback(visible);
    } catch (error) {
      console.error("[FastViz]", error);
    }
  }
}
