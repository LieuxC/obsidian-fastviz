import {
  STYLE_DEFAULT_COLORMAP,
  type Curve2DAppearance,
  type Fill2DSpec,
  type ParamPresetSpec,
  type ParamSpec,
  type Plot2DSpec,
  type Plot3DFinish,
  type Plot3DSpec,
  type PlotStyle,
  type Range,
  type ReadoutSpec,
  type Riemann2DSpec,
  type SurfaceAppearance,
  type Vector2DSpec,
  type Vector3DSpec,
  type VectorField2DSpec,
  type View3D,
} from "../types";

const DEFAULT_VIEW: View3D = { yaw: -45, pitch: 30, distance: 2.6 };
const DEFAULT_RANGE_3D: Range = { min: -5, max: 5 };
const DEFAULT_RANGE_2D: Range = { min: -10, max: 10 };
const DEFAULT_RESOLUTION = 80;
const DEFAULT_HEIGHT_3D = 420;
const DEFAULT_HEIGHT_2D = 320;

function roundNumber(value: number): number {
  return Number(value.toFixed(4));
}

function rangeValue(
  rawRanges: Record<string, [string | number, string | number]> | undefined,
  key: string,
  range: Range,
): [string | number, string | number] {
  const raw = rawRanges?.[key];
  if (raw !== undefined) {
    return raw.map((value) => typeof value === "number" ? roundNumber(value) : value) as [string | number, string | number];
  }
  return [roundNumber(range.min), roundNumber(range.max)];
}

function hasOwnValue(record: Record<string, number> | undefined, key: string): boolean {
  return record !== undefined && Object.hasOwn(record, key);
}

function serializeParams(
  specs: ParamSpec[],
  overrides: Record<string, number> | undefined,
  presets?: ParamPresetSpec[],
): Record<string, unknown> {
  const output: Record<string, unknown> = {};
  for (const param of specs) {
    const value = hasOwnValue(overrides, param.name) ? overrides?.[param.name] ?? param.value : param.value;
    const boundedValue = Math.min(param.max, Math.max(param.min, value));
    const paramOutput: Record<string, number> = {
      min: roundNumber(param.min),
      max: roundNumber(param.max),
    };
    const defaultValue = param.min + (param.max - param.min) / 2;
    const defaultStep = (param.max - param.min) / 100;
    if (boundedValue !== defaultValue) paramOutput.value = roundNumber(boundedValue);
    if (param.step !== defaultStep) paramOutput.step = roundNumber(param.step);
    Object.defineProperty(output, param.name, {
      value: paramOutput,
      enumerable: true,
      configurable: true,
      writable: true,
    });
  }
  if (presets !== undefined && presets.length > 0) {
    output.presets = presets.map((preset) => ({
      label: preset.label,
      values: { ...preset.values },
    }));
  }
  return output;
}

function serializeReadout(readout: readonly ReadoutSpec[]): Array<Record<string, unknown>> {
  return readout.map((item) => {
    const out: Record<string, unknown> = {
      label: item.label,
      expr: item.expr,
    };
    if (item.precision !== undefined) out.precision = item.precision;
    return out;
  });
}

function serializeVector3D(vec: Vector3DSpec): Record<string, unknown> {
  const item: Record<string, unknown> = {};
  if (vec.x !== "0") item.x = vec.x;
  if (vec.y !== "0") item.y = vec.y;
  if (vec.z !== "0") item.z = vec.z;
  item.dx = vec.dx;
  item.dy = vec.dy;
  item.dz = vec.dz;
  if (vec.color !== undefined) item.color = vec.color;
  if (vec.width !== undefined) item.width = roundNumber(vec.width);
  if (vec.dashed !== undefined) item.dashed = vec.dashed;
  if (vec.label !== undefined) item.label = vec.label;
  return item;
}

