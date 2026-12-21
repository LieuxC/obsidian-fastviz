import { FastVizError } from "../errors";
import {
  STYLE_DEFAULT_COLORMAP,
  type Colormap,
  type Curve2DAppearance,
  type Fill2DSpec,
  type FillBoundInput2D,
  type FillCurveRef2D,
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
const DEFAULT_POLAR_THETA: Range = { min: 0, max: 2 * Math.PI };
const DEFAULT_RESOLUTION = 80;
const DEFAULT_HEIGHT_3D = 420;
const DEFAULT_HEIGHT_2D = 320;
const VIEW_PITCH_MIN = -89;
const VIEW_PITCH_MAX = 89;
const VIEW_DISTANCE_MIN = 1.2;
const VIEW_DISTANCE_MAX = 10;

function persistFiniteNumber(value: number, fieldPath: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new FastVizError("CONFIG_INVALID", `${fieldPath} 必须是有限数字。`);
  }
  return Object.is(value, -0) ? 0 : value;
}

function persistNumericRange(range: Range, fieldPath: string): [number, number] {
  const min = persistFiniteNumber(range.min, `${fieldPath}[0]`);
  const max = persistFiniteNumber(range.max, `${fieldPath}[1]`);
  if (!(min < max) || !Number.isFinite(max - min)) {
    throw new FastVizError("CONFIG_INVALID", `${fieldPath} 必须是有限且递增的范围。`);
  }
  return [min, max];
}

function hasStringRawRange(
  rawRanges: Record<string, [string | number, string | number]> | undefined,
  key: string,
): boolean {
  const raw = rawRanges?.[key];
  return raw !== undefined && (typeof raw[0] === "string" || typeof raw[1] === "string");
}

function rangeValue(
  rawRanges: Record<string, [string | number, string | number]> | undefined,
  key: string,
  range: Range,
  fieldPath: string,
): [string | number, string | number] {
  const numericRange = persistNumericRange(range, fieldPath);
  const raw = rawRanges?.[key];
  if (raw !== undefined) {
    return raw.map((value, index) => (
      typeof value === "number"
        ? persistFiniteNumber(value, `${fieldPath}[${index}]`)
        : value
    )) as [string | number, string | number];
  }
  return numericRange;
}

function hasOwnValue(record: Record<string, number> | undefined, key: string): boolean {
  return record !== undefined && Object.hasOwn(record, key);
}

function setOwnProp(obj: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(obj, key, { value, enumerable: true, configurable: true, writable: true });
}

function serializeParams(
  specs: ParamSpec[],
  overrides: Record<string, number> | undefined,
  presets?: ParamPresetSpec[],
): Record<string, unknown> {
  const output: Record<string, unknown> = {};
  for (const param of specs) {
    const min = persistFiniteNumber(param.min, `params.${param.name}.min`);
    const max = persistFiniteNumber(param.max, `params.${param.name}.max`);
    const span = max - min;
    if (!(min < max) || !Number.isFinite(span)) {
      throw new FastVizError("CONFIG_INVALID", `params.${param.name} 范围必须有限且递增。`);
    }
    const rawValue = overrides !== undefined && hasOwnValue(overrides, param.name)
      ? overrides[param.name]
      : param.value;
    const validValue = persistFiniteNumber(rawValue, `params.${param.name}.value`);
    const boundedValue = persistFiniteNumber(Math.min(max, Math.max(min, validValue)), `params.${param.name}.value`);
    const step = persistFiniteNumber(param.step, `params.${param.name}.step`);
    if (!(step > 0)) {
      throw new FastVizError("CONFIG_INVALID", `params.${param.name}.step 必须大于 0。`);
    }
    const paramOutput: Record<string, number> = { min, max };
    if (boundedValue !== min + span / 2) paramOutput.value = boundedValue;
    if (step !== span / 100) paramOutput.step = step;
    setOwnProp(output, param.name, paramOutput);
  }
  if (presets !== undefined && presets.length > 0) {
    output.presets = presets.map((preset, presetIndex) => {
      const values: Record<string, number> = {};
      for (const [key, val] of Object.entries(preset.values)) {
        setOwnProp(values, key, persistFiniteNumber(val, `params.presets[${presetIndex}].values.${key}`));
      }
      return { label: preset.label, values };
    });
  }
  return output;
}

