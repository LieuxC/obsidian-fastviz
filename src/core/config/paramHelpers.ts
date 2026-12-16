import { FastVizError } from "../errors";
import { CONSTANTS, FUNCTIONS } from "../expr/functions";
import { LIMITS } from "../sampling/limits";
import type { ParamPresetSpec, ParamSpec, ReadoutSpec } from "../types";

function isUnknownArray(value: unknown): value is readonly unknown[] {
  return Array.isArray(value);
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function invalid(message: string): never {
  throw new FastVizError("CONFIG_INVALID", message);
}

export function numberValue(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    invalid(`${label}必须是有限数字。`);
  }
  return value;
}

export function exprString(value: unknown, label: string): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return invalid(`${label}必须是表达式字符串或数字。`);
}

export function parseLabel(value: unknown, label: string): string {
  if (typeof value !== "string") invalid(`${label}必须是字符串。`);
  const trimmed = value.trim();
  if (trimmed.length === 0) invalid(`${label}不能为空字符串。`);
  if (trimmed.length > 40) {
    throw new FastVizError("CONFIG_LIMIT", `${label}不能超过 40 个字符。`);
  }
  return trimmed;
}

function parseNumericPresetValues(
  rawValues: unknown,
  paramMap: ReadonlyMap<string, ParamSpec>,
  labelPrefix: string,
): Record<string, number> {
  if (!isRecord(rawValues)) {
    invalid(`${labelPrefix} 的 values 必须是参数值对象。`);
  }
  const entries = Object.entries(rawValues);
  if (entries.length === 0) {
    invalid(`${labelPrefix} 的 values 不能为空。`);
  }
  const values: Record<string, number> = {};
  for (const [key, rawVal] of entries) {
    const param = paramMap.get(key);
    if (param === undefined) {
      invalid(`${labelPrefix} 引用了未声明的参数“${key}”。`);
    }
    const num = numberValue(rawVal, `${labelPrefix}.values.${key}`);
    const clamped = Math.min(param.max, Math.max(param.min, num));
    Object.defineProperty(values, key, {
      value: clamped,
      enumerable: true,
      configurable: true,
      writable: true,
    });
  }
  return values;
}

function parseNumericPresets(
  rawPresets: unknown,
  params: readonly ParamSpec[],
): ParamPresetSpec[] | undefined {
  if (rawPresets === undefined) return undefined;
  const paramMap = new Map<string, ParamSpec>();
  for (const param of params) {
    paramMap.set(param.name, param);
  }

  const presets: ParamPresetSpec[] = [];
  if (Array.isArray(rawPresets)) {
    if (rawPresets.length > LIMITS.maxParamPresets) {
      throw new FastVizError("CONFIG_LIMIT", `参数预设数量不能超过 ${LIMITS.maxParamPresets} 个。`);
    }
    rawPresets.forEach((item, index) => {
      if (!isRecord(item)) invalid(`第 ${index + 1} 个参数预设必须是对象。`);
      const allowed = new Set(["label", "values"]);
      const unknown = Object.keys(item).find((key) => !allowed.has(key));
      if (unknown !== undefined) {
        throw new FastVizError("CONFIG_UNKNOWN_KEY", `presets[${index}] 包含未知键“${unknown}”。`);
      }
      const label = parseLabel(item.label, `presets[${index}].label`);
      const values = parseNumericPresetValues(item.values, paramMap, `presets[${index}]`);
      presets.push({ label, values });
    });
  } else if (isRecord(rawPresets)) {
    const entries = Object.entries(rawPresets);
    if (entries.length > LIMITS.maxParamPresets) {
      throw new FastVizError("CONFIG_LIMIT", `参数预设数量不能超过 ${LIMITS.maxParamPresets} 个。`);
    }
    for (const [rawLabel, rawValues] of entries) {
      const label = parseLabel(rawLabel, "presets 键名");
      const values = parseNumericPresetValues(rawValues, paramMap, `presets["${label}"]`);
      presets.push({ label, values });
    }
  } else {
    invalid("params.presets 必须是预设数组或预设映射对象。");
  }

  return presets.length > 0 ? presets : undefined;
}

