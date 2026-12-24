import { formatAxisTicks } from "../core/math";
import {
  STYLE_DEFAULT_COLORMAP,
  type Colormap,
  type Curve2D,
  type Plot3DFinish,
  type Plot3DSpec,
  type PlotStyle,
  type Range,
  type ThemeInfo,
} from "../core/types";
import { colormapCssGradient } from "./colormap";
import { contrastRatio, parseCssColor } from "./theme";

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

export const PLOT_STYLE_SWATCHES: Readonly<Record<PlotStyle, string>> = {
  fresh: "#0ea5e9",
  ocean: "#0284c7",
  sunset: "#f43f5e",
  academic: "#0072b2",
  monochrome: "#64748b",
};

export const PLOT3D_FINISH_LABELS: Readonly<Record<Plot3DFinish, string>> = {
  standard: "标准",
  glass: "液态玻璃",
  jelly: "凝脂果冻",
  clay: "雕塑陶瓷",
  editorial: "科学插画",
  holo: "全息微光",
};

export const PLOT3D_FINISH_DESCRIPTIONS: Readonly<Record<Plot3DFinish, string>> = {
  standard: "经典 Phong 光照与柔和高光",
  glass: "零漫反射光学玻璃，摄影棚灯带反射与折射棱镜色散",
  jelly: "次表面透光凝胶，厚度加深显色与湿润水膜双高光",
  clay: "工作室 MatCap 哑光陶瓷与温润石膏质感",
  editorial: "Gooch 冷暖色调与轮廓墨线，永不发黑",
  holo: "深邃半透基底与边缘微光等高环",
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
    light: ["#e11d48", "#ea580c", "#9333ea", "#d97706", "#db2777", "#dc2626", "#7c3aed", "#92400e"],
    dark: ["#fb7185", "#fb923c", "#c084fc", "#fbbf24", "#f472b6", "#f87171", "#a78bfa", "#facc15"],
  },
  academic: {
    light: ["#0072B2", "#D55E00", "#009E73", "#CC79A7", "#996500", "#147da5", "#332288", "#882255"],
    dark: ["#56B4E9", "#f48c42", "#2dd4bf", "#e89ac7", "#F0E442", "#7cc6f2", "#8899ee", "#d46a9e"],
  },
  monochrome: {
    light: ["#0f172a", "#475569", "#0284c7", "#64748b", "#334155", "#0369a1", "#1e293b", "#303030"],
    dark: ["#f8fafc", "#94a3b8", "#38bdf8", "#cbd5e1", "#64748b", "#7dd3fc", "#e2e8f0", "#919191"],
  },
};

const STYLE_TUNING: Readonly<Record<PlotStyle, readonly [number, number, number, number, number, number, number, number, number]>> = {
  // [strokeW, glowLight, glowDark, contourLight, contourDark, floorLight, floorDark, shininess, specularHex]
  fresh: [2.35, 0.14, 0.22, 0.09, 0.12, 0.55, 0.42, 32, 0x2a3a44],
  ocean: [2.35, 0.14, 0.24, 0.09, 0.13, 0.55, 0.45, 38, 0x264057],
  sunset: [2.35, 0.14, 0.22, 0.08, 0.10, 0.52, 0.40, 28, 0x3d2838],
  academic: [2.0, 0, 0, 0, 0, 0.65, 0.50, 18, 0x181818],
  monochrome: [2.1, 0.06, 0.12, 0.13, 0.16, 0.50, 0.38, 22, 0x222222],
};

export function getPlotStylePreset(style: PlotStyle, theme: ThemeInfo): PlotStylePreset {
  const isDark = theme.mode === "dark";
  const palette = CURVE_PALETTES[style];
  const t = STYLE_TUNING[style];
  return {
    id: style,
    label: PLOT_STYLE_LABELS[style],
    shortLabel: PLOT_STYLE_SHORT_LABELS[style],
    colormap: STYLE_DEFAULT_COLORMAP[style],
    curveColors: isDark ? palette.dark : palette.light,
    curveStrokeWidth: t[0],
    curveGlowOpacity: isDark ? t[2] : t[1],
    contourOpacity: isDark ? t[4] : t[3],
    contourColor: isDark ? "#f8fafc" : "#0f172a",
    floorGridOpacity: isDark ? t[6] : t[5],
    shininess: t[7],
    specularColor: t[8],
  };
}

