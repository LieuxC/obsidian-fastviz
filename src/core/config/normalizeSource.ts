/** Normalize CRLF/CR line endings to LF while preserving line count and positions. */
export function normalizeLineEndings(source: string): string {
  return source.replace(/\r\n?/g, "\n");
}

/**
 * Normalize line endings and insignificant outer/trailing whitespace for cache keys
 * and block matching only. Never use this to overwrite saved user source or parse
 * with line-accurate error reporting.
 */
export function normalizeSource(source: string): string {
  return normalizeLineEndings(source)
    .split("\n")
    .map((line) => line.replace(/[\t ]+$/g, ""))
    .join("\n")
    .replace(/^\n+|\n+$/g, "");
}
