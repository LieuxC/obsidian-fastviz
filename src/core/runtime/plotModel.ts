import type { CompiledPlot3D } from "../config/plot3dConfig";
import type { CompiledPlot2D } from "../config/plot2dConfig";
import { autoRange, finalizeSurfaces } from "../sampling/autoRange";
import { sampleFunction2D, sampleParametric2D } from "../sampling/curve2d";
import {
  sampleCurve3D,
  sampleExplicit,
  sampleParametric,
  samplePoint3D,
  type RawSurface,
} from "../sampling/surface";
import {
  STYLE_DEFAULT_COLORMAP,
  type Colormap,
  type Curve3DData,
  type CurveData,
  type PlotStyle,
  type Point3DData,
  type Range,
  type SurfaceData,
  type View3D,
} from "../types";

export interface Plot3DModel {
  kind: "plot3d";
  key: string;
  sourceHash: string;
  compiled: CompiledPlot3D;
  paramValues: number[];
  view: View3D;
  wireframe: boolean;
  styleOverride: PlotStyle | null;
  hiddenSurfaces: Set<number>;
  baseZRange: Range | null;
  data: SurfaceData[];
  curvesData: Curve3DData[];
  pointsData: Point3DData[];
  dataResolution: number;
  liveSnapshot: { url: string; mode: "light" | "dark"; style: PlotStyle; width: number; height: number } | null;
}

export interface Plot2DModel {
  kind: "plot";
  key: string;
  sourceHash: string;
  compiled: CompiledPlot2D;
  paramValues: number[];
  styleOverride: PlotStyle | null;
  hiddenCurves: Set<number>;
  xView: Range;
  yView: Range;
  initialView: { x: Range; y: Range };
  data: CurveData[];
}

export function resolvePlot3DStyle(model: Plot3DModel, defaultStyle: PlotStyle): PlotStyle {
  return model.styleOverride ?? model.compiled.spec.style ?? defaultStyle;
}

export function resolvePlot3DColormap(model: Plot3DModel, defaultStyle: PlotStyle): Colormap {
  if (model.styleOverride !== null) {
    return STYLE_DEFAULT_COLORMAP[model.styleOverride];
  }
  if (model.compiled.spec.colormapExplicit === true) {
    return model.compiled.spec.colormap;
  }
  const activeStyle = model.compiled.spec.style ?? defaultStyle;
  return STYLE_DEFAULT_COLORMAP[activeStyle];
}

export function resolvePlot2DStyle(model: Plot2DModel, defaultStyle: PlotStyle): PlotStyle {
  return model.styleOverride ?? model.compiled.spec.style ?? defaultStyle;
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
  zRangeOverride?: Range | null,
): SurfaceData[] {
  const spec = compiled.spec;
  const scale = spec.resolution > 0 ? Math.min(1, resolution / spec.resolution) : 1;
  const raw: RawSurface[] = compiled.surfaces.map((surface) => {
    const surfaceRes = surface.resolution !== undefined
      ? Math.max(2, Math.min(surface.resolution, Math.ceil(surface.resolution * scale)))
      : resolution;
    const minRes = surface.resolution !== undefined ? 2 : 10;
    if (surface.type === "explicit") {
      return sampleExplicit(surface.z, spec.x, spec.y, surfaceRes, paramValues, minRes);
    }
    return sampleParametric(
      surface.x,
      surface.y,
      surface.z,
      surface.u,
      surface.v,
      surfaceRes,
      paramValues,
      minRes,
    );
  });
  return finalizeSurfaces(raw, zRangeOverride !== undefined ? zRangeOverride : spec.z);
}

export function samplePlot3DExtras(
  compiled: CompiledPlot3D,
  paramValues: number[],
  curveSamples?: number,
): { curves: Curve3DData[]; points: Point3DData[] } {
  const curves = compiled.curves.map((curve) => sampleCurve3D(
    curve.x,
    curve.y,
    curve.z,
    curve.t,
    paramValues,
    curveSamples,
  ));
  const points = compiled.points.map((point) => samplePoint3D(
    point.x,
    point.y,
    point.z,
    paramValues,
  ));
  return { curves, points };
}