export interface SandboxPalette {
  style: PlotStyle;
  mode: "light" | "dark";
  accent: string;
  panel: string;
  border: string;
  surface: string;
  text: string;
  muted: string;
  grid: string;
  font: string;
  c1: string;
  c2: string;
  c3: string;
  c4: string;
  c5: string;
  c6: string;
}

const STYLE_ACCENTS: Readonly<Record<PlotStyle, { light: string; dark: string }>> = {
  fresh: { light: "#0ea5e9", dark: "#38bdf8" },
  ocean: { light: "#0284c7", dark: "#38bdf8" },
  sunset: { light: "#f43f5e", dark: "#fb7185" },
  academic: { light: "#0072b2", dark: "#56b4e9" },
  monochrome: { light: "#64748b", dark: "#94a3b8" },
};

function rgbToHex(rgb: readonly [number, number, number]): string {
  const channel = (n: number): string => Math.min(255, Math.max(0, Math.round(n))).toString(16).padStart(2, "0");
  return `#${channel(rgb[0])}${channel(rgb[1])}${channel(rgb[2])}`;
}

function blendColors(base: string, target: string, ratio: number, fallback: string): string {
  const a = parseCssColor(base);
  const b = parseCssColor(target);
  if (a === null || b === null) return fallback;
  return rgbToHex([
    a.r + (b.r - a.r) * ratio,
    a.g + (b.g - a.g) * ratio,
    a.b + (b.b - a.b) * ratio,
  ]);
}

export function getSandboxStylePalette(
  style: PlotStyle,
  theme: ThemeInfo,
  useThemeAccent = false,
): SandboxPalette {
  const isDark = theme.mode === "dark";
  const curvePalette = isDark ? CURVE_PALETTES[style].dark : CURVE_PALETTES[style].light;
  const accent = useThemeAccent
    ? theme.accentColor
    : (isDark ? STYLE_ACCENTS[style].dark : STYLE_ACCENTS[style].light);

  const panelFallback = isDark ? "#282c34" : "#f8fafc";
  const borderFallback = isDark ? "#3b4048" : "#e2e8f0";
  const panelTarget = isDark ? "#ffffff" : "#0f172a";
  const panel = blendColors(theme.backgroundColor, panelTarget, isDark ? 0.05 : 0.035, panelFallback);
  const border = blendColors(theme.gridColor, theme.backgroundColor, 0.15, borderFallback);

  return {
    style,
    mode: theme.mode,
    accent,
    panel,
    border,
    surface: theme.backgroundColor,
    text: theme.textColor,
    muted: theme.mutedColor,
    grid: theme.gridColor,
    font: theme.fontFamily,
    c1: curvePalette[0] ?? accent,
    c2: curvePalette[1] ?? "#10b981",
    c3: curvePalette[2] ?? "#f43f5e",
    c4: curvePalette[3] ?? "#f59e0b",
    c5: curvePalette[4] ?? "#8b5cf6",
    c6: curvePalette[5] ?? "#06b6d4",
  };
}

export interface ResolvedCurveAppearance {
  readonly seriesId: string;
  readonly originalIndex: number;
  readonly seriesCount: number;
  readonly color: string;
  readonly explicitColor: boolean;
  readonly lowContrastColor: boolean;
  readonly strokeWidth: number;
  readonly explicitWidth: boolean;
  readonly opacity: number;
  readonly explicitOpacity: boolean;
  readonly dashArray: string | null;
  readonly hasGlow: boolean;
  readonly glowWidth: number;
  readonly glowOpacity: number;
  readonly shortLabel: string;
  readonly fullLabel: string;
}

export const AUTO_REUSE_DASH_PATTERNS = ["9 4", "4 3", "9 3 2 3", "2 3"] as const;

