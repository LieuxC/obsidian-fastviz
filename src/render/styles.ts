import { STYLE_DEFAULT_COLORMAP, type Colormap, type PlotStyle, type ThemeInfo } from "../core/types";

export interface PlotStylePreset {
  readonly id: PlotStyle;
  readonly label: string;
  readonly shortLabel: string;
  readonly colormap: Colormap;
  readonly curveColors: readonly string[];
  readonly curveStrokeWidth: number;
  readonly curveGlowOpacity: number;
  readonly contourOpacity: number;
  readonly contourColor: string;
  readonly floorGridOpacity: number;
  readonly shininess: number;
  readonly specularColor: number;
}

export const PLOT_STYLE_LABELS: Readonly<Record<PlotStyle, string>> = {
  fresh: "清新薄荷",
  ocean: "蔚蓝深海",
  sunset: "暖霞柔光",
  academic: "经典学术",
  monochrome: "极简墨韵",
};

export const PLOT_STYLE_SHORT_LABELS: Readonly<Record<PlotStyle, string>> = {
  fresh: "清新",
  ocean: "蔚蓝",
  sunset: "暖霞",
  academic: "学术",
  monochrome: "极简",
};

const CURVE_PALETTES: Readonly<Record<PlotStyle, { light: readonly string[]; dark: readonly string[] }>> = {
  fresh: {
    light: ["#0284c7", "#059669", "#e11d48", "#d97706", "#7c3aed", "#0891b2", "#db2777", "#65a30d"],
    dark: ["#38bdf8", "#34d399", "#fb7185", "#fbbf24", "#a78bfa", "#22d3ee", "#f472b6", "#a3e635"],
  },
  ocean: {
    light: ["#0369a1", "#0d9488", "#4338ca", "#0284c7", "#0f766e", "#6366f1", "#2563eb", "#0891b2"],
    dark: ["#38bdf8", "#2dd4bf", "#818cf8", "#60a5fa", "#5eead4", "#a5b4fc", "#7dd3fc", "#67e8f9"],
  },
  sunset: {
    light: ["#e11d48", "#ea580c", "#9333ea", "#d97706", "#db2777", "#dc2626", "#7c3aed", "#ca8a04"],
    dark: ["#fb7185", "#fb923c", "#c084fc", "#fbbf24", "#f472b6", "#f87171", "#a78bfa", "#facc15"],
  },
  academic: {
    light: ["#0072B2", "#D55E00", "#009E73", "#CC79A7", "#E69F00", "#56B4E9", "#332288", "#882255"],
    dark: ["#56B4E9", "#f48c42", "#2dd4bf", "#e89ac7", "#F0E442", "#7cc6f2", "#8899ee", "#d46a9e"],
  },
  monochrome: {
    light: ["#0f172a", "#475569", "#0284c7", "#64748b", "#334155", "#0369a1", "#1e293b", "#94a3b8"],
    dark: ["#f8fafc", "#94a3b8", "#38bdf8", "#cbd5e1", "#64748b", "#7dd3fc", "#e2e8f0", "#475569"],
  },
};

export function getPlotStylePreset(style: PlotStyle, theme: ThemeInfo): PlotStylePreset {
  const isDark = theme.mode === "dark";
  const palette = CURVE_PALETTES[style];
  const contourColor = isDark ? "#f8fafc" : "#0f172a";

  switch (style) {
    case "fresh":
      return {
        id: style,
        label: PLOT_STYLE_LABELS[style],
        shortLabel: PLOT_STYLE_SHORT_LABELS[style],
        colormap: STYLE_DEFAULT_COLORMAP[style],
        curveColors: isDark ? palette.dark : palette.light,
        curveStrokeWidth: 2.35,
        curveGlowOpacity: isDark ? 0.22 : 0.14,
        contourOpacity: isDark ? 0.12 : 0.09,
        contourColor,
        floorGridOpacity: isDark ? 0.42 : 0.55,
        shininess: 32,
        specularColor: 0x2a3a44,
      };
    case "ocean":
      return {
        id: style,
        label: PLOT_STYLE_LABELS[style],
        shortLabel: PLOT_STYLE_SHORT_LABELS[style],
        colormap: STYLE_DEFAULT_COLORMAP[style],
        curveColors: isDark ? palette.dark : palette.light,
        curveStrokeWidth: 2.35,
        curveGlowOpacity: isDark ? 0.24 : 0.14,
        contourOpacity: isDark ? 0.13 : 0.09,
        contourColor,
        floorGridOpacity: isDark ? 0.45 : 0.55,
        shininess: 38,
        specularColor: 0x264057,
      };
    case "sunset":
      return {
        id: style,
        label: PLOT_STYLE_LABELS[style],
        shortLabel: PLOT_STYLE_SHORT_LABELS[style],
        colormap: STYLE_DEFAULT_COLORMAP[style],
        curveColors: isDark ? palette.dark : palette.light,
        curveStrokeWidth: 2.35,
        curveGlowOpacity: isDark ? 0.22 : 0.14,
        contourOpacity: isDark ? 0.10 : 0.08,
        contourColor,
        floorGridOpacity: isDark ? 0.40 : 0.52,
        shininess: 28,
        specularColor: 0x3d2838,
      };
    case "academic":
      return {
        id: style,
        label: PLOT_STYLE_LABELS[style],
        shortLabel: PLOT_STYLE_SHORT_LABELS[style],
        colormap: STYLE_DEFAULT_COLORMAP[style],
        curveColors: isDark ? palette.dark : palette.light,
        curveStrokeWidth: 2.0,
        curveGlowOpacity: 0,
        contourOpacity: 0,
        contourColor,
        floorGridOpacity: isDark ? 0.50 : 0.65,
        shininess: 18,
        specularColor: 0x181818,
      };
    case "monochrome":
      return {
        id: style,
        label: PLOT_STYLE_LABELS[style],
        shortLabel: PLOT_STYLE_SHORT_LABELS[style],
        colormap: STYLE_DEFAULT_COLORMAP[style],
        curveColors: isDark ? palette.dark : palette.light,
        curveStrokeWidth: 2.1,
        curveGlowOpacity: isDark ? 0.12 : 0.06,
        contourOpacity: isDark ? 0.16 : 0.13,
        contourColor,
        floorGridOpacity: isDark ? 0.38 : 0.50,
        shininess: 22,
        specularColor: 0x222222,
      };
  }
}

