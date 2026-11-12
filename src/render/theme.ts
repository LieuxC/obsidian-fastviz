import type { ThemeInfo } from "../core/types";

const LIGHT_FALLBACKS = {
  textColor: "#222222",
  mutedColor: "#666666",
  gridColor: "#dddddd",
  accentColor: "#7c6af7",
  backgroundColor: "#ffffff",
} as const;

const DARK_FALLBACKS = {
  textColor: "#dcddde",
  mutedColor: "#999999",
  gridColor: "#333333",
  accentColor: "#8b7cff",
  backgroundColor: "#202020",
} as const;

function cssVariable(style: CSSStyleDeclaration | undefined, name: string, fallback: string): string {
  const value = style?.getPropertyValue(name).trim();
  return value ? value : fallback;
}

export function readThemeInfo(doc: Document): ThemeInfo {
  const body = doc.body;
  const mode = body.classList.contains("theme-dark") ? "dark" : "light";
  const fallbacks = mode === "dark" ? DARK_FALLBACKS : LIGHT_FALLBACKS;
  const computed = doc.defaultView?.getComputedStyle(body);

  return {
    mode,
    textColor: cssVariable(computed, "--text-normal", fallbacks.textColor),
    mutedColor: cssVariable(computed, "--text-muted", fallbacks.mutedColor),
    gridColor: cssVariable(computed, "--background-modifier-border", fallbacks.gridColor),
    accentColor: cssVariable(computed, "--interactive-accent", fallbacks.accentColor),
    backgroundColor: cssVariable(computed, "--background-primary", fallbacks.backgroundColor),
    fontFamily: cssVariable(computed, "--font-interface", "sans-serif"),
  };
}

export function themeInfoEquals(left: ThemeInfo, right: ThemeInfo): boolean {
  return left.mode === right.mode
    && left.textColor === right.textColor
    && left.mutedColor === right.mutedColor
    && left.gridColor === right.gridColor
    && left.accentColor === right.accentColor
    && left.backgroundColor === right.backgroundColor
    && left.fontFamily === right.fontFamily;
}
