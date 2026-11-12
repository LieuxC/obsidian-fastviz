import { FastVizError } from "../errors";
import { compileExpression, evaluateConstant, type CompiledExpression } from "../expr";
import { CONSTANTS, FUNCTIONS } from "../expr/functions";
import type { Curve2D, ParamSpec, Plot2DSpec, Range } from "../types";
import { detectForm, type SourceForm, type YamlParser } from "./detect";

export type { YamlParser } from "./detect";

type ParametricInput = { x: string; y: string; t: unknown };

export interface CompiledPlot2D {
  spec: Plot2DSpec;
  curves: Array<
    | { type: "function"; y: CompiledExpression }
    | { type: "parametric"; x: CompiledExpression; y: CompiledExpression; t: Range }
  >;
  paramNames: string[];
}

const DEFAULT_X: Range = { min: -10, max: 10 };
const DEFAULT_KEYS = ["y", "parametric", "x", "yRange", "params", "height", "title"] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function invalid(message: string): never {
  throw new FastVizError("CONFIG_INVALID", message);
}

function numberValue(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) invalid(`${label}必须是有限数字。`);
  return value;
}

function parseRange(value: unknown, label: string): Range {
  if (!Array.isArray(value) || value.length !== 2) invalid(`${label}必须是包含两个端点的范围。`);
  const endpoints = value.map((item, index) => {
    if (typeof item === "number") return numberValue(item, `${label}[${index}]`);
    if (typeof item === "string") return evaluateConstant(item);
    return invalid(`${label}[${index}]必须是数字或常量表达式。`);
  });
  const min = endpoints[0];
  const max = endpoints[1];
  if (min === undefined || max === undefined || !(min < max) || !Number.isFinite(max - min)) {
    invalid(`${label}必须是有限且递增的范围。`);
  }
  return { min, max };
}

function parseParams(value: unknown): ParamSpec[] {
  if (value === undefined) return [];
  if (!isRecord(value)) invalid("params 必须是参数对象。");
  const entries = Object.entries(value);
  if (entries.length > 6) throw new FastVizError("CONFIG_LIMIT", "参数数量不能超过 6 个。");

  return entries.map(([name, raw]) => {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) invalid(`参数名“${name}”不是合法标识符。`);
    if (["x", "y", "t"].includes(name) || Object.hasOwn(CONSTANTS, name) || Object.hasOwn(FUNCTIONS, name)) {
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
      const unknown = Object.keys(raw).find((key) => !["min", "max", "value", "step"].includes(key));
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
    const initial = initialValue === undefined
      ? min + span / 2
      : numberValue(initialValue, `参数“${name}”的 value`);
    const step = stepValue === undefined ? span / 100 : numberValue(stepValue, `参数“${name}”的 step`);
    if (!(step > 0)) invalid(`参数“${name}”的 step 必须大于 0。`);
    return { name, min, max, value: Math.min(max, Math.max(min, initial)), step };
  });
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
    return { x: entry.x, y: entry.y, t: entry.t };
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

function compileWithContext<T>(expression: string, variables: string[], index: number): T {
  try {
    return compileExpression(expression, variables) as T;
  } catch (error) {
    if (error instanceof FastVizError) {
      throw new FastVizError(error.code, `第 ${index + 1} 条曲线：${error.message}`, error.detail);
    }
    throw error;
  }
}

export function parsePlot2D(source: string, parseYaml: YamlParser): CompiledPlot2D {
  const form = detectForm(source);
  const yaml = form.form === "L2" ? parseYamlObject(form.text, parseYaml) : undefined;
  const params = parseParams(yaml?.params);
  const functions = curveSources(form, yaml);
  const parametric = form.form === "L2" ? parseParametric(yaml?.parametric) : [];
  const curveSpecs: Curve2D[] = [
    ...functions.map((y): Curve2D => ({ type: "function", y })),
    ...parametric.map((curve, index): Curve2D => ({
      type: "parametric",
      x: curve.x,
      y: curve.y,
      t: parseRange(curve.t, `parametric[${index}].t`),
    })),
  ];
  if (curveSpecs.length === 0) invalid("配置至少需要一个函数或参数曲线。");
  if (curveSpecs.length > 8) throw new FastVizError("CONFIG_LIMIT", "曲线数量不能超过 8 条。");

  const x = yaml?.x === undefined ? { ...DEFAULT_X } : parseRange(yaml.x, "x");
  const y = yaml?.yRange === undefined ? null : parseRange(yaml.yRange, "yRange");
  const height = yaml?.height === undefined ? 320 : numberValue(yaml.height, "height");
  if (height < 200 || height > 1200) throw new FastVizError("CONFIG_LIMIT", "height 必须在 200 到 1200 之间。");
  const title = yaml?.title;
  if (title !== undefined && typeof title !== "string") invalid("title 必须是字符串。");
  if (typeof title === "string" && title.length > 100) {
    throw new FastVizError("CONFIG_LIMIT", "title 不能超过 100 个字符。");
  }

  const spec: Plot2DSpec = {
    kind: "plot",
    curves: curveSpecs,
    x,
    y,
    params,
    height,
    title: (title as string | undefined) ?? null,
  };
  const paramNames = params.map((param) => param.name);
  const compiledCurves: CompiledPlot2D["curves"] = curveSpecs.map((curve, index) => {
    if (curve.type === "function") {
      return {
        type: "function",
        y: compileWithContext<CompiledExpression>(curve.y, ["x", ...paramNames], index),
      };
    }
    const variables = ["t", ...paramNames];
    return {
      type: "parametric",
      x: compileWithContext<CompiledExpression>(curve.x, variables, index),
      y: compileWithContext<CompiledExpression>(curve.y, variables, index),
      t: curve.t,
    };
  });
  return { spec, curves: compiledCurves, paramNames };
}
