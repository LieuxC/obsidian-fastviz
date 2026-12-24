import { FastVizError } from "../../core/errors";
import type { TemplateFactory, TemplateInstance } from "../shared/services";
import { PipelineInstance } from "./pipelineInstance";
import type { PipelineData } from "./schema";
import { parsePipelineData, validatePipelineData } from "./validate";

export const MAX_PIPELINE_BYTES = 5 * 1024 * 1024;

export interface ValidatedPipelineFileParams {
  dataPath: string;
  height: number;
}

export interface ValidatedPipelineInlineParams {
  dataPath: null;
  inlineData: PipelineData;
  height: number;
}

export type ValidatedPipelineParams = ValidatedPipelineFileParams | ValidatedPipelineInlineParams;

const FILE_ALLOWED_KEYS = new Set(["template", "data", "height"]);
const INLINE_ALLOWED_KEYS = new Set(["template", "schemaVersion", "title", "topology", "schedule", "narrative", "height"]);

function parsePipelineHeight(rawHeight: unknown): number {
  const value = rawHeight ?? 640;
  if (typeof value !== "number" || !Number.isFinite(value) || !Number.isInteger(value)) {
    throw new FastVizError("CONFIG_INVALID", "height 必须是有限整数。");
  }
  if (value < 120 || value > 2400) {
    throw new FastVizError("CONFIG_LIMIT", "height 必须在 120 到 2400 像素之间。");
  }
  return value;
}

export function validatePipelineParams(params: Record<string, unknown>): ValidatedPipelineParams {
  if (params.template !== undefined && params.template !== "pipeline-schedule" && params.template !== "pipeline") {
    throw new FastVizError("CONFIG_INVALID", "template 必须是 pipeline-schedule。");
  }
  const hasData = params.data !== undefined;
  const hasInline = params.topology !== undefined || params.schedule !== undefined || params.narrative !== undefined;
  if (hasData && hasInline) {
    throw new FastVizError("CONFIG_INVALID", "流水线配置不能同时指定外部 data 文件和内联 topology/schedule。");
  }

  if (hasData) {
    const unknown = Object.keys(params).find((key) => !FILE_ALLOWED_KEYS.has(key));
    if (unknown !== undefined) throw new FastVizError("CONFIG_UNKNOWN_KEY", `fastviz 配置包含未知键“${unknown}”。`);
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
    return { dataPath, height: parsePipelineHeight(params.height) };
  }

  if (!hasInline) {
    throw new FastVizError("CONFIG_INVALID", "流水线配置需要指定 data (.json 路径) 或内联 topology + schedule。");
  }

  const unknown = Object.keys(params).find((key) => !INLINE_ALLOWED_KEYS.has(key));
  if (unknown !== undefined) throw new FastVizError("CONFIG_UNKNOWN_KEY", `fastviz 配置包含未知键“${unknown}”。`);
  const height = parsePipelineHeight(params.height);
  const candidate: Record<string, unknown> = {
    schemaVersion: params.schemaVersion ?? 1,
    template: "pipeline-schedule",
    topology: params.topology,
    schedule: params.schedule,
  };
  if (typeof params.title === "string" && params.title.trim().length > 0) {
    candidate.title = params.title.trim();
  }
  if (params.narrative !== undefined) {
    candidate.narrative = params.narrative;
  }
  const result = validatePipelineData(candidate);
  if (!result.ok) {
    throw new FastVizError("DATA_INVALID", `${result.path || "数据"}：${result.message}`, { hint: result.path || "数据" });
  }
  return { dataPath: null, inlineData: result.data, height };
}

export const pipelineTemplateFactory: TemplateFactory = {
  id: "pipeline-schedule",
  dataPath(params): string | null {
    return validatePipelineParams(params).dataPath;
  },
  async load(params, io): Promise<TemplateInstance> {
    const validated = validatePipelineParams(params);
    const data = validated.dataPath !== null
      ? parsePipelineData(await io.readText(validated.dataPath, MAX_PIPELINE_BYTES))
      : validated.inlineData;
    return new PipelineInstance({
      data,
      height: validated.height,
      scheduler: io.services.scheduler,
      theme: io.services.theme,
      diagnostics: io.services.diagnostics,
      visibility: io.services.visibility,
      isMobile: io.services.isMobile,
    });
  },
};
