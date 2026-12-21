import { describe, expect, it, vi } from "vitest";
import { createMockDom } from "../sandbox/domStub";

vi.mock("obsidian", () => ({
  MarkdownRenderChild: class { containerEl: HTMLElement; constructor(el: HTMLElement) { this.containerEl = el; } },
  Notice: class {},
  PluginSettingTab: class {},
  Setting: class {},
  stringifyYaml: (obj: unknown) => JSON.stringify(obj),
}));
import { parsePlot3D } from "../../src/core/config/plot3dConfig";
import { parsePlot2D } from "../../src/core/config/plot2dConfig";
import { ContextPool } from "../../src/core/runtime/contextPool";
import { Diagnostics } from "../../src/core/runtime/diagnostics";
import { FrameScheduler } from "../../src/core/runtime/frameScheduler";
import {
  computeStablePlot3DZRange,
  samplePlot3D,
  samplePlot3DExtras,
  type Plot2DModel,
  type Plot3DModel,
} from "../../src/core/runtime/plotModel";
import {
  buildPlot3DCompileKey,
  SamplingWorkerPool,
  type WorkerLike,
} from "../../src/core/runtime/samplingWorkerPool";
import {
  handleSamplingWorkerRequest,
  type SamplingWorkerRequest,
  type SamplingWorkerResponse,
} from "../../src/core/runtime/samplingWorkerEntry";
import { VisibilityManager } from "../../src/core/runtime/visibility";
import { createPlotContainer, isContainerZeroWidth } from "../../src/render/ui/container";
import { Plot3DController } from "../../src/render/three/plot3dView";
import { Plot2DView } from "../../src/render/svg/plot2dView";
import { resolvePlot3DLockedTargetData } from "../../obsidian/plotChild";
import { InstanceCache } from "../../obsidian/instanceCache";
import type { Services } from "../../src/main";
import { DEFAULT_SETTINGS } from "../../src/settings";
import type { ThemeInfo } from "../../src/core/types";

class FakeWorker implements WorkerLike {
  readonly sent: SamplingWorkerRequest[] = [];
  terminated = false;
  private onMsg: Array<(e: { data: SamplingWorkerResponse }) => void> = [];
  private onErr: Array<(e: unknown) => void> = [];

  postMessage(message: SamplingWorkerRequest): void {
    this.sent.push(message);
  }
  terminate(): void {
    this.terminated = true;
  }
  addEventListener(type: "message" | "error", listener: ((e: { data: SamplingWorkerResponse }) => void) | ((e: unknown) => void)): void {
    if (type === "message") this.onMsg.push(listener as (e: { data: SamplingWorkerResponse }) => void);
    else this.onErr.push(listener as (e: unknown) => void);
  }
  flushAllReal(): void {
    while (this.sent.length > 0) {
      const req = this.sent.shift()!;
      const { response } = handleSamplingWorkerRequest(req);
      for (const fn of this.onMsg) fn({ data: response });
    }
  }
  emitError(): void {
    for (const fn of this.onErr) fn(new Error("worker failed"));
  }
}

function makeVisibilityHarness() {
  const callbacks: IntersectionObserverCallback[] = [];
  const observed = new Set<HTMLElement>();
  const visibility = new VisibilityManager((_win, cb) => {
    callbacks.push(cb);
    return {
      observe: (el: HTMLElement) => { observed.add(el); },
      unobserve: (el: HTMLElement) => { observed.delete(el); },
      disconnect: () => { observed.clear(); },
      takeRecords: () => [],
      root: null,
      rootMargin: "200px 0px",
      thresholds: [0],
    } as unknown as IntersectionObserver;
  });
  const setVisible = (target: HTMLElement, isIntersecting: boolean): void => {
    const entry = {
      target,
      isIntersecting,
      time: 0,
      rootBounds: null,
      boundingClientRect: {} as DOMRectReadOnly,
      intersectionRect: {} as DOMRectReadOnly,
      intersectionRatio: isIntersecting ? 1 : 0,
    } as IntersectionObserverEntry;
    for (const cb of callbacks) cb([entry], {} as IntersectionObserver);
  };
  return { visibility, setVisible, observed };
}

function makeDeferredPlot3DModel(specObj: Record<string, unknown>, key = "k"): Plot3DModel {
  const compiled = parsePlot3D("x: [-3, 3]\ny: [-3, 3]\n", () => specObj);
  const spec = compiled.spec;
  const paramValues = spec.params.map((p) => p.value);
  return {
    kind: "plot3d",
    key,
    sourceHash: "h",
    compiled,
    paramValues,
    targetParamValues: [...paramValues],
    mountGeneration: 1,
    targetRevision: 0,
    frameRevision: 0,
    presentedQuality: "preview",
    needsRecompute: true,
    view: { ...spec.view },
    wireframe: spec.wireframe,
    styleOverride: null,
    finishOverride: null,
    contours: spec.contours === true,
    floorProjection: spec.floorProjection === true,
    hiddenSurfaces: new Set<number>(),
    baseZRange: spec.z !== null ? { ...spec.z } : null,
    data: [],
    curvesData: [],
    pointsData: [],
    vectorsData: [],
    dataResolution: 0,
    liveSnapshot: null,
  };
}

