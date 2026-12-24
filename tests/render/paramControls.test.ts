import { describe, expect, it, vi } from "vitest";
import { Diagnostics } from "../../src/core/runtime/diagnostics";
import type { FrameScheduler, Renderable } from "../../src/core/runtime/frameScheduler";
import { VisibilityManager } from "../../src/core/runtime/visibility";
import { createPlotContainer, updateReadoutBar } from "../../src/render/ui/container";
import { createParamControls, createSandboxParamControls } from "../../src/render/ui/paramControls";
import { createStepPlayer } from "../../src/templates/shared/stepPlayer";

class MockClassList {
  private readonly items = new Set<string>();
  add(...tokens: string[]): void {
    for (const t of tokens) this.items.add(t);
  }
  remove(...tokens: string[]): void {
    for (const t of tokens) this.items.delete(t);
  }
  contains(token: string): boolean {
    return this.items.has(token);
  }
}

class MockDomElement {
  readonly tagName: string;
  readonly ownerDocument: MockDomDocument;
  readonly classList = new MockClassList();
  readonly attributes = new Map<string, string>();
  readonly style: Record<string, unknown> = {
    setProperty: (k: string, v: string) => {
      this.style[k] = v;
    },
  };
  readonly listeners = new Map<string, Set<EventListener>>();
  children: MockDomElement[] = [];
  parent: MockDomElement | null = null;
  hidden = false;
  textContent: string | null = "";
  type = "";
  value = "";
  checked = false;
  min = "";
  max = "";
  step = "";
  id = "";
  htmlFor = "";
  title = "";
  tabIndex = -1;
  disabled = false;
  selected = false;
  private _className = "";

  constructor(tagName: string, ownerDocument: MockDomDocument) {
    this.tagName = tagName;
    this.ownerDocument = ownerDocument;
  }

  get className(): string {
    return this._className;
  }

  set className(value: string) {
    this._className = value;
    for (const token of value.split(/\s+/).filter(Boolean)) {
      this.classList.add(token);
    }
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, String(value));
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  append(...nodes: MockDomElement[]): void {
    for (const node of nodes) {
      if (node.parent !== null) node.remove();
      node.parent = this;
      this.children.push(node);
    }
  }

  replaceChildren(...nodes: MockDomElement[]): void {
    for (const child of this.children) child.parent = null;
    this.children = [];
    this.append(...nodes);
  }

  createEl(tag: string, o?: DomElementInfo | string, cb?: (el: MockDomElement) => void): MockDomElement {
    const child = this.ownerDocument.createElement(tag);
    if (typeof o === "string") {
      child.className = o;
    } else if (o !== undefined) {
      if (o.cls !== undefined) child.className = Array.isArray(o.cls) ? o.cls.join(" ") : o.cls;
      if (typeof o.text === "string") child.textContent = o.text;
      if (o.title !== undefined) child.title = o.title;
      if (o.type !== undefined) child.type = o.type;
      if (o.value !== undefined) child.value = o.value;
      if (o.attr !== undefined) {
        for (const [k, v] of Object.entries(o.attr)) {
          if (v === null || v === undefined) continue;
          child.setAttribute(k, String(v));
          if (k === "type") child.type = String(v);
        }
      }
    }
    this.append(child);
    cb?.(child);
    return child;
  }

  createDiv(o?: DomElementInfo | string, cb?: (el: MockDomElement) => void): MockDomElement {
    return this.createEl("div", o, cb);
  }

  createSpan(o?: DomElementInfo | string, cb?: (el: MockDomElement) => void): MockDomElement {
    return this.createEl("span", o, cb);
  }

  remove(): void {
    if (this.parent === null) return;
    this.parent.children = this.parent.children.filter((c) => c !== this);
    this.parent = null;
  }

