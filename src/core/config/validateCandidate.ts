import { FastVizError } from "../errors";
import {
  STYLE_DEFAULT_COLORMAP,
  type Colormap,
  type Curve2D,
  type Curve3DSpec,
  type Fill2DSpec,
  type FillBoundInput2D,
  type ParamPresetSpec,
  type ParamSpec,
  type Plot2DSpec,
  type Plot3DFinish,
  type Plot3DSpec,
  type PlotStyle,
  type Point2DSpec,
  type Point3DSpec,
  type Range,
  type ReadoutSpec,
  type Riemann2DSpec,
  type Surface3D,
  type Vector2DSpec,
  type Vector3DSpec,
  type VectorField2DSpec,
  type View3D,
} from "../types";
import type { YamlParser } from "./detect";
import { parsePlot2D } from "./plot2dConfig";
import { parsePlot3D } from "./plot3dConfig";

export interface ValidationIssue {
  path: string;
  message: string;
}

export interface CandidateValidationResult {
  ok: boolean;
  issues: ValidationIssue[];
  summary: string;
}

export interface Plot3DAllowedChanges {
  view?: View3D;
  paramValues?: Record<string, number>;
  wireframe?: boolean;
  contours?: boolean;
  floorProjection?: boolean;
  style?: PlotStyle | null;
  finish?: Plot3DFinish | null;
  colormap?: Colormap | null;
}

export interface Plot2DAllowedChanges {
  x?: Range;
  y?: Range | null;
  paramValues?: Record<string, number>;
  style?: PlotStyle | null;
}

const VIEW_PITCH_MIN = -89;
const VIEW_PITCH_MAX = 89;
const VIEW_DISTANCE_MIN = 1.2;
const VIEW_DISTANCE_MAX = 10;

function normNum(n: number): number {
  return Object.is(n, -0) ? 0 : n;
}

function sameNum(a: number | undefined, b: number | undefined): boolean {
  if (a === undefined || b === undefined) return a === b;
  return Number.isFinite(a) && Number.isFinite(b) && normNum(a) === normNum(b);
}

function sameScalar(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return sameNum(a, b);
  return a === b;
}

function pushDiff(issues: ValidationIssue[], path: string, expected: unknown, actual: unknown): void {
  issues.push({
    path,
    message: `${path} 发生未授权变化（期望 ${formatVal(expected)}，实际 ${formatVal(actual)}）`,
  });
}

function formatVal(value: unknown): string {
  if (value === undefined) return "未设置";
  if (value === null) return "null";
  if (typeof value === "string") return `"${value}"`;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return "[object]";
}

function compareField(issues: ValidationIssue[], path: string, expected: unknown, actual: unknown): void {
  if (!sameScalar(expected, actual)) {
    pushDiff(issues, path, expected, actual);
  }
}

function compareRange(issues: ValidationIssue[], path: string, expected: Range | null, actual: Range | null): void {
  if (expected === null || actual === null) {
    if (expected !== actual) pushDiff(issues, path, expected, actual);
    return;
  }
  compareField(issues, `${path}.min`, expected.min, actual.min);
  compareField(issues, `${path}.max`, expected.max, actual.max);
}

function compareRawRange(
  issues: ValidationIssue[],
  path: string,
  expected: [string | number, string | number] | undefined,
  actual: [string | number, string | number] | undefined,
): void {
  if (expected === undefined) return;
  const hasString = typeof expected[0] === "string" || typeof expected[1] === "string";
  if (!hasString) return;
  if (actual === undefined) {
    pushDiff(issues, path, `[${expected[0]}, ${expected[1]}]`, undefined);
    return;
  }
  compareField(issues, `${path}[0]`, expected[0], actual[0]);
  compareField(issues, `${path}[1]`, expected[1], actual[1]);
}

