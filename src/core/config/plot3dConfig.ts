import { FastVizError } from "../errors";
import { compileExpression, evaluateConstant, type CompiledExpression } from "../expr";
import { CONSTANTS, FUNCTIONS } from "../expr/functions";
import {
  COLORMAPS,
  PLOT_STYLES,
  STYLE_DEFAULT_COLORMAP,
  type Colormap,
  type ParamSpec,
  type Plot3DSpec,
  type PlotStyle,
  type Range,
  type Surface3D,
  type View3D,
} from "../types";
import { detectForm, type SourceForm, type YamlParser } from "./detect";

export type { YamlParser } from "./detect";

type RawRange = [string | number, string | number];
type ParametricInput = { x: string; y: string; z: string; u: unknown; v: unknown };

export interface CompiledPlot3D {
  spec: Plot3DSpec;
  surfaces: Array<
    | { type: "explicit"; z: CompiledExpression }
    | { type: "parametric"; x: CompiledExpression; y: CompiledExpression; z: CompiledExpression; u: Range; v: Range }
  >;
  paramNames: string[];
}

const DEFAULT_RANGE: Range = { min: -5, max: 5 };
const DEFAULT_VIEW: View3D = { yaw: -45, pitch: 30, distance: 2.6 };
const DEFAULT_KEYS = [
  "z", "parametric", "x", "y", "zRange", "params", "resolution", "colormap", "style",
  "wireframe", "view", "height", "title",
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function invalid(message: string): never {
  throw new FastVizError("CONFIG_INVALID", message);
}

function parseYamlObject(text: string, parseYaml: YamlParser): Record<string, unknown> {
  let value: unknown;
  try {
    value = parseYaml(text);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new FastVizError("CONFIG_INVALID", `YAML 配置无法解析：${message}`);
  }
  if (!isRecord(value)) invalid("L2 配置必须是键值对象。");
  return value;
}

function numberValue(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    invalid(`${label}必须是有限数字。`);
  }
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

function parseParams(value: unknown): ParamSpec[] {
  if (value === undefined) return [];
  if (!isRecord(value)) invalid("params 必须是参数对象。");
  const entries = Object.entries(value);
  if (entries.length > 6) {
    throw new FastVizError("CONFIG_LIMIT", "参数数量不能超过 6 个。");
  }

  return entries.map(([name, raw]) => {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) invalid(`参数名“${name}”不是合法标识符。`);
    if (["x", "y", "u", "v", "t"].includes(name)
      || Object.hasOwn(CONSTANTS, name)
      || Object.hasOwn(FUNCTIONS, name)) {
      invalid(`参数名“${name}”与内置变量、常量或函数冲突。`);
    }

    let minValue: unknown;
    let maxValue: unknown;
    let initialValue: unknown;
    let stepValue: unknown;
    if (Array.isArray(raw)) {
      if (raw.length !== 3) invalid(`参数“${name}”的简写格式必须为 [min, max, value]。`);
      [minValue, maxValue, initialValue] = raw;
    } else if (isRecord(raw)) {
      const allowed = new Set(["min", "max", "value", "step"]);
      const unknown = Object.keys(raw).find((key) => !allowed.has(key));
      if (unknown !== undefined) {
        throw new FastVizError("CONFIG_UNKNOWN_KEY", `参数“${name}”包含未知键“${unknown}”。`);
      }
      minValue = raw.min;
      maxValue = raw.max;
      initialValue = raw.value;
      stepValue = raw.step;
    } else {
      invalid(`参数“${name}”必须是参数对象或 [min, max, value]。`);
    }

    const min = numberValue(minValue, `参数“${name}”的 min`);
    const max = numberValue(maxValue, `参数“${name}”的 max`);
    const span = max - min;
    if (!(min < max) || !Number.isFinite(span)) invalid(`参数“${name}”范围必须有限且递增。`);
    const valueNumber = initialValue === undefined
      ? min + span / 2
      : numberValue(initialValue, `参数“${name}”的 value`);
    const step = stepValue === undefined
      ? span / 100
      : numberValue(stepValue, `参数“${name}”的 step`);
    if (!(step > 0)) invalid(`参数“${name}”的 step 必须大于 0。`);
    return {
      name,
      min,
      max,
      value: Math.min(max, Math.max(min, valueNumber)),
      step,
    };
  });
}

function parseView(value: unknown): View3D {
  if (value === undefined) return { ...DEFAULT_VIEW };
  if (!isRecord(value)) invalid("view 必须是视角对象。");
  const allowed = new Set(["yaw", "pitch", "distance"]);
  const unknown = Object.keys(value).find((key) => !allowed.has(key));
  if (unknown !== undefined) {
    throw new FastVizError("CONFIG_UNKNOWN_KEY", `view 包含未知键“${unknown}”。`);
  }
  const yaw = value.yaw === undefined ? DEFAULT_VIEW.yaw : numberValue(value.yaw, "view.yaw");
  const pitch = value.pitch === undefined ? DEFAULT_VIEW.pitch : numberValue(value.pitch, "view.pitch");
  const distance = value.distance === undefined ? DEFAULT_VIEW.distance : numberValue(value.distance, "view.distance");
  if (pitch < -89 || pitch > 89 || distance < 1.2 || distance > 10) {
    throw new FastVizError("CONFIG_LIMIT", "view.pitch 必须在 [-89, 89]，view.distance 必须在 [1.2, 10]。");
  }
  return { yaw, pitch, distance };
}

