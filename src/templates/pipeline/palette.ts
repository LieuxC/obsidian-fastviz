import type { PipelineData } from "./schema";

export const PLOT_PALETTE = [
  "#4C78A8", "#F58518", "#54A24B", "#E45756", "#72B7B2", "#B279A2", "#EECA3B", "#9D755D",
] as const;

export const DEFAULT_KIND_COLORS: Readonly<Record<string, string>> = {
  forward: "#4C78A8",
  backward: "#F58518",
  optimizer: "#54A24B",
  comm: "#B279A2",
};

export interface PipelinePalette {
  colorByKind: Map<string, string>;
  labelByKind: Map<string, string>;
}

export function createPipelinePalette(data: PipelineData): PipelinePalette {
  const colorByKind = new Map<string, string>();
  const labelByKind = new Map<string, string>();
  let fallbackIndex = 0;
  const fallbackColors = PLOT_PALETTE.filter((color) => !Object.values(DEFAULT_KIND_COLORS).includes(color));
  const kindNames = [...new Set(data.schedule.events.map((event) => event.kind))];

  for (const kind of kindNames) {
    const config = data.schedule.kinds?.[kind];
    const defaultColor = Object.hasOwn(DEFAULT_KIND_COLORS, kind) ? DEFAULT_KIND_COLORS[kind] : undefined;
    const color = config?.color ?? defaultColor
      ?? fallbackColors[fallbackIndex++ % fallbackColors.length]
      ?? PLOT_PALETTE[0];
    colorByKind.set(kind, color);
    labelByKind.set(kind, config?.label ?? kind);
  }
  return { colorByKind, labelByKind };
}

export function getPipelineTotalTime(data: PipelineData): number {
  return data.schedule.events.reduce((maximum, event) => Math.max(maximum, event.start + event.duration), 0);
}

export function getActiveEventIds(data: PipelineData, time: number): string[] {
  return data.schedule.events
    .filter((event) => event.start <= time && time < event.start + event.duration)
    .map((event) => event.id);
}

export function formatTime(value: number, timeUnit: PipelineData["schedule"]["timeUnit"]): string {
  const digits = Math.abs(value) >= 100 ? 0 : Math.abs(value) >= 10 ? 1 : 2;
  const fixed = value.toFixed(digits);
  const formatted = fixed.includes(".") ? fixed.replace(/0+$/, "").replace(/\.$/, "") : fixed;
  return `${formatted || "0"} ${timeUnit}`;
}