function compareParams(
  issues: ValidationIssue[],
  expectedParams: readonly ParamSpec[],
  actualParams: readonly ParamSpec[],
  allowedParamValues: Record<string, number> | undefined,
): void {
  if (expectedParams.length !== actualParams.length) {
    pushDiff(issues, "params.length", expectedParams.length, actualParams.length);
    return;
  }
  for (let i = 0; i < expectedParams.length; i += 1) {
    const exp = expectedParams[i];
    const act = actualParams[i];
    const prefix = `params.${exp.name}`;
    compareField(issues, `params[${i}].name`, exp.name, act.name);
    compareField(issues, `${prefix}.min`, exp.min, act.min);
    compareField(issues, `${prefix}.max`, exp.max, act.max);
    compareField(issues, `${prefix}.step`, exp.step, act.step);
    let expectedValue = exp.value;
    if (allowedParamValues !== undefined && Object.hasOwn(allowedParamValues, exp.name)) {
      const candidateVal = allowedParamValues[exp.name];
      if (typeof candidateVal !== "number" || !Number.isFinite(candidateVal)) {
        issues.push({ path: `${prefix}.value`, message: `${prefix}.value 必须是有限数字。` });
        continue;
      }
      expectedValue = Math.min(exp.max, Math.max(exp.min, candidateVal));
    }
    compareField(issues, `${prefix}.value`, expectedValue, act.value);
  }
}

function comparePresets(
  issues: ValidationIssue[],
  expected: readonly ParamPresetSpec[] | undefined,
  actual: readonly ParamPresetSpec[] | undefined,
): void {
  const expList = expected ?? [];
  const actList = actual ?? [];
  if (expList.length !== actList.length) {
    pushDiff(issues, "params.presets.length", expList.length, actList.length);
    return;
  }
  for (let i = 0; i < expList.length; i += 1) {
    const exp = expList[i];
    const act = actList[i];
    compareField(issues, `params.presets[${i}].label`, exp.label, act.label);
    const expKeys = Object.keys(exp.values);
    const actKeys = Object.keys(act.values);
    if (expKeys.length !== actKeys.length) {
      pushDiff(issues, `params.presets[${i}].values`, expKeys.join(","), actKeys.join(","));
      continue;
    }
    for (const key of expKeys) {
      if (!Object.hasOwn(act.values, key)) {
        pushDiff(issues, `params.presets[${i}].values.${key}`, exp.values[key], undefined);
      } else {
        compareField(issues, `params.presets[${i}].values.${key}`, exp.values[key], act.values[key]);
      }
    }
  }
}

function compareReadouts(
  issues: ValidationIssue[],
  expected: readonly ReadoutSpec[] | undefined,
  actual: readonly ReadoutSpec[] | undefined,
): void {
  const expList = expected ?? [];
  const actList = actual ?? [];
  if (expList.length !== actList.length) {
    pushDiff(issues, "readout.length", expList.length, actList.length);
    return;
  }
  for (let i = 0; i < expList.length; i += 1) {
    const exp = expList[i];
    const act = actList[i];
    compareField(issues, `readout[${i}].label`, exp.label, act.label);
    compareField(issues, `readout[${i}].expr`, exp.expr, act.expr);
    compareField(issues, `readout[${i}].precision`, exp.precision, act.precision);
  }
}

