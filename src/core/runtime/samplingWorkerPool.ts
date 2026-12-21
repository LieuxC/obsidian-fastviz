import type { CompiledPlot3D } from "../config/plot3dConfig";
import { hashString } from "../hash";
import type { Diagnostics, DiagnosticOutcome } from "./diagnostics";
import { samplePlot3D, samplePlot3DExtras } from "./plotModel";
import type { SamplingWorkerRequest, SamplingWorkerResponse } from "./samplingWorkerEntry";
import type {
  Curve3DData,
  FrameVersionToken,
  Plot3DSpec,
  Point3DData,
  Range,
  SurfaceData,
  Vector3DData,
} from "../types";

declare const __FASTVIZ_WORKER_CODE__: string | undefined;

let nextSamplingInstanceSeq = 0;

/** Allocates a unique per-mount runtime instance ID for async sampling queues. */
export function allocateSamplingInstanceId(prefix = "plot3d"): string {
  nextSamplingInstanceSeq += 1;
  return `${prefix}-inst-${nextSamplingInstanceSeq}`;
}

/**
 * Derives an immutable compile cache key strictly from compile-relevant spec fields
 * and compile options (never from file path, instance ID, mutable param values, or camera view).
 */
export function buildPlot3DCompileKey(
  spec: Plot3DSpec,
  options?: { experimentalSameSignRoots?: boolean },
): string {
  const payload = JSON.stringify({
    x: spec.x,
    y: spec.y,
    z: spec.z,
    resolution: spec.resolution,
    paramNames: spec.params.map((param) => param.name),
    surfaces: spec.surfaces.map((surface) => (
      surface.type === "explicit"
        ? { type: surface.type, z: surface.z, resolution: surface.resolution ?? null }
        : surface.type === "implicit"
          ? { type: surface.type, expr: surface.expr, iso: surface.iso ?? null, resolution: surface.resolution ?? null }
          : {
              type: surface.type,
              x: surface.x,
              y: surface.y,
              z: surface.z,
              u: surface.u,
              v: surface.v,
              resolution: surface.resolution ?? null,
            }
    )),
    curves: (spec.curves ?? []).map((curve) => ({
      x: curve.x,
      y: curve.y,
      z: curve.z,
      t: curve.t,
    })),
    points: (spec.points ?? []).map((point) => ({
      x: point.x,
      y: point.y,
      z: point.z,
    })),
    vectors: (spec.vectors ?? []).map((vec) => ({
      x: vec.x,
      y: vec.y,
      z: vec.z,
      dx: vec.dx,
      dy: vec.dy,
      dz: vec.dz,
    })),
    experimentalSameSignRoots: options?.experimentalSameSignRoots === true,
  });
  return `compile::${hashString(payload)}`;
}

export interface SamplePlot3DAsyncOptions {
  compileKey?: string;
  experimentalSameSignRoots?: boolean;
  token?: FrameVersionToken;
}

export type SamplePlot3DAsyncResult =
  | { superseded: true; cancelled?: boolean; token?: FrameVersionToken }
  | {
      superseded: false;
      /** Set when both Worker execution and synchronous fallback failed. */
      error?: string;
      token?: FrameVersionToken;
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
  diagnostics?: Diagnostics;
}

interface QueuedJob {
  a: string;
  b: string;
  c: CompiledPlot3D;
  d: readonly number[];
  e: number;
  f: Range | null;
  g: boolean;
  h: FrameVersionToken | undefined;
  i: number;
  j: (result: SamplePlot3DAsyncResult) => void;
}

interface ActiveJob extends QueuedJob {
  k: number;
  l: number;
}

function shouldKeepExistingPending(existing: FrameVersionToken | undefined, incoming: FrameVersionToken | undefined): boolean {
  if (existing === undefined || incoming === undefined) return false;
  if (existing.generation !== incoming.generation) {
    return incoming.generation < existing.generation;
  }
  if (incoming.revision < existing.revision) return true;
  if (incoming.revision === existing.revision && existing.quality === "final" && incoming.quality !== "final") {
    return true;
  }
  return false;
}

