import { describe, expect, it, vi } from "vitest";
import type { Plugin } from "obsidian";
import { colormapCssGradient, sampleColormap } from "../../src/render/colormap";
import { getPlotStylePreset, resolveCurveAppearance } from "../../src/render/styles";
import {
  applyUiSemanticTheme,
  compositeOver,
  contrastRatio,
  parseCssColor,
  pickAccessibleTextColor,
  readThemeInfo,
  relativeLuminance,
  resolveUiSemanticColors,
  themeInfoEquals,
} from "../../src/render/theme";
import { FastVizError } from "../../src/core/errors";
import { renderErrorCard } from "../../src/render/ui/errorCard";
import { createMockDom } from "../sandbox/domStub";
import { ThemeWatcher } from "../../obsidian/themeWatcher";
import { COLORMAPS, PLOT_STYLES, type ThemeInfo } from "../../src/core/types";

describe("sampleColormap", () => {
  it("writes the endpoint colors as normalized RGB values", () => {
    const out = new Float32Array(5);
    sampleColormap("viridis", 0, out, 1);
    expect(out[1]).toBeCloseTo(68 / 255, 6);
    expect(out[2]).toBeCloseTo(1 / 255, 6);
    expect(out[3]).toBeCloseTo(84 / 255, 6);

    sampleColormap("coolwarm", 1, out, 1);
    expect(out[1]).toBeCloseTo(180 / 255, 6);
    expect(out[2]).toBeCloseTo(4 / 255, 6);
    expect(out[3]).toBeCloseTo(38 / 255, 6);
  });

  it("clamps the sample position and validates the output buffer", () => {
    const out = new Float32Array(3);
    sampleColormap("viridis", -10, out, 0);
    expect(out[0]).toBeCloseTo(68 / 255, 6);
    sampleColormap("viridis", 10, out, 0);
    expect(out[0]).toBeCloseTo(253 / 255, 6);
    expect(() => sampleColormap("viridis", 0.5, out, 1)).toThrow();
  });

  it("supports all built-in colormaps and style presets across light and dark themes", () => {
    const out = new Float32Array(3);
    for (const name of COLORMAPS) {
      sampleColormap(name, 0, out, 0);
      expect(out.every((channel) => Number.isFinite(channel) && channel >= 0 && channel <= 1)).toBe(true);
      sampleColormap(name, 1, out, 0);
      expect(out.every((channel) => Number.isFinite(channel) && channel >= 0 && channel <= 1)).toBe(true);
      expect(colormapCssGradient(name)).toContain("linear-gradient");
    }

    const baseTheme: ThemeInfo = {
      mode: "light",
      textColor: "#222",
      mutedColor: "#666",
      gridColor: "#ddd",
      accentColor: "#0ea5e9",
      backgroundColor: "#fff",
      fontFamily: "sans-serif",
    };
    for (const style of PLOT_STYLES) {
      const lightPreset = getPlotStylePreset(style, baseTheme);
      const darkPreset = getPlotStylePreset(style, { ...baseTheme, mode: "dark" });
      expect(lightPreset.curveColors.length).toBeGreaterThanOrEqual(8);
      expect(darkPreset.curveColors.length).toBeGreaterThanOrEqual(8);
    }
  });
});