function compareSurfaces3D(
  issues: ValidationIssue[],
  expected: readonly Surface3D[],
  actual: readonly Surface3D[],
  origRawRanges: Plot3DSpec["rawRanges"],
  candRawRanges: Plot3DSpec["rawRanges"],
): void {
  if (expected.length !== actual.length) {
    pushDiff(issues, "surfaces.length", expected.length, actual.length);
    return;
  }
  for (let i = 0; i < expected.length; i += 1) {
    const exp = expected[i];
    const act = actual[i];
    const prefix = `surfaces[${i}]`;
    if (exp.type !== act.type) {
      pushDiff(issues, `${prefix}.type`, exp.type, act.type);
      continue;
    }
    compareField(issues, `${prefix}.color`, exp.color, act.color);
    compareField(issues, `${prefix}.opacity`, exp.opacity, act.opacity);
    compareField(issues, `${prefix}.wireframe`, exp.wireframe, act.wireframe);
    compareField(issues, `${prefix}.resolution`, exp.resolution, act.resolution);
    compareField(issues, `${prefix}.label`, exp.label, act.label);
    if (exp.type === "explicit" && act.type === "explicit") {
      compareField(issues, `${prefix}.z`, exp.z, act.z);
    } else if (exp.type === "implicit" && act.type === "implicit") {
      compareField(issues, `${prefix}.expr`, exp.expr, act.expr);
      compareField(issues, `${prefix}.iso`, exp.iso ?? 0, act.iso ?? 0);
    } else if (exp.type === "parametric" && act.type === "parametric") {
      compareField(issues, `${prefix}.x`, exp.x, act.x);
      compareField(issues, `${prefix}.y`, exp.y, act.y);
      compareField(issues, `${prefix}.z`, exp.z, act.z);
      compareRange(issues, `${prefix}.u`, exp.u, act.u);
      compareRange(issues, `${prefix}.v`, exp.v, act.v);
      compareRawRange(issues, `rawRanges.surface.${i}.u`, origRawRanges?.[`surface.${i}.u`], candRawRanges?.[`surface.${i}.u`]);
      compareRawRange(issues, `rawRanges.surface.${i}.v`, origRawRanges?.[`surface.${i}.v`], candRawRanges?.[`surface.${i}.v`]);
    }
  }
}

function compareCurves3D(
  issues: ValidationIssue[],
  expected: readonly Curve3DSpec[] | undefined,
  actual: readonly Curve3DSpec[] | undefined,
  origRawRanges: Plot3DSpec["rawRanges"],
  candRawRanges: Plot3DSpec["rawRanges"],
): void {
  const expList = expected ?? [];
  const actList = actual ?? [];
  if (expList.length !== actList.length) {
    pushDiff(issues, "curves.length", expList.length, actList.length);
    return;
  }
  for (let i = 0; i < expList.length; i += 1) {
    const exp = expList[i];
    const act = actList[i];
    const prefix = `curves[${i}]`;
    compareField(issues, `${prefix}.x`, exp.x, act.x);
    compareField(issues, `${prefix}.y`, exp.y, act.y);
    compareField(issues, `${prefix}.z`, exp.z, act.z);
    compareRange(issues, `${prefix}.t`, exp.t, act.t);
    compareRawRange(issues, `rawRanges.curve3d.${i}.t`, origRawRanges?.[`curve3d.${i}.t`], candRawRanges?.[`curve3d.${i}.t`]);
    compareField(issues, `${prefix}.color`, exp.color, act.color);
    compareField(issues, `${prefix}.dashed`, exp.dashed, act.dashed);
    compareField(issues, `${prefix}.width`, exp.width, act.width);
    compareField(issues, `${prefix}.label`, exp.label, act.label);
  }
}

function comparePoints3D(
  issues: ValidationIssue[],
  expected: readonly Point3DSpec[] | undefined,
  actual: readonly Point3DSpec[] | undefined,
): void {
  const expList = expected ?? [];
  const actList = actual ?? [];
  if (expList.length !== actList.length) {
    pushDiff(issues, "points.length", expList.length, actList.length);
    return;
  }
  for (let i = 0; i < expList.length; i += 1) {
    const exp = expList[i];
    const act = actList[i];
    const prefix = `points[${i}]`;
    compareField(issues, `${prefix}.x`, exp.x, act.x);
    compareField(issues, `${prefix}.y`, exp.y, act.y);
    compareField(issues, `${prefix}.z`, exp.z, act.z);
    compareField(issues, `${prefix}.color`, exp.color, act.color);
    compareField(issues, `${prefix}.size`, exp.size, act.size);
    compareField(issues, `${prefix}.label`, exp.label, act.label);
  }
}

