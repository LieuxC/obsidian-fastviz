import { describe, expect, it, vi } from "vitest";
import { parsePlot3D } from "../../src/core/config/plot3dConfig";
import { Diagnostics } from "../../src/core/runtime/diagnostics";
import { samplePlot3D, samplePlot3DExtras } from "../../src/core/runtime/plotModel";
import {
  clearWorkerCompiledCache,
  getWorkerCompiledCacheEntry,
  getWorkerCompiledCacheStats,
  handleSamplingWorkerRequest,
  type SamplingWorkerRequest,
  type SamplingWorkerResponse,
} from "../../src/core/runtime/samplingWorkerEntry";
import {
  allocateSamplingInstanceId,
  buildPlot3DCompileKey,
  SamplingWorkerPool,
  type WorkerLike,
} from "../../src/core/runtime/samplingWorkerPool";

class FakeWorker implements WorkerLike {
  readonly sent: SamplingWorkerRequest[] = [];
  terminated = false;
  private messageListeners: Array<(event: { data: SamplingWorkerResponse }) => void> = [];
  private errorListeners: Array<(event: unknown) => void> = [];

  postMessage(message: SamplingWorkerRequest): void {
    this.sent.push(message);
  }

  terminate(): void {
    this.terminated = true;
  }

  addEventListener(
    type: "message" | "error",
    listener: ((event: { data: SamplingWorkerResponse }) => void) | ((event: unknown) => void),
  ): void {
    if (type === "message") {
      this.messageListeners.push(listener as (event: { data: SamplingWorkerResponse }) => void);
    } else {
      this.errorListeners.push(listener as (event: unknown) => void);
    }
  }

  emitMessage(response: SamplingWorkerResponse): void {
    for (const fn of this.messageListeners) fn({ data: response });
  }

  emitError(): void {
    for (const fn of this.errorListeners) fn(new Error("worker crashed"));
  }
}

