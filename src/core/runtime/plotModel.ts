import type { CompiledPlot3D } from "../config/plot3dConfig";
import type { CompiledPlot2D } from "../config/plot2dConfig";
import { autoRange, finalizeSurfaces } from "../sampling/autoRange";
import { sampleFunction2D, sampleParametric2D, samplePoint2D, sampleVector2D } from "../sampling/curve2d";
import { LIMITS } from "../sampling/limits";
import { sampleImplicit } from "../sampling/marchingCubes";
import {
  sampleCurve3D,
  sampleExplicit,
  sampleParametric,
  samplePoint3D,
  sampleVector3D,
  type RawSurface,
} from "../sampling/surface";
import {
  STYLE_DEFAULT_COLORMAP,
  type Colormap,
  type Curve3DData,
  type CurveData,
  type Plot3DFinish,
  type Plot3DSpec,
  type PlotStyle,
  type Point2DData,
  type Point3DData,
  type Range,
  type ReadoutValue,
  type SurfaceData,
  type Vector2DData,
  type Vector3DData,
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
  finishOverride: Plot3DFinish | null;
  contours: boolean;
  floorProjection: boolean;
  hiddenSurfaces: Set<number>;
  baseZRange: Range | null;
  data: SurfaceData[];
  curvesData: Curve3DData[];
  pointsData: Point3DData[];
  vectorsData: Vector3DData[];
  dataResolution: number;
  liveSnapshot: {
    url: string;
    mode: "light" | "dark";
    style: PlotStyle;
    finish: Plot3DFinish;
    contours: boolean;
    floorProjection: boolean;
    width: number;
    height: number;
  } | null;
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
  vectorsData: Vector2DData[];
  pointsData: Point2DData[];
}

export function resolvePlot3DStyle(model: Plot3DModel, defaultStyle: PlotStyle): PlotStyle {
  return model.styleOverride ?? model.compiled.spec.style ?? defaultStyle;
}

export function resolvePlot3DFinish(model: Plot3DModel, defaultFinish: Plot3DFinish): Plot3DFinish {
  return model.finishOverride ?? model.compiled.spec.finish ?? defaultFinish;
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
  const isDraft = resolution < spec.resolution;
  const scale = spec.resolution > 0 ? Math.min(1, resolution / spec.resolution) : 1;

  const gridRaw: RawSurface[] = [];
  const gridIndices: number[] = [];
  const implicitIndices: number[] = [];

  compiled.surfaces.forEach((surface, index) => {
    if (surface.type === "implicit") {
      implicitIndices.push(index);
      return;
    }
    const surfaceRes = surface.resolution !== undefined
      ? Math.max(2, Math.min(surface.resolution, Math.ceil(surface.resolution * scale)))
      : resolution;
    const minRes = surface.resolution !== undefined ? 2 : 10;
    const rawSurface = surface.type === "explicit"
      ? sampleExplicit(surface.z, spec.x, spec.y, surfaceRes, paramValues, minRes)
      : sampleParametric(
        surface.x,
        surface.y,
        surface.z,
        surface.u,
        surface.v,
        surfaceRes,
        paramValues,
        minRes,
      );
    gridRaw.push(rawSurface);
    gridIndices.push(index);
  });

  const zFixed = zRangeOverride !== undefined ? zRangeOverride : spec.z;
  const gridFinalized = gridRaw.length > 0 ? finalizeSurfaces(gridRaw, zFixed) : [];

  if (implicitIndices.length === 0) {
    return gridFinalized;
  }

  const implicitZRange: Range = zFixed !== null
    ? { min: zFixed.min, max: zFixed.max }
    : gridFinalized[0]?.zRange !== undefined
      ? { ...gridFinalized[0].zRange }
      : { min: spec.x.min, max: spec.x.max };

  const results = new Array<SurfaceData>(compiled.surfaces.length);
  gridIndices.forEach((surfaceIndex, gridPos) => {
    results[surfaceIndex] = gridFinalized[gridPos]!;
  });

  for (const surfaceIndex of implicitIndices) {
    const compiledSurface = compiled.surfaces[surfaceIndex];
    if (compiledSurface === undefined || compiledSurface.type !== "implicit") continue;
    const targetRes = compiledSurface.resolution ?? LIMITS.defaultImplicitResolution3D;
    const effectiveRes = isDraft
      ? Math.max(LIMITS.minImplicitResolution3D, Math.min(targetRes, LIMITS.dragImplicitResolution3D))
      : targetRes;
    results[surfaceIndex] = sampleImplicit(
      compiledSurface.expr,
      spec.x,
      spec.y,
      implicitZRange,
      compiledSurface.iso,
      effectiveRes,
      paramValues,
    );
  }

  return results;
}