function makeServices(visibility: VisibilityManager, samplingWorker?: SamplingWorkerPool, diagnostics = new Diagnostics()): Services {
  const themeInfo: ThemeInfo = {
    mode: "light",
    backgroundColor: "#ffffff",
    textColor: "#1e293b",
    mutedColor: "#64748b",
    gridColor: "#e2e8f0",
    accentColor: "#0284c7",
    fontFamily: "sans-serif",
  };
  return {
    isMobile: false,
    settings: () => ({
      ...DEFAULT_SETTINGS,
      defaultPlotStyle: "academic",
      defaultPlot3DFinish: "standard",
      autoActivate: false,
      idleReleaseMs: 0,
      showDiagnosticsBadge: false,
    }),
    scheduler: new FrameScheduler((cb) => { cb(16); return 1; }, vi.fn(), diagnostics),
    visibility,
    contextPool: new ContextPool("webgl", 4, undefined, diagnostics),
    sandboxPool: new ContextPool("sandboxes", 2, undefined, diagnostics),
    diagnostics,
    theme: {
      current: themeInfo,
      subscribe: () => () => undefined,
      dispose: () => undefined,
    } as unknown as Services["theme"],
    plotCache: new InstanceCache({ onEvict: () => undefined, diagnostics }),
    plot2dCache: new InstanceCache({ onEvict: () => undefined, diagnostics }),
    sandboxCache: new InstanceCache({ onEvict: () => undefined, diagnostics }),
    templateCache: new InstanceCache({ onEvict: () => undefined, diagnostics }),
    samplingWorker,
  };
}

