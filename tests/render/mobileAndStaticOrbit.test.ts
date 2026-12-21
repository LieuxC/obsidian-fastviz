import { describe, expect, it, vi } from "vitest";
import { parsePlot2D } from "../../src/core/config/plot2dConfig";
import { parsePlot3D } from "../../src/core/config/plot3dConfig";
import {
  computeStablePlot3DZRange,
  samplePlot2D,
  samplePlot2DExtras,
  samplePlot2DFills,
  samplePlot2DRiemann,
  samplePlot2DVectorField,
  samplePlot3D,
  samplePlot3DExtras,
  type Plot2DModel,
  type Plot3DModel,
} from "../../src/core/runtime/plotModel";
import { Plot2DView } from "../../src/render/svg/plot2dView";
import { Plot3DController } from "../../src/render/three/plot3dView";
import { createPlotContainer } from "../../src/render/ui/container";
import { createMockDom, createMockServices, type MockElement } from "../sandbox/domStub";

// Keep loadThree pending unless explicitly resolved, or fail cleanly when needed
let pendingLoadThreeResolve: ((value: unknown) => void) | null = null;
vi.mock("../../src/render/three/loadThree", () => ({
  loadThree: vi.fn(() => new Promise((resolve) => {
    pendingLoadThreeResolve = resolve;
  })),
}));

function makePlot3DModel(): Plot3DModel {
  const compiled = parsePlot3D("z: sin(x) * cos(y)", () => ({
    z: "sin(x) * cos(y)",
    resolution: 12,
  }));
  const paramValues = compiled.spec.params.map((p) => p.value);
  const baseZRange = computeStablePlot3DZRange(compiled);
  const extras = samplePlot3DExtras(compiled, paramValues);
  return {
    kind: "plot3d",
    key: "test3d::1",
    sourceHash: "h3d",
    compiled,
    paramValues,
    view: { ...compiled.spec.view },
    wireframe: false,
    styleOverride: null,
    finishOverride: null,
    contours: false,
    floorProjection: false,
    hiddenSurfaces: new Set(),
    baseZRange,
    data: samplePlot3D(compiled, paramValues, 12, baseZRange),
    curvesData: extras.curves,
    pointsData: extras.points,
    vectorsData: extras.vectors,
    dataResolution: 12,
    liveSnapshot: null,
  };
}

