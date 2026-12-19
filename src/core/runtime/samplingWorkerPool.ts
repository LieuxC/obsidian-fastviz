import type { CompiledPlot3D } from "../config/plot3dConfig";
import { samplePlot3D, samplePlot3DExtras } from "./plotModel";
import type { SamplingWorkerRequest, SamplingWorkerResponse } from "./samplingWorkerEntry";
import type { Curve3DData, Point3DData, Range, SurfaceData, Vector3DData } from "../types";

declare const __FASTVIZ_WORKER_CODE__: string | undefined;

export type SamplePlot3DAsyncResult =
  | { superseded: true }
  | {
      superseded: false;
      data: SurfaceData[];
      curvesData: Curve3DData[];
      pointsData: Point3DData[];
      vectorsData: Vector3DData[];
    };

export interface WorkerLike {
  postMessage(message: SamplingWorkerRequest): void;
  terminate(): void;
  addEventListener(type: "message", listener: (event: { data: SamplingWorkerResponse }) => void): void;
  addEventListener(type: "error", listener: (event: unknown) => void): void;
}

export interface SamplingWorkerPoolOptions {
  workerCode?: string;
  createWorker?: (code: string) => WorkerLike;
}

interface QueuedJob {
  key: string;
  compiled: CompiledPlot3D;
  paramValues: number[];
  resolution: number;
  baseZRange: Range | null;
  resolve: (result: SamplePlot3DAsyncResult) => void;
}

interface ActiveJob extends QueuedJob {
  id: number;
}

function runSyncFallback(
  compiled: CompiledPlot3D,
  paramValues: number[],
  resolution: number,
  baseZRange: Range | null,
): SamplePlot3DAsyncResult {
  const data = samplePlot3D(compiled, paramValues, resolution, baseZRange);
  const extras = samplePlot3DExtras(compiled, paramValues);
  return {
    superseded: false,
    data,
    curvesData: extras.curves,
    pointsData: extras.points,
    vectorsData: extras.vectors,
  };
}

function getInjectedWorkerCode(): string {
  try {
    return typeof __FASTVIZ_WORKER_CODE__ === "string" ? __FASTVIZ_WORKER_CODE__ : "";
  } catch {
    return "";
  }
}

export class SamplingWorkerPool {
  private readonly code: string;
  private readonly createWorkerFn?: (code: string) => WorkerLike;
  private worker: WorkerLike | null = null;
  private objectUrl: string | null = null;
  private workerFailed = false;
  private disposed = false;
  private nextRequestId = 1;
  private readonly activeById = new Map<number, ActiveJob>();
  private readonly activeKeyToId = new Map<string, number>();
  private readonly pendingByKey = new Map<string, QueuedJob>();

  constructor(options: SamplingWorkerPoolOptions = {}) {
    this.code = options.workerCode ?? getInjectedWorkerCode();
    this.createWorkerFn = options.createWorker;
  }

  samplePlot3DAsync(
    key: string,
    compiled: CompiledPlot3D,
    paramValues: number[],
    resolution: number,
    baseZRange: Range | null,
  ): Promise<SamplePlot3DAsyncResult> {
    if (this.disposed) {
      return Promise.resolve({ superseded: true });
    }

    const worker = this.ensureWorker();
    if (worker === null) {
      return Promise.resolve(runSyncFallback(compiled, paramValues, resolution, baseZRange));
    }

    return new Promise<SamplePlot3DAsyncResult>((resolve) => {
      const job: QueuedJob = {
        key,
        compiled,
        paramValues: [...paramValues],
        resolution,
        baseZRange: baseZRange === null ? null : { ...baseZRange },
        resolve,
      };

      if (this.activeKeyToId.has(key)) {
        const previousPending = this.pendingByKey.get(key);
        if (previousPending !== undefined) {
          previousPending.resolve({ superseded: true });
        }
        this.pendingByKey.set(key, job);
        return;
      }

      this.dispatchJob(worker, job);
    });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.terminateWorker();

    for (const active of this.activeById.values()) {
      active.resolve({ superseded: true });
    }
    this.activeById.clear();
    this.activeKeyToId.clear();

    for (const pending of this.pendingByKey.values()) {
      pending.resolve({ superseded: true });
    }
    this.pendingByKey.clear();
  }