describe("theme reading and watching", () => {
  it("reads Obsidian theme variables from the owning document", () => {
    const variables: Record<string, string> = {
      "--text-normal": " #eeeeee ",
      "--text-muted": "#aaaaaa",
      "--background-modifier-border": "#444444",
      "--interactive-accent": "#8877ff",
      "--background-primary": "#222222",
      "--font-interface": "Inter, sans-serif",
    };
    const body = { classList: { contains: (name: string) => name === "theme-dark" } };
    const doc = {
      body,
      defaultView: {
        getComputedStyle: vi.fn(() => ({ getPropertyValue: (name: string) => variables[name] ?? "" })),
      },
    } as unknown as Document;

    expect(readThemeInfo(doc)).toEqual({
      mode: "dark",
      textColor: "#eeeeee",
      mutedColor: "#aaaaaa",
      gridColor: "#444444",
      accentColor: "#8877ff",
      backgroundColor: "#222222",
      fontFamily: "Inter, sans-serif",
    });
  });

  it("notifies once when a theme changes and ignores identical css-change events", () => {
    let theme: ThemeInfo = {
      mode: "light",
      textColor: "#222",
      mutedColor: "#666",
      gridColor: "#ddd",
      accentColor: "#70f",
      backgroundColor: "#fff",
      fontFamily: "sans-serif",
    };
    let onCssChange: (() => void) | undefined;
    const plugin = {
      app: {
        workspace: {
          on: vi.fn((_event: string, callback: () => void) => {
            onCssChange = callback;
            return {};
          }),
        },
      },
      registerEvent: vi.fn(),
    } as unknown as Plugin;
    const watcher = new ThemeWatcher(plugin, () => theme);
    const received: ThemeInfo[] = [];
    const unsubscribe = watcher.subscribe((next) => received.push(next));

    onCssChange?.();
    expect(received).toHaveLength(0);
    theme = { ...theme, mode: "dark", backgroundColor: "#222" };
    onCssChange?.();
    onCssChange?.();
    expect(received).toHaveLength(1);
    expect(received[0]?.mode).toBe("dark");
    expect(themeInfoEquals(watcher.current, theme)).toBe(true);

    unsubscribe();
    theme = { ...theme, accentColor: "#f00" };
    onCssChange?.();
    expect(received).toHaveLength(1);
    watcher.dispose();
  });

  it("S6.2a: computes exact WCAG relative luminance, alpha compositing, contrast ratio, and accessible text color", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 6);
    expect(contrastRatio("#fff", "#000")).toBeCloseTo(21, 6);
    expect(contrastRatio("#1db4a3", "#1db4a3")).toBeCloseTo(1, 6);
    const ab = contrastRatio("#0369a1", "#f8fafc");
    const ba = contrastRatio("#f8fafc", "#0369a1");
    expect(ab).not.toBeNull();
    expect(ab).toBeCloseTo(ba!, 6);

    expect(parseCssColor("#0f8")).toEqual({ r: 0, g: 255, b: 136, a: 1 });
    expect(parseCssColor("#0f88")).toEqual({ r: 0, g: 255, b: 136, a: 0x88 / 255 });
    expect(parseCssColor("rgba(15, 23, 42, 0.5)")).toEqual({ r: 15, g: 23, b: 42, a: 0.5 });
    expect(parseCssColor("rgb(15 23 42 / 50%)")).toEqual({ r: 15, g: 23, b: 42, a: 0.5 });
    expect(parseCssColor("var(--background-primary)")).toBeNull();
    expect(parseCssColor("not-a-color")).toBeNull();

    const halfBlackOnWhite = contrastRatio("rgba(0, 0, 0, 0.5)", "#ffffff");
    const gray128OnWhite = contrastRatio("rgb(128, 128, 128)", "#ffffff");
    expect(halfBlackOnWhite).not.toBeNull();
    expect(Math.abs(halfBlackOnWhite! - gray128OnWhite!)).toBeLessThan(0.05);

    expect(contrastRatio("#000000", "rgba(0, 0, 0, 0.5)")).toBeNull();
    expect(contrastRatio("#ffffff", "rgba(0, 0, 0, 0.5)", "#000000")).toBeCloseTo(21, 6);

    const comp = compositeOver({ r: 255, g: 0, b: 0, a: 0.5 }, { r: 0, g: 0, b: 255, a: 1 });
    expect(comp.r).toBeCloseTo(127.5, 4);
    expect(comp.b).toBeCloseTo(127.5, 4);
    expect(comp.a).toBeCloseTo(1, 6);
    expect(relativeLuminance({ r: 0, g: 0, b: 0, a: 1 })).toBe(0);
    expect(relativeLuminance({ r: 255, g: 255, b: 255, a: 1 })).toBeCloseTo(1, 6);

    const picked = pickAccessibleTextColor("#1db4a3");
    expect(picked).not.toBeNull();
    expect(picked!.color).toBe("#0f172a");
    expect(picked!.ratio).toBeGreaterThanOrEqual(4.5);
    expect(picked!.meetsTarget).toBe(true);

    const onDark = pickAccessibleTextColor("#141923");
    expect(onDark!.color).toBe("#f8fafc");
    expect(onDark!.ratio).toBeGreaterThan(15);
  });

  it("S6.2c: resolves WCAG-compliant semantic UI colors across light, dark, and custom backgrounds, and renders non-color error badge", () => {
    const themes: ThemeInfo[] = [
      { mode: "light", textColor: "#222222", mutedColor: "#999999", gridColor: "#e5e7eb", accentColor: "#38bdf8", backgroundColor: "#ffffff", fontFamily: "sans-serif" },
      { mode: "dark", textColor: "#dcddde", mutedColor: "#666666", gridColor: "#2a2d36", accentColor: "#334155", backgroundColor: "#141923", fontFamily: "sans-serif" },
      { mode: "light", textColor: "#3b3228", mutedColor: "#8a7f72", gridColor: "#dcd3c6", accentColor: "#c29b61", backgroundColor: "#f4ecd8", fontFamily: "serif" },
    ];
    for (const theme of themes) {
      const ui = resolveUiSemanticColors(theme);
      expect(contrastRatio(ui.text, theme.backgroundColor)!).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(ui.muted, theme.backgroundColor)!).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(ui.warningText, theme.backgroundColor)!).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(ui.errorText, theme.backgroundColor)!).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(ui.borderStrong, theme.backgroundColor)!).toBeGreaterThanOrEqual(3.0);
      expect(contrastRatio(ui.focusRing, theme.backgroundColor)!).toBeGreaterThanOrEqual(3.0);
    }

    const { host } = createMockDom();
    applyUiSemanticTheme(host, themes[1]!);
    expect((host as unknown as { style: { getPropertyValue(k: string): string } }).style.getPropertyValue("--fv-focus-ring")).toMatch(/^#/);

    const card = renderErrorCard(host, new FastVizError("EXPR_SYNTAX", "Unexpected token"), "y: sin(");
    const badge = (card as unknown as { findAll(fn: (el: { classList: { contains(c: string): boolean }; textContent: string }) => boolean): Array<{ textContent: string }> })
      .findAll((el) => el.classList.contains("fastviz-error-badge"));
    expect(badge).toHaveLength(1);
    expect(badge[0]!.textContent).toBe("!");
  });

  it("S6.4a & S6.4b: ensures >= 3:1 contrast across all 5 presets x 2 themes, flags low-contrast explicit colors, and scales width/glow by series density", () => {
    for (const mode of ["light", "dark"] as const) {
      const bg = mode === "light" ? "#ffffff" : "#141923";
      const theme: ThemeInfo = {
        mode,
        textColor: mode === "light" ? "#222222" : "#dcddde",
        mutedColor: mode === "light" ? "#666666" : "#999999",
        gridColor: mode === "light" ? "#dddddd" : "#333333",
        accentColor: "#0ea5e9",
        backgroundColor: bg,
        fontFamily: "sans-serif",
      };
      for (const style of PLOT_STYLES) {
        const preset = getPlotStylePreset(style, theme);
        preset.curveColors.forEach((hex, idx) => {
          const ratio = contrastRatio(hex, bg);
          expect(ratio, `${mode} ${style} #${idx + 1} (${hex})`).not.toBeNull();
          expect(ratio!, `${mode} ${style} #${idx + 1} (${hex})`).toBeGreaterThanOrEqual(3.0);
        });

        // Density tiers (1-3, 4-8, 9-12): 9+ turns off persistent glow; academic never glows; dashed never glows
        const c3 = resolveCurveAppearance({ type: "function", y: "x" }, 0, 3, preset, theme);
        const c6 = resolveCurveAppearance({ type: "function", y: "x" }, 0, 6, preset, theme);
        const c9 = resolveCurveAppearance({ type: "function", y: "x" }, 0, 9, preset, theme);
        expect(c9.hasGlow).toBe(false);
        expect(c9.glowOpacity).toBe(0);
        expect(c3.strokeWidth).toBeGreaterThanOrEqual(c6.strokeWidth);
        expect(c6.strokeWidth).toBeGreaterThanOrEqual(c9.strokeWidth);
        if (style === "academic") {
          expect(c3.hasGlow).toBe(false);
          expect(c6.hasGlow).toBe(false);
        } else {
          expect(c3.hasGlow).toBe(true);
          expect(c3.glowOpacity).toBeGreaterThan(c6.glowOpacity);
        }

        // Dashed never gets continuous glow
        const dashedCurve = resolveCurveAppearance({ type: "function", y: "x", dashed: true }, 0, 2, preset, theme);
        expect(dashedCurve.hasGlow).toBe(false);
        // Explicit width & explicit low-contrast color preserved
        const custom = resolveCurveAppearance(
          { type: "function", y: "x", width: 4.5, color: mode === "light" ? "#e5e7eb" : "#1f2937" },
          0,
          9,
          preset,
          theme,
        );
        expect(custom.strokeWidth).toBe(4.5);
        expect(custom.color).toBe(mode === "light" ? "#e5e7eb" : "#1f2937");
        expect(custom.lowContrastColor).toBe(true);
      }
    }
  });
});
