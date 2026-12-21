import { FastVizError } from "../../core/errors";
import type { TemplateFactory, TemplateInstance } from "../shared/services";
import { PipelineInstance } from "./pipelineInstance";
import { parsePipelineData } from "./validate";

export const MAX_PIPELINE_BYTES = 5 * 1024 * 1024;

export interface ValidatedPipelineParams {
  dataPath: string;
  height: number;
}

export function validatePipelineParams(params: Record<string, unknown>): ValidatedPipelineParams {
  const allowed = new Set(["template", "data", "height"]);
  const unknown = Object.keys(params).find((key) => !allowed.has(key));
  if (unknown !== undefined) throw new FastVizError("CONFIG_UNKNOWN_KEY", `fastviz 配置包含未知键“${unknown}”。`);
  if (params.template !== undefined && params.template !== "pipeline-schedule" && params.template !== "pipeline") {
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

export const pipelineTemplateFactory: TemplateFactory = {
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
      visibility: io.services.visibility,
      isMobile: io.services.isMobile,
    });
  },
};