function runSyncFallback(
  compiled: CompiledPlot3D,
  paramValues: readonly number[],
  resolution: number,
  baseZRange: Range | null,
  experimentalSameSignRoots = false,
  token?: FrameVersionToken,
): SamplePlot3DAsyncResult {
  try {
    const paramsCopy = [...paramValues];
    const data = samplePlot3D(
      compiled,
      paramsCopy,
      resolution,
      baseZRange,
      {
        ...(experimentalSameSignRoots ? { experimentalSameSignRoots: true } : {}),
        ...(token !== undefined ? { quality: token.quality } : {}),
      },
    );
    const extras = samplePlot3DExtras(compiled, paramsCopy);
    return {
      superseded: false,
      ...(token !== undefined ? { token } : {}),
      data,
      curvesData: extras.curves,
      pointsData: extras.points,
      vectorsData: extras.vectors,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      superseded: false,
      error: message,
      ...(token !== undefined ? { token } : {}),
      data: [],
      curvesData: [],
      pointsData: [],
      vectorsData: [],
    };
  }
}

function makeSuperseded(token?: FrameVersionToken, cancelled?: boolean): SamplePlot3DAsyncResult {
  return {
    superseded: true,
    ...(cancelled === true ? { cancelled: true } : {}),
    ...(token !== undefined ? { token } : {}),
  };
}

function getInjectedWorkerCode(): string {
  try {
    return typeof __FASTVIZ_WORKER_CODE__ === "string" ? __FASTVIZ_WORKER_CODE__ : "";
  } catch {
    return "";
  }
}

const GZIP_PREFIX = "gz:";

async function decodeGzipWorkerCode(encoded: string): Promise<string | null> {
  if (typeof DecompressionStream !== "function" || typeof atob !== "function" || typeof Response !== "function") {
    return null;
  }
  try {
    const binary = atob(encoded.slice(GZIP_PREFIX.length));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
    return await new Response(stream).text();
  } catch {
    return null;
  }
}

export class SamplingWorkerPool {
  private _a: string;
  private readonly _b?: (code: string) => WorkerLike;
  private readonly _c?: Diagnostics;
  private _d: WorkerLike | null = null;
  private _e: string | null = null;
  private _f = false;
  private _g = false;
  private _h = 1;
  private _decoding = false;
  private readonly _i = new Map<number, ActiveJob>();
  private readonly _j = new Map<string, number>();
  private readonly _k = new Map<string, QueuedJob>();

  constructor(options: SamplingWorkerPoolOptions = {}) {
    this._a = options.workerCode ?? getInjectedWorkerCode();
    this._b = options.createWorker;
    this._c = options.diagnostics;
  }

  samplePlot3DAsync(
    instanceId: string,
    compiled: CompiledPlot3D,
    paramValues: readonly number[],
    resolution: number,
    baseZRange: Range | null,
    options?: SamplePlot3DAsyncOptions,
  ): Promise<SamplePlot3DAsyncResult> {
    const token = options?.token;
    if (this._g) {
      return Promise.resolve(token !== undefined ? { superseded: true, token } : { superseded: true });
    }

    const experimentalSameSignRoots = options?.experimentalSameSignRoots === true;
    const compileKey = options?.compileKey ?? buildPlot3DCompileKey(compiled.spec, { experimentalSameSignRoots });
    const clonedParams = Object.freeze([...paramValues]);
    const clonedBaseZRange = baseZRange === null ? null : { ...baseZRange };

    const worker = this._l();
    if (worker === null) {
      return Promise.resolve(
        this._s(
          instanceId,
          compiled,
          clonedParams,
          resolution,
          clonedBaseZRange,
          experimentalSameSignRoots,
          token,
        ),
      );
    }

    const enqueuedAt = this._c?.isEnabled() ? this._c.now() : 0;
    return new Promise<SamplePlot3DAsyncResult>((resolve) => {
      let settled = false;
      const resolveOnce = (result: SamplePlot3DAsyncResult): void => {
        if (settled) return;
        settled = true;
        resolve(result);
      };
      const job: QueuedJob = {
        a: instanceId,
        b: compileKey,
        c: compiled,
        d: clonedParams,
        e: resolution,
        f: clonedBaseZRange,
        g: experimentalSameSignRoots,
        h: token,
        i: enqueuedAt,
        j: resolveOnce,
      };

      if (this._j.has(instanceId)) {
        const previousPending = this._k.get(instanceId);
        if (previousPending !== undefined) {
          this._c?.inc("queueReplacements");
          if (shouldKeepExistingPending(previousPending.h, job.h)) {
            this._v("wait", job, 0, "superseded");
            resolveOnce(makeSuperseded(token));
            return;
          }
          this._v("wait", previousPending, this._t(previousPending.i), "superseded");
          previousPending.j(makeSuperseded(previousPending.h));
        }
        this._k.set(instanceId, job);
        this._u();
        return;
      }

      this._n(worker, job);
    });
  }