function compareVectors3D(
  issues: ValidationIssue[],
  expected: readonly Vector3DSpec[] | undefined,
  actual: readonly Vector3DSpec[] | undefined,
): void {
  const expList = expected ?? [];
  const actList = actual ?? [];
  if (expList.length !== actList.length) {
    pushDiff(issues, "vectors.length", expList.length, actList.length);
    return;
  }
  for (let i = 0; i < expList.length; i += 1) {
    const exp = expList[i];
    const act = actList[i];
    const prefix = `vectors[${i}]`;
    compareField(issues, `${prefix}.x`, exp.x, act.x);
    compareField(issues, `${prefix}.y`, exp.y, act.y);
    compareField(issues, `${prefix}.z`, exp.z, act.z);
    compareField(issues, `${prefix}.dx`, exp.dx, act.dx);
    compareField(issues, `${prefix}.dy`, exp.dy, act.dy);
    compareField(issues, `${prefix}.dz`, exp.dz, act.dz);
    compareField(issues, `${prefix}.color`, exp.color, act.color);
    compareField(issues, `${prefix}.width`, exp.width, act.width);
    compareField(issues, `${prefix}.dashed`, exp.dashed, act.dashed);
    compareField(issues, `${prefix}.label`, exp.label, act.label);
  }
}

function compareCurves2D(
  issues: ValidationIssue[],
  expected: readonly Curve2D[],
  actual: readonly Curve2D[],
  origRawRanges: Plot2DSpec["rawRanges"],
  candRawRanges: Plot2DSpec["rawRanges"],
): void {
  if (expected.length !== actual.length) {
    pushDiff(issues, "curves.length", expected.length, actual.length);
    return;
  }
  for (let i = 0; i < expected.length; i += 1) {
    const exp = expected[i];
    const act = actual[i];
    const prefix = `curves[${i}]`;
    if (exp.type !== act.type) {
      pushDiff(issues, `${prefix}.type`, exp.type, act.type);
      continue;
    }
    compareField(issues, `${prefix}.color`, exp.color, act.color);
    compareField(issues, `${prefix}.dashed`, exp.dashed, act.dashed);
    compareField(issues, `${prefix}.width`, exp.width, act.width);
    compareField(issues, `${prefix}.opacity`, exp.opacity, act.opacity);
    compareField(issues, `${prefix}.label`, exp.label, act.label);
    if (exp.type === "function" && act.type === "function") {
      compareField(issues, `${prefix}.y`, exp.y, act.y);
    } else if (exp.type === "parametric" && act.type === "parametric") {
      compareField(issues, `${prefix}.x`, exp.x, act.x);
      compareField(issues, `${prefix}.y`, exp.y, act.y);
      compareRange(issues, `${prefix}.t`, exp.t, act.t);
      compareRawRange(issues, `rawRanges.curve.${i}.t`, origRawRanges?.[`curve.${i}.t`], candRawRanges?.[`curve.${i}.t`]);
    } else if (exp.type === "polar" && act.type === "polar") {
      compareField(issues, `${prefix}.r`, exp.r, act.r);
      compareRange(issues, `${prefix}.theta`, exp.theta, act.theta);
      compareRawRange(issues, `rawRanges.curve.${i}.theta`, origRawRanges?.[`curve.${i}.theta`], candRawRanges?.[`curve.${i}.theta`]);
    } else if (exp.type === "implicit" && act.type === "implicit") {
      compareField(issues, `${prefix}.expr`, exp.expr, act.expr);
      compareField(issues, `${prefix}.iso`, exp.iso ?? 0, act.iso ?? 0);
      compareField(issues, `${prefix}.resolution`, exp.resolution, act.resolution);
    }
  }
}