function serializeVector2D(vec: Vector2DSpec): Record<string, unknown> {
  const item: Record<string, unknown> = {};
  if (vec.x !== "0") item.x = vec.x;
  if (vec.y !== "0") item.y = vec.y;
  item.dx = vec.dx;
  item.dy = vec.dy;
  if (vec.color !== undefined) item.color = vec.color;
  if (vec.width !== undefined) item.width = roundNumber(vec.width);
  if (vec.dashed !== undefined) item.dashed = vec.dashed;
  if (vec.label !== undefined) item.label = vec.label;
  return item;
}

function hasSurfaceAppearance(surface: SurfaceAppearance): boolean {
  return surface.color !== undefined
    || surface.opacity !== undefined
    || surface.wireframe !== undefined
    || surface.resolution !== undefined
    || surface.label !== undefined;
}

function serializeSurfaceAppearance(surface: SurfaceAppearance): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (surface.color !== undefined) out.color = surface.color;
  if (surface.opacity !== undefined) out.opacity = roundNumber(surface.opacity);
  if (surface.wireframe !== undefined) out.wireframe = surface.wireframe;
  if (surface.resolution !== undefined) out.resolution = roundNumber(surface.resolution);
  if (surface.label !== undefined) out.label = surface.label;
  return out;
}

