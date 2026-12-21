import { describe, expect, it, vi } from "vitest";
import { Diagnostics } from "../../src/core/runtime/diagnostics";
import {
  estimateGenericWeight,
  estimatePlot2DWeight,
  estimatePlot3DWeight,
  estimateSandboxWeight,
  hasDetachedPlot3DBuffers,
  InstanceCache,
  isPlot2DModelComplete,
  isPlot3DModelComplete,
  lookupWindowScopeId,
  normalizeSource,
  preparePlot2DModelForCache,
  preparePlot3DModelForCache,
  resolveRecoveryIdentity,
  SharedCacheLedger,
  trimPlot2DGeometry,
  trimPlot3DGeometry,
  verifyBlockSectionAnchor,
} from "../../obsidian/instanceCache";
import { parsePlot2D } from "../../src/core/config/plot2dConfig";
import { parsePlot3D } from "../../src/core/config/plot3dConfig";
import { hashString } from "../../src/core/hash";
import {
  computeStablePlot3DZRange,
  samplePlot2D,
  samplePlot2DFills,
  samplePlot2DRiemann,
  samplePlot3D,
  samplePlot3DExtras,
  type Plot2DModel,
  type Plot3DModel,
} from "../../src/core/runtime/plotModel";

function fakeTimers(): {
  setTimeout: typeof window.setTimeout;
  clearTimeout: typeof window.clearTimeout;
  fire(id: number): void;
  pending(): number[];
} {
  let nextId = 0;
  const callbacks = new Map<number, () => void>();
  const setTimeout = ((handler: TimerHandler) => {
    nextId += 1;
    const id = nextId;
    if (typeof handler === "function") callbacks.set(id, () => { handler(); });
    return id;
  }) as typeof window.setTimeout;
  const clearTimeout = ((id: number) => {
    callbacks.delete(id);
  }) as typeof window.clearTimeout;
  return {
    setTimeout,
    clearTimeout,
    fire: (id) => {
      const callback = callbacks.get(id);
      callbacks.delete(id);
      callback?.();
    },
    pending: () => [...callbacks.keys()],
  };
}

describe("InstanceCache", () => {
  it("takes duplicate keys in FIFO order and cancels their expiry timers", () => {
    const timers = fakeTimers();
    const diagnostics = new Diagnostics();
    const onEvict = vi.fn();
    const cache = new InstanceCache({ ...timers, diagnostics, onEvict, ttlMs: 10_000, maxEntries: 50 });
    const first = { id: 1 };
    const second = { id: 2 };
    cache.put("note::same", first);
    cache.put("note::same", second);

    expect(cache.take("note::same")).toBe(first);
    expect(cache.take("note::same")).toBe(second);
    expect(cache.size).toBe(0);
    expect(timers.pending()).toEqual([]);
    expect(diagnostics.snapshot()).toMatchObject({ cachedModels: 0, timers: 0 });
    expect(onEvict).not.toHaveBeenCalled();
  });

  it("evicts expired entries and updates model and timer diagnostics", () => {
    const timers = fakeTimers();
    const diagnostics = new Diagnostics();
    const model = { id: 1 };
    const onEvict = vi.fn();
    const cache = new InstanceCache({ ...timers, diagnostics, onEvict, ttlMs: 1_000, maxEntries: 5 });
    cache.put("key", model);
    const [timer] = timers.pending();
    expect(diagnostics.snapshot()).toMatchObject({ cachedModels: 1, timers: 1 });

    if (timer === undefined) throw new Error("Expected a scheduled TTL timer");
    timers.fire(timer);
    expect(cache.size).toBe(0);
    expect(cache.take("key")).toBeNull();
    expect(onEvict).toHaveBeenCalledWith(model);
    expect(diagnostics.snapshot()).toMatchObject({ cachedModels: 0, timers: 0 });
  });

  it("evicts the oldest insertion when over capacity and disposes entries on clear", () => {
    const timers = fakeTimers();
    const diagnostics = new Diagnostics();
    const onEvict = vi.fn();
    const cache = new InstanceCache({ ...timers, diagnostics, onEvict, ttlMs: 10_000, maxEntries: 2 });
    const first = { id: 1 };
    const second = { id: 2 };
    const third = { id: 3 };
    cache.put("first", first);
    cache.put("second", second);
    cache.put("third", third);

    expect(cache.size).toBe(2);
    expect(cache.take("first")).toBeNull();
    expect(onEvict).toHaveBeenCalledWith(first);
    cache.clear();
    cache.clear();
    expect(cache.size).toBe(0);
    expect(timers.pending()).toEqual([]);
    expect(onEvict).toHaveBeenCalledTimes(3);
    expect(diagnostics.snapshot()).toMatchObject({ cachedModels: 0, timers: 0 });
  });

  it("uses zero TTL to disable retention and flushes entries when the setting changes", () => {
    const timers = fakeTimers();
    const onEvict = vi.fn();
    const cache = new InstanceCache({ ...timers, onEvict, ttlMs: 1_000, maxEntries: 5 });
    const first = { id: 1 };
    cache.put("first", first);
    cache.setTtlMs(0);
    const second = { id: 2 };
    cache.put("second", second);

    expect(cache.size).toBe(0);
    expect(cache.take("first")).toBeNull();
    expect(timers.pending()).toEqual([]);
    expect(onEvict.mock.calls.map(([model]) => model)).toEqual([first, second]);
  });

  it("reports size changes so multiple model caches can share one aggregate counter", () => {
    const timers = fakeTimers();
    const onSizeChange = vi.fn();
    const cache = new InstanceCache({ ...timers, onEvict: vi.fn(), onSizeChange });

    cache.put("key", { id: 1 });
    expect(cache.take("key")).toEqual({ id: 1 });
    expect(onSizeChange.mock.calls.map(([size]) => size)).toEqual([0, 1, 0]);
  });
});