  cancelInstance(instanceId: string): void {
    const pending = this._k.get(instanceId);
    if (pending !== undefined) {
      this._k.delete(instanceId);
      this._c?.inc("workerCancellations");
      this._v("wait", pending, this._t(pending.i), "cancelled");
      pending.j(makeSuperseded(pending.h, true));
    }

    const activeId = this._j.get(instanceId);
    if (activeId !== undefined) {
      this._j.delete(instanceId);
      const active = this._i.get(activeId);
      if (active !== undefined) {
        this._i.delete(activeId);
        this._c?.inc("workerCancellations");
        this._v("sample", active, this._t(active.l), "cancelled");
        active.j(makeSuperseded(active.h, true));
      }
    }
  }

  get activeCount(): number { return this._i.size; }
  get pendingCount(): number { return this._k.size; }

  dispose(): void {
    if (this._g) return;
    this._g = true;
    this._w();
    for (const job of this._i.values()) job.j(makeSuperseded(job.h, true));
    this._i.clear();
    this._j.clear();
    for (const job of this._k.values()) job.j(makeSuperseded(job.h, true));
    this._k.clear();
  }

  private _l(): WorkerLike | null {
    if (this._g || this._f) return null;
    if (this._d !== null) return this._d;

    if (this._b !== undefined) {
      try {
        const worker = this._b(this._a);
        this._m(worker);
        this._d = worker;
        return worker;
      } catch {
        this._f = true;
        return null;
      }
    }

    if (this._a.startsWith(GZIP_PREFIX)) {
      if (!this._decoding) {
        this._decoding = true;
        void decodeGzipWorkerCode(this._a).then((decoded) => {
          this._decoding = false;
          if (this._g) return;
          if (decoded === null || decoded.length === 0) {
            this._f = true;
            return;
          }
          this._a = decoded;
        });
      }
      return null;
    }

    if (
      this._a.length === 0
      || typeof Worker === "undefined"
      || typeof Blob === "undefined"
      || typeof URL === "undefined"
      || typeof URL.createObjectURL !== "function"
    ) {
      return null;
    }

    let url: string | null = null;
    try {
      const blob = new Blob([this._a], { type: "application/javascript" });
      url = URL.createObjectURL(blob);
      const worker = new Worker(url);
      this._e = url;
      this._m(worker);
      this._d = worker;
      return worker;
    } catch {
      if (url !== null) {
        try {
          URL.revokeObjectURL(url);
        } catch {
          // Ignore revoke failure during fallback.
        }
      }
      this._f = true;
      return null;
    }
  }

  private _m(worker: WorkerLike): void {
    worker.addEventListener("message", (event) => this._o(worker, event.data));
    worker.addEventListener("error", () => this._p(worker));
  }

  private _n(worker: WorkerLike, job: QueuedJob): void {
    const id = this._h++;
    const now = this._c?.isEnabled() ? this._c.now() : 0;
    if (this._c?.isEnabled()) {
      this._v("wait", job, Math.max(0, now - job.i), "ok");
    }
    const active: ActiveJob = { ...job, k: id, l: now };
    this._i.set(id, active);
    this._j.set(job.a, id);
    this._u();

    try {
      worker.postMessage({
        id,
        compileKey: job.b,
        cacheKey: job.b,
        spec: job.c.spec,
        paramValues: [...job.d],
        resolution: job.e,
        baseZRange: job.f,
        ...(job.h !== undefined ? { quality: job.h.quality } : {}),
        ...(job.g ? { experimentalSameSignRoots: true } : {}),
      });
    } catch {
      this._i.delete(id);
      if (this._j.get(job.a) === id) {
        this._j.delete(job.a);
      }
      this._f = true;
      this._w();
      job.j(this._r(job));
      this._q();
    }
  }

