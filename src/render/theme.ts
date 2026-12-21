import type { ThemeInfo } from "../core/types";
import { applyCssProps } from "./svg/svgUtil";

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

export interface RgbaColor {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly a: number;
}

export interface AccessibleColorChoice {
  readonly color: string;
  readonly ratio: number;
  readonly meetsTarget: boolean;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function parseAlphaToken(raw: string): number | null {
  const token = raw.trim();
  if (token.endsWith("%")) {
    const pct = Number(token.slice(0, -1));
    return Number.isFinite(pct) ? clamp01(pct / 100) : null;
  }
  const num = Number(token);
  return Number.isFinite(num) ? clamp01(num) : null;
}

function parseRgbChannelToken(raw: string): number | null {
  const token = raw.trim();
  if (token.endsWith("%")) {
    const pct = Number(token.slice(0, -1));
    return Number.isFinite(pct) ? Math.min(255, Math.max(0, Math.round((pct / 100) * 255))) : null;
  }
  const num = Number(token);
  return Number.isFinite(num) ? Math.min(255, Math.max(0, Math.round(num))) : null;
}

/** Parses #rgb, #rgba, #rrggbb, #rrggbbaa, rgb(), and rgba() colors; returns null for invalid or unresolved CSS var(). */
export function parseCssColor(input: string): RgbaColor | null {
  const trimmed = input.trim();
  if (trimmed.length === 0 || /^var\(/i.test(trimmed)) return null;
  if (/^transparent$/i.test(trimmed)) return { r: 0, g: 0, b: 0, a: 0 };

  if (trimmed.startsWith("#")) {
    const hex = trimmed.slice(1);
    if (!/^[0-9a-f]+$/i.test(hex)) return null;
    if (hex.length === 3 || hex.length === 4) {
      const r = Number.parseInt(`${hex[0]}${hex[0]}`, 16);
      const g = Number.parseInt(`${hex[1]}${hex[1]}`, 16);
      const b = Number.parseInt(`${hex[2]}${hex[2]}`, 16);
      const a = hex.length === 4 ? Number.parseInt(`${hex[3]}${hex[3]}`, 16) / 255 : 1;
      return { r, g, b, a };
    }
    if (hex.length === 6 || hex.length === 8) {
      const r = Number.parseInt(hex.slice(0, 2), 16);
      const g = Number.parseInt(hex.slice(2, 4), 16);
      const b = Number.parseInt(hex.slice(4, 6), 16);
      const a = hex.length === 8 ? Number.parseInt(hex.slice(6, 8), 16) / 255 : 1;
      return { r, g, b, a };
    }
    return null;
  }

  const fnMatch = /^rgba?\(\s*([^)]+)\s*\)$/i.exec(trimmed);
  if (fnMatch !== null) {
    const body = fnMatch[1] ?? "";
    const slashParts = body.split("/");
    if (slashParts.length > 2) return null;
    const rgbRaw = (slashParts[0] ?? "").trim();
    const tokens = rgbRaw.includes(",")
      ? rgbRaw.split(",").map((t) => t.trim())
      : rgbRaw.split(/\s+/).map((t) => t.trim());
    let alphaToken: string | null = slashParts.length === 2 ? (slashParts[1] ?? "").trim() : null;
    if (tokens.length === 4 && alphaToken === null) {
      alphaToken = tokens.pop() ?? null;
    }
    if (tokens.length !== 3) return null;
    const r = parseRgbChannelToken(tokens[0] ?? "");
    const g = parseRgbChannelToken(tokens[1] ?? "");
    const b = parseRgbChannelToken(tokens[2] ?? "");
    const a = alphaToken !== null ? parseAlphaToken(alphaToken) : 1;
    if (r === null || g === null || b === null || a === null) return null;
    return { r, g, b, a };
  }

  return null;
}

/** Alpha-composites a foreground RGBA color over a background RGBA color in render order. */
export function compositeOver(fg: RgbaColor, bg: RgbaColor): RgbaColor {
  const fa = clamp01(fg.a);
  const ba = clamp01(bg.a);
  const outA = fa + ba * (1 - fa);
  if (!(outA > 0)) return { r: 0, g: 0, b: 0, a: 0 };
  return {
    r: (fg.r * fa + bg.r * ba * (1 - fa)) / outA,
    g: (fg.g * fa + bg.g * ba * (1 - fa)) / outA,
    b: (fg.b * fa + bg.b * ba * (1 - fa)) / outA,
    a: outA,
  };
}

function srgbToLinear(channel255: number): number {
  const c = clamp01(channel255 / 255);
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** Computes WCAG 2.1 relative luminance for an opaque sRGB color (0..1). */
export function relativeLuminance(color: RgbaColor): number {
  return 0.2126 * srgbToLinear(color.r)
    + 0.7152 * srgbToLinear(color.g)
    + 0.0722 * srgbToLinear(color.b);
}

function resolveColorInput(input: string | RgbaColor): RgbaColor | null {
  return typeof input === "string" ? parseCssColor(input) : input;
}

/**
 * Computes WCAG contrast ratio after compositing translucent foreground (and translucent
 * background if baseBackground is provided) onto an opaque background.
 * Returns null if either color is invalid or if background remains non-opaque without an opaque base.
 */
export function contrastRatio(
  foreground: string | RgbaColor,
  background: string | RgbaColor,
  baseBackground?: string | RgbaColor,
): number | null {
  const fg = resolveColorInput(foreground);
  let bg = resolveColorInput(background);
  if (fg === null || bg === null) return null;
  if (bg.a < 1 - 1e-6) {
    if (baseBackground === undefined) return null;
    const base = resolveColorInput(baseBackground);
    if (base === null || base.a < 1 - 1e-6) return null;
    bg = compositeOver(bg, base);
  }
  const effectiveFg = fg.a < 1 - 1e-6 ? compositeOver(fg, bg) : fg;
  const l1 = relativeLuminance(effectiveFg);
  const l2 = relativeLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

const DEFAULT_BRAND_TEXT_CANDIDATES = ["#0f172a", "#f8fafc"] as const;
const FALLBACK_BW_CANDIDATES = ["#000000", "#ffffff"] as const;

/**
 * Picks the highest-contrast text color against an effective background, preferring
 * brand dark/light candidates first and falling back to pure black/white if needed to meet minRatio.
 */
export function pickAccessibleTextColor(
  background: string | RgbaColor,
  options?: {
    baseBackground?: string | RgbaColor;
    candidates?: readonly string[];
    minRatio?: number;
  },
): AccessibleColorChoice | null {
  const minRatio = options?.minRatio ?? 4.5;
  const primary = options?.candidates ?? DEFAULT_BRAND_TEXT_CANDIDATES;
  let bestPrimary: AccessibleColorChoice | null = null;
  for (const cand of primary) {
    const ratio = contrastRatio(cand, background, options?.baseBackground);
    if (ratio === null) return null;
    if (bestPrimary === null || ratio > bestPrimary.ratio) {
      bestPrimary = { color: cand, ratio, meetsTarget: ratio >= minRatio };
    }
  }
  if (bestPrimary !== null && bestPrimary.meetsTarget) return bestPrimary;

  let bestFallback = bestPrimary;
  for (const cand of FALLBACK_BW_CANDIDATES) {
    const ratio = contrastRatio(cand, background, options?.baseBackground);
    if (ratio === null) continue;
    if (bestFallback === null || ratio > bestFallback.ratio) {
      bestFallback = { color: cand, ratio, meetsTarget: ratio >= minRatio };
    }
  }
  return bestFallback;
}

export interface UiSemanticColors {
  readonly text: string;
  readonly muted: string;
  readonly borderStrong: string;
  readonly focusRing: string;
  readonly warningText: string;
  readonly errorText: string;
}

function rgbaToHex(c: RgbaColor): string {
  const ch = (n: number): string => Math.min(255, Math.max(0, Math.round(n))).toString(16).padStart(2, "0");
  return `#${ch(c.r)}${ch(c.g)}${ch(c.b)}`;
}

function ensureContrastColor(
  candidate: string,
  background: string,
  minRatio: number,
  fallbackTarget: string,
): string {
  const bg = parseCssColor(background);
  const fg = parseCssColor(candidate);
  if (bg === null) return candidate;
  if (fg !== null) {
    const ratio = contrastRatio(fg, bg);
    if (ratio !== null && ratio >= minRatio) return rgbaToHex(fg.a < 1 ? compositeOver(fg, bg) : fg);
    const target = parseCssColor(fallbackTarget)
      ?? parseCssColor(pickAccessibleTextColor(bg, { minRatio })?.color ?? "#0f172a")!;
    for (let step = 1; step <= 16; step += 1) {
      const t = step / 16;
      const mixedHex = rgbaToHex({
        r: fg.r + (target.r - fg.r) * t,
        g: fg.g + (target.g - fg.g) * t,
        b: fg.b + (target.b - fg.b) * t,
        a: 1,
      });
      const r = contrastRatio(mixedHex, bg);
      if (r !== null && r >= minRatio) return mixedHex;
    }
  }
  return pickAccessibleTextColor(bg, { minRatio })?.color ?? fallbackTarget;
}

/**
 * Derives WCAG-checked semantic UI colors from the host theme so normal text >= 4.5:1
 * and focus rings / essential control borders >= 3:1 across light, dark, and custom backgrounds.
 */
export function resolveUiSemanticColors(theme: ThemeInfo): UiSemanticColors {
  const bg = parseCssColor(theme.backgroundColor) !== null
    ? theme.backgroundColor
    : (theme.mode === "dark" ? DARK_FALLBACKS.backgroundColor : LIGHT_FALLBACKS.backgroundColor);
  const idealText = pickAccessibleTextColor(bg, { minRatio: 4.5 })?.color
    ?? (theme.mode === "dark" ? "#f8fafc" : "#0f172a");
  const isDarkBg = relativeLuminance(parseCssColor(bg)!) < 0.2;
  return {
    text: ensureContrastColor(theme.textColor, bg, 4.5, idealText),
    muted: ensureContrastColor(theme.mutedColor, bg, 4.5, idealText),
    borderStrong: ensureContrastColor(theme.gridColor, bg, 3.0, idealText),
    focusRing: ensureContrastColor(theme.accentColor, bg, 3.0, idealText),
    warningText: ensureContrastColor(isDarkBg ? "#fbbf24" : "#b45309", bg, 4.5, idealText),
    errorText: ensureContrastColor(isDarkBg ? "#fca5a5" : "#b91c1c", bg, 4.5, idealText),
  };
}

export function applyUiSemanticTheme(root: HTMLElement, theme: ThemeInfo): UiSemanticColors {
  const colors = resolveUiSemanticColors(theme);
  applyCssProps(root, {
    "--fv-text": colors.text,
    "--fv-text-muted": colors.muted,
    "--fv-border-strong": colors.borderStrong,
    "--fv-focus-ring": colors.focusRing,
    "--fv-status-warn-text": colors.warningText,
    "--fv-status-error-text": colors.errorText,
  });
  return colors;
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