describe("normalizeSource", () => {
  it("normalizes line endings and trailing whitespace without changing indentation", () => {
    expect(normalizeSource("\r\n  z: sin(x)  \r\n    x: [-1, 1]\t\r\n\r\n"))
      .toBe("  z: sin(x)\n    x: [-1, 1]");
  });
});

describe("S5.1b scoped recovery identity & window isolation", () => {
  const blockSource = [
    "z: a * sin(x) * cos(y)",
    "params:",
    "  a: [0, 1, 0.5]",
  ].join("\n");
  const sourceHash = hashString(normalizeSource(blockSource));

  const twoBlockNote = [
    "```plot3d",
    blockSource,
    "```",
    "",
    "Separator paragraph",
    "",
    "```plot3d",
    blockSource,
    "```",
  ].join("\n");

  function makeElementForWindow(win: object, blockId?: string): {
    ownerDocument: { defaultView: object };
    getAttribute: (name: string) => string | null;
  } {
    return {
      ownerDocument: { defaultView: win },
      getAttribute: (name: string) => (name === "data-fastviz-block-id" ? (blockId ?? null) : null),
    };
  }

  it("restores identical blocks to their own params, view, and hidden series under reverse unmount and interleaved remount", () => {
    const timers = fakeTimers();
    const onEvict = vi.fn();
    const cache = new InstanceCache<{
      label: string;
      paramValues: number[];
      yaw: number;
      hidden: Set<number>;
    }>({ ...timers, onEvict, ttlMs: 10_000, maxEntries: 50 });

    const win1 = { name: "main-window" };
    const idA = resolveRecoveryIdentity({
      containerEl: makeElementForWindow(win1),
      sourcePath: "notes/dup.md",
      source: blockSource,
      sourceHash,
      sectionInfo: { text: twoBlockNote, lineStart: 0, lineEnd: 4 },
    });
    const idB = resolveRecoveryIdentity({
      containerEl: makeElementForWindow(win1),
      sourcePath: "notes/dup.md",
      source: blockSource,
      sourceHash,
      sectionInfo: { text: twoBlockNote, lineStart: 8, lineEnd: 12 },
    });

    expect(idA.reliable).toBe(true);
    expect(idB.reliable).toBe(true);
    expect(idA.section?.occurrenceIndex).toBe(0);
    expect(idB.section?.occurrenceIndex).toBe(1);
    expect(idA.scopeKey).toBe(idB.scopeKey);

    const stateA = { label: "A", paramValues: [0.1], yaw: 15, hidden: new Set([0]) };
    const stateB = { label: "B", paramValues: [0.9], yaw: 120, hidden: new Set([1]) };

    // Reverse unmount: B unmounts first, then A
    cache.put(idB.scopeKey, stateB, idB);
    cache.put(idA.scopeKey, stateA, idA);

    // Interleaved remount: A mounts first, then B -> each gets its own state, NOT FIFO!
    const restoredA = cache.take(idA.scopeKey, idA);
    const restoredB = cache.take(idB.scopeKey, idB);
    expect(restoredA).toBe(stateA);
    expect(restoredB).toBe(stateB);
    expect(restoredA?.paramValues).toEqual([0.1]);
    expect(restoredA?.yaw).toBe(15);
    expect([...(restoredA?.hidden ?? [])]).toEqual([0]);
    expect(restoredB?.paramValues).toEqual([0.9]);
    expect(restoredB?.yaw).toBe(120);
    expect([...(restoredB?.hidden ?? [])]).toEqual([1]);
    expect(onEvict).not.toHaveBeenCalled();
    expect(timers.pending()).toEqual([]);
  });

  it("isolates two windows opening the same note and evicts only the closed window without double release", () => {
    const timers = fakeTimers();
    const onEvict = vi.fn();
    const cache = new InstanceCache<{ tag: string }>({ ...timers, onEvict, ttlMs: 10_000, maxEntries: 50 });

    const win1 = { name: "win-1" };
    const win2 = { name: "win-2" };

    const win1BlockA = resolveRecoveryIdentity({
      containerEl: makeElementForWindow(win1),
      sourcePath: "notes/dup.md",
      source: blockSource,
      sourceHash,
      sectionInfo: { text: twoBlockNote, lineStart: 0, lineEnd: 4 },
    });
    const win2BlockA = resolveRecoveryIdentity({
      containerEl: makeElementForWindow(win2),
      sourcePath: "notes/dup.md",
      source: blockSource,
      sourceHash,
      sectionInfo: { text: twoBlockNote, lineStart: 0, lineEnd: 4 },
    });

    expect(win1BlockA.windowId).not.toBe(win2BlockA.windowId);
    expect(win1BlockA.scopeKey).not.toBe(win2BlockA.scopeKey);

    const modelWin1 = { tag: "win1-A" };
    const modelWin2 = { tag: "win2-A" };
    cache.put(win1BlockA.scopeKey, modelWin1, win1BlockA);

    // Window 2 must NOT inherit Window 1's cached state
    expect(cache.take(win2BlockA.scopeKey, win2BlockA)).toBeNull();
    cache.put(win2BlockA.scopeKey, modelWin2, win2BlockA);

    // Closing Window 1 evicts only Window 1's entry once; Window 2 remains intact
    const win1Id = lookupWindowScopeId(win1);
    expect(win1Id).toBe(win1BlockA.windowId);
    cache.evictByWindow(win1Id!);
    expect(onEvict).toHaveBeenCalledTimes(1);
    expect(onEvict).toHaveBeenCalledWith(modelWin1);

    // Taking Window 2's entry succeeds and does not trigger eviction on TTL or dispose
    expect(cache.take(win2BlockA.scopeKey, win2BlockA)).toBe(modelWin2);
    cache.dispose();
    cache.dispose();
    expect(onEvict).toHaveBeenCalledTimes(1);
  });

  it("re-verifies candidates across line insertions, rejects ambiguous block count changes, and rebuilds when section is unreliable", () => {
    const timers = fakeTimers();
    const onEvict = vi.fn();
    const cache = new InstanceCache<{ tag: string }>({ ...timers, onEvict, ttlMs: 10_000, maxEntries: 50 });
    const win = { name: "editor-window" };

    const idA = resolveRecoveryIdentity({
      containerEl: makeElementForWindow(win),
      sourcePath: "notes/dup.md",
      source: blockSource,
      sourceHash,
      sectionInfo: { text: twoBlockNote, lineStart: 0, lineEnd: 4 },
    });
    const idB = resolveRecoveryIdentity({
      containerEl: makeElementForWindow(win),
      sourcePath: "notes/dup.md",
      source: blockSource,
      sourceHash,
      sectionInfo: { text: twoBlockNote, lineStart: 8, lineEnd: 12 },
    });

    const modelA = { tag: "A" };
    const modelB = { tag: "B" };
    cache.put(idA.scopeKey, modelA, idA);
    cache.put(idB.scopeKey, modelB, idB);

    // Insert 3 lines at the top of the note: totalOccurrences stays 2, anchors shift cleanly
    const shiftedNote = ["Line 1", "Line 2", "Line 3", twoBlockNote].join("\n");
    const shiftedA = resolveRecoveryIdentity({
      containerEl: makeElementForWindow(win),
      sourcePath: "notes/dup.md",
      source: blockSource,
      sourceHash,
      sectionInfo: { text: shiftedNote, lineStart: 3, lineEnd: 7 },
    });
    const shiftedB = resolveRecoveryIdentity({
      containerEl: makeElementForWindow(win),
      sourcePath: "notes/dup.md",
      source: blockSource,
      sourceHash,
      sectionInfo: { text: shiftedNote, lineStart: 11, lineEnd: 15 },
    });
    expect(cache.take(shiftedB.scopeKey, shiftedB)).toBe(modelB);
    expect(cache.take(shiftedA.scopeKey, shiftedA)).toBe(modelA);

    // Now put both back, then delete Block A so totalOccurrences drops 2 -> 1: must NOT inherit A's state
    cache.put(idA.scopeKey, modelA, idA);
    cache.put(idB.scopeKey, modelB, idB);
    const singleBlockNote = ["```plot3d", blockSource, "```"].join("\n");
    const remainingBlock = resolveRecoveryIdentity({
      containerEl: makeElementForWindow(win),
      sourcePath: "notes/dup.md",
      source: blockSource,
      sourceHash,
      sectionInfo: { text: singleBlockNote, lineStart: 0, lineEnd: 4 },
    });
    expect(remainingBlock.reliable).toBe(true);
    expect(remainingBlock.section?.totalOccurrences).toBe(1);
    expect(cache.take(remainingBlock.scopeKey, remainingBlock)).toBeNull();

    // Missing or stale sectionInfo -> unreliable -> rebuilds and put evicts immediately once
    const unreliable = resolveRecoveryIdentity({
      containerEl: makeElementForWindow(win),
      sourcePath: "notes/dup.md",
      source: blockSource,
      sourceHash,
      sectionInfo: null,
    });
    expect(unreliable.reliable).toBe(false);
    expect(verifyBlockSectionAnchor({ text: twoBlockNote, lineStart: 1, lineEnd: 5 }, normalizeSource(blockSource))).toBeNull();
    expect(cache.take(unreliable.scopeKey, unreliable)).toBeNull();

    const transient = { tag: "unreliable" };
    cache.put(unreliable.scopeKey, transient, unreliable);
    expect(onEvict).toHaveBeenCalledTimes(1);
    expect(onEvict).toHaveBeenCalledWith(transient);

    // Explicit stableBlockId restores reliably even when sectionInfo is null
    const stableId = resolveRecoveryIdentity({
      containerEl: makeElementForWindow(win, "block-stable-42"),
      sourcePath: "notes/dup.md",
      source: blockSource,
      sourceHash,
      sectionInfo: null,
    });
    expect(stableId.reliable).toBe(true);
    const stableModel = { tag: "stable-42" };
    cache.put(stableId.scopeKey, stableModel, stableId);
    expect(cache.take(stableId.scopeKey, stableId)).toBe(stableModel);

    // TTL expiry of remaining entries triggers onEvict once each, and subsequent clear does not double-evict
    for (const timerId of timers.pending()) {
      timers.fire(timerId);
    }
    expect(onEvict).toHaveBeenCalledTimes(3); // transient + modelA + modelB
    cache.clear();
    expect(onEvict).toHaveBeenCalledTimes(3);
  });
});