function comparePoints2D(
  issues: ValidationIssue[],
  expected: readonly Point2DSpec[] | undefined,
  actual: readonly Point2DSpec[] | undefined,
): void {
  const expList = expected ?? [];
  const actList = actual ?? [];
  if (expList.length !== actList.length) {
    pushDiff(issues, "points.length", expList.length, actList.length);
    return;
  }
  for (let i = 0; i < expList.length; i += 1) {
    const exp = expList[i];
    const act = actList[i];
    const prefix = `points[${i}]`;
    compareField(issues, `${prefix}.x`, exp.x, act.x);
    compareField(issues, `${prefix}.y`, exp.y, act.y);
    compareField(issues, `${prefix}.color`, exp.color, act.color);
    compareField(issues, `${prefix}.size`, exp.size, act.size);
    compareField(issues, `${prefix}.label`, exp.label, act.label);
  }
}

function compareVectors2D(
  issues: ValidationIssue[],
  expected: readonly Vector2DSpec[] | undefined,
  actual: readonly Vector2DSpec[] | undefined,
): void {
  const expList = expected ?? [];
  const actList = actual ?? [];
  if (expList.length !== actList.length) {
    pushDiff(issues, "vectors.length", expList.length, actList.length);
    return;
  }
  for (let i = 0; i < expList.length; i += 1) {
    const exp = expList[i];
    const act = actList[i];
    const prefix = `vectors[${i}]`;
    compareField(issues, `${prefix}.x`, exp.x, act.x);
    compareField(issues, `${prefix}.y`, exp.y, act.y);
    compareField(issues, `${prefix}.dx`, exp.dx, act.dx);
    compareField(issues, `${prefix}.dy`, exp.dy, act.dy);
    compareField(issues, `${prefix}.color`, exp.color, act.color);
    compareField(issues, `${prefix}.width`, exp.width, act.width);
    compareField(issues, `${prefix}.dashed`, exp.dashed, act.dashed);
    compareField(issues, `${prefix}.label`, exp.label, act.label);
  }
}

function compareFillBound(
  issues: ValidationIssue[],
  path: string,
  expected: FillBoundInput2D | undefined,
  actual: FillBoundInput2D | undefined,
): void {
  const expIsObj = typeof expected === "object" && expected !== null;
  const actIsObj = typeof actual === "object" && actual !== null;
  if (expIsObj && actIsObj) {
    if (!Object.is(expected.curve, actual.curve)) {
      pushDiff(issues, `${path}.curve`, expected.curve, actual.curve);
    }
    return;
  }
  if (expIsObj !== actIsObj) {
    pushDiff(issues, path, expected, actual);
    return;
  }
  compareField(issues, path, expected, actual);
}

function compareFills2D(
  issues: ValidationIssue[],
  expected: readonly Fill2DSpec[] | undefined,
  actual: readonly Fill2DSpec[] | undefined,
): void {
  const expList = expected ?? [];
  const actList = actual ?? [];
  if (expList.length !== actList.length) {
    pushDiff(issues, "fill.length", expList.length, actList.length);
    return;
  }
  for (let i = 0; i < expList.length; i += 1) {
    const exp = expList[i];
    const act = actList[i];
    const prefix = `fill[${i}]`;
    compareFillBound(issues, `${prefix}.y1`, exp.y1, act.y1);
    compareFillBound(issues, `${prefix}.y2`, exp.y2, act.y2);
    if (exp.domain === undefined || act.domain === undefined) {
      if (exp.domain !== act.domain) pushDiff(issues, `${prefix}.domain`, exp.domain, act.domain);
    } else {
      compareField(issues, `${prefix}.domain[0]`, exp.domain[0], act.domain[0]);
      compareField(issues, `${prefix}.domain[1]`, exp.domain[1], act.domain[1]);
    }
    compareField(issues, `${prefix}.color`, exp.color, act.color);
    compareField(issues, `${prefix}.opacity`, exp.opacity, act.opacity);
    compareField(issues, `${prefix}.where`, exp.where, act.where);
  }
}