function parseParametricInputs(value: unknown): ParametricInput[] {
  if (value === undefined) return [];
  const inputs = Array.isArray(value) ? value : [value];
  return inputs.map((item, index) => {
    if (!isRecord(item)) invalid(`第 ${index + 1} 个参数曲面必须是对象。`);
    const allowed = new Set(["x", "y", "z", "u", "v"]);
    const unknown = Object.keys(item).find((key) => !allowed.has(key));
    if (unknown !== undefined) {
      throw new FastVizError("CONFIG_UNKNOWN_KEY", `参数曲面包含未知键“${unknown}”。`);
    }
    for (const field of ["x", "y", "z"] as const) {
      if (typeof item[field] !== "string") invalid(`参数曲面的 ${field} 必须是表达式字符串。`);
    }
    if (item.u === undefined || item.v === undefined) invalid("参数曲面必须包含 u 和 v 范围。");
    return {
      x: item.x as string,
      y: item.y as string,
      z: item.z as string,
      u: item.u,
      v: item.v,
    };
  });
}

function cleanExpression(source: string): string {
  return source.trim();
}

function getSurfaces(
  form: SourceForm,
  yaml: Record<string, unknown> | undefined,
  rawRanges: Record<string, RawRange>,
): Surface3D[] {
  const explicitSources: string[] = form.form === "L1"
    ? form.lines.map((line) => line.replace(/^z\s*=\s*/i, ""))
    : (() => {
      const value = yaml?.z;
      if (value === undefined) return [];
      const sources = typeof value === "string" ? [value] : value;
      if (!Array.isArray(sources) || sources.some((source) => typeof source !== "string")) {
        invalid("z 必须是表达式字符串或字符串数组。");
      }
      return sources as string[];
    })();

  const parametricInputs = form.form === "L2" ? parseParametricInputs(yaml?.parametric) : [];
  const surfaces: Surface3D[] = [];
  for (const source of explicitSources) {
    surfaces.push({ type: "explicit", z: cleanExpression(source) });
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
    });
  }

  if (surfaces.length === 0) invalid("配置至少需要一个显式或参数曲面。");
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

function parseL2(form: Extract<SourceForm, { form: "L2" }>, parseYaml: YamlParser): Record<string, unknown> {
  const yaml = parseYamlObject(form.text, parseYaml);
  const unknownKey = Object.keys(yaml).find((key) => !(DEFAULT_KEYS as readonly string[]).includes(key));
  if (unknownKey !== undefined) {
    throw new FastVizError("CONFIG_UNKNOWN_KEY", `未知配置键“${unknownKey}”。允许的键：${DEFAULT_KEYS.join(", ")}。`);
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

function parseColormap(value: unknown, style: PlotStyle | null): Colormap {
  if (value === undefined) return STYLE_DEFAULT_COLORMAP[style ?? "fresh"];
  if (typeof value === "string" && (COLORMAPS as readonly string[]).includes(value)) {
    return value as Colormap;
  }
  invalid(`colormap 只支持 ${COLORMAPS.join("、")}。`);
}

export function parsePlot3D(source: string, parseYaml: YamlParser): CompiledPlot3D {
  const form = detectForm(source);
  const yaml = form.form === "L2" ? parseL2(form, parseYaml) : undefined;
  const rawRanges: Record<string, RawRange> = {};
  const params = parseParams(yaml?.params);
  const surfaces = getSurfaces(form, yaml, rawRanges);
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
  const wireframeValue = yaml?.wireframe;
  if (wireframeValue !== undefined && typeof wireframeValue !== "boolean") invalid("wireframe 必须是布尔值。");
  const titleValue = yaml?.title;
  if (titleValue !== undefined && typeof titleValue !== "string") invalid("title 必须是字符串。");
  if (typeof titleValue === "string" && titleValue.length > 100) {
    throw new FastVizError("CONFIG_LIMIT", "title 不能超过 100 个字符。");
  }
  const style = parseStyle(yaml?.style);
  const colormapExplicit = yaml?.colormap !== undefined;

  const spec: Plot3DSpec = {
    kind: "plot3d",
    surfaces,
    x: x ?? { ...DEFAULT_RANGE },
    y: y ?? { ...DEFAULT_RANGE },
    z,
    params,
    resolution,
    colormap: parseColormap(yaml?.colormap, style),
    ...(style !== null ? { style } : {}),
    wireframe: wireframeValue ?? false,
    view: parseView(yaml?.view),
    height,
    title: (titleValue as string | undefined) ?? null,
  };
  if (Object.keys(rawRanges).length > 0) {
    Object.defineProperty(spec, "rawRanges", { value: rawRanges, enumerable: false, configurable: false });
  }
  Object.defineProperty(spec, "colormapExplicit", { value: colormapExplicit, enumerable: false, configurable: false });

  const paramNames = params.map((param) => param.name);
  const compiledSurfaces: CompiledPlot3D["surfaces"] = surfaces.map((surface, index) => {
    const withContext = <T>(expression: string, variables: string[]): T => {
      try {
        return compileExpression(expression, variables) as T;
      } catch (error) {
        if (error instanceof FastVizError) {
          throw new FastVizError(error.code, `第 ${index + 1} 个曲面：${error.message}`, error.detail);
        }
        throw error;
      }
    };
    if (surface.type === "explicit") {
      return { type: "explicit", z: withContext<CompiledExpression>(surface.z, ["x", "y", ...paramNames]) };
    }
    const variables = ["u", "v", ...paramNames];
    return {
      type: "parametric",
      x: withContext<CompiledExpression>(surface.x, variables),
      y: withContext<CompiledExpression>(surface.y, variables),
      z: withContext<CompiledExpression>(surface.z, variables),
      u: surface.u,
      v: surface.v,
    };
  });

  return { spec, surfaces: compiledSurfaces, paramNames };
}