  addEventListener(type: string, listener: EventListener): void {
    let set = this.listeners.get(type);
    if (set === undefined) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  removeEventListener(type: string, listener: EventListener): void {
    this.listeners.get(type)?.delete(listener);
  }

  dispatch(type: string): void {
    const event = {
      type,
      preventDefault: () => {},
      stopPropagation: () => {},
    } as unknown as Event;
    for (const listener of this.listeners.get(type) ?? []) {
      listener(event);
    }
  }

  querySelectorAll(selector: string): MockDomElement[] {
    const out: MockDomElement[] = [];
    const cls = selector.startsWith(".") ? selector.slice(1) : null;
    for (const child of this.children) {
      if (cls !== null && child.classList.contains(cls)) out.push(child);
      else if (cls === null && child.tagName === selector) out.push(child);
      out.push(...child.querySelectorAll(selector));
    }
    return out;
  }
}

class MockDomDocument {
  defaultView = null;
  activeElement: MockDomElement | null = null;
  createElement(tag: string): MockDomElement {
    return new MockDomElement(tag, this);
  }
}

describe("paramControls presets, sandbox mixed params, and readoutBar", () => {
  it("renders preset buttons, stops autoplay on preset click, and commits updated values", () => {
    const doc = new MockDomDocument();
    const container = doc.createElement("div") as unknown as HTMLDivElement;
    const diagnostics = new Diagnostics();
    const scheduled = new Set<Renderable>();
    const scheduler = {
      request: (task: Renderable) => scheduled.add(task),
      cancel: (task: Renderable) => scheduled.delete(task),
      dispose: () => scheduled.clear(),
    } as unknown as FrameScheduler;

    const onInput = vi.fn();
    const onChange = vi.fn();
    const dispose = createParamControls(container, {
      params: [
        { name: "a", min: -2, max: 2, value: 0, step: 0.1 },
        { name: "b", min: 0, max: 10, value: 5, step: 1 },
      ],
      presets: [
        { label: "共振", values: { a: 1.5, b: 8 } },
        { label: "归零", values: { a: 0 } },
      ],
      values: [0, 5],
      onInput,
      onChange,
      diagnostics,
      scheduler,
    });

    const mock = container as unknown as MockDomElement;
    expect(mock.hidden).toBe(false);
    const presetBtns = mock.querySelectorAll(".fastviz-param-preset-btn");
    expect(presetBtns.map((b) => b.textContent)).toEqual(["共振", "归零"]);

    // Start autoplay on first param
    const playBtns = mock.querySelectorAll(".fastviz-param-play");
    playBtns[0]?.dispatch("click");
    expect(playBtns[0]?.textContent).toBe("⏸");
    expect(scheduled.size).toBe(1);

    // Clicking preset stops autoplay and applies values
    presetBtns[0]?.dispatch("click");
    expect(playBtns[0]?.textContent).toBe("▶");
    expect(scheduled.size).toBe(0);
    expect(onChange).toHaveBeenLastCalledWith([1.5, 8]);

    const ranges = mock.querySelectorAll(".fastviz-param-input");
    const numbers = mock.querySelectorAll(".fastviz-param-number");
    expect(ranges[0]?.value).toBe("1.5");
    expect(numbers[0]?.value).toBe("1.5");
    expect(ranges[1]?.value).toBe("8");
    expect(numbers[1]?.value).toBe("8");

    dispose();
    expect(diagnostics.snapshot().listeners).toBe(0);
  });

  it("supports mixed numeric/boolean sandbox params, presets, and stopAutoplay()", () => {
    const doc = new MockDomDocument();
    const container = doc.createElement("div") as unknown as HTMLDivElement;
    const diagnostics = new Diagnostics();
    const scheduled = new Set<Renderable>();
    const scheduler = {
      request: (task: Renderable) => scheduled.add(task),
      cancel: (task: Renderable) => scheduled.delete(task),
      dispose: () => scheduled.clear(),
    } as unknown as FrameScheduler;

    const onInput = vi.fn();
    const onChange = vi.fn();
    const handle = createSandboxParamControls(container, {
      params: [
        { type: "number", name: "freq", min: 1, max: 10, value: 2, step: 0.5 },
        { type: "boolean", name: "grid", value: false },
      ],
      presets: [
        { label: "高频网格", values: { freq: 8, grid: true } },
      ],
      values: { freq: 2, grid: false },
      onInput,
      onChange,
      diagnostics,
      scheduler,
    });

    const mock = container as unknown as MockDomElement;
    const toggles = mock.querySelectorAll(".fastviz-param-toggle");
    expect(toggles).toHaveLength(1);
    expect(toggles[0]?.checked).toBe(false);

    // Toggle checkbox
    toggles[0]!.checked = true;
    toggles[0]!.dispatch("change");
    expect(onChange).toHaveBeenLastCalledWith({ freq: 2, grid: true });

    // Start autoplay then stopAutoplay without disposing DOM
    const playBtns = mock.querySelectorAll(".fastviz-param-play");
    playBtns[0]?.dispatch("click");
    expect(playBtns[0]?.textContent).toBe("⏸");
    expect(scheduled.size).toBe(1);

    handle.stopAutoplay();
    expect(playBtns[0]?.textContent).toBe("▶");
    expect(scheduled.size).toBe(0);
    expect(mock.children.length).toBeGreaterThan(0);

    // Click preset
    const presetBtns = mock.querySelectorAll(".fastviz-param-preset-btn");
    presetBtns[0]?.dispatch("click");
    expect(onChange).toHaveBeenLastCalledWith({ freq: 8, grid: true });
    expect(toggles[0]?.checked).toBe(true);

    handle();
    expect(diagnostics.snapshot().listeners).toBe(0);
  });

  it("mounts readoutBar between stage and params and updates items safely", () => {
    const doc = new MockDomDocument();
    const parent = doc.createElement("div") as unknown as HTMLElement;
    const elements = createPlotContainer(parent, {
      kind: "plot",
      height: 320,
      title: "Demo",
      ariaLabel: "Demo",
    });

    const rootChildren = (elements.root as unknown as MockDomElement).children
      .filter((el) => !el.classList.contains("fastviz-sr-only"));
    expect(rootChildren).toEqual([
      elements.header,
      elements.summaryBar,
      elements.stage,
      elements.legendBar,
      elements.readoutBar,
      elements.params,
      elements.statusBar,
    ]);
    expect(elements.summaryBar.hidden).toBe(true);
    expect(elements.legendBar.hidden).toBe(true);
    expect(elements.readoutBar.hidden).toBe(true);
    expect(elements.statusBar.hidden).toBe(true);

    updateReadoutBar(elements.readoutBar, [
      { label: "模长", value: 5, formatted: "5.00" },
      { label: "奇异", value: Number.NaN, formatted: "—" },
    ]);
    expect(elements.readoutBar.hidden).toBe(false);
    const barMock = elements.readoutBar as unknown as MockDomElement;
    expect(barMock.querySelectorAll(".fastviz-readout-item")).toHaveLength(2);
    expect(barMock.querySelectorAll(".fastviz-readout-label").map((n) => n.textContent)).toEqual(["模长", "奇异"]);
    expect(barMock.querySelectorAll(".fastviz-readout-value").map((n) => n.textContent)).toEqual(["5.00", "—"]);

    updateReadoutBar(elements.readoutBar, []);
    expect(elements.readoutBar.hidden).toBe(true);
    expect(barMock.children).toHaveLength(0);
  });

  it("S5.4a: auto-pauses offscreen without losing value or replaying elapsed time, preserves user pause, isolates two instances, and ignores post-dispose resume", () => {
    const doc = new MockDomDocument();
    const containerA = doc.createElement("div") as unknown as HTMLDivElement;
    const containerB = doc.createElement("div") as unknown as HTMLDivElement;
    const diagnostics = new Diagnostics();
    const scheduled = new Set<Renderable>();
    const scheduler = {
      request: (task: Renderable) => scheduled.add(task),
      cancel: (task: Renderable) => scheduled.delete(task),
      dispose: () => scheduled.clear(),
    } as unknown as FrameScheduler;

    const flushFrame = (): void => {
      const tasks = [...scheduled];
      scheduled.clear();
      for (const task of tasks) task.renderFrame();
    };

    let clockMs = 1_000;
    const onInputA = vi.fn();
    const onChangeA = vi.fn();
    const onInputB = vi.fn();
    const onChangeB = vi.fn();

    const handleA = createParamControls(containerA, {
      params: [{ name: "a", min: 0, max: 10, value: 0, step: 0.01 }],
      values: [0],
      onInput: onInputA,
      onChange: onChangeA,
      diagnostics,
      scheduler,
      now: () => clockMs,
    });
    const handleB = createParamControls(containerB, {
      params: [{ name: "a", min: 0, max: 10, value: 0, step: 0.01 }],
      values: [0],
      onInput: onInputB,
      onChange: onChangeB,
      diagnostics,
      scheduler,
      now: () => clockMs,
    });

    const playA = (containerA as unknown as MockDomElement).querySelectorAll(".fastviz-param-play")[0]!;
    const playB = (containerB as unknown as MockDomElement).querySelectorAll(".fastviz-param-play")[0]!;

    // Start both instances, then user manually pauses B
    playA.dispatch("click");
    playB.dispatch("click");
    expect(handleA.isPlaying()).toBe(true);
    expect(handleB.isPlaying()).toBe(true);

    // Advance 90ms while visible -> both advance with source="autoplay"
    clockMs += 90;
    flushFrame();
    expect(onInputA).toHaveBeenCalledTimes(1);
    expect(onInputA.mock.calls[0]?.[1]).toBe("autoplay");
    const valueABeforeOffscreen = (onInputA.mock.calls[0]?.[0] as number[])[0]!;
    expect(valueABeforeOffscreen).toBeGreaterThan(0);

    // User explicitly pauses B
    playB.dispatch("click");
    expect(handleB.isPlaying()).toBe(false);
    expect(handleB.isAutoPaused()).toBe(false);

    // Both scroll offscreen -> A auto-pauses (RAF stops!), B remains user-paused
    handleA.pause("auto");
    handleB.pause("auto");
    expect(handleA.isPlaying()).toBe(false);
    expect(handleA.isAutoPaused()).toBe(true);
    expect(handleB.isAutoPaused()).toBe(false);
    expect(scheduled.size).toBe(0);

    // Spend 30 seconds offscreen (exceeds idle release timeout) -> zero frames & zero inputs
    clockMs += 30_000;
    flushFrame();
    expect(onInputA).toHaveBeenCalledTimes(1);
    expect(scheduled.size).toBe(0);

    // Return to viewport -> ONLY A resumes, B stays user-paused!
    handleA.resume("auto");
    handleB.resume("auto");
    expect(handleA.isPlaying()).toBe(true);
    expect(handleB.isPlaying()).toBe(false);
    expect(scheduled.size).toBe(1);

    // Next frame 16ms later: clock baseline was reset so value advances by ~16ms, NOT 30s!
    clockMs += 16;
    flushFrame();
    const valueAAfterResume = (onInputA.mock.calls[1]?.[0] as number[])[0]!;
    expect(valueAAfterResume - valueABeforeOffscreen).toBeGreaterThan(0);
    expect(valueAAfterResume - valueABeforeOffscreen).toBeLessThan(0.15);

    // Value was preserved across pause/resume (range input did not reset)
    const rangeA = (containerA as unknown as MockDomElement).querySelectorAll(".fastviz-param-input")[0]!;
    expect(Number(rangeA.value)).toBeCloseTo(valueAAfterResume, 4);

    // Double dispose is safe and post-dispose resume cannot restart RAF
    handleA.dispose();
    handleA();
    handleA.resume("auto");
    handleA.resume("user");
    expect(handleA.isPlaying()).toBe(false);
    expect(scheduled.size).toBe(0);

    handleB.dispose();
    handleB();
    expect(diagnostics.snapshot().listeners).toBe(0);
  });

  it("S5.4b: stepPlayer distinguishes user vs auto pause, uses ownerWindow timers, prevents offscreen step skips, and keeps a single active timer across hot-reload", () => {
    const diagnostics = new Diagnostics();

    function makeWindowTimers() {
      let nextId = 1;
      const timers = new Map<number, { fn: () => void; delay: number }>();
      const win = {
        setTimeout: (fn: () => void, delay: number) => {
          const id = nextId++;
          timers.set(id, { fn, delay });
          return id;
        },
        clearTimeout: (id: number) => {
          timers.delete(id);
        },
      };
      return {
        win,
        timers,
        fireNext(): { id: number; delay: number } | null {
          const first = timers.entries().next().value;
          if (first === undefined) return null;
          const [id, entry] = first;
          timers.delete(id);
          entry.fn();
          return { id, delay: entry.delay };
        },
      };
    }

    const w1 = makeWindowTimers();
    const w2 = makeWindowTimers();
    const doc1 = new MockDomDocument();
    (doc1 as unknown as { defaultView: unknown; hidden: boolean }).defaultView = w1.win;
    (doc1 as unknown as { hidden: boolean }).hidden = false;
    const doc2 = new MockDomDocument();
    (doc2 as unknown as { defaultView: unknown; hidden: boolean }).defaultView = w2.win;
    (doc2 as unknown as { hidden: boolean }).hidden = false;

    const obsCallbacks = new Map<object, IntersectionObserverCallback>();
    const visibility = new VisibilityManager((win, cb) => {
      obsCallbacks.set(win, cb);
      return {
        observe: vi.fn(),
        unobserve: vi.fn(),
        disconnect: vi.fn(),
        takeRecords: () => [],
      } as unknown as IntersectionObserver;
    }, diagnostics);

    const emitVisibility = (win: object, el: HTMLElement, isIntersecting: boolean): void => {
      const cb = obsCallbacks.get(win);
      cb?.([{ target: el, isIntersecting } as unknown as IntersectionObserverEntry], {} as IntersectionObserver);
    };

    const steps = Array.from({ length: 6 }, (_, i) => ({ title: `Step ${i}` }));
    const parent1 = doc1.createElement("div") as unknown as HTMLElement;
    const parent2 = doc2.createElement("div") as unknown as HTMLElement;
    const changes1: number[] = [];
    const changes2: number[] = [];

    const player1 = createStepPlayer(parent1, {
      steps,
      stepIntervalMs: 900,
      observeElement: parent1,
      visibility,
      diagnostics,
      onStepChange: (idx) => changes1.push(idx),
    });
    const player2 = createStepPlayer(parent2, {
      steps,
      stepIntervalMs: 900,
      observeElement: parent2,
      visibility,
      diagnostics,
      onStepChange: (idx) => changes2.push(idx),
    });

    // Player 1: set speed 2x, play to step index 2 (3 / 6)
    player1.setSpeed(2);
    player1.play();
    expect(w1.timers.size).toBe(1);
    expect(w1.fireNext()?.delay).toBe(450); // step 0 -> 1
    expect(w1.fireNext()?.delay).toBe(450); // step 1 -> 2
    expect(player1.getIndex()).toBe(2);
    expect(w1.timers.size).toBe(1);

    // Capture the active timer callback BEFORE scrolling offscreen to test stale callback protection
    const staleCallbackBeforeHide = [...w1.timers.values()][0]!.fn;

    // Player 2: play then user manually pauses
    player2.play();
    expect(w2.timers.size).toBe(1);
    player2.pause("user");
    expect(player2.isPlaying()).toBe(false);
    expect(player2.isAutoPaused()).toBe(false);
    expect(w2.timers.size).toBe(0);

    // Scroll BOTH offscreen
    emitVisibility(w1.win, parent1, false);
    emitVisibility(w2.win, parent2, false);
    expect(player1.isPlaying()).toBe(false);
    expect(player1.isAutoPaused()).toBe(true);
    expect(player1.getIndex()).toBe(2);
    expect(player1.getSpeed()).toBe(2);
    expect(w1.timers.size).toBe(0);

    // Stale callback firing while offscreen must NOT advance or resurrect playback!
    staleCallbackBeforeHide();
    expect(player1.getIndex()).toBe(2);
    expect(w1.timers.size).toBe(0);

    // Return BOTH to viewport: Player 1 resumes at step 2 with 2x speed (no skip!), Player 2 stays user-paused!
    emitVisibility(w1.win, parent1, true);
    emitVisibility(w2.win, parent2, true);
    expect(player1.isPlaying()).toBe(true);
    expect(player1.getIndex()).toBe(2);
    expect(player1.getSpeed()).toBe(2);
    expect(w1.timers.size).toBe(1);
    expect(player2.isPlaying()).toBe(false);
    expect(w2.timers.size).toBe(0);

    // Next tick advances cleanly from step 2 -> 3 at 450ms (2x)
    expect(w1.fireNext()?.delay).toBe(450);
    expect(player1.getIndex()).toBe(3);

    // Hot-reload simulation: dispose old player1 and mount replacement -> only 1 active timer, old callback inert
    const oldTimerFn = [...w1.timers.values()][0]!.fn;
    player1.dispose();
    player1.dispose();
    expect(w1.timers.size).toBe(0);
    oldTimerFn(); // must NOT resurrect disposed player1!
    expect(player1.getIndex()).toBe(3);

    const reloaded = createStepPlayer(parent1, {
      steps,
      stepIntervalMs: 900,
      observeElement: parent1,
      visibility,
      diagnostics,
      onStepChange: () => undefined,
    });
    reloaded.play();
    expect(w1.timers.size).toBe(1);
    expect(diagnostics.snapshot().timers).toBe(1);

    reloaded.dispose();
    player2.dispose();
    visibility.dispose();
    expect(w1.timers.size).toBe(0);
    expect(w2.timers.size).toBe(0);
    expect(diagnostics.snapshot().timers).toBe(0);
    expect(diagnostics.snapshot().observers).toBe(0);
  });

  it("S5.4b: sandbox param controls isolate two windows for offscreen auto-pause and user pause", () => {
    const doc1 = new MockDomDocument();
    const doc2 = new MockDomDocument();
    const c1 = doc1.createElement("div") as unknown as HTMLDivElement;
    const c2 = doc2.createElement("div") as unknown as HTMLDivElement;
    const scheduled = new Set<Renderable>();
    const scheduler = {
      request: (task: Renderable) => scheduled.add(task),
      cancel: (task: Renderable) => scheduled.delete(task),
      dispose: () => scheduled.clear(),
    } as unknown as FrameScheduler;

    let clock = 500;
    const h1 = createSandboxParamControls(c1, {
      params: [{ type: "number", name: "k", min: 0, max: 10, value: 1, step: 0.1 }],
      values: { k: 1 },
      onInput: vi.fn(),
      onChange: vi.fn(),
      scheduler,
      now: () => clock,
    });
    const h2 = createSandboxParamControls(c2, {
      params: [{ type: "number", name: "k", min: 0, max: 10, value: 1, step: 0.1 }],
      values: { k: 1 },
      onInput: vi.fn(),
      onChange: vi.fn(),
      scheduler,
      now: () => clock,
    });

    (c1 as unknown as MockDomElement).querySelectorAll(".fastviz-param-play")[0]?.dispatch("click");
    (c2 as unknown as MockDomElement).querySelectorAll(".fastviz-param-play")[0]?.dispatch("click");
    expect(scheduled.size).toBe(2);

    // User pauses window 2; window 1 auto-pauses offscreen
    h2.pause("user");
    h1.pause("auto");
    expect(scheduled.size).toBe(0);

    clock += 20_000;
    h1.resume("auto");
    h2.resume("auto");
    expect(h1.isPlaying()).toBe(true);
    expect(h2.isPlaying()).toBe(false);
    expect(scheduled.size).toBe(1);

    h1.dispose();
    h2.dispose();
    expect(scheduled.size).toBe(0);
  });
});