function serializeReadout(readout: readonly ReadoutSpec[]): Array<Record<string, unknown>> {
  return readout.map((item, index) => {
    const out: Record<string, unknown> = {
      label: item.label,
      expr: item.expr,
    };
    if (item.precision !== undefined) {
      out.precision = persistFiniteNumber(item.precision, `readout[${index}].precision`);
    }
    return out;
  });
}

function serializeVector3D(vec: Vector3DSpec, index: number): Record<string, unknown> {
  const item: Record<string, unknown> = {};
  if (vec.x !== "0") item.x = vec.x;
  if (vec.y !== "0") item.y = vec.y;
  if (vec.z !== "0") item.z = vec.z;
  item.dx = vec.dx;
  item.dy = vec.dy;
  item.dz = vec.dz;
  if (vec.color !== undefined) item.color = vec.color;
  if (vec.width !== undefined) item.width = persistFiniteNumber(vec.width, `vectors[${index}].width`);
  if (vec.dashed !== undefined) item.dashed = vec.dashed;
  if (vec.label !== undefined) item.label = vec.label;
  return item;
}

function serializeVector2D(vec: Vector2DSpec, index: number): Record<string, unknown> {
  const item: Record<string, unknown> = {};
  if (vec.x !== "0") item.x = vec.x;
  if (vec.y !== "0") item.y = vec.y;
  item.dx = vec.dx;
  item.dy = vec.dy;
  if (vec.color !== undefined) item.color = vec.color;
  if (vec.width !== undefined) item.width = persistFiniteNumber(vec.width, `vectors[${index}].width`);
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

function serializeSurfaceAppearance(surface: SurfaceAppearance, fieldPath: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (surface.color !== undefined) out.color = surface.color;
  if (surface.opacity !== undefined) out.opacity = persistFiniteNumber(surface.opacity, `${fieldPath}.opacity`);
  if (surface.wireframe !== undefined) out.wireframe = surface.wireframe;
  if (surface.resolution !== undefined) out.resolution = persistFiniteNumber(surface.resolution, `${fieldPath}.resolution`);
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
    colormap?: Colormap | null;
    contours?: boolean;
    contoursExplicit?: boolean;
    floorProjection?: boolean;
    floorProjectionExplicit?: boolean;
    wireframeExplicit?: boolean;
  } = {},
): Record<string, unknown> {
  const output: Record<string, unknown> = {};
  const explicit = spec.surfaces
    .filter((surface): surface is Extract<Plot3DSpec["surfaces"][number], { type: "explicit" }> => surface.type === "explicit")
    .map((surface, index) => hasSurfaceAppearance(surface)
      ? { expr: surface.z, ...serializeSurfaceAppearance(surface, `z[${index}]`) }
      : surface.z);
  let parametricIndex = 0;
  const parametric = spec.surfaces.flatMap((surface, index) => {
    if (surface.type !== "parametric") return [];
    const fieldPath = `parametric[${parametricIndex}]`;
    parametricIndex += 1;
    return [{
      x: surface.x,
      y: surface.y,
      z: surface.z,
      u: rangeValue(spec.rawRanges, `surface.${index}.u`, surface.u, `${fieldPath}.u`),
      v: rangeValue(spec.rawRanges, `surface.${index}.v`, surface.v, `${fieldPath}.v`),
      ...serializeSurfaceAppearance(surface, fieldPath),
    }];
  });
  const implicit = spec.surfaces
    .filter((surface): surface is Extract<Plot3DSpec["surfaces"][number], { type: "implicit" }> => surface.type === "implicit")
    .map((surface, index) => {
      const fieldPath = `implicit[${index}]`;
      const iso = surface.iso !== undefined ? persistFiniteNumber(surface.iso, `${fieldPath}.iso`) : undefined;
      const hasIso = iso !== undefined && iso !== 0;
      if (!hasIso && !hasSurfaceAppearance(surface)) {
        return surface.expr;
      }
      return {
        expr: surface.expr,
        ...(hasIso ? { iso } : {}),
        ...serializeSurfaceAppearance(surface, fieldPath),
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
        t: rangeValue(spec.rawRanges, `curve3d.${index}.t`, curve.t, `curves[${index}].t`),
      };
      if (curve.color !== undefined) item.color = curve.color;
      if (curve.dashed !== undefined) item.dashed = curve.dashed;
      if (curve.width !== undefined) item.width = persistFiniteNumber(curve.width, `curves[${index}].width`);
      if (curve.label !== undefined) item.label = curve.label;
      return item;
    });
    output.curves = serializedCurves.length === 1 ? serializedCurves[0] : serializedCurves;
  }

  if (spec.points !== undefined && spec.points.length > 0) {
    const serializedPoints = spec.points.map((point, index) => {
      const item: Record<string, unknown> = {
        x: point.x,
        y: point.y,
        z: point.z,
      };
      if (point.color !== undefined) item.color = point.color;
      if (point.size !== undefined) item.size = persistFiniteNumber(point.size, `points[${index}].size`);
      if (point.label !== undefined) item.label = point.label;
      return item;
    });
    output.points = serializedPoints.length === 1 ? serializedPoints[0] : serializedPoints;
  }

  if (spec.vectors !== undefined && spec.vectors.length > 0) {
    const serializedVectors = spec.vectors.map((vec, index) => serializeVector3D(vec, index));
    output.vectors = serializedVectors.length === 1 ? serializedVectors[0] : serializedVectors;
  }

  if (spec.x.min !== DEFAULT_RANGE_3D.min || spec.x.max !== DEFAULT_RANGE_3D.max || hasStringRawRange(spec.rawRanges, "x")) {
    output.x = rangeValue(spec.rawRanges, "x", spec.x, "x");
  }
  if (spec.y.min !== DEFAULT_RANGE_3D.min || spec.y.max !== DEFAULT_RANGE_3D.max || hasStringRawRange(spec.rawRanges, "y")) {
    output.y = rangeValue(spec.rawRanges, "y", spec.y, "y");
  }
  if (spec.z !== null) output.zRange = rangeValue(spec.rawRanges, "zRange", spec.z, "zRange");
  if (spec.params.length > 0) {
    output.params = serializeParams(spec.params, overrides.paramValues, spec.paramPresets);
  }
  if (spec.readout !== undefined && spec.readout.length > 0) {
    output.readout = serializeReadout(spec.readout);
  }
  const resolution = persistFiniteNumber(spec.resolution, "resolution");
  if (resolution !== DEFAULT_RESOLUTION) output.resolution = resolution;

  const activeStyle = overrides.style !== undefined ? overrides.style : (spec.style ?? null);
  if (activeStyle !== null) {
    output.style = activeStyle;
  }
  const activeFinish = overrides.finish !== undefined ? overrides.finish : (spec.finish ?? null);
  if (activeFinish !== null && (activeFinish !== "standard" || spec.finish === "standard")) {
    output.finish = activeFinish;
  }
  const activeContours = overrides.contours ?? (spec.contours === true);
  const keepExplicitContoursOff = !activeContours && (
    overrides.contoursExplicit === true || (spec.contoursExplicit === true && spec.contours !== true)
  );
  if (activeContours) output.contours = true;
  else if (keepExplicitContoursOff) output.contours = false;

  const activeFloorProjection = overrides.floorProjection ?? (spec.floorProjection === true);
  const keepExplicitFloorOff = !activeFloorProjection && (
    overrides.floorProjectionExplicit === true || (spec.floorProjectionExplicit === true && spec.floorProjection !== true)
  );
  if (activeFloorProjection) output.floorProjection = true;
  else if (keepExplicitFloorOff) output.floorProjection = false;
  if (overrides.colormap !== undefined) {
    if (overrides.colormap !== null) {
      output.colormap = overrides.colormap;
    }
  } else if (spec.colormapExplicit === true) {
    output.colormap = spec.colormap;
  } else if (spec.colormapExplicit !== false) {
    const specDefaultColormap = STYLE_DEFAULT_COLORMAP[spec.style ?? "fresh"];
    if (spec.colormap !== specDefaultColormap) {
      output.colormap = spec.colormap;
    }
  }

  if (spec.opacity !== undefined) output.opacity = persistFiniteNumber(spec.opacity, "opacity");
  const wireframe = overrides.wireframe ?? spec.wireframe;
  const keepExplicitWireOff = !wireframe && (
    overrides.wireframeExplicit === true || (spec.wireframeExplicit === true && !spec.wireframe)
  );
  if (wireframe) output.wireframe = true;
  else if (keepExplicitWireOff) output.wireframe = false;

  const view = overrides.view ?? spec.view;
  const yaw = persistFiniteNumber(view.yaw, "view.yaw");
  const pitch = persistFiniteNumber(
    Math.min(VIEW_PITCH_MAX, Math.max(VIEW_PITCH_MIN, persistFiniteNumber(view.pitch, "view.pitch"))),
    "view.pitch",
  );
  const distance = persistFiniteNumber(
    Math.min(VIEW_DISTANCE_MAX, Math.max(VIEW_DISTANCE_MIN, persistFiniteNumber(view.distance, "view.distance"))),
    "view.distance",
  );
  let targetOutput: [number, number, number] | undefined;
  if (view.target !== undefined) {
    if (!Array.isArray(view.target) || view.target.length !== 3) {
      throw new FastVizError("CONFIG_INVALID", "保存视图失败：view.target 必须是包含恰好 3 个有限数字的数组。");
    }
    const tx = persistFiniteNumber(view.target[0], "view.target[0]");
    const ty = persistFiniteNumber(view.target[1], "view.target[1]");
    const tz = persistFiniteNumber(view.target[2], "view.target[2]");
    if (Math.hypot(tx, ty, tz) > 1e-9) {
      targetOutput = [tx, ty, tz];
    }
  }
  const viewOutput: Partial<View3D> = {};
  if (yaw !== DEFAULT_VIEW.yaw) viewOutput.yaw = yaw;
  if (pitch !== DEFAULT_VIEW.pitch) viewOutput.pitch = pitch;
  if (distance !== DEFAULT_VIEW.distance) viewOutput.distance = distance;
  if (targetOutput !== undefined) viewOutput.target = targetOutput;
  if (Object.keys(viewOutput).length > 0) output.view = viewOutput;

  const height = persistFiniteNumber(spec.height, "height");
  if (height !== DEFAULT_HEIGHT_3D) output.height = height;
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

