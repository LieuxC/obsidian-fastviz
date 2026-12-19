import { FastVizError } from "../../core/errors";
import { getUiStrings } from "../../core/i18n";

function categoryFor(code: string): string {
  const categories = getUiStrings().errorCard.categories;
  if (code.startsWith("EXPR_")) return categories.expr;
  if (code.startsWith("CONFIG_")) return categories.config;
  if (code.startsWith("FILE_")) return categories.file;
  if (code.startsWith("DATA_")) return categories.data;
  return categories.internal;
}

export function toFastVizError(error: unknown): FastVizError {
  if (error instanceof FastVizError) return error;
  const message = error instanceof Error ? error.message : String(error);
  return new FastVizError("INTERNAL", message);
}

export function renderErrorCard(parent: HTMLElement, error: FastVizError, source: string): HTMLDivElement {
  const strings = getUiStrings().errorCard;
  parent.replaceChildren();
  const card = parent.createDiv({
    cls: "fastviz-error",
    attr: { role: "alert" },
  });

  card.createEl("strong", { text: `${strings.prefix}${categoryFor(error.code)}` });
  card.createDiv({ cls: "fastviz-error-message", text: error.message });

  const line = error.detail?.line;
  const column = error.detail?.column;
  if (line !== undefined || column !== undefined) {
    card.createDiv({ cls: "fastviz-error-location", text: strings.location(line, column) });
  }

  if (error.detail?.hint) {
    card.createDiv({ cls: "fastviz-error-hint", text: `${strings.hintPrefix}${error.detail.hint}` });
  }

  const details = card.createEl("details");
  details.createEl("summary", { text: strings.sourceSummary });
  details.createEl("pre", { text: source });
  return card;
}