export function formatCurveLabels(curve: Curve2D | undefined, originalIndex: number): { shortLabel: string; fullLabel: string } {
  if (curve === undefined) {
    const fallback = `#${originalIndex + 1}`;
    return { shortLabel: fallback, fullLabel: fallback };
  }
  if (curve.label !== undefined) {
    const full = curve.label;
    const short = full.length > 28 ? `${full.slice(0, 26)}…` : full;
    return { shortLabel: short, fullLabel: full };
  }
  if (curve.type === "function") {
    const full = `y = ${curve.y}`;
    const short = curve.y.length > 26 ? `y = ${curve.y.slice(0, 24)}…` : full;
    return { shortLabel: short, fullLabel: full };
  }
  if (curve.type === "polar") {
    const full = `r = ${curve.r}`;
    const short = curve.r.length > 26 ? `r = ${curve.r.slice(0, 24)}…` : full;
    return { shortLabel: short, fullLabel: full };
  }
  if (curve.type === "implicit") {
    const full = curve.expr.includes("=") ? curve.expr : `${curve.expr} = ${curve.iso ?? 0}`;
    const short = full.length > 28 ? `${full.slice(0, 26)}…` : full;
    return { shortLabel: short, fullLabel: full };
  }
  const full = `(${curve.x}, ${curve.y})`;
  const short = full.length > 28 ? `${full.slice(0, 26)}…` : full;
  return { shortLabel: short, fullLabel: full };
}

/**
 * Pure single source of truth for 2D curve visual identity (color, dash, width, opacity, glow, labels).
 * Always keys off originalIndex and pre-hide seriesCount so hiding sibling curves never shifts style.
 */
export function resolveCurveAppearance(
  curve: Curve2D | undefined,
  originalIndex: number,
  seriesCount: number,
  preset: PlotStylePreset,
  theme: ThemeInfo,
  options?: { grayscale?: boolean },
): ResolvedCurveAppearance {
  const paletteLen = Math.max(1, preset.curveColors.length);
  const explicitColor = curve?.color !== undefined;
  const color = curve?.color ?? preset.curveColors[originalIndex % paletteLen] ?? "#0284c7";
  const ratio = contrastRatio(color, theme.backgroundColor);
  const lowContrastColor = explicitColor && ratio !== null && ratio < 3.0;

  let dashArray: string | null = null;
  if (curve?.dashed === true) {
    dashArray = "6 4";
  } else if (curve?.dashed === false) {
    dashArray = null;
  } else if (options?.grayscale === true) {
    dashArray = originalIndex === 0 ? null : AUTO_REUSE_DASH_PATTERNS[(originalIndex - 1) % AUTO_REUSE_DASH_PATTERNS.length];
  } else if (originalIndex >= paletteLen) {
    dashArray = AUTO_REUSE_DASH_PATTERNS[(originalIndex - paletteLen) % AUTO_REUSE_DASH_PATTERNS.length];
  }

  const totalSeries = Math.max(seriesCount, originalIndex + 1);
  const explicitWidth = curve?.width !== undefined;
  const densityWidth = totalSeries <= 3
    ? Math.min(2.4, preset.curveStrokeWidth)
    : totalSeries <= 8
      ? Math.min(2.0, preset.curveStrokeWidth)
      : Math.min(1.85, preset.curveStrokeWidth);
  const strokeWidth = curve?.width ?? densityWidth;
  const explicitOpacity = curve?.opacity !== undefined;
  const opacity = curve?.opacity ?? 1;

  const isAcademic = preset.id === "academic";
  const isMono = preset.id === "monochrome";
  const baseGlow = isAcademic || preset.curveGlowOpacity <= 0
    ? 0
    : theme.mode === "dark"
      ? (isMono ? 0.06 : 0.12)
      : (isMono ? 0.04 : 0.08);
  const densityGlow = totalSeries <= 3
    ? baseGlow
    : totalSeries <= 8
      ? baseGlow * 0.5
      : 0;
  const hasGlow = densityGlow > 0 && dashArray === null;
  const glowWidth = strokeWidth * 2.0;
  const glowOpacity = hasGlow ? densityGlow * opacity : 0;
  const { shortLabel, fullLabel } = formatCurveLabels(curve, originalIndex);

  return {
    seriesId: `curve-${originalIndex}`,
    originalIndex,
    seriesCount: totalSeries,
    color,
    explicitColor,
    lowContrastColor,
    strokeWidth,
    explicitWidth,
    opacity,
    explicitOpacity,
    dashArray,
    hasGlow,
    glowWidth,
    glowOpacity,
    shortLabel,
    fullLabel,
  };
}