function compareRiemann2D(
  issues: ValidationIssue[],
  expected: Riemann2DSpec | undefined,
  actual: Riemann2DSpec | undefined,
): void {
  if (expected === undefined || actual === undefined) {
    if (expected !== actual) pushDiff(issues, "riemann", expected, actual);
    return;
  }
  compareField(issues, "riemann.expr", expected.expr, actual.expr);
  compareField(issues, "riemann.domain[0]", expected.domain[0], actual.domain[0]);
  compareField(issues, "riemann.domain[1]", expected.domain[1], actual.domain[1]);
  compareField(issues, "riemann.n", expected.n, actual.n);
  compareField(issues, "riemann.method", expected.method, actual.method);
  compareField(issues, "riemann.color", expected.color, actual.color);
  compareField(issues, "riemann.opacity", expected.opacity, actual.opacity);
}

function compareVectorField2D(
  issues: ValidationIssue[],
  expected: VectorField2DSpec | undefined,
  actual: VectorField2DSpec | undefined,
): void {
  if (expected === undefined || actual === undefined) {
    if (expected !== actual) pushDiff(issues, "vectorField", expected, actual);
    return;
  }
  compareField(issues, "vectorField.dx", expected.dx, actual.dx);
  compareField(issues, "vectorField.dy", expected.dy, actual.dy);
  compareField(issues, "vectorField.density", expected.density, actual.density);
  compareField(issues, "vectorField.scale", expected.scale, actual.scale);
  compareField(issues, "vectorField.color", expected.color, actual.color);
  compareField(issues, "vectorField.colorByMagnitude", expected.colorByMagnitude, actual.colorByMagnitude);
  compareField(issues, "vectorField.streamlines", expected.streamlines, actual.streamlines);
  const expSeeds = expected.seeds ?? [];
  const actSeeds = actual.seeds ?? [];
  if (expSeeds.length !== actSeeds.length) {
    pushDiff(issues, "vectorField.seeds.length", expSeeds.length, actSeeds.length);
  } else {
    for (let i = 0; i < expSeeds.length; i += 1) {
      compareField(issues, `vectorField.seeds[${i}][0]`, expSeeds[i][0], actSeeds[i][0]);
      compareField(issues, `vectorField.seeds[${i}][1]`, expSeeds[i][1], actSeeds[i][1]);
    }
  }
}

function buildResult(issues: ValidationIssue[]): CandidateValidationResult {
  if (issues.length === 0) {
    return { ok: true, issues: [], summary: "" };
  }
  const first = issues[0];
  const extra = issues.length > 1 ? `（另有 ${issues.length - 1} 处差异）` : "";
  return {
    ok: false,
    issues,
    summary: `${first.path}：${first.message}${extra}`,
  };
}

function extractErrorIssue(path: string, error: unknown): ValidationIssue {
  if (error instanceof FastVizError) {
    return { path, message: error.message };
  }
  return { path, message: error instanceof Error ? error.message : String(error) };
}