export function plot3dToYamlObject(
  spec: Plot3DSpec,
  overrides: {
    view?: View3D;
    paramValues?: Record<string, number>;
    wireframe?: boolean;
    style?: PlotStyle | null;
    finish?: Plot3DFinish | null;
    contours?: boolean;
    floorProjection?: boolean;
  } = {},
): Record<string, unknown> {
  const output: Record<string, unknown> = {};
  const explicit = spec.surfaces
    .filter((surface): surface is Extract<Plot3DSpec["surfaces"][number], { type: "explicit" }> => surface.type === "explicit")
    .map((surface) => hasSurfaceAppearance(surface)
      ? { expr: surface.z, ...serializeSurfaceAppearance(surface) }
      : surface.z);
  const parametric = spec.surfaces.flatMap((surface, index) => surface.type === "parametric"
    ? [{
      x: surface.x,
      y: surface.y,
      z: surface.z,
      u: rangeValue(spec.rawRanges, `surface.${index}.u`, surface.u),
      v: rangeValue(spec.rawRanges, `surface.${index}.v`, surface.v),
      ...serializeSurfaceAppearance(surface),
    }]
    : []);
  const implicit = spec.surfaces
    .filter((surface): surface is Extract<Plot3DSpec["surfaces"][number], { type: "implicit" }> => surface.type === "implicit")
    .map((surface) => {
      const hasIso = surface.iso !== undefined && surface.iso !== 0;
      if (!hasIso && !hasSurfaceAppearance(surface)) {
        return surface.expr;
      }
      return {
        expr: surface.expr,
        ...(hasIso ? { iso: roundNumber(surface.iso!) } : {}),
        ...serializeSurfaceAppearance(surface),
      };
    });

  if (explicit.length === 1) output.z = explicit[0];
  if (explicit.length > 1) output.z = explicit;
  if (parametric.length === 1) output.parametric = parametric[0];
  if (parametric.length > 1) output.parametric = parametric;
  if (implicit.length === 1) output.implicit = implicit[0];
  if (implicit.length > 1) output.implicit = implicit;

  if (spec.curves !== undefined && spec.curves.length > 0) {
    const serializedCurves = spec.curves.map((curve, index) => {
      const item: Record<string, unknown> = {
        x: curve.x,
        y: curve.y,
        z: curve.z,
        t: rangeValue(spec.rawRanges, `curve3d.${index}.t`, curve.t),
      };
      if (curve.color !== undefined) item.color = curve.color;
      if (curve.dashed !== undefined) item.dashed = curve.dashed;
      if (curve.width !== undefined) item.width = roundNumber(curve.width);
      if (curve.label !== undefined) item.label = curve.label;
      return item;
    });
    output.curves = serializedCurves.length === 1 ? serializedCurves[0] : serializedCurves;
  }

  if (spec.points !== undefined && spec.points.length > 0) {
    const serializedPoints = spec.points.map((point) => {
      const item: Record<string, unknown> = {
        x: point.x,
        y: point.y,
        z: point.z,
      };
      if (point.color !== undefined) item.color = point.color;
      if (point.size !== undefined) item.size = roundNumber(point.size);
      if (point.label !== undefined) item.label = point.label;
      return item;
    });
    output.points = serializedPoints.length === 1 ? serializedPoints[0] : serializedPoints;
  }

  if (spec.vectors !== undefined && spec.vectors.length > 0) {
    const serializedVectors = spec.vectors.map(serializeVector3D);
    output.vectors = serializedVectors.length === 1 ? serializedVectors[0] : serializedVectors;
  }

  if (spec.x.min !== DEFAULT_RANGE_3D.min || spec.x.max !== DEFAULT_RANGE_3D.max) {
    output.x = rangeValue(spec.rawRanges, "x", spec.x);
  }
  if (spec.y.min !== DEFAULT_RANGE_3D.min || spec.y.max !== DEFAULT_RANGE_3D.max) {
    output.y = rangeValue(spec.rawRanges, "y", spec.y);
  }
  if (spec.z !== null) output.zRange = rangeValue(spec.rawRanges, "zRange", spec.z);
  if (spec.params.length > 0) {
    output.params = serializeParams(spec.params, overrides.paramValues, spec.paramPresets);
  }
  if (spec.readout !== undefined && spec.readout.length > 0) {
    output.readout = serializeReadout(spec.readout);
  }
  if (spec.resolution !== DEFAULT_RESOLUTION) output.resolution = roundNumber(spec.resolution);

  const activeStyle = overrides.style !== undefined ? overrides.style : (spec.style ?? null);
  if (activeStyle !== null) {
    output.style = activeStyle;
  }
  const activeFinish = overrides.finish !== undefined ? overrides.finish : (spec.finish ?? null);
  if (activeFinish !== null && (activeFinish !== "standard" || spec.finish === "standard")) {
    output.finish = activeFinish;
  }
  const activeContours = overrides.contours ?? (spec.contours === true);
  if (activeContours) output.contours = true;
  const activeFloorProjection = overrides.floorProjection ?? (spec.floorProjection === true);
  if (activeFloorProjection) output.floorProjection = true;
  const expectedColormap = STYLE_DEFAULT_COLORMAP[activeStyle ?? "fresh"];
  if (spec.colormapExplicit === true && overrides.style === undefined) {
    output.colormap = spec.colormap;
  } else if (spec.colormapExplicit !== false && spec.colormap !== expectedColormap && overrides.style === undefined) {
    output.colormap = spec.colormap;
  }

  if (spec.opacity !== undefined) output.opacity = roundNumber(spec.opacity);
  const wireframe = overrides.wireframe ?? spec.wireframe;
  if (wireframe) output.wireframe = true;

  const view = { ...spec.view, ...overrides.view };
  const viewOutput: Partial<View3D> = {};
  if (view.yaw !== DEFAULT_VIEW.yaw) viewOutput.yaw = roundNumber(view.yaw);
  if (view.pitch !== DEFAULT_VIEW.pitch) viewOutput.pitch = roundNumber(view.pitch);
  if (view.distance !== DEFAULT_VIEW.distance) viewOutput.distance = roundNumber(view.distance);
  if (Object.keys(viewOutput).length > 0) output.view = viewOutput;

  if (spec.height !== DEFAULT_HEIGHT_3D) output.height = roundNumber(spec.height);
  if (spec.title !== null) output.title = spec.title;
  return output;
}

function hasCurve2DAppearance(curve: Curve2DAppearance): boolean {
  return curve.color !== undefined
    || curve.dashed !== undefined
    || curve.width !== undefined
    || curve.opacity !== undefined
    || curve.label !== undefined;
}