function serializeCurve2DAppearance(curve: Curve2DAppearance, fieldPath: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (curve.color !== undefined) out.color = curve.color;
  if (curve.dashed !== undefined) out.dashed = curve.dashed;
  if (curve.width !== undefined) out.width = persistFiniteNumber(curve.width, `${fieldPath}.width`);
  if (curve.opacity !== undefined) out.opacity = persistFiniteNumber(curve.opacity, `${fieldPath}.opacity`);
  if (curve.label !== undefined) out.label = curve.label;
  return out;
}

function serializeFillBound(bound: FillBoundInput2D, fieldPath: string): string | number | FillCurveRef2D {
  if (typeof bound === "number") return persistFiniteNumber(bound, fieldPath);
  if (typeof bound === "string") return bound;
  const curve = persistFiniteNumber(bound.curve, `${fieldPath}.curve`);
  if (!Number.isInteger(curve) || curve < 0) {
    throw new FastVizError("CONFIG_INVALID", `保存视图失败：${fieldPath}.curve 必须是非负整数。`);
  }
  return { curve };
}

function serializeFill2D(fill: Fill2DSpec, index: number): Record<string, unknown> {
  const fieldPath = `fill[${index}]`;
  const out: Record<string, unknown> = {
    y1: serializeFillBound(fill.y1, `${fieldPath}.y1`),
  };
  if (fill.y2 !== undefined) {
    out.y2 = serializeFillBound(fill.y2, `${fieldPath}.y2`);
  }
  if (fill.domain !== undefined) {
    out.domain = fill.domain.map((v, domIndex) => (
      typeof v === "number" ? persistFiniteNumber(v, `${fieldPath}.domain[${domIndex}]`) : v
    ));
  }
  if (fill.color !== undefined) out.color = fill.color;
  if (fill.opacity !== undefined) out.opacity = persistFiniteNumber(fill.opacity, `${fieldPath}.opacity`);
  if (fill.where !== undefined) out.where = fill.where;
  return out;
}

