import { describe, expect, it } from "vitest";
import { parsePlot2D } from "../../src/core/config/plot2dConfig";
import { Diagnostics } from "../../src/core/runtime/diagnostics";
import type { FrameScheduler, Renderable } from "../../src/core/runtime/frameScheduler";
import {
  automaticPlot2DXRange,
  automaticPlot2DYRange,
  samplePlot2D,
  samplePlot2DExtras,
  type Plot2DModel,
} from "../../src/core/runtime/plotModel";
import { Plot2DView } from "../../src/render/svg/plot2dView";

class MockClassList {
  private readonly items = new Set<string>();
  add(...tokens: string[]): void {
    for (const t of tokens) this.items.add(t);
  }
  remove(...tokens: string[]): void {
    for (const t of tokens) this.items.delete(t);
  }
  toggle(token: string, force?: boolean): boolean {
    if (force === true) {
      this.items.add(token);
      return true;
    }
    if (force === false) {
      this.items.delete(token);
      return false;
    }
    if (this.items.has(token)) {
      this.items.delete(token);
      return false;
    }
    this.items.add(token);
    return true;
  }
  contains(token: string): boolean {
    return this.items.has(token);
  }
}

class MockElement {
  readonly tagName: string;
  readonly ownerDocument: MockDocument;
  readonly classList = new MockClassList();
  readonly attributes = new Map<string, string>();
  readonly dataset: Record<string, string> = {};
  readonly style: Record<string, unknown> = {
    setProperty: (k: string, v: string) => {
      this.style[k] = v;
    },
  };
  readonly listeners = new Map<string, Set<EventListener>>();
  children: MockElement[] = [];
  parent: MockElement | null = null;
  hidden = false;
  textContent: string | null = "";
  type = "";
  title = "";
  value = "";
  tabIndex = -1;
  clientWidth = 640;
  clientHeight = 320;
  private _className = "";

