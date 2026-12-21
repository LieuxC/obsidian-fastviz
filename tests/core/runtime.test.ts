import { describe, expect, it, vi } from "vitest";
import { Diagnostics } from "../../src/core/runtime/diagnostics";
import { FrameScheduler, type Renderable } from "../../src/core/runtime/frameScheduler";
import { ResourceBag } from "../../src/core/runtime/resourceBag";
import { VisibilityManager } from "../../src/core/runtime/visibility";

describe("FrameScheduler", () => {
  it("coalesces repeated requests into one render per frame", () => {
    const frames: FrameRequestCallback[] = [];
    const raf = vi.fn((callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });
    const scheduler = new FrameScheduler(raf, vi.fn());
    const renderFrame = vi.fn();
    const renderable: Renderable = { renderFrame };

    scheduler.request(renderable);
    scheduler.request(renderable);
    scheduler.request(renderable);
    expect(raf).toHaveBeenCalledOnce();
    expect(renderFrame).not.toHaveBeenCalled();
    frames.shift()?.(16);
    expect(renderFrame).toHaveBeenCalledOnce();
  });

  it("does not schedule a frame without requests and schedules reentrant work for the next frame", () => {
    const frames: FrameRequestCallback[] = [];
    const raf = vi.fn((callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });
    const scheduler = new FrameScheduler(raf, vi.fn());
    expect(raf).not.toHaveBeenCalled();

    const second = vi.fn();
    const first: Renderable = {
      renderFrame: () => {
        scheduler.request({ renderFrame: second });
      },
    };
    scheduler.request(first);
    frames.shift()?.(16);
    expect(raf).toHaveBeenCalledTimes(2);
    expect(second).not.toHaveBeenCalled();
    frames.shift()?.(32);
    expect(second).toHaveBeenCalledOnce();
  });

  it("cancels an unused frame and isolates renderer errors", () => {
    const frames: FrameRequestCallback[] = [];
    const caf = vi.fn();
    const scheduler = new FrameScheduler((callback) => {
      frames.push(callback);
      return 7;
    }, caf);
    const broken: Renderable = { renderFrame: () => { throw new Error("render error"); } };
    const next = vi.fn();
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    scheduler.request(broken);
    scheduler.request({ renderFrame: next });
    frames.shift()?.(16);
    expect(consoleError).toHaveBeenCalled();
    expect(next).toHaveBeenCalledOnce();

    const pending: Renderable = { renderFrame: vi.fn() };
    scheduler.request(pending);
    scheduler.cancel(pending);
    expect(caf).toHaveBeenCalledWith(7);
    consoleError.mockRestore();
    scheduler.dispose();
  });
});

describe("ResourceBag", () => {
  it("disposes in reverse order, continues after errors, and is idempotent", () => {
    const order: number[] = [];
    const bag = new ResourceBag();
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    bag.add(() => order.push(1));
    bag.add(() => {
      order.push(2);
      throw new Error("cleanup error");
    });
    bag.add(() => order.push(3));

    bag.dispose();
    bag.dispose();
    expect(order).toEqual([3, 2, 1]);
    expect(consoleError).toHaveBeenCalledOnce();
    expect(bag.disposed).toBe(true);
    consoleError.mockRestore();
  });

  it("tracks and releases listeners, timers, observers, and child bags", () => {
    const diagnostics = new Diagnostics();
    const bag = new ResourceBag(diagnostics);
    const target = new EventTarget();
    const observer = { disconnect: vi.fn() };
    bag.listen(target, "change", vi.fn());
    const timeout = bag.timeout(vi.fn(), 60_000);
    bag.interval(vi.fn(), 60_000);
    bag.observe(observer);
    const child = bag.child();
    child.add(vi.fn());

    expect(diagnostics.snapshot()).toMatchObject({ listeners: 1, timers: 2, observers: 1 });
    bag.clearTimeout(timeout);
    expect(diagnostics.snapshot().timers).toBe(1);
    bag.dispose();
    expect(diagnostics.snapshot()).toMatchObject({ listeners: 0, timers: 0, observers: 0 });
    expect(observer.disconnect).toHaveBeenCalledOnce();
    expect(child.disposed).toBe(true);
  });

  it("runs additions immediately after disposal and ignores new listeners", () => {
    const bag = new ResourceBag();
    bag.dispose();
    const cleanup = vi.fn();
    const warning = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    bag.add(cleanup);
    bag.listen(new EventTarget(), "change", vi.fn());
    expect(cleanup).toHaveBeenCalledOnce();
    expect(warning).toHaveBeenCalled();
    warning.mockRestore();
  });
});

