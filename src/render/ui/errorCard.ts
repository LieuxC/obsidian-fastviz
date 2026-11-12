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
  const doc = parent.ownerDocument;
  const card = doc.createElement("div");
  card.className = "fastviz-error";
  card.setAttribute("role", "alert");

  const heading = doc.createElement("strong");
  heading.textContent = `FastViz：${categoryFor(error.code)}`;
  card.append(heading);

  const message = doc.createElement("div");
  message.className = "fastviz-error-message";
  message.textContent = error.message;
  card.append(message);

  const line = error.detail?.line;
  const column = error.detail?.column;
  if (line !== undefined || column !== undefined) {
    const location = doc.createElement("div");
    location.className = "fastviz-error-location";
    const parts: string[] = [];
    if (line !== undefined) parts.push(`第 ${line} 行`);
    if (column !== undefined) parts.push(`第 ${column} 列`);
    location.textContent = `位置：${parts.join("，")}`;
    card.append(location);
  }

  if (error.detail?.hint) {
    const hint = doc.createElement("div");
    hint.className = "fastviz-error-hint";
    hint.textContent = `提示：${error.detail.hint}`;
    card.append(hint);
  }

  const details = doc.createElement("details");
  const summary = doc.createElement("summary");
  summary.textContent = "源码";
  const pre = doc.createElement("pre");
  pre.textContent = source;
  details.append(summary, pre);
  card.append(details);
  parent.replaceChildren(card);
  return card;
}
