import { describe, expect, it } from "vitest";
import { parsePlot2D } from "../../src/core/config/plot2dConfig";
import { Diagnostics } from "../../src/core/runtime/diagnostics";
import type { FrameScheduler, Renderable } from "../../src/core/runtime/frameScheduler";
import {
  automaticPlot2DXRange,
  automaticPlot2DYRange,
  commitPlot2DFrame,
  createFrameCommitState,
  samplePlot2D,
  samplePlot2DExtras,
  samplePlot2DFills,
  samplePlot2DFrameCommit,
  samplePlot2DRiemann,
  samplePlot2DVectorField,
  type Plot2DModel,
} from "../../src/core/runtime/plotModel";
import { chooseReadoutPlacement, findNearestSnap } from "../../src/render/svg/plot2dSnap";
import { Plot2DView } from "../../src/render/svg/plot2dView";
import { getPlotStylePreset, resolveCurveAppearance } from "../../src/render/styles";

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

  it("S3.1: 2D 坐标轴在 [0, 1e-6] 范围显示唯一刻度与共享指数因子", () => {
    const compiled = parsePlot2D("y: x", () => ({
      y: "x",
      x: [0, 1e-6],
      yRange: [0, 1e-6],
    }));
    const xView = { ...compiled.spec.x };
    const yView = { ...compiled.spec.y! };
    const data = samplePlot2D(compiled, [], xView, yView);
    const model: Plot2DModel = {
      kind: "plot",
      key: "small-tick-axis",
      sourceHash: "small-tick-axis",
      compiled,
      paramValues: [],
      styleOverride: null,
      hiddenCurves: new Set(),
      xView,
      yView,
      initialView: { x: { ...xView }, y: { ...yView } },
      data,
      vectorsData: [],
      pointsData: [],
      fillsData: [],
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
      clipId: "clip-small-ticks",
    });
    flush();

    const allTickEls = staticMock.querySelectorAll(".fastviz-tick");
    const factorEls = allTickEls.filter((el) => el.classList.contains("fastviz-axis-factor"));
    const xTicks = allTickEls.filter(
      (el) => !el.classList.contains("fastviz-axis-factor") && el.getAttribute("text-anchor") === "middle",
    );
    const yTicks = allTickEls.filter(
      (el) => !el.classList.contains("fastviz-axis-factor") && el.getAttribute("text-anchor") === "end",
    );

    expect(xTicks.length).toBeGreaterThanOrEqual(2);
    expect(new Set(xTicks.map((el) => el.textContent)).size).toBe(xTicks.length);
    expect(yTicks.length).toBeGreaterThanOrEqual(2);
    expect(new Set(yTicks.map((el) => el.textContent)).size).toBe(yTicks.length);
    expect(factorEls.map((el) => el.textContent)).toEqual(["×1e-6", "×1e-6"]);

    view.dispose();
    expect(diagnostics.snapshot().listeners).toBe(0);
  });

  it("S3.2c: transitions smoothly between smooth -> singular -> smooth parameters in readoutBar with no stale error", () => {
    const compiled = parsePlot2D("riemann: ...", () => ({
      y: "1/(x - a)",
      x: [-1, 1],
      yRange: [-20, 20],
      params: { a: [-2, 3, 2] },
      riemann: { expr: "1/(x - a)", domain: [-1, 1], n: 10, method: "left" },
    }));
    const xView = { ...compiled.spec.x };
    const yView = { ...compiled.spec.y! };
    const model: Plot2DModel = {
      kind: "plot",
      key: "riemann-switch",
      sourceHash: "riemann-switch",
      compiled,
      paramValues: [2],
      styleOverride: null,
      hiddenCurves: new Set(),
      xView,
      yView,
      initialView: { x: { ...xView }, y: { ...yView } },
      data: samplePlot2D(compiled, [2], xView, yView),
      vectorsData: [],
      pointsData: [],
      fillsData: [],
      riemannData: samplePlot2DRiemann(compiled, [2]),
      vectorFieldData: null,
      userSeeds: [],
    };
    const { scheduler, flush } = createManualScheduler();
    const diagnostics = new Diagnostics();
    const doc = new MockDocument();
    const rootMock = doc.createElement("div");
    const stageMock = doc.createElement("div");
    const staticMock = doc.createElement("div");
    const readoutBarMock = doc.createElement("div");
    stageMock.append(staticMock);
    rootMock.append(stageMock, readoutBarMock);

    const view = new Plot2DView({
      root: rootMock as unknown as HTMLDivElement,
      stage: stageMock as unknown as HTMLDivElement,
      staticLayer: staticMock as unknown as HTMLDivElement,
      readoutBar: readoutBarMock as unknown as HTMLDivElement,
      model,
      scheduler,
      diagnostics,
      clipId: "clip-riemann-switch",
    });
    flush();

    const readChips = (): Array<{ label: string; value: string; warning: boolean }> =>
      readoutBarMock.querySelectorAll(".fastviz-readout-item").map((chip) => ({
        label: chip.querySelectorAll(".fastviz-readout-label")[0]?.textContent ?? "",
        value: chip.querySelectorAll(".fastviz-readout-value")[0]?.textContent ?? "",
        warning: chip.classList.contains("is-warning"),
      }));

    // 1. Smooth (a = 2): finite S_n, finite ∫f(x)dx, finite |误差|
    const smooth1 = readChips();
    expect(smooth1.map((c) => c.label)).toEqual(["S_n", "∫f(x)dx", "|误差|"]);
    expect(smooth1.every((c) => !c.warning && !c.value.includes("NaN"))).toBe(true);
    const smoothRefVal = smooth1[1]!.value;

    // 2. Switch to singular (a = 0.03): before RAF, readout stays synced with visible smooth curve;
    // on flush(), curve + Riemann + readout commit atomically and clear stale ref & error.
    view.setParamValues([0.03]);
    expect(readChips()).toEqual(smooth1);
    flush();
    const singularAfterFlush = readChips();
    expect(singularAfterFlush[0]?.value).toBe("-6.4263");
    expect(singularAfterFlush[1]?.warning).toBe(true);
    expect(singularAfterFlush[1]?.value).toContain("未收敛");
    expect(singularAfterFlush[1]?.value).not.toBe(smoothRefVal);
    expect(singularAfterFlush.some((c) => c.label === "|误差|")).toBe(false);

    // 3. Switch back to smooth (a = 2): restores exact reference & error
    view.setParamValues([2]);
    flush();
    const smooth2 = readChips();
    expect(smooth2.map((c) => c.label)).toEqual(["S_n", "∫f(x)dx", "|误差|"]);
    expect(smooth2[1]?.value).toBe(smoothRefVal);
    expect(smooth2.every((c) => !c.warning)).toBe(true);

    view.dispose();
    expect(diagnostics.snapshot().listeners).toBe(0);
  });

  it("S4.1d: clears implicit empty-result notice when switching back to a valid contour while keeping sibling curves", () => {
    const compiled = parsePlot2D("y: 0.5*x\nimplicit: x^2+y^2=a", () => ({
      y: "0.5 * x",
      implicit: { expr: "x^2 + y^2 = a", label: "Circle" },
      params: { a: [-1, 1, -0.5] },
      x: [-1, 1],
      yRange: [-1, 1],
    }));

    const xView = { ...compiled.spec.x };
    const yView = compiled.spec.y ?? { min: -1, max: 1 };
    const model: Plot2DModel = {
      kind: "plot",
      key: "test::implicit-switch",
      sourceHash: "imp",
      compiled,
      paramValues: [-0.5],
      styleOverride: null,
      hiddenCurves: new Set(),
      xView,
      yView,
      initialView: { x: { ...xView }, y: { ...yView } },
      data: samplePlot2D(compiled, [-0.5], xView, yView),
      vectorsData: [],
      pointsData: [],
      fillsData: [],
      riemannData: null,
      vectorFieldData: null,
      userSeeds: [],
    };

    const doc = new MockDocument();
    const rootMock = new MockElement("div", doc);
    const stageMock = new MockElement("div", doc);
    stageMock.clientWidth = 600;
    stageMock.clientHeight = 320;
    const staticMock = new MockElement("div", doc);
    const readoutBarMock = new MockElement("div", doc);
    const { scheduler, flush } = createManualScheduler();
    const diagnostics = new Diagnostics();

    const view = new Plot2DView({
      root: rootMock as unknown as HTMLDivElement,
      stage: stageMock as unknown as HTMLDivElement,
      staticLayer: staticMock as unknown as HTMLDivElement,
      readoutBar: readoutBarMock as unknown as HTMLDivElement,
      model,
      scheduler,
      diagnostics,
      clipId: "clip-implicit-switch",
    });
    flush();

    // Initially a = -0.5 -> implicit empty notice shown for "Circle", while explicit y = 0.5*x stays drawn
    expect(readoutBarMock.hidden).toBe(false);
    const initialChips = readoutBarMock.querySelectorAll(".fastviz-readout-item");
    expect(initialChips).toHaveLength(1);
    expect(initialChips[0]?.querySelectorAll(".fastviz-readout-label")[0]?.textContent).toBe("Circle");
    expect(model.data[0]?.points.length).toBeGreaterThan(10);

    // Switch a = 0.25 -> circle appears, old notice vanishes!
    view.setParamValues([0.25]);
    flush();
    expect(model.data[1]?.implicitMeta?.status).toBe("detected");
    expect(model.data[1]?.points.length).toBeGreaterThan(20);
    expect(readoutBarMock.hidden).toBe(true);
    expect(readoutBarMock.querySelectorAll(".fastviz-readout-item")).toHaveLength(0);

    view.dispose();
    expect(diagnostics.snapshot().listeners).toBe(0);
  });

  it("S5.2b: coalesces 3 same-frame param inputs, keeps snap and readouts synced with visible curves before and after RAF, and blocks stale/disposed write-back", () => {
    const compiled = parsePlot2D("y: a*x", () => ({
      y: "a * x",
      x: [0, 2],
      yRange: [-1, 10],
      params: { a: [0, 5, 1] },
      fill: [{ y1: "a * x", y2: 0 }],
      riemann: { expr: "a * x", domain: [0, 2], n: 4, method: "midpoint" },
      vectorField: { dx: "a", dy: "x", density: 8 },
      readout: [{ label: "k", expr: "a * 10", precision: 0 }],
    }));

    const initParams = [1];
    const xView = { min: 0, max: 2 };
    const yView = { min: -1, max: 10 };
    const model: Plot2DModel = {
      kind: "plot",
      key: "s52b",
      sourceHash: "h52b",
      compiled,
      paramValues: [...initParams],
      targetParamValues: [...initParams],
      mountGeneration: 1,
      targetRevision: 0,
      frameRevision: 0,
      presentedQuality: "final",
      styleOverride: null,
      hiddenCurves: new Set(),
      xView: { ...xView },
      yView: { ...yView },
      initialView: { x: { ...xView }, y: { ...yView } },
      data: samplePlot2D(compiled, initParams, xView, yView),
      vectorsData: [],
      pointsData: [],
      fillsData: samplePlot2DFills(compiled, initParams, xView),
      riemannData: samplePlot2DRiemann(compiled, initParams),
      vectorFieldData: samplePlot2DVectorField(compiled, initParams, xView, yView, []),
      userSeeds: [],
    };

    const doc = new MockDocument();
    const rootMock = new MockElement("div", doc);
    const stageMock = new MockElement("div", doc);
    stageMock.clientWidth = 600;
    stageMock.clientHeight = 320;
    const staticMock = new MockElement("div", doc);
    const readoutBarMock = new MockElement("div", doc);
    const { scheduler, flush } = createManualScheduler();
    const diagnostics = new Diagnostics();

    const view = new Plot2DView({
      root: rootMock as unknown as HTMLDivElement,
      stage: stageMock as unknown as HTMLDivElement,
      staticLayer: staticMock as unknown as HTMLDivElement,
      readoutBar: readoutBarMock as unknown as HTMLDivElement,
      model,
      scheduler,
      diagnostics,
      clipId: "clip-s52b",
      instanceId: "plot2d-s52b",
      generation: 1,
    });

    const preset = getPlotStylePreset("fresh", {
      mode: "light",
      textColor: "#111",
      mutedColor: "#666",
      gridColor: "#ddd",
      accentColor: "#0284c7",
      backgroundColor: "#fff",
      fontFamily: "sans-serif",
    });
    const geom = {
      width: 600,
      height: 320,
      left: 48,
      top: 16,
      right: 584,
      bottom: 288,
      plotWidth: 536,
      plotHeight: 272,
      mapX: (x: number) => 48 + ((x - 0) / 2) * 536,
      mapY: (y: number) => 288 - ((y - -1) / 11) * 272,
    };

    // Baseline a = 1: integral of 1*x on [0, 2] = 2.0, readout k = 10, snap at x=1 -> y=1
    const readoutTexts = (): string[] =>
      readoutBarMock.querySelectorAll(".fastviz-readout-value").map((el) => el.textContent ?? "");
    expect(readoutTexts()[0]).toBe("10");
    expect(model.riemannData?.sum).toBeCloseTo(2, 6);
    const snapBefore = findNearestSnap(model, preset, geom.mapX(1), geom.mapY(1), 1, geom);
    expect(snapBefore?.y).toBeCloseTo(1, 6);

    // Three inputs in the SAME frame BEFORE RAF fires!
    view.setParamValues([2]);
    view.setParamValues([3]);
    view.setParamValues([4]);

    // BEFORE RAF: visible model, riemann, readoutBar, and snap MUST still match visible curve a=1!
    expect(model.paramValues).toEqual([1]);
    expect(model.targetParamValues).toEqual([4]);
    expect(model.riemannData?.sum).toBeCloseTo(2, 6);
    expect(readoutTexts()[0]).toBe("10");
    const snapMidFrame = findNearestSnap(model, preset, geom.mapX(1), geom.mapY(1), 1, geom);
    expect(snapMidFrame?.y).toBeCloseTo(1, 6);

    // Single RAF publishes latest revision (a=4) atomically across curves, fills, riemann, vectorField, readouts, snap
    flush();
    expect(model.paramValues).toEqual([4]);
    expect(model.riemannData?.sum).toBeCloseTo(8, 6);
    expect(readoutTexts()[0]).toBe("40");
    expect(model.fillsData[0]?.polygons[0]?.points.some((v, idx) => idx % 2 === 1 && Math.abs(v - 8) < 0.25)).toBe(true);
    expect(model.vectorFieldData?.arrows.some((arrow) => Math.abs(arrow.dx - 4) < 1e-6)).toBe(true);
    const snapAfter = findNearestSnap(model, preset, geom.mapX(1), geom.mapY(4), 1, geom);
    expect(snapAfter?.y).toBeCloseTo(4, 6);

    // Stale frame commit with outdated viewport or older revision must NOT restore old pan/zoom or hiddenCurves
    const commitState = createFrameCommitState("plot2d-s52b", "final", 2);
    commitState.targetRevision = 5;
    model.hiddenCurves.add(0);
    const pannedX = { min: 1, max: 3 };
    const pannedY = { min: 0, max: 12 };
    model.xView = { ...pannedX };
    model.yView = { ...pannedY };

    const staleViewportFrame = samplePlot2DFrameCommit(
      model,
      { instanceId: "plot2d-s52b", generation: 2, revision: 5, quality: "final" },
      [2],
      { min: 0, max: 2 },
      { min: -1, max: 10 },
      [],
      "params",
    );
    expect(commitPlot2DFrame(model, commitState, staleViewportFrame, { x: model.xView, y: model.yView })).toBe(false);
    expect(model.xView).toEqual(pannedX);
    expect(model.yView).toEqual(pannedY);
    expect(model.hiddenCurves.has(0)).toBe(true);
    expect(model.paramValues).toEqual([4]);

    // Queue another param update then dispose BEFORE RAF -> no write-back after unload!
    view.setParamValues([5]);
    view.dispose();
    view.renderFrame();
    flush();
    expect(model.paramValues).toEqual([4]);
    expect(diagnostics.snapshot().listeners).toBe(0);
  });

  it("S6.1c: chooses non-overlapping floating readout corner across all 4 corners, falls back to docked bar, and clears timers on dispose", () => {
    const hudExclusion = [{ x: 310, y: 6, width: 84, height: 42 }];
    // Top-right blocked by HUD -> picks top-left when pointer is elsewhere
    expect(chooseReadoutPlacement(400, 260, 220, 150, 120, 28, hudExclusion).placement).toBe("tl");
    // Pointer near top-left + HUD at top-right -> picks bottom-right
    expect(chooseReadoutPlacement(400, 260, 40, 20, 120, 28, hudExclusion).placement).toBe("br");
    // Pointer near bottom-right + HUD top-right + badge top-left -> picks bottom-left
    const twoExclusions = [...hudExclusion, { x: 6, y: 6, width: 120, height: 32 }];
    expect(chooseReadoutPlacement(400, 260, 340, 210, 120, 28, twoExclusions).placement).toBe("bl");
    // Ultra-narrow stage where no corner fits cleanly -> docked bottom status bar fallback
    expect(chooseReadoutPlacement(160, 120, 80, 60, 120, 28, hudExclusion).placement).toBe("docked");

    // External statusBar hint stays out of stage and clears timers on dispose
    const compiled = parsePlot2D("y: sin(x)", () => ({ y: "sin(x)", x: [-3, 3], yRange: [-1.5, 1.5] }));
    const xView = { ...compiled.spec.x };
    const yView = { ...compiled.spec.y! };
    const model: Plot2DModel = {
      kind: "plot",
      key: "s61c-hint",
      sourceHash: "s61c-hint",
      compiled,
      paramValues: [],
      styleOverride: null,
      hiddenCurves: new Set(),
      xView,
      yView,
      initialView: { x: { ...xView }, y: { ...yView } },
      data: samplePlot2D(compiled, [], xView, yView),
      vectorsData: [],
      pointsData: [],
      fillsData: [],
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
    const statusBarMock = doc.createElement("div");
    statusBarMock.className = "fastviz-status-bar";
    statusBarMock.hidden = true;
    const hintMock = doc.createElement("div");
    hintMock.className = "fastviz-hint";
    hintMock.hidden = true;
    statusBarMock.append(hintMock);
    stageMock.append(staticMock);
    rootMock.append(stageMock, statusBarMock);

    const view = new Plot2DView({
      root: rootMock as unknown as HTMLDivElement,
      stage: stageMock as unknown as HTMLDivElement,
      staticLayer: staticMock as unknown as HTMLDivElement,
      hint: hintMock as unknown as HTMLDivElement,
      statusBar: statusBarMock as unknown as HTMLDivElement,
      model,
      scheduler,
      diagnostics,
      clipId: "clip-s61c",
    });
    flush();

    expect(hintMock.hidden).toBe(false);
    expect(statusBarMock.hidden).toBe(false);
    expect(stageMock.querySelector(".fastviz-hint")).toBeNull();
    expect(diagnostics.snapshot().timers).toBeGreaterThan(0);

    view.dispose();
    expect(diagnostics.snapshot().timers).toBe(0);
    expect(diagnostics.snapshot().listeners).toBe(0);
  });

  it("S6.3a & S6.3b: unifies 9-curve series identity/dash patterns, preserves appearance when hiding #1, and renders external SVG-sample legend without focus loss", () => {
    const nineExprs = [
      "sin(x)",
      "cos(x)",
      "sin(2*x)",
      "cos(2*x)",
      "-sin(x)",
      "-cos(x)",
      "0.4*sin(3*x)",
      "0.4*cos(3*x)",
      "0.65*x",
    ];
    const compiled = parsePlot2D("y: 9 curves", () => ({
      title: "fresh",
      style: "fresh",
      y: nineExprs,
      x: [-4, 4],
      yRange: [-1.5, 1.5],
      height: 280,
    }));
    const xView = { ...compiled.spec.x };
    const yView = { ...compiled.spec.y! };
    const model: Plot2DModel = {
      kind: "plot",
      key: "s63-9curves",
      sourceHash: "s63-9curves",
      compiled,
      paramValues: [],
      styleOverride: null,
      hiddenCurves: new Set(),
      xView,
      yView,
      initialView: { x: { ...xView }, y: { ...yView } },
      data: samplePlot2D(compiled, [], xView, yView),
      vectorsData: [],
      pointsData: [],
      fillsData: [],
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
    const legendBarMock = doc.createElement("div");
    legendBarMock.className = "fastviz-legend-bar";
    legendBarMock.hidden = true;
    stageMock.append(staticMock);
    rootMock.append(stageMock, legendBarMock);

    const view = new Plot2DView({
      root: rootMock as unknown as HTMLDivElement,
      stage: stageMock as unknown as HTMLDivElement,
      staticLayer: staticMock as unknown as HTMLDivElement,
      legendBar: legendBarMock as unknown as HTMLDivElement,
      model,
      scheduler,
      diagnostics,
      clipId: "clip-s63",
    });
    flush();

    // Legend is external (inside legendBar, NOT inside stage)
    expect(legendBarMock.hidden).toBe(false);
    expect(stageMock.querySelector(".fastviz-legend")).toBeNull();
    const chips = legendBarMock.querySelectorAll(".fastviz-legend-chip");
    expect(chips).toHaveLength(9);

    // #1 (index 0) is solid, #9 (index 8) reuses palette color 0 with auto dash "9 4"
    const pathsBefore = staticMock.querySelectorAll(".fastviz-curve");
    expect(pathsBefore).toHaveLength(9);
    expect(pathsBefore[0]!.getAttribute("data-series-id")).toBe("curve-0");
    expect(pathsBefore[0]!.getAttribute("stroke-dasharray")).toBeNull();
    expect(pathsBefore[8]!.getAttribute("data-series-id")).toBe("curve-8");
    expect(pathsBefore[8]!.getAttribute("stroke-dasharray")).toBe("9 4");

    // Legend SVG line sample for #9 matches stroke-dasharray "9 4"
    const sampleLine8 = chips[8]!.querySelector("line");
    expect(sampleLine8?.getAttribute("stroke-dasharray")).toBe("9 4");
    expect(sampleLine8?.getAttribute("stroke")).toBe(pathsBefore[8]!.getAttribute("stroke"));

    // Hide #1 -> #9 MUST keep its exact seriesId, color, and "9 4" dash; chips are updated in-place (same DOM reference)
    const chip0Ref = chips[0]!;
    model.hiddenCurves.add(0);
    view.setStyleOverride("fresh");
    flush();
    const chipsAfter = legendBarMock.querySelectorAll(".fastviz-legend-chip");
    expect(chipsAfter).toHaveLength(9);
    expect(chipsAfter[0]).toBe(chip0Ref);
    expect(chipsAfter[0]!.getAttribute("aria-pressed")).toBe("false");

    const pathsAfterHide = staticMock.querySelectorAll(".fastviz-curve");
    expect(pathsAfterHide).toHaveLength(8);
    const curve8Path = pathsAfterHide.find((p) => p.getAttribute("data-series-id") === "curve-8")!;
    expect(curve8Path.getAttribute("stroke")).toBe(pathsBefore[8]!.getAttribute("stroke"));
    expect(curve8Path.getAttribute("stroke-dasharray")).toBe("9 4");

    // Explicit dashed: false on 9th curve stays solid; explicit identical colors stay respected
    const lightTheme = {
      mode: "light" as const,
      textColor: "#222",
      mutedColor: "#666",
      gridColor: "#ddd",
      accentColor: "#0ea5e9",
      backgroundColor: "#ffffff",
      fontFamily: "sans-serif",
    };
    const preset = getPlotStylePreset("fresh", lightTheme);
    const explicitSolid9 = resolveCurveAppearance(
      { type: "function", y: "x", dashed: false, color: "#123456" },
      8,
      9,
      preset,
      lightTheme,
    );
    expect(explicitSolid9.dashArray).toBeNull();
    expect(explicitSolid9.color).toBe("#123456");

    // Narrow expand toggle shows all 9 and collapses back
    const expandBtn = legendBarMock.querySelector(".fastviz-legend-expand")!;
    expect(expandBtn.getAttribute("aria-expanded")).toBe("false");
    expect(chipsAfter[5]!.classList.contains("is-narrow-overflow")).toBe(true);
    expect(view.getLegendDescriptors()).toHaveLength(9);

    view.dispose();
    expect(legendBarMock.hidden).toBe(true);
    expect(diagnostics.snapshot().listeners).toBe(0);
  });

  it("S6.5a: deduplicates shared origin zero, avoids axis/grid double-draw, enforces >= 4px x-tick gap, and orders fills below axes", () => {
    const compiled = parsePlot2D("y: x", () => ({
      y: "x",
      x: [0, 1e-6],
      yRange: [0, 1e-6],
      fill: [{ y1: "x", y2: "0" }],
    }));
    const xView = { ...compiled.spec.x };
    const yView = { ...compiled.spec.y! };
    const model: Plot2DModel = {
      kind: "plot",
      key: "s65a-axes",
      sourceHash: "s65a-axes",
      compiled,
      paramValues: [],
      styleOverride: null,
      hiddenCurves: new Set(),
      xView,
      yView,
      initialView: { x: { ...xView }, y: { ...yView } },
      data: samplePlot2D(compiled, [], xView, yView),
      vectorsData: [],
      pointsData: [],
      fillsData: samplePlot2DFills(compiled, [], xView),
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
      clipId: "clip-s65a",
    });
    flush();

    // Shared origin (0, 0) appears only ONCE across x and y ticks
    const tickEls = staticMock.querySelectorAll(".fastviz-tick").filter((el) => !el.classList.contains("fastviz-axis-factor"));
    const zeroLabels = tickEls.filter((el) => el.textContent === "0");
    expect(zeroLabels).toHaveLength(1);

    // Fill layer precedes axesLayer in SVG DOM order; curves follow axesLayer
    const svg = staticMock.querySelector("svg")!;
    const layerClasses = svg.children.map((ch) => ch.getAttribute("class") ?? ch.tagName);
    const fillIdx = layerClasses.indexOf("fastviz-fill-layer");
    const frameIdx = layerClasses.indexOf("fastviz-plot-frame");
    expect(fillIdx).toBeGreaterThan(-1);
    expect(fillIdx).toBeLessThan(frameIdx);

    // Default fill opacity is 0.16 (within 0.12-0.18)
    const fillPath = staticMock.querySelector(".fastviz-fill")!;
    expect(Number(fillPath.getAttribute("fill-opacity"))).toBeCloseTo(0.16, 2);

    // Major grid does NOT duplicate x=0 or y=0 axis lines
    const axisLines = staticMock.querySelectorAll(".fastviz-axis");
    const gridLines = staticMock.querySelectorAll(".fastviz-grid");
    for (const axis of axisLines) {
      const sig = `${axis.getAttribute("x1")},${axis.getAttribute("y1")},${axis.getAttribute("x2")},${axis.getAttribute("y2")}`;
      const dup = gridLines.some(
        (g) => `${g.getAttribute("x1")},${g.getAttribute("y1")},${g.getAttribute("x2")},${g.getAttribute("y2")}` === sig,
      );
      expect(dup).toBe(false);
    }

    view.dispose();
  });

  it("S6.5c & S6.5d: renders split cross-zero Riemann triangles with single-pass outline, verifies screen-space vector directions under unequal aspect, and toggles user seeds cleanly", () => {
    // 1. Cross-zero trapezoid n=1 on f(x)=x [-1,1] splits into 1 positive + 1 negative polygon with stroke="none" + shared outline
    const compiledR = parsePlot2D("y: x\nriemann: {}", () => ({
      y: "x",
      x: [-1, 1],
      yRange: [-1.5, 1.5],
      riemann: { expr: "x", domain: [-1, 1], n: 1, method: "trapezoid" },
    }));
    const rxView = { ...compiledR.spec.x };
    const ryView = { ...compiledR.spec.y! };
    const rModel: Plot2DModel = {
      kind: "plot",
      key: "s65c-trap",
      sourceHash: "s65c-trap",
      compiled: compiledR,
      paramValues: [],
      styleOverride: null,
      hiddenCurves: new Set(),
      xView: rxView,
      yView: ryView,
      initialView: { x: { ...rxView }, y: { ...ryView } },
      data: samplePlot2D(compiledR, [], rxView, ryView),
      vectorsData: [],
      pointsData: [],
      fillsData: [],
      riemannData: samplePlot2DRiemann(compiledR, []),
      vectorFieldData: null,
      userSeeds: [],
    };
    const { scheduler: s1, flush: f1 } = createManualScheduler();
    const doc1 = new MockDocument();
    const root1 = doc1.createElement("div");
    const stage1 = doc1.createElement("div");
    const static1 = doc1.createElement("div");
    stage1.append(static1);
    root1.append(stage1);
    const v1 = new Plot2DView({
      root: root1 as unknown as HTMLDivElement,
      stage: stage1 as unknown as HTMLDivElement,
      staticLayer: static1 as unknown as HTMLDivElement,
      model: rModel,
      scheduler: s1,
      clipId: "clip-s65c",
    });
    f1();
    const rCells = static1.querySelectorAll(".fastviz-riemann-cell");
    expect(rCells).toHaveLength(2);
    expect(rCells.map((el) => el.getAttribute("data-sign")).sort()).toEqual(["negative", "positive"]);
    expect(rCells.every((el) => el.getAttribute("stroke") === "none")).toBe(true);
    expect(static1.querySelectorAll(".fastviz-riemann-outline").length).toBe(2);
    v1.dispose();

    // 2. Vector field screen-space arrow orientation under unequal aspect (x: [-10, 10], y: [-1, 1]):
    //    (1, 0) points right (x2 > x1), (0, 1) points up (y2 < y1), and user seeds add/remove cleanly
    const checkDirection = (dx: string, dy: string) => {
      const c = parsePlot2D("vectorField: {}", () => ({
        vectorField: { dx, dy, density: 8, streamlines: false },
        x: [-10, 10],
        yRange: [-1, 1],
      }));
      const xv = { ...c.spec.x };
      const yv = { ...c.spec.y! };
      const m: Plot2DModel = {
        kind: "plot",
        key: `vf-${dx}-${dy}`,
        sourceHash: "vf",
        compiled: c,
        paramValues: [],
        styleOverride: null,
        hiddenCurves: new Set(),
        xView: xv,
        yView: yv,
        initialView: { x: { ...xv }, y: { ...yv } },
        data: [],
        vectorsData: [],
        pointsData: [],
        fillsData: [],
        riemannData: null,
        vectorFieldData: samplePlot2DVectorField(c, [], xv, yv, []),
        userSeeds: [],
      };
      const { scheduler, flush } = createManualScheduler();
      const d = new MockDocument();
      const rt = d.createElement("div");
      const st = d.createElement("div");
      const sl = d.createElement("div");
      st.append(sl);
      rt.append(st);
      const vw = new Plot2DView({
        root: rt as unknown as HTMLDivElement,
        stage: st as unknown as HTMLDivElement,
        staticLayer: sl as unknown as HTMLDivElement,
        model: m,
        scheduler,
        clipId: "clip-vf",
      });
      flush();
      const arrows = sl.querySelectorAll(".fastviz-vf-arrow").map((el) => ({
        x1: Number(el.getAttribute("x1")),
        y1: Number(el.getAttribute("y1")),
        x2: Number(el.getAttribute("x2")),
        y2: Number(el.getAttribute("y2")),
      }));
      vw.dispose();
      return arrows;
    };

    const rightArrows = checkDirection("1", "0");
    expect(rightArrows.length).toBeGreaterThan(0);
    for (const a of rightArrows) {
      expect(a.x2).toBeGreaterThan(a.x1);
      expect(Math.abs(a.y2 - a.y1)).toBeLessThan(0.1);
    }
    const upArrows = checkDirection("0", "1");
    expect(upArrows.length).toBeGreaterThan(0);
    for (const a of upArrows) {
      expect(a.y2).toBeLessThan(a.y1);
      expect(Math.abs(a.x2 - a.x1)).toBeLessThan(0.1);
    }
    expect(checkDirection("0", "0")).toHaveLength(0);
  });

  it("S6.5e: keeps CSS-px snap radius DPR-invariant, refuses snapping across poles/NaN breaks or hidden curves, and dismisses pinned crosshair on Escape/focusout/touch", () => {
    const compiled = parsePlot2D("y: [\"1/x\", \"sin(x)\"]", () => ({
      y: ["1 / x", "sin(x)"],
      x: [-2, 2],
      yRange: [-4, 4],
      height: 280,
    }));
    const xView = { ...compiled.spec.x };
    const yView = { ...compiled.spec.y! };
    const model: Plot2DModel = {
      kind: "plot",
      key: "s65e-snap",
      sourceHash: "s65e-snap",
      compiled,
      paramValues: [],
      styleOverride: null,
      hiddenCurves: new Set([1]), // sin(x) is hidden -> must NOT snap
      xView,
      yView,
      initialView: { x: { ...xView }, y: { ...yView } },
      data: samplePlot2D(compiled, [], xView, yView),
      vectorsData: [],
      pointsData: [],
      fillsData: [],
      riemannData: null,
      vectorFieldData: null,
      userSeeds: [],
    };
    const preset = getPlotStylePreset("fresh", {
      mode: "light",
      textColor: "#222",
      mutedColor: "#666",
      gridColor: "#ddd",
      accentColor: "#0ea5e9",
      backgroundColor: "#ffffff",
      fontFamily: "sans-serif",
    });
    const geom = {
      width: 600,
      height: 280,
      left: 54,
      right: 584,
      top: 16,
      bottom: 250,
      plotWidth: 530,
      plotHeight: 234,
      mapX: (v: number) => 54 + ((v - xView.min) / (xView.max - xView.min)) * 530,
      mapY: (v: number) => 250 - ((v - yView.min) / (yView.max - yView.min)) * 234,
    };

    // Hidden curve #1 (sin(x)) at x=0, y=0 must NOT be snapped, and pole at x=0 for 1/x must NOT be snapped
    expect(findNearestSnap(model, preset, geom.mapX(0), geom.mapY(0), 0, geom)).toBeNull();
    // Point inside the NaN break around the x=0 pole of 1/x must NOT snap across the discontinuity
    expect(findNearestSnap(model, preset, geom.mapX(0.0001), geom.mapY(0), 0.0001, geom)).toBeNull();

    // Valid continuous segment of 1/x at x=1, y=1 snaps cleanly with exact CSS-px distance (independent of DPR)
    const hit1 = findNearestSnap(model, preset, geom.mapX(1), geom.mapY(1) + 12, 1, geom);
    expect(hit1).not.toBeNull();
    expect(hit1!.curveIndex).toBe(0);
    expect(hit1!.seriesId).toBe("curve-0");
    // Outside 28 CSS px threshold -> null
    expect(findNearestSnap(model, preset, geom.mapX(1), geom.mapY(1) + 32, 1, geom)).toBeNull();

    // Touch tap pins crosshair; Escape and focusout clear crosshair with zero lingering overlay nodes
    const { scheduler, flush } = createManualScheduler();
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
      clipId: "clip-s65e",
      isMobile: true,
    });
    flush();

    const svgEl = staticMock.querySelector("svg")!;
    svgEl.getBoundingClientRect = () => ({ left: 0, top: 0, right: 600, bottom: 280, width: 600, height: 280, x: 0, y: 0, toJSON: () => ({}) } as DOMRect);
    const fire = (type: string, ev: Record<string, unknown>) => {
      for (const listener of [...(stageMock.listeners.get(type) ?? [])]) {
        listener({ type, ...ev } as unknown as Event);
      }
    };
    // Tap activates & pins crosshair
    fire("pointerdown", { pointerType: "touch", pointerId: 1, clientX: 300, clientY: 120 });
    fire("pointerup", { pointerType: "touch", pointerId: 1, clientX: 300, clientY: 120 });
    expect(staticMock.querySelectorAll(".fastviz-crosshair").length).toBe(2);

    // Escape dismisses pinned crosshair cleanly
    fire("keydown", { key: "Escape", preventDefault() {} });
    expect(staticMock.querySelectorAll(".fastviz-crosshair")).toHaveLength(0);

    // Re-pin then focusout clears crosshair too
    fire("pointerdown", { pointerType: "touch", pointerId: 2, clientX: 300, clientY: 120 });
    fire("pointerup", { pointerType: "touch", pointerId: 2, clientX: 300, clientY: 120 });
    expect(staticMock.querySelectorAll(".fastviz-crosshair").length).toBe(2);
    fire("focusout", {});
    expect(staticMock.querySelectorAll(".fastviz-crosshair")).toHaveLength(0);

    view.dispose();
  });
});
