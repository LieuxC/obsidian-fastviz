import { describe, expect, it } from "vitest";
import { parsePlot2D } from "../../src/core/config/plot2dConfig";
import { Diagnostics } from "../../src/core/runtime/diagnostics";
import type { FrameScheduler, Renderable } from "../../src/core/runtime/frameScheduler";
import {
  automaticPlot2DXRange,
  automaticPlot2DYRange,
  samplePlot2D,
  samplePlot2DExtras,
  samplePlot2DFills,
  samplePlot2DRiemann,
  samplePlot2DVectorField,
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
      fillsData: samplePlot2DFills(compiled, paramValues, xView),
      riemannData: samplePlot2DRiemann(compiled, paramValues),
      vectorFieldData: samplePlot2DVectorField(compiled, paramValues, xView, yView, []),
      userSeeds: [],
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

  it("renders custom curve appearance, polarGrid, fill, riemann readout, and Shift+Click vectorField seeds", () => {
    const compiled = parsePlot2D("y: ...", () => ({
      y: [
        { expr: "sin(x)", color: "rose", dashed: true, width: 3.5, opacity: 0.75, label: "基波" },
      ],
      polarGrid: true,
      fill: { y1: 0, domain: [0, "b"], color: "sky", opacity: 0.3, where: "y1>=y2" },
      riemann: { expr: "sin(x)", domain: [0, "b"], n: "N", method: "midpoint", color: "emerald", opacity: 0.25 },
      vectorField: { dx: "-y", dy: "x", density: 8, streamlines: false },
      x: [-3, 3],
      yRange: [-3, 3],
      params: { b: [1, 3.14159265, 3.14159265], N: { min: 4, max: 32, value: 8, step: 1 } },
    }));

    const paramValues = compiled.spec.params.map((p) => p.value);
    const xView = { ...compiled.spec.x };
    const yView = { ...compiled.spec.y! };
    const model: Plot2DModel = {
      kind: "plot",
      key: "test::adv",
      sourceHash: "def",
      compiled,
      paramValues,
      styleOverride: null,
      hiddenCurves: new Set(),
      xView,
      yView,
      initialView: { x: { ...xView }, y: { ...yView } },
      data: samplePlot2D(compiled, paramValues, xView, yView),
      vectorsData: [],
      pointsData: [],
      fillsData: samplePlot2DFills(compiled, paramValues, xView),
      riemannData: samplePlot2DRiemann(compiled, paramValues),
      vectorFieldData: samplePlot2DVectorField(compiled, paramValues, xView, yView, []),
      userSeeds: [],
    };

    const doc = new MockDocument();
    const root = doc.createElement("div") as unknown as HTMLDivElement;
    const stage = doc.createElement("div") as unknown as HTMLDivElement;
    const staticLayer = doc.createElement("div") as unknown as HTMLDivElement;
    const readoutBar = doc.createElement("div") as unknown as HTMLDivElement;
    const diagnostics = new Diagnostics();
    const { scheduler, flush } = createManualScheduler();

    const view = new Plot2DView({
      model,
      root,
      stage,
      staticLayer,
      readoutBar,
      scheduler,
      clipId: "clip-adv",
      diagnostics,
    });

    const staticMock = staticLayer as unknown as MockElement;
    const stageMock = stage as unknown as MockElement;
    const readoutMock = readoutBar as unknown as MockElement;

    // Custom curve appearance & legend label
    const curvePaths = staticMock.querySelectorAll(".fastviz-curve");
    expect(curvePaths).toHaveLength(1);
    expect(curvePaths[0]?.getAttribute("stroke")).toBe("#f43f5e");
    expect(curvePaths[0]?.getAttribute("stroke-dasharray")).toBe("6 4");
    expect(curvePaths[0]?.getAttribute("stroke-width")).toBe("3.50");
    expect(curvePaths[0]?.getAttribute("opacity")).toBe("0.75");
    const legendText = stageMock.querySelector(".fastviz-legend-text");
    expect(legendText?.textContent).toBe("基波");

    // Polar grid rings and 30-degree rays
    expect(staticMock.querySelectorAll(".fastviz-polar-ring").length).toBeGreaterThan(0);
    expect(staticMock.querySelectorAll(".fastviz-polar-ray")).toHaveLength(12);

    // Fill polygons & Riemann cells
    expect(staticMock.querySelectorAll(".fastviz-fill").length).toBeGreaterThan(0);
    expect(staticMock.querySelectorAll(".fastviz-riemann-cell")).toHaveLength(8);

    // Readout bar displays S_n, ∫f(x)dx, and |误差|
    const labels = readoutMock.querySelectorAll(".fastviz-readout-label").map((el) => el.textContent);
    expect(labels).toEqual(["S_n", "∫f(x)dx", "|误差|"]);

    // Vector field arrows present, no user streamlines yet
    expect(staticMock.querySelectorAll(".fastviz-vf-arrow").length).toBeGreaterThan(0);
    expect(staticMock.querySelectorAll(".fastviz-streamline-seed")).toHaveLength(0);

    // Shift+Click drops an interactive seed and traces its RK4 streamline
    const pointerDownListeners = [...(stageMock.listeners.get("pointerdown") ?? [])];
    for (const listener of pointerDownListeners) {
      listener({
        button: 0,
        shiftKey: true,
        pointerId: 1,
        clientX: 400,
        clientY: 160,
      } as unknown as Event);
    }
    flush();

    expect(model.userSeeds).toHaveLength(1);
    expect(staticMock.querySelectorAll(".fastviz-streamline-user")).toHaveLength(1);
    expect(staticMock.querySelectorAll(".fastviz-streamline-seed")).toHaveLength(1);

    // resetView clears userSeeds
    view.resetView();
    flush();
    expect(model.userSeeds).toHaveLength(0);
    expect(staticMock.querySelectorAll(".fastviz-streamline-seed")).toHaveLength(0);

    // Param change updates Riemann cells & readout bar
    view.setParamValues([Math.PI, 16]);
    flush();
    expect(staticMock.querySelectorAll(".fastviz-riemann-cell")).toHaveLength(16);

    view.dispose();
    expect(diagnostics.snapshot().listeners).toBe(0);
  });

  it("S2.2a: shows non-blocking hint for ambiguous numeric fill bound without blocking fill render or mutating spec", () => {
    const compiled = parsePlot2D("y: x\nfill:\n  y1: x^2\n  y2: 0", () => ({
      y: "x",
      fill: { y1: "x^2", y2: 0 },
    }));
    const paramValues: number[] = [];
    const xView = { ...compiled.spec.x };
    const data = samplePlot2D(compiled, paramValues, xView, null);
    const fillsData = samplePlot2DFills(compiled, paramValues, xView);
    const yView = automaticPlot2DYRange(data, [], [], fillsData);
    const model: Plot2DModel = {
      kind: "plot",
      key: "test::fill-warn",
      sourceHash: "warn",
      compiled,
      paramValues,
      styleOverride: null,
      hiddenCurves: new Set(),
      xView,
      yView,
      initialView: { x: { ...xView }, y: { ...yView } },
      data,
      vectorsData: [],
      pointsData: [],
      fillsData,
      riemannData: null,
      vectorFieldData: null,
      userSeeds: [],
    };
    const { scheduler, flush } = createManualScheduler();
    const diagnostics = new Diagnostics();
    const doc = new MockDocument();
    const rootMock = doc.createElement("div");
    const stageMock = doc.createElement("div");
    const staticMock = doc.createElement("div");
    const hintMock = doc.createElement("div");
    hintMock.className = "fastviz-hint";
    stageMock.append(staticMock, hintMock);
    rootMock.append(stageMock);

    const view = new Plot2DView({
      root: rootMock as unknown as HTMLDivElement,
      stage: stageMock as unknown as HTMLDivElement,
      staticLayer: staticMock as unknown as HTMLDivElement,
      model,
      scheduler,
      diagnostics,
      clipId: "clip-fill-warn",
    });
    flush();

    expect(staticMock.querySelectorAll(".fastviz-fill").length).toBeGreaterThan(0);
    expect(hintMock.hidden).toBe(false);
    expect(hintMock.textContent).toContain("fill[0].y2");
    expect(hintMock.textContent).toContain("\"0\"");
    // Original spec is never mutated
    expect(model.compiled.spec.fills?.[0]?.y2).toBe(0);

    view.dispose();
    expect(diagnostics.snapshot().listeners).toBe(0);
    expect(diagnostics.snapshot().timers).toBe(0);
  });

  it("S2.2b: hides fill when either explicit {curve} bound is hidden via legend", () => {
    const compiled = parsePlot2D("y: [x, x^2]\nfill:\n  y1: { curve: 0 }\n  y2: { curve: 1 }", () => ({
      y: ["x", "x^2"],
      fill: { y1: { curve: 0 }, y2: { curve: 1 } },
    }));
    const paramValues: number[] = [];
    const xView = { ...compiled.spec.x };
    const data = samplePlot2D(compiled, paramValues, xView, null);
    const fillsData = samplePlot2DFills(compiled, paramValues, xView);
    const yView = automaticPlot2DYRange(data, [], [], fillsData);
    const model: Plot2DModel = {
      kind: "plot",
      key: "test::fill-hide",
      sourceHash: "hide",
      compiled,
      paramValues,
      styleOverride: null,
      hiddenCurves: new Set(),
      xView,
      yView,
      initialView: { x: { ...xView }, y: { ...yView } },
      data,
      vectorsData: [],
      pointsData: [],
      fillsData,
      riemannData: null,
      vectorFieldData: null,
      userSeeds: [],
    };
    const { scheduler, flush } = createManualScheduler();
    const diagnostics = new Diagnostics();
    const doc = new MockDocument();
    const rootMock = doc.createElement("div");
    const stageMock = doc.createElement("div");
    const staticMock = doc.createElement("div");
    stageMock.append(staticMock);
    rootMock.append(stageMock);

    const view = new Plot2DView({
      root: rootMock as unknown as HTMLDivElement,
      stage: stageMock as unknown as HTMLDivElement,
      staticLayer: staticMock as unknown as HTMLDivElement,
      model,
      scheduler,
      diagnostics,
      clipId: "clip-fill-hide",
    });
    flush();

    expect(staticMock.querySelectorAll(".fastviz-fill").length).toBeGreaterThan(0);

    // Hide referenced curve 1 -> fill should hide consistently
    model.hiddenCurves.add(1);
    view.setParamValues([]);
    flush();
    expect(staticMock.querySelectorAll(".fastviz-fill")).toHaveLength(0);

    view.dispose();
    expect(diagnostics.snapshot().listeners).toBe(0);
  });
});