function serializeCurve2DAppearance(curve: Curve2DAppearance): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (curve.color !== undefined) out.color = curve.color;
  if (curve.dashed !== undefined) out.dashed = curve.dashed;
  if (curve.width !== undefined) out.width = roundNumber(curve.width);
  if (curve.opacity !== undefined) out.opacity = roundNumber(curve.opacity);
  if (curve.label !== undefined) out.label = curve.label;
  return out;
}

function serializeFill2D(fill: Fill2DSpec): Record<string, unknown> {
  const out: Record<string, unknown> = { y1: fill.y1 };
  if (fill.y2 !== undefined) out.y2 = fill.y2;
  if (fill.domain !== undefined) {
    out.domain = fill.domain.map((v) => typeof v === "number" ? roundNumber(v) : v);
  }
  if (fill.color !== undefined) out.color = fill.color;
  if (fill.opacity !== undefined) out.opacity = roundNumber(fill.opacity);
  if (fill.where !== undefined) out.where = fill.where;
  return out;
}

function serializeRiemann2D(riemann: Riemann2DSpec): Record<string, unknown> {
  const out: Record<string, unknown> = {
    expr: riemann.expr,
    domain: riemann.domain.map((v) => typeof v === "number" ? roundNumber(v) : v),
  };
  if (riemann.n !== undefined) out.n = typeof riemann.n === "number" ? roundNumber(riemann.n) : riemann.n;
  if (riemann.method !== undefined) out.method = riemann.method;
  if (riemann.color !== undefined) out.color = riemann.color;
  if (riemann.opacity !== undefined) out.opacity = roundNumber(riemann.opacity);
  return out;
}

function serializeVectorField2D(vf: VectorField2DSpec): Record<string, unknown> {
  const out: Record<string, unknown> = { dx: vf.dx, dy: vf.dy };
  if (vf.density !== undefined) out.density = roundNumber(vf.density);
  if (vf.scale !== undefined) out.scale = roundNumber(vf.scale);
  if (vf.color !== undefined) out.color = vf.color;
  if (vf.colorByMagnitude !== undefined) out.colorByMagnitude = vf.colorByMagnitude;
  if (vf.streamlines !== undefined) out.streamlines = vf.streamlines;
  if (vf.seeds !== undefined && vf.seeds.length > 0) {
    out.seeds = vf.seeds.map(([x, y]) => [roundNumber(x), roundNumber(y)]);
  }
  return out;
}

