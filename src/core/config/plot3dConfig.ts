import { FastVizError } from "../errors";
import { evaluateConstant } from "../expr";
import { LIMITS } from "../sampling/limits";
import {
  COLORMAPS,
  PLOT3D_FINISHES,
  PLOT_STYLES,
  STYLE_DEFAULT_COLORMAP,
  type Colormap,
  type Curve3DSpec,
  type Plot3DFinish,
  type Plot3DSpec,
  type PlotStyle,
  type Point3DSpec,
  type Range,
  type Surface3D,
  type SurfaceAppearance,
  type Vector3DSpec,
  type View3D,
} from "../types";
import { parseColor } from "./color";
import {
  detectSourceForm,
  locateYamlExpression,
  wrapYamlParseError,
  type DetectedSourceForm,
  type YamlParser,
} from "./detect";
import { parseImplicitEquation } from "./implicitEquation";
import {
  exprString,
  invalid,
  isRecord,
  numberValue,
  parseLabel,
  parseNumericParamsAndPresets,
  parseReadout,
} from "./paramHelpers";

import { compilePlot3DSpec, type CompiledPlot3D } from "./compilePlot3D";

export type { CompiledPlot3D } from "./compilePlot3D";
export type { YamlParser } from "./detect";

type RawRange = [string | number, string | number];
type ParametricInput = {
  x: string;
  y: string;
  z: string;
  u: unknown;
  v: unknown;
  appearance: SurfaceAppearance;
};
type ExplicitInput = {
  z: string;
  appearance: SurfaceAppearance;
};
type ImplicitInput = {
  expr: string;
  iso?: number;
  appearance: SurfaceAppearance;
};

const DEFAULT_RANGE: Range = { min: -5, max: 5 };
const DEFAULT_VIEW: View3D = { yaw: -45, pitch: 30, distance: 2.6 };
const DEFAULT_KEYS = [
  "z", "parametric", "implicit", "curves", "points", "vectors", "x", "y", "zRange", "params", "readout",
  "resolution", "colormap", "style", "finish", "contours", "floorProjection", "opacity", "wireframe", "view", "height", "title",
] as const;

function parseYamlObject(text: string, parseYaml: YamlParser, lineOffset = 0): Record<string, unknown> {
  let value: unknown;
  try {
    value = parseYaml(text);
  } catch (error) {
    throw wrapYamlParseError(error, text, lineOffset, "YAML 配置无法解析：");
  }
  if (!isRecord(value)) invalid("L2 配置必须是键值对象。");
  return value;
}

function parseRange(value: unknown, label: string): { range: Range; raw: RawRange } {
  if (!Array.isArray(value) || value.length !== 2) invalid(`${label}必须是包含两个端点的范围。`);
  const raw = value as unknown[];
  const endpoints = raw.map((item, index) => {
    if (typeof item === "number") {
      return numberValue(item, `${label}[${index}]`);
    }
    if (typeof item === "string") {
      return evaluateConstant(item);
    }
    return invalid(`${label}[${index}]必须是数字或常量表达式。`);
  });
  const min = endpoints[0];
  const max = endpoints[1];
  if (min === undefined || max === undefined || !(min < max) || !Number.isFinite(max - min)) {
    invalid(`${label}必须是有限且递增的范围。`);
  }
  const rawMin = raw[0];
  const rawMax = raw[1];
  if ((typeof rawMin !== "number" && typeof rawMin !== "string")
    || (typeof rawMax !== "number" && typeof rawMax !== "string")) {
    invalid(`${label}必须是数字或常量表达式。`);
  }
  return { range: { min, max }, raw: [rawMin, rawMax] };
}

function parseViewTarget(value: unknown): [number, number, number] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length !== 3) {
    invalid("view.target 必须是包含恰好 3 个有限数字的数组 [x, y, z]。");
  }
  const tx = numberValue(value[0], "view.target[0]");
  const ty = numberValue(value[1], "view.target[1]");
  const tz = numberValue(value[2], "view.target[2]");
  if (Math.hypot(tx, ty, tz) <= 1e-9) return undefined;
  return [tx, ty, tz];
}

