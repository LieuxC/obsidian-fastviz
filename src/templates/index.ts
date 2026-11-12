import { FastVizError } from "../core/errors";
import type { Services } from "../main";
import { PipelineInstance } from "./pipeline/pipelineInstance";
import { parsePipelineData } from "./pipeline/validate";

export interface TemplateIO {
  readText(path: string, maxBytes: number): Promise<string>;
  services: Services;
}

export interface TemplateInstance {
  mount(host: HTMLElement): void;
  dispose(): void;
  snapshot?(): unknown;
  restore?(snapshot: unknown): void;
}

export interface TemplateFactory {
  id: string;
  load(params: Record<string, unknown>, io: TemplateIO): Promise<TemplateInstance>;
  dataPath?(params: Record<string, unknown>): string | null;
}

const MAX_PIPELINE_BYTES = 5 * 1024 * 1024;

function validatePipelineParams(params: Record<string, unknown>): { dataPath: string; height: number } {
  const allowed = new Set(["template", "data", "height"]);
  const unknown = Object.keys(params).find((key) => !allowed.has(key));
  if (unknown !== undefined) throw new FastVizError("CONFIG_UNKNOWN_KEY", `fastviz 配置包含未知键“${unknown}”。`);
  if (params.template !== "pipeline-schedule") {
    throw new FastVizError("CONFIG_INVALID", "template 必须是 pipeline-schedule。");
  }
  if (typeof params.data !== "string" || params.data.trim() === "" || params.data.length > 200) {
    throw new FastVizError("CONFIG_INVALID", "data 必须是 1 到 200 个字符的 Vault 相对路径。");
  }
  const dataPath = params.data.trim().replace(/\\/g, "/");
  const parts = dataPath.split("/");
  if (dataPath.startsWith("/") || /^[a-zA-Z]:/.test(dataPath)
    || parts.some((part) => part === ".." || part === "" || part === ".") || dataPath.includes("\0")) {
    throw new FastVizError("CONFIG_INVALID", "data 必须是 Vault 内的相对路径，不能包含空路径段或 ..。");
  }
  if (!/\.json$/i.test(dataPath)) throw new FastVizError("CONFIG_INVALID", "流水线 data 文件必须使用 .json 扩展名。");
  const rawHeight = params.height ?? 640;
  if (typeof rawHeight !== "number" || !Number.isFinite(rawHeight) || !Number.isInteger(rawHeight)) {
    throw new FastVizError("CONFIG_INVALID", "height 必须是有限整数。");
  }
  if (rawHeight < 120 || rawHeight > 2400) throw new FastVizError("CONFIG_LIMIT", "height 必须在 120 到 2400 像素之间。");
  return { dataPath, height: rawHeight };
}

const pipelineFactory: TemplateFactory = {
  id: "pipeline-schedule",
  dataPath(params): string {
    return validatePipelineParams(params).dataPath;
  },
  async load(params, io): Promise<TemplateInstance> {
    const { dataPath, height } = validatePipelineParams(params);
    const text = await io.readText(dataPath, MAX_PIPELINE_BYTES);
    const data = parsePipelineData(text);
    return new PipelineInstance({
      data,
      height,
      scheduler: io.services.scheduler,
      theme: io.services.theme,
      diagnostics: io.services.diagnostics,
    });
  },
};

const factories = new Map<string, TemplateFactory>([[pipelineFactory.id, pipelineFactory]]);

export function getTemplateFactory(id: string): TemplateFactory | null {
  return factories.get(id) ?? null;
}

export function registerTemplateFactory(factory: TemplateFactory): () => void {
  if (factories.has(factory.id)) throw new FastVizError("CONFIG_INVALID", `模板 “${factory.id}” 已注册。`);
  factories.set(factory.id, factory);
  return () => {
    if (factories.get(factory.id) === factory) factories.delete(factory.id);
  };
}

export async function loadTemplate(
  id: string,
  params: Record<string, unknown>,
  io: TemplateIO,
): Promise<TemplateInstance> {
  const factory = factories.get(id);
  if (factory === undefined) throw new FastVizError("CONFIG_INVALID", `未知模板 “${id}”。`);
  return factory.load(params, io);
}

