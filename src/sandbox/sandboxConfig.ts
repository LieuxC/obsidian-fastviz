import { FastVizError } from "../core/errors";
import type { YamlParser } from "../core/config/plot3dConfig";
import type { SandboxNetwork } from "./csp";

export interface SandboxConfig {
  html: string | null;
  src: string | null;
  height: number;
  autoHeight: boolean;
  network: SandboxNetwork;
  title: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseYamlObject(source: string, parseYaml: YamlParser): Record<string, unknown> {
  let value: unknown;
  try {
    value = parseYaml(source);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new FastVizError("CONFIG_INVALID", `沙箱 YAML 配置无法解析：${message}`);
  }
  if (!isRecord(value)) throw new FastVizError("CONFIG_INVALID", "沙箱配置必须是键值对象。");
  return value;
}

export function parseSandboxConfig(
  source: string,
  parseYaml: YamlParser,
  defaultNetwork: SandboxNetwork,
): SandboxConfig {
  if (source.trimStart().startsWith("<")) {
    return {
      html: source,
      src: null,
      height: 480,
      autoHeight: true,
      network: defaultNetwork,
      title: "交互式 HTML 演示",
    };
  }

  const raw = parseYamlObject(source, parseYaml);
  const unknown = Object.keys(raw).find((key) => !["src", "height", "network", "title"].includes(key));
  if (unknown !== undefined) throw new FastVizError("CONFIG_UNKNOWN_KEY", `沙箱配置包含未知键“${unknown}”。`);
  if (typeof raw.src !== "string" || raw.src.trim() === "") {
    throw new FastVizError("CONFIG_INVALID", "沙箱配置必须指定 HTML 文件 src。");
  }

  const network = raw.network === undefined ? defaultNetwork : raw.network;
  if (network !== "none" && network !== "cdn") {
    throw new FastVizError("CONFIG_INVALID", "network 必须是 none 或 cdn。");
  }

  const heightValue = raw.height === undefined ? "auto" : raw.height;
  const autoHeight = heightValue === "auto";
  if (!autoHeight && (typeof heightValue !== "number" || !Number.isFinite(heightValue))) {
    throw new FastVizError("CONFIG_INVALID", "height 必须是 auto 或有限数字。");
  }
  const height = autoHeight ? 480 : Math.trunc(heightValue as number);
  if (height < 120 || height > 2400) {
    throw new FastVizError("CONFIG_LIMIT", "height 必须在 120 到 2400 像素之间。");
  }

  const title = raw.title === undefined ? "交互式 HTML 演示" : raw.title;
  if (typeof title !== "string" || title.length > 200) {
    throw new FastVizError("CONFIG_INVALID", "title 必须是 200 字符以内的文本。");
  }
  const src = raw.src.trim().replace(/\\/g, "/");
  if (src.startsWith("/") || src.split("/").some((part) => part === "..")) {
    throw new FastVizError("CONFIG_INVALID", "src 必须是 Vault 内的相对路径。");
  }
  if (!/\.html?$/i.test(src)) throw new FastVizError("CONFIG_INVALID", "src 文件必须使用 .html 或 .htm 扩展名。");

  return { html: null, src, height, autoHeight, network, title };
}