export function samplePlot3DExtras(
  compiled: CompiledPlot3D,
  paramValues: number[],
  curveSamples?: number,
): { curves: Curve3DData[]; points: Point3DData[]; vectors: Vector3DData[] } {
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
  const vectors = compiled.vectors.map((vec) => sampleVector3D(
    vec.x,
    vec.y,
    vec.z,
    vec.dx,
    vec.dy,
    vec.dz,
    paramValues,
  ));
  return { curves, points, vectors };
}

function unionRanges(ranges: readonly Range[]): Range {
  if (ranges.length === 0) return { min: -1, max: 1 };
  return {
    min: Math.min(...ranges.map((range) => range.min)),
    max: Math.max(...ranges.map((range) => range.max)),
  };
}

export function resolvePlot3DBounds(
  spec: Pick<Plot3DSpec, "x" | "y" | "z">,
  data: readonly SurfaceData[],
  curvesData: readonly Curve3DData[],
  pointsData: readonly Point3DData[],
  vectorsData: readonly Vector3DData[],
  baseZRange: Range | null,
): { x: Range; y: Range; z: Range } {
  if (data.length > 0) {
    const surfaceX = data.map((surface) => surface.bounds.x);
    const surfaceY = data.map((surface) => surface.bounds.y);
    return {
      x: unionRanges([spec.x, ...surfaceX]),
      y: unionRanges([spec.y, ...surfaceY]),
      z: data[0]?.zRange ?? baseZRange ?? spec.z ?? { min: -1, max: 1 },
    };
  }

  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  const finiteZ: number[] = [];

  const pushXY = (x: number, y: number): void => {
    if (Number.isFinite(x)) {
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
    }
    if (Number.isFinite(y)) {
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
  };

  for (const curve of curvesData) {
    for (let i = 0; i < curve.valid.length; i += 1) {
      if (curve.valid[i] !== 1) continue;
      const offset = i * 3;
      const cx = curve.positions[offset];
      const cy = curve.positions[offset + 1];
      const cz = curve.positions[offset + 2];
      if (cx !== undefined && cy !== undefined) pushXY(cx, cy);
      if (cz !== undefined && Number.isFinite(cz)) finiteZ.push(cz);
    }
  }
  for (const pt of pointsData) {
    if (!pt.valid) continue;
    pushXY(pt.x, pt.y);
    if (Number.isFinite(pt.z)) finiteZ.push(pt.z);
  }
  for (const vec of vectorsData) {
    if (!vec.valid) continue;
    pushXY(vec.x, vec.y);
    pushXY(vec.x + vec.dx, vec.y + vec.dy);
    if (Number.isFinite(vec.z)) finiteZ.push(vec.z);
    if (Number.isFinite(vec.z + vec.dz)) finiteZ.push(vec.z + vec.dz);
  }

  const xRanges: Range[] = [spec.x];
  if (Number.isFinite(minX) && Number.isFinite(maxX)) {
    xRanges.push({ min: minX, max: maxX });
  }
  const yRanges: Range[] = [spec.y];
  if (Number.isFinite(minY) && Number.isFinite(maxY)) {
    yRanges.push({ min: minY, max: maxY });
  }
  const z = spec.z !== null
    ? { ...spec.z }
    : baseZRange !== null
      ? { ...baseZRange }
      : autoRange(finiteZ, null);

  return {
    x: unionRanges(xRanges),
    y: unionRanges(yRanges),
    z,
  };
}

/**
 * 当未显式配置 zRange 且包含可调参数时，对代表性参数极值点做低分辨率包络探测，
 * 固定交互过程中的 Z 轴量纲，防止拖拽滑块时坐标盒剧烈跳动或曲率变化被自动拉伸抵消。
 */
export function computeStablePlot3DZRange(compiled: CompiledPlot3D): Range | null {
  const spec = compiled.spec;
  if (spec.z !== null) return { ...spec.z };
  if (spec.surfaces.some((surface) => surface.type === "implicit")) {
    return { min: spec.x.min, max: spec.x.max };
  }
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
      if (surface.type === "implicit") continue;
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
    for (const vec of extras.vectors) {
      if (!vec.valid) continue;
      if (Number.isFinite(vec.z)) pushZ(vec.z);
      if (Number.isFinite(vec.z + vec.dz)) pushZ(vec.z + vec.dz);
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

export function samplePlot2DExtras(
  compiled: CompiledPlot2D,
  paramValues: number[],
): { vectors: Vector2DData[]; points: Point2DData[] } {
  const vectors = compiled.vectors.map((vec) => sampleVector2D(
    vec.x,
    vec.y,
    vec.dx,
    vec.dy,
    paramValues,
  ));
  const points = compiled.points.map((pt) => samplePoint2D(
    pt.x,
    pt.y,
    paramValues,
  ));
  return { vectors, points };
}

export function automaticPlot2DXRange(
  data: CurveData[],
  vectors: readonly Vector2DData[] = [],
  points: readonly Point2DData[] = [],
): Range {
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
  for (const vec of vectors) {
    if (!vec.valid) continue;
    if (Number.isFinite(vec.x)) values.push(vec.x);
    if (Number.isFinite(vec.x + vec.dx)) values.push(vec.x + vec.dx);
  }
  for (const pt of points) {
    if (!pt.valid) continue;
    if (Number.isFinite(pt.x)) values.push(pt.x);
  }
  return autoRange(values, null, 0, 1);
}

export function automaticPlot2DYRange(
  data: CurveData[],
  vectors: readonly Vector2DData[] = [],
  points: readonly Point2DData[] = [],
): Range {
  const values: number[] = [];
  for (const curve of data) {
    for (let index = 1; index < curve.points.length; index += 2) {
      const value = curve.points[index];
      if (value !== undefined && Number.isFinite(value)) values.push(value);
    }
  }
  for (const vec of vectors) {
    if (!vec.valid) continue;
    if (Number.isFinite(vec.y)) values.push(vec.y);
    if (Number.isFinite(vec.y + vec.dy)) values.push(vec.y + vec.dy);
  }
  for (const pt of points) {
    if (!pt.valid) continue;
    if (Number.isFinite(pt.y)) values.push(pt.y);
  }
  return autoRange(values, null, 0.02, 0.98);
}

export function evaluateReadouts(
  readouts: CompiledPlot3D["readout"] | CompiledPlot2D["readout"],
  paramValues: readonly number[],
): ReadoutValue[] {
  if (readouts.length === 0) return [];
  const vars = Float64Array.from(paramValues);
  return readouts.map((item) => {
    const value = item.expr.evaluate(vars);
    if (!Number.isFinite(value)) {
      return { label: item.label, value, formatted: "—" };
    }
    let formatted: string;
    if (item.precision !== undefined) {
      const fixed = value.toFixed(item.precision);
      formatted = /^-0(?:\.0+)?$/.test(fixed) ? fixed.slice(1) : fixed;
    } else {
      const rounded = Number(value.toFixed(4));
      formatted = rounded === 0 ? "0" : String(rounded);
    }
    return { label: item.label, value, formatted };
  });
}
