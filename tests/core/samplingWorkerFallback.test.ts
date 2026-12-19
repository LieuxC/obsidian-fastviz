import { describe, expect, it, vi } from "vitest";
import { parsePlot3D } from "../../src/core/config/plot3dConfig";
import { samplePlot3D, samplePlot3DExtras } from "../../src/core/runtime/plotModel";
import type { SamplingWorkerRequest, SamplingWorkerResponse } from "../../src/core/runtime/samplingWorkerEntry";
import { SamplingWorkerPool, type WorkerLike } from "../../src/core/runtime/samplingWorkerPool";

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
});
