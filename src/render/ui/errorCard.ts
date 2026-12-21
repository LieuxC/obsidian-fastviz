import { FastVizError } from "../../core/errors";
import { formatErrorMessage, getUiStrings } from "../../core/i18n";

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

export function renderErrorCard(
  parent: HTMLElement,
  error: FastVizError,
  source: string,
  locale?: string,
): HTMLDivElement {
  const strings = getUiStrings(locale).errorCard;
  parent.replaceChildren();
  const card = parent.createDiv({
    cls: "fastviz-error",
    attr: { role: "alert" },
  });

  const header = card.createDiv({ cls: "fastviz-error-header" });
  header.createSpan({
    cls: "fastviz-error-badge",
    text: "!",
    attr: { "aria-hidden": "true" },
  });
  header.createEl("strong", { text: `${strings.prefix}${categoryFor(error.code)}` });
  card.createDiv({ cls: "fastviz-error-message", text: formatErrorMessage(error, locale) });

  const line = error.detail?.line;
  const column = error.detail?.column;
  const field = error.detail?.field;
  if (line !== undefined || column !== undefined || field !== undefined) {
    const loc = line !== undefined || column !== undefined ? strings.location(line, column) : "";
    const text = field !== undefined && loc.length > 0
      ? `${field} (${loc})`
      : (field ?? loc);
    card.createDiv({ cls: "fastviz-error-location", text });
  }

  if (error.detail?.hint) {
    card.createDiv({ cls: "fastviz-error-hint", text: `${strings.hintPrefix}${error.detail.hint}` });
  }

  const details = card.createEl("details");
  details.createEl("summary", { text: strings.sourceSummary });
  details.createEl("pre", { text: source });
  return card;
}