describe("S5.3a incomplete snapshots & detached buffer cache guard", () => {
  const compiled3d = parsePlot3D("z: a * sin(x) * cos(y)", () => ({
    z: "a * sin(x) * cos(y)",
    params: { a: [0, 2, 0.2] },
    resolution: 16,
  }));
  const baseZRange = computeStablePlot3DZRange(compiled3d);

  function make3DModel(overrides: Partial<Plot3DModel> = {}): Plot3DModel {
    const paramValues = [0.2];
    const extras = samplePlot3DExtras(compiled3d, paramValues);
    return {
      kind: "plot3d",
      key: "s53a",
      sourceHash: "h53a",
      compiled: compiled3d,
      paramValues: [...paramValues],
      targetParamValues: [...paramValues],
      mountGeneration: 1,
      targetRevision: 0,
      frameRevision: 0,
      presentedQuality: "final",
      needsRecompute: false,
      view: { yaw: 75, pitch: 28, distance: 3.1, target: [0.1, 0.2, 0] },
      wireframe: true,
      contours: false,
      floorProjection: false,
      styleOverride: null,
      finishOverride: null,
      hiddenSurfaces: new Set([0]),
      baseZRange,
      data: samplePlot3D(compiled3d, paramValues, 16, baseZRange),
      curvesData: extras.curves,
      pointsData: extras.points,
      vectorsData: extras.vectors,
      dataResolution: 16,
      liveSnapshot: null,
      ...overrides,
    };
  }

  it("strips incomplete pre-preview and post-preview 3D models to lightweight state, preserves complete final models, and blocks detached buffers", () => {
    const revokeSpy = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    try {
      // Timing 1: Unload BEFORE preview completes (target=0.8, presented=0.2)
      const prePreview = make3DModel({
        targetParamValues: [0.8],
        targetRevision: 1,
        frameRevision: 0,
        needsRecompute: true,
        liveSnapshot: {
          url: "blob:stale-pre-preview",
          mode: "light",
          style: "fresh",
          finish: "standard",
          contours: false,
          floorProjection: false,
          width: 300,
          height: 200,
        },
      });
      expect(isPlot3DModelComplete(prePreview)).toBe(false);
      preparePlot3DModelForCache(prePreview);
      expect(prePreview.data).toEqual([]);
      expect(prePreview.liveSnapshot).toBeNull();
      expect(revokeSpy).toHaveBeenCalledWith("blob:stale-pre-preview");
      expect(prePreview.targetParamValues).toEqual([0.8]);
      expect(prePreview.view).toEqual({ yaw: 75, pitch: 28, distance: 3.1, target: [0.1, 0.2, 0] });
      expect(prePreview.needsRecompute).toBe(true);

      // Timing 2: Unload AFTER preview completes, BEFORE final completes
      const postPreview = make3DModel({
        paramValues: [0.8],
        targetParamValues: [0.8],
        presentedQuality: "preview",
        dataResolution: 10,
        data: samplePlot3D(compiled3d, [0.8], 10, baseZRange),
      });
      expect(isPlot3DModelComplete(postPreview)).toBe(false);
      preparePlot3DModelForCache(postPreview);
      expect(postPreview.data).toEqual([]);
      expect(postPreview.needsRecompute).toBe(true);
      expect(postPreview.targetParamValues).toEqual([0.8]);

      // Timing 3: Unload AFTER final completes -> keeps full geometry
      const postFinal = make3DModel({
        paramValues: [0.8],
        targetParamValues: [0.8],
        presentedQuality: "final",
        dataResolution: 16,
        data: samplePlot3D(compiled3d, [0.8], 16, baseZRange),
      });
      expect(isPlot3DModelComplete(postFinal)).toBe(true);
      preparePlot3DModelForCache(postFinal);
      expect(postFinal.data).toHaveLength(1);
      expect(postFinal.needsRecompute).toBe(false);

      // Detached buffer (e.g. transferred to Worker) must NEVER be cached as complete
      const detachedModel = make3DModel();
      const rawBuf = detachedModel.data[0]!.positions.buffer;
      structuredClone(rawBuf, { transfer: [rawBuf] });
      expect(hasDetachedPlot3DBuffers(detachedModel)).toBe(true);
      expect(isPlot3DModelComplete(detachedModel)).toBe(false);
      preparePlot3DModelForCache(detachedModel);
      expect(detachedModel.data).toEqual([]);
      expect(detachedModel.needsRecompute).toBe(true);
    } finally {
      revokeSpy.mockRestore();
    }
  });

  it("strips incomplete 2D models on unload while preserving lightweight viewport and target params", () => {
    const compiled2d = parsePlot2D("y: a * x", () => ({
      y: "a * x",
      x: [0, 2],
      yRange: [-1, 5],
      params: { a: [0, 5, 1] },
      fill: [{ y1: "a * x", y2: 0 }],
      riemann: { expr: "a * x", domain: [0, 2], n: 4, method: "midpoint" },
    }));
    const xView = { min: 0, max: 2 };
    const yView = { min: -1, max: 5 };
    const model: Plot2DModel = {
      kind: "plot",
      key: "s53a-2d",
      sourceHash: "h2d",
      compiled: compiled2d,
      paramValues: [1],
      targetParamValues: [3],
      targetRevision: 2,
      frameRevision: 1,
      presentedQuality: "final",
      needsRecompute: true,
      styleOverride: null,
      hiddenCurves: new Set(),
      xView: { min: 0.5, max: 2.5 },
      yView: { ...yView },
      initialView: { x: { ...xView }, y: { ...yView } },
      data: samplePlot2D(compiled2d, [1], xView, yView),
      vectorsData: [],
      pointsData: [],
      fillsData: samplePlot2DFills(compiled2d, [1], xView),
      riemannData: samplePlot2DRiemann(compiled2d, [1]),
      vectorFieldData: null,
      userSeeds: [],
    };
    expect(isPlot2DModelComplete(model)).toBe(false);
    preparePlot2DModelForCache(model);
    expect(model.data).toEqual([]);
    expect(model.fillsData).toEqual([]);
    expect(model.riemannData).toBeNull();
    expect(model.targetParamValues).toEqual([3]);
    expect(model.xView).toEqual({ min: 0.5, max: 2.5 });
    expect(model.needsRecompute).toBe(true);
  });

  it("S9.5a: deduplicates shared ArrayBuffers across views & entries, skips detached buffers, and balances on take/TTL/dispose", () => {
    const timers = fakeTimers();
    const diag = new Diagnostics({ devMode: true });
    const ledger = new SharedCacheLedger({ diagnostics: diag });
    const cacheA = new InstanceCache<{ a: Float32Array; b: Uint8Array; gpu?: number }>({
      ...timers,
      diagnostics: diag,
      ledger,
      onEvict: () => undefined,
      estimateWeight: (m) => ({
        buffers: [m.a.buffer, m.b.buffer],
        snapshotBytes: 0,
        lightBytes: 128,
        gpuBytes: m.gpu ?? 0,
        source: "testA",
      }),
    });
    const cacheB = new InstanceCache<{ view: Float32Array }>({
      ...timers,
      diagnostics: diag,
      ledger,
      onEvict: () => undefined,
      estimateWeight: (m) => ({
        buffers: [m.view.buffer],
        snapshotBytes: 4000,
        lightBytes: 64,
        gpuBytes: 512,
        source: "testB",
      }),
    });

    const sharedBuf = new ArrayBuffer(4096);
    const view1 = new Float32Array(sharedBuf, 0, 512);
    const view2 = new Uint8Array(sharedBuf, 2048, 2048);
    const view3 = new Float32Array(sharedBuf, 0, 1024);

    // Two views on same ArrayBuffer inside one entry -> counted ONCE (4096)
    cacheA.put("k1", { a: view1, b: view2, gpu: 256 });
    expect(ledger.getSummary().bufferBytes).toBe(4096);
    expect(ledger.getSummary().distinctBufferCount).toBe(1);
    expect(ledger.getSummary().gpuBytes).toBe(256);

    // Another entry in cacheB referencing the SAME ArrayBuffer -> STILL counted ONCE (4096)
    cacheB.put("k2", { view: view3 });
    expect(ledger.getSummary().bufferBytes).toBe(4096);
    expect(ledger.getSummary().snapshotBytes).toBe(4000);
    expect(ledger.getSummary().gpuBytes).toBe(768);
    expect(ledger.getSummary().sources).toEqual(["testA", "testB"]);

    // Early take from cacheA -> shared buffer STILL held by cacheB, NOT released yet!
    expect(cacheA.take("k1")).not.toBeNull();
    expect(ledger.getSummary().bufferBytes).toBe(4096);

    // Detached buffer counts as 0 bytes
    const rawDetached = new ArrayBuffer(1024);
    const detachedView = new Float32Array(rawDetached);
    structuredClone(rawDetached, { transfer: [rawDetached] });
    cacheA.put("detached", { a: detachedView, b: new Uint8Array(0) });
    expect(ledger.getSummary().bufferBytes).toBe(4096);

    // Duplicate key in cacheA + TTL expiry + repeated dispose -> everything balances cleanly to 0
    cacheA.put("dup", { a: new Float32Array(128), b: new Uint8Array(0) });
    cacheA.put("dup", { a: new Float32Array(128), b: new Uint8Array(0) });
    cacheB.dispose();
    cacheB.dispose();
    cacheA.dispose();
    cacheA.dispose();
    expect(ledger.getSummary().totalEstimatedBytes).toBe(0);
    expect(ledger.getSummary().bufferBytes).toBe(0);
    expect(ledger.getSummary().snapshotBytes).toBe(0);
    expect(ledger.getSummary().distinctBufferCount).toBe(0);
    expect(diag.snapshot()).toMatchObject({ timers: 0, cacheEstimatedBytes: 0 });
    expect(diag.getUnderflows()).toHaveLength(0);
  });

  it("S9.5b: enforces shared byte budget with tiered eviction (snapshot -> geometry -> light) and balances across 3 rounds", () => {
    const timers = fakeTimers();
    const diag = new Diagnostics({ devMode: true });
    const compiled3d = parsePlot3D("x: [-2, 2]\ny: [-2, 2]\n", () => ({ z: "sin(x)*cos(y)", x: [-2, 2], y: [-2, 2], resolution: 20 }));
    const compiled2d = parsePlot2D("x: [-2, 2]\nyRange: [-2, 2]\n", () => ({ y: "sin(x)", x: [-2, 2], yRange: [-2, 2] }));

    // Tight budget: 40 KB total, 30 KB single entry cap -> exercises Tier 1 (snapshot), Tier 2 (geometry), Tier 3 (light)
    const ledger = new SharedCacheLedger({ maxTotalBytes: 40_000, maxEntryBytes: 30_000, diagnostics: diag });
    const plotCache = new InstanceCache<Plot3DModel>({
      ...timers,
      diagnostics: diag,
      ledger,
      ttlMs: 1000,
      onEvict: () => undefined,
      estimateWeight: estimatePlot3DWeight,
      trimSnapshot: (m) => {
        if (m.liveSnapshot === null) return false;
        m.liveSnapshot = null;
        return true;
      },
      trimGeometry: trimPlot3DGeometry,
    });
    const plot2dCache = new InstanceCache<Plot2DModel>({
      ...timers,
      diagnostics: diag,
      ledger,
      ttlMs: 1000,
      onEvict: () => undefined,
      estimateWeight: estimatePlot2DWeight,
      trimGeometry: trimPlot2DGeometry,
    });
    const sandboxCache = new InstanceCache<{ snapshotUrl: string | null }>({
      ...timers,
      diagnostics: diag,
      ledger,
      ttlMs: 1000,
      onEvict: (m) => { m.snapshotUrl = null; },
      estimateWeight: estimateSandboxWeight,
      trimSnapshot: (m) => {
        if (m.snapshotUrl === null) return false;
        m.snapshotUrl = null;
        return true;
      },
    });
    const templateCache = new InstanceCache<unknown>({
      ...timers,
      diagnostics: diag,
      ledger,
      ttlMs: 1000,
      onEvict: () => undefined,
      estimateWeight: (m) => estimateGenericWeight(m, "template"),
    });

    const make3d = (withSnapshot: boolean): Plot3DModel => {
      const baseZ = computeStablePlot3DZRange(compiled3d);
      const data = samplePlot3D(compiled3d, [], 20, baseZ);
      const extras = samplePlot3DExtras(compiled3d, []);
      return {
        kind: "plot3d",
        key: "k3d",
        sourceHash: "h",
        compiled: compiled3d,
        paramValues: [],
        targetParamValues: [],
        mountGeneration: 1,
        targetRevision: 0,
        frameRevision: 0,
        presentedQuality: "final",
        needsRecompute: false,
        view: { yaw: 45, pitch: 25, distance: 3 },
        wireframe: false,
        styleOverride: null,
        finishOverride: null,
        contours: false,
        floorProjection: false,
        hiddenSurfaces: new Set(),
        baseZRange: baseZ,
        data,
        curvesData: extras.curves,
        pointsData: extras.points,
        vectorsData: extras.vectors,
        dataResolution: 20,
        liveSnapshot: withSnapshot
          ? { url: "data:image/png;base64,AAA", mode: "light", style: "academic", finish: "standard", contours: false, floorProjection: false, width: 200, height: 150 }
          : null,
      };
    };

    // 3 full load + pressure + TTL expiry rounds -> zero growth across rounds
    const postRoundBytes: number[] = [];
    for (let round = 0; round < 3; round += 1) {
      const m1 = make3d(true); // snapshot = 200*150*4 = 120,000 B (> maxEntryBytes 80 KB -> snapshot trimmed on insert!)
      plotCache.put(`3d-1-${round}`, m1);
      expect(m1.liveSnapshot).toBeNull(); // Tier 1 snapshot dropped first!
      expect(m1.view.yaw).toBe(45); // Light state preserved!

      // Fill all 4 caches past 120 KB total budget
      for (let i = 0; i < 6; i += 1) {
        plotCache.put(`3d-bulk-${round}-${i}`, make3d(false));
        plot2dCache.put(`2d-bulk-${round}-${i}`, {
          kind: "plot",
          key: `2d-${i}`,
          sourceHash: "h2",
          compiled: compiled2d,
          paramValues: [],
          styleOverride: null,
          hiddenCurves: new Set(),
          xView: { min: -2, max: 2 },
          yView: { min: -2, max: 2 },
          initialView: { x: { min: -2, max: 2 }, y: { min: -2, max: 2 } },
          data: samplePlot2D(compiled2d, [], { min: -2, max: 2 }, { min: -2, max: 2 }),
          vectorsData: [],
          pointsData: [],
          fillsData: [],
          riemannData: null,
          vectorFieldData: null,
          userSeeds: [],
        });
        sandboxCache.put(`sb-${round}-${i}`, { snapshotUrl: "x".repeat(5000) });
        templateCache.put(`tpl-${round}-${i}`, { stepIndex: i });
      }
      // Shared weight must stay strictly within budget!
      expect(ledger.totalEstimatedBytes).toBeLessThanOrEqual(40_000);
      // Oldest 3D entry had its geometry trimmed -> needsRecompute forces clean recomputation on recovery
      const recovered = plotCache.take(`3d-1-${round}`);
      if (recovered !== null) {
        expect(isPlot3DModelComplete(recovered)).toBe(false);
        expect(recovered.needsRecompute).toBe(true);
        expect(recovered.view.yaw).toBe(45);
      }
      // Fire all TTL timers -> everything returns cleanly to 0
      for (const tid of timers.pending()) timers.fire(tid);
      postRoundBytes.push(ledger.totalEstimatedBytes);
    }

    expect(postRoundBytes).toEqual([0, 0, 0]);
    expect(timers.pending()).toEqual([]);
    expect(diag.snapshot().timers).toBe(0);
    expect(diag.getUnderflows()).toHaveLength(0);
    plotCache.dispose();
    plot2dCache.dispose();
    sandboxCache.dispose();
    templateCache.dispose();
  });
});
