export type ErrorCode =
  | "EXPR_SYNTAX"
  | "EXPR_UNKNOWN_SYMBOL"
  | "EXPR_UNKNOWN_FUNCTION"
  | "EXPR_ARITY"
  | "EXPR_TOO_COMPLEX"
  | "EXPR_TOO_LONG"
  | "CONFIG_INVALID"
  | "CONFIG_UNKNOWN_KEY"
  | "CONFIG_LIMIT"
  | "FILE_NOT_FOUND"
  | "FILE_TOO_LARGE"
  | "DATA_INVALID"
  | "WEBGL_UNAVAILABLE"
  | "INTERNAL";

export interface FastVizErrorDetail {
  line?: number;
  column?: number;
  field?: string;
  hint?: string;
  /** Optional stable i18n message key for bilingual UI rendering. */
  messageKey?: string;
  /** Interpolation parameters paired with messageKey (kept raw, never HTML-injected). */
  params?: Readonly<Record<string, string | number>>;
}

export class FastVizError extends Error {
  constructor(
    public code: ErrorCode,
    message: string,
    public detail?: FastVizErrorDetail,
  ) {
    super(message);
    this.name = "FastVizError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}