  private ensureWorker(): WorkerLike | null {
    if (this.disposed || this.workerFailed) return null;
    if (this.worker !== null) return this.worker;

    if (this.createWorkerFn !== undefined) {
      try {
        const worker = this.createWorkerFn(this.code);
        this.attachWorkerListeners(worker);
        this.worker = worker;
        return worker;
      } catch {
        this.workerFailed = true;
        return null;
      }
    }

    if (
      this.code.length === 0
      || typeof Worker === "undefined"
      || typeof Blob === "undefined"
      || typeof URL === "undefined"
      || typeof URL.createObjectURL !== "function"
    ) {
      return null;
    }

    let url: string | null = null;
    try {
      const blob = new Blob([this.code], { type: "application/javascript" });
      url = URL.createObjectURL(blob);
      const worker = new Worker(url);
      this.objectUrl = url;
      this.attachWorkerListeners(worker);
      this.worker = worker;
      return worker;
    } catch {
      if (url !== null) {
        try {
          URL.revokeObjectURL(url);
        } catch {
          // Ignore revoke failure during fallback.
        }
      }
      this.workerFailed = true;
      return null;
    }
  }

  private attachWorkerListeners(worker: WorkerLike): void {
    worker.addEventListener("message", (event) => this.handleWorkerMessage(event.data));
    worker.addEventListener("error", () => this.handleWorkerFailure());
  }

  private dispatchJob(worker: WorkerLike, job: QueuedJob): void {
    const id = this.nextRequestId++;
    const active: ActiveJob = { ...job, id };
    this.activeById.set(id, active);
    this.activeKeyToId.set(job.key, id);

    try {
      worker.postMessage({
        id,
        cacheKey: job.key,
        spec: job.compiled.spec,
        paramValues: job.paramValues,
        resolution: job.resolution,
        baseZRange: job.baseZRange,
      });
    } catch {
      this.activeById.delete(id);
      this.activeKeyToId.delete(job.key);
      this.workerFailed = true;
      this.terminateWorker();
      job.resolve(runSyncFallback(job.compiled, job.paramValues, job.resolution, job.baseZRange));
      this.flushAllWithSyncFallback();
    }
  }

  private handleWorkerMessage(response: SamplingWorkerResponse): void {
    if (this.disposed) return;
    const active = this.activeById.get(response.id);
    if (active === undefined) return;
    this.activeById.delete(response.id);
    if (this.activeKeyToId.get(active.key) === response.id) {
      this.activeKeyToId.delete(active.key);
    }

    if (response.ok) {
      active.resolve({
        superseded: false,
        data: response.data,
        curvesData: response.curvesData,
        pointsData: response.pointsData,
        vectorsData: response.vectorsData,
      });
    } else {
      active.resolve(runSyncFallback(active.compiled, active.paramValues, active.resolution, active.baseZRange));
    }

    const nextPending = this.pendingByKey.get(active.key);
    if (nextPending !== undefined) {
      this.pendingByKey.delete(active.key);
      const worker = this.ensureWorker();
      if (worker !== null) {
        this.dispatchJob(worker, nextPending);
      } else {
        nextPending.resolve(
          runSyncFallback(nextPending.compiled, nextPending.paramValues, nextPending.resolution, nextPending.baseZRange),
        );
      }
    }
  }

  private handleWorkerFailure(): void {
    if (this.disposed) return;
    this.workerFailed = true;
    this.terminateWorker();
    this.flushAllWithSyncFallback();
  }

  private flushAllWithSyncFallback(): void {
    const remainingActive = [...this.activeById.values()];
    this.activeById.clear();
    this.activeKeyToId.clear();
    const remainingPending = [...this.pendingByKey.values()];
    this.pendingByKey.clear();

    const pendingKeys = new Set(remainingPending.map((job) => job.key));
    for (const job of remainingActive) {
      if (pendingKeys.has(job.key)) {
        job.resolve({ superseded: true });
      } else {
        job.resolve(runSyncFallback(job.compiled, job.paramValues, job.resolution, job.baseZRange));
      }
    }
    for (const job of remainingPending) {
      job.resolve(runSyncFallback(job.compiled, job.paramValues, job.resolution, job.baseZRange));
    }
  }

  private terminateWorker(): void {
    if (this.worker !== null) {
      try {
        this.worker.terminate();
      } catch {
        // Ignore termination failure.
      }
      this.worker = null;
    }
    if (this.objectUrl !== null) {
      try {
        URL.revokeObjectURL(this.objectUrl);
      } catch {
        // Ignore URL revoke failure.
      }
      this.objectUrl = null;
    }
  }
}
