import { vi } from "vitest";
import { InstanceCache } from "../../obsidian/instanceCache";
import type { ThemeWatcher } from "../../obsidian/themeWatcher";
import { ContextPool } from "../../src/core/runtime/contextPool";
import { Diagnostics } from "../../src/core/runtime/diagnostics";
import { FrameScheduler } from "../../src/core/runtime/frameScheduler";
import { VisibilityManager } from "../../src/core/runtime/visibility";
import type { ThemeInfo } from "../../src/core/types";
import type { Services } from "../../src/main";
import type { SandboxModel } from "../../src/sandbox/sandboxView";
import type { FastVizSettings } from "../../src/settings";

const DEFAULT_TEST_SETTINGS: FastVizSettings = {
  defaultPlotStyle: "fresh",
  defaultPlot3DFinish: "standard",
  autoActivate: true,
  maxLiveContexts: 4,
  maxLiveSandboxes: 3,
  idleReleaseMs: 30_000,
  maxPixelRatio: 2,
  cacheTtlMs: 10_000,
  sandboxDefaultNetwork: "cdn",
  sandboxHiddenUnloadMs: 15_000,
  showDiagnosticsBadge: false,
};

export interface MockElement {
  tagName: string;
  ownerDocument: MockDocument;
  parentElement: MockElement | null;
  children: MockElement[];
  className: string;
  dataset: Record<string, string>;
  attributes: Map<string, string>;
  listeners: Map<string, Set<EventListener>>;
  styleVars: Map<string, string>;
  style: {
    height: string;
    setProperty(name: string, value: string): void;
    getPropertyValue(name: string): string;
  };
  classList: {
    add(...tokens: string[]): void;
    remove(...tokens: string[]): void;
    contains(token: string): boolean;
  };
  hidden: boolean;
  textContent: string;
  type: string;
  min: string;
  max: string;
  step: string;
  value: string;
  checked: boolean;
  htmlFor: string;
  id: string;
  title: string;
  src: string;
  srcdoc: string;
  alt: string;
  contentWindow: { postMessage: ReturnType<typeof vi.fn> } | null;
  setAttribute(name: string, value: string): void;
  getAttribute(name: string): string | null;
  removeAttribute(name: string): void;
  append(...nodes: MockElement[]): void;
  replaceChildren(...nodes: MockElement[]): void;
  createEl(tagName: string, o?: DomElementInfo | string, cb?: (el: MockElement) => void): MockElement;
  createDiv(o?: DomElementInfo | string, cb?: (el: MockElement) => void): MockElement;
  createSpan(o?: DomElementInfo | string, cb?: (el: MockElement) => void): MockElement;
  remove(): void;
  addEventListener(type: string, listener: EventListener): void;
  removeEventListener(type: string, listener: EventListener): void;
  dispatchEvent(event: { type: string; key?: string; preventDefault?: () => void }): boolean;
  findAll(predicate: (el: MockElement) => boolean): MockElement[];
}

export interface MockDocument {
  defaultView: {
    addEventListener(type: string, listener: EventListener): void;
    removeEventListener(type: string, listener: EventListener): void;
    dispatchMessage(data: unknown, source: unknown): void;
  };
  activeElement: MockElement | null;
  createElement(tagName: string): MockElement;
}

export function applyCreateElOptions(el: MockElement, o?: DomElementInfo | string): void {
  if (typeof o === "string") {
    el.className = o;
    return;
  }
  if (o === undefined) return;
  if (o.cls !== undefined) {
    el.className = Array.isArray(o.cls) ? o.cls.join(" ") : o.cls;
  }
  if (typeof o.text === "string") {
    el.textContent = o.text;
  }
  if (o.title !== undefined) {
    el.title = o.title;
  }
  if (o.type !== undefined) {
    el.type = o.type;
  }
  if (o.value !== undefined) {
    el.value = o.value;
  }
  if (o.attr !== undefined) {
    for (const [key, val] of Object.entries(o.attr)) {
      if (val === null || val === undefined) continue;
      el.setAttribute(key, String(val));
      if (key === "type") el.type = String(val);
    }
  }
}