export function parseNumericParamsAndPresets(
  value: unknown,
  reservedBuiltins: readonly string[],
): { params: ParamSpec[]; paramPresets?: ParamPresetSpec[] } {
  if (value === undefined) return { params: [] };
  if (!isRecord(value)) invalid("params 必须是参数对象。");

  const rawPresets = Object.hasOwn(value, "presets") ? value.presets : undefined;
  const entries = Object.entries(value).filter(([name]) => name !== "presets");
  if (entries.length > 6) {
    throw new FastVizError("CONFIG_LIMIT", "参数数量不能超过 6 个。");
  }

  const params: ParamSpec[] = entries.map(([name, raw]) => {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)
      || name === "presets"
      || name === "__proto__"
      || name === "constructor"
      || name === "prototype") {
      invalid(`参数名“${name}”不是合法标识符。`);
    }
    if (reservedBuiltins.includes(name)
      || Object.hasOwn(CONSTANTS, name)
      || Object.hasOwn(FUNCTIONS, name)) {
      invalid(`参数名“${name}”与内置变量、常量或函数冲突。`);
    }

    let minValue: unknown;
    let maxValue: unknown;
    let initialValue: unknown;
    let stepValue: unknown;
    if (isUnknownArray(raw)) {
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

  const paramPresets = parseNumericPresets(rawPresets, params);
  return paramPresets !== undefined ? { params, paramPresets } : { params };
}

function parseReadoutObject(item: Record<string, unknown>, prefix: string): ReadoutSpec {
  const allowed = new Set(["label", "expr", "precision"]);
  const unknown = Object.keys(item).find((key) => !allowed.has(key));
  if (unknown !== undefined) {
    throw new FastVizError("CONFIG_UNKNOWN_KEY", `${prefix} 包含未知键“${unknown}”。`);
  }
  if (item.label === undefined) invalid(`${prefix} 必须包含 label。`);
  if (item.expr === undefined) invalid(`${prefix} 必须包含 expr。`);
  const label = parseLabel(item.label, `${prefix}.label`);
  const expr = exprString(item.expr, `${prefix}.expr`);
  const spec: ReadoutSpec = { label, expr };
  if (item.precision !== undefined) {
    const precision = numberValue(item.precision, `${prefix}.precision`);
    if (!Number.isInteger(precision)) invalid(`${prefix}.precision 必须是整数。`);
    if (precision < 0 || precision > 8) {
      throw new FastVizError("CONFIG_LIMIT", `${prefix}.precision 必须在 0 到 8 之间。`);
    }
    spec.precision = precision;
  }
  return spec;
}

export function parseReadout(value: unknown): ReadoutSpec[] | undefined {
  if (value === undefined) return undefined;

  const items: ReadoutSpec[] = [];
  if (Array.isArray(value)) {
    if (value.length > LIMITS.maxReadout) {
      throw new FastVizError("CONFIG_LIMIT", `readout 数量不能超过 ${LIMITS.maxReadout} 项。`);
    }
    value.forEach((item, index) => {
      if (!isRecord(item)) invalid(`readout[${index}] 必须是读数配置对象。`);
      items.push(parseReadoutObject(item, `readout[${index}]`));
    });
  } else if (isRecord(value) && (Object.hasOwn(value, "expr") || Object.hasOwn(value, "precision"))) {
    items.push(parseReadoutObject(value, "readout"));
  } else if (isRecord(value)) {
    const entries = Object.entries(value);
    if (entries.length > LIMITS.maxReadout) {
      throw new FastVizError("CONFIG_LIMIT", `readout 数量不能超过 ${LIMITS.maxReadout} 项。`);
    }
    for (const [rawLabel, rawExpr] of entries) {
      const label = parseLabel(rawLabel, "readout 键名");
      const expr = exprString(rawExpr, `readout["${label}"]`);
      items.push({ label, expr });
    }
  } else {
    invalid("readout 必须是读数对象、读数数组或标签-表达式映射对象。");
  }

  return items.length > 0 ? items : undefined;
}
