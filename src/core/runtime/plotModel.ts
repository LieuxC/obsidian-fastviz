import type { CompiledPlot3D } from "../config/plot3dConfig";
import type { CompiledPlot2D } from "../config/plot2dConfig";
import { finalizeSurfaces } from "../sampling/autoRange";
import { autoRange } from "../sampling/autoRange";
import { sampleFunction2D, sampleParametric2D } from "../sampling/curve2d";
import { sampleExplicit, sampleParametric, type RawSurface } from "../sampling/surface";
import type { CurveData, Range, SurfaceData, View3D } from "../types";

export interface Plot3DModel {
  kind: "plot3d";
  key: string;
  sourceHash: string;
  compiled: CompiledPlot3D;
  paramValues: number[];
  view: View3D;
  data: SurfaceData[];
  dataResolution: number;
  liveSnapshot: { url: string; mode: "light" | "dark"; width: number; height: number } | null;
}

export interface Plot2DModel {
  kind: "plot";
  key: string;
  sourceHash: string;
  compiled: CompiledPlot2D;
  paramValues: number[];
  xView: Range;
  yView: Range;
  initialView: { x: Range; y: Range };
  data: CurveData[];
}

export function clearLiveSnapshot(model: Plot3DModel): void {
  const snapshot = model.liveSnapshot;
  if (snapshot?.url.startsWith("blob:")) URL.revokeObjectURL(snapshot.url);
  model.liveSnapshot = null;
}

export function samplePlot3D(
  compiled: CompiledPlot3D,
  paramValues: number[],
  resolution: number,
): SurfaceData[] {
  const spec = compiled.spec;
  const raw: RawSurface[] = compiled.surfaces.map((surface) => {
    if (surface.type === "explicit") {
      return sampleExplicit(surface.z, spec.x, spec.y, resolution, paramValues);
    }
    return sampleParametric(
      surface.x,
      surface.y,
      surface.z,
      surface.u,
      surface.v,
      resolution,
      paramValues,
    );
  });
  return finalizeSurfaces(raw, spec.z);
}

export function samplePlot2D(
  compiled: CompiledPlot2D,
  paramValues: number[],
  xView: Range,
  yView: Range | null,
): CurveData[] {
  return compiled.curves.map((curve) => curve.type === "function"
    ? sampleFunction2D(curve.y, xView, paramValues, yView)
    : sampleParametric2D(curve.x, curve.y, curve.t, paramValues, {
      x: xView,
      y: yView ?? { min: -1, max: 1 },
    }));
}

export function automaticPlot2DYRange(data: CurveData[]): Range {
  const values: number[] = [];
  for (const curve of data) {
    for (let index = 1; index < curve.points.length; index += 2) {
      const value = curve.points[index];
      if (value !== undefined && Number.isFinite(value)) values.push(value);
    }
  }
  return autoRange(values, null, 0.02, 0.98);
}
