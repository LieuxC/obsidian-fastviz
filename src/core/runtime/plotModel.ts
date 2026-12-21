import type { CompiledPlot3D } from "../config/plot3dConfig";
import type { CompiledPlot2D } from "../config/plot2dConfig";
import { getUiStrings } from "../i18n";
import { formatAxisTicks } from "../math";
import { autoRange, finalizeSurfaces } from "../sampling/autoRange";
import {
  sampleFill2D,
  sampleFunction2D,
  sampleParametric2D,
  samplePoint2D,
  samplePolar2D,
  sampleRiemann2D,
  sampleVector2D,
} from "../sampling/curve2d";
import { LIMITS } from "../sampling/limits";
import { sampleImplicit } from "../sampling/marchingCubes";
import { sampleImplicit2D } from "../sampling/marchingSquares2d";
import { sampleVectorField2D } from "../sampling/vectorField2d";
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
  type Fill2DData,
  type FrameCommitState,
  type FrameQuality,
  type FrameVersionToken,
  type ImplicitSamplingMeta,
  type Plot3DFinish,
  type Plot3DSpec,
  type PlotStyle,
  type Point2DData,
  type Point3DData,
  type Range,
  type ReadoutValue,
  type Riemann2DData,
  type SurfaceData,
  type Vector2DData,
  type Vector3DData,
  type VectorField2DData,
  type View3D,
} from "../types";

export interface Plot3DModel {
  kind: "plot3d";
  key: string;
  sourceHash: string;
  compiled: CompiledPlot3D;
  /** Presented parameter values matching the currently displayed geometry and readouts. */
  paramValues: number[];
  /** Latest requested target parameter values (may be ahead of presented paramValues while async sampling runs). */
  targetParamValues?: number[];
  /** Monotonic mount generation incremented on every mount/recovery. */
  mountGeneration?: number;
  /** Latest requested frame revision for the current mount. */
  targetRevision?: number;
  /** Committed frame revision corresponding to presented paramValues and geometry. */
  frameRevision?: number;
  /** Quality of the currently presented frame ("preview" or "final"). */
  presentedQuality?: FrameQuality;
  /** True when the model was cached before reaching final quality for its target parameters. */
  needsRecompute?: boolean;
  view: View3D;
  /** Runtime framing flag: undefined follows isDefaultView3D(view); false locks explicit/user view. */
  autoFrame?: boolean;
  wireframe: boolean;
  styleOverride: PlotStyle | null;
  styleReset?: boolean;
  finishOverride: Plot3DFinish | null;
  finishReset?: boolean;
  colormapReset?: boolean;
  contours: boolean;
  floorProjection: boolean;
  /** True when user explicitly set contours/wireframe/floorProjection (via YAML or UI toggle). */
  contoursExplicit?: boolean;
  wireframeExplicit?: boolean;
  floorProjectionExplicit?: boolean;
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
  /** Presented parameter values matching the currently displayed curves, fills, riemann, vectorField, and readouts. */
  paramValues: number[];
  /** Latest requested target parameter values (may be ahead of presented paramValues before RAF commit). */
  targetParamValues?: number[];
  /** Monotonic mount generation incremented on every mount/recovery. */
  mountGeneration?: number;
  /** Latest requested frame revision for the current mount. */
  targetRevision?: number;
  /** Committed frame revision matching the presented 2D data. */
  frameRevision?: number;
  /** Quality of the currently presented 2D frame. */
  presentedQuality?: FrameQuality;
  /** True when target params or view changes have not yet been committed to the presented 2D frame. */
  needsRecompute?: boolean;
  styleOverride: PlotStyle | null;
  styleReset?: boolean;
  hiddenCurves: Set<number>;
  xView: Range;
  yView: Range;
  initialView: { x: Range; y: Range };
  data: CurveData[];
  vectorsData: Vector2DData[];
  pointsData: Point2DData[];
  fillsData: Fill2DData[];
  riemannData: Riemann2DData | null;
  vectorFieldData: VectorField2DData | null;
  userSeeds: Array<[number, number]>;
}

export function resolvePlot3DStyle(model: Plot3DModel, defaultStyle: PlotStyle): PlotStyle {
  if (model.styleReset === true) return defaultStyle;
  return model.styleOverride ?? model.compiled.spec.style ?? defaultStyle;
}

export function resolvePlot3DFinish(model: Plot3DModel, defaultFinish: Plot3DFinish): Plot3DFinish {
  if (model.finishReset === true) return defaultFinish;
  return model.finishOverride ?? model.compiled.spec.finish ?? defaultFinish;
}

