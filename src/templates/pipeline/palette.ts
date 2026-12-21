import { getUiStrings } from "../../core/i18n";
import type { PipelineData, PipelineScheduleDiagnostics } from "./schema";

export const PLOT_PALETTE = [
  "#4C78A8", "#F58518", "#54A24B", "#E45756", "#72B7B2", "#B279A2", "#EECA3B", "#9D755D",
] as const;

export const DEFAULT_KIND_COLORS: Readonly<Record<string, string>> = {
  forward: "#4C78A8",
  backward: "#F58518",
  optimizer: "#54A24B",
  comm: "#B279A2",
};

const DEFAULT_KIND_ABBRS: Readonly<Record<string, string>> = {
  forward: "F",
  backward: "B",
  optimizer: "O",
  comm: "C",
};

export interface PipelinePalette {
  colorByKind: Map<string, string>;
  labelByKind: Map<string, string>;
  abbrByKind: Map<string, string>;
}

function makeKindAbbr(kind: string, label: string, used: Set<string>): string {
  const preset = Object.hasOwn(DEFAULT_KIND_ABBRS, kind) ? DEFAULT_KIND_ABBRS[kind] : undefined;
  const source = (label.trim() || kind.trim()).replace(/[^A-Za-z0-9\u4e00-\u9fff]+/g, "");
  let candidate = preset ?? (source.slice(0, 1).toUpperCase() || "E");
  if (!used.has(candidate)) {
    used.add(candidate);
    return candidate;
  }
  if (source.length >= 2) {
    candidate = source.slice(0, 2).toUpperCase();
    if (!used.has(candidate)) {
      used.add(candidate);
      return candidate;
    }
  }
  let suffix = 2;
  while (used.has(`${candidate.slice(0, 1)}${suffix}`)) suffix += 1;
  const unique = `${candidate.slice(0, 1)}${suffix}`;
  used.add(unique);
  return unique;
}

export function createPipelinePalette(data: PipelineData): PipelinePalette {
  const colorByKind = new Map<string, string>();
  const labelByKind = new Map<string, string>();
  const abbrByKind = new Map<string, string>();
  const usedAbbrs = new Set<string>();
  let fallbackIndex = 0;
  const fallbackColors = PLOT_PALETTE.filter((color) => !Object.values(DEFAULT_KIND_COLORS).includes(color));
  const kindNames = [...new Set(data.schedule.events.map((event) => event.kind))];

  for (const kind of kindNames) {
    const config = data.schedule.kinds?.[kind];
    const defaultColor = Object.hasOwn(DEFAULT_KIND_COLORS, kind) ? DEFAULT_KIND_COLORS[kind] : undefined;
    const color = config?.color ?? defaultColor
      ?? fallbackColors[fallbackIndex++ % fallbackColors.length]
      ?? PLOT_PALETTE[0];
    const label = config?.label ?? kind;
    colorByKind.set(kind, color);
    labelByKind.set(kind, label);
    abbrByKind.set(kind, makeKindAbbr(kind, label, usedAbbrs));
  }
  return { colorByKind, labelByKind, abbrByKind };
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

export interface PipelineConflictIndex {
  eventIds: Set<string>;
  edgeKeys: Set<string>;
  reasonByEvent: Map<string, string>;
}

export function indexPipelineConflicts(diagnostics?: PipelineScheduleDiagnostics): PipelineConflictIndex {
  const eventIds = new Set<string>();
  const edgeKeys = new Set<string>();
  const reasonByEvent = new Map<string, string>();
  if (diagnostics === undefined) return { eventIds, edgeKeys, reasonByEvent };
  const s = getUiStrings().pipelineDiagnostics;
  const fmt = (n: number): string => Number(n.toPrecision(12)).toString();
  for (const v of diagnostics.timingViolations) {
    eventIds.add(v.eventId);
    eventIds.add(v.dependencyId);
    edgeKeys.add(`${v.dependencyId}->${v.eventId}`);
    reasonByEvent.set(v.eventId, s.timingIssue(v.eventId, v.dependencyId, fmt(v.predecessorEnd), fmt(v.successorStart), fmt(v.overlapAmount), v.timeUnit, v.path));
  }
  for (const c of diagnostics.cycles) {
    const msg = s.cycleIssue(c.cycleIds, c.paths);
    for (let i = 0; i < c.cycleIds.length; i += 1) {
      const id = c.cycleIds[i];
      if (id !== undefined) {
        eventIds.add(id);
        if (!reasonByEvent.has(id)) reasonByEvent.set(id, msg);
      }
      const next = c.cycleIds[i + 1];
      if (id !== undefined && next !== undefined) edgeKeys.add(`${next}->${id}`);
    }
  }
  return { eventIds, edgeKeys, reasonByEvent };
}

