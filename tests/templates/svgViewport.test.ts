import { describe, expect, it, vi } from "vitest";
import { clientToSvgPoint, createSvgElement } from "../../src/render/svg/svgUtil";
import { SvgViewportController } from "../../src/templates/shared/svgViewport";
import { createTemplateFrame } from "../../src/templates/shared/templateFrame";
import { createMockDom, createMockServices, type MockElement } from "../sandbox/domStub";

function parseViewBox(svg: SVGSVGElement): [number, number, number, number] {
  const raw = svg.getAttribute("viewBox");
  expect(raw).not.toBeNull();
  const parts = raw!.trim().split(/\s+/).map(Number);
  expect(parts).toHaveLength(4);
  return parts as [number, number, number, number];
}

function makeRect(width: number, height: number, left = 0, top = 0): DOMRect {
  return {
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
    x: left,
    y: top,
    toJSON: () => ({}),
  } as DOMRect;
}

describe("clientToSvgPoint & SvgViewportController", () => {
  it("maps client coordinates to logical SVG viewBox accounting for xMidYMid meet letterboxing", () => {
    const svg = createSvgElement("svg");
    const svgMock = svg as unknown as MockElement;

    // Vertical letterboxing: 400x400 viewport displaying 400x200 viewBox
    svgMock.getBoundingClientRect = () => makeRect(400, 400, 0, 0);
    const vCenter = clientToSvgPoint(svg, { x: 0, y: 0, width: 400, height: 200 }, 200, 200);
    expect(vCenter).toEqual({ x: 200, y: 100 });
    const vTopLeft = clientToSvgPoint(svg, { x: 0, y: 0, width: 400, height: 200 }, 0, 100);
    expect(vTopLeft).toEqual({ x: 0, y: 0 });

    // Horizontal letterboxing: 800x200 viewport offset at (10, 20) displaying 400x200 viewBox
    svgMock.getBoundingClientRect = () => makeRect(800, 200, 10, 20);
    const hCenter = clientToSvgPoint(svg, { x: 0, y: 0, width: 400, height: 200 }, 410, 120);
    expect(hCenter).toEqual({ x: 200, y: 100 });
    const hTopLeft = clientToSvgPoint(svg, { x: 0, y: 0, width: 400, height: 200 }, 210, 20);
    expect(hTopLeft).toEqual({ x: 0, y: 0 });
  });

  it("computes auto-fit stage height from viewBox aspect ratio and deduplicates integer-pixel ResizeObserver", () => {
    const { doc, host } = createMockDom();
    const env = createMockServices();
    const resizeHolder: { cb: ResizeObserverCallback | null } = { cb: null };
    const observeSpy = vi.fn();
    const disconnectSpy = vi.fn();
    doc.defaultView.ResizeObserver = class {
      constructor(cb: ResizeObserverCallback) {
        resizeHolder.cb = cb;
      }
      observe = observeSpy;
      unobserve = vi.fn();
      disconnect = disconnectSpy;
    } as unknown as typeof ResizeObserver;

    const frame = createTemplateFrame(host, {
      kind: "tree",
      ariaLabel: "Tree Auto-Fit",
      diagnostics: env.diagnostics,
      scheduler: env.services.scheduler,
      visibility: env.services.visibility,
    });

    const stageMock = frame.stage as unknown as MockElement;
    stageMock.clientWidth = 600;

    // 400x200 natural box with padding 0 -> 2:1 aspect -> height = 600 * 200 / 400 = 300px
    const svg = createSvgElement("svg");
    frame.mountSvg(svg, { width: 400, height: 200, padding: 0 });
    expect(svg.getAttribute("preserveAspectRatio")).toBe("xMidYMid meet");
    expect(parseViewBox(svg)).toEqual([0, 0, 400, 200]);
    expect(stageMock.style.getPropertyValue("--fv-stage-height")).toBe("300px");

    // Fractional pixel change with same rounded integer width (600.2 -> 600) is ignored
    const setPropSpy = vi.spyOn(stageMock, "setCssProps");
    resizeHolder.cb?.([{ contentRect: { width: 600.2 } } as ResizeObserverEntry], {} as ResizeObserver);
    expect(setPropSpy).not.toHaveBeenCalled();

    // Real width change (800px) updates height proportionally -> 400px
    resizeHolder.cb?.([{ contentRect: { width: 800 } } as ResizeObserverEntry], {} as ResizeObserver);
    expect(stageMock.style.getPropertyValue("--fv-stage-height")).toBe("400px");

    // Tall diagram gets clamped to maxHeight (560px)
    frame.mountSvg(svg, { width: 200, height: 600, padding: 0 });
    expect(stageMock.style.getPropertyValue("--fv-stage-height")).toBe("560px");

    // Explicit height locks stage height regardless of viewBox aspect ratio
    const { host: host2 } = createMockDom();
    const lockedFrame = createTemplateFrame(host2, {
      kind: "mem",
      ariaLabel: "Locked Height",
      height: 260,
      diagnostics: env.diagnostics,
    });
    const svg2 = createSvgElement("svg");
    lockedFrame.mountSvg(svg2, { width: 400, height: 500, padding: 10 });
    expect(parseViewBox(svg2)).toEqual([-10, -10, 420, 520]);
    expect((lockedFrame.stage as unknown as MockElement).style.getPropertyValue("--fv-stage-height")).toBe("260px");

    frame.dispose();
    lockedFrame.dispose();
    expect(disconnectSpy).toHaveBeenCalledTimes(1);
    expect(env.diagnostics.snapshot()).toMatchObject({
      listeners: 0,
      observers: 0,
    });
  });

  it("pans on >= 5px mouse drag while suppressing accidental click, and preserves click on < 5px movement", () => {
    const { host } = createMockDom();
    const env = createMockServices();
    const frame = createTemplateFrame(host, {
      kind: "tree",
      ariaLabel: "Pan Test",
      diagnostics: env.diagnostics,
      scheduler: env.services.scheduler,
    });

    const svg = createSvgElement("svg");
    const svgMock = svg as unknown as MockElement;
    svgMock.getBoundingClientRect = () => makeRect(400, 200, 0, 0);
    const node = createSvgElement("g");
    svg.append(node);
    frame.mountSvg(svg, { width: 400, height: 200, padding: 0 });

    const nodeClickSpy = vi.fn();
    node.addEventListener("click", nodeClickSpy);
    const stageMock = frame.stage as unknown as MockElement;
    const nodeMock = node as unknown as MockElement;

    // Micro-drag (< 5px): does NOT pan, preserves child click
    stageMock.dispatchEvent({ type: "pointerdown", pointerType: "mouse", pointerId: 1, button: 0, clientX: 100, clientY: 100 });
    stageMock.dispatchEvent({ type: "pointermove", pointerType: "mouse", pointerId: 1, clientX: 102, clientY: 103 });
    stageMock.dispatchEvent({ type: "pointerup", pointerType: "mouse", pointerId: 1, clientX: 102, clientY: 103 });
    env.flushRaf();
    expect(parseViewBox(svg)).toEqual([0, 0, 400, 200]);

    nodeMock.dispatchEvent({ type: "click", bubbles: true });
    expect(nodeClickSpy).toHaveBeenCalledTimes(1);

    // Real drag (>= 5px): pans cameraBox 1:1 and suppresses the trailing click
    stageMock.dispatchEvent({ type: "pointerdown", pointerType: "mouse", pointerId: 2, button: 0, clientX: 200, clientY: 100 });
    stageMock.dispatchEvent({ type: "pointermove", pointerType: "mouse", pointerId: 2, clientX: 150, clientY: 80 });
    expect(stageMock.classList.contains("is-panning")).toBe(true);
    env.flushRaf();
    // Dragged left by 50px and up by 20px -> viewBox shifts right (+50) and down (+20)
    expect(parseViewBox(svg)).toEqual([50, 20, 400, 200]);

    stageMock.dispatchEvent({ type: "pointerup", pointerType: "mouse", pointerId: 2, clientX: 150, clientY: 80 });
    expect(stageMock.classList.contains("is-panning")).toBe(false);

    // Trailing click on child SVG node is intercepted in capture phase
    nodeMock.dispatchEvent({ type: "click", bubbles: true });
    expect(nodeClickSpy).toHaveBeenCalledTimes(1);

    // Subsequent clean click works again
    nodeMock.dispatchEvent({ type: "click", bubbles: true });
    expect(nodeClickSpy).toHaveBeenCalledTimes(2);

    frame.dispose();
    expect(env.diagnostics.snapshot().listeners).toBe(0);
  });

  it("supports click-activated wheel zoom anchored at cursor, HUD zoom, dblclick, and toolbar Reset", () => {
    const { host } = createMockDom();
    const env = createMockServices();
    const onReset = vi.fn();
    const frame = createTemplateFrame(host, {
      kind: "venn",
      ariaLabel: "Zoom Test",
      onReset,
      diagnostics: env.diagnostics,
      scheduler: env.services.scheduler,
    });

    const svg = createSvgElement("svg");
    const svgMock = svg as unknown as MockElement;
    svgMock.getBoundingClientRect = () => makeRect(400, 200, 0, 0);
    frame.mountSvg(svg, { width: 400, height: 200, padding: 0 });
    const stageMock = frame.stage as unknown as MockElement;

    // Wheel before clicking stage does nothing (prevents stealing note scroll)
    stageMock.dispatchEvent({ type: "wheel", deltaY: -100, clientX: 300, clientY: 100 });
    env.flushRaf();
    expect(parseViewBox(svg)).toEqual([0, 0, 400, 200]);

    // Click stage to activate wheel zoom, then zoom in anchored at (300, 100)
    stageMock.dispatchEvent({ type: "click" });
    const anchorBefore = frame.viewport.clientToLogical(300, 100);
    expect(anchorBefore).toEqual({ x: 300, y: 100 });

    stageMock.dispatchEvent({ type: "wheel", deltaY: -100, clientX: 300, clientY: 100 });
    env.flushRaf();
    const [zx, zy, zw, zh] = parseViewBox(svg);
    expect(zw).toBeLessThan(400);
    expect(zh).toBeLessThan(200);
    expect(zx).toBeGreaterThan(0);
    expect(zy).toBeGreaterThan(0);

    // Point under cursor (300, 100) remains anchored at logical (300, 100)
    const anchorAfter = frame.viewport.clientToLogical(300, 100);
    expect(anchorAfter!.x).toBeCloseTo(300, 1);
    expect(anchorAfter!.y).toBeCloseTo(100, 1);

    // dblclick resets cameraBox back to baseBox
    stageMock.dispatchEvent({ type: "dblclick" });
    expect(parseViewBox(svg)).toEqual([0, 0, 400, 200]);

    // HUD '+' button zooms in; toolbar Reset resets both camera and template onReset
    const zoomInBtn = stageMock.findAll((el) => el.classList.contains("fv-viewport-zoom-in"))[0]!;
    zoomInBtn.dispatchEvent({ type: "click" });
    env.flushRaf();
    expect(parseViewBox(svg)[2]).toBeLessThan(400);

    const resetBtn = (frame.toolbar as unknown as MockElement).findAll((el) =>
      el.getAttribute("aria-label")?.includes("重置") ?? false,
    )[0]!;
    resetBtn.dispatchEvent({ type: "click" });
    expect(onReset).toHaveBeenCalledTimes(1);
    expect(parseViewBox(svg)).toEqual([0, 0, 400, 200]);

    // pointerleave disables wheel zoom again
    stageMock.dispatchEvent({ type: "pointerleave" });
    stageMock.dispatchEvent({ type: "wheel", deltaY: -100, clientX: 200, clientY: 100 });
    env.flushRaf();
    expect(parseViewBox(svg)).toEqual([0, 0, 400, 200]);

    frame.dispose();
    expect(env.diagnostics.snapshot().listeners).toBe(0);
  });

  it("enforces mobile pan-y guard, tap-to-activate single-finger pan, two-finger pinch anytime, and off-screen deactivation", () => {
    const { doc, host } = createMockDom();
    const env = createMockServices(undefined, { isMobile: true });
    const stage = (host as unknown as MockElement).createDiv({ cls: "fastviz-stage fastviz-template-stage" }) as unknown as HTMLDivElement;
    const staticLayer = (stage as unknown as MockElement).createDiv({ cls: "fastviz-static" }) as unknown as HTMLDivElement;

    const viewport = new SvgViewportController({
      stage,
      staticLayer,
      scheduler: env.services.scheduler,
      visibility: env.services.visibility,
      diagnostics: env.diagnostics,
      isMobile: true,
    });

    const svg = createSvgElement("svg");
    const svgMock = svg as unknown as MockElement;
    svgMock.getBoundingClientRect = () => makeRect(400, 200, 0, 0);
    viewport.attachSvg(svg, { width: 400, height: 200, padding: 0 });

    const stageMock = stage as unknown as MockElement;
    expect(stageMock.classList.contains("is-mobile-guard")).toBe(true);
    expect(stageMock.classList.contains("is-touch-active")).toBe(false);

    // 1. Single-finger swipe BEFORE tap activation does NOT pan (allows note vertical scrolling)
    stageMock.dispatchEvent({ type: "pointerdown", pointerType: "touch", pointerId: 10, clientX: 200, clientY: 100 });
    stageMock.dispatchEvent({ type: "pointermove", pointerType: "touch", pointerId: 10, clientX: 200, clientY: 40 });
    stageMock.dispatchEvent({ type: "pointerup", pointerType: "touch", pointerId: 10, clientX: 200, clientY: 40 });
    env.flushRaf();
    expect(parseViewBox(svg)).toEqual([0, 0, 400, 200]);
    expect(stageMock.classList.contains("is-touch-active")).toBe(false);

    // 2. Two-finger pinch works IMMEDIATELY even while inactive (zooms in 2x around center (200, 100))
    stageMock.dispatchEvent({ type: "pointerdown", pointerType: "touch", pointerId: 20, clientX: 150, clientY: 100 });
    stageMock.dispatchEvent({ type: "pointerdown", pointerType: "touch", pointerId: 21, clientX: 250, clientY: 100 });
    // Spread fingers from distance 100px to 200px (2x zoom in)
    stageMock.dispatchEvent({ type: "pointermove", pointerType: "touch", pointerId: 20, clientX: 100, clientY: 100 });
    stageMock.dispatchEvent({ type: "pointermove", pointerType: "touch", pointerId: 21, clientX: 300, clientY: 100 });
    env.flushRaf();
    expect(parseViewBox(svg)).toEqual([100, 50, 200, 100]);
    stageMock.dispatchEvent({ type: "pointerup", pointerType: "touch", pointerId: 20, clientX: 100, clientY: 100 });
    stageMock.dispatchEvent({ type: "pointerup", pointerType: "touch", pointerId: 21, clientX: 300, clientY: 100 });

    viewport.reset();
    expect(parseViewBox(svg)).toEqual([0, 0, 400, 200]);

    // 3. Clean tap activates single-finger touch panning
    stageMock.dispatchEvent({ type: "pointerdown", pointerType: "touch", pointerId: 30, clientX: 120, clientY: 100 });
    stageMock.dispatchEvent({ type: "pointerup", pointerType: "touch", pointerId: 30, clientX: 120, clientY: 100 });
    expect(stageMock.classList.contains("is-touch-active")).toBe(true);
    expect(stageMock.classList.contains("is-mobile-guard")).toBe(false);

    // Now single-finger drag pans smoothly
    stageMock.dispatchEvent({ type: "pointerdown", pointerType: "touch", pointerId: 31, clientX: 200, clientY: 100 });
    stageMock.dispatchEvent({ type: "pointermove", pointerType: "touch", pointerId: 31, clientX: 160, clientY: 70 });
    env.flushRaf();
    expect(parseViewBox(svg)).toEqual([40, 30, 400, 200]);
    stageMock.dispatchEvent({ type: "pointerup", pointerType: "touch", pointerId: 31, clientX: 160, clientY: 70 });

    // 4. Tapping outside stage deactivates touch mode back to pan-y guard
    const outsideEl = doc.createElement("div");
    doc.dispatchEvent({ type: "pointerdown", target: outsideEl });
    expect(stageMock.classList.contains("is-touch-active")).toBe(false);
    expect(stageMock.classList.contains("is-mobile-guard")).toBe(true);

    // 5. Re-activate and verify off-screen visibility callback auto-deactivates
    stageMock.dispatchEvent({ type: "pointerdown", pointerType: "touch", pointerId: 32, clientX: 100, clientY: 100 });
    stageMock.dispatchEvent({ type: "pointerup", pointerType: "touch", pointerId: 32, clientX: 100, clientY: 100 });
    expect(viewport.isTouchActive()).toBe(true);

    env.setVisible(stage, false);
    expect(viewport.isTouchActive()).toBe(false);
    expect(stageMock.classList.contains("is-mobile-guard")).toBe(true);

    viewport.dispose();
    expect(env.diagnostics.snapshot()).toMatchObject({
      listeners: 0,
      observers: 0,
    });
  });
});