function assertAllowedKeys(obj: Record<string, unknown>, allowed: readonly string[], label: string): void {
  const unknown = Object.keys(obj).find((key) => !allowed.includes(key));
  if (unknown !== undefined) {
    throw new FastVizError("CONFIG_UNKNOWN_KEY", `${label}包含未知键“${unknown}”。`);
  }
}

function parseView(value: unknown): View3D {
  if (value === undefined) return { ...DEFAULT_VIEW };
  if (!isRecord(value)) invalid("view 必须是视角对象。");
  assertAllowedKeys(value, ["yaw", "pitch", "distance", "target"], "view ");
  const yaw = value.yaw === undefined ? DEFAULT_VIEW.yaw : numberValue(value.yaw, "view.yaw");
  const pitch = value.pitch === undefined ? DEFAULT_VIEW.pitch : numberValue(value.pitch, "view.pitch");
  const distance = value.distance === undefined ? DEFAULT_VIEW.distance : numberValue(value.distance, "view.distance");
  if (pitch < -89 || pitch > 89 || distance < 1.2 || distance > 10) {
    throw new FastVizError("CONFIG_LIMIT", "view.pitch 必须在 [-89, 89]，view.distance 必须在 [1.2, 10]。");
  }
  const target = parseViewTarget(value.target);
  return {
    yaw,
    pitch,
    distance,
    ...(target !== undefined ? { target } : {}),
  };
}

function parseOpacity(value: unknown, label: string): number {
  const num = numberValue(value, label);
  if (num < 0.05 || num > 1) {
    throw new FastVizError("CONFIG_LIMIT", `${label}必须在 0.05 到 1 之间。`);
  }
  return num;
}

function parseSurfaceAppearance(item: Record<string, unknown>, prefix: string): SurfaceAppearance {
  const appearance: SurfaceAppearance = {};
  if (item.color !== undefined) appearance.color = parseColor(item.color, `${prefix}.color`, true);
  if (item.opacity !== undefined) appearance.opacity = parseOpacity(item.opacity, `${prefix}.opacity`);
  if (item.wireframe !== undefined) {
    if (typeof item.wireframe !== "boolean") invalid(`${prefix}.wireframe 必须是布尔值。`);
    appearance.wireframe = item.wireframe;
  }
  if (item.resolution !== undefined) {
    const res = numberValue(item.resolution, `${prefix}.resolution`);
    if (res < 2 || res > LIMITS.maxResolution3D) {
      throw new FastVizError("CONFIG_LIMIT", `${prefix}.resolution 必须在 2 到 ${LIMITS.maxResolution3D} 之间。`);
    }
    if (!Number.isInteger(res)) invalid(`${prefix}.resolution 必须是整数。`);
    appearance.resolution = res;
  }
  if (item.label !== undefined) appearance.label = parseLabel(item.label, `${prefix}.label`);
  return appearance;
}

function parseExplicitInputs(value: unknown): ExplicitInput[] {
  if (value === undefined) return [];
  const items = Array.isArray(value) ? value : [value];
  return items.map((item, index) => {
    if (typeof item === "string" || (typeof item === "number" && Number.isFinite(item))) {
      return { z: String(item).trim(), appearance: {} };
    }
    if (!isRecord(item)) invalid(`z[${index}] 必须是表达式字符串或曲面配置对象。`);
    assertAllowedKeys(item, ["expr", "z", "color", "opacity", "wireframe", "resolution", "label"], "显式曲面");
    const rawExpr = item.expr ?? item.z;
    if (rawExpr === undefined) invalid(`z[${index}] 曲面对象必须包含 expr 或 z。`);
    return {
      z: exprString(rawExpr, `z[${index}]`),
      appearance: parseSurfaceAppearance(item, `z[${index}]`),
    };
  });
}

