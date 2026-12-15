import { FastVizError } from "../errors";
import { compileExpression, evaluateConstant, type CompiledExpression } from "../expr";
import { LIMITS } from "../sampling/limits";
import {
  PLOT_STYLES,
  type Curve2D,
  type Plot2DSpec,
  type PlotStyle,
  type Point2DSpec,
  type Range,
  type Vector2DSpec,
} from "../types";
import { parseColor } from "./color";
import { detectForm, type SourceForm, type YamlParser } from "./detect";
import {
  exprString,
  invalid,
  isRecord,
  numberValue,
  parseLabel,
  parseNumericParamsAndPresets,
  parseReadout,
} from "./paramHelpers";

export type { YamlParser } from "./detect";

type RawRange = [string | number, string | number];
type ParametricInput = { x: string; y: string; t: unknown };

export interface CompiledPlot2D {
  spec: Plot2DSpec;
  curves: Array<
    | { type: "function"; y: CompiledExpression }
    | { type: "parametric"; x: CompiledExpression; y: CompiledExpression; t: Range }
  >;
  vectors: Array<{
    x: CompiledExpression;
    y: CompiledExpression;
    dx: CompiledExpression;
    dy: CompiledExpression;
  }>;
  points: Array<{
    x: CompiledExpression;
    y: CompiledExpression;
  }>;
  readout: Array<{
    label: string;
    expr: CompiledExpression;
    precision?: number;
  }>;
  paramNames: string[];
}

const DEFAULT_X: Range = { min: -10, max: 10 };
const DEFAULT_KEYS = [
  "y", "parametric", "vectors", "points", "x", "yRange", "params", "readout", "style", "height", "title",
] as const;