export function resolvePlot3DColormap(model: Plot3DModel, defaultStyle: PlotStyle): Colormap {
  if (model.compiled.spec.colormapExplicit === true && model.colormapReset !== true) {
    return model.compiled.spec.colormap;
  }
  const activeStyle = resolvePlot3DStyle(model, defaultStyle);
  return STYLE_DEFAULT_COLORMAP[activeStyle];
}

export function resolvePlot2DStyle(model: Plot2DModel, defaultStyle: PlotStyle): PlotStyle {
  if (model.styleReset === true) return defaultStyle;
  return model.styleOverride ?? model.compiled.spec.style ?? defaultStyle;
}

export function clearLiveSnapshot(model: Plot3DModel): void {
  const snapshot = model.liveSnapshot;
  if (snapshot?.url.startsWith("blob:")) URL.revokeObjectURL(snapshot.url);
  model.liveSnapshot = null;
}

export interface SamplePlot3DOptions {
  /** Experimental isolated path for same-sign even-multiplicity roots (default: false). */
  experimentalSameSignRoots?: boolean;
  /** Explicit quality level ("preview" or "final") so preview never lifts low target resolutions. */
  quality?: FrameQuality;
}

function resolvePreviewBudget(target: number, count: number, minVal: number, maxVal: number, multiFloor: number): number {
  const safeTarget = Math.max(2, Math.floor(target));
  const cap = count > 1 ? Math.max(multiFloor, Math.floor(maxVal / Math.sqrt(count))) : maxVal;
  return Math.min(safeTarget, Math.max(Math.min(safeTarget, minVal), Math.min(cap, Math.floor(safeTarget * 0.5))));
}

/** Computes a preview 3D resolution that never exceeds the target resolution or lifts low targets. */
export function resolvePreviewResolution3D(targetResolution: number, surfaceCount = 1): number {
  return resolvePreviewBudget(targetResolution, surfaceCount, LIMITS.previewMinResolution3D, LIMITS.previewMaxResolution3D, 20);
}

/** Computes a preview 2D implicit grid resolution that never exceeds the target resolution. */
export function resolvePreviewImplicitResolution2D(targetResolution: number, curveCount = 1): number {
  return resolvePreviewBudget(targetResolution, curveCount, LIMITS.previewMinImplicitResolution2D, LIMITS.previewMaxImplicitResolution2D, LIMITS.previewMinImplicitResolution2D);
}

