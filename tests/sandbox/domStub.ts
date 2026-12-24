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
  assetStorageMode: "folder",
  assetsFolder: "FastViz",
  defaultTemplateLocale: "auto",
  enableLegacyGenericFences: true,
  enableLegacyPrefixedFences: true,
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

export type MockEventInput = Event | (Record<string, unknown> & { type: string });

interface ListenerEntry {
  fn: EventListener;
  capture: boolean;
}

export interface MockElement {
  tagName: string;
  ownerDocument: MockDocument;
  parentElement: MockElement | null;
  parent: MockElement | null;
  children: MockElement[];
  className: string;
  dataset: Record<string, string>;
  attributes: Map<string, string>;
  listeners: Map<string, Set<EventListener>>;
  styleVars: Map<string, string>;
  style: {
    height: string;
    minHeight: string;
    width: string;
    left: string;
    top: string;
    opacity: string;
    background: string;
    backgroundColor: string;
    setProperty(name: string, value: string): void;
    getPropertyValue(name: string): string;
    removeProperty(name: string): string;
  };
  classList: {
    add(...tokens: string[]): void;
    remove(...tokens: string[]): void;
    toggle(token: string, force?: boolean): boolean;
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
  tabIndex: number;
  clientWidth: number;
  clientHeight: number;
  offsetWidth: number;
  offsetHeight: number;
  contentWindow: { postMessage: ReturnType<typeof vi.fn> } | null;
  setAttribute(name: string, value: string): void;
  getAttribute(name: string): string | null;
  removeAttribute(name: string): void;
  setCssProps(props: Record<string, string>): void;
  setCssStyles(styles: Partial<CSSStyleDeclaration>): void;
  append(...nodes: MockElement[]): void;
  prepend(...nodes: MockElement[]): void;
  replaceChildren(...nodes: MockElement[]): void;
  createEl(tagName: string, o?: DomElementInfo | string, cb?: (el: MockElement) => void): MockElement;
  createDiv(o?: DomElementInfo | string, cb?: (el: MockElement) => void): MockElement;
  createSpan(o?: DomElementInfo | string, cb?: (el: MockElement) => void): MockElement;
  createSvg(tagName: string, o?: SvgElementInfo | string, cb?: (el: MockElement) => void): MockElement;
  contains(node: unknown): boolean;
  closest(selector: string): MockElement | null;
  querySelector(selector: string): MockElement | null;
  querySelectorAll(selector: string): MockElement[];
  getBoundingClientRect(): DOMRect;
  setPointerCapture(pointerId: number): void;
  releasePointerCapture(pointerId: number): void;
  remove(): void;
  addEventListener(type: string, listener: EventListener, options?: boolean | AddEventListenerOptions): void;
  removeEventListener(type: string, listener: EventListener, options?: boolean | EventListenerOptions): void;
  dispatchEvent(event: MockEventInput): boolean;
  findAll(predicateOrSelector: ((el: MockElement) => boolean) | string): MockElement[];
}

export interface MockDocument {
  defaultView: {
    addEventListener(type: string, listener: EventListener): void;
    removeEventListener(type: string, listener: EventListener): void;
    dispatchMessage(data: unknown, source: unknown): void;
    ResizeObserver?: typeof ResizeObserver;
  };
  activeElement: MockElement | null;
  addEventListener(type: string, listener: EventListener, options?: boolean | AddEventListenerOptions): void;
  removeEventListener(type: string, listener: EventListener, options?: boolean | EventListenerOptions): void;
  dispatchEvent(event: MockEventInput): boolean;
  createElement(tagName: string): MockElement;
}

function camelToKebab(prop: string): string {
  return prop.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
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

export function applyCreateSvgOptions(el: MockElement, o?: SvgElementInfo | string): void {
  if (typeof o === "string") {
    el.className = o;
    return;
  }
  if (o === undefined) return;
  if (o.cls !== undefined) {
    el.className = Array.isArray(o.cls) ? o.cls.join(" ") : o.cls;
  }
  if (o.attr !== undefined) {
    for (const [key, val] of Object.entries(o.attr)) {
      if (val === null || val === undefined) continue;
      el.setAttribute(key, String(val));
    }
  }
}

function isCaptureOption(options?: boolean | AddEventListenerOptions): boolean {
  if (typeof options === "boolean") return options;
  return options?.capture === true;
}

function matchesSimpleSelector(el: MockElement, selector: string): boolean {
  const parts = selector.split(",").map((s) => s.trim()).filter(Boolean);
  for (const part of parts) {
    if (part.startsWith(".")) {
      if (el.classList.contains(part.slice(1))) return true;
    } else if (part.startsWith("#")) {
      if (el.id === part.slice(1)) return true;
    } else if (part.startsWith("[")) {
      const m = /^\[([a-zA-Z0-9_-]+)(?:=["']?([^"'\]]+)["']?)?\]$/.exec(part);
      if (m !== null && m[1] !== undefined) {
        const attrVal = el.getAttribute(m[1]);
        if (m[2] === undefined ? attrVal !== null : attrVal === m[2]) return true;
      }
    } else if (el.tagName === part.toLowerCase()) {
      return true;
    }
  }
  return false;
}

export function createMockDom(): { doc: MockDocument; host: HTMLElement } {
  const winListeners = new Map<string, Set<EventListener>>();
  const docListenerEntries = new Map<string, ListenerEntry[]>();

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
    addEventListener(type: string, listener: EventListener, options?: boolean | AddEventListenerOptions) {
      const capture = isCaptureOption(options);
      const list = docListenerEntries.get(type) ?? [];
      if (!list.some((item) => item.fn === listener && item.capture === capture)) {
        list.push({ fn: listener, capture });
      }
      docListenerEntries.set(type, list);
    },
    removeEventListener(type: string, listener: EventListener, options?: boolean | AddEventListenerOptions) {
      const capture = isCaptureOption(options);
      const list = docListenerEntries.get(type);
      if (list === undefined) return;
      docListenerEntries.set(
        type,
        list.filter((item) => !(item.fn === listener && item.capture === capture)),
      );
    },
    dispatchEvent(event: MockEventInput) {
      const list = [...(docListenerEntries.get(event.type) ?? [])];
      for (const entry of list) {
        entry.fn(event as unknown as Event);
      }
      return true;
    },
    createElement(tagName: string): MockElement {
      const classes = new Set<string>();
      const listeners = new Map<string, Set<EventListener>>();
      const listenerEntries = new Map<string, ListenerEntry[]>();
      const attributes = new Map<string, string>();
      const styleVars = new Map<string, string>();
      const children: MockElement[] = [];

      const el: MockElement = {
        tagName: tagName.toLowerCase(),
        ownerDocument: doc,
        parentElement: null,
        get parent() {
          return el.parentElement;
        },
        set parent(value: MockElement | null) {
          el.parentElement = value;
        },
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
          get height() { return styleVars.get("height") ?? ""; },
          set height(v: string) { styleVars.set("height", v); },
          get minHeight() { return styleVars.get("min-height") ?? ""; },
          set minHeight(v: string) { styleVars.set("min-height", v); },
          get width() { return styleVars.get("width") ?? ""; },
          set width(v: string) { styleVars.set("width", v); },
          get left() { return styleVars.get("left") ?? ""; },
          set left(v: string) { styleVars.set("left", v); },
          get top() { return styleVars.get("top") ?? ""; },
          set top(v: string) { styleVars.set("top", v); },
          get opacity() { return styleVars.get("opacity") ?? ""; },
          set opacity(v: string) { styleVars.set("opacity", v); },
          get background() { return styleVars.get("background") ?? ""; },
          set background(v: string) { styleVars.set("background", v); },
          get backgroundColor() { return styleVars.get("background-color") ?? ""; },
          set backgroundColor(v: string) { styleVars.set("background-color", v); },
          setProperty(name: string, value: string) {
            styleVars.set(name, value);
          },
          getPropertyValue(name: string) {
            return styleVars.get(name) ?? "";
          },
          removeProperty(name: string) {
            const prev = styleVars.get(name) ?? "";
            styleVars.delete(name);
            return prev;
          },
        },
        classList: {
          add(...tokens: string[]) {
            for (const token of tokens) classes.add(token);
          },
          remove(...tokens: string[]) {
            for (const token of tokens) classes.delete(token);
          },
          toggle(token: string, force?: boolean) {
            if (force === true) {
              classes.add(token);
              return true;
            }
            if (force === false) {
              classes.delete(token);
              return false;
            }
            if (classes.has(token)) {
              classes.delete(token);
              return false;
            }
            classes.add(token);
            return true;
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
        tabIndex: -1,
        clientWidth: 640,
        clientHeight: 360,
        offsetWidth: 0,
        offsetHeight: 0,
        contentWindow: tagName.toLowerCase() === "iframe" ? { postMessage: vi.fn() } : null,
        setAttribute(name: string, value: string) {
          attributes.set(name, value);
          if (name === "class") el.className = value;
          else if (name === "id") el.id = value;
        },
        getAttribute(name: string) {
          return attributes.get(name) ?? null;
        },
        removeAttribute(name: string) {
          attributes.delete(name);
        },
        setCssProps(props: Record<string, string>) {
          for (const [key, value] of Object.entries(props)) {
            el.style.setProperty(key, value);
          }
        },
        setCssStyles(styles: Partial<CSSStyleDeclaration>) {
          for (const [key, value] of Object.entries(styles)) {
            if (typeof value === "string") {
              el.style.setProperty(camelToKebab(key), value);
            }
          }
        },
        append(...nodes: MockElement[]) {
          for (const node of nodes) {
            if (node.parentElement !== null && typeof node.remove === "function") node.remove();
            node.parentElement = el;
            children.push(node);
          }
        },
        prepend(...nodes: MockElement[]) {
          for (let i = nodes.length - 1; i >= 0; i -= 1) {
            const node = nodes[i];
            if (node === undefined) continue;
            if (node.parentElement !== null && typeof node.remove === "function") node.remove();
            node.parentElement = el;
            children.unshift(node);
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
          if (o !== undefined && typeof o !== "string" && o.prepend === true) {
            el.prepend(child);
          } else {
            el.append(child);
          }
          cb?.(child);
          return child;
        },
        createDiv(o?: DomElementInfo | string, cb?: (child: MockElement) => void): MockElement {
          return el.createEl("div", o, cb);
        },
        createSpan(o?: DomElementInfo | string, cb?: (child: MockElement) => void): MockElement {
          return el.createEl("span", o, cb);
        },
        createSvg(childTag: string, o?: SvgElementInfo | string, cb?: (child: MockElement) => void): MockElement {
          const child = el.ownerDocument.createElement(childTag);
          applyCreateSvgOptions(child, o);
          if (o !== undefined && typeof o !== "string" && o.parent !== undefined) {
            const targetParent = o.parent as unknown as MockElement;
            if (o.prepend === true && typeof targetParent.prepend === "function") {
              targetParent.prepend(child);
            } else if (typeof targetParent.append === "function") {
              targetParent.append(child);
            }
          } else if (o !== undefined && typeof o !== "string" && o.prepend === true) {
            el.prepend(child);
          } else {
            el.append(child);
          }
          cb?.(child);
          return child;
        },
        contains(node: unknown): boolean {
          if (node === el) return true;
          let cur = (node as MockElement | null)?.parentElement ?? null;
          while (cur !== null) {
            if (cur === el) return true;
            cur = cur.parentElement;
          }
          return false;
        },
        closest(selector: string): MockElement | null {
          let cur: MockElement | null = el;
          while (cur !== null) {
            if (matchesSimpleSelector(cur, selector)) return cur;
            cur = cur.parentElement;
          }
          return null;
        },
        querySelector(selector: string): MockElement | null {
          return el.querySelectorAll(selector)[0] ?? null;
        },
        querySelectorAll(selector: string): MockElement[] {
          const out: MockElement[] = [];
          const visit = (node: MockElement) => {
            for (const child of node.children) {
              if (matchesSimpleSelector(child, selector)) out.push(child);
              visit(child);
            }
          };
          visit(el);
          return out;
        },
        getBoundingClientRect(): DOMRect {
          return {
            left: 0,
            top: 0,
            right: el.clientWidth,
            bottom: el.clientHeight,
            width: el.clientWidth,
            height: el.clientHeight,
            x: 0,
            y: 0,
            toJSON: () => ({}),
          } as DOMRect;
        },
        setPointerCapture(_pointerId: number) {},
        releasePointerCapture(_pointerId: number) {},
        remove() {
          if (el.parentElement === null) return;
          const idx = el.parentElement.children.indexOf(el);
          if (idx >= 0) el.parentElement.children.splice(idx, 1);
          el.parentElement = null;
        },
        addEventListener(type: string, listener: EventListener, options?: boolean | AddEventListenerOptions) {
          const capture = isCaptureOption(options);
          const set = listeners.get(type) ?? new Set();
          set.add(listener);
          listeners.set(type, set);
          const list = listenerEntries.get(type) ?? [];
          if (!list.some((item) => item.fn === listener && item.capture === capture)) {
            list.push({ fn: listener, capture });
          }
          listenerEntries.set(type, list);
        },
        removeEventListener(type: string, listener: EventListener, options?: boolean | AddEventListenerOptions) {
          const capture = isCaptureOption(options);
          const list = listenerEntries.get(type);
          if (list !== undefined) {
            const next = list.filter((item) => !(item.fn === listener && item.capture === capture));
            listenerEntries.set(type, next);
            if (!next.some((item) => item.fn === listener)) {
              listeners.get(type)?.delete(listener);
            }
          } else {
            listeners.get(type)?.delete(listener);
          }
        },
        dispatchEvent(rawInput: MockEventInput) {
          const rawEvent = rawInput as Record<string, unknown> & { type: string };
          let stopped = false;
          let immediateStopped = false;
          let defaultPrevented = false;
          const origStop = typeof rawEvent.stopPropagation === "function"
            ? (rawEvent.stopPropagation as () => void).bind(rawEvent)
            : undefined;
          const origStopImmediate = typeof rawEvent.stopImmediatePropagation === "function"
            ? (rawEvent.stopImmediatePropagation as () => void).bind(rawEvent)
            : undefined;
          const origPrevent = typeof rawEvent.preventDefault === "function"
            ? (rawEvent.preventDefault as () => void).bind(rawEvent)
            : undefined;

          const event = Object.assign(rawEvent, {
            target: rawEvent.target ?? el,
            currentTarget: el,
            stopPropagation: () => {
              stopped = true;
              origStop?.();
            },
            stopImmediatePropagation: () => {
              stopped = true;
              immediateStopped = true;
              origStopImmediate?.();
            },
            preventDefault: () => {
              defaultPrevented = true;
              origPrevent?.();
            },
          });

          const getEntries = (node: MockElement): ListenerEntry[] => {
            const internal = (node as unknown as { __listenerEntries?: Map<string, ListenerEntry[]> }).__listenerEntries;
            return internal?.get(event.type) ?? [];
          };

          // Build ancestor path (excluding target), root-first
          const ancestors: MockElement[] = [];
          let cur = el.parentElement;
          while (cur !== null) {
            ancestors.unshift(cur);
            cur = cur.parentElement;
          }

          // Capture phase on ancestors
          for (const ancestor of ancestors) {
            if (stopped) break;
            event.currentTarget = ancestor;
            for (const entry of [...getEntries(ancestor)]) {
              if (!entry.capture) continue;
              entry.fn(event as unknown as Event);
              if (immediateStopped) break;
            }
          }

          // Target phase
          if (!stopped) {
            event.currentTarget = el;
            for (const entry of [...(listenerEntries.get(event.type) ?? [])]) {
              entry.fn(event as unknown as Event);
              if (immediateStopped) break;
            }
          }

          // Bubble phase on ancestors (only when bubbles === true)
          if (!stopped && rawEvent.bubbles === true) {
            for (let i = ancestors.length - 1; i >= 0; i -= 1) {
              if (stopped) break;
              const ancestor = ancestors[i]!;
              event.currentTarget = ancestor;
              for (const entry of [...getEntries(ancestor)]) {
                if (entry.capture) continue;
                entry.fn(event as unknown as Event);
                if (immediateStopped) break;
              }
            }
          }

          return !defaultPrevented;
        },
        findAll(predicateOrSelector: ((node: MockElement) => boolean) | string): MockElement[] {
          if (typeof predicateOrSelector === "string") {
            return el.querySelectorAll(predicateOrSelector);
          }
          const out: MockElement[] = [];
          const visit = (node: MockElement) => {
            if (predicateOrSelector(node)) out.push(node);
            for (const child of node.children) visit(child);
          };
          visit(el);
          return out;
        },
      };
      (el as unknown as { __listenerEntries: Map<string, ListenerEntry[]> }).__listenerEntries = listenerEntries;
      return el;
    },
  };

  const host = doc.createElement("div") as unknown as HTMLElement;
  return { doc, host };
}

export function createMockServices(
  initialSettings?: Partial<FastVizSettings>,
  extra?: { isMobile?: boolean },
) {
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
    isMobile: extra?.isMobile ?? false,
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
    templateCache: new InstanceCache({ onEvict: () => undefined, ttlMs: 0, setTimeout: timerSet, clearTimeout: timerClear }),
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
