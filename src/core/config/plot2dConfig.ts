import { FastVizError } from "../errors";
import { compileExpression, evaluateConstant, type CompiledExpression } from "../expr";
import { LIMITS } from "../sampling/limits";
import {
  PLOT_STYLES,
  type Curve2D,
  type Curve2DAppearance,
  type Fill2DSpec,
  type FillCondition2D,
  type Plot2DSpec,
  type PlotStyle,
  type Point2DSpec,
  type Range,
  type Riemann2DSpec,
  type RiemannMethod,
  type Vector2DSpec,
  type VectorField2DSpec,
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
type FunctionInput = { y: string; appearance: Curve2DAppearance };
type ParametricInput = { x: string; y: string; t: unknown; appearance: Curve2DAppearance };
type PolarInput = { r: string; theta?: unknown; appearance: Curve2DAppearance };
type ImplicitInput = {
  expr: string;
  compileExpr: string;
  iso?: number;
  resolution?: number;
  appearance: Curve2DAppearance;
};

export interface CompiledPlot2D {
  spec: Plot2DSpec;
  curves: Array<
    | { type: "function"; y: CompiledExpression }
    | { type: "parametric"; x: CompiledExpression; y: CompiledExpression; t: Range }
    | { type: "polar"; r: CompiledExpression; theta: Range; angleVarCount: number }
    | { type: "implicit"; expr: CompiledExpression; iso: number; resolution: number }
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
  fills: Array<{
    y1: CompiledExpression;
    y2: CompiledExpression;
    domain?: [CompiledExpression, CompiledExpression];
    where: FillCondition2D;
    refCurveIndex?: number;
  }>;
  riemann: {
    expr: CompiledExpression;
    domain: [CompiledExpression, CompiledExpression];
    nExpr: CompiledExpression | null;
    method: RiemannMethod;
  } | null;
  vectorField: {
    dx: CompiledExpression;
    dy: CompiledExpression;
    density: number;
    scale: number;
    streamlines: boolean;
    seeds: Array<[number, number]>;
  } | null;
  readout: Array<{
    label: string;
    expr: CompiledExpression;
    precision?: number;
  }>;
  paramNames: string[];
}

const DEFAULT_X: Range = { min: -10, max: 10 };
const DEFAULT_POLAR_THETA: Range = { min: 0, max: 2 * Math.PI };
const DEFAULT_KEYS = [
  "y", "parametric", "polar", "polarGrid", "implicit", "fill", "riemann", "vectorField",
  "vectors", "points", "x", "yRange", "params", "readout", "style", "height", "title",
] as const;

const FILL_CONDITIONS: readonly FillCondition2D[] = ["all", "y1>=y2", "y1<=y2"];
const RIEMANN_METHODS: readonly RiemannMethod[] = ["left", "right", "midpoint", "trapezoid"];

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

function parseOpacity(value: unknown, label: string): number {
  const num = numberValue(value, label);
  if (num < 0.05 || num > 1) {
    throw new FastVizError("CONFIG_LIMIT", `${label}必须在 0.05 到 1 之间。`);
  }
  return num;
}

function parseCurveAppearance(item: Record<string, unknown>, prefix: string): Curve2DAppearance {
  const appearance: Curve2DAppearance = {};
  if (item.color !== undefined) {
    appearance.color = parseColor(item.color, `${prefix}.color`, false);
  }
  if (item.dashed !== undefined) {
    if (typeof item.dashed !== "boolean") invalid(`${prefix}.dashed 必须是布尔值。`);
    appearance.dashed = item.dashed;
  }
  if (item.width !== undefined) {
    const width = numberValue(item.width, `${prefix}.width`);
    if (width < 0.5 || width > 8) {
      throw new FastVizError("CONFIG_LIMIT", `${prefix}.width 必须在 0.5 到 8 之间。`);
    }
    appearance.width = width;
  }
  if (item.opacity !== undefined) {
    appearance.opacity = parseOpacity(item.opacity, `${prefix}.opacity`);
  }
  if (item.label !== undefined) {
    appearance.label = parseLabel(item.label, `${prefix}.label`);
  }
  return appearance;
}

function parseFunctionInputs(form: SourceForm, yaml: Record<string, unknown> | undefined): FunctionInput[] {
  if (form.form === "L1") {
    return form.lines.map((line) => ({
      y: line.replace(/^y\s*=\s*/i, "").trim(),
      appearance: {},
    }));
  }
  const value = yaml?.y;
  if (value === undefined) return [];
  const entries = Array.isArray(value) ? value : [value];
  return entries.map((entry, index) => {
    const prefix = `y[${index}]`;
    if (typeof entry === "string") {
      return { y: entry.trim(), appearance: {} };
    }
    if (typeof entry === "number" && Number.isFinite(entry)) {
      return { y: String(entry), appearance: {} };
    }
    if (!isRecord(entry)) {
      invalid("y 必须是表达式字符串、配置对象或它们的数组。");
    }
    const allowed = new Set(["expr", "y", "color", "dashed", "width", "opacity", "label"]);
    const unknown = Object.keys(entry).find((key) => !allowed.has(key));
    if (unknown !== undefined) {
      throw new FastVizError("CONFIG_UNKNOWN_KEY", `${prefix} 包含未知键“${unknown}”。`);
    }
    const rawExpr = entry.expr ?? entry.y;
    if (rawExpr === undefined) invalid(`${prefix} 必须包含 expr 或 y。`);
    return {
      y: exprString(rawExpr, `${prefix}.expr`),
      appearance: parseCurveAppearance(entry, prefix),
    };
  });
}

function parseParametric(value: unknown): ParametricInput[] {
  if (value === undefined) return [];
  const entries = Array.isArray(value) ? value : [value];
  return entries.map((entry, index) => {
    const prefix = `parametric[${index}]`;
    if (!isRecord(entry)) invalid(`第 ${index + 1} 个参数曲线必须是对象。`);
    const allowed = new Set(["x", "y", "t", "color", "dashed", "width", "opacity", "label"]);
    const unknown = Object.keys(entry).find((key) => !allowed.has(key));
    if (unknown !== undefined) {
      throw new FastVizError("CONFIG_UNKNOWN_KEY", `参数曲线包含未知键“${unknown}”。`);
    }
    if (entry.x === undefined || entry.y === undefined) {
      invalid(`第 ${index + 1} 个参数曲线的 x 和 y 必须是表达式字符串。`);
    }
    if (entry.t === undefined) invalid(`第 ${index + 1} 个参数曲线必须包含 t 范围。`);
    return {
      x: exprString(entry.x, `${prefix}.x`),
      y: exprString(entry.y, `${prefix}.y`),
      t: entry.t,
      appearance: parseCurveAppearance(entry, prefix),
    };
  });
}

function parsePolar(value: unknown): PolarInput[] {
  if (value === undefined) return [];
  const entries = Array.isArray(value) ? value : [value];
  return entries.map((entry, index) => {
    const prefix = `polar[${index}]`;
    if (typeof entry === "string") {
      const trimmed = entry.trim();
      if (trimmed.length === 0) invalid(`${prefix} 表达式不能为空。`);
      return { r: trimmed, appearance: {} };
    }
    if (!isRecord(entry)) invalid(`${prefix} 必须是表达式字符串或极坐标配置对象。`);
    const allowed = new Set(["r", "theta", "color", "dashed", "width", "opacity", "label"]);
    const unknown = Object.keys(entry).find((key) => !allowed.has(key));
    if (unknown !== undefined) {
      throw new FastVizError("CONFIG_UNKNOWN_KEY", `${prefix} 包含未知键“${unknown}”。`);
    }
    if (entry.r === undefined) invalid(`${prefix} 必须包含极径表达式 r。`);
    return {
      r: exprString(entry.r, `${prefix}.r`),
      ...(entry.theta !== undefined ? { theta: entry.theta } : {}),
      appearance: parseCurveAppearance(entry, prefix),
    };
  });
}

function parseImplicitEquation2D(rawExpr: string, iso: number | undefined, prefix: string): {
  compileExpr: string;
  displayExpr: string;
  iso: number | undefined;
} {
  const trimmed = rawExpr.trim();
  if (trimmed.length === 0) invalid(`${prefix} 表达式不能为空。`);
  if (/(==|!=|<=|>=)/.test(trimmed)) {
    invalid(`${prefix} 不支持比较运算符，请写 F(x, y) 或 F(x, y) = c。`);
  }
  const eqIndex = trimmed.indexOf("=");
  if (eqIndex !== -1) {
    if (trimmed.indexOf("=", eqIndex + 1) !== -1) {
      invalid(`${prefix} 只能包含一个等号。`);
    }
    if (iso !== undefined && iso !== 0) {
      invalid(`${prefix} 已使用“=”等式写法，请勿同时指定非零 iso。`);
    }
    const lhs = trimmed.slice(0, eqIndex).trim();
    const rhs = trimmed.slice(eqIndex + 1).trim();
    if (lhs.length === 0 || rhs.length === 0) {
      invalid(`${prefix} 等号两侧必须是非空表达式。`);
    }
    return {
      compileExpr: `(${lhs}) - (${rhs})`,
      displayExpr: trimmed,
      iso: undefined,
    };
  }
  return {
    compileExpr: trimmed,
    displayExpr: trimmed,
    iso,
  };
}

function parseImplicit2D(value: unknown): ImplicitInput[] {
  if (value === undefined) return [];
  const entries = Array.isArray(value) ? value : [value];
  if (entries.length > LIMITS.maxImplicit2D) {
    throw new FastVizError("CONFIG_LIMIT", `2D 隐函数数量不能超过 ${LIMITS.maxImplicit2D} 条。`);
  }
  return entries.map((entry, index) => {
    const prefix = `implicit[${index}]`;
    if (typeof entry === "string") {
      const eq = parseImplicitEquation2D(entry, undefined, prefix);
      return {
        expr: eq.displayExpr,
        compileExpr: eq.compileExpr,
        appearance: {},
      };
    }
    if (!isRecord(entry)) invalid(`${prefix} 必须是表达式字符串或隐函数配置对象。`);
    const allowed = new Set(["expr", "iso", "resolution", "color", "dashed", "width", "opacity", "label"]);
    const unknown = Object.keys(entry).find((key) => !allowed.has(key));
    if (unknown !== undefined) {
      throw new FastVizError("CONFIG_UNKNOWN_KEY", `${prefix} 包含未知键“${unknown}”。`);
    }
    if (typeof entry.expr !== "string" || entry.expr.trim() === "") {
      invalid(`${prefix} 必须包含非空字符串 expr。`);
    }
    let iso: number | undefined;
    if (entry.iso !== undefined) {
      iso = numberValue(entry.iso, `${prefix}.iso`);
    }
    const eq = parseImplicitEquation2D(entry.expr, iso, prefix);
    let resolution: number | undefined;
    if (entry.resolution !== undefined) {
      const res = numberValue(entry.resolution, `${prefix}.resolution`);
      if (!Number.isInteger(res)) invalid(`${prefix}.resolution 必须是整数。`);
      if (res < LIMITS.minImplicitResolution2D || res > LIMITS.maxImplicitResolution2D) {
        throw new FastVizError(
          "CONFIG_LIMIT",
          `${prefix}.resolution 必须在 ${LIMITS.minImplicitResolution2D} 到 ${LIMITS.maxImplicitResolution2D} 之间。`,
        );
      }
      resolution = res;
    }
    return {
      expr: eq.displayExpr,
      compileExpr: eq.compileExpr,
      ...(eq.iso !== undefined && eq.iso !== 0 ? { iso: eq.iso } : {}),
      ...(resolution !== undefined ? { resolution } : {}),
      appearance: parseCurveAppearance(entry, prefix),
    };
  });
}

function isUnknownArray(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

function parseParamDomain(value: unknown, label: string): [string | number, string | number] {
  if (!isUnknownArray(value) || value.length !== 2) {
    invalid(`${label} 必须是包含两个端点的区间数组。`);
  }
  const a = value[0];
  const b = value[1];
  const check = (item: unknown, idx: number): string | number => {
    if (typeof item === "number") return numberValue(item, `${label}[${idx}]`);
    if (typeof item === "string") {
      const trimmed = item.trim();
      if (trimmed.length === 0) invalid(`${label}[${idx}] 不能为空字符串。`);
      return trimmed;
    }
    return invalid(`${label}[${idx}] 必须是数字或表达式字符串。`);
  };
  return [check(a, 0), check(b, 1)];
}

function parseFills2D(value: unknown): Fill2DSpec[] | undefined {
  if (value === undefined) return undefined;
  const entries = Array.isArray(value) ? value : [value];
  if (entries.length > LIMITS.maxFills2D) {
    throw new FastVizError("CONFIG_LIMIT", `fill 区域数量不能超过 ${LIMITS.maxFills2D} 个。`);
  }
  return entries.map((entry, index) => {
    const prefix = `fill[${index}]`;
    if (!isRecord(entry)) invalid(`${prefix} 必须是配置对象。`);
    const allowed = new Set(["y1", "y2", "domain", "color", "opacity", "where"]);
    const unknown = Object.keys(entry).find((key) => !allowed.has(key));
    if (unknown !== undefined) {
      throw new FastVizError("CONFIG_UNKNOWN_KEY", `${prefix} 包含未知键“${unknown}”。`);
    }
    if (entry.y1 === undefined) invalid(`${prefix} 必须包含 y1。`);
    const parseBound = (raw: unknown, label: string): string | number => {
      if (typeof raw === "number") return numberValue(raw, label);
      if (typeof raw === "string") {
        const trimmed = raw.trim();
        if (trimmed.length === 0) invalid(`${label} 不能为空字符串。`);
        return trimmed;
      }
      return invalid(`${label} 必须是表达式字符串或数字。`);
    };
    const spec: Fill2DSpec = {
      y1: parseBound(entry.y1, `${prefix}.y1`),
    };
    if (entry.y2 !== undefined) {
      spec.y2 = parseBound(entry.y2, `${prefix}.y2`);
    }
    if (entry.domain !== undefined) {
      spec.domain = parseParamDomain(entry.domain, `${prefix}.domain`);
    }
    if (entry.color !== undefined) {
      spec.color = parseColor(entry.color, `${prefix}.color`, false);
    }
    if (entry.opacity !== undefined) {
      spec.opacity = parseOpacity(entry.opacity, `${prefix}.opacity`);
    }
    if (entry.where !== undefined) {
      if (typeof entry.where !== "string" || !(FILL_CONDITIONS as readonly string[]).includes(entry.where)) {
        invalid(`${prefix}.where 只支持 ${FILL_CONDITIONS.join("、")}。`);
      }
      spec.where = entry.where as FillCondition2D;
    }
    return spec;
  });
}

function parseRiemann2D(value: unknown): Riemann2DSpec | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value)) invalid("riemann 必须是配置对象。");
  const allowed = new Set(["expr", "domain", "n", "method", "color", "opacity"]);
  const unknown = Object.keys(value).find((key) => !allowed.has(key));
  if (unknown !== undefined) {
    throw new FastVizError("CONFIG_UNKNOWN_KEY", `riemann 包含未知键“${unknown}”。`);
  }
  if (value.expr === undefined) invalid("riemann 必须包含 expr。");
  if (value.domain === undefined) invalid("riemann 必须包含 domain。");

  const spec: Riemann2DSpec = {
    expr: exprString(value.expr, "riemann.expr"),
    domain: parseParamDomain(value.domain, "riemann.domain"),
  };
  if (value.n !== undefined) {
    if (typeof value.n === "number") {
      const nVal = numberValue(value.n, "riemann.n");
      if (!Number.isInteger(nVal)) invalid("riemann.n 必须是整数。");
      if (nVal < 1 || nVal > LIMITS.maxRiemannN) {
        throw new FastVizError("CONFIG_LIMIT", `riemann.n 必须在 1 到 ${LIMITS.maxRiemannN} 之间。`);
      }
      spec.n = nVal;
    } else if (typeof value.n === "string" && value.n.trim().length > 0) {
      spec.n = value.n.trim();
    } else {
      invalid("riemann.n 必须是整数或参数表达式字符串。");
    }
  }
  if (value.method !== undefined) {
    if (typeof value.method !== "string" || !(RIEMANN_METHODS as readonly string[]).includes(value.method)) {
      invalid(`riemann.method 只支持 ${RIEMANN_METHODS.join("、")}。`);
    }
    spec.method = value.method as RiemannMethod;
  }
  if (value.color !== undefined) {
    spec.color = parseColor(value.color, "riemann.color", false);
  }
  if (value.opacity !== undefined) {
    spec.opacity = parseOpacity(value.opacity, "riemann.opacity");
  }
  return spec;
}