function parseParametricInputs(value: unknown): ParametricInput[] {
  if (value === undefined) return [];
  const inputs = Array.isArray(value) ? value : [value];
  return inputs.map((item, index) => {
    if (!isRecord(item)) invalid(`第 ${index + 1} 个参数曲面必须是对象。`);
    assertAllowedKeys(item, ["x", "y", "z", "u", "v", "color", "opacity", "wireframe", "resolution", "label"], "参数曲面");
    if (item.u === undefined || item.v === undefined) invalid("参数曲面必须包含 u 和 v 范围。");
    return {
      x: exprString(item.x, `parametric[${index}].x`),
      y: exprString(item.y, `parametric[${index}].y`),
      z: exprString(item.z, `parametric[${index}].z`),
      u: item.u,
      v: item.v,
      appearance: parseSurfaceAppearance(item, `parametric[${index}]`),
    };
  });
}

function parseCurves3D(value: unknown, rawRanges: Record<string, RawRange>): Curve3DSpec[] | undefined {
  if (value === undefined) return undefined;
  const inputs = Array.isArray(value) ? value : [value];
  if (inputs.length > LIMITS.maxCurves) {
    throw new FastVizError("CONFIG_LIMIT", `3D 曲线数量不能超过 ${LIMITS.maxCurves} 条。`);
  }
  return inputs.map((item, index) => {
    if (!isRecord(item)) invalid(`第 ${index + 1} 条 3D 曲线必须是对象。`);
    assertAllowedKeys(item, ["x", "y", "z", "t", "color", "dashed", "width", "label"], `curves[${index}] `);
    if (item.t === undefined) invalid(`curves[${index}] 必须包含参数范围 t。`);
    const tParsed = parseRange(item.t, `curves[${index}].t`);
    rawRanges[`curve3d.${index}.t`] = tParsed.raw;

    const spec: Curve3DSpec = {
      x: exprString(item.x, `curves[${index}].x`),
      y: exprString(item.y, `curves[${index}].y`),
      z: exprString(item.z, `curves[${index}].z`),
      t: tParsed.range,
    };
    if (item.color !== undefined) {
      spec.color = parseColor(item.color, `curves[${index}].color`, false);
    }
    if (item.dashed !== undefined) {
      if (typeof item.dashed !== "boolean") invalid(`curves[${index}].dashed 必须是布尔值。`);
      spec.dashed = item.dashed;
    }
    if (item.width !== undefined) {
      const width = numberValue(item.width, `curves[${index}].width`);
      if (width < 0.5 || width > 6) {
        throw new FastVizError("CONFIG_LIMIT", `curves[${index}].width 必须在 0.5 到 6 之间。`);
      }
      spec.width = width;
    }
    if (item.label !== undefined) spec.label = parseLabel(item.label, `curves[${index}].label`);
    return spec;
  });
}

function parsePoints3D(value: unknown): Point3DSpec[] | undefined {
  if (value === undefined) return undefined;
  const inputs = Array.isArray(value) ? value : [value];
  if (inputs.length > LIMITS.maxPoints3D) {
    throw new FastVizError("CONFIG_LIMIT", `3D 标记点数量不能超过 ${LIMITS.maxPoints3D} 个。`);
  }
  return inputs.map((item, index) => {
    if (!isRecord(item)) invalid(`第 ${index + 1} 个 3D 点必须是对象。`);
    assertAllowedKeys(item, ["x", "y", "z", "color", "size", "label"], `points[${index}] `);
    const spec: Point3DSpec = {
      x: exprString(item.x, `points[${index}].x`),
      y: exprString(item.y, `points[${index}].y`),
      z: exprString(item.z, `points[${index}].z`),
    };
    if (item.color !== undefined) {
      spec.color = parseColor(item.color, `points[${index}].color`, false);
    }
    if (item.size !== undefined) {
      const size = numberValue(item.size, `points[${index}].size`);
      if (size < 2 || size > 18) {
        throw new FastVizError("CONFIG_LIMIT", `points[${index}].size 必须在 2 到 18 之间。`);
      }
      spec.size = size;
    }
    if (item.label !== undefined) spec.label = parseLabel(item.label, `points[${index}].label`);
    return spec;
  });
}