function parseRange(value: unknown, label: string): { range: Range; raw: RawRange } {
  if (!Array.isArray(value) || value.length !== 2) invalid(`${label}必须是包含两个端点的范围。`);
  const raw = value as unknown[];
  const endpoints = raw.map((item, index) => {
    if (typeof item === "number") return numberValue(item, `${label}[${index}]`);
    if (typeof item === "string") return evaluateConstant(item);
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

function parseParametric(value: unknown): ParametricInput[] {
  if (value === undefined) return [];
  const entries = Array.isArray(value) ? value : [value];
  return entries.map((entry, index) => {
    if (!isRecord(entry)) invalid(`第 ${index + 1} 个参数曲线必须是对象。`);
    const unknown = Object.keys(entry).find((key) => !["x", "y", "t"].includes(key));
    if (unknown !== undefined) {
      throw new FastVizError("CONFIG_UNKNOWN_KEY", `参数曲线包含未知键“${unknown}”。`);
    }
    if (typeof entry.x !== "string" || typeof entry.y !== "string") {
      invalid(`第 ${index + 1} 个参数曲线的 x 和 y 必须是表达式字符串。`);
    }
    if (entry.t === undefined) invalid(`第 ${index + 1} 个参数曲线必须包含 t 范围。`);
    return { x: entry.x.trim(), y: entry.y.trim(), t: entry.t };
  });
}

function parseVectors2D(value: unknown): Vector2DSpec[] | undefined {
  if (value === undefined) return undefined;
  const inputs = Array.isArray(value) ? value : [value];
  if (inputs.length > LIMITS.maxVectors2D) {
    throw new FastVizError("CONFIG_LIMIT", `2D 向量数量不能超过 ${LIMITS.maxVectors2D} 个。`);
  }
  return inputs.map((item, index) => {
    if (!isRecord(item)) invalid(`第 ${index + 1} 个 2D 向量必须是对象。`);
    const allowed = new Set(["x", "y", "dx", "dy", "color", "width", "dashed", "label"]);
    const unknown = Object.keys(item).find((key) => !allowed.has(key));
    if (unknown !== undefined) {
      throw new FastVizError("CONFIG_UNKNOWN_KEY", `vectors[${index}] 包含未知键“${unknown}”。`);
    }
    const spec: Vector2DSpec = {
      x: item.x === undefined ? "0" : exprString(item.x, `vectors[${index}].x`),
      y: item.y === undefined ? "0" : exprString(item.y, `vectors[${index}].y`),
      dx: exprString(item.dx, `vectors[${index}].dx`),
      dy: exprString(item.dy, `vectors[${index}].dy`),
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

function parsePoints2D(value: unknown): Point2DSpec[] | undefined {
  if (value === undefined) return undefined;
  const inputs = Array.isArray(value) ? value : [value];
  if (inputs.length > LIMITS.maxPoints2D) {
    throw new FastVizError("CONFIG_LIMIT", `2D 标记点数量不能超过 ${LIMITS.maxPoints2D} 个。`);
  }
  return inputs.map((item, index) => {
    if (!isRecord(item)) invalid(`第 ${index + 1} 个 2D 点必须是对象。`);
    const allowed = new Set(["x", "y", "color", "size", "label"]);
    const unknown = Object.keys(item).find((key) => !allowed.has(key));
    if (unknown !== undefined) {
      throw new FastVizError("CONFIG_UNKNOWN_KEY", `points[${index}] 包含未知键“${unknown}”。`);
    }
    const spec: Point2DSpec = {
      x: exprString(item.x, `points[${index}].x`),
      y: exprString(item.y, `points[${index}].y`),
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

function parseYamlObject(text: string, parseYaml: YamlParser): Record<string, unknown> {
  let value: unknown;
  try {
    value = parseYaml(text);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new FastVizError("CONFIG_INVALID", `YAML 配置无法解析：${message}`);
  }
  if (!isRecord(value)) invalid("L2 配置必须是键值对象。");
  const unknown = Object.keys(value).find((key) => !(DEFAULT_KEYS as readonly string[]).includes(key));
  if (unknown !== undefined) {
    throw new FastVizError("CONFIG_UNKNOWN_KEY", `未知配置键“${unknown}”。允许的键：${DEFAULT_KEYS.join(", ")}。`);
  }
  return value;
}

function parseStyle(value: unknown): PlotStyle | null {
  if (value === undefined) return null;
  if (typeof value === "string" && (PLOT_STYLES as readonly string[]).includes(value)) {
    return value as PlotStyle;
  }
  invalid(`style 只支持 ${PLOT_STYLES.join("、")}。`);
}

function curveSources(form: SourceForm, yaml: Record<string, unknown> | undefined): string[] {
  if (form.form === "L1") {
    return form.lines.map((line) => line.replace(/^y\s*=\s*/i, "").trim());
  }
  const value = yaml?.y;
  if (value === undefined) return [];
  const sources = typeof value === "string" ? [value] : value;
  if (!Array.isArray(sources) || sources.some((source) => typeof source !== "string")) {
    invalid("y 必须是表达式字符串或字符串数组。");
  }
  return (sources as string[]).map((source) => source.trim());
}

function compileWithContext(expression: string, variables: string[], label: string): CompiledExpression {
  try {
    return compileExpression(expression, variables);
  } catch (error) {
    if (error instanceof FastVizError) {
      throw new FastVizError(error.code, `${label}：${error.message}`, error.detail);
    }
    throw error;
  }
}

export function parsePlot2D(source: string, parseYaml: YamlParser): CompiledPlot2D {
  const form = detectForm(source);
  const yaml = form.form === "L2" ? parseYamlObject(form.text, parseYaml) : undefined;
  const rawRanges: Record<string, RawRange> = {};
  const { params, paramPresets } = parseNumericParamsAndPresets(yaml?.params, ["x", "y", "t"]);
  const functions = curveSources(form, yaml);
  const parametric = form.form === "L2" ? parseParametric(yaml?.parametric) : [];
  const curveSpecs: Curve2D[] = [
    ...functions.map((y): Curve2D => ({ type: "function", y })),
    ...parametric.map((curve, index): Curve2D => {
      const curveIndex = functions.length + index;
      const parsedT = parseRange(curve.t, `parametric[${index}].t`);
      rawRanges[`curve.${curveIndex}.t`] = parsedT.raw;
      return {
        type: "parametric",
        x: curve.x,
        y: curve.y,
        t: parsedT.range,
      };
    }),
  ];
  const vectorSpecs = form.form === "L2" ? parseVectors2D(yaml?.vectors) : undefined;
  const pointSpecs = form.form === "L2" ? parsePoints2D(yaml?.points) : undefined;
  const readoutSpecs = form.form === "L2" ? parseReadout(yaml?.readout) : undefined;

  if (curveSpecs.length + (vectorSpecs?.length ?? 0) + (pointSpecs?.length ?? 0) === 0) {
    invalid("配置至少需要一个函数、参数曲线、向量或标记点。");
  }
  if (curveSpecs.length > 8) throw new FastVizError("CONFIG_LIMIT", "曲线数量不能超过 8 条。");

  const xExplicit = yaml?.x !== undefined;
  let x = { ...DEFAULT_X };
  if (yaml?.x !== undefined) {
    const parsedX = parseRange(yaml.x, "x");
    x = parsedX.range;
    rawRanges.x = parsedX.raw;
  }
  let y: Range | null = null;
  if (yaml?.yRange !== undefined) {
    const parsedY = parseRange(yaml.yRange, "yRange");
    y = parsedY.range;
    rawRanges.yRange = parsedY.raw;
  }
  const height = yaml?.height === undefined ? 320 : numberValue(yaml.height, "height");
  if (height < 200 || height > 1200) throw new FastVizError("CONFIG_LIMIT", "height 必须在 200 到 1200 之间。");
  const title = yaml?.title;
  if (title !== undefined && typeof title !== "string") invalid("title 必须是字符串。");
  if (typeof title === "string" && title.length > 100) {
    throw new FastVizError("CONFIG_LIMIT", "title 不能超过 100 个字符。");
  }
  const style = parseStyle(yaml?.style);

  const spec: Plot2DSpec = {
    kind: "plot",
    curves: curveSpecs,
    ...(vectorSpecs !== undefined && vectorSpecs.length > 0 ? { vectors: vectorSpecs } : {}),
    ...(pointSpecs !== undefined && pointSpecs.length > 0 ? { points: pointSpecs } : {}),
    x,
    y,
    params,
    ...(paramPresets !== undefined && paramPresets.length > 0 ? { paramPresets } : {}),
    ...(readoutSpecs !== undefined && readoutSpecs.length > 0 ? { readout: readoutSpecs } : {}),
    ...(style !== null ? { style } : {}),
    height,
    title: (title as string | undefined) ?? null,
  };
  if (Object.keys(rawRanges).length > 0) {
    Object.defineProperty(spec, "rawRanges", { value: rawRanges, enumerable: false, configurable: false });
  }
  Object.defineProperty(spec, "xExplicit", { value: xExplicit, enumerable: false, configurable: false });

  const paramNames = params.map((param) => param.name);
  const compiledCurves: CompiledPlot2D["curves"] = curveSpecs.map((curve, index) => {
    const label = `第 ${index + 1} 条曲线`;
    if (curve.type === "function") {
      return {
        type: "function",
        y: compileWithContext(curve.y, ["x", ...paramNames], label),
      };
    }
    const variables = ["t", ...paramNames];
    return {
      type: "parametric",
      x: compileWithContext(curve.x, variables, label),
      y: compileWithContext(curve.y, variables, label),
      t: curve.t,
    };
  });

  const compiledVectors: CompiledPlot2D["vectors"] = (vectorSpecs ?? []).map((vec, index) => {
    const label = `第 ${index + 1} 个 2D 向量`;
    const variables = [...paramNames];
    return {
      x: compileWithContext(vec.x, variables, label),
      y: compileWithContext(vec.y, variables, label),
      dx: compileWithContext(vec.dx, variables, label),
      dy: compileWithContext(vec.dy, variables, label),
    };
  });

  const compiledPoints: CompiledPlot2D["points"] = (pointSpecs ?? []).map((pt, index) => {
    const label = `第 ${index + 1} 个 2D 点`;
    const variables = [...paramNames];
    return {
      x: compileWithContext(pt.x, variables, label),
      y: compileWithContext(pt.y, variables, label),
    };
  });

  const compiledReadout: CompiledPlot2D["readout"] = (readoutSpecs ?? []).map((item, index) => ({
    label: item.label,
    expr: compileWithContext(item.expr, [...paramNames], `第 ${index + 1} 个读数项`),
    ...(item.precision !== undefined ? { precision: item.precision } : {}),
  }));

  return {
    spec,
    curves: compiledCurves,
    vectors: compiledVectors,
    points: compiledPoints,
    readout: compiledReadout,
    paramNames,
  };
}
