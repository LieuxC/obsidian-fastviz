import type { ParamSpec, Plot3DSpec, Range, View3D } from "../types";

const DEFAULT_VIEW: View3D = { yaw: -45, pitch: 30, distance: 2.6 };
const DEFAULT_RANGE: Range = { min: -5, max: 5 };
const DEFAULT_RESOLUTION = 80;
const DEFAULT_HEIGHT = 420;

function roundNumber(value: number): number {
  return Number(value.toFixed(4));
}

function rangeValue(spec: Plot3DSpec, key: string, range: Range): [string | number, string | number] {
  const raw = spec.rawRanges?.[key];
  if (raw !== undefined) {
    return raw.map((value) => typeof value === "number" ? roundNumber(value) : value) as [string | number, string | number];
  }
  return [roundNumber(range.min), roundNumber(range.max)];
}

function hasOwnValue(record: Record<string, number> | undefined, key: string): boolean {
  return record !== undefined && Object.hasOwn(record, key);
}

function serializeParams(specs: ParamSpec[], overrides: Record<string, number> | undefined): Record<string, unknown> {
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
  return output;
}

function serializeParametricRange(spec: Plot3DSpec, key: string, range: Range): [string | number, string | number] {
  return rangeValue(spec, key, range);
}

export function plot3dToYamlObject(
  spec: Plot3DSpec,
  overrides: { view?: View3D; paramValues?: Record<string, number> } = {},
): Record<string, unknown> {
  const output: Record<string, unknown> = {};
  const explicit = spec.surfaces.filter((surface) => surface.type === "explicit");
  const parametric = spec.surfaces.flatMap((surface, index) => surface.type === "parametric"
    ? [{
      x: surface.x,
      y: surface.y,
      z: surface.z,
      u: serializeParametricRange(spec, `surface.${index}.u`, surface.u),
      v: serializeParametricRange(spec, `surface.${index}.v`, surface.v),
    }]
    : []);

  if (explicit.length === 1) output.z = explicit[0]?.z;
  if (explicit.length > 1) output.z = explicit.map((surface) => surface.z);
  if (parametric.length === 1) output.parametric = parametric[0];
  if (parametric.length > 1) output.parametric = parametric;

  if (spec.x.min !== DEFAULT_RANGE.min || spec.x.max !== DEFAULT_RANGE.max) {
    output.x = rangeValue(spec, "x", spec.x);
  }
  if (spec.y.min !== DEFAULT_RANGE.min || spec.y.max !== DEFAULT_RANGE.max) {
    output.y = rangeValue(spec, "y", spec.y);
  }
  if (spec.z !== null) output.zRange = rangeValue(spec, "zRange", spec.z);
  if (spec.params.length > 0) output.params = serializeParams(spec.params, overrides.paramValues);
  if (spec.resolution !== DEFAULT_RESOLUTION) output.resolution = roundNumber(spec.resolution);
  if (spec.colormap !== "viridis") output.colormap = spec.colormap;
  if (spec.wireframe) output.wireframe = true;

  const view = { ...spec.view, ...overrides.view };
  const viewOutput: Partial<View3D> = {};
  if (view.yaw !== DEFAULT_VIEW.yaw) viewOutput.yaw = roundNumber(view.yaw);
  if (view.pitch !== DEFAULT_VIEW.pitch) viewOutput.pitch = roundNumber(view.pitch);
  if (view.distance !== DEFAULT_VIEW.distance) viewOutput.distance = roundNumber(view.distance);
  if (Object.keys(viewOutput).length > 0) output.view = viewOutput;

  if (spec.height !== DEFAULT_HEIGHT) output.height = roundNumber(spec.height);
  if (spec.title !== null) output.title = spec.title;
  return output;
}