function serializeRiemann2D(riemann: Riemann2DSpec): Record<string, unknown> {
  const out: Record<string, unknown> = {
    expr: riemann.expr,
    domain: riemann.domain.map((v, domIndex) => (
      typeof v === "number" ? persistFiniteNumber(v, `riemann.domain[${domIndex}]`) : v
    )),
  };
  if (riemann.n !== undefined) {
    out.n = typeof riemann.n === "number" ? persistFiniteNumber(riemann.n, "riemann.n") : riemann.n;
  }
  if (riemann.method !== undefined) out.method = riemann.method;
  if (riemann.color !== undefined) out.color = riemann.color;
  if (riemann.opacity !== undefined) out.opacity = persistFiniteNumber(riemann.opacity, "riemann.opacity");
  return out;
}

function serializeVectorField2D(vf: VectorField2DSpec): Record<string, unknown> {
  const out: Record<string, unknown> = { dx: vf.dx, dy: vf.dy };
  if (vf.density !== undefined) out.density = persistFiniteNumber(vf.density, "vectorField.density");
  if (vf.scale !== undefined) out.scale = persistFiniteNumber(vf.scale, "vectorField.scale");
  if (vf.color !== undefined) out.color = vf.color;
  if (vf.colorByMagnitude !== undefined) out.colorByMagnitude = vf.colorByMagnitude;
  if (vf.streamlines !== undefined) out.streamlines = vf.streamlines;
  if (vf.seeds !== undefined && vf.seeds.length > 0) {
    out.seeds = vf.seeds.map(([x, y], index) => [
      persistFiniteNumber(x, `vectorField.seeds[${index}][0]`),
      persistFiniteNumber(y, `vectorField.seeds[${index}][1]`),
    ]);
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
    .map((curve, index) => hasCurve2DAppearance(curve)
      ? { expr: curve.y, ...serializeCurve2DAppearance(curve, `y[${index}]`) }
      : curve.y);
  let parametricIndex = 0;
  const parametric = spec.curves.flatMap((curve, index) => {
    if (curve.type !== "parametric") return [];
    const fieldPath = `parametric[${parametricIndex}]`;
    parametricIndex += 1;
    return [{
      x: curve.x,
      y: curve.y,
      t: rangeValue(spec.rawRanges, `curve.${index}.t`, curve.t, `${fieldPath}.t`),
      ...serializeCurve2DAppearance(curve, fieldPath),
    }];
  });
  let polarIndex = 0;
  const polar = spec.curves.flatMap<string | Record<string, unknown>>((curve, index) => {
    if (curve.type !== "polar") return [];
    const fieldPath = `polar[${polarIndex}]`;
    polarIndex += 1;
    const hasCustomTheta = spec.rawRanges?.[`curve.${index}.theta`] !== undefined
      || curve.theta.min !== DEFAULT_POLAR_THETA.min
      || curve.theta.max !== DEFAULT_POLAR_THETA.max;
    if (!hasCustomTheta && !hasCurve2DAppearance(curve)) {
      return [curve.r];
    }
    return [{
      r: curve.r,
      ...(hasCustomTheta ? { theta: rangeValue(spec.rawRanges, `curve.${index}.theta`, curve.theta, `${fieldPath}.theta`) } : {}),
      ...serializeCurve2DAppearance(curve, fieldPath),
    }];
  });
  const implicit = spec.curves
    .filter((curve): curve is Extract<Plot2DSpec["curves"][number], { type: "implicit" }> => curve.type === "implicit")
    .map((curve, index) => {
      const fieldPath = `implicit[${index}]`;
      const iso = curve.iso !== undefined ? persistFiniteNumber(curve.iso, `${fieldPath}.iso`) : undefined;
      const resolution = curve.resolution !== undefined
        ? persistFiniteNumber(curve.resolution, `${fieldPath}.resolution`)
        : undefined;
      const hasIso = iso !== undefined && iso !== 0;
      const hasRes = resolution !== undefined;
      if (!hasIso && !hasRes && !hasCurve2DAppearance(curve)) {
        return curve.expr;
      }
      return {
        expr: curve.expr,
        ...(hasIso ? { iso } : {}),
        ...(hasRes ? { resolution } : {}),
        ...serializeCurve2DAppearance(curve, fieldPath),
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
    const serializedFills = spec.fills.map((fill, index) => serializeFill2D(fill, index));
    output.fill = serializedFills.length === 1 ? serializedFills[0] : serializedFills;
  }
  if (spec.riemann !== undefined) {
    output.riemann = serializeRiemann2D(spec.riemann);
  }
  if (spec.vectorField !== undefined) {
    output.vectorField = serializeVectorField2D(spec.vectorField);
  }

  if (spec.vectors !== undefined && spec.vectors.length > 0) {
    const serializedVectors = spec.vectors.map((vec, index) => serializeVector2D(vec, index));
    output.vectors = serializedVectors.length === 1 ? serializedVectors[0] : serializedVectors;
  }

  if (spec.points !== undefined && spec.points.length > 0) {
    const serializedPoints = spec.points.map((point, index) => {
      const item: Record<string, unknown> = {
        x: point.x,
        y: point.y,
      };
      if (point.color !== undefined) item.color = point.color;
      if (point.size !== undefined) item.size = persistFiniteNumber(point.size, `points[${index}].size`);
      if (point.label !== undefined) item.label = point.label;
      return item;
    });
    output.points = serializedPoints.length === 1 ? serializedPoints[0] : serializedPoints;
  }

  const x = overrides.x ?? spec.x;
  const xUnchanged = x.min === spec.x.min && x.max === spec.x.max;
  if (x.min !== DEFAULT_RANGE_2D.min || x.max !== DEFAULT_RANGE_2D.max || spec.xExplicit === true || hasStringRawRange(spec.rawRanges, "x")) {
    output.x = xUnchanged
      ? rangeValue(spec.rawRanges, "x", x, "x")
      : persistNumericRange(x, "x");
  }

  const y = overrides.y !== undefined ? overrides.y : spec.y;
  if (y !== null) {
    const yUnchanged = spec.y !== null && y.min === spec.y.min && y.max === spec.y.max;
    output.yRange = yUnchanged
      ? rangeValue(spec.rawRanges, "yRange", y, "yRange")
      : persistNumericRange(y, "yRange");
  }

  if (spec.params.length > 0) {
    output.params = serializeParams(spec.params, overrides.paramValues, spec.paramPresets);
  }
  if (spec.readout !== undefined && spec.readout.length > 0) {
    output.readout = serializeReadout(spec.readout);
  }
  const activeStyle = overrides.style !== undefined ? overrides.style : (spec.style ?? null);
  if (activeStyle !== null) output.style = activeStyle;
  const height = persistFiniteNumber(spec.height, "height");
  if (height !== DEFAULT_HEIGHT_2D) output.height = height;
  if (spec.title !== null) output.title = spec.title;
  return output;
}