export function createMockDom(): { doc: MockDocument; host: HTMLElement } {
  const winListeners = new Map<string, Set<EventListener>>();

  const doc: MockDocument = {
    defaultView: {
      addEventListener(type: string, listener: EventListener) {
        const set = winListeners.get(type) ?? new Set();
        set.add(listener);
        winListeners.set(type, set);
      },
      removeEventListener(type: string, listener: EventListener) {
        winListeners.get(type)?.delete(listener);
      },
      dispatchMessage(data: unknown, source: unknown) {
        for (const fn of [...(winListeners.get("message") ?? [])]) {
          fn({ data, source } as unknown as MessageEvent);
        }
      },
    },
    activeElement: null,
    createElement(tagName: string): MockElement {
      const classes = new Set<string>();
      const listeners = new Map<string, Set<EventListener>>();
      const attributes = new Map<string, string>();
      const styleVars = new Map<string, string>();
      const children: MockElement[] = [];

      const el: MockElement = {
        tagName: tagName.toLowerCase(),
        ownerDocument: doc,
        parentElement: null,
        children,
        get className() {
          return [...classes].join(" ");
        },
        set className(value: string) {
          classes.clear();
          for (const part of value.split(/\s+/).filter(Boolean)) classes.add(part);
        },
        dataset: {},
        attributes,
        listeners,
        styleVars,
        style: {
          height: "",
          setProperty(name: string, value: string) {
            styleVars.set(name, value);
          },
          getPropertyValue(name: string) {
            return styleVars.get(name) ?? "";
          },
        },
        classList: {
          add(...tokens: string[]) {
            for (const token of tokens) classes.add(token);
          },
          remove(...tokens: string[]) {
            for (const token of tokens) classes.delete(token);
          },
          contains(token: string) {
            return classes.has(token);
          },
        },
        hidden: false,
        textContent: "",
        type: "",
        min: "",
        max: "",
        step: "",
        value: "",
        checked: false,
        htmlFor: "",
        id: "",
        title: "",
        src: "",
        srcdoc: "",
        alt: "",
        contentWindow: tagName.toLowerCase() === "iframe" ? { postMessage: vi.fn() } : null,
        setAttribute(name: string, value: string) {
          attributes.set(name, value);
        },
        getAttribute(name: string) {
          return attributes.get(name) ?? null;
        },
        removeAttribute(name: string) {
          attributes.delete(name);
        },
        append(...nodes: MockElement[]) {
          for (const node of nodes) {
            node.parentElement = el;
            children.push(node);
          }
        },
        replaceChildren(...nodes: MockElement[]) {
          for (const child of children) child.parentElement = null;
          children.length = 0;
          el.append(...nodes);
        },
        createEl(childTag: string, o?: DomElementInfo | string, cb?: (child: MockElement) => void): MockElement {
          const child = el.ownerDocument.createElement(childTag);
          applyCreateElOptions(child, o);
          el.append(child);
          cb?.(child);
          return child;
        },
        createDiv(o?: DomElementInfo | string, cb?: (child: MockElement) => void): MockElement {
          return el.createEl("div", o, cb);
        },
        createSpan(o?: DomElementInfo | string, cb?: (child: MockElement) => void): MockElement {
          return el.createEl("span", o, cb);
        },
        remove() {
          if (el.parentElement === null) return;
          const idx = el.parentElement.children.indexOf(el);
          if (idx >= 0) el.parentElement.children.splice(idx, 1);
          el.parentElement = null;
        },
        addEventListener(type: string, listener: EventListener) {
          const set = listeners.get(type) ?? new Set();
          set.add(listener);
          listeners.set(type, set);
        },
        removeEventListener(type: string, listener: EventListener) {
          listeners.get(type)?.delete(listener);
        },
        dispatchEvent(event: { type: string; key?: string; preventDefault?: () => void }) {
          for (const fn of [...(listeners.get(event.type) ?? [])]) {
            fn(event as unknown as Event);
          }
          return true;
        },
        findAll(predicate: (node: MockElement) => boolean): MockElement[] {
          const out: MockElement[] = [];
          const visit = (node: MockElement) => {
            if (predicate(node)) out.push(node);
            for (const child of node.children) visit(child);
          };
          visit(el);
          return out;
        },
      };
      return el;
    },
  };

  const host = doc.createElement("div") as unknown as HTMLElement;
  return { doc, host };
}