describe("S9.2a & S9.2b viewport scheduling and 3D initial worker sampling", () => {
  it("defers sampling for 30 offscreen 3D blocks, queues initial sampling to Worker on visibility, and reuses on quick return", async () => {
    const { visibility, setVisible } = makeVisibilityHarness();
    const fakeWorker = new FakeWorker();
    const diag = new Diagnostics({ enabled: true });
    const workerPool = new SamplingWorkerPool({ createWorker: () => fakeWorker, diagnostics: diag });
    const services = makeServices(visibility, workerPool, diag);

    const controllers: Plot3DController[] = [];
    const stages: HTMLDivElement[] = [];
    const models: Plot3DModel[] = [];

    for (let i = 0; i < 30; i += 1) {
      const parent = createMockDom().doc.createElement("div") as unknown as HTMLDivElement;
      const model = makeDeferredPlot3DModel({ z: "sin(x)*cos(y)", x: [-3, 3], y: [-3, 3], resolution: 24, height: 320 }, `blk-${i}`);
      const elements = createPlotContainer(parent, {
        kind: "plot3d",
        height: 320,
        title: `Block ${i}`,
        ariaLabel: `Block ${i}`,
      });
      const ctrl = new Plot3DController({
        model,
        elements,
        services,
        drawStatic: vi.fn(),
        instanceId: `inst-${i}`,
        compileKey: buildPlot3DCompileKey(model.compiled.spec),
        generation: 1,
      });
      controllers.push(ctrl);
      stages.push(elements.stage);
      models.push(model);
    }

    // All 30 blocks mounted offscreen -> 0 worker jobs dispatched, 0 full sampling!
    expect(fakeWorker.sent).toHaveLength(0);
    expect(models.every((m) => m.data.length === 0)).toBe(true);

    // First 2 blocks enter near-viewport
    setVisible(stages[0]!, true);
    setVisible(stages[1]!, true);
    expect(fakeWorker.sent).toHaveLength(2);

    // Block 1 scrolls away before completing -> cancelled, does not commit
    setVisible(stages[1]!, false);
    expect(diag.snapshot().workerCancellations).toBe(1);

    // Worker completes
    fakeWorker.flushAllReal();
    await Promise.resolve();
    await Promise.resolve();

    expect(models[0]!.data).toHaveLength(1);
    expect(models[0]!.presentedQuality).toBe("final");
    expect(models[0]!.needsRecompute).toBe(false);
    // Block 1 was cancelled so it did not commit stale data
    expect(models[1]!.data).toHaveLength(0);

    // Block 0 scrolls out and quickly back in -> reuses valid result with 0 extra worker jobs
    setVisible(stages[0]!, false);
    setVisible(stages[0]!, true);
    expect(fakeWorker.sent).toHaveLength(0);

    // Block 29 (still offscreen) exports directly -> direct completion path succeeds
    const target29 = controllers[29]!.captureLockedTarget();
    const resolved29Promise = resolvePlot3DLockedTargetData(models[29]!, target29, {
      workerPool,
      compileKey: buildPlot3DCompileKey(models[29]!.compiled.spec),
      isAborted: () => false,
    });
    fakeWorker.flushAllReal();
    const resolved29 = await resolved29Promise;
    expect(resolved29.data).toHaveLength(1);
    expect(resolved29.data[0]!.positions.length).toBe(25 * 25 * 3);

    for (const ctrl of controllers) ctrl.dispose();
    workerPool.dispose();
    visibility.dispose();
  });

  it("matches synchronous results for 4-surface, implicit sphere, and worker-crash fallback", async () => {
    const cases = [
      { z: ["sin(x)*cos(y)", "cos(x)*sin(y)", "sin(x+y)", "cos(x-y)"], x: [-2, 2], y: [-2, 2], resolution: 16 },
      { implicit: { expr: "x^2+y^2+z^2=4", resolution: 16 }, x: [-3, 3], y: [-3, 3], zRange: [-3, 3], resolution: 16 },
    ];
    for (const specObj of cases) {
      const { visibility, setVisible } = makeVisibilityHarness();
      const crashingWorker = new FakeWorker();
      const workerPool = new SamplingWorkerPool({ createWorker: () => crashingWorker });
      const services = makeServices(visibility, workerPool);
      const model = makeDeferredPlot3DModel(specObj);
      const parent = createMockDom().doc.createElement("div") as unknown as HTMLDivElement;
      const elements = createPlotContainer(parent, { kind: "plot3d", height: 300, title: null, ariaLabel: "3d" });
      const ctrl = new Plot3DController({
        model,
        elements,
        services,
        drawStatic: vi.fn(),
        instanceId: "crash-test",
        compileKey: buildPlot3DCompileKey(model.compiled.spec),
        generation: 1,
      });

      setVisible(elements.stage, true);
      crashingWorker.emitError();
      await Promise.resolve();
      await Promise.resolve();

      const expectedBaseZ = computeStablePlot3DZRange(model.compiled);
      const expectedData = samplePlot3D(model.compiled, [], model.compiled.spec.resolution, expectedBaseZ);
      const expectedExtras = samplePlot3DExtras(model.compiled, []);
      expect(model.data).toHaveLength(expectedData.length);
      for (let i = 0; i < expectedData.length; i += 1) {
        expect(Array.from(model.data[i]!.positions)).toEqual(Array.from(expectedData[i]!.positions));
        expect(Array.from(model.data[i]!.valid)).toEqual(Array.from(expectedData[i]!.valid));
      }
      expect(model.curvesData).toHaveLength(expectedExtras.curves.length);
      ctrl.dispose();
      workerPool.dispose();
      visibility.dispose();
    }
  });

  it("defers hidden zero-width 2D panel until visible and supports direct export flush", () => {
    const { visibility, setVisible } = makeVisibilityHarness();
    const compiled = parsePlot2D("x: [-2, 2]\nyRange: [-2, 2]\n", () => ({
      y: "sin(x)",
      x: [-2, 2],
      yRange: [-2, 2],
    }));
    const model: Plot2DModel = {
      kind: "plot",
      key: "p2d",
      sourceHash: "h2d",
      compiled,
      paramValues: [],
      targetParamValues: [],
      mountGeneration: 1,
      targetRevision: 0,
      frameRevision: 0,
      presentedQuality: "preview",
      needsRecompute: true,
      styleOverride: null,
      hiddenCurves: new Set<number>(),
      xView: { min: -2, max: 2 },
      yView: { min: -2, max: 2 },
      initialView: { x: { min: -2, max: 2 }, y: { min: -2, max: 2 } },
      data: [],
      vectorsData: [],
      pointsData: [],
      fillsData: [],
      riemannData: null,
      vectorFieldData: null,
      userSeeds: [],
    };
    const parent = createMockDom().doc.createElement("div") as unknown as HTMLDivElement;
    const elements = createPlotContainer(parent, { kind: "plot", height: 300, title: null, ariaLabel: "2d" });
    // Simulate hidden panel
    elements.root.hidden = true;
    expect(isContainerZeroWidth(elements.stage, elements.root)).toBe(true);

    let materializeCalls = 0;
    const view = new Plot2DView({
      model,
      root: elements.root,
      stage: elements.stage,
      staticLayer: elements.staticLayer,
      scheduler: new FrameScheduler((cb) => { cb(16); return 1; }, vi.fn()),
      clipId: "c1",
      visibility,
      materializeModel: () => {
        materializeCalls += 1;
        model.data = [{ points: new Float64Array([0, 0, 1, 1]), yFinite: { min: 0, max: 1 } }];
        model.needsRecompute = false;
        model.presentedQuality = "final";
      },
    });

    // Becoming visible while hidden panel has zero width -> must NOT materialize yet
    setVisible(elements.stage, true);
    expect(materializeCalls).toBe(0);

    // Direct export path still materializes immediately even if deferred
    const target = view.captureLockedTarget();
    expect(view.flushLockedTarget(target)).toBe(true);
    expect(materializeCalls).toBe(1);
    expect(model.data).toHaveLength(1);

    view.dispose();
    visibility.dispose();
  });
});