function parseVectorField2D(value: unknown): VectorField2DSpec | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value)) invalid("vectorField 必须是配置对象。");
  const allowed = new Set(["dx", "dy", "density", "scale", "color", "colorByMagnitude", "streamlines", "seeds"]);
  const unknown = Object.keys(value).find((key) => !allowed.has(key));
  if (unknown !== undefined) {
    throw new FastVizError("CONFIG_UNKNOWN_KEY", `vectorField 包含未知键“${unknown}”。`);
  }
  if (value.dx === undefined || value.dy === undefined) {
    invalid("vectorField 必须包含 dx 和 dy。");
  }
  const spec: VectorField2DSpec = {
    dx: exprString(value.dx, "vectorField.dx"),
    dy: exprString(value.dy, "vectorField.dy"),
  };
  if (value.density !== undefined) {
    const density = numberValue(value.density, "vectorField.density");
    if (!Number.isInteger(density)) invalid("vectorField.density 必须是整数。");
    if (density < LIMITS.minVectorFieldDensity || density > LIMITS.maxVectorFieldDensity) {
      throw new FastVizError(
        "CONFIG_LIMIT",
        `vectorField.density 必须在 ${LIMITS.minVectorFieldDensity} 到 ${LIMITS.maxVectorFieldDensity} 之间。`,
      );
    }
    spec.density = density;
  }
  if (value.scale !== undefined) {
    const scale = numberValue(value.scale, "vectorField.scale");
    if (scale < 0.1 || scale > 3) {
      throw new FastVizError("CONFIG_LIMIT", "vectorField.scale 必须在 0.1 到 3 之间。");
    }
    spec.scale = scale;
  }
  if (value.color !== undefined) {
    spec.color = parseColor(value.color, "vectorField.color", false);
  }
  if (value.colorByMagnitude !== undefined) {
    if (typeof value.colorByMagnitude !== "boolean") invalid("vectorField.colorByMagnitude 必须是布尔值。");
    spec.colorByMagnitude = value.colorByMagnitude;
  }
  if (value.streamlines !== undefined) {
    if (typeof value.streamlines !== "boolean") invalid("vectorField.streamlines 必须是布尔值。");
    spec.streamlines = value.streamlines;
  }
  if (value.seeds !== undefined) {
    if (!Array.isArray(value.seeds)) invalid("vectorField.seeds 必须是坐标数组。");
    if (value.seeds.length > LIMITS.maxVectorFieldSeeds) {
      throw new FastVizError("CONFIG_LIMIT", `vectorField.seeds 数量不能超过 ${LIMITS.maxVectorFieldSeeds} 个。`);
    }
    spec.seeds = value.seeds.map((seed, index) => {
      if (!Array.isArray(seed) || seed.length !== 2) {
        invalid(`vectorField.seeds[${index}] 必须是 [x, y] 二元坐标。`);
      }
      const parseCoord = (item: unknown, axis: string): number => {
        if (typeof item === "number") return numberValue(item, `vectorField.seeds[${index}].${axis}`);
        if (typeof item === "string") return evaluateConstant(item);
        return invalid(`vectorField.seeds[${index}].${axis} 必须是数字或常量表达式。`);
      };
      return [parseCoord(seed[0], "x"), parseCoord(seed[1], "y")];
    });
  }
  return spec;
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

  const functions = parseFunctionInputs(form, yaml);
  const parametric = form.form === "L2" ? parseParametric(yaml?.parametric) : [];
  const polars = form.form === "L2" ? parsePolar(yaml?.polar) : [];
  const implicits = form.form === "L2" ? parseImplicit2D(yaml?.implicit) : [];

  const curveSpecs: Curve2D[] = [];
  for (const fn of functions) {
    curveSpecs.push({ type: "function", y: fn.y, ...fn.appearance });
  }
  for (let index = 0; index < parametric.length; index += 1) {
    const curve = parametric[index];
    const curveIndex = curveSpecs.length;
    const parsedT = parseRange(curve.t, `parametric[${index}].t`);
    rawRanges[`curve.${curveIndex}.t`] = parsedT.raw;
    curveSpecs.push({
      type: "parametric",
      x: curve.x,
      y: curve.y,
      t: parsedT.range,
      ...curve.appearance,
    });
  }
  for (let index = 0; index < polars.length; index += 1) {
    const curve = polars[index];
    const curveIndex = curveSpecs.length;
    let theta = { ...DEFAULT_POLAR_THETA };
    if (curve.theta !== undefined) {
      const parsedTheta = parseRange(curve.theta, `polar[${index}].theta`);
      theta = parsedTheta.range;
      rawRanges[`curve.${curveIndex}.theta`] = parsedTheta.raw;
    }
    curveSpecs.push({
      type: "polar",
      r: curve.r,
      theta,
      ...curve.appearance,
    });
  }
  const implicitCompileExprs = new Map<number, string>();
  for (const imp of implicits) {
    const curveIndex = curveSpecs.length;
    implicitCompileExprs.set(curveIndex, imp.compileExpr);
    curveSpecs.push({
      type: "implicit",
      expr: imp.expr,
      ...(imp.iso !== undefined ? { iso: imp.iso } : {}),
      ...(imp.resolution !== undefined ? { resolution: imp.resolution } : {}),
      ...imp.appearance,
    });
  }

  let polarGrid: boolean | undefined;
  if (yaml?.polarGrid !== undefined) {
    if (typeof yaml.polarGrid !== "boolean") invalid("polarGrid 必须是布尔值。");
    polarGrid = yaml.polarGrid;
  }

  const vectorSpecs = form.form === "L2" ? parseVectors2D(yaml?.vectors) : undefined;
  const pointSpecs = form.form === "L2" ? parsePoints2D(yaml?.points) : undefined;
  const fillSpecs = form.form === "L2" ? parseFills2D(yaml?.fill) : undefined;
  const riemannSpec = form.form === "L2" ? parseRiemann2D(yaml?.riemann) : undefined;
  const vectorFieldSpec = form.form === "L2" ? parseVectorField2D(yaml?.vectorField) : undefined;
  const readoutSpecs = form.form === "L2" ? parseReadout(yaml?.readout) : undefined;

  const totalPrimitives = curveSpecs.length
    + (vectorSpecs?.length ?? 0)
    + (pointSpecs?.length ?? 0)
    + (fillSpecs?.length ?? 0)
    + (riemannSpec !== undefined ? 1 : 0)
    + (vectorFieldSpec !== undefined ? 1 : 0);
  if (totalPrimitives === 0) {
    invalid("配置至少需要一个函数、参数/极坐标/隐式曲线、填充区域、黎曼和、向量场、向量或标记点。");
  }
  if (curveSpecs.length > LIMITS.maxCurves2D) {
    throw new FastVizError("CONFIG_LIMIT", `曲线数量不能超过 ${LIMITS.maxCurves2D} 条。`);
  }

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
    ...(fillSpecs !== undefined && fillSpecs.length > 0 ? { fills: fillSpecs } : {}),
    ...(riemannSpec !== undefined ? { riemann: riemannSpec } : {}),
    ...(vectorFieldSpec !== undefined ? { vectorField: vectorFieldSpec } : {}),
    ...(polarGrid !== undefined ? { polarGrid } : {}),
    x,
    y,
    params,
    ...(paramPresets !== undefined && paramPresets.length > 0 ? { paramPresets } : {}),
    ...(readoutSpecs !== undefined && readoutSpecs.length > 0 ? { readout: readoutSpecs } : {}),
    ...(style !== null ? { style } : {}),
    height,
    title: title ?? null,
  };
  if (Object.keys(rawRanges).length > 0) {
    Object.defineProperty(spec, "rawRanges", { value: rawRanges, enumerable: false, configurable: false });
  }
  Object.defineProperty(spec, "xExplicit", { value: xExplicit, enumerable: false, configurable: false });

  const paramNames = params.map((param) => param.name);
  const hasThetaParam = paramNames.includes("theta");

  const compiledCurves: CompiledPlot2D["curves"] = curveSpecs.map((curve, index) => {
    const label = `第 ${index + 1} 条曲线`;
    if (curve.type === "function") {
      return {
        type: "function",
        y: compileWithContext(curve.y, ["x", ...paramNames], label),
      };
    }
    if (curve.type === "parametric") {
      const variables = ["t", ...paramNames];
      return {
        type: "parametric",
        x: compileWithContext(curve.x, variables, label),
        y: compileWithContext(curve.y, variables, label),
        t: curve.t,
      };
    }
    if (curve.type === "polar") {
      const variables = hasThetaParam ? ["t", ...paramNames] : ["theta", "t", ...paramNames];
      return {
        type: "polar",
        r: compileWithContext(curve.r, variables, label),
        theta: curve.theta,
        angleVarCount: hasThetaParam ? 1 : 2,
      };
    }
    const compileExpr = implicitCompileExprs.get(index) ?? curve.expr;
    return {
      type: "implicit",
      expr: compileWithContext(compileExpr, ["x", "y", ...paramNames], label),
      iso: curve.iso ?? 0,
      resolution: curve.resolution ?? LIMITS.defaultImplicitResolution2D,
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

  const functionCurveExprs = functions.map((fn) => fn.y);
  const compiledFills: CompiledPlot2D["fills"] = (fillSpecs ?? []).map((fill, index) => {
    const label = `第 ${index + 1} 个填充区域`;
    const resolveBound = (
      val: string | number | undefined,
      isY2: boolean,
    ): { expr: string; refCurveIndex?: number } => {
      if (val === undefined) return { expr: "0" };
      if (typeof val === "number") {
        if (Number.isInteger(val) && val >= 0 && val < functionCurveExprs.length) {
          if (isY2 && val === 0 && typeof fill.y1 === "string" && functionCurveExprs[0] === fill.y1.trim()) {
            return { expr: "0" };
          }
          return { expr: functionCurveExprs[val], refCurveIndex: val };
        }
        return { expr: String(val) };
      }
      return { expr: val };
    };
    const b1 = resolveBound(fill.y1, false);
    const b2 = resolveBound(fill.y2, true);
    const compiledDomain: [CompiledExpression, CompiledExpression] | undefined = fill.domain !== undefined
      ? [
        compileWithContext(String(fill.domain[0]), [...paramNames], `${label} domain[0]`),
        compileWithContext(String(fill.domain[1]), [...paramNames], `${label} domain[1]`),
      ]
      : undefined;
    return {
      y1: compileWithContext(b1.expr, ["x", ...paramNames], `${label} y1`),
      y2: compileWithContext(b2.expr, ["x", ...paramNames], `${label} y2`),
      ...(compiledDomain !== undefined ? { domain: compiledDomain } : {}),
      where: fill.where ?? "all",
      ...(b1.refCurveIndex !== undefined ? { refCurveIndex: b1.refCurveIndex } : {}),
    };
  });

  const compiledRiemann: CompiledPlot2D["riemann"] = riemannSpec !== undefined
    ? {
      expr: compileWithContext(riemannSpec.expr, ["x", ...paramNames], "riemann.expr"),
      domain: [
        compileWithContext(String(riemannSpec.domain[0]), [...paramNames], "riemann.domain[0]"),
        compileWithContext(String(riemannSpec.domain[1]), [...paramNames], "riemann.domain[1]"),
      ],
      nExpr: riemannSpec.n !== undefined
        ? compileWithContext(String(riemannSpec.n), [...paramNames], "riemann.n")
        : null,
      method: riemannSpec.method ?? "left",
    }
    : null;

  const compiledVectorField: CompiledPlot2D["vectorField"] = vectorFieldSpec !== undefined
    ? {
      dx: compileWithContext(vectorFieldSpec.dx, ["x", "y", ...paramNames], "vectorField.dx"),
      dy: compileWithContext(vectorFieldSpec.dy, ["x", "y", ...paramNames], "vectorField.dy"),
      density: vectorFieldSpec.density ?? LIMITS.defaultVectorFieldDensity,
      scale: vectorFieldSpec.scale ?? 1,
      streamlines: vectorFieldSpec.streamlines ?? false,
      seeds: vectorFieldSpec.seeds ?? [],
    }
    : null;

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
    fills: compiledFills,
    riemann: compiledRiemann,
    vectorField: compiledVectorField,
    readout: compiledReadout,
    paramNames,
  };
}
