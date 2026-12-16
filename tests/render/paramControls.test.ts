import { describe, expect, it, vi } from "vitest";
import { Diagnostics } from "../../src/core/runtime/diagnostics";
import type { FrameScheduler, Renderable } from "../../src/core/runtime/frameScheduler";
import { createPlotContainer, updateReadoutBar } from "../../src/render/ui/container";
import { createParamControls, createSandboxParamControls } from "../../src/render/ui/paramControls";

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

    const rootChildren = (elements.root as unknown as MockDomElement).children;
    expect(rootChildren[1]).toBe(elements.stage);
    expect(rootChildren[2]).toBe(elements.readoutBar);
    expect(rootChildren[3]).toBe(elements.params);
    expect(elements.readoutBar.hidden).toBe(true);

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
});