export function createMockServices(initialSettings?: Partial<FastVizSettings>) {
  let settings: FastVizSettings = { ...DEFAULT_TEST_SETTINGS, ...initialSettings };
  const settingsSubscribers = new Set<(s: FastVizSettings) => void>();

  let currentTheme: ThemeInfo = {
    mode: "light",
    textColor: "#222222",
    mutedColor: "#666666",
    gridColor: "#dddddd",
    accentColor: "#7c6af7",
    backgroundColor: "#ffffff",
    fontFamily: "Inter, sans-serif",
  };
  const themeSubscribers = new Set<(t: ThemeInfo) => void>();

  const diagnostics = new Diagnostics();

  let rafId = 1;
  const rafQueue = new Map<number, FrameRequestCallback>();
  const scheduler = new FrameScheduler(
    (cb) => {
      const id = rafId++;
      rafQueue.set(id, cb);
      return id;
    },
    (id) => {
      rafQueue.delete(id);
    },
  );

  let observerCb: IntersectionObserverCallback | null = null;
  const observedEls = new Set<HTMLElement>();
  const visibility = new VisibilityManager(
    (_win, cb) => {
      observerCb = cb;
      return {
        observe: (el: Element) => {
          observedEls.add(el as HTMLElement);
        },
        unobserve: (el: Element) => {
          observedEls.delete(el as HTMLElement);
        },
        disconnect: () => {
          observedEls.clear();
        },
        takeRecords: () => [],
        root: null,
        rootMargin: "",
        thresholds: [0],
      } as unknown as IntersectionObserver;
    },
    diagnostics,
  );

  let sandboxCacheSize = 0;
  const timerSet = ((fn: TimerHandler, ms?: number) => setTimeout(fn, ms)) as typeof window.setTimeout;
  const timerClear = ((id: number) => clearTimeout(id)) as typeof window.clearTimeout;
  const sandboxCache = new InstanceCache<SandboxModel>({
    ttlMs: settings.cacheTtlMs,
    maxEntries: 50,
    onEvict: (m) => {
      m.snapshotUrl = null;
    },
    setTimeout: timerSet,
    clearTimeout: timerClear,
    diagnostics,
    onSizeChange: (size) => {
      sandboxCacheSize = size;
      diagnostics.set("cachedModels", sandboxCacheSize);
    },
  });

  const themeWatcher = {
    get current() {
      return currentTheme;
    },
    subscribe(fn: (theme: ThemeInfo) => void) {
      themeSubscribers.add(fn);
      return () => themeSubscribers.delete(fn);
    },
    dispose() {
      themeSubscribers.clear();
    },
  } as unknown as ThemeWatcher;

  const services: Services = {
    settings: () => settings,
    onSettingsChange: (listener) => {
      settingsSubscribers.add(listener);
      return () => settingsSubscribers.delete(listener);
    },
    scheduler,
    visibility,
    contextPool: new ContextPool("webgl", settings.maxLiveContexts),
    sandboxPool: new ContextPool("sandboxes", settings.maxLiveSandboxes),
    diagnostics,
    theme: themeWatcher,
    plotCache: new InstanceCache({ onEvict: () => undefined, ttlMs: 0, setTimeout: timerSet, clearTimeout: timerClear }),
    plot2dCache: new InstanceCache({ onEvict: () => undefined, ttlMs: 0, setTimeout: timerSet, clearTimeout: timerClear }),
    sandboxCache,
  };

  return {
    services,
    diagnostics,
    sandboxCache,
    setVisible(target: HTMLElement, isIntersecting: boolean) {
      observerCb?.([{ target, isIntersecting } as unknown as IntersectionObserverEntry], {} as IntersectionObserver);
    },
    flushRaf(timestamp = 100) {
      const entries = [...rafQueue.entries()];
      rafQueue.clear();
      for (const [, cb] of entries) cb(timestamp);
    },
    pendingRafCount: () => rafQueue.size,
    pushTheme(next: ThemeInfo) {
      currentTheme = next;
      for (const fn of [...themeSubscribers]) fn(next);
    },
    updateSettings(patch: Partial<FastVizSettings>) {
      settings = { ...settings, ...patch };
      for (const fn of [...settingsSubscribers]) fn(settings);
    },
  };
}