function parseVectors3D(value: unknown): Vector3DSpec[] | undefined {
  if (value === undefined) return undefined;
  const inputs = Array.isArray(value) ? value : [value];
  if (inputs.length > LIMITS.maxVectors3D) {
    throw new FastVizError("CONFIG_LIMIT", `3D 向量数量不能超过 ${LIMITS.maxVectors3D} 个。`);
  }
  return inputs.map((item, index) => {
    if (!isRecord(item)) invalid(`第 ${index + 1} 个 3D 向量必须是对象。`);
    assertAllowedKeys(item, ["x", "y", "z", "dx", "dy", "dz", "color", "width", "dashed", "label"], `vectors[${index}] `);
    const spec: Vector3DSpec = {
      x: item.x === undefined ? "0" : exprString(item.x, `vectors[${index}].x`),
      y: item.y === undefined ? "0" : exprString(item.y, `vectors[${index}].y`),
      z: item.z === undefined ? "0" : exprString(item.z, `vectors[${index}].z`),
      dx: exprString(item.dx, `vectors[${index}].dx`),
      dy: exprString(item.dy, `vectors[${index}].dy`),
      dz: exprString(item.dz, `vectors[${index}].dz`),
    };
    if (item.color !== undefined) {
      spec.color = parseColor(item.color, `vectors[${index}].color`, false);
    }
    if (item.width !== undefined) {
      const width = numberValue(item.width, `vectors[${index}].width`);
      if (width < 0.5 || width > 6) {
        throw new FastVizError("CONFIG_LIMIT", `vectors[${index}].width 必须在 0.5 到 6 之间。`);
      }
      spec.width = width;
    }
    if (item.dashed !== undefined) {
      if (typeof item.dashed !== "boolean") invalid(`vectors[${index}].dashed 必须是布尔值。`);
      spec.dashed = item.dashed;
    }
    if (item.label !== undefined) spec.label = parseLabel(item.label, `vectors[${index}].label`);
    return spec;
  });
}

function parseImplicitInputs(value: unknown): ImplicitInput[] {
  if (value === undefined) return [];
  const items = Array.isArray(value) ? value : [value];
  return items.map((item, index) => {
    const prefix = `implicit[${index}]`;
    if (typeof item === "string") {
      parseImplicitEquation(item, undefined, prefix);
      return { expr: item.trim(), appearance: {} };
    }
    if (!isRecord(item)) invalid(`${prefix} 必须是表达式字符串或隐式曲面对象。`);
    assertAllowedKeys(item, ["expr", "iso", "color", "opacity", "wireframe", "resolution", "label"], `${prefix} `);
    if (typeof item.expr !== "string" || item.expr.trim() === "") {
      invalid(`${prefix} 必须包含非空字符串 expr。`);
    }
    let iso: number | undefined;
    if (item.iso !== undefined) {
      iso = numberValue(item.iso, `${prefix}.iso`);
    }
    parseImplicitEquation(item.expr, iso, prefix);
    const appearance = parseSurfaceAppearance(item, prefix);
    if (appearance.resolution !== undefined
      && (appearance.resolution < LIMITS.minImplicitResolution3D || appearance.resolution > LIMITS.maxImplicitResolution3D)) {
      throw new FastVizError(
        "CONFIG_LIMIT",
        `${prefix}.resolution 必须在 ${LIMITS.minImplicitResolution3D} 到 ${LIMITS.maxImplicitResolution3D} 之间。`,
      );
    }
    return {
      expr: item.expr.trim(),
      ...(iso !== undefined && iso !== 0 ? { iso } : {}),
      appearance,
    };
  });
}

function cleanExpression(source: string): string {
  return source.trim();
}

