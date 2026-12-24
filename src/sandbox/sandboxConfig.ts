import { FastVizError } from "../core/errors";
import type { YamlParser } from "../core/config/plot3dConfig";
import {
  PLOT_STYLES,
  type PlotStyle,
  type SandboxParamPresetSpec,
  type SandboxParamSpec,
} from "../core/types";
import type { SandboxNetwork } from "./csp";

export interface SandboxConfig {
  html: string | null;
  src: string | null;
  height: number;
  autoHeight: boolean;
  network: SandboxNetwork;
  title: string;
  props: Record<string, unknown> | null;
  params: SandboxParamSpec[];
  paramPresets: SandboxParamPresetSpec[];
  style: PlotStyle | null;
  ui: boolean;
}

const MAX_PROPS_BYTES = 65_536;
const MAX_SANDBOX_PARAMS = 12;
const MAX_SANDBOX_PARAM_PRESETS = 12;
const ALLOWED_TOP_LEVEL_KEYS = new Set(["src", "html", "height", "network", "title", "props", "params", "style", "ui"]);
const IDENTIFIER_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value) as object | null;
  return proto === Object.prototype || proto === null;
}

function invalid(message: string): never {
  throw new FastVizError("CONFIG_INVALID", message);
}

function parseYamlObject(source: string, parseYaml: YamlParser): Record<string, unknown> {
  let value: unknown;
  try {
    value = parseYaml(source);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new FastVizError("CONFIG_INVALID", `沙箱 YAML 配置无法解析：${message}`);
  }
  if (!isRecord(value)) invalid("沙箱配置必须是键值对象。");
  return value;
}

function assertJsonSerializable(value: unknown, path: string, seen: WeakSet<object>): void {
  if (value === null || typeof value === "string" || typeof value === "boolean") return;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) invalid(`${path} 包含非有限数字（NaN 或 Infinity），无法序列化为 JSON。`);
    return;
  }
  if (typeof value === "undefined" || typeof value === "function" || typeof value === "symbol" || typeof value === "bigint") {
    invalid(`${path} 包含无法序列化为 JSON 的 ${typeof value} 值。`);
  }
  if (Array.isArray(value)) {
    if (seen.has(value)) invalid(`${path} 存在循环引用。`);
    seen.add(value);
    for (let i = 0; i < value.length; i += 1) {
      assertJsonSerializable(value[i], `${path}[${i}]`, seen);
    }
    seen.delete(value);
    return;
  }
  if (!isRecord(value)) {
    invalid(`${path} 包含非纯 JSON 对象。`);
  }
  if (seen.has(value)) invalid(`${path} 存在循环引用。`);
  seen.add(value);
  for (const [key, item] of Object.entries(value)) {
    assertJsonSerializable(item, `${path}.${key}`, seen);
  }
  seen.delete(value);
}

function parseProps(value: unknown): Record<string, unknown> | null {
  if (value === undefined) return null;
  if (!isRecord(value)) invalid("props 必须是普通键值对象。");
  assertJsonSerializable(value, "props", new WeakSet<object>());

  let json: string;
  try {
    json = JSON.stringify(value);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new FastVizError("CONFIG_INVALID", `props 无法序列化为 JSON：${message}`);
  }
  if (typeof json !== "string") invalid("props 无法序列化为 JSON。");
  const byteLength = new TextEncoder().encode(json).byteLength;
  if (byteLength > MAX_PROPS_BYTES) {
    throw new FastVizError("CONFIG_LIMIT", `props JSON 体积（${byteLength} 字节）不能超过 64 KB（${MAX_PROPS_BYTES} 字节）。`);
  }
  return JSON.parse(json) as Record<string, unknown>;
}

function parseFiniteNumber(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    invalid(`${label}必须是有限数字。`);
  }
  return value;
}

function parsePresetLabel(value: unknown, label: string): string {
  if (typeof value !== "string") invalid(`${label}必须是字符串。`);
  const trimmed = value.trim();
  if (trimmed.length === 0) invalid(`${label}不能为空字符串。`);
  if (trimmed.length > 40) {
    throw new FastVizError("CONFIG_LIMIT", `${label}不能超过 40 个字符。`);
  }
  return trimmed;
}

