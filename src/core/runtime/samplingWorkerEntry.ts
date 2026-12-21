import { compilePlot3DSpec, type CompiledPlot3D } from "../config/compilePlot3D";
import { samplePlot3D, samplePlot3DExtras } from "./plotModel";
import type {
  Curve3DData,
  FrameQuality,
  Plot3DSpec,
  Point3DData,
  Range,
  SurfaceData,
  Vector3DData,
} from "../types";

export interface SamplingWorkerRequest {
  id: number;
  compileKey?: string;
  /** Legacy alias kept for backward compatibility; prefer compileKey. */
  cacheKey?: string;
  spec: Plot3DSpec;
  paramValues: number[];
  resolution: number;
  baseZRange: Range | null;
  quality?: FrameQuality;
  experimentalSameSignRoots?: boolean;
}

export type SamplingWorkerResponse =
  | {
      id: number;
      ok: true;
      data: SurfaceData[];
      curvesData: Curve3DData[];
      pointsData: Point3DData[];
      vectorsData: Vector3DData[];
    }
  | {
      id: number;
      ok: false;
      message: string;
    };

interface WorkerGlobalScopeLike {
  addEventListener(type: "message", listener: (event: MessageEvent<SamplingWorkerRequest>) => void): void;
  postMessage(message: SamplingWorkerResponse, transfer: Transferable[]): void;
}

const MAX_COMPILED_CACHE = 16;
const compiledCache = new Map<string, CompiledPlot3D>();
let workerCompileCount = 0;

/**
 * Strips mutable runtime/presentation fields (param values, camera view, style, etc.)
 * so shared compiled cache entries never hold per-instance mutable state.
 */
function createImmutableCompileSpec(spec: Plot3DSpec): Plot3DSpec {
  const cleanParams = spec.params.map((param) => Object.freeze({
    name: param.name,
    min: param.min,
    max: param.max,
    value: param.min,
    step: param.step,
  }));
  const cleanSpec: Plot3DSpec = {
    kind: "plot3d",
    title: "",
    surfaces: spec.surfaces,
    x: Object.freeze({ min: spec.x.min, max: spec.x.max }),
    y: Object.freeze({ min: spec.y.min, max: spec.y.max }),
    z: spec.z === null ? null : Object.freeze({ min: spec.z.min, max: spec.z.max }),
    params: cleanParams,
    resolution: spec.resolution,
    height: spec.height,
    colormap: spec.colormap,
    wireframe: false,
    view: Object.freeze({ yaw: 0, pitch: 0, distance: 3 }),
    readout: [],
    ...(spec.curves !== undefined ? { curves: spec.curves } : {}),
    ...(spec.points !== undefined ? { points: spec.points } : {}),
    ...(spec.vectors !== undefined ? { vectors: spec.vectors } : {}),
  };
  return Object.freeze(cleanSpec);
}

function compileSpecInWorker(spec: Plot3DSpec): CompiledPlot3D {
  const cleanSpec = createImmutableCompileSpec(spec);
  return Object.freeze(compilePlot3DSpec(cleanSpec, { includeReadout: false }));
}

function getCompiled(compileKey: string, spec: Plot3DSpec): CompiledPlot3D {
  const existing = compiledCache.get(compileKey);
  if (existing !== undefined) return existing;
  workerCompileCount += 1;
  const compiled = compileSpecInWorker(spec);
  if (compiledCache.size >= MAX_COMPILED_CACHE) {
    const oldest = compiledCache.keys().next().value;
    if (oldest !== undefined) compiledCache.delete(oldest);
  }
  compiledCache.set(compileKey, compiled);
  return compiled;
}

export function clearWorkerCompiledCache(): void {
  compiledCache.clear();
  workerCompileCount = 0;
}

export function getWorkerCompiledCacheStats(): {
  size: number;
  keys: string[];
  compileCount: number;
} {
  return {
    size: compiledCache.size,
    keys: [...compiledCache.keys()],
    compileCount: workerCompileCount,
  };
}

export function getWorkerCompiledCacheEntry(compileKey: string): CompiledPlot3D | undefined {
  return compiledCache.get(compileKey);
}

function collectTransferables(data: readonly SurfaceData[], curvesData: readonly Curve3DData[]): Transferable[] {
  const buffers = new Set<ArrayBuffer>();
  const addView = (view: ArrayBufferView | undefined): void => {
    if (view !== undefined && view.buffer instanceof ArrayBuffer) {
      buffers.add(view.buffer);
    }
  };
  for (const surface of data) {
    addView(surface.positions);
    addView(surface.valid);
    addView(surface.indices);
    addView(surface.normals);
  }
  for (const curve of curvesData) {
    addView(curve.positions);
    addView(curve.valid);
  }
  return [...buffers];
}

export function handleSamplingWorkerRequest(
  req: SamplingWorkerRequest,
): { response: SamplingWorkerResponse; transfer: Transferable[] } {
  try {
    const compileKey = req.compileKey ?? req.cacheKey ?? "";
    const compiled = getCompiled(compileKey, req.spec);
    const data = samplePlot3D(
      compiled,
      req.paramValues,
      req.resolution,
      req.baseZRange,
      {
        ...(req.experimentalSameSignRoots === true ? { experimentalSameSignRoots: true } : {}),
        ...(req.quality !== undefined ? { quality: req.quality } : {}),
      },
    );
    const extras = samplePlot3DExtras(compiled, req.paramValues);
    const transfer = collectTransferables(data, extras.curves);
    return {
      response: {
        id: req.id,
        ok: true,
        data,
        curvesData: extras.curves,
        pointsData: extras.points,
        vectorsData: extras.vectors,
      },
      transfer,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      response: { id: req.id, ok: false, message },
      transfer: [],
    };
  }
}

if (typeof self !== "undefined" && typeof (self as unknown as Partial<WorkerGlobalScopeLike>).addEventListener === "function") {
  const scope = self as unknown as WorkerGlobalScopeLike;
  scope.addEventListener("message", (event) => {
    const { response, transfer } = handleSamplingWorkerRequest(event.data);
    scope.postMessage(response, transfer);
  });
}