function getSurfaces(
  form: DetectedSourceForm,
  yaml: Record<string, unknown> | undefined,
  rawRanges: Record<string, RawRange>,
  hasExtras: boolean,
): Surface3D[] {
  const explicitInputs: ExplicitInput[] = form.form === "L1"
    ? form.lines.map((line) => ({ z: line.replace(/^z\s*=\s*/i, ""), appearance: {} }))
    : parseExplicitInputs(yaml?.z);

  const parametricInputs = form.form === "L2" ? parseParametricInputs(yaml?.parametric) : [];
  const implicitInputs = form.form === "L2" ? parseImplicitInputs(yaml?.implicit) : [];
  const surfaces: Surface3D[] = [];
  for (const input of explicitInputs) {
    surfaces.push({
      type: "explicit",
      z: cleanExpression(input.z),
      ...input.appearance,
    });
  }
  for (const input of parametricInputs) {
    const surfaceIndex = surfaces.length;
    const uParsed = parseRange(input.u, `parametric[${surfaceIndex}].u`);
    const vParsed = parseRange(input.v, `parametric[${surfaceIndex}].v`);
    rawRanges[`surface.${surfaceIndex}.u`] = uParsed.raw;
    rawRanges[`surface.${surfaceIndex}.v`] = vParsed.raw;
    surfaces.push({
      type: "parametric",
      x: cleanExpression(input.x),
      y: cleanExpression(input.y),
      z: cleanExpression(input.z),
      u: uParsed.range,
      v: vParsed.range,
      ...input.appearance,
    });
  }
  for (const input of implicitInputs) {
    surfaces.push({
      type: "implicit",
      expr: cleanExpression(input.expr),
      ...(input.iso !== undefined ? { iso: input.iso } : {}),
      ...input.appearance,
    });
  }

  if (form.form === "L1" && surfaces.length === 0) {
    invalid("配置至少需要一个显式或参数曲面。");
  }
  if (form.form === "L2" && surfaces.length === 0 && !hasExtras) {
    invalid("配置至少需要一个显式曲面、参数曲面、隐式曲面、3D 曲线、标记点或向量。");
  }
  if (form.form === "L1" && surfaces.length > 4) {
    throw new FastVizError("CONFIG_LIMIT", "L1 最多支持 4 个表达式。");
  }
  if (surfaces.length > 4) throw new FastVizError("CONFIG_LIMIT", "曲面数量不能超过 4 个。");

  return surfaces;
}

function parseRangeField(
  yaml: Record<string, unknown>,
  key: string,
  fallback: Range | null,
  rawRanges: Record<string, RawRange>,
): Range | null {
  const value = yaml[key];
  if (value === undefined) return fallback;
  const parsed = parseRange(value, key);
  rawRanges[key] = parsed.raw;
  return parsed.range;
}

function parseL2(form: Extract<DetectedSourceForm, { form: "L2" }>, parseYaml: YamlParser): Record<string, unknown> {
  const yaml = parseYamlObject(form.text, parseYaml, form.lineOffset);
  const unknownKey = Object.keys(yaml).find((key) => !(DEFAULT_KEYS as readonly string[]).includes(key));
  if (unknownKey !== undefined) {
    throw new FastVizError("CONFIG_UNKNOWN_KEY", `未知配置键“${unknownKey}”。允许的键：${DEFAULT_KEYS.join(", ")}。`, {
      field: unknownKey,
    });
  }
  return yaml;
}

function parseStyle(value: unknown): PlotStyle | null {
  if (value === undefined) return null;
  if (typeof value === "string" && (PLOT_STYLES as readonly string[]).includes(value)) {
    return value as PlotStyle;
  }
  invalid(`style 只支持 ${PLOT_STYLES.join("、")}。`);
}

function parseFinish(value: unknown): Plot3DFinish | null {
  if (value === undefined) return null;
  if (typeof value === "string" && (PLOT3D_FINISHES as readonly string[]).includes(value)) {
    return value as Plot3DFinish;
  }
  invalid(`finish 只支持 ${PLOT3D_FINISHES.join("、")}。`);
}

