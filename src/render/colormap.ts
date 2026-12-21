import { FastVizError } from "../core/errors";
import type { Colormap, Range } from "../core/types";

const FRESH = ["#1e40af", "#0284c7", "#0d9488", "#2dd4bf", "#86efac", "#fef08a"];
const OCEAN = ["#0f172a", "#1e3a8a", "#0369a1", "#06b6d4", "#5eead4", "#e0f2fe"];
const SUNSET = ["#3b0764", "#7e22ce", "#be185d", "#f43f5e", "#fb923c", "#fde047"];
const VIRIDIS = ["#440154", "#472d7b", "#3b528b", "#2c728e", "#21918c", "#28ae80", "#5ec962", "#addc30", "#fde725"];
const COOLWARM = ["#3b4cc0", "#6788ee", "#9abbff", "#c9d7f0", "#edd1c2", "#f7a889", "#e26952", "#b40426"];
const PLASMA = ["#0d0887", "#46039f", "#7201a8", "#9c179e", "#bd3786", "#d8576b", "#ed7953", "#fb9f3a", "#fdca26", "#f0f921"];
const INK = ["#1e293b", "#334155", "#475569", "#64748b", "#94a3b8", "#cbd5e1", "#f1f5f9"];

const RAW_STOPS: Readonly<Record<Colormap, readonly string[]>> = {
  fresh: FRESH,
  ocean: OCEAN,
  sunset: SUNSET,
  viridis: VIRIDIS,
  coolwarm: COOLWARM,
  plasma: PLASMA,
  ink: INK,
};

function parseStops(colors: readonly string[]): Float32Array[] {
  return colors.map((color) => new Float32Array([
    Number.parseInt(color.slice(1, 3), 16) / 255,
    Number.parseInt(color.slice(3, 5), 16) / 255,
    Number.parseInt(color.slice(5, 7), 16) / 255,
  ]));
}

const COLOR_TABLES: Record<Colormap, Float32Array[]> = {
  fresh: parseStops(FRESH),
  ocean: parseStops(OCEAN),
  sunset: parseStops(SUNSET),
  viridis: parseStops(VIRIDIS),
  coolwarm: parseStops(COOLWARM),
  plasma: parseStops(PLASMA),
  ink: parseStops(INK),
};

export function colormapCssGradient(name: Colormap, direction = "to right"): string {
  const stops = Object.hasOwn(RAW_STOPS, name) ? RAW_STOPS[name] : FRESH;
  return `linear-gradient(${direction}, ${stops.join(", ")})`;
}

export function sampleColormap(name: Colormap, t: number, out: Float32Array, offset: number): void {
  if (!Object.hasOwn(COLOR_TABLES, name)) {
    throw new FastVizError("CONFIG_INVALID", `未知色带“${String(name)}”。`);
  }
  if (!Number.isFinite(t)) {
    throw new FastVizError("CONFIG_INVALID", "色带采样位置必须是有限数。");
  }
  if (!Number.isInteger(offset) || offset < 0 || offset + 2 >= out.length) {
    throw new FastVizError("CONFIG_INVALID", "色带输出缓冲区空间不足或偏移无效。");
  }

  const stops = COLOR_TABLES[name];
  const position = Math.min(1, Math.max(0, t)) * (stops.length - 1);
  const lower = Math.floor(position);
  const upper = Math.min(lower + 1, stops.length - 1);
  const amount = position - lower;
  const lowColor = stops[lower];
  const highColor = stops[upper];
  if (lowColor === undefined || highColor === undefined) {
    throw new FastVizError("INTERNAL", "色带色标缺失。");
  }

  out[offset] = (lowColor[0] ?? 0) + ((highColor[0] ?? 0) - (lowColor[0] ?? 0)) * amount;
  out[offset + 1] = (lowColor[1] ?? 0) + ((highColor[1] ?? 0) - (lowColor[1] ?? 0)) * amount;
  out[offset + 2] = (lowColor[2] ?? 0) + ((highColor[2] ?? 0) - (lowColor[2] ?? 0)) * amount;
}

/** Unified mapping from raw z value to normalized height t ∈ [0, 1], with safe handling for constant/degenerate z domains. */
export function normalizeZToT(z: number, zRange: Range): number {
  if (!Number.isFinite(z) || !Number.isFinite(zRange.min) || !Number.isFinite(zRange.max)) return 0.5;
  const span = zRange.max - zRange.min;
  if (!(span > 1e-12) || !Number.isFinite(span)) return 0.5;
  const t = (z - zRange.min) / span;
  return t <= 0 ? 0 : t >= 1 ? 1 : t;
}

/** IEC 61966-2-1 exact sRGB [0, 1] to Linear-sRGB [0, 1] transfer. */
export function srgbChannelToLinear(c: number): number {
  const clamped = c <= 0 ? 0 : c >= 1 ? 1 : c;
  return clamped <= 0.04045 ? clamped / 12.92 : Math.pow((clamped + 0.055) / 1.055, 2.4);
}

/** IEC 61966-2-1 exact Linear-sRGB [0, 1] to sRGB [0, 1] transfer. */
export function linearChannelToSrgb(c: number): number {
  const clamped = c <= 0 ? 0 : c >= 1 ? 1 : c;
  return clamped <= 0.0031308 ? clamped * 12.92 : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
}