export function plot2dToYamlObject(
  spec: Plot2DSpec,
  overrides: {
    x?: Range;
    y?: Range | null;
    paramValues?: Record<string, number>;
    style?: PlotStyle | null;
  } = {},
): Record<string, unknown> {
  const output: Record<string, unknown> = {};
  const functions = spec.curves
    .filter((curve): curve is Extract<Plot2DSpec["curves"][number], { type: "function" }> => curve.type === "function")
    .map((curve) => hasCurve2DAppearance(curve)
      ? { expr: curve.y, ...serializeCurve2DAppearance(curve) }
      : curve.y);
  const parametric = spec.curves.flatMap((curve, index) => curve.type === "parametric"
    ? [{
      x: curve.x,
      y: curve.y,
      t: rangeValue(spec.rawRanges, `curve.${index}.t`, curve.t),
      ...serializeCurve2DAppearance(curve),
    }]
    : []);
  const polar = spec.curves.flatMap<string | Record<string, unknown>>((curve, index) => {
    if (curve.type !== "polar") return [];
    const hasCustomTheta = spec.rawRanges?.[`curve.${index}.theta`] !== undefined
      || Math.abs(curve.theta.min) > 1e-9
      || Math.abs(curve.theta.max - 2 * Math.PI) > 1e-6;
    if (!hasCustomTheta && !hasCurve2DAppearance(curve)) {
      return [curve.r];
    }
    return [{
      r: curve.r,
      ...(hasCustomTheta ? { theta: rangeValue(spec.rawRanges, `curve.${index}.theta`, curve.theta) } : {}),
      ...serializeCurve2DAppearance(curve),
    }];
  });
  const implicit = spec.curves
    .filter((curve): curve is Extract<Plot2DSpec["curves"][number], { type: "implicit" }> => curve.type === "implicit")
    .map((curve) => {
      const hasIso = curve.iso !== undefined && curve.iso !== 0;
      const hasRes = curve.resolution !== undefined;
      if (!hasIso && !hasRes && !hasCurve2DAppearance(curve)) {
        return curve.expr;
      }
      return {
        expr: curve.expr,
        ...(hasIso ? { iso: roundNumber(curve.iso!) } : {}),
        ...(hasRes ? { resolution: roundNumber(curve.resolution!) } : {}),
        ...serializeCurve2DAppearance(curve),
      };
    });

  if (functions.length === 1) output.y = functions[0];
  if (functions.length > 1) output.y = functions;
  if (parametric.length === 1) output.parametric = parametric[0];
  if (parametric.length > 1) output.parametric = parametric;
  if (polar.length === 1) output.polar = polar[0];
  if (polar.length > 1) output.polar = polar;
  if (spec.polarGrid !== undefined) output.polarGrid = spec.polarGrid;
  if (implicit.length === 1) output.implicit = implicit[0];
  if (implicit.length > 1) output.implicit = implicit;

  if (spec.fills !== undefined && spec.fills.length > 0) {
    const serializedFills = spec.fills.map(serializeFill2D);
    output.fill = serializedFills.length === 1 ? serializedFills[0] : serializedFills;
  }
  if (spec.riemann !== undefined) {
    output.riemann = serializeRiemann2D(spec.riemann);
  }
  if (spec.vectorField !== undefined) {
    output.vectorField = serializeVectorField2D(spec.vectorField);
  }

  if (spec.vectors !== undefined && spec.vectors.length > 0) {
    const serializedVectors = spec.vectors.map(serializeVector2D);
    output.vectors = serializedVectors.length === 1 ? serializedVectors[0] : serializedVectors;
  }

  if (spec.points !== undefined && spec.points.length > 0) {
    const serializedPoints = spec.points.map((point) => {
      const item: Record<string, unknown> = {
        x: point.x,
        y: point.y,
      };
      if (point.color !== undefined) item.color = point.color;
      if (point.size !== undefined) item.size = roundNumber(point.size);
      if (point.label !== undefined) item.label = point.label;
      return item;
    });
    output.points = serializedPoints.length === 1 ? serializedPoints[0] : serializedPoints;
  }

  const x = overrides.x ?? spec.x;
  const xUnchanged = x.min === spec.x.min && x.max === spec.x.max;
  if (x.min !== DEFAULT_RANGE_2D.min || x.max !== DEFAULT_RANGE_2D.max || spec.xExplicit === true) {
    output.x = xUnchanged
      ? rangeValue(spec.rawRanges, "x", x)
      : [roundNumber(x.min), roundNumber(x.max)];
  }

  const y = overrides.y !== undefined ? overrides.y : spec.y;
  if (y !== null) {
    const yUnchanged = spec.y !== null && y.min === spec.y.min && y.max === spec.y.max;
    output.yRange = yUnchanged
      ? rangeValue(spec.rawRanges, "yRange", y)
      : [roundNumber(y.min), roundNumber(y.max)];
  }

  if (spec.params.length > 0) {
    output.params = serializeParams(spec.params, overrides.paramValues, spec.paramPresets);
  }
  if (spec.readout !== undefined && spec.readout.length > 0) {
    output.readout = serializeReadout(spec.readout);
  }
  const activeStyle = overrides.style !== undefined ? overrides.style : (spec.style ?? null);
  if (activeStyle !== null) output.style = activeStyle;
  if (spec.height !== DEFAULT_HEIGHT_2D) output.height = roundNumber(spec.height);
  if (spec.title !== null) output.title = spec.title;
  return output;
}