export function validatePlot3DCandidate(
  originalSource: string,
  candidateBody: string,
  parseYaml: YamlParser,
  allowed: Plot3DAllowedChanges = {},
): CandidateValidationResult {
  let origSpec: Plot3DSpec;
  try {
    origSpec = parsePlot3D(originalSource, parseYaml).spec;
  } catch (error) {
    return buildResult([extractErrorIssue("<source>", error)]);
  }

  let candSpec: Plot3DSpec;
  try {
    candSpec = parsePlot3D(candidateBody, parseYaml).spec;
  } catch (error) {
    return buildResult([extractErrorIssue("<candidate>", error)]);
  }

  const issues: ValidationIssue[] = [];

  compareSurfaces3D(issues, origSpec.surfaces, candSpec.surfaces, origSpec.rawRanges, candSpec.rawRanges);
  compareCurves3D(issues, origSpec.curves, candSpec.curves, origSpec.rawRanges, candSpec.rawRanges);
  comparePoints3D(issues, origSpec.points, candSpec.points);
  compareVectors3D(issues, origSpec.vectors, candSpec.vectors);

  compareRange(issues, "x", origSpec.x, candSpec.x);
  compareRawRange(issues, "rawRanges.x", origSpec.rawRanges?.x, candSpec.rawRanges?.x);
  compareRange(issues, "y", origSpec.y, candSpec.y);
  compareRawRange(issues, "rawRanges.y", origSpec.rawRanges?.y, candSpec.rawRanges?.y);
  compareRange(issues, "zRange", origSpec.z, candSpec.z);
  compareRawRange(issues, "rawRanges.zRange", origSpec.rawRanges?.zRange, candSpec.rawRanges?.zRange);

  compareParams(issues, origSpec.params, candSpec.params, allowed.paramValues);
  comparePresets(issues, origSpec.paramPresets, candSpec.paramPresets);
  compareReadouts(issues, origSpec.readout, candSpec.readout);

  compareField(issues, "resolution", origSpec.resolution, candSpec.resolution);
  compareField(issues, "opacity", origSpec.opacity, candSpec.opacity);
  compareField(issues, "height", origSpec.height, candSpec.height);
  compareField(issues, "title", origSpec.title, candSpec.title);

  const expectedStyle = allowed.style !== undefined ? (allowed.style ?? undefined) : origSpec.style;
  compareField(issues, "style", expectedStyle, candSpec.style);

  if (allowed.finish !== undefined) {
    if (allowed.finish === null) {
      compareField(issues, "finish", undefined, candSpec.finish);
    } else if (allowed.finish === "standard" && origSpec.finish !== "standard") {
      if (candSpec.finish !== undefined && candSpec.finish !== "standard") {
        pushDiff(issues, "finish", "standard", candSpec.finish);
      }
    } else {
      compareField(issues, "finish", allowed.finish, candSpec.finish);
    }
  } else {
    compareField(issues, "finish", origSpec.finish, candSpec.finish);
  }

  const expectedColormapExplicit = allowed.colormap !== undefined
    ? allowed.colormap !== null
    : origSpec.colormapExplicit === true;
  compareField(issues, "colormapExplicit", expectedColormapExplicit, candSpec.colormapExplicit === true);

  const expectedColormap = allowed.colormap !== undefined
    ? (allowed.colormap !== null ? allowed.colormap : STYLE_DEFAULT_COLORMAP[expectedStyle ?? "fresh"])
    : (origSpec.colormapExplicit === true ? origSpec.colormap : STYLE_DEFAULT_COLORMAP[expectedStyle ?? "fresh"]);
  compareField(issues, "colormap", expectedColormap, candSpec.colormap);

  const expectedWireframe = allowed.wireframe !== undefined ? allowed.wireframe : origSpec.wireframe;
  compareField(issues, "wireframe", expectedWireframe, candSpec.wireframe);

  const expectedContours = allowed.contours !== undefined
    ? (allowed.contours ? true : undefined)
    : origSpec.contours;
  compareField(issues, "contours", expectedContours, candSpec.contours);

  const expectedFloorProjection = allowed.floorProjection !== undefined
    ? (allowed.floorProjection ? true : undefined)
    : origSpec.floorProjection;
  compareField(issues, "floorProjection", expectedFloorProjection, candSpec.floorProjection);

  const normalizeTarget = (target: View3D["target"]): [number, number, number] | undefined => {
    if (target === undefined) return undefined;
    if (!Array.isArray(target) || target.length !== 3 || !target.every((v) => typeof v === "number" && Number.isFinite(v))) {
      return undefined;
    }
    return Math.hypot(target[0], target[1], target[2]) > 1e-9 ? [target[0], target[1], target[2]] : undefined;
  };
  const expectedTarget = allowed.view !== undefined
    ? normalizeTarget(allowed.view.target)
    : normalizeTarget(origSpec.view.target);
  const expectedView: View3D = allowed.view !== undefined
    ? {
      yaw: allowed.view.yaw,
      pitch: Math.min(VIEW_PITCH_MAX, Math.max(VIEW_PITCH_MIN, allowed.view.pitch)),
      distance: Math.min(VIEW_DISTANCE_MAX, Math.max(VIEW_DISTANCE_MIN, allowed.view.distance)),
      ...(expectedTarget !== undefined ? { target: expectedTarget } : {}),
    }
    : origSpec.view;
  compareField(issues, "view.yaw", expectedView.yaw, candSpec.view.yaw);
  compareField(issues, "view.pitch", expectedView.pitch, candSpec.view.pitch);
  compareField(issues, "view.distance", expectedView.distance, candSpec.view.distance);
  const actualTarget = normalizeTarget(candSpec.view.target);
  if (expectedTarget === undefined || actualTarget === undefined) {
    if (expectedTarget !== actualTarget) {
      pushDiff(issues, "view.target", expectedTarget, actualTarget);
    }
  } else {
    compareField(issues, "view.target[0]", expectedTarget[0], actualTarget[0]);
    compareField(issues, "view.target[1]", expectedTarget[1], actualTarget[1]);
    compareField(issues, "view.target[2]", expectedTarget[2], actualTarget[2]);
  }

  return buildResult(issues);
}