export function samplePlot3D(
  compiled: CompiledPlot3D,
  paramValues: number[],
  resolution: number,
  zRangeOverride?: Range | null,
  options?: SamplePlot3DOptions,
): SurfaceData[] {
  const spec = compiled.spec;
  const isExplicitPreview = options?.quality === "preview";
  const isDraft = isExplicitPreview || resolution < spec.resolution;
  const clampedGlobalRes = isExplicitPreview
    ? Math.min(spec.resolution, Math.max(2, Math.floor(resolution)))
    : Math.max(2, Math.floor(resolution));
  const scale = spec.resolution > 0 ? Math.min(1, clampedGlobalRes / spec.resolution) : 1;
  const surfaceCount = Math.max(1, compiled.surfaces.length);

  const gridRaw: RawSurface[] = [];
  const gridIndices: number[] = [];
  const implicitIndices: number[] = [];

  compiled.surfaces.forEach((surface, index) => {
    if (surface.type === "implicit") {
      implicitIndices.push(index);
      return;
    }
    const targetSurfaceRes = surface.resolution ?? spec.resolution;
    const baseSurfaceRes = surface.resolution !== undefined
      ? (isDraft ? Math.max(2, Math.min(surface.resolution, Math.ceil(surface.resolution * scale))) : surface.resolution)
      : clampedGlobalRes;
    const surfaceRes = isExplicitPreview
      ? Math.min(targetSurfaceRes, baseSurfaceRes, resolvePreviewResolution3D(targetSurfaceRes, surfaceCount))
      : baseSurfaceRes;
    const minRes = surface.resolution !== undefined ? 2 : Math.min(10, surfaceRes);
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
      ? Math.min(targetRes, Math.max(Math.min(targetRes, LIMITS.minImplicitResolution3D), Math.min(targetRes, LIMITS.dragImplicitResolution3D)))
      : targetRes;
    results[surfaceIndex] = sampleImplicit(
      compiledSurface.expr,
      spec.x,
      spec.y,
      implicitZRange,
      compiledSurface.iso,
      effectiveRes,
      paramValues,
      options?.experimentalSameSignRoots === true ? { experimentalSameSignRoots: true } : undefined,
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

export interface SamplePlot2DOptions {
  viewOnly?: boolean;
  previousData?: readonly CurveData[];
  quality?: FrameQuality;
}

export function samplePlot2D(
  compiled: CompiledPlot2D,
  paramValues: number[],
  xView: Range,
  yView: Range | null,
  options: SamplePlot2DOptions = {},
): CurveData[] {
  const effectiveY = yView ?? { min: -1, max: 1 };
  const implicitY = yView ?? xView;
  const isPreview = options.quality === "preview";
  const implicitCount = isPreview
    ? compiled.curves.filter((c) => c.type === "implicit").length
    : 1;
  return compiled.curves.map((curve, index) => {
    if (options.viewOnly === true && (curve.type === "parametric" || curve.type === "polar")) {
      const cached = options.previousData?.[index];
      if (cached !== undefined) return cached;
    }
    if (curve.type === "function") {
      return sampleFunction2D(curve.y, xView, paramValues, yView);
    }
    if (curve.type === "parametric") {
      return sampleParametric2D(curve.x, curve.y, curve.t, paramValues, {
        x: xView,
        y: effectiveY,
      });
    }
    if (curve.type === "polar") {
      return samplePolar2D(
        curve.r,
        curve.theta,
        paramValues,
        { x: xView, y: effectiveY },
        curve.angleVarCount,
      );
    }
    const effectiveRes = isPreview
      ? resolvePreviewImplicitResolution2D(curve.resolution, implicitCount)
      : curve.resolution;
    return sampleImplicit2D(
      curve.expr,
      xView,
      implicitY,
      curve.iso,
      effectiveRes,
      paramValues,
    );
  });
}

export function samplePlot2DFills(
  compiled: CompiledPlot2D,
  paramValues: number[],
  xView: Range,
): Fill2DData[] {
  return compiled.fills.map((fill) => sampleFill2D(fill.y1, fill.y2, xView, paramValues, {
    ...(fill.domain !== undefined ? { domain: fill.domain } : {}),
    where: fill.where,
  }));
}

export function samplePlot2DRiemann(
  compiled: CompiledPlot2D,
  paramValues: number[],
): Riemann2DData | null {
  if (compiled.riemann === null) return null;
  return sampleRiemann2D(
    compiled.riemann.expr,
    compiled.riemann.domain,
    compiled.riemann.nExpr,
    compiled.riemann.method,
    paramValues,
  );
}

export function samplePlot2DVectorField(
  compiled: CompiledPlot2D,
  paramValues: number[],
  xView: Range,
  yView: Range,
  userSeeds: ReadonlyArray<readonly [number, number]> = [],
): VectorField2DData | null {
  if (compiled.vectorField === null) return null;
  return sampleVectorField2D(
    compiled.vectorField.dx,
    compiled.vectorField.dy,
    xView,
    yView,
    paramValues,
    {
      density: compiled.vectorField.density,
      streamlines: compiled.vectorField.streamlines,
      seeds: compiled.vectorField.seeds,
      userSeeds,
    },
  );
}

export interface Plot2DInitialSamplingStats {
  curveSamples: number;
  fillSamples: number;
  extrasSamples: number;
  riemannSamples: number;
  vectorFieldSamples: number;
  reusedCurves: number;
  reusedFills: number;
}

export interface Plot2DInitialSampleResult {
  xView: Range;
  yView: Range;
  data: CurveData[];
  vectorsData: Vector2DData[];
  pointsData: Point2DData[];
  fillsData: Fill2DData[];
  riemannData: Riemann2DData | null;
  vectorFieldData: VectorField2DData | null;
  stats: Plot2DInitialSamplingStats;
}

function sameRangeOrNull(a: Range | null, b: Range | null): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  return a.min === b.min && a.max === b.max;
}

/**
 * S9.3a: Computes initial 2D auto-range and samples each object once when its actual
 * range/parameter dependencies did not change between the probe pass and final viewport.
 * Preserves second-pass sampling for implicit curves and any adaptive curve whose x/y range changed.
 */
export function samplePlot2DInitial(
  compiled: CompiledPlot2D,
  paramValues: number[],
  options?: {
    xView?: Range;
    yView?: Range | null;
    userSeeds?: ReadonlyArray<readonly [number, number]>;
  },
): Plot2DInitialSampleResult {
  const stats: Plot2DInitialSamplingStats = {
    curveSamples: 0,
    fillSamples: 0,
    extrasSamples: 1,
    riemannSamples: compiled.riemann !== null ? 1 : 0,
    vectorFieldSamples: compiled.vectorField !== null ? 1 : 0,
    reusedCurves: 0,
    reusedFills: 0,
  };

  const extras = samplePlot2DExtras(compiled, paramValues);
  const riemannData = samplePlot2DRiemann(compiled, paramValues);

  const hasFunctions = compiled.spec.curves.some((curve) => curve.type === "function");
  const hasVectorField = compiled.vectorField !== null;
  const allPolar = compiled.spec.curves.length > 0
    && compiled.spec.curves.every((curve) => curve.type === "polar");
  const autoFitX = compiled.spec.xExplicit !== true
    && !hasFunctions
    && !hasVectorField
    && (compiled.spec.curves.length > 0
      || (compiled.spec.vectors?.length ?? 0) > 0
      || (compiled.spec.points?.length ?? 0) > 0
      || riemannData !== null);

  const firstX = options?.xView !== undefined ? { ...options.xView } : { ...compiled.spec.x };
  const firstY = options?.yView !== undefined ? options.yView : compiled.spec.y;
  let xView = { ...firstX };

  const firstData = samplePlot2D(compiled, paramValues, firstX, firstY);
  stats.curveSamples += compiled.curves.length;

  if (autoFitX) {
    const hasFiniteGeometry = firstData.some((c) => c.yFinite !== null)
      || extras.vectors.some((v) => v.valid)
      || extras.points.some((p) => p.valid)
      || (riemannData !== null && Number.isFinite(riemannData.domain.min));
    if (hasFiniteGeometry) {
      xView = automaticPlot2DXRange(firstData, extras.vectors, extras.points, riemannData);
    }
  }

  const xViewForFills = { ...xView };
  const firstFills = samplePlot2DFills(compiled, paramValues, xViewForFills);
  stats.fillSamples += compiled.fills.length;

  let yView = firstY !== null
    ? { ...firstY }
    : (hasVectorField
      && compiled.spec.curves.length === 0
      && extras.vectors.length === 0
      && extras.points.length === 0
      && firstFills.length === 0
      && riemannData === null)
      ? { ...xView }
      : automaticPlot2DYRange(firstData, extras.vectors, extras.points, firstFills, riemannData);

  if (compiled.spec.xExplicit !== true && firstY === null && (compiled.spec.polarGrid === true || allPolar)) {
    const cx = (xView.min + xView.max) * 0.5;
    const cy = (yView.min + yView.max) * 0.5;
    const halfSpan = Math.max(xView.max - xView.min, yView.max - yView.min) * 0.5;
    if (Number.isFinite(halfSpan) && halfSpan > 0) {
      xView = { min: cx - halfSpan, max: cx + halfSpan };
      yView = { min: cy - halfSpan, max: cy + halfSpan };
    }
  }

  const xChanged = !sameRangeOrNull(firstX, xView);
  const ySameExplicit = firstY !== null && sameRangeOrNull(firstY, yView);
  const ySameEff = sameRangeOrNull(firstY ?? { min: -1, max: 1 }, yView);
  const ySameImp = sameRangeOrNull(firstY ?? firstX, yView);

  const data = compiled.curves.map((curve, index) => {
    const canReuse = !xChanged && (
      curve.type === "function" ? ySameExplicit
        : curve.type === "implicit" ? ySameImp
          : ySameEff
    );
    if (canReuse) {
      stats.reusedCurves += 1;
      return firstData[index];
    }
    stats.curveSamples += 1;
    if (curve.type === "function") return sampleFunction2D(curve.y, xView, paramValues, yView);
    if (curve.type === "parametric") return sampleParametric2D(curve.x, curve.y, curve.t, paramValues, { x: xView, y: yView });
    if (curve.type === "polar") return samplePolar2D(curve.r, curve.theta, paramValues, { x: xView, y: yView }, curve.angleVarCount);
    return sampleImplicit2D(curve.expr, xView, yView, curve.iso, curve.resolution, paramValues);
  });

  // Fills only depend on (paramValues, xView) — reuse whenever xView did not change after firstFills!
  let fillsData: Fill2DData[];
  if (sameRangeOrNull(xViewForFills, xView)) {
    fillsData = firstFills;
    stats.reusedFills += compiled.fills.length;
  } else {
    fillsData = samplePlot2DFills(compiled, paramValues, xView);
    stats.fillSamples += compiled.fills.length;
  }

  const vectorFieldData = samplePlot2DVectorField(compiled, paramValues, xView, yView, options?.userSeeds ?? []);

  return {
    xView,
    yView,
    data,
    vectorsData: extras.vectors,
    pointsData: extras.points,
    fillsData,
    riemannData,
    vectorFieldData,
    stats,
  };
}

export function resamplePlot2D(model: Plot2DModel, mode: "view" | "params"): void {
  if (mode === "view") {
    model.data = samplePlot2D(model.compiled, model.paramValues, model.xView, model.yView, {
      viewOnly: true,
      previousData: model.data,
    });
    model.fillsData = samplePlot2DFills(model.compiled, model.paramValues, model.xView);
    model.vectorFieldData = samplePlot2DVectorField(
      model.compiled,
      model.paramValues,
      model.xView,
      model.yView,
      model.userSeeds,
    );
    return;
  }

  model.data = samplePlot2D(model.compiled, model.paramValues, model.xView, model.yView);
  const extras = samplePlot2DExtras(model.compiled, model.paramValues);
  model.vectorsData = extras.vectors;
  model.pointsData = extras.points;
  model.fillsData = samplePlot2DFills(model.compiled, model.paramValues, model.xView);
  model.riemannData = samplePlot2DRiemann(model.compiled, model.paramValues);
  model.vectorFieldData = samplePlot2DVectorField(
    model.compiled,
    model.paramValues,
    model.xView,
    model.yView,
    model.userSeeds,
  );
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
  riemann?: Riemann2DData | null,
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
  if (riemann !== undefined && riemann !== null) {
    if (Number.isFinite(riemann.domain.min)) values.push(riemann.domain.min);
    if (Number.isFinite(riemann.domain.max)) values.push(riemann.domain.max);
  }
  if (values.length === 0) return { min: -1, max: 1 };
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const v of values) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const span = max - min;
  if (!(span > 1e-12)) {
    const center = min + span * 0.5;
    return { min: center - 1, max: center + 1 };
  }
  const padding = span * 0.04;
  return { min: min - padding, max: max + padding };
}

export function automaticPlot2DYRange(
  data: CurveData[],
  vectors: readonly Vector2DData[] = [],
  points: readonly Point2DData[] = [],
  fills: readonly Fill2DData[] = [],
  riemann?: Riemann2DData | null,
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
  for (const fill of fills) {
    for (const poly of fill.polygons) {
      for (let i = 1; i < poly.points.length; i += 2) {
        const y = poly.points[i];
        if (y !== undefined && Number.isFinite(y)) values.push(y);
      }
    }
  }
  if (riemann !== undefined && riemann !== null && riemann.cells.length > 0) {
    values.push(0);
    for (const cell of riemann.cells) {
      if (!cell.valid) continue;
      if (Number.isFinite(cell.yLeft)) values.push(cell.yLeft);
      if (Number.isFinite(cell.yRight)) values.push(cell.yRight);
    }
  }
  return autoRange(values, null, 0.02, 0.98);
}

function formatIntegralReadout(value: number): string {
  if (!Number.isFinite(value)) return "—";
  const fixed = value.toFixed(4);
  return /^-0(?:\.0+)?$/.test(fixed) ? "0.0000" : fixed;
}

function formatDomainSummary(domain: Range): string | null {
  if (!Number.isFinite(domain.min) || !Number.isFinite(domain.max) || !(domain.min < domain.max)) {
    return null;
  }
  const step = (domain.max - domain.min) / 4;
  const formatted = formatAxisTicks([domain.min, domain.max], step > 0 ? step : 1, {
    allowAxisFactor: false,
  });
  return `[${formatted.labels[0] ?? String(domain.min)}, ${formatted.labels[1] ?? String(domain.max)}]`;
}

function formatImplicitStatusMessage(meta: ImplicitSamplingMeta, dim: "2d" | "3d"): string | null {
  if (meta.status === "detected") return null;
  const strings = getUiStrings().implicitSampling;
  if (meta.status === "budget-exhausted") {
    return dim === "2d" ? strings.budgetExhausted2d : strings.budgetExhausted3d;
  }
  if (meta.status === "partial") {
    const count = Math.max(meta.unresolvedEdges, meta.nonFiniteCells);
    return dim === "2d" ? strings.partial2d(count) : strings.partial3d(count);
  }
  if (meta.status === "unresolved") {
    return dim === "2d" ? strings.unresolved2d : strings.unresolved3d;
  }
  return dim === "2d" ? strings.empty2d : strings.empty3d;
}

export function buildPlot2DReadoutsForFrame(
  compiled: CompiledPlot2D,
  paramValues: readonly number[],
  data: readonly CurveData[],
  riemann: Riemann2DData | null,
  hiddenCurves: ReadonlySet<number>,
): ReadoutValue[] {
  const items = evaluateReadouts(compiled.readout, paramValues);
  if (riemann !== null) {
    const strings = getUiStrings().riemann;
    const sumValid = riemann.sumStatus === "valid" && Number.isFinite(riemann.sum);
    const refEstimated = riemann.reference.status === "estimated"
      && riemann.reference.estimate !== null
      && Number.isFinite(riemann.reference.estimate);

    if (sumValid) {
      items.push({
        label: strings.sumLabel,
        value: riemann.sum,
        formatted: formatIntegralReadout(riemann.sum),
      });
    } else {
      const sumText = riemann.sumStatus === "invalid-domain"
        ? strings.sumInvalidDomain
        : strings.sumInvalidCells(riemann.validCellCount, riemann.n);
      items.push({
        label: strings.sumLabel,
        value: Number.NaN,
        formatted: sumText,
        status: "warning",
        title: sumText,
      });
    }

    if (refEstimated && riemann.reference.estimate !== null) {
      items.push({
        label: strings.referenceLabel,
        value: riemann.reference.estimate,
        formatted: formatIntegralReadout(riemann.reference.estimate),
      });
      if (sumValid && Number.isFinite(riemann.error)) {
        items.push({
          label: strings.diffLabel,
          value: riemann.error,
          formatted: formatIntegralReadout(riemann.error),
        });
      } else {
        const summary = strings.cellsSummary(
          riemann.method,
          riemann.validCellCount,
          riemann.n,
          formatDomainSummary(riemann.domain),
        );
        items.push({
          label: strings.cellsLabel,
          value: Number.NaN,
          formatted: summary,
        });
      }
    } else {
      const refStatus = riemann.reference.status === "estimated"
        ? "suspected-discontinuity"
        : riemann.reference.status;
      const reasonText = strings.referenceUnavailable(refStatus);
      items.push({
        label: strings.referenceLabel,
        value: Number.NaN,
        formatted: reasonText,
        status: "warning",
        title: reasonText,
      });
      const summary = strings.cellsSummary(
        riemann.method,
        riemann.validCellCount,
        riemann.n,
        formatDomainSummary(riemann.domain),
      );
      items.push({
        label: strings.cellsLabel,
        value: Number.NaN,
        formatted: summary,
      });
    }
  }

  const curves = compiled.spec.curves;
  const multiSeries = curves.length > 1;
  const implicitStrings = getUiStrings().implicitSampling;
  for (let i = 0; i < curves.length; i += 1) {
    const curve = curves[i];
    if (curve === undefined || curve.type !== "implicit") continue;
    if (hiddenCurves.has(i)) continue;
    const meta = data[i]?.implicitMeta;
    if (meta === undefined) continue;
    const message = formatImplicitStatusMessage(meta, "2d");
    if (message === null) continue;
    const label = multiSeries ? (curve.label ?? curve.expr) : implicitStrings.label2d;
    items.push({
      label,
      value: Number.NaN,
      formatted: message,
      status: "warning",
      title: message,
    });
  }

  return items;
}

export function buildPlot2DReadouts(model: Plot2DModel): ReadoutValue[] {
  return buildPlot2DReadoutsForFrame(
    model.compiled,
    model.paramValues,
    model.data,
    model.riemannData,
    model.hiddenCurves,
  );
}

export function buildPlot3DReadoutsForFrame(
  compiled: CompiledPlot3D,
  paramValues: readonly number[],
  data: readonly SurfaceData[],
  hiddenSurfaces: ReadonlySet<number>,
): ReadoutValue[] {
  const items = evaluateReadouts(compiled.readout, paramValues);
  const surfaces = compiled.spec.surfaces;
  const multiSeries = surfaces.length > 1;
  const implicitStrings = getUiStrings().implicitSampling;
  for (let i = 0; i < surfaces.length; i += 1) {
    const surface = surfaces[i];
    if (surface === undefined || surface.type !== "implicit") continue;
    if (hiddenSurfaces.has(i)) continue;
    const meta = data[i]?.implicitMeta;
    if (meta === undefined) continue;
    const message = formatImplicitStatusMessage(meta, "3d");
    if (message === null) continue;
    const label = multiSeries ? (surface.label ?? surface.expr) : implicitStrings.label3d;
    items.push({
      label,
      value: Number.NaN,
      formatted: message,
      status: "warning",
      title: message,
    });
  }
  return items;
}

export function buildPlot3DReadouts(model: Plot3DModel): ReadoutValue[] {
  return buildPlot3DReadoutsForFrame(model.compiled, model.paramValues, model.data, model.hiddenSurfaces);
}

export function sameParamValues(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (!Object.is(a[i], b[i])) return false;
  }
  return true;
}

export function createFrameCommitState(
  instanceId: string,
  initialQuality: FrameQuality = "final",
  generation = 1,
): FrameCommitState {
  return {
    instanceId,
    generation,
    targetRevision: 0,
    committedRevision: 0,
    committedQuality: initialQuality,
    disposed: false,
  };
}

export function isFrameUpdating(state: FrameCommitState): boolean {
  if (state.disposed) return false;
  return state.committedRevision < state.targetRevision || state.committedQuality !== "final";
}

export function canCommitFrame(state: FrameCommitState, token: FrameVersionToken): boolean {
  if (state.disposed) return false;
  if (token.instanceId !== state.instanceId) return false;
  if (token.generation !== state.generation) return false;
  if (token.revision > state.targetRevision) return false;
  if (token.revision < state.committedRevision) return false;
  if (token.revision === state.committedRevision) {
    if (state.committedQuality === "final") return false;
    if (token.quality !== "final") return false;
  }
  return true;
}

export function acceptFrameCommit(state: FrameCommitState, token: FrameVersionToken): boolean {
  if (!canCommitFrame(state, token)) return false;
  state.committedRevision = token.revision;
  state.committedQuality = token.quality;
  return true;
}

export interface Plot3DFrameCommit {
  readonly token: FrameVersionToken;
  readonly paramValues: readonly number[];
  readonly data: SurfaceData[];
  readonly curvesData: Curve3DData[];
  readonly pointsData: Point3DData[];
  readonly vectorsData: Vector3DData[];
  readonly resolution: number;
  readonly ranges: { x: Range; y: Range; z: Range };
  readonly readouts: ReadoutValue[];
}

export function buildPlot3DFrameCommit(
  model: Plot3DModel,
  token: FrameVersionToken,
  paramValues: readonly number[],
  data: SurfaceData[],
  curvesData: Curve3DData[],
  pointsData: Point3DData[],
  vectorsData: Vector3DData[],
  resolution: number,
): Plot3DFrameCommit {
  const frozenParams = Object.freeze([...paramValues]);
  const ranges = resolvePlot3DBounds(
    model.compiled.spec,
    data,
    curvesData,
    pointsData,
    vectorsData,
    model.baseZRange,
  );
  const readouts = buildPlot3DReadoutsForFrame(model.compiled, frozenParams, data, model.hiddenSurfaces);
  return {
    token,
    paramValues: frozenParams,
    data,
    curvesData,
    pointsData,
    vectorsData,
    resolution,
    ranges,
    readouts,
  };
}

/**
 * Atomically commits a version-checked 3D frame (params, surfaces, extras, resolution, quality)
 * without ever modifying the user's camera view.
 */
export function commitPlot3DFrame(
  model: Plot3DModel,
  commitState: FrameCommitState,
  frame: Plot3DFrameCommit,
): boolean {
  if (!acceptFrameCommit(commitState, frame.token)) return false;
  model.paramValues = [...frame.paramValues];
  model.data = frame.data;
  model.curvesData = frame.curvesData;
  model.pointsData = frame.pointsData;
  model.vectorsData = frame.vectorsData;
  model.dataResolution = frame.resolution;
  model.frameRevision = frame.token.revision;
  model.presentedQuality = frame.token.quality;
  if (commitState.committedRevision === commitState.targetRevision && frame.token.quality === "final") {
    model.needsRecompute = false;
  }
  clearLiveSnapshot(model);
  return true;
}

export interface Plot2DFrameCommit {
  readonly token: FrameVersionToken;
  readonly paramValues: readonly number[];
  readonly xView: Range;
  readonly yView: Range;
  readonly userSeeds: ReadonlyArray<readonly [number, number]>;
  readonly data: CurveData[];
  readonly vectorsData: Vector2DData[];
  readonly pointsData: Point2DData[];
  readonly fillsData: Fill2DData[];
  readonly riemannData: Riemann2DData | null;
  readonly vectorFieldData: VectorField2DData | null;
  readonly readouts: ReadoutValue[];
}

function sameRangeExact(a: Range, b: Range): boolean {
  return Math.abs(a.min - b.min) <= 1e-12 && Math.abs(a.max - b.max) <= 1e-12;
}

/**
 * Generates a unified 2D frame snapshot (curves, extras, fills, riemann, vector field, seeds, readouts)
 * from a single immutable parameter and viewport snapshot.
 */
export function samplePlot2DFrameCommit(
  model: Plot2DModel,
  token: FrameVersionToken,
  paramValues: readonly number[],
  xView: Range,
  yView: Range,
  userSeeds: ReadonlyArray<readonly [number, number]>,
  mode: "view" | "params",
): Plot2DFrameCommit {
  const frozenParams = Object.freeze([...paramValues]);
  const paramsCopy = [...frozenParams];
  const xSnapshot: Range = { min: xView.min, max: xView.max };
  const ySnapshot: Range = { min: yView.min, max: yView.max };
  const seedsSnapshot = Object.freeze(userSeeds.map(([sx, sy]) => Object.freeze([sx, sy] as const)));

  if (mode === "view") {
    const data = samplePlot2D(model.compiled, paramsCopy, xSnapshot, ySnapshot, {
      viewOnly: true,
      previousData: model.data,
      quality: token.quality,
    });
    const fillsData = samplePlot2DFills(model.compiled, paramsCopy, xSnapshot);
    const vectorFieldData = samplePlot2DVectorField(
      model.compiled,
      paramsCopy,
      xSnapshot,
      ySnapshot,
      seedsSnapshot,
    );
    const readouts = buildPlot2DReadoutsForFrame(
      model.compiled,
      frozenParams,
      data,
      model.riemannData,
      model.hiddenCurves,
    );
    return {
      token,
      paramValues: frozenParams,
      xView: xSnapshot,
      yView: ySnapshot,
      userSeeds: seedsSnapshot,
      data,
      vectorsData: model.vectorsData,
      pointsData: model.pointsData,
      fillsData,
      riemannData: model.riemannData,
      vectorFieldData,
      readouts,
    };
  }

  const data = samplePlot2D(model.compiled, paramsCopy, xSnapshot, ySnapshot, {
    quality: token.quality,
  });
  const extras = samplePlot2DExtras(model.compiled, paramsCopy);
  const fillsData = samplePlot2DFills(model.compiled, paramsCopy, xSnapshot);
  const riemannData = samplePlot2DRiemann(model.compiled, paramsCopy);
  const vectorFieldData = samplePlot2DVectorField(
    model.compiled,
    paramsCopy,
    xSnapshot,
    ySnapshot,
    seedsSnapshot,
  );
  const readouts = buildPlot2DReadoutsForFrame(
    model.compiled,
    frozenParams,
    data,
    riemannData,
    model.hiddenCurves,
  );
  return {
    token,
    paramValues: frozenParams,
    xView: xSnapshot,
    yView: ySnapshot,
    userSeeds: seedsSnapshot,
    data,
    vectorsData: extras.vectors,
    pointsData: extras.points,
    fillsData,
    riemannData,
    vectorFieldData,
    readouts,
  };
}

/**
 * Atomically publishes a version-checked 2D frame without restoring old pan/zoom ranges or hidden curves.
 */
export function commitPlot2DFrame(
  model: Plot2DModel,
  commitState: FrameCommitState,
  frame: Plot2DFrameCommit,
  expectedView?: { x: Range; y: Range },
): boolean {
  if (!canCommitFrame(commitState, frame.token)) return false;
  if (
    expectedView !== undefined
    && (!sameRangeExact(frame.xView, expectedView.x) || !sameRangeExact(frame.yView, expectedView.y))
  ) {
    return false;
  }
  if (!acceptFrameCommit(commitState, frame.token)) return false;
  model.paramValues = [...frame.paramValues];
  model.data = frame.data;
  model.vectorsData = frame.vectorsData;
  model.pointsData = frame.pointsData;
  model.fillsData = frame.fillsData;
  model.riemannData = frame.riemannData;
  model.vectorFieldData = frame.vectorFieldData;
  model.frameRevision = frame.token.revision;
  model.presentedQuality = frame.token.quality;
  if (commitState.committedRevision === commitState.targetRevision && frame.token.quality === "final") {
    model.needsRecompute = false;
  }
  return true;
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