  private _o(sourceWorker: WorkerLike, response: SamplingWorkerResponse): void {
    if (this._g || sourceWorker !== this._d) return;
    const active = this._i.get(response.id);
    if (active === undefined) return;
    this._i.delete(response.id);
    if (this._j.get(active.a) === response.id) {
      this._j.delete(active.a);
    }

    if (response.ok) {
      this._c?.inc("workerHits");
      this._v("sample", active, this._t(active.l), "ok");
      active.j({
        superseded: false,
        ...(active.h !== undefined ? { token: active.h } : {}),
        data: response.data,
        curvesData: response.curvesData,
        pointsData: response.pointsData,
        vectorsData: response.vectorsData,
      });
    } else {
      active.j(this._r(active));
    }

    const nextPending = this._k.get(active.a);
    if (nextPending !== undefined) {
      this._k.delete(active.a);
      const worker = this._l();
      if (worker !== null) this._n(worker, nextPending);
      else nextPending.j(this._r(nextPending));
    }
  }

  private _p(sourceWorker: WorkerLike): void {
    if (this._g || sourceWorker !== this._d) return;
    this._f = true;
    this._w();
    this._q();
  }

  private _q(): void {
    const remainingActive = [...this._i.values()];
    this._i.clear();
    this._j.clear();
    const remainingPending = [...this._k.values()];
    this._k.clear();

    const pendingInstances = new Set(remainingPending.map((job) => job.a));
    for (const job of remainingActive) {
      if (pendingInstances.has(job.a)) {
        this._c?.inc("queueReplacements");
        this._v("sample", job, this._t(job.l), "superseded");
        job.j(makeSuperseded(job.h));
      } else {
        job.j(this._r(job));
      }
    }
    for (const job of remainingPending) {
      job.j(this._r(job));
    }
  }

  private _r(job: QueuedJob): SamplePlot3DAsyncResult {
    return this._s(job.a, job.c, job.d, job.e, job.f, job.g, job.h);
  }

  private _s(
    instanceId: string,
    compiled: CompiledPlot3D,
    paramValues: readonly number[],
    resolution: number,
    baseZRange: Range | null,
    experimentalSameSignRoots: boolean,
    token?: FrameVersionToken,
  ): SamplePlot3DAsyncResult {
    const diag = this._c;
    diag?.inc("workerFallbacks");
    const trace = diag !== undefined && diag.isEnabled();
    const t0 = trace ? diag.now() : 0;
    const result = runSyncFallback(compiled, paramValues, resolution, baseZRange, experimentalSameSignRoots, token);
    if (trace) {
      diag.recordStage("sample", diag.now() - t0, {
        instanceId,
        generation: token?.generation,
        revision: token?.revision,
        quality: token?.quality,
        outcome: !result.superseded && result.error !== undefined ? "error" : "syncFallback",
        work: resolution,
      });
    }
    return result;
  }

  private _t(start: number): number {
    return this._c?.isEnabled() ? Math.max(0, this._c.now() - start) : 0;
  }

  private _u(): void {
    this._c?.observePeak("queueLength", this._i.size + this._k.size);
  }

  private _v(
    stage: "wait" | "sample",
    job: QueuedJob,
    durationMs: number,
    outcome: DiagnosticOutcome,
  ): void {
    if (this._c?.isEnabled() !== true) return;
    this._c.recordStage(stage, durationMs, {
      instanceId: job.a,
      generation: job.h?.generation,
      revision: job.h?.revision,
      quality: job.h?.quality,
      outcome,
      work: stage === "wait" ? this._i.size + this._k.size : job.e,
    });
  }

  private _w(): void {
    if (this._d !== null) {
      try {
        this._d.terminate();
      } catch {
        // Ignore termination failure.
      }
      this._d = null;
    }
    if (this._e !== null) {
      try {
        URL.revokeObjectURL(this._e);
      } catch {
        // Ignore URL revoke failure.
      }
      this._e = null;
    }
  }
}
