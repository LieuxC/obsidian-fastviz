import { describe, expect, it } from "vitest";
import type { PlotStyle, ThemeInfo } from "../../src/core/types";
import { getPlotStylePreset, resolveCurveAppearance } from "../../src/render/styles";
import { contrastRatio } from "../../src/render/theme";

/**
 * S6.4c conditional experiment: compares retained S6.4a defaults against the full
 * VISUAL.md candidate palettes & grayscale print palette WITHOUT modifying product defaults.
 */
const FULL_CANDIDATE_PALETTES = {
  freshLight: ["#0369a1", "#047857", "#be123c", "#b45309", "#6d28d9", "#0e7490", "#be185d", "#4d7c0f"],
  oceanLight: ["#075985", "#0f766e", "#4338ca", "#0369a1", "#115e59", "#5145b7", "#1d4ed8", "#0e7490"],
  sunsetLight: ["#be123c", "#c2410c", "#7e22ce", "#a16207", "#be185d", "#b91c1c", "#6d28d9", "#92400e"],
  academicLight: ["#0072b2", "#b84e00", "#007d60", "#a64f80", "#996500", "#147da5", "#332288", "#882255"],
  grayscaleLight: ["#111827", "#52525b", "#27272a", "#65656d", "#404040", "#18181b", "#525252", "#303030"],
  grayscaleDark: ["#fafafa", "#b5b5b5", "#e5e5e5", "#a1a1aa", "#d4d4d4", "#f4f4f5", "#c4c4c4", "#919191"],
} as const;

const LIGHT_THEME: ThemeInfo = {
  mode: "light",
  textColor: "#222222",
  mutedColor: "#666666",
  gridColor: "#dddddd",
  accentColor: "#0ea5e9",
  backgroundColor: "#ffffff",
  fontFamily: "sans-serif",
};

const DARK_THEME: ThemeInfo = {
  mode: "dark",
  textColor: "#dcddde",
  mutedColor: "#999999",
  gridColor: "#333333",
  accentColor: "#38bdf8",
  backgroundColor: "#141923",
  fontFamily: "sans-serif",
};

describe("S6.4c conditional full-palette & grayscale print comparison", () => {
  it("verifies candidate minimum contrast ratios match VISUAL.md reference numbers and exceed retained defaults", () => {
    const checkMin = (colors: readonly string[], bg: string): number =>
      Math.min(...colors.map((c) => contrastRatio(c, bg)!));

    expect(checkMin(FULL_CANDIDATE_PALETTES.freshLight, "#ffffff")).toBeCloseTo(4.99, 1);
    expect(checkMin(FULL_CANDIDATE_PALETTES.oceanLight, "#ffffff")).toBeCloseTo(5.36, 1);
    expect(checkMin(FULL_CANDIDATE_PALETTES.sunsetLight, "#ffffff")).toBeCloseTo(4.92, 1);
    expect(checkMin(FULL_CANDIDATE_PALETTES.academicLight, "#ffffff")).toBeCloseTo(4.66, 1);
    expect(checkMin(FULL_CANDIDATE_PALETTES.grayscaleLight, "#ffffff")).toBeCloseTo(5.78, 1);
    expect(checkMin(FULL_CANDIDATE_PALETTES.grayscaleDark, "#141923")).toBeCloseTo(5.58, 1);

    // Confirm retained product defaults stay untouched (S6.4a minimal targeted fix)
    const pairs: Array<[PlotStyle, readonly string[]]> = [
      ["fresh", FULL_CANDIDATE_PALETTES.freshLight],
      ["ocean", FULL_CANDIDATE_PALETTES.oceanLight],
      ["sunset", FULL_CANDIDATE_PALETTES.sunsetLight],
      ["academic", FULL_CANDIDATE_PALETTES.academicLight],
    ];
    for (const [style, candidate] of pairs) {
      const retained = getPlotStylePreset(style, LIGHT_THEME).curveColors;
      expect(checkMin(retained, "#ffffff")).toBeGreaterThanOrEqual(3.0);
      expect(checkMin(candidate, "#ffffff")).toBeGreaterThan(checkMin(retained, "#ffffff"));
    }
  });

  it("distinguishes curves #1, #5, #9 in grayscale print mode via dash patterns + series IDs without overriding explicit user color", () => {
    const basePreset = {
      ...getPlotStylePreset("monochrome", LIGHT_THEME),
      curveColors: FULL_CANDIDATE_PALETTES.grayscaleLight,
    };

    // 1, 3, 9, 12 curves: verify #1 (idx 0), #5 (idx 4), #9 (idx 8) in grayscale mode
    const c1 = resolveCurveAppearance({ type: "function", y: "sin(x)" }, 0, 9, basePreset, LIGHT_THEME, { grayscale: true });
    const c5 = resolveCurveAppearance({ type: "function", y: "-sin(x)" }, 4, 9, basePreset, LIGHT_THEME, { grayscale: true });
    const c9 = resolveCurveAppearance({ type: "function", y: "0.65*x" }, 8, 9, basePreset, LIGHT_THEME, { grayscale: true });

    expect(c1.seriesId).toBe("curve-0");
    expect(c5.seriesId).toBe("curve-4");
    expect(c9.seriesId).toBe("curve-8");
    // #1 solid, #5 dashed ("2 3"), #9 dashed ("2 3") vs #1 solid; distinct appearance from #1
    expect(c1.dashArray).toBeNull();
    expect(c5.dashArray).not.toBeNull();
    expect(c9.dashArray).not.toBeNull();
    expect(c5.color).not.toBe(c1.color);
    expect(c9.color).toBe(c1.color); // wraps palette index 0 -> differentiated by dashArray!
    expect(c9.dashArray).not.toBe(c1.dashArray);

    // Explicit user color is NEVER overwritten even in grayscale candidate evaluation
    const explicit = resolveCurveAppearance(
      { type: "function", y: "x", color: "#ff00aa", dashed: false },
      8,
      12,
      basePreset,
      DARK_THEME,
      { grayscale: true },
    );
    expect(explicit.color).toBe("#ff00aa");
    expect(explicit.dashArray).toBeNull();
  });
});