function parseColormap(value: unknown, style: PlotStyle | null): Colormap {
  if (value === undefined) return STYLE_DEFAULT_COLORMAP[style ?? "fresh"];
  if (typeof value === "string" && (COLORMAPS as readonly string[]).includes(value)) {
    return value as Colormap;
  }
  invalid(`colormap 只支持 ${COLORMAPS.join("、")}。`);
}

function mapExpressionErrorDetail3D(
  detail: FastVizError["detail"],
  form: DetectedSourceForm,
  fieldPath: string,
  expression: string,
  l1Index?: number,
): FastVizError["detail"] {
  const exprCol = detail?.column;
  const hint = detail?.hint;

  if (form.form === "L1" && l1Index !== undefined) {
    const entry = form.entries[l1Index];
    if (entry !== undefined) {
      const prefixMatch = /^z\s*=\s*/i.exec(entry.text);
      const prefixLen = prefixMatch !== null ? prefixMatch[0].length : 0;
      const column = exprCol !== undefined ? entry.columnOffset + prefixLen + exprCol : undefined;
      return {
        line: entry.line,
        ...(column !== undefined ? { column } : {}),
        field: fieldPath,
        ...(hint !== undefined ? { hint } : {}),
      };
    }
  }

  if (form.form === "L2") {
    const loc = locateYamlExpression(form.rawText, fieldPath, expression);
    if (loc.line !== undefined) {
      const column = loc.columnOffset !== undefined && exprCol !== undefined
        ? loc.columnOffset + exprCol
        : undefined;
      return {
        line: loc.line,
        ...(column !== undefined ? { column } : {}),
        field: fieldPath,
        ...(hint !== undefined ? { hint } : {}),
      };
    }
  }

  return {
    ...(detail?.line !== undefined ? { line: detail.line } : {}),
    ...(exprCol !== undefined ? { column: exprCol } : {}),
    field: fieldPath,
    ...(hint !== undefined ? { hint } : {}),
  };
}

