import { FastVizError } from "../core/errors";
import type { Colormap } from "../core/types";

const VIRIDIS = ["#440154", "#472d7b", "#3b528b", "#2c728e", "#21918c", "#28ae80", "#5ec962", "#addc30", "#fde725"];
const COOLWARM = ["#3b4cc0", "#6788ee", "#9abbff", "#c9d7f0", "#edd1c2", "#f7a889", "#e26952", "#b40426"];

function parseStops(colors: string[]): Float32Array[] {
  return colors.map((color) => new Float32Array([
    Number.parseInt(color.slice(1, 3), 16) / 255,
    Number.parseInt(color.slice(3, 5), 16) / 255,
    Number.parseInt(color.slice(5, 7), 16) / 255,
  ]));
}

const COLOR_TABLES: Record<Colormap, Float32Array[]> = {
  viridis: parseStops(VIRIDIS),
  coolwarm: parseStops(COOLWARM),
};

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
