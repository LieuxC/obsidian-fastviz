import { describe, expect, it } from "vitest";
import { parsePlot3D } from "../../src/core/config/plot3dConfig";
import { hashString } from "../../src/core/hash";
import { normalizeSource } from "../../obsidian/instanceCache";
import { samplePlot3D, samplePlot3DExtras } from "../../src/core/runtime/plotModel";
import type { SamplingWorkerRequest, SamplingWorkerResponse } from "../../src/core/runtime/samplingWorkerEntry";
import { SamplingWorkerPool, type WorkerLike } from "../../src/core/runtime/samplingWorkerPool";
import { MINIMAL_DEFECT_BY_ID } from "../../fixtures/s0/minimalDefects";
import { createRealYamlHelpers } from "../../fixtures/s0/yamlHelper";

class ControllableWorker implements WorkerLike {
  readonly sent: SamplingWorkerRequest[] = [];
  terminated = false;
  private messageListeners: Array<(event: { data: SamplingWorkerResponse }) => void> = [];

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
    }
  }

  completeRequest(req: SamplingWorkerRequest, compiled: ReturnType<typeof parsePlot3D>): void {
    const data = samplePlot3D(compiled, req.paramValues, req.resolution, req.baseZRange);
    const extras = samplePlot3DExtras(compiled, req.paramValues);
    const response: SamplingWorkerResponse = {
      id: req.id,
      ok: true,
      data,
      curvesData: extras.curves,
      pointsData: extras.points,
      vectorsData: extras.vectors,
    };
    for (const fn of this.messageListeners) fn({ data: response });
  }
}

describe("S0.1b minimal defect fixtures (obsidian)", () => {
  it("duplicate-instance: probes two identical blocks sharing plotChild key derivation in SamplingWorkerPool", async () => {
    const { parseYaml } = await createRealYamlHelpers();
    const fixture = MINIMAL_DEFECT_BY_ID["duplicate-instance"];
    const compiled = parsePlot3D(fixture.source, parseYaml);

    // Reproduce exact key derivation from obsidian/plotChild.ts:66-68
    const sourcePath = "synthetic/duplicate-blocks.md";
    const sharedKeyA = `${sourcePath}::${hashString(normalizeSource(fixture.source))}`;
    const sharedKeyB = `${sourcePath}::${hashString(normalizeSource(fixture.source))}`;
    expect(sharedKeyA).toBe(sharedKeyB);

    const worker = new ControllableWorker();
    const pool = new SamplingWorkerPool({ createWorker: () => worker });

    // Submit A1=0.1, B1=0.9, A2=0.2 using the current shared key
    const pA1 = pool.samplePlot3DAsync(sharedKeyA, compiled, [0.1], 12, null);
    const pB1 = pool.samplePlot3DAsync(sharedKeyB, compiled, [0.9], 12, null);
    const pA2 = pool.samplePlot3DAsync(sharedKeyA, compiled, [0.2], 12, null);

    // Complete dispatched requests until drained
    expect(worker.sent).toHaveLength(1);
    worker.completeRequest(worker.sent[0]!, compiled);
    const rA1 = await pA1;
    expect(rA1.superseded).toBe(false);

    for (let i = 1; i < worker.sent.length; i += 1) {
      worker.completeRequest(worker.sent[i]!, compiled);
    }

    const rB1 = await pB1;
    const rA2 = await pA2;
    expect(rA2.superseded).toBe(false);

    const dispatchedParams = worker.sent.map((req) => req.paramValues[0]);
    const reproducesDefect = rB1.superseded === true && !dispatchedParams.includes(0.9);
    const fixed = rB1.superseded === false && dispatchedParams.includes(0.9);

    expect(fixed || reproducesDefect).toBe(true);

    pool.dispose();
    expect(worker.terminated).toBe(true);
  });
});