export function validatePlot2DCandidate(
  originalSource: string,
  candidateBody: string,
  parseYaml: YamlParser,
  allowed: Plot2DAllowedChanges = {},
): CandidateValidationResult {
  let origSpec: Plot2DSpec;
  try {
    origSpec = parsePlot2D(originalSource, parseYaml).spec;
  } catch (error) {
    return buildResult([extractErrorIssue("<source>", error)]);
  }

  let candSpec: Plot2DSpec;
  try {
    candSpec = parsePlot2D(candidateBody, parseYaml).spec;
  } catch (error) {
    return buildResult([extractErrorIssue("<candidate>", error)]);
  }

  const issues: ValidationIssue[] = [];

  compareCurves2D(issues, origSpec.curves, candSpec.curves, origSpec.rawRanges, candSpec.rawRanges);
  comparePoints2D(issues, origSpec.points, candSpec.points);
  compareVectors2D(issues, origSpec.vectors, candSpec.vectors);
  compareFills2D(issues, origSpec.fills, candSpec.fills);
  compareRiemann2D(issues, origSpec.riemann, candSpec.riemann);
  compareVectorField2D(issues, origSpec.vectorField, candSpec.vectorField);
  compareField(issues, "polarGrid", origSpec.polarGrid, candSpec.polarGrid);

  const expectedX = allowed.x !== undefined ? allowed.x : origSpec.x;
  compareRange(issues, "x", expectedX, candSpec.x);
  if (allowed.x === undefined) {
    compareRawRange(issues, "rawRanges.x", origSpec.rawRanges?.x, candSpec.rawRanges?.x);
    if (origSpec.xExplicit === true) {
      compareField(issues, "xExplicit", true, candSpec.xExplicit === true);
    }
  }

  const expectedY = allowed.y !== undefined ? allowed.y : origSpec.y;
  compareRange(issues, "yRange", expectedY, candSpec.y);
  if (allowed.y === undefined) {
    compareRawRange(issues, "rawRanges.yRange", origSpec.rawRanges?.yRange, candSpec.rawRanges?.yRange);
  }

  compareParams(issues, origSpec.params, candSpec.params, allowed.paramValues);
  comparePresets(issues, origSpec.paramPresets, candSpec.paramPresets);
  compareReadouts(issues, origSpec.readout, candSpec.readout);

  const expectedStyle = allowed.style !== undefined ? (allowed.style ?? undefined) : origSpec.style;
  compareField(issues, "style", expectedStyle, candSpec.style);
  compareField(issues, "height", origSpec.height, candSpec.height);
  compareField(issues, "title", origSpec.title, candSpec.title);

  return buildResult(issues);
}