export function parsePlot3D(source: string, parseYaml: YamlParser): CompiledPlot3D {
  const form = detectSourceForm(source);
  const yaml = form.form === "L2" ? parseL2(form, parseYaml) : undefined;
  const rawRanges: Record<string, RawRange> = {};
  const hasImplicit = form.form === "L2" && yaml?.implicit !== undefined;
  const reservedParams = hasImplicit ? ["x", "y", "z", "u", "v", "t"] : ["x", "y", "u", "v", "t"];
  const { params, paramPresets } = parseNumericParamsAndPresets(yaml?.params, reservedParams);
  const curvesSpec = form.form === "L2" ? parseCurves3D(yaml?.curves, rawRanges) : undefined;
  const pointsSpec = form.form === "L2" ? parsePoints3D(yaml?.points) : undefined;
  const vectorsSpec = form.form === "L2" ? parseVectors3D(yaml?.vectors) : undefined;
  const readoutSpec = form.form === "L2" ? parseReadout(yaml?.readout) : undefined;
  const hasExtras = (curvesSpec?.length ?? 0) + (pointsSpec?.length ?? 0) + (vectorsSpec?.length ?? 0) > 0;
  const surfaces = getSurfaces(form, yaml, rawRanges, hasExtras);
  const yamlValues = yaml ?? {};

  const x = form.form === "L2" ? parseRangeField(yamlValues, "x", { ...DEFAULT_RANGE }, rawRanges) : { ...DEFAULT_RANGE };
  const y = form.form === "L2" ? parseRangeField(yamlValues, "y", { ...DEFAULT_RANGE }, rawRanges) : { ...DEFAULT_RANGE };
  const z = form.form === "L2" ? parseRangeField(yamlValues, "zRange", null, rawRanges) : null;
  const resolutionValue = yaml?.resolution;
  const resolution = resolutionValue === undefined ? 80 : numberValue(resolutionValue, "resolution");
  if (resolution < 10 || resolution > 200) {
    throw new FastVizError("CONFIG_LIMIT", "resolution 必须在 10 到 200 之间。");
  }
  if (!Number.isInteger(resolution)) invalid("resolution 必须是整数。");

  const height = yaml?.height === undefined ? 420 : numberValue(yaml.height, "height");
  if (height < 200 || height > 1200) {
    throw new FastVizError("CONFIG_LIMIT", "height 必须在 200 到 1200 之间。");
  }
  const opacity = yaml?.opacity === undefined ? undefined : parseOpacity(yaml.opacity, "opacity");
  const wireframeValue = yaml?.wireframe;
  if (wireframeValue !== undefined && typeof wireframeValue !== "boolean") invalid("wireframe 必须是布尔值。");
  const contoursValue = yaml?.contours;
  if (contoursValue !== undefined && typeof contoursValue !== "boolean") invalid("contours 必须是布尔值。");
  const floorProjectionValue = yaml?.floorProjection;
  if (floorProjectionValue !== undefined && typeof floorProjectionValue !== "boolean") {
    invalid("floorProjection 必须是布尔值。");
  }
  const titleValue = yaml?.title;
  if (titleValue !== undefined && typeof titleValue !== "string") invalid("title 必须是字符串。");
  if (typeof titleValue === "string" && titleValue.length > 100) {
    throw new FastVizError("CONFIG_LIMIT", "title 不能超过 100 个字符。");
  }
  const style = parseStyle(yaml?.style);
  const finish = parseFinish(yaml?.finish);
  const colormapExplicit = yaml?.colormap !== undefined;

  const spec: Plot3DSpec = {
    kind: "plot3d",
    surfaces,
    ...(curvesSpec !== undefined && curvesSpec.length > 0 ? { curves: curvesSpec } : {}),
    ...(pointsSpec !== undefined && pointsSpec.length > 0 ? { points: pointsSpec } : {}),
    ...(vectorsSpec !== undefined && vectorsSpec.length > 0 ? { vectors: vectorsSpec } : {}),
    x: x ?? { ...DEFAULT_RANGE },
    y: y ?? { ...DEFAULT_RANGE },
    z,
    params,
    ...(paramPresets !== undefined && paramPresets.length > 0 ? { paramPresets } : {}),
    ...(readoutSpec !== undefined && readoutSpec.length > 0 ? { readout: readoutSpec } : {}),
    resolution,
    colormap: parseColormap(yaml?.colormap, style),
    ...(style !== null ? { style } : {}),
    ...(finish !== null ? { finish } : {}),
    ...(contoursValue === true ? { contours: true } : {}),
    ...(floorProjectionValue === true ? { floorProjection: true } : {}),
    ...(opacity !== undefined ? { opacity } : {}),
    wireframe: wireframeValue ?? false,
    view: parseView(yaml?.view),
    height,
    title: titleValue ?? null,
  };
  if (Object.keys(rawRanges).length > 0) {
    Object.defineProperty(spec, "rawRanges", { value: rawRanges, enumerable: false, configurable: false });
  }
  Object.defineProperty(spec, "colormapExplicit", { value: colormapExplicit, enumerable: false, configurable: false });
  Object.defineProperty(spec, "contoursExplicit", { value: contoursValue !== undefined, enumerable: false, configurable: false });
  Object.defineProperty(spec, "wireframeExplicit", { value: wireframeValue !== undefined, enumerable: false, configurable: false });
  Object.defineProperty(spec, "floorProjectionExplicit", { value: floorProjectionValue !== undefined, enumerable: false, configurable: false });

  return compilePlot3DSpec(spec, {
    includeReadout: true,
    isL1: form.form === "L1",
    mapErrorDetail: (detail, fieldPath, rawExpression, l1Index) => (
      mapExpressionErrorDetail3D(detail, form, fieldPath, rawExpression, l1Index)
    ),
  });
}