describe("Diagnostics", () => {
  it("keeps known counters at zero and supports custom counters", () => {
    const diagnostics = new Diagnostics();
    diagnostics.inc("liveContexts", 2);
    diagnostics.dec("liveContexts");
    diagnostics.dec("liveContexts", 5);
    diagnostics.set("custom", 3);
    expect(diagnostics.snapshot()).toMatchObject({
      instances: 0,
      liveContexts: 0,
      liveSandboxes: 0,
      custom: 3,
    });
    expect(diagnostics.peaksSnapshot()).toMatchObject({ liveContexts: 2, custom: 3 });
  });

  it("S9.1a: records bounded stage timing chains when enabled and avoids recording when disabled", () => {
    let t = 10;
    const diag = new Diagnostics({ enabled: false, maxEvents: 4, now: () => (t += 2) });
    diag.recordStage("parse", 1.5, { instanceId: "plot3d-inst-1", generation: 1, revision: 0, outcome: "ok" });
    expect(diag.getEvents()).toHaveLength(0);

    diag.setEnabled(true);
    diag.recordStage("parse", 1.2, { instanceId: "plot3d-inst-1", generation: 1, revision: 0, outcome: "ok", work: 2 });
    diag.recordStage("compile", 0.5, { instanceId: "plot3d-inst-1", generation: 1, revision: 0, outcome: "ok" });
    diag.recordStage("wait", 0.8, { instanceId: "plot3d-inst-1", generation: 1, revision: 1, quality: "preview", outcome: "superseded" });
    diag.recordStage("sample", 4.1, { instanceId: "plot3d-inst-1", generation: 1, revision: 2, quality: "final", outcome: "syncFallback", work: 80 });
    diag.recordStage("finalFrame", 0.1, { instanceId: "plot3d-inst-1", generation: 1, revision: 2, quality: "final", outcome: "ok" });

    // Bounded to maxEvents=4 (oldest dropped)
    const events = diag.getEvents("plot3d-inst-1");
    expect(events).toHaveLength(4);
    expect(events.map((e) => e.stage)).toEqual(["compile", "wait", "sample", "finalFrame"]);
    expect(events[1]?.outcome).toBe("superseded");
    expect(events[2]?.outcome).toBe("syncFallback");
    expect(events[3]?.quality).toBe("final");

    diag.setEnabled(false);
    expect(diag.getEvents()).toHaveLength(0);
    diag.recordStage("draw", 1, { instanceId: "plot3d-inst-1" });
    expect(diag.getEvents()).toHaveLength(0);
  });

  it("S9.1a: detects double-release before clamping to zero in dev mode and balances peaks", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const seen: Array<{ name: string; current: number; delta: number }> = [];
    const diag = new Diagnostics({
      devMode: true,
      onUnderflow: (u) => seen.push(u),
    });

    diag.inc("textures", 2);
    diag.dec("textures", 1);
    diag.dec("textures", 1);
    expect(diag.getUnderflows()).toHaveLength(0);
    // Double release
    diag.dec("textures", 1);
    expect(diag.snapshot().textures).toBe(0);
    expect(diag.peaksSnapshot().textures).toBe(2);
    expect(diag.getUnderflows()).toEqual([{ name: "textures", current: 0, delta: 1 }]);
    expect(seen).toHaveLength(1);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it("S9.1a: FrameScheduler observes frameQueueLength peak and records draw stage when enabled", () => {
    const frames: FrameRequestCallback[] = [];
    const diag = new Diagnostics({ enabled: true });
    const scheduler = new FrameScheduler((cb) => {
      frames.push(cb);
      return frames.length;
    }, vi.fn(), diag);
    scheduler.request({ renderFrame: vi.fn() });
    scheduler.request({ renderFrame: vi.fn() });
    expect(diag.peaksSnapshot().frameQueueLength).toBe(2);
    frames.shift()?.(16);
    const drawEvents = diag.getEvents().filter((e) => e.stage === "draw");
    expect(drawEvents).toHaveLength(1);
    expect(drawEvents[0]?.work).toBe(2);
    scheduler.dispose();
  });
});

describe("VisibilityManager", () => {
  it("shares one observer per window and notifies only on visibility changes", () => {
    const diagnostics = new Diagnostics();
    const observers: Array<{
      callback: IntersectionObserverCallback;
      observed: HTMLElement[];
      unobserved: HTMLElement[];
      disconnect: ReturnType<typeof vi.fn>;
    }> = [];
    const factory = vi.fn((_win: Window, callback: IntersectionObserverCallback) => {
      const record = {
        callback,
        observed: [] as HTMLElement[],
        unobserved: [] as HTMLElement[],
        disconnect: vi.fn(),
      };
      observers.push(record);
      return {
        observe: (el: HTMLElement) => record.observed.push(el),
        unobserve: (el: HTMLElement) => record.unobserved.push(el),
        disconnect: record.disconnect,
        takeRecords: () => [],
        root: null,
        rootMargin: "200px 0px",
        thresholds: [0],
      } as unknown as IntersectionObserver;
    });
    const manager = new VisibilityManager(factory, diagnostics);
    const win = {} as Window;
    const element = { ownerDocument: { defaultView: win } } as HTMLElement;
    const first: boolean[] = [];
    const second: boolean[] = [];
    const cancelFirst = manager.observe(element, (visible) => first.push(visible));
    const cancelSecond = manager.observe(element, (visible) => second.push(visible));

    expect(factory).toHaveBeenCalledOnce();
    expect(observers[0]?.observed).toEqual([element]);
    const observer = {} as IntersectionObserver;
    const entry = (isIntersecting: boolean): IntersectionObserverEntry => ({
      isIntersecting,
      target: element,
      time: 0,
      rootBounds: null,
      boundingClientRect: {} as DOMRectReadOnly,
      intersectionRect: {} as DOMRectReadOnly,
      intersectionRatio: isIntersecting ? 1 : 0,
    });
    observers[0]?.callback([entry(true)], observer);
    observers[0]?.callback([entry(true)], observer);
    observers[0]?.callback([entry(false)], observer);
    expect(first).toEqual([true, false]);
    expect(second).toEqual([true, false]);

    cancelFirst();
    cancelSecond();
    expect(observers[0]?.unobserved).toEqual([element]);
    expect(observers[0]?.disconnect).toHaveBeenCalledOnce();
    expect(diagnostics.snapshot().observers).toBe(0);
    manager.dispose();
  });

  it("uses a separate observer for each owning window and disconnects on dispose", () => {
    const observers: Array<{ disconnect: ReturnType<typeof vi.fn> }> = [];
    const manager = new VisibilityManager((_win, _callback) => {
      const record = { disconnect: vi.fn() };
      observers.push(record);
      return {
        observe: vi.fn(),
        unobserve: vi.fn(),
        disconnect: record.disconnect,
        takeRecords: () => [],
        root: null,
        rootMargin: "200px 0px",
        thresholds: [0],
      } as unknown as IntersectionObserver;
    });
    const firstWindow = {} as Window;
    const secondWindow = {} as Window;
    const firstElement = { ownerDocument: { defaultView: firstWindow } } as HTMLElement;
    const secondElement = { ownerDocument: { defaultView: secondWindow } } as HTMLElement;
    manager.observe(firstElement, () => undefined);
    manager.observe(secondElement, () => undefined);
    expect(observers).toHaveLength(2);
    manager.dispose();
    expect(observers.every(({ disconnect }) => disconnect.mock.calls.length === 1)).toBe(true);
  });
});