  constructor(tagName: string, ownerDocument: MockDocument) {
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
    if (name === "class") {
      this.className = String(value);
    }
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  append(...nodes: MockElement[]): void {
    for (const node of nodes) {
      if (node.parent !== null) node.remove();
      node.parent = this;
      this.children.push(node);
    }
  }

  replaceChildren(...nodes: MockElement[]): void {
    for (const child of this.children) child.parent = null;
    this.children = [];
    this.append(...nodes);
  }

  createEl(tag: string, o?: DomElementInfo | string, cb?: (el: MockElement) => void): MockElement {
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

  createDiv(o?: DomElementInfo | string, cb?: (el: MockElement) => void): MockElement {
    return this.createEl("div", o, cb);
  }

  createSpan(o?: DomElementInfo | string, cb?: (el: MockElement) => void): MockElement {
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

  querySelector(selector: string): MockElement | null {
    const classMatch = selector.startsWith(".") ? selector.slice(1) : null;
    for (const child of this.children) {
      if (classMatch !== null && child.classList.contains(classMatch)) return child;
      if (classMatch === null && child.tagName === selector) return child;
      const nested = child.querySelector(selector);
      if (nested !== null) return nested;
    }
    return null;
  }

  querySelectorAll(selector: string): MockElement[] {
    const out: MockElement[] = [];
    const classMatch = selector.startsWith(".") ? selector.slice(1) : null;
    for (const child of this.children) {
      if (classMatch !== null && child.classList.contains(classMatch)) out.push(child);
      else if (classMatch === null && child.tagName === selector) out.push(child);
      out.push(...child.querySelectorAll(selector));
    }
    return out;
  }

  getBoundingClientRect(): DOMRect {
    return { left: 0, top: 0, right: this.clientWidth, bottom: this.clientHeight, width: this.clientWidth, height: this.clientHeight } as DOMRect;
  }
}

class MockDocument {
  defaultView = null;
  activeElement: MockElement | null = null;

  createElement(tag: string): MockElement {
    return new MockElement(tag, this);
  }

  createElementNS(_ns: string, tag: string): MockElement {
    return new MockElement(tag, this);
  }
}

function createManualScheduler(): { scheduler: FrameScheduler; flush(): void } {
  const queue = new Set<Renderable>();
  return {
    scheduler: {
      request(task: Renderable) {
        queue.add(task);
      },
      cancel(task: Renderable) {
        queue.delete(task);
      },
      dispose() {
        queue.clear();
      },
    } as unknown as FrameScheduler,
    flush() {
      const tasks = [...queue];
      queue.clear();
      for (const t of tasks) t.renderFrame();
    },
  };
}

describe("Plot2DView vectors and points rendering", () => {
  it("renders SVG vectors and points and re-samples extras on parameter updates", () => {
    const compiled = parsePlot2D("vectors: ...", () => ({
      vectors: [
        { x: 0, y: 0, dx: "a", dy: 2, color: "sky", width: 3, dashed: true, label: "v" },
        { x: 0, y: 0, dx: 0, dy: 0, label: "zero" },
      ],
      points: [
        { x: "a", y: 2, color: "rose", size: 6, label: "P" },
      ],
      params: { a: [0, 5, 2] },
    }));

    const paramValues = compiled.spec.params.map((p) => p.value);
    const extras = samplePlot2DExtras(compiled, paramValues);
    const xView = automaticPlot2DXRange([], extras.vectors, extras.points);
    const yView = automaticPlot2DYRange([], extras.vectors, extras.points);
    const model: Plot2DModel = {
      kind: "plot",
      key: "test::1",
      sourceHash: "abc",
      compiled,
      paramValues,
      styleOverride: null,
      hiddenCurves: new Set(),
      xView,
      yView,
      initialView: { x: { ...xView }, y: { ...yView } },
      data: samplePlot2D(compiled, paramValues, xView, yView),
      vectorsData: extras.vectors,
      pointsData: extras.points,
    };

    const doc = new MockDocument();
    const root = doc.createElement("div") as unknown as HTMLDivElement;
    const stage = doc.createElement("div") as unknown as HTMLDivElement;
    const staticLayer = doc.createElement("div") as unknown as HTMLDivElement;
    const diagnostics = new Diagnostics();
    const { scheduler, flush } = createManualScheduler();

    const view = new Plot2DView({
      model,
      root,
      stage,
      staticLayer,
      scheduler,
      clipId: "clip-1",
      diagnostics,
    });

    const staticMock = staticLayer as unknown as MockElement;
    const shafts = staticMock.querySelectorAll(".fastviz-vector-shaft");
    const heads = staticMock.querySelectorAll(".fastviz-vector-head");
    const vecLabels = staticMock.querySelectorAll(".fastviz-vector-label");
    const halos = staticMock.querySelectorAll(".fastviz-point-halo");
    const dots = staticMock.querySelectorAll(".fastviz-point-dot");
    const ptLabels = staticMock.querySelectorAll(".fastviz-point-label");

    expect(shafts).toHaveLength(1);
    expect(shafts[0]?.getAttribute("stroke")).toBe("#0ea5e9");
    expect(shafts[0]?.getAttribute("stroke-dasharray")).toBe("5 4");
    expect(heads).toHaveLength(1);
    expect(heads[0]?.getAttribute("fill")).toBe("#0ea5e9");
    expect(vecLabels[0]?.textContent).toBe("v");

    expect(halos).toHaveLength(1);
    expect(dots).toHaveLength(1);
    expect(dots[0]?.getAttribute("fill")).toBe("#f43f5e");
    expect(dots[0]?.getAttribute("r")).toBe("6.00");
    expect(ptLabels[0]?.textContent).toBe("P");

    const initialTipX = Number(dots[0]?.getAttribute("cx"));
    view.setParamValues([4]);
    flush();

    const updatedDots = staticMock.querySelectorAll(".fastviz-point-dot");
    const updatedTipX = Number(updatedDots[0]?.getAttribute("cx"));
    expect(model.pointsData[0]).toEqual({ x: 4, y: 2, valid: true });
    expect(model.vectorsData[0]).toEqual({ x: 0, y: 0, dx: 4, dy: 2, valid: true });
    expect(updatedTipX).toBeGreaterThan(initialTipX);

    view.dispose();
    expect(diagnostics.snapshot().listeners).toBe(0);
    expect(diagnostics.snapshot().timers).toBe(0);
  });
});