/**
 * 当未显式配置 zRange 且包含可调参数时，对代表性参数极值点做低分辨率包络探测，
 * 固定交互过程中的 Z 轴量纲，防止拖拽滑块时坐标盒剧烈跳动或曲率变化被自动拉伸抵消。
 */
export function computeStablePlot3DZRange(compiled: CompiledPlot3D): Range | null {
  const spec = compiled.spec;
  if (spec.z !== null) return { ...spec.z };
  if (spec.params.length === 0) return null;

  const initial = spec.params.map((p) => p.value);
  const mins = spec.params.map((p) => p.min);
  const maxs = spec.params.map((p) => p.max);
  const mids = spec.params.map((p) => p.min + (p.max - p.min) / 2);
  const probes: number[][] = [initial, mins, maxs, mids];
  for (let i = 0; i < spec.params.length; i += 1) {
    const param = spec.params[i];
    if (param === undefined) continue;
    const withMin = [...initial];
    withMin[i] = param.min;
    const withMax = [...initial];
    withMax[i] = param.max;
    probes.push(withMin, withMax);
  }

  const probeRes = 16;
  const nonFlatRanges: Range[] = [];
  const allFiniteZ: number[] = [];

  for (const probe of probes) {
    const probeZ: number[] = [];
    let minProbe = Number.POSITIVE_INFINITY;
    let maxProbe = Number.NEGATIVE_INFINITY;
    const pushZ = (z: number): void => {
      probeZ.push(z);
      allFiniteZ.push(z);
      minProbe = Math.min(minProbe, z);
      maxProbe = Math.max(maxProbe, z);
    };

    for (const surface of compiled.surfaces) {
      const res = surface.resolution !== undefined ? Math.min(surface.resolution, probeRes) : probeRes;
      const minRes = surface.resolution !== undefined ? 2 : 10;
      const raw = surface.type === "explicit"
        ? sampleExplicit(surface.z, spec.x, spec.y, res, probe, minRes)
        : sampleParametric(surface.x, surface.y, surface.z, surface.u, surface.v, res, probe, minRes);
      for (let idx = 0; idx < raw.valid.length; idx += 1) {
        if (raw.valid[idx] !== 1) continue;
        const z = raw.positions[idx * 3 + 2];
        if (z !== undefined && Number.isFinite(z)) pushZ(z);
      }
    }
    const extras = samplePlot3DExtras(compiled, probe, 24);
    for (const curve of extras.curves) {
      for (let idx = 0; idx < curve.valid.length; idx += 1) {
        if (curve.valid[idx] !== 1) continue;
        const z = curve.positions[idx * 3 + 2];
        if (z !== undefined && Number.isFinite(z)) pushZ(z);
      }
    }
    for (const pt of extras.points) {
      if (pt.valid && Number.isFinite(pt.z)) pushZ(pt.z);
    }

    if (probeZ.length > 0 && maxProbe - minProbe > 1e-9) {
      nonFlatRanges.push(autoRange(probeZ, null));
    }
  }

  if (nonFlatRanges.length > 0) {
    return {
      min: Math.min(...nonFlatRanges.map((r) => r.min)),
      max: Math.max(...nonFlatRanges.map((r) => r.max)),
    };
  }
  if (allFiniteZ.length === 0) return null;
  return autoRange(allFiniteZ, null);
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

export function automaticPlot2DXRange(data: CurveData[]): Range {
  const values: number[] = [];
  for (const curve of data) {
    for (let index = 0; index + 1 < curve.points.length; index += 2) {
      const x = curve.points[index];
      const y = curve.points[index + 1];
      if (x !== undefined && y !== undefined && Number.isFinite(x) && Number.isFinite(y)) {
        values.push(x);
      }
    }
  }
  return autoRange(values, null, 0, 1);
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
