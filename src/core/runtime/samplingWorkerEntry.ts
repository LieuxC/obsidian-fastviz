import type { CompiledPlot3D } from "../config/plot3dConfig";
import { compileExpression } from "../expr";
import { samplePlot3D, samplePlot3DExtras } from "./plotModel";
import type {
  Curve3DData,
  Plot3DSpec,
  Point3DData,
  Range,
  SurfaceData,
  Vector3DData,
} from "../types";

export interface SamplingWorkerRequest {
  id: number;
  cacheKey: string;
  spec: Plot3DSpec;
  paramValues: number[];
  resolution: number;
  baseZRange: Range | null;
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

function normalizeImplicitExpr(rawExpr: string, iso: number | undefined): { expr: string; iso: number } {
  const trimmed = rawExpr.trim();
  const eqIndex = trimmed.indexOf("=");
  if (eqIndex !== -1) {
    const lhs = trimmed.slice(0, eqIndex).trim();
    const rhs = trimmed.slice(eqIndex + 1).trim();
    return { expr: `(${lhs}) - (${rhs})`, iso: 0 };
  }
  return { expr: trimmed, iso: iso ?? 0 };
}

function compileSpecInWorker(spec: Plot3DSpec): CompiledPlot3D {
  const paramNames = spec.params.map((param) => param.name);

  const surfaces: CompiledPlot3D["surfaces"] = spec.surfaces.map((surface) => {
    if (surface.type === "explicit") {
      return {
        type: "explicit",
        z: compileExpression(surface.z, ["x", "y", ...paramNames]),
        ...(surface.resolution !== undefined ? { resolution: surface.resolution } : {}),
      };
    }
    if (surface.type === "implicit") {
      const normalized = normalizeImplicitExpr(surface.expr, surface.iso);
      return {
        type: "implicit",
        expr: compileExpression(normalized.expr, ["x", "y", "z", ...paramNames]),
        iso: normalized.iso,
        ...(surface.resolution !== undefined ? { resolution: surface.resolution } : {}),
      };
    }
    const vars = ["u", "v", ...paramNames];
    return {
      type: "parametric",
      x: compileExpression(surface.x, vars),
      y: compileExpression(surface.y, vars),
      z: compileExpression(surface.z, vars),
      u: surface.u,
      v: surface.v,
      ...(surface.resolution !== undefined ? { resolution: surface.resolution } : {}),
    };
  });

  const curves: CompiledPlot3D["curves"] = (spec.curves ?? []).map((curve) => ({
    x: compileExpression(curve.x, ["t", ...paramNames]),
    y: compileExpression(curve.y, ["t", ...paramNames]),
    z: compileExpression(curve.z, ["t", ...paramNames]),
    t: curve.t,
  }));

  const points: CompiledPlot3D["points"] = (spec.points ?? []).map((point) => ({
    x: compileExpression(point.x, [...paramNames]),
    y: compileExpression(point.y, [...paramNames]),
    z: compileExpression(point.z, [...paramNames]),
  }));

  const vectors: CompiledPlot3D["vectors"] = (spec.vectors ?? []).map((vec) => ({
    x: compileExpression(vec.x, [...paramNames]),
    y: compileExpression(vec.y, [...paramNames]),
    z: compileExpression(vec.z, [...paramNames]),
    dx: compileExpression(vec.dx, [...paramNames]),
    dy: compileExpression(vec.dy, [...paramNames]),
    dz: compileExpression(vec.dz, [...paramNames]),
  }));

  return {
    spec,
    surfaces,
    curves,
    points,
    vectors,
    readout: [],
    paramNames,
  };
}

function getCompiled(cacheKey: string, spec: Plot3DSpec): CompiledPlot3D {
  const existing = compiledCache.get(cacheKey);
  if (existing !== undefined) return existing;
  const compiled = compileSpecInWorker(spec);
  if (compiledCache.size >= MAX_COMPILED_CACHE) {
    const oldest = compiledCache.keys().next().value;
    if (oldest !== undefined) compiledCache.delete(oldest);
  }
  compiledCache.set(cacheKey, compiled);
  return compiled;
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

const scope = self as unknown as WorkerGlobalScopeLike;

scope.addEventListener("message", (event) => {
  const req = event.data;
  try {
    const compiled = getCompiled(req.cacheKey, req.spec);
    const data = samplePlot3D(compiled, req.paramValues, req.resolution, req.baseZRange);
    const extras = samplePlot3DExtras(compiled, req.paramValues);
    const transfer = collectTransferables(data, extras.curves);
    scope.postMessage(
      {
        id: req.id,
        ok: true,
        data,
        curvesData: extras.curves,
        pointsData: extras.points,
        vectorsData: extras.vectors,
      },
      transfer,
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    scope.postMessage({ id: req.id, ok: false, message }, []);
  }
});