describe("SamplingWorkerPool coalescing & synchronous fallback", () => {
  const compiled = parsePlot3D("z: a * sin(x) * cos(y)\nparams:\n  a: [0, 3, 1]\n", () => ({
    z: "a * sin(x) * cos(y)",
    params: { a: [0, 3, 1] },
    resolution: 14,
  }));

  it("transparently falls back to synchronous sampling when Worker/code is unavailable", async () => {
    const pool = new SamplingWorkerPool({ workerCode: "" });
    const res = await pool.samplePlot3DAsync("plot::1", compiled, [2], 14, null);
    expect(res.superseded).toBe(false);
    if (!res.superseded) {
      const expectedData = samplePlot3D(compiled, [2], 14, null);
      expect(res.data).toHaveLength(expectedData.length);
      expect(Array.from(res.data[0]!.positions)).toEqual(Array.from(expectedData[0]!.positions));
    }
    pool.dispose();
  });

  it("coalesces intermediate requests per key with latest-wins semantics", async () => {
    const fake = new FakeWorker();
    const pool = new SamplingWorkerPool({ createWorker: () => fake });

    const p1 = pool.samplePlot3DAsync("k1", compiled, [1], 12, null);
    const p2 = pool.samplePlot3DAsync("k1", compiled, [1.5], 12, null);
    const p3 = pool.samplePlot3DAsync("k1", compiled, [2], 12, null);
    const p4 = pool.samplePlot3DAsync("k1", compiled, [2.5], 14, null);

    // Only p1 should have been dispatched so far; p2 & p3 must be superseded immediately
    expect(fake.sent).toHaveLength(1);
    expect(fake.sent[0]?.paramValues).toEqual([1]);
    expect(await p2).toEqual({ superseded: true });
    expect(await p3).toEqual({ superseded: true });

    // Complete p1 -> p4 should be dispatched automatically
    const req1 = fake.sent[0]!;
    const data1 = samplePlot3D(compiled, [1], 12, null);
    const extras1 = samplePlot3DExtras(compiled, [1]);
    fake.emitMessage({
      id: req1.id,
      ok: true,
      data: data1,
      curvesData: extras1.curves,
      pointsData: extras1.points,
      vectorsData: extras1.vectors,
    });

    const r1 = await p1;
    expect(r1.superseded).toBe(false);
    expect(fake.sent).toHaveLength(2);
    expect(fake.sent[1]?.paramValues).toEqual([2.5]);
    expect(fake.sent[1]?.resolution).toBe(14);

    // Complete p4
    const req4 = fake.sent[1]!;
    const data4 = samplePlot3D(compiled, [2.5], 14, null);
    const extras4 = samplePlot3DExtras(compiled, [2.5]);
    fake.emitMessage({
      id: req4.id,
      ok: true,
      data: data4,
      curvesData: extras4.curves,
      pointsData: extras4.points,
      vectorsData: extras4.vectors,
    });

    const r4 = await p4;
    expect(r4.superseded).toBe(false);
    if (!r4.superseded) {
      expect(r4.data[0]?.nu).toBe(15);
    }

    pool.dispose();
    expect(fake.terminated).toBe(true);
  });

  it("falls back to sync sampling on worker runtime error and terminates broken worker", async () => {
    const fake = new FakeWorker();
    const createWorker = vi.fn(() => fake);
    const pool = new SamplingWorkerPool({ createWorker });

    const p1 = pool.samplePlot3DAsync("k-err", compiled, [1], 12, null);
    const p2 = pool.samplePlot3DAsync("k-err", compiled, [3], 12, null);

    fake.emitError();

    // Active request for same key is superseded by pending p2, and p2 succeeds via sync fallback
    expect(await p1).toEqual({ superseded: true });
    const r2 = await p2;
    expect(r2.superseded).toBe(false);
    if (!r2.superseded) {
      const expected = samplePlot3D(compiled, [3], 12, null);
      expect(Array.from(r2.data[0]!.positions)).toEqual(Array.from(expected[0]!.positions));
    }
    expect(fake.terminated).toBe(true);

    // Subsequent call does not recreate failed worker
    const r3 = await pool.samplePlot3DAsync("k-err", compiled, [2], 12, null);
    expect(r3.superseded).toBe(false);
    expect(createWorker).toHaveBeenCalledTimes(1);
    pool.dispose();
  });

  it("S4.1c: preserves identical implicit geometry and unresolved metadata across Worker and sync paths without stale cache reuse", () => {
    const rational = parsePlot3D("implicit: (x - a)/(x - 0.03) = 0", () => ({
      implicit: "(x - a)/(x - 0.03) = 0",
      x: [-1, 1],
      y: [-1, 1],
      zRange: [-1, 1],
      params: { a: [-0.5, 0.5, 0.2] },
    }));

    const baseZ = { min: -1, max: 1 };
    const syncA = samplePlot3D(rational, [0.2], 28, baseZ);
    const workerA = handleSamplingWorkerRequest({
      id: 1,
      cacheKey: "implicit-rat-key",
      spec: rational.spec,
      paramValues: [0.2],
      resolution: 28,
      baseZRange: baseZ,
    });
    expect(workerA.response.ok).toBe(true);
    if (workerA.response.ok) {
      const ws = workerA.response.data[0]!;
      const ss = syncA[0]!;
      expect(ws.implicitMeta).toEqual(ss.implicitMeta);
      expect(ws.implicitMeta?.status).toBe("partial");
      expect(ws.implicitMeta?.unresolvedEdges).toBeGreaterThan(0);
      expect(Array.from(ws.positions)).toEqual(Array.from(ss.positions));
      expect(Array.from(ws.indices ?? [])).toEqual(Array.from(ss.indices ?? []));
    }

    // Change parameter a -> 0.45 under the SAME cacheKey: edge cache must NOT reuse old x=0.2 vertices
    const syncB = samplePlot3D(rational, [0.45], 28, baseZ);
    const workerB = handleSamplingWorkerRequest({
      id: 2,
      cacheKey: "implicit-rat-key",
      spec: rational.spec,
      paramValues: [0.45],
      resolution: 28,
      baseZRange: baseZ,
    });
    expect(workerB.response.ok).toBe(true);
    if (workerB.response.ok) {
      const ws = workerB.response.data[0]!;
      const ss = syncB[0]!;
      expect(ws.implicitMeta).toEqual(ss.implicitMeta);
      expect(Array.from(ws.positions)).toEqual(Array.from(ss.positions));
      expect(ws.valid.length).toBeGreaterThan(100);
      for (let v = 0; v < ws.valid.length; v += 1) {
        expect(Math.abs(ws.positions[v * 3]! - 0.45)).toBeLessThan(1e-6);
      }
    }

    // Also verify sphere parity at resolution 48
    const sphere = parsePlot3D("implicit: x^2 + y^2 + z^2 = 0.5", () => ({
      implicit: "x^2 + y^2 + z^2 = 0.5",
      x: [-1, 1],
      y: [-1, 1],
      zRange: [-1, 1],
    }));
    const syncSphere = samplePlot3D(sphere, [], 48, baseZ)[0]!;
    const workerSphere = handleSamplingWorkerRequest({
      id: 3,
      cacheKey: "implicit-sphere-48",
      spec: sphere.spec,
      paramValues: [],
      resolution: 48,
      baseZRange: baseZ,
    });
    expect(workerSphere.response.ok).toBe(true);
    if (workerSphere.response.ok) {
      const ws = workerSphere.response.data[0]!;
      expect(ws.implicitMeta).toEqual(syncSphere.implicitMeta);
      expect(ws.indices?.length).toBe(syncSphere.indices?.length);
      expect(Array.from(ws.positions)).toEqual(Array.from(syncSphere.positions));
    }
  });

  it("S4.2b: matches sync and Worker outputs on isolated same-sign 3D experiment at resolutions 28 and 48", () => {
    const baseZ = { min: -1, max: 1 };
    for (const res of [28, 48]) {
      const sq = parsePlot3D("implicit: (x - 0.03)^2 = 0", () => ({
        implicit: { expr: "(x - 0.03)^2 = 0", resolution: res },
        x: [-1, 1],
        y: [-1, 1],
        zRange: [-1, 1],
      }));
      const syncData = samplePlot3D(sq, [], sq.spec.resolution, baseZ, { experimentalSameSignRoots: true })[0]!;
      const workerOut = handleSamplingWorkerRequest({
        id: 100 + res,
        cacheKey: `s42b-sq-${res}`,
        spec: sq.spec,
        paramValues: [],
        resolution: sq.spec.resolution,
        baseZRange: baseZ,
        experimentalSameSignRoots: true,
      });
      expect(workerOut.response.ok).toBe(true);
      if (workerOut.response.ok) {
        const wd = workerOut.response.data[0]!;
        expect(wd.implicitMeta).toEqual(syncData.implicitMeta);
        expect(wd.indices?.length).toBe(syncData.indices?.length);
        expect(Array.from(wd.positions)).toEqual(Array.from(syncData.positions));
      }
    }
  });

  it("S5.1a: separates compileKey from instanceId so A1=0.1, B1=0.9, A2=0.2 never cancels B1 and shares Worker compile cache", async () => {
    clearWorkerCompiledCache();
    const fake = new FakeWorker();
    const pool = new SamplingWorkerPool({ createWorker: () => fake });

    const instanceA = allocateSamplingInstanceId("plot3d");
    const instanceB = allocateSamplingInstanceId("plot3d");
    expect(instanceA).not.toBe(instanceB);

    const compileKeyA = buildPlot3DCompileKey(compiled.spec);
    const compileKeyB = buildPlot3DCompileKey(compiled.spec);
    expect(compileKeyA).toBe(compileKeyB);

    // Explicit submission order: A1=0.1 -> B1=0.9 -> A2=0.2
    const pA1 = pool.samplePlot3DAsync(instanceA, compiled, [0.1], 12, null, { compileKey: compileKeyA });
    const pB1 = pool.samplePlot3DAsync(instanceB, compiled, [0.9], 12, null, { compileKey: compileKeyB });
    const pA2 = pool.samplePlot3DAsync(instanceA, compiled, [0.2], 12, null, { compileKey: compileKeyA });

    // Both A1 and B1 are active simultaneously; A2 is queued only behind A1
    expect(fake.sent).toHaveLength(2);
    const reqA1 = fake.sent[0]!;
    const reqB1 = fake.sent[1]!;
    expect(reqA1.paramValues).toEqual([0.1]);
    expect(reqB1.paramValues).toEqual([0.9]);
    expect(reqA1.compileKey).toBe(compileKeyA);
    expect(reqB1.compileKey).toBe(compileKeyA);

    // Explicit completion order: B1 first -> A1 second -> A2 last (no sleep)
    const outB1 = handleSamplingWorkerRequest(reqB1);
    fake.emitMessage(outB1.response);
    const rB1 = await pB1;
    expect(rB1.superseded).toBe(false);
    if (!rB1.superseded) {
      const expectedB = samplePlot3D(compiled, [0.9], 12, null);
      expect(Array.from(rB1.data[0]!.positions)).toEqual(Array.from(expectedB[0]!.positions));
    }

    // Complete A1 -> automatically dispatches A2
    const outA1 = handleSamplingWorkerRequest(reqA1);
    fake.emitMessage(outA1.response);
    const rA1 = await pA1;
    expect(rA1.superseded).toBe(false);
    expect(fake.sent).toHaveLength(3);
    const reqA2 = fake.sent[2]!;
    expect(reqA2.paramValues).toEqual([0.2]);
    expect(reqA2.compileKey).toBe(compileKeyA);

    // Complete A2
    const outA2 = handleSamplingWorkerRequest(reqA2);
    fake.emitMessage(outA2.response);
    const rA2 = await pA2;
    expect(rA2.superseded).toBe(false);
    if (!rA2.superseded) {
      const expectedA = samplePlot3D(compiled, [0.2], 12, null);
      expect(Array.from(rA2.data[0]!.positions)).toEqual(Array.from(expectedA[0]!.positions));
    }

    // Worker compile cache compiled once and reused across both instances, with no mutable view/param state
    const stats = getWorkerCompiledCacheStats();
    expect(stats.size).toBe(1);
    expect(stats.compileCount).toBe(1);
    const cached = getWorkerCompiledCacheEntry(compileKeyA);
    expect(cached).toBeDefined();
    expect(cached?.spec.view).toEqual({ yaw: 0, pitch: 0, distance: 3 });
    expect(cached?.spec.params[0]?.value).toBe(compiled.spec.params[0]?.min);

    pool.dispose();
  });

  it("S5.1a: settles replaced pending promise per instance without disturbing another instance, and matches sync fallback", async () => {
    const fake = new FakeWorker();
    const pool = new SamplingWorkerPool({ createWorker: () => fake });
    const instanceA = allocateSamplingInstanceId("plot3d");
    const instanceB = allocateSamplingInstanceId("plot3d");
    const compileKey = buildPlot3DCompileKey(compiled.spec);

    const pA1 = pool.samplePlot3DAsync(instanceA, compiled, [0.1], 12, null, { compileKey });
    const pB1 = pool.samplePlot3DAsync(instanceB, compiled, [0.9], 12, null, { compileKey });
    const pA2 = pool.samplePlot3DAsync(instanceA, compiled, [0.2], 12, null, { compileKey });
    const pA3 = pool.samplePlot3DAsync(instanceA, compiled, [0.3], 12, null, { compileKey });

    // A2 was replaced by A3 on instanceA and immediately settled as superseded; B1 untouched
    expect(await pA2).toEqual({ superseded: true });
    expect(fake.sent).toHaveLength(2);

    fake.emitMessage(handleSamplingWorkerRequest(fake.sent[1]!).response);
    const rB1 = await pB1;
    expect(rB1.superseded).toBe(false);

    fake.emitMessage(handleSamplingWorkerRequest(fake.sent[0]!).response);
    expect((await pA1).superseded).toBe(false);
    expect(fake.sent).toHaveLength(3);
    expect(fake.sent[2]?.paramValues).toEqual([0.3]);

    fake.emitMessage(handleSamplingWorkerRequest(fake.sent[2]!).response);
    const rA3 = await pA3;
    expect(rA3.superseded).toBe(false);
    if (!rA3.superseded) {
      const expectedA3 = samplePlot3D(compiled, [0.3], 12, null);
      expect(Array.from(rA3.data[0]!.positions)).toEqual(Array.from(expectedA3[0]!.positions));
    }
    pool.dispose();

    // Sync fallback path (Worker unavailable) yields identical final values for A and B
    const syncPool = new SamplingWorkerPool({ workerCode: "" });
    const syncA1 = await syncPool.samplePlot3DAsync(instanceA, compiled, [0.1], 12, null, { compileKey });
    const syncB1 = await syncPool.samplePlot3DAsync(instanceB, compiled, [0.9], 12, null, { compileKey });
    const syncA2 = await syncPool.samplePlot3DAsync(instanceA, compiled, [0.2], 12, null, { compileKey });
    expect(syncA1.superseded).toBe(false);
    expect(syncB1.superseded).toBe(false);
    expect(syncA2.superseded).toBe(false);
    if (!syncB1.superseded && !syncA2.superseded) {
      expect(Array.from(syncB1.data[0]!.positions)).toEqual(Array.from(samplePlot3D(compiled, [0.9], 12, null)[0]!.positions));
      expect(Array.from(syncA2.data[0]!.positions)).toEqual(Array.from(samplePlot3D(compiled, [0.2], 12, null)[0]!.positions));
    }
    syncPool.dispose();

    // Compile key ignores presentation/view/initial param value but separates compile options
    const altViewSpec = {
      ...compiled.spec,
      title: "Different title",
      view: { yaw: 120, pitch: 45, distance: 5 },
      params: compiled.spec.params.map((p) => ({ ...p, value: 2.75 })),
    };
    expect(buildPlot3DCompileKey(altViewSpec)).toBe(compileKey);
    expect(buildPlot3DCompileKey(compiled.spec, { experimentalSameSignRoots: true })).not.toBe(compileKey);
  });

  it("S5.2a: preserves immutable parameter snapshots and never downgrades a pending final token with a same-revision preview", async () => {
    const fake = new FakeWorker();
    const pool = new SamplingWorkerPool({ createWorker: () => fake });
    const inst = allocateSamplingInstanceId("plot3d");
    const compileKey = buildPlot3DCompileKey(compiled.spec);

    const mutableInput = [0.2];
    const p1 = pool.samplePlot3DAsync(inst, compiled, mutableInput, 10, null, {
      compileKey,
      token: { instanceId: inst, generation: 1, revision: 1, quality: "preview" },
    });
    // Mutating caller's array after queuing must not alter the dispatched snapshot
    mutableInput[0] = 2.9;
    expect(fake.sent[0]?.paramValues).toEqual([0.2]);

    const p2Final = pool.samplePlot3DAsync(inst, compiled, [0.8], 14, null, {
      compileKey,
      token: { instanceId: inst, generation: 1, revision: 2, quality: "final" },
    });
    const p2StalePreview = pool.samplePlot3DAsync(inst, compiled, [0.8], 10, null, {
      compileKey,
      token: { instanceId: inst, generation: 1, revision: 2, quality: "preview" },
    });

    // Late same-revision preview must be immediately rejected as superseded while p2Final stays queued
    expect(await p2StalePreview).toEqual({
      superseded: true,
      token: { instanceId: inst, generation: 1, revision: 2, quality: "preview" },
    });

    fake.emitMessage(handleSamplingWorkerRequest(fake.sent[0]!).response);
    await p1;
    expect(fake.sent).toHaveLength(2);
    expect(fake.sent[1]?.paramValues).toEqual([0.8]);
    expect(fake.sent[1]?.resolution).toBe(14);

    fake.emitMessage(handleSamplingWorkerRequest(fake.sent[1]!).response);
    const r2 = await p2Final;
    expect(r2.superseded).toBe(false);
    if (!r2.superseded) {
      expect(r2.token?.quality).toBe("final");
      expect(r2.token?.revision).toBe(2);
    }
    pool.dispose();
  });

  it("S5.3a: cancelInstance settles active and pending jobs for one instance without terminating shared Worker or disturbing sibling block", async () => {
    const fake = new FakeWorker();
    const pool = new SamplingWorkerPool({ createWorker: () => fake });
    const instA = allocateSamplingInstanceId("plot3d");
    const instB = allocateSamplingInstanceId("plot3d");
    const compileKey = buildPlot3DCompileKey(compiled.spec);

    const pA1 = pool.samplePlot3DAsync(instA, compiled, [0.1], 10, null, {
      compileKey,
      token: { instanceId: instA, generation: 1, revision: 1, quality: "preview" },
    });
    const pB1 = pool.samplePlot3DAsync(instB, compiled, [0.9], 14, null, {
      compileKey,
      token: { instanceId: instB, generation: 1, revision: 1, quality: "final" },
    });
    const pA2 = pool.samplePlot3DAsync(instA, compiled, [0.2], 14, null, {
      compileKey,
      token: { instanceId: instA, generation: 1, revision: 2, quality: "final" },
    });

    expect(fake.sent).toHaveLength(2);
    expect(pool.activeCount).toBe(2);
    expect(pool.pendingCount).toBe(1);

    // Unload instance A (call twice to prove idempotency)
    pool.cancelInstance(instA);
    pool.cancelInstance(instA);

    expect(fake.terminated).toBe(false);
    expect(await pA1).toMatchObject({ superseded: true, cancelled: true });
    expect(await pA2).toMatchObject({ superseded: true, cancelled: true });
    expect(pool.activeCount).toBe(1);
    expect(pool.pendingCount).toBe(0);

    // Late worker reply for cancelled A1 is silently ignored and does not dispatch A2
    fake.emitMessage(handleSamplingWorkerRequest(fake.sent[0]!).response);
    expect(fake.sent).toHaveLength(2);

    // Sibling instance B finishes cleanly on the same shared Worker
    fake.emitMessage(handleSamplingWorkerRequest(fake.sent[1]!).response);
    const rB1 = await pB1;
    expect(rB1.superseded).toBe(false);
    if (!rB1.superseded) {
      const expectedB = samplePlot3D(compiled, [0.9], 14, null);
      expect(Array.from(rB1.data[0]!.positions)).toEqual(Array.from(expectedB[0]!.positions));
    }
    expect(pool.activeCount).toBe(0);
    expect(pool.pendingCount).toBe(0);

    pool.dispose();
    pool.dispose();
    expect(fake.terminated).toBe(true);
  });

  it("S5.3c: handles creation failure, runtime crash, duplicate responses, cancelled exclusion, and sync fallback errors without cross-instance leaks", async () => {
    // 1. Creation failure -> immediate sync fallback, no infinite retry
    const failingFactory = vi.fn(() => {
      throw new Error("CSP blocked worker creation");
    });
    const creationPool = new SamplingWorkerPool({ createWorker: failingFactory });
    const instCreate = allocateSamplingInstanceId("plot3d");
    const rCreate1 = await creationPool.samplePlot3DAsync(instCreate, compiled, [1.2], 12, null);
    const rCreate2 = await creationPool.samplePlot3DAsync(instCreate, compiled, [1.8], 12, null);
    expect(failingFactory).toHaveBeenCalledTimes(1);
    expect(rCreate1.superseded).toBe(false);
    expect(rCreate2.superseded).toBe(false);
    if (!rCreate2.superseded) {
      expect(Array.from(rCreate2.data[0]!.positions)).toEqual(
        Array.from(samplePlot3D(compiled, [1.8], 12, null)[0]!.positions),
      );
    }
    expect(creationPool.activeCount).toBe(0);
    expect(creationPool.pendingCount).toBe(0);
    creationPool.dispose();

    // 2. Duplicate response -> settles once, second message ignored
    const dupWorker = new FakeWorker();
    const dupPool = new SamplingWorkerPool({ createWorker: () => dupWorker });
    const instDup = allocateSamplingInstanceId("plot3d");
    let resolveCount = 0;
    const pDup = dupPool.samplePlot3DAsync(instDup, compiled, [0.7], 12, null).then((res) => {
      resolveCount += 1;
      return res;
    });
    const dupResp = handleSamplingWorkerRequest(dupWorker.sent[0]!).response;
    dupWorker.emitMessage(dupResp);
    dupWorker.emitMessage(dupResp); // duplicate late delivery!
    const rDup = await pDup;
    expect(rDup.superseded).toBe(false);
    expect(resolveCount).toBe(1);
    expect(dupPool.activeCount).toBe(0);
    dupPool.dispose();

    // 3. Runtime crash with sibling instances + cancelled instance + failing fallback on one broken job
    const crashWorker = new FakeWorker();
    const crashPool = new SamplingWorkerPool({ createWorker: () => crashWorker });
    const instA = allocateSamplingInstanceId("plot3d");
    const instB = allocateSamplingInstanceId("plot3d");
    const instCancelled = allocateSamplingInstanceId("plot3d");
    const instBroken = allocateSamplingInstanceId("plot3d");

    const brokenCompiled = {
      ...compiled,
      surfaces: [
        {
          type: "explicit" as const,
          z: {
            evaluate: () => {
              throw new Error("synthetic evaluator fault");
            },
          },
        },
      ],
    } as unknown as typeof compiled;

    const pA1 = crashPool.samplePlot3DAsync(instA, compiled, [0.1], 12, null);
    const pB1 = crashPool.samplePlot3DAsync(instB, compiled, [0.9], 12, null);
    const pCancel = crashPool.samplePlot3DAsync(instCancelled, compiled, [0.5], 12, null);
    const pBroken = crashPool.samplePlot3DAsync(instBroken, brokenCompiled, [0.3], 12, null);
    const pA2 = crashPool.samplePlot3DAsync(instA, compiled, [0.2], 12, null);

    // Cancel instCancelled BEFORE Worker crashes
    crashPool.cancelInstance(instCancelled);
    expect(await pCancel).toEqual({ superseded: true, cancelled: true });

    // Crash Worker -> instA falls back at 0.2, instB falls back at 0.9, instBroken reports error cleanly,
    // instCancelled is NOT re-executed, queue drains to 0!
    crashWorker.emitError();

    // Late message from already-terminated worker must be ignored
    crashWorker.emitMessage(handleSamplingWorkerRequest(crashWorker.sent[1]!).response);

    expect(await pA1).toEqual({ superseded: true });
    const rA2 = await pA2;
    const rB1 = await pB1;
    const rBroken = await pBroken;

    expect(rA2.superseded).toBe(false);
    expect(rB1.superseded).toBe(false);
    expect(rBroken.superseded).toBe(false);
    if (!rA2.superseded && !rB1.superseded && !rBroken.superseded) {
      expect(rA2.error).toBeUndefined();
      expect(rB1.error).toBeUndefined();
      expect(Array.from(rA2.data[0]!.positions)).toEqual(
        Array.from(samplePlot3D(compiled, [0.2], 12, null)[0]!.positions),
      );
      expect(Array.from(rB1.data[0]!.positions)).toEqual(
        Array.from(samplePlot3D(compiled, [0.9], 12, null)[0]!.positions),
      );
      expect(rBroken.error).toContain("synthetic evaluator fault");
    }
    expect(crashPool.activeCount).toBe(0);
    expect(crashPool.pendingCount).toBe(0);
    crashPool.dispose();
  });

  it("S5.3c: matches valid masks, positions, indices, extras, and implicit status field-for-field between Worker and main thread", () => {
    const rich = parsePlot3D("z: a * sin(x) * cos(y)", () => ({
      z: "a * sin(x) * cos(y)",
      implicit: { expr: "(x - a)/(x - 0.03) = 0", resolution: 20 },
      curves: [{ x: "cos(t)", y: "sin(t)", z: "a * t", t: [0, 3.14] }],
      points: [{ x: "a", y: 0, z: "a" }],
      vectors: [{ x: 0, y: 0, z: 0, dx: "a", dy: 1, dz: "a" }],
      x: [-1, 1],
      y: [-1, 1],
      zRange: [-1, 1],
      params: { a: [-0.5, 1, 0.25] },
      resolution: 14,
    }));
    const baseZ = { min: -1, max: 1 };
    const syncData = samplePlot3D(rich, [0.25], 14, baseZ);
    const syncExtras = samplePlot3DExtras(rich, [0.25]);
    const workerOut = handleSamplingWorkerRequest({
      id: 77,
      compileKey: buildPlot3DCompileKey(rich.spec),
      spec: rich.spec,
      paramValues: [0.25],
      resolution: 14,
      baseZRange: baseZ,
    });
    expect(workerOut.response.ok).toBe(true);
    if (workerOut.response.ok) {
      expect(workerOut.response.data).toHaveLength(syncData.length);
      for (let i = 0; i < syncData.length; i += 1) {
        const ws = workerOut.response.data[i]!;
        const ss = syncData[i]!;
        expect(Array.from(ws.valid)).toEqual(Array.from(ss.valid));
        expect(Array.from(ws.positions)).toEqual(Array.from(ss.positions));
        expect(Array.from(ws.indices ?? [])).toEqual(Array.from(ss.indices ?? []));
        expect(ws.implicitMeta).toEqual(ss.implicitMeta);
      }
      expect(workerOut.response.curvesData).toHaveLength(syncExtras.curves.length);
      expect(Array.from(workerOut.response.curvesData[0]!.positions)).toEqual(Array.from(syncExtras.curves[0]!.positions));
      expect(Array.from(workerOut.response.curvesData[0]!.valid)).toEqual(Array.from(syncExtras.curves[0]!.valid));
      expect(workerOut.response.pointsData).toEqual(syncExtras.points);
      expect(workerOut.response.vectorsData).toEqual(syncExtras.vectors);
    }
  });

  it("S9.1a: records wait/sample stage chains distinguishing ok, superseded, cancelled, and syncFallback", async () => {
    const diag = new Diagnostics({ enabled: true });
    const fake = new FakeWorker();
    const pool = new SamplingWorkerPool({ createWorker: () => fake, diagnostics: diag });

    const p1 = pool.samplePlot3DAsync("inst-1", compiled, [1], 12, null, {
      token: { instanceId: "inst-1", generation: 1, revision: 1, quality: "preview" },
    });
    const p2 = pool.samplePlot3DAsync("inst-1", compiled, [1.5], 12, null, {
      token: { instanceId: "inst-1", generation: 1, revision: 2, quality: "preview" },
    });
    const p3 = pool.samplePlot3DAsync("inst-1", compiled, [2], 14, null, {
      token: { instanceId: "inst-1", generation: 1, revision: 3, quality: "final" },
    });
    await p2;
    const req1 = fake.sent[0]!;
    const data1 = samplePlot3D(compiled, [1], 12, null);
    const extras1 = samplePlot3DExtras(compiled, [1]);
    fake.emitMessage({
      id: req1.id,
      ok: true,
      data: data1,
      curvesData: extras1.curves,
      pointsData: extras1.points,
      vectorsData: extras1.vectors,
    });
    await p1;
    pool.cancelInstance("inst-1");
    await p3;

    const events = diag.getEvents("inst-1");
    expect(events.some((e) => e.stage === "wait" && e.outcome === "superseded" && e.revision === 2)).toBe(true);
    expect(events.some((e) => e.stage === "sample" && e.outcome === "ok" && e.revision === 1)).toBe(true);
    expect(events.some((e) => e.stage === "sample" && e.outcome === "cancelled" && e.revision === 3)).toBe(true);
    expect(diag.peaksSnapshot().queueLength).toBeGreaterThanOrEqual(2);
    expect(diag.snapshot().queueReplacements).toBe(1);
    expect(diag.snapshot().workerCancellations).toBe(1);
    expect(diag.snapshot().workerHits).toBe(1);
    pool.dispose();

    const fallbackDiag = new Diagnostics({ enabled: true });
    const fallbackPool = new SamplingWorkerPool({ workerCode: "", diagnostics: fallbackDiag });
    await fallbackPool.samplePlot3DAsync("inst-fb", compiled, [1], 12, null, {
      token: { instanceId: "inst-fb", generation: 1, revision: 1, quality: "final" },
    });
    expect(fallbackDiag.snapshot().workerFallbacks).toBe(1);
    expect(fallbackDiag.getEvents("inst-fb").some((e) => e.stage === "sample" && e.outcome === "syncFallback")).toBe(true);
    fallbackPool.dispose();
  });

  it("S10.7b: decodes gz-compressed worker code lazily via DecompressionStream and falls back safely on invalid payloads", async () => {
    // 1. Invalid gzip payload gracefully falls back to sync sampling without throwing
    const badGzPool = new SamplingWorkerPool({ workerCode: "gz:not-valid-base64!!!" });
    const badRes1 = await badGzPool.samplePlot3DAsync("gz-bad", compiled, [1], 12, null);
    const badRes2 = await badGzPool.samplePlot3DAsync("gz-bad", compiled, [1.5], 12, null);
    expect(badRes1.superseded).toBe(false);
    expect(badRes2.superseded).toBe(false);
    if (!badRes2.superseded) {
      expect(Array.from(badRes2.data[0]!.positions)).toEqual(
        Array.from(samplePlot3D(compiled, [1.5], 12, null)[0]!.positions),
      );
    }
    badGzPool.dispose();

    // 2. Valid gzip payload decodes cleanly when DecompressionStream is available and invokes Worker on subsequent calls
    if (typeof CompressionStream === "function" && typeof DecompressionStream === "function") {
      const createdCodes: string[] = [];
      const origWorker = globalThis.Worker;
      const origCreateObjectURL = URL.createObjectURL;
      const origRevokeObjectURL = URL.revokeObjectURL;
      const fake = new FakeWorker();

      const rawWorker = "self.addEventListener('message', () => {});";
      const cs = new Blob([rawWorker]).stream().pipeThrough(new CompressionStream("gzip"));
      const buf = new Uint8Array(await new Response(cs).arrayBuffer());
      let binary = "";
      for (let i = 0; i < buf.length; i += 1) binary += String.fromCharCode(buf[i]!);
      const gzEncoded = `gz:${btoa(binary)}`;

      globalThis.Worker = class {
        constructor() {
          createdCodes.push("created");
          return fake as unknown as Worker;
        }
      } as unknown as typeof Worker;
      URL.createObjectURL = () => "blob:s10-gz-test";
      URL.revokeObjectURL = () => undefined;

      try {
        const pool = new SamplingWorkerPool({ workerCode: gzEncoded });
        // First call kicks off async decode and returns sync fallback immediately
        const r1 = await pool.samplePlot3DAsync("gz-ok", compiled, [1], 12, null);
        expect(r1.superseded).toBe(false);
        // Yield to allow DecompressionStream promise to settle
        await new Promise((resolve) => setTimeout(resolve, 20));
        // Second call uses the decoded Worker directly
        const p2 = pool.samplePlot3DAsync("gz-ok", compiled, [2], 12, null);
        expect(createdCodes).toHaveLength(1);
        expect(fake.sent).toHaveLength(1);
        fake.emitMessage(handleSamplingWorkerRequest(fake.sent[0]!).response);
        const r2 = await p2;
        expect(r2.superseded).toBe(false);
        pool.dispose();
      } finally {
        globalThis.Worker = origWorker;
        URL.createObjectURL = origCreateObjectURL;
        URL.revokeObjectURL = origRevokeObjectURL;
      }
    }
  });
});