function makePlot2DModel(withVectorField = true): Plot2DModel {
  const compiled = parsePlot2D("y: sin(x)", () => ({
    y: "sin(x)",
    x: [-4, 4],
    yRange: [-4, 4],
    ...(withVectorField
      ? { vectorField: { dx: "-y", dy: "x", density: 8, streamlines: false } }
      : {}),
    params: { a: [0.5, 3, 1] },
  }));
  const paramValues = compiled.spec.params.map((p) => p.value);
  const xView = { ...compiled.spec.x };
  const yView = { ...compiled.spec.y! };
  const extras = samplePlot2DExtras(compiled, paramValues);
  return {
    kind: "plot",
    key: "test2d::1",
    sourceHash: "h2d",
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
}

describe("Plot3D zero-latency static orbit and mobile touch guard", () => {
  it("immediately rotates model.view.yaw/pitch and schedules drawStatic on first mouse drag before WebGL finishes loading", () => {
    pendingLoadThreeResolve = null;
    const { host } = createMockDom();
    const { services, flushRaf, diagnostics } = createMockServices({ autoActivate: false }, { isMobile: false });
    const model = makePlot3DModel();
    model.liveSnapshot = {
      url: "data:image/png;base64,AAA",
      mode: "light",
      style: "fresh",
      finish: "standard",
      contours: false,
      floorProjection: false,
      width: 640,
      height: 400,
    };

    const elements = createPlotContainer(host, {
      kind: "plot3d",
      height: 360,
      title: null,
      ariaLabel: "3D test",
    });
    const drawStatic = vi.fn();

    const controller = new Plot3DController({
      model,
      elements,
      services,
      drawStatic,
    });

    const initialYaw = model.view.yaw;
    const initialPitch = model.view.pitch;
    const stageMock = elements.stage as unknown as MockElement;

    // First pointerdown immediately starts static drag while WebGL is still ACTIVATING
    stageMock.dispatchEvent({
      type: "pointerdown",
      pointerType: "mouse",
      button: 0,
      pointerId: 1,
      clientX: 200,
      clientY: 200,
    });
    expect(controller.currentState).toBe("ACTIVATING");
    expect(pendingLoadThreeResolve).not.toBeNull();

    stageMock.dispatchEvent({
      type: "pointermove",
      pointerType: "mouse",
      pointerId: 1,
      clientX: 260,
      clientY: 160,
    });

    expect(model.view.yaw).toBeLessThan(initialYaw);
    expect(model.view.pitch).toBeLessThan(initialPitch);
    expect(model.liveSnapshot).toBeNull();

    // Clamping pitch to [-89, 89]
    stageMock.dispatchEvent({
      type: "pointermove",
      pointerType: "mouse",
      pointerId: 1,
      clientX: 260,
      clientY: 1000,
    });
    expect(model.view.pitch).toBe(89);

    flushRaf();
    expect(drawStatic).toHaveBeenCalledTimes(1);

    stageMock.dispatchEvent({
      type: "pointerup",
      pointerType: "mouse",
      pointerId: 1,
      clientX: 260,
      clientY: 1000,
    });

    // Two-finger pinch updates model.view.distance within [1.2, 10]
    const distBeforePinch = model.view.distance;
    stageMock.dispatchEvent({ type: "pointerdown", pointerType: "touch", pointerId: 10, clientX: 100, clientY: 150 });
    stageMock.dispatchEvent({ type: "pointerdown", pointerType: "touch", pointerId: 11, clientX: 200, clientY: 150 });
    stageMock.dispatchEvent({ type: "pointermove", pointerType: "touch", pointerId: 11, clientX: 300, clientY: 150 });
    expect(model.view.distance).toBeLessThan(distBeforePinch);
    expect(model.view.distance).toBeGreaterThanOrEqual(1.2);
    stageMock.dispatchEvent({ type: "pointerup", pointerType: "touch", pointerId: 10, clientX: 100, clientY: 150 });
    stageMock.dispatchEvent({ type: "pointerup", pointerType: "touch", pointerId: 11, clientX: 300, clientY: 150 });

    controller.dispose();
    expect(diagnostics.snapshot().listeners).toBe(0);
    expect(diagnostics.snapshot().timers).toBe(0);
    expect(diagnostics.snapshot().liveContexts).toBe(0);
  });

  it("skips viewport auto-activation on isMobile and upgrades on user tap with touch-guard lifecycle", () => {
    const { doc, host } = createMockDom();
    const { services, setVisible, diagnostics } = createMockServices({ autoActivate: true }, { isMobile: true });
    const model = makePlot3DModel();
    const elements = createPlotContainer(host, {
      kind: "plot3d",
      height: 360,
      title: null,
      ariaLabel: "Mobile 3D test",
    });
    const drawStatic = vi.fn();

    const controller = new Plot3DController({
      model,
      elements,
      services,
      drawStatic,
    });

    const stageMock = elements.stage as unknown as MockElement;
    expect(stageMock.classList.contains("is-mobile-guard")).toBe(true);
    expect(stageMock.classList.contains("is-touch-active")).toBe(false);

    // Entering viewport on mobile must NOT auto-activate WebGL
    setVisible(elements.stage, true);
    expect(controller.currentState).toBe("STATIC");
    expect(diagnostics.snapshot().liveContexts).toBe(0);

    // Vertical scroll swipe should NOT activate touch mode or rotate view
    const yawBefore = model.view.yaw;
    stageMock.dispatchEvent({ type: "pointerdown", pointerType: "touch", pointerId: 1, clientX: 100, clientY: 100 });
    stageMock.dispatchEvent({ type: "pointermove", pointerType: "touch", pointerId: 1, clientX: 100, clientY: 160 });
    stageMock.dispatchEvent({ type: "pointerup", pointerType: "touch", pointerId: 1, clientX: 100, clientY: 160 });
    expect(stageMock.classList.contains("is-touch-active")).toBe(false);
    expect(controller.currentState).toBe("STATIC");
    expect(model.view.yaw).toBe(yawBefore);

    // Tap activates touch mode and triggers WebGL upgrade
    stageMock.dispatchEvent({ type: "pointerdown", pointerType: "touch", pointerId: 2, clientX: 120, clientY: 120 });
    stageMock.dispatchEvent({ type: "pointerup", pointerType: "touch", pointerId: 2, clientX: 122, clientY: 121 });
    expect(stageMock.classList.contains("is-touch-active")).toBe(true);
    expect(stageMock.classList.contains("is-mobile-guard")).toBe(false);
    expect(controller.currentState).toBe("ACTIVATING");

    // Tapping outside root exits touch-active mode
    const outsideEl = doc.createElement("div");
    doc.dispatchEvent({ type: "pointerdown", target: outsideEl });
    expect(stageMock.classList.contains("is-touch-active")).toBe(false);
    expect(stageMock.classList.contains("is-mobile-guard")).toBe(true);

    // Tap again then scroll off-screen exits touch-active mode and releases WebGL
    stageMock.dispatchEvent({ type: "pointerdown", pointerType: "touch", pointerId: 3, clientX: 120, clientY: 120 });
    stageMock.dispatchEvent({ type: "pointerup", pointerType: "touch", pointerId: 3, clientX: 120, clientY: 120 });
    expect(stageMock.classList.contains("is-touch-active")).toBe(true);

    setVisible(elements.stage, false);
    expect(stageMock.classList.contains("is-touch-active")).toBe(false);
    expect(controller.currentState).toBe("STATIC");

    controller.dispose();
    expect(diagnostics.snapshot().listeners).toBe(0);
  });
});

describe("Plot2DView mobile gestures, pinch zoom, path pooling, and vector-field seed toggle", () => {
  it("supports two-finger pinch-to-zoom, mobile touch guard, tap-to-snap, HUD seed toggle, and curve path pooling", () => {
    const { doc, host } = createMockDom();
    const { services, setVisible, flushRaf, diagnostics } = createMockServices({}, { isMobile: true });
    const model = makePlot2DModel(true);
    const elements = createPlotContainer(host, {
      kind: "plot",
      height: 360,
      title: null,
      ariaLabel: "Mobile 2D test",
    });

    const view = new Plot2DView({
      model,
      root: elements.root,
      stage: elements.stage,
      staticLayer: elements.staticLayer,
      scheduler: services.scheduler,
      clipId: "clip-mobile",
      diagnostics,
      theme: services.theme,
      isMobile: true,
      visibility: services.visibility,
    });

    const stageMock = elements.stage as unknown as MockElement;
    const staticMock = elements.staticLayer as unknown as MockElement;

    // 1. Mobile touch guard starts enabled
    expect(stageMock.classList.contains("is-mobile-guard")).toBe(true);
    expect(stageMock.classList.contains("is-touch-active")).toBe(false);

    // Capture initial curve <path> element identity for pooling assertion
    const initialPathNode = staticMock.querySelector(".fastviz-curve");
    expect(initialPathNode).not.toBeNull();
    const initialPathD = initialPathNode?.getAttribute("d");

    // 2. Two-finger pinch-to-zoom zooms in immediately even before tap activation
    const xSpanBefore = model.xView.max - model.xView.min;
    const ySpanBefore = model.yView.max - model.yView.min;
    stageMock.dispatchEvent({ type: "pointerdown", pointerType: "touch", pointerId: 1, clientX: 280, clientY: 180 });
    stageMock.dispatchEvent({ type: "pointerdown", pointerType: "touch", pointerId: 2, clientX: 360, clientY: 180 });
    // Spread fingers apart (span 80 -> 160 => zoom in 2x)
    stageMock.dispatchEvent({ type: "pointermove", pointerType: "touch", pointerId: 1, clientX: 240, clientY: 180 });
    stageMock.dispatchEvent({ type: "pointermove", pointerType: "touch", pointerId: 2, clientX: 400, clientY: 180 });
    flushRaf();

    expect(model.xView.max - model.xView.min).toBeCloseTo(xSpanBefore * 0.5, 4);
    expect(model.yView.max - model.yView.min).toBeCloseTo(ySpanBefore * 0.5, 4);

    // Verify curve <path> DOM node was pooled and updated in-place!
    const afterPinchPathNode = staticMock.querySelector(".fastviz-curve");
    expect(afterPinchPathNode).toBe(initialPathNode);
    expect(afterPinchPathNode?.getAttribute("d")).not.toBe(initialPathD);

    stageMock.dispatchEvent({ type: "pointerup", pointerType: "touch", pointerId: 1, clientX: 240, clientY: 180 });
    stageMock.dispatchEvent({ type: "pointerup", pointerType: "touch", pointerId: 2, clientX: 400, clientY: 180 });

    // 3. Single-finger vertical swipe in guard mode does NOT pan or activate
    const xBeforeSwipe = { ...model.xView };
    stageMock.dispatchEvent({ type: "pointerdown", pointerType: "touch", pointerId: 3, clientX: 300, clientY: 150 });
    stageMock.dispatchEvent({ type: "pointermove", pointerType: "touch", pointerId: 3, clientX: 300, clientY: 220 });
    stageMock.dispatchEvent({ type: "pointerup", pointerType: "touch", pointerId: 3, clientX: 300, clientY: 220 });
    expect(stageMock.classList.contains("is-touch-active")).toBe(false);
    expect(model.xView).toEqual(xBeforeSwipe);

    // 4. Tap activates touch mode and shows crosshair readout
    stageMock.dispatchEvent({ type: "pointerdown", pointerType: "touch", pointerId: 4, clientX: 320, clientY: 180 });
    stageMock.dispatchEvent({ type: "pointerup", pointerType: "touch", pointerId: 4, clientX: 321, clientY: 181 });
    expect(stageMock.classList.contains("is-touch-active")).toBe(true);
    expect(stageMock.classList.contains("is-mobile-guard")).toBe(false);
    const readout = stageMock.querySelector(".fastviz-readout");
    expect(readout?.hidden).toBe(false);

    // 5. HUD vector-field seed toggle button drops a streamline seed on tap/click
    const seedBtn = stageMock.querySelector(".fastviz-hud-seed");
    expect(seedBtn).not.toBeNull();
    expect(seedBtn?.textContent).toBe("✦");
    expect(seedBtn?.classList.contains("is-active")).toBe(false);

    seedBtn?.dispatchEvent({ type: "click" });
    expect(seedBtn?.classList.contains("is-active")).toBe(true);
    expect(model.userSeeds).toHaveLength(0);

    stageMock.dispatchEvent({ type: "pointerdown", pointerType: "touch", pointerId: 5, clientX: 380, clientY: 160 });
    stageMock.dispatchEvent({ type: "pointerup", pointerType: "touch", pointerId: 5, clientX: 380, clientY: 160 });
    flushRaf();
    expect(model.userSeeds).toHaveLength(1);
    expect(staticMock.querySelectorAll(".fastviz-streamline-seed")).toHaveLength(1);

    // 6. Tapping outside root or scrolling off-screen resets touch-active mode
    const outsideEl = doc.createElement("div");
    doc.dispatchEvent({ type: "pointerdown", target: outsideEl });
    expect(stageMock.classList.contains("is-touch-active")).toBe(false);
    expect(stageMock.classList.contains("is-mobile-guard")).toBe(true);

    stageMock.dispatchEvent({ type: "click" });
    expect(stageMock.classList.contains("is-touch-active")).toBe(true);
    setVisible(elements.stage, false);
    expect(stageMock.classList.contains("is-touch-active")).toBe(false);

    view.dispose();
    expect(diagnostics.snapshot().listeners).toBe(0);
    expect(diagnostics.snapshot().timers).toBe(0);
  });

  it("S4.4a: preserves panned target across static drag, shortcuts, keyboard/pinch zoom, resize, and off-screen release/reactivation", async () => {
    const { host } = createMockDom();
    const { services, flushRaf, setVisible, diagnostics } = createMockServices({ autoActivate: false }, { isMobile: false });
    const model = makePlot3DModel();
    const initialTarget: [number, number, number] = [0.45, -0.3, 0.2];
    model.view = { yaw: -45, pitch: 30, distance: 2.6, target: [...initialTarget] };

    const elements = createPlotContainer(host, {
      kind: "plot3d",
      height: 270,
      title: null,
      ariaLabel: "Pan sync test",
    });
    const drawStatic = vi.fn();
    const controller = new Plot3DController({
      model,
      elements,
      services,
      drawStatic,
    });

    const stageMock = elements.stage as unknown as MockElement;

    // 1. Static drag rotates yaw/pitch while preserving target
    stageMock.dispatchEvent({ type: "pointerdown", pointerType: "mouse", button: 0, pointerId: 1, clientX: 200, clientY: 150 });
    stageMock.dispatchEvent({ type: "pointermove", pointerType: "mouse", pointerId: 1, clientX: 240, clientY: 130 });
    stageMock.dispatchEvent({ type: "pointerup", pointerType: "mouse", pointerId: 1, clientX: 240, clientY: 130 });
    flushRaf();
    expect(model.view.target).toEqual(initialTarget);

    // 2. Keyboard orbit, extreme pitch/zoom clamping, and HUD shortcuts preserve target
    for (let k = 0; k < 30; k += 1) {
      stageMock.dispatchEvent({ type: "keydown", key: "ArrowUp", preventDefault: () => {} });
    }
    expect(model.view.pitch).toBe(89);
    expect(model.view.target).toEqual(initialTarget);

    for (let k = 0; k < 30; k += 1) {
      stageMock.dispatchEvent({ type: "keydown", key: "+", preventDefault: () => {} });
    }
    expect(model.view.distance).toBe(1.2);
    expect(model.view.target).toEqual(initialTarget);

    for (let k = 0; k < 40; k += 1) {
      stageMock.dispatchEvent({ type: "keydown", key: "-", preventDefault: () => {} });
    }
    expect(model.view.distance).toBe(10);
    expect(model.view.target).toEqual(initialTarget);

    // XY shortcut button preserves target
    const hudButtons = stageMock.querySelectorAll(".fastviz-hud-btn");
    const xyBtn = hudButtons.find((btn) => btn.textContent === "XY");
    expect(xyBtn).toBeDefined();
    xyBtn?.dispatchEvent({ type: "click", stopPropagation: () => {} });
    expect(model.view.yaw).toBe(-90);
    expect(model.view.pitch).toBe(88);
    expect(model.view.target).toEqual(initialTarget);

    // 3. Scroll off-screen -> release -> scroll back: target stays intact (not zeroed!)
    setVisible(elements.stage, false);
    expect(controller.currentState).toBe("STATIC");
    expect(model.view.target).toEqual(initialTarget);
    setVisible(elements.stage, true);
    expect(model.view.target).toEqual(initialTarget);

    // 4. Reset view (key "0") restores original spec composition (origin target)
    stageMock.dispatchEvent({ type: "keydown", key: "0", preventDefault: () => {} });
    expect(model.view.target).toBeUndefined();
    expect(model.view.yaw).toBe(model.compiled.spec.view.yaw);
    expect(model.view.pitch).toBe(model.compiled.spec.view.pitch);
    expect(model.view.distance).toBe(model.compiled.spec.view.distance);

    controller.dispose();
    expect(diagnostics.snapshot().listeners).toBe(0);
    expect(diagnostics.snapshot().timers).toBe(0);
  });
});