function parseSandboxPresets(
  rawPresets: unknown,
  paramMap: ReadonlyMap<string, SandboxParamSpec>,
): SandboxParamPresetSpec[] {
  if (rawPresets === undefined) return [];

  let rawList: Array<{ label: unknown; values: unknown }>;
  if (Array.isArray(rawPresets)) {
    rawList = rawPresets.map((item, index) => {
      if (!isRecord(item)) invalid(`第 ${index + 1} 个参数预设必须是对象。`);
      const unknown = Object.keys(item).find((key) => key !== "label" && key !== "values");
      if (unknown !== undefined) {
        throw new FastVizError("CONFIG_UNKNOWN_KEY", `参数预设包含未知键“${unknown}”。`);
      }
      return { label: item.label, values: item.values };
    });
  } else if (isRecord(rawPresets)) {
    rawList = Object.entries(rawPresets).map(([label, values]) => ({ label, values }));
  } else {
    invalid("params.presets 必须是预设数组或键值对象。");
  }

  if (rawList.length > MAX_SANDBOX_PARAM_PRESETS) {
    throw new FastVizError("CONFIG_LIMIT", `参数预设数量不能超过 ${MAX_SANDBOX_PARAM_PRESETS} 个。`);
  }

  return rawList.map((entry, index) => {
    const label = parsePresetLabel(entry.label, `第 ${index + 1} 个参数预设的 label`);
    if (!isRecord(entry.values)) invalid(`参数预设“${label}”的 values 必须是键值对象。`);
    const pairs = Object.entries(entry.values);
    if (pairs.length === 0) invalid(`参数预设“${label}”的 values 不能为空。`);

    const values: Record<string, number | boolean> = {};
    for (const [paramName, rawVal] of pairs) {
      const spec = paramMap.get(paramName);
      if (spec === undefined) {
        invalid(`参数预设“${label}”引用了未声明的参数“${paramName}”。`);
      }
      let normalized: number | boolean;
      if (spec.type === "boolean") {
        if (typeof rawVal !== "boolean") {
          invalid(`参数预设“${label}”中布尔参数“${paramName}”的值必须是布尔值。`);
        }
        normalized = rawVal;
      } else {
        if (typeof rawVal !== "number" || !Number.isFinite(rawVal)) {
          invalid(`参数预设“${label}”中数值参数“${paramName}”的值必须是有限数字。`);
        }
        normalized = Math.min(spec.max, Math.max(spec.min, rawVal));
      }
      Object.defineProperty(values, paramName, {
        value: normalized,
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }
    return { label, values };
  });
}

function parseSandboxParams(value: unknown): {
  params: SandboxParamSpec[];
  paramPresets: SandboxParamPresetSpec[];
} {
  if (value === undefined) return { params: [], paramPresets: [] };
  if (!isRecord(value)) invalid("params 必须是参数对象。");

  const rawPresets = Object.hasOwn(value, "presets") ? value.presets : undefined;
  const entries = Object.entries(value).filter(([key]) => key !== "presets");
  if (entries.length > MAX_SANDBOX_PARAMS) {
    throw new FastVizError("CONFIG_LIMIT", `沙箱参数数量不能超过 ${MAX_SANDBOX_PARAMS} 个。`);
  }

  const params: SandboxParamSpec[] = [];
  const paramMap = new Map<string, SandboxParamSpec>();

  for (const [name, raw] of entries) {
    if (!IDENTIFIER_PATTERN.test(name) || name === "__proto__" || name === "constructor" || name === "prototype") {
      invalid(`参数名“${name}”不是合法标识符。`);
    }

    if (Array.isArray(raw)) {
      if (raw.length !== 3) invalid(`参数“${name}”的简写格式必须为 [min, max, value]。`);
      const min = parseFiniteNumber(raw[0], `参数“${name}”的 min`);
      const max = parseFiniteNumber(raw[1], `参数“${name}”的 max`);
      const span = max - min;
      if (!(min < max) || !Number.isFinite(span)) invalid(`参数“${name}”范围必须有限且递增。`);
      const val = parseFiniteNumber(raw[2], `参数“${name}”的 value`);
      const spec: SandboxParamSpec = {
        type: "number",
        name,
        min,
        max,
        value: Math.min(max, Math.max(min, val)),
        step: span / 100,
      };
      params.push(spec);
      paramMap.set(name, spec);
      continue;
    }

    if (!isRecord(raw)) {
      invalid(`参数“${name}”必须是参数对象或 [min, max, value]。`);
    }

    const paramType = raw.type;
    if (paramType !== undefined && paramType !== "number" && paramType !== "boolean") {
      const renderedType =
        typeof paramType === "string"
          ? paramType
          : typeof paramType === "number" || typeof paramType === "boolean" || typeof paramType === "bigint"
            ? String(paramType)
            : typeof paramType;
      invalid(`参数“${name}”不支持类型“${renderedType}”。`);
    }

    if (paramType === "boolean") {
      const unknown = Object.keys(raw).find((key) => key !== "type" && key !== "value");
      if (unknown !== undefined) {
        throw new FastVizError("CONFIG_UNKNOWN_KEY", `布尔参数“${name}”包含未知键“${unknown}”。`);
      }
      if (raw.value !== undefined && typeof raw.value !== "boolean") {
        invalid(`布尔参数“${name}”的 value 必须是布尔值。`);
      }
      const spec: SandboxParamSpec = {
        type: "boolean",
        name,
        value: raw.value ?? false,
      };
      params.push(spec);
      paramMap.set(name, spec);
      continue;
    }

    const allowed = new Set(["type", "min", "max", "value", "step"]);
    const unknown = Object.keys(raw).find((key) => !allowed.has(key));
    if (unknown !== undefined) {
      throw new FastVizError("CONFIG_UNKNOWN_KEY", `参数“${name}”包含未知键“${unknown}”。`);
    }
    const min = parseFiniteNumber(raw.min, `参数“${name}”的 min`);
    const max = parseFiniteNumber(raw.max, `参数“${name}”的 max`);
    const span = max - min;
    if (!(min < max) || !Number.isFinite(span)) invalid(`参数“${name}”范围必须有限且递增。`);
    const val = raw.value === undefined
      ? min + span / 2
      : parseFiniteNumber(raw.value, `参数“${name}”的 value`);
    const step = raw.step === undefined
      ? span / 100
      : parseFiniteNumber(raw.step, `参数“${name}”的 step`);
    if (!(step > 0)) invalid(`参数“${name}”的 step 必须大于 0。`);
    const spec: SandboxParamSpec = {
      type: "number",
      name,
      min,
      max,
      value: Math.min(max, Math.max(min, val)),
      step,
    };
    params.push(spec);
    paramMap.set(name, spec);
  }

  const paramPresets = parseSandboxPresets(rawPresets, paramMap);
  return { params, paramPresets };
}

function parseSandboxStyle(value: unknown): PlotStyle | null {
  if (value === undefined) return null;
  if (typeof value === "string" && (PLOT_STYLES as readonly string[]).includes(value)) {
    return value as PlotStyle;
  }
  invalid(`style 只支持 ${PLOT_STYLES.join("、")}。`);
}

export function parseSandboxConfig(
  source: string,
  parseYaml: YamlParser,
  defaultNetwork: SandboxNetwork = "none",
): SandboxConfig {
  const effectiveDefault: SandboxNetwork = defaultNetwork === "cdn" ? "cdn" : "none";
  if (source.trimStart().startsWith("<")) {
    return {
      html: source,
      src: null,
      height: 480,
      autoHeight: true,
      network: effectiveDefault,
      title: "交互式 HTML 演示",
      props: null,
      params: [],
      paramPresets: [],
      style: null,
      ui: false,
    };
  }

  const raw = parseYamlObject(source, parseYaml);
  const unknown = Object.keys(raw).find((key) => !ALLOWED_TOP_LEVEL_KEYS.has(key));
  if (unknown !== undefined) throw new FastVizError("CONFIG_UNKNOWN_KEY", `沙箱配置包含未知键“${unknown}”。`);
  const hasSrc = raw.src !== undefined;
  const hasHtml = raw.html !== undefined;
  if (hasSrc && hasHtml) {
    invalid("沙箱配置不能同时指定 src 和 html。");
  }
  if (!hasSrc && !hasHtml) {
    invalid("沙箱配置必须指定 HTML 文件 src 或内联 html。");
  }

  let inlineHtml: string | null = null;
  let src: string | null = null;
  if (hasHtml) {
    if (typeof raw.html !== "string" || raw.html.trim() === "") {
      invalid("html 必须是非空字符串。");
    }
    inlineHtml = raw.html;
  } else {
    if (typeof raw.src !== "string" || raw.src.trim() === "") {
      invalid("沙箱配置必须指定 HTML 文件 src。");
    }
    const candidateSrc = raw.src.trim().replace(/\\/g, "/");
    const normalizedSrc = candidateSrc.startsWith("./") ? candidateSrc.slice(2) : candidateSrc;
    const parts = normalizedSrc.split("/");
    if (candidateSrc.startsWith("/") || /^[a-zA-Z]:/.test(candidateSrc) || candidateSrc.includes("\0")
      || parts.some((part) => part === ".." || part === "." || part === "")) {
      invalid("src 必须是 Vault 内的相对路径。");
    }
    if (!/\.html?$/i.test(candidateSrc)) invalid("src 文件必须使用 .html 或 .htm 扩展名。");
    src = candidateSrc;
  }

  const network = raw.network === undefined ? effectiveDefault : raw.network;
  if (network !== "none" && network !== "cdn") {
    invalid("network 必须是 none 或 cdn。");
  }

  const heightValue = raw.height === undefined ? "auto" : raw.height;
  const autoHeight = heightValue === "auto";
  let height = 480;
  if (!autoHeight) {
    if (typeof heightValue !== "number" || !Number.isFinite(heightValue)) {
      invalid("height 必须是 auto 或有限数字。");
    }
    height = Math.trunc(heightValue);
  }
  if (height < 120 || height > 2400) {
    throw new FastVizError("CONFIG_LIMIT", "height 必须在 120 到 2400 像素之间。");
  }

  const title = raw.title === undefined ? "交互式 HTML 演示" : raw.title;
  if (typeof title !== "string" || title.length > 200) {
    invalid("title 必须是 200 字符以内的文本。");
  }

  const props = parseProps(raw.props);
  const { params, paramPresets } = parseSandboxParams(raw.params);
  const style = parseSandboxStyle(raw.style);
  if (raw.ui !== undefined && typeof raw.ui !== "boolean") {
    invalid("ui 必须是布尔值。");
  }
  const ui = raw.ui ?? false;

  return {
    html: inlineHtml,
    src,
    height,
    autoHeight,
    network,
    title,
    props,
    params,
    paramPresets,
    style,
    ui,
  };
}
