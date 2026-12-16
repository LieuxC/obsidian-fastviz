import { FastVizError } from "../../core/errors";

function categoryFor(code: string): string {
  if (code.startsWith("EXPR_")) return "表达式错误";
  if (code.startsWith("CONFIG_")) return "配置错误";
  if (code.startsWith("FILE_")) return "文件错误";
  if (code.startsWith("DATA_")) return "数据错误";
  return "内部错误";
}

export function toFastVizError(error: unknown): FastVizError {
  if (error instanceof FastVizError) return error;
  const message = error instanceof Error ? error.message : String(error);
  return new FastVizError("INTERNAL", message);
}

export function renderErrorCard(parent: HTMLElement, error: FastVizError, source: string): HTMLDivElement {
  parent.replaceChildren();
  const card = parent.createEl("div", {
    cls: "fastviz-error",
    attr: { role: "alert" },
  });

  card.createEl("strong", { text: `FastViz：${categoryFor(error.code)}` });
  card.createEl("div", { cls: "fastviz-error-message", text: error.message });

  const line = error.detail?.line;
  const column = error.detail?.column;
  if (line !== undefined || column !== undefined) {
    const parts: string[] = [];
    if (line !== undefined) parts.push(`第 ${line} 行`);
    if (column !== undefined) parts.push(`第 ${column} 列`);
    card.createEl("div", { cls: "fastviz-error-location", text: `位置：${parts.join("，")}` });
  }

  if (error.detail?.hint) {
    card.createEl("div", { cls: "fastviz-error-hint", text: `提示：${error.detail.hint}` });
  }

  const details = card.createEl("details");
  details.createEl("summary", { text: "源码" });
  details.createEl("pre", { text: source });
  return card;
}
