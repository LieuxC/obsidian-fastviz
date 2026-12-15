import { FastVizError } from "../errors";

export const NAMED_COLORS: Readonly<Record<string, string>> = {
  sky: "#0ea5e9",
  blue: "#2563eb",
  teal: "#0d9488",
  emerald: "#10b981",
  green: "#16a34a",
  amber: "#f59e0b",
  orange: "#ea580c",
  rose: "#f43f5e",
  red: "#dc2626",
  violet: "#8b5cf6",
  indigo: "#6366f1",
  slate: "#64748b",
};

export function parseColor(value: unknown, label: string, allowColormap = false): string {
  if (typeof value !== "string") {
    throw new FastVizError("CONFIG_INVALID", `${label}必须是颜色字符串。`);
  }
  const trimmed = value.trim().toLowerCase();
  if (trimmed === "colormap") {
    if (allowColormap) return "colormap";
    throw new FastVizError("CONFIG_INVALID", `${label}不支持 colormap。`);
  }
  if (Object.hasOwn(NAMED_COLORS, trimmed)) {
    return NAMED_COLORS[trimmed] ?? "#0ea5e9";
  }
  if (/^#[0-9a-f]{6}$/.test(trimmed)) return trimmed;
  if (/^#[0-9a-f]{3}$/.test(trimmed)) {
    const r = trimmed[1] ?? "0";
    const g = trimmed[2] ?? "0";
    const b = trimmed[3] ?? "0";
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  const suffix = allowColormap ? "、colormap" : "";
  throw new FastVizError(
    "CONFIG_INVALID",
    `${label}只支持 #RGB、#RRGGBB${suffix}或内置色名（${Object.keys(NAMED_COLORS).join("、")}）。`,
  );
}