export interface ResolvedSurfaceAppearance {
  useColormap: boolean;
  solidHex: string;
  solidRgb: [number, number, number];
  opacity: number;
  wireframe: boolean;
  emphasizeBorder: boolean;
  legendColor: string;
  label: string;
}

export function hexToRgb01(hex: string): [number, number, number] {
  const cleaned = hex.trim().replace(/^#/, "");
  if (cleaned.length === 3) {
    const r = Number.parseInt(`${cleaned[0] ?? "0"}${cleaned[0] ?? "0"}`, 16);
    const g = Number.parseInt(`${cleaned[1] ?? "0"}${cleaned[1] ?? "0"}`, 16);
    const b = Number.parseInt(`${cleaned[2] ?? "0"}${cleaned[2] ?? "0"}`, 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return [r / 255, g / 255, b / 255];
    }
  } else if (cleaned.length === 6) {
    const r = Number.parseInt(cleaned.slice(0, 2), 16);
    const g = Number.parseInt(cleaned.slice(2, 4), 16);
    const b = Number.parseInt(cleaned.slice(4, 6), 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return [r / 255, g / 255, b / 255];
    }
  }
  return [0.055, 0.647, 0.914];
}

function defaultSurfaceLabel(spec: Plot3DSpec, index: number): string {
  const surface = spec.surfaces[index];
  if (surface === undefined) return `曲面 ${index + 1}`;
  if (surface.label !== undefined) return surface.label;
  if (surface.type === "explicit") {
    const expr = `z = ${surface.z}`;
    return expr.length > 24 ? `${expr.slice(0, 22)}…` : expr;
  }
  if (surface.type === "implicit") {
    const expr = surface.expr.includes("=")
      ? surface.expr
      : `${surface.expr} = ${surface.iso ?? 0}`;
    return expr.length > 24 ? `${expr.slice(0, 22)}…` : expr;
  }
  const zExpr = surface.z;
  const compact = `z = ${zExpr}`;
  return compact.length > 22 ? `参数面 ${index + 1}` : compact;
}

export function resolveSurfaceAppearance(
  spec: Plot3DSpec,
  index: number,
  preset: PlotStylePreset,
): ResolvedSurfaceAppearance {
  const surface = spec.surfaces[index];
  const multiSurface = spec.surfaces.length > 1;
  const explicitColor = surface?.color;
  const useColormap = explicitColor === "colormap"
    ? true
    : explicitColor !== undefined
      ? false
      : index === 0;
  const fallbackHex = preset.curveColors[index % preset.curveColors.length] ?? "#0ea5e9";
  const solidHex = explicitColor !== undefined && explicitColor !== "colormap"
    ? explicitColor
    : fallbackHex;
  const opacity = surface?.opacity !== undefined
    ? surface.opacity
    : index === 0
      ? (spec.opacity ?? (multiSurface ? 0.8 : 1))
      : 0.9;
  const wireframe = surface?.wireframe ?? spec.wireframe;
  const emphasizeBorder = surface?.type === "implicit" ? false : (!useColormap || (multiSurface && index > 0));
  const legendColor = useColormap ? (preset.curveColors[0] ?? "#0284c7") : solidHex;
  return {
    useColormap,
    solidHex,
    solidRgb: hexToRgb01(solidHex),
    opacity,
    wireframe,
    emphasizeBorder,
    legendColor,
    label: defaultSurfaceLabel(spec, index),
  };
}

export interface Plot3DColorbarState {
  readonly visible: boolean;
  readonly visibleColormapIndices: readonly number[];
  readonly minLabel: string;
  readonly maxLabel: string;
  readonly zeroFraction: number | null;
  readonly gradientCss: string;
  readonly ariaLabel: string;
}

export interface Plot3DLegendDescriptor {
  readonly index: number;
  readonly label: string;
  readonly hidden: boolean;
  readonly useColormap: boolean;
  readonly swatchKind: "gradient" | "solid";
  readonly swatchCss: string;
}

export function resolvePlot3DColorbarState(
  spec: Plot3DSpec,
  hiddenSurfaces: ReadonlySet<number>,
  zRange: Range,
  preset: PlotStylePreset,
  colormap: Colormap,
  locale: "zh" | "en" = "en",
): Plot3DColorbarState {
  const visibleColormapIndices: number[] = [];
  for (let i = 0; i < spec.surfaces.length; i += 1) {
    if (hiddenSurfaces.has(i)) continue;
    const visual = resolveSurfaceAppearance(spec, i, preset);
    if (visual.useColormap) visibleColormapIndices.push(i);
  }
  const span = zRange.max - zRange.min;
  const step = Number.isFinite(span) && span > 0 ? span / 4 : 1;
  const formatted = formatAxisTicks([zRange.min, zRange.max], step, { allowAxisFactor: false });
  const minLabel = formatted.labels[0] ?? "0";
  const maxLabel = formatted.labels[1] ?? "0";
  const zeroFraction = Number.isFinite(span) && span > 0 && zRange.min < 0 && zRange.max > 0
    ? (0 - zRange.min) / span
    : null;
  const gradientCss = colormapCssGradient(colormap, "to right");
  const ariaLabel = locale === "zh"
    ? `Z 高度色标：${minLabel} 至 ${maxLabel}`
    : `Z color scale: ${minLabel} to ${maxLabel}`;
  return {
    visible: visibleColormapIndices.length > 0,
    visibleColormapIndices,
    minLabel,
    maxLabel,
    zeroFraction,
    gradientCss,
    ariaLabel,
  };
}

export interface SurfaceAidInput {
  readonly finish: Plot3DFinish;
  readonly isMesh: boolean;
  readonly contourOpacity: number;
  readonly contours: boolean;
  readonly contoursExplicit: boolean;
  readonly wireframe: boolean;
  readonly wireframeExplicit: boolean;
  readonly surfaceWireframe?: boolean;
  readonly floorProjection: boolean;
}

export interface SurfaceAidDecision {
  readonly showWireframe: boolean;
  readonly showAmbientGrid: boolean;
  readonly showContours: boolean;
  readonly showHoloDecorRings: boolean;
  readonly showFloorProjection: boolean;
}

/**
 * Single source of truth for 3D surface auxiliary layers across Canvas, WebGL, and HUD.
 * Preserves legacy omitted-field decorations while strictly honoring explicit `false` opt-outs.
 */
export function resolveSurfaceAidLayers(input: SurfaceAidInput): SurfaceAidDecision {
  const showContours = input.contours;
  const hasSurfaceWire = input.surfaceWireframe !== undefined;
  const showWireframe = hasSurfaceWire ? input.surfaceWireframe === true : input.wireframe;
  const wireExplicitOff = (hasSurfaceWire && input.surfaceWireframe === false)
    || (!hasSurfaceWire && !input.wireframe && input.wireframeExplicit);
  const showAmbientGrid = !input.isMesh
    && input.finish === "standard"
    && !showContours
    && !showWireframe
    && !wireExplicitOff
    && input.contourOpacity > 0;
  const showHoloDecorRings = input.finish === "holo"
    && !showContours
    && !input.contoursExplicit;
  return {
    showWireframe,
    showAmbientGrid,
    showContours,
    showHoloDecorRings,
    showFloorProjection: input.floorProjection,
  };
}

/** Shared numerical data contour specification across Canvas 2D, WebGL surfaces, and floor projection. */
export const DATA_CONTOUR_DIVISIONS = 12;
export const DATA_CONTOUR_MAJOR_EVERY = 3;

export interface DataContourLevel {
  readonly k: number;
  readonly t: number;
  readonly z: number;
  readonly major: boolean;
}

/**
 * Generates shared interior numerical contour levels k = 1..(divisions-1), with major lines at k = 3, 6, 9.
 * Returns an empty array for constant or degenerate z domains (no ink blotches on flat planes).
 */
export function computeDataContourLevels(
  zRange: Range,
  divisions = DATA_CONTOUR_DIVISIONS,
  majorEvery = DATA_CONTOUR_MAJOR_EVERY,
): DataContourLevel[] {
  const span = zRange.max - zRange.min;
  if (!Number.isFinite(span) || !(span > 1e-12) || divisions < 2) return [];
  const levels: DataContourLevel[] = [];
  for (let k = 1; k < divisions; k += 1) {
    const t = k / divisions;
    levels.push({
      k,
      t,
      z: zRange.min + t * span,
      major: majorEvery > 0 && k % majorEvery === 0,
    });
  }
  return levels;
}

export type FloorProjectionReason =
  | "ok"
  | "no-surface"
  | "all-hidden"
  | "mesh-only"
  | "flat-surface"
  | "secondary-solid-only";

export interface SurfaceFloorEligibility {
  readonly eligible: boolean;
  readonly reason: FloorProjectionReason;
}

export interface Plot3DFloorProjectionState {
  readonly available: boolean;
  readonly reason: FloorProjectionReason;
  readonly eligibleIndices: readonly number[];
}

export function evaluateSurfaceFloorEligibility(
  surface: { kind?: "grid" | "mesh"; bounds: { z: Range }; indices?: Uint32Array } | undefined,
  index: number,
  useColormap: boolean,
  zRange: Range,
  hidden = false,
): SurfaceFloorEligibility {
  if (surface === undefined) return { eligible: false, reason: "no-surface" };
  if (hidden) return { eligible: false, reason: "all-hidden" };
  if (surface.kind === "mesh" && surface.indices !== undefined && surface.indices.length < 3) {
    return { eligible: false, reason: "mesh-only" };
  }
  if (index > 0 && !useColormap) return { eligible: false, reason: "secondary-solid-only" };
  const surfaceZSpan = surface.bounds.z.max - surface.bounds.z.min;
  const totalZSpan = Math.max(1e-6, zRange.max - zRange.min);
  if (!Number.isFinite(surfaceZSpan) || !(surfaceZSpan > totalZSpan * 1e-3)) {
    return { eligible: false, reason: "flat-surface" };
  }
  return { eligible: true, reason: "ok" };
}

export function evaluatePlot3DFloorProjectionState(
  spec: Plot3DSpec,
  surfaces: readonly { kind?: "grid" | "mesh"; bounds: { z: Range }; indices?: Uint32Array }[],
  hiddenSurfaces: ReadonlySet<number>,
  zRange: Range,
  preset: PlotStylePreset,
): Plot3DFloorProjectionState {
  if (spec.surfaces.length === 0 || surfaces.length === 0) {
    return { available: false, reason: "no-surface", eligibleIndices: [] };
  }
  const eligibleIndices: number[] = [];
  let visibleCount = 0;
  let sawMesh = false;
  let sawFlat = false;
  let sawSecondarySolid = false;

  for (let i = 0; i < surfaces.length; i += 1) {
    const hidden = hiddenSurfaces.has(i);
    if (!hidden) visibleCount += 1;
    const visual = resolveSurfaceAppearance(spec, i, preset);
    const res = evaluateSurfaceFloorEligibility(surfaces[i], i, visual.useColormap, zRange, hidden);
    if (res.eligible) {
      eligibleIndices.push(i);
    } else if (!hidden) {
      if (res.reason === "mesh-only") sawMesh = true;
      else if (res.reason === "flat-surface") sawFlat = true;
      else if (res.reason === "secondary-solid-only") sawSecondarySolid = true;
    }
  }

  if (eligibleIndices.length > 0) {
    return { available: true, reason: "ok", eligibleIndices };
  }
  if (visibleCount === 0) {
    return { available: false, reason: "all-hidden", eligibleIndices };
  }
  if (sawFlat) return { available: false, reason: "flat-surface", eligibleIndices };
  if (sawMesh) return { available: false, reason: "mesh-only", eligibleIndices };
  if (sawSecondarySolid) return { available: false, reason: "secondary-solid-only", eligibleIndices };
  return { available: false, reason: "no-surface", eligibleIndices };
}

export function getPlot3DLegendDescriptors(
  spec: Plot3DSpec,
  hiddenSurfaces: ReadonlySet<number>,
  preset: PlotStylePreset,
  colormap: Colormap,
): Plot3DLegendDescriptor[] {
  const gradientCss = colormapCssGradient(colormap, "to right");
  return spec.surfaces.map((_, index) => {
    const visual = resolveSurfaceAppearance(spec, index, preset);
    return {
      index,
      label: visual.label,
      hidden: hiddenSurfaces.has(index),
      useColormap: visual.useColormap,
      swatchKind: visual.useColormap ? "gradient" : "solid",
      swatchCss: visual.useColormap ? gradientCss : visual.solidHex,
    };
  });
}

