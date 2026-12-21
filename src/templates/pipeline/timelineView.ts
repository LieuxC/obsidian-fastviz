import { getUiStrings } from "../../core/i18n";
import { formatTick, niceTicks } from "../../core/math";
import { ResourceBag } from "../../core/runtime/resourceBag";
import type { FrameScheduler } from "../../core/runtime/frameScheduler";
import type { ThemeInfo, ThemeSource } from "../../core/types";
import type { Diagnostics } from "../../core/runtime/diagnostics";
import type { Store } from "../../core/state/store";
import { applyCssProps } from "../../render/svg/svgUtil";
import type { PipelineData, PipelineEvent, PipelineScheduleDiagnostics, PipelineState } from "./schema";
import { createPipelinePalette, formatTime, indexPipelineConflicts, type PipelineConflictIndex } from "./palette";

interface TimelineViewOptions {
  host: HTMLElement;
  data: PipelineData;
  totalTime: number;
  store: Store<PipelineState>;
  scheduler: FrameScheduler;
  theme: ThemeSource;
  diagnostics: Diagnostics;
  scheduleDiagnostics?: PipelineScheduleDiagnostics;
  pause(): void;
  seek(time: number): void;
}

interface CanvasSize {
  width: number;
  height: number;
  dpr: number;
}

interface Hit {
  event: PipelineEvent;
}

const LEFT = 82;
const RIGHT = 12;
const TOP = 8;
const LANE_HEIGHT = 26;
const LANE_GAP = 6;
const AXIS_HEIGHT = 24;
const MIN_HIT_PX = 10;
const CONFLICT_COLOR = "#dc2626";

function ownerResizeObserver(win: Window): typeof ResizeObserver | null {
  return (win as Window & { ResizeObserver?: typeof ResizeObserver }).ResizeObserver ?? null;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  ctx.beginPath();
  if (typeof ctx.roundRect === "function") {
    ctx.roundRect(x, y, width, height, r);
  } else {
    ctx.rect(x, y, width, height);
  }
}

export class TimelineView {
  private readonly resources: ResourceBag;
  private readonly wrapper: HTMLDivElement;
  private readonly baseCanvas: HTMLCanvasElement;
  private readonly overlayCanvas: HTMLCanvasElement;
  private readonly tooltip: HTMLDivElement;
  private readonly dependencyButton: HTMLButtonElement;
  private readonly data: PipelineData;
  private readonly eventsByStage: PipelineEvent[][];
  private readonly eventById = new Map<string, PipelineEvent>();
  private readonly palette: ReturnType<typeof createPipelinePalette>;
  private readonly conflicts: PipelineConflictIndex;
  private state: PipelineState;
  private themeInfo: ThemeInfo;
  private size: CanvasSize = { width: 0, height: 0, dpr: 1 };
  private viewStart = 0;
  private viewEnd: number;
  private dependencyLines = false;
  private zoomEnabled = false;
  private baseDirty = true;
  private overlayDirty = true;
  private dragging: { pointerId: number; startX: number; moved: boolean; startRange: [number, number] } | null = null;
  private disposed = false;

  constructor(private readonly options: TimelineViewOptions) {
    this.data = options.data;
    this.state = options.store.get();
    this.themeInfo = options.theme.current;
    this.viewEnd = Math.max(options.totalTime, Number.EPSILON);
    this.palette = createPipelinePalette(options.data);
    this.eventsByStage = Array.from({ length: options.data.topology.stages }, () => []);
    for (const event of options.data.schedule.events) {
      this.eventsByStage[event.stage - 1]?.push(event);
      this.eventById.set(event.id, event);
    }
    for (const stageEvents of this.eventsByStage) stageEvents.sort((left, right) => left.start - right.start);
    this.conflicts = indexPipelineConflicts(options.scheduleDiagnostics);
    this.resources = new ResourceBag(options.diagnostics);

    const ui = getUiStrings().pipeline;
    const doc = options.host.ownerDocument;
    options.host.replaceChildren();
    const root = options.host.createDiv({ cls: "fastviz-pipeline-timeline" });
    const header = root.createDiv({ cls: "fastviz-pipeline-timeline-header" });

    const headerMeta = header.createDiv({ cls: "fastviz-pipeline-header-left" });
    headerMeta.createSpan({ cls: "fastviz-pipeline-section-label", text: ui.timelineTitle });

    const kindLegend = headerMeta.createDiv({ cls: "fastviz-pipeline-kind-legend" });
    for (const [kind, color] of this.palette.colorByKind) {
      const chip = kindLegend.createSpan({ cls: "fastviz-pipeline-kind-chip" });
      const dot = chip.createSpan({ cls: "fastviz-legend-dot fastviz-pipeline-kind-dot" });
      applyCssProps(dot, { "--fv-swatch-color": color });
      chip.createSpan({ cls: "fastviz-pipeline-kind-abbr", text: this.palette.abbrByKind.get(kind) ?? kind.slice(0, 1).toUpperCase() });
      chip.createSpan({ text: this.palette.labelByKind.get(kind) ?? kind });
    }

    const dependencyButton = header.createEl("button", {
      cls: "fastviz-tool-button fastviz-pipeline-dependency-toggle",
      text: ui.depLinesOff,
      attr: { type: "button", "aria-pressed": "false" },
    });
    this.dependencyButton = dependencyButton;

    const wrapper = root.createDiv({ cls: "fastviz-pipeline-timeline-canvas-wrap" });
    const base = wrapper.createEl("canvas", {
      cls: "fastviz-pipeline-timeline-base",
      attr: { "aria-hidden": "true" },
    });
    const overlay = wrapper.createEl("canvas", {
      cls: "fastviz-pipeline-timeline-overlay",
      attr: {
        role: "img",
        "aria-label": ui.timelineAria,
      },
    });
    const tooltip = wrapper.createDiv({ cls: "fastviz-pipeline-tooltip" });
    tooltip.hidden = true;
    this.wrapper = wrapper;
    this.baseCanvas = base;
    this.overlayCanvas = overlay;
    this.tooltip = tooltip;

    this.registerEvents();
    this.resources.add(options.store.subscribe((state, previous) => {
      this.state = state;
      if (state.focus !== previous.focus) this.baseDirty = true;
      if (state.time !== previous.time || state.selectedEventId !== previous.selectedEventId || state.hoverEventId !== previous.hoverEventId) this.overlayDirty = true;
      if (this.baseDirty || this.overlayDirty) options.scheduler.request(this);
    }));
    this.resources.add(options.theme.subscribe((theme) => {
      this.themeInfo = theme;
      this.baseDirty = true;
      this.overlayDirty = true;
      options.scheduler.request(this);
    }));
    const win = doc.defaultView;
    if (win !== null) {
      const Observer = ownerResizeObserver(win);
      if (Observer !== null) {
        const observer = new Observer(() => this.resize());
        observer.observe(options.host);
        this.resources.observe(observer);
      }
    }
    this.resize();
  }

  renderFrame(): void {
    if (this.disposed) return;
    if (this.baseDirty) {
      this.baseDirty = false;
      this.drawBase();
    }
    if (this.overlayDirty) {
      this.overlayDirty = false;
      this.drawOverlay();
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.options.scheduler.cancel(this);
    this.resources.dispose();
    this.wrapper.parentElement?.remove();
    this.eventById.clear();
  }

  private registerEvents(): void {
    this.resources.listen(this.dependencyButton, "click", () => {
      this.options.pause();
      this.dependencyLines = !this.dependencyLines;
      const ui = getUiStrings().pipeline;
      this.dependencyButton.textContent = this.dependencyLines ? ui.depLinesOn : ui.depLinesOff;
      this.dependencyButton.setAttribute("aria-pressed", String(this.dependencyLines));
      this.dependencyButton.classList.toggle("is-active", this.dependencyLines);
      this.baseDirty = true;
      this.options.scheduler.request(this);
    });
    this.resources.listen(this.overlayCanvas, "click", () => { this.zoomEnabled = true; });
    this.resources.listen(this.overlayCanvas, "dblclick", ((event: MouseEvent) => {
      event.preventDefault();
      this.zoomEnabled = false;
      this.viewStart = 0;
      this.viewEnd = Math.max(this.options.totalTime, Number.EPSILON);
      this.baseDirty = true;
      this.overlayDirty = true;
      this.options.scheduler.request(this);
    }) as EventListener);
    this.resources.listen(this.overlayCanvas, "wheel", ((event: WheelEvent) => {
      if (!this.zoomEnabled) return;
      event.preventDefault();
      this.options.pause();
      this.zoomAt(event.clientX, event.deltaY < 0 ? 1 / 1.2 : 1.2);
    }) as EventListener, { passive: false });
    this.resources.listen(this.overlayCanvas, "pointerdown", ((event: PointerEvent) => {
      if (event.button !== 0) return;
      this.options.pause();
      this.zoomEnabled = true;
      const point = this.canvasPoint(event.clientX, event.clientY);
      this.dragging = {
        pointerId: event.pointerId,
        startX: point.x,
        moved: false,
        startRange: [this.viewStart, this.viewEnd],
      };
      this.safeCapturePointer(event.pointerId);
    }) as EventListener);
    this.resources.listen(this.overlayCanvas, "pointermove", ((event: PointerEvent) => this.onPointerMove(event)) as EventListener);
    this.resources.listen(this.overlayCanvas, "pointerup", ((event: PointerEvent) => this.onPointerUp(event)) as EventListener);
    this.resources.listen(this.overlayCanvas, "pointercancel", ((event: PointerEvent) => {
      if (this.dragging?.pointerId === event.pointerId) {
        this.safeReleasePointer(event.pointerId);
        this.dragging = null;
      }
    }) as EventListener);
    this.resources.listen(this.overlayCanvas, "pointerleave", () => {
      this.zoomEnabled = false;
      if (this.dragging !== null) return;
      this.hideTooltip();
      if (this.state.hoverEventId !== null) this.options.store.set({ hoverEventId: null });
    });
  }

  private safeCapturePointer(pointerId: number): void {
    try {
      this.overlayCanvas.setPointerCapture(pointerId);
    } catch {
      // Synthetic or embedded DOM environments may reject pointer capture.
    }
  }

  private safeReleasePointer(pointerId: number): void {
    try {
      this.overlayCanvas.releasePointerCapture(pointerId);
    } catch {
      // Pointer capture may already have been released.
    }
  }

  private resize(): void {
    if (this.disposed) return;
    const width = Math.max(240, this.options.host.clientWidth || 640);
    const height = TOP + this.data.topology.stages * (LANE_HEIGHT + LANE_GAP) + AXIS_HEIGHT + 8;
    const dpr = Math.min(this.options.host.ownerDocument.defaultView?.devicePixelRatio || 1, 2);
    this.size = { width, height, dpr };
    applyCssProps(this.wrapper, { "--fv-canvas-h": `${height}px` });
    for (const canvas of [this.baseCanvas, this.overlayCanvas]) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      applyCssProps(canvas, {
        "--fv-canvas-w": `${width}px`,
        "--fv-canvas-h": `${height}px`,
      });
      const context = canvas.getContext("2d");
      context?.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    this.baseDirty = true;
    this.overlayDirty = true;
    this.options.scheduler.request(this);
  }

  private drawBase(): void {
    const context = this.baseCanvas.getContext("2d");
    if (context === null) return;
    context.clearRect(0, 0, this.size.width, this.size.height);
    context.font = `12px ${this.themeInfo.fontFamily || "sans-serif"}`;
    context.textBaseline = "middle";
    context.lineWidth = 1;
    const plotWidth = this.plotWidth();
    const labels = this.data.topology.stageLabels;

    for (let stage = 1; stage <= this.data.topology.stages; stage += 1) {
      const y = this.laneY(stage);
      context.fillStyle = this.themeInfo.mutedColor;
      context.textAlign = "right";
      const baseLabel = labels?.[stage - 1] ?? `Stage ${stage}`;
      const laneLabel = this.data.topology.devicesPerStage > 1
        ? `${baseLabel} · ${this.data.topology.devicesPerStage}D`
        : baseLabel;
      context.fillText(laneLabel, LEFT - 8, y + LANE_HEIGHT / 2, LEFT - 12);
      drawRoundedRect(context, LEFT, y, plotWidth, LANE_HEIGHT, 5);
      context.fillStyle = this.themeInfo.backgroundColor;
      context.fill();
      context.strokeStyle = this.themeInfo.gridColor;
      context.stroke();
    }

    const visibleStart = this.viewStart;
    const visibleEnd = this.viewEnd;
    const focused = new Set(this.state.focus);

    context.save();
    context.beginPath();
    context.rect(LEFT, TOP - 2, plotWidth, this.data.topology.stages * (LANE_HEIGHT + LANE_GAP) + 4);
    context.clip();

    if (this.dependencyLines || this.conflicts.edgeKeys.size > 0) {
      this.drawDependencies(context, visibleStart, visibleEnd, !this.dependencyLines);
    }
    for (const event of this.data.schedule.events) {
      if (event.start + event.duration < visibleStart || event.start > visibleEnd) continue;
      const x = this.timeToX(event.start);
      const endX = this.timeToX(event.start + event.duration);
      const rawWidth = endX - x;
      const width = Math.max(1.5, rawWidth);
      const y = this.laneY(event.stage) + 3;
      const barH = LANE_HEIGHT - 6;
      const isConflict = this.conflicts.eventIds.has(event.id);
      context.globalAlpha = focused.size > 0 && !focused.has(event.id) ? 0.32 : 0.94;
      context.fillStyle = this.palette.colorByKind.get(event.kind) ?? "#4C78A8";
      drawRoundedRect(context, x, y, width, barH, 4);
      context.fill();
      if (isConflict) {
        context.save();
        drawRoundedRect(context, x, y, width, barH, 4);
        context.clip();
        context.strokeStyle = "rgba(255,255,255,0.68)";
        context.lineWidth = 1.4;
        for (let sx = x - barH; sx < x + width + barH; sx += 6) {
          context.beginPath();
          context.moveTo(sx, y + barH);
          context.lineTo(sx + barH, y);
          context.stroke();
        }
        context.restore();
        context.strokeStyle = CONFLICT_COLOR;
        context.lineWidth = 1.6;
        drawRoundedRect(context, x, y, width, barH, 4);
        context.stroke();
      }
      const abbr = this.palette.abbrByKind.get(event.kind) ?? event.kind.slice(0, 1).toUpperCase();
      if (width >= 26) {
        context.fillStyle = "#ffffff";
        context.font = `600 11px ${this.themeInfo.fontFamily || "sans-serif"}`;
        context.textAlign = "center";
        context.fillText(`${abbr}${event.batch}`, x + width / 2, y + barH / 2, Math.max(0, width - 4));
      } else if (width >= 13) {
        context.fillStyle = "#ffffff";
        context.font = `600 10px ${this.themeInfo.fontFamily || "sans-serif"}`;
        context.textAlign = "center";
        context.fillText(abbr, x + width / 2, y + barH / 2, Math.max(0, width - 2));
      }
    }
    context.restore();
    context.globalAlpha = 1;

    const ticks = niceTicks(visibleStart, visibleEnd, 5);
    const axisY = TOP + this.data.topology.stages * (LANE_HEIGHT + LANE_GAP) + 1;
    context.font = `11px ${this.themeInfo.fontFamily || "sans-serif"}`;
    context.strokeStyle = this.themeInfo.gridColor;
    context.fillStyle = this.themeInfo.mutedColor;
    context.textAlign = "center";
    context.textBaseline = "top";
    for (const tick of ticks.ticks) {
      const x = this.timeToX(tick);
      context.save();
      context.globalAlpha = 0.45;
      context.beginPath();
      context.moveTo(x, TOP);
      context.lineTo(x, axisY);
      context.stroke();
      context.restore();
      context.fillText(formatTick(tick, ticks.step), x, axisY + 4);
    }
    context.textAlign = "right";
    context.fillText(this.data.schedule.timeUnit, this.size.width - 4, axisY + 4);
  }

  private drawDependencies(
    context: CanvasRenderingContext2D,
    visibleStart: number,
    visibleEnd: number,
    conflictsOnly: boolean,
  ): void {
    context.save();
    for (const event of this.data.schedule.events) {
      for (const dependencyId of event.dependsOn ?? []) {
        const isConflict = this.conflicts.edgeKeys.has(`${dependencyId}->${event.id}`);
        if (conflictsOnly && !isConflict) continue;
        const dependency = this.eventById.get(dependencyId);
        if (dependency === undefined) continue;
        const fromTime = dependency.start + dependency.duration;
        const toTime = event.start;
        if (fromTime < visibleStart && toTime < visibleStart) continue;
        if (fromTime > visibleEnd && toTime > visibleEnd) continue;
        const x1 = this.timeToX(fromTime);
        const x2 = this.timeToX(toTime);
        const y1 = this.laneY(dependency.stage) + LANE_HEIGHT / 2;
        const y2 = this.laneY(event.stage) + LANE_HEIGHT / 2;
        const bend = Math.max(12, Math.abs(x2 - x1) * 0.4);
        context.strokeStyle = isConflict ? CONFLICT_COLOR : this.themeInfo.mutedColor;
        context.globalAlpha = isConflict ? 0.92 : 0.62;
        context.lineWidth = isConflict ? 1.8 : 1.1;
        context.setLineDash(isConflict ? [4, 3] : []);
        context.beginPath();
        context.moveTo(x1, y1);
        context.bezierCurveTo(x1 + bend, y1, x2 - bend, y2, x2, y2);
        context.stroke();
      }
    }
    context.setLineDash([]);
    context.restore();
  }

  private drawOverlay(): void {
    const context = this.overlayCanvas.getContext("2d");
    if (context === null) return;
    context.clearRect(0, 0, this.size.width, this.size.height);
    const cursorX = this.timeToX(this.state.time);
    const cursorBottom = this.size.height - AXIS_HEIGHT - 4;
    if (cursorX >= LEFT && cursorX <= this.size.width - RIGHT) {
      context.strokeStyle = this.themeInfo.accentColor;
      context.fillStyle = this.themeInfo.accentColor;
      context.lineWidth = 2;
      context.beginPath();
      context.moveTo(cursorX, TOP - 2);
      context.lineTo(cursorX, cursorBottom);
      context.stroke();

      context.beginPath();
      context.arc(cursorX, TOP - 2, 3.5, 0, Math.PI * 2);
      context.fill();
    }
    const ids = [this.state.selectedEventId, this.state.hoverEventId].filter((value): value is string => value !== null);
    const drawn = new Set<string>();
    context.save();
    context.beginPath();
    context.rect(LEFT - 2, TOP - 2, this.plotWidth() + 4, this.data.topology.stages * (LANE_HEIGHT + LANE_GAP) + 4);
    context.clip();
    for (const id of ids) {
      if (drawn.has(id)) continue;
      drawn.add(id);
      const event = this.eventById.get(id);
      if (event === undefined) continue;
      const x = this.timeToX(event.start);
      const width = Math.max(2, this.timeToX(event.start + event.duration) - x);
      const y = this.laneY(event.stage) + 2;
      context.strokeStyle = id === this.state.hoverEventId ? this.themeInfo.textColor : this.themeInfo.accentColor;
      context.lineWidth = id === this.state.hoverEventId ? 1.6 : 2.4;
      drawRoundedRect(context, x, y, width, LANE_HEIGHT - 4, 4.5);
      context.stroke();
    }
    context.restore();
  }

  private onPointerMove(event: PointerEvent): void {
    const point = this.canvasPoint(event.clientX, event.clientY);
    if (this.dragging !== null && this.dragging.pointerId === event.pointerId) {
      const distance = point.x - this.dragging.startX;
      if (Math.abs(distance) > 4) {
        this.dragging.moved = true;
        const duration = this.dragging.startRange[1] - this.dragging.startRange[0];
        const shift = -distance / this.plotWidth() * duration;
        this.setViewStart(this.dragging.startRange[0] + shift);
      }
      return;
    }
    const hit = this.hitTest(point.x, point.y);
    const id = hit?.event.id ?? null;
    if (id !== this.state.hoverEventId) this.options.store.set({ hoverEventId: id });
    if (hit === undefined) this.hideTooltip();
    else this.showTooltip(hit.event, point.x, point.y);
  }

  private onPointerUp(event: PointerEvent): void {
    const drag = this.dragging;
    if (drag === null || drag.pointerId !== event.pointerId) return;
    this.safeReleasePointer(event.pointerId);
    this.dragging = null;
    if (drag.moved) {
      this.baseDirty = true;
      this.overlayDirty = true;
      this.options.scheduler.request(this);
      return;
    }
    const point = this.canvasPoint(event.clientX, event.clientY);
    const hit = this.hitTest(point.x, point.y);
    if (hit !== undefined) {
      this.options.pause();
      this.options.seek(hit.event.start);
      this.options.store.set({ selectedEventId: hit.event.id, hoverEventId: hit.event.id });
      this.showTooltip(hit.event, point.x, point.y);
    } else if (point.x >= LEFT && point.x <= this.size.width - RIGHT) {
      this.options.pause();
      this.options.seek(this.xToTime(point.x));
      this.options.store.set({ selectedEventId: null });
    }
  }

  private hitTest(x: number, y: number): Hit | undefined {
    if (x < LEFT || x > this.size.width - RIGHT || y < TOP) return undefined;
    const stage = Math.floor((y - TOP) / (LANE_HEIGHT + LANE_GAP)) + 1;
    const laneOffset = (y - TOP) % (LANE_HEIGHT + LANE_GAP);
    if (stage < 1 || stage > this.data.topology.stages || laneOffset > LANE_HEIGHT) return undefined;
    const events = this.eventsByStage[stage - 1] ?? [];
    const time = this.xToTime(x);
    let exactBest: PipelineEvent | undefined;
    let expandedBest: PipelineEvent | undefined;
    let expandedDist = Number.POSITIVE_INFINITY;
    for (const item of events) {
      if (item.start <= time && time < item.start + item.duration) {
        if (exactBest === undefined || item.duration < exactBest.duration) {
          exactBest = item;
        }
        continue;
      }
      const x0 = this.timeToX(item.start);
      const x1 = this.timeToX(item.start + item.duration);
      const rawW = x1 - x0;
      if (rawW >= MIN_HIT_PX) continue;
      const pad = (MIN_HIT_PX - rawW) / 2;
      if (x >= x0 - pad && x <= x1 + pad) {
        const dist = Math.abs(x - (x0 + x1) / 2);
        if (dist < expandedDist) {
          expandedDist = dist;
          expandedBest = item;
        }
      }
    }
    if (exactBest !== undefined) return { event: exactBest };
    return expandedBest !== undefined ? { event: expandedBest } : undefined;
  }

  private zoomAt(clientX: number, factor: number): void {
    const point = this.canvasPoint(clientX, 0);
    const oldDuration = this.viewEnd - this.viewStart;
    const minDuration = Math.max(this.options.totalTime / 1000, 0.001);
    const newDuration = Math.min(Math.max(oldDuration * factor, minDuration), Math.max(this.options.totalTime, Number.EPSILON));
    const anchor = this.xToTime(point.x);
    const ratio = Math.min(1, Math.max(0, (point.x - LEFT) / this.plotWidth()));
    const start = anchor - ratio * newDuration;
    const boundedStart = Math.min(Math.max(0, this.options.totalTime - newDuration), Math.max(0, start));
    this.viewStart = boundedStart;
    this.viewEnd = boundedStart + newDuration;
    this.baseDirty = true;
    this.overlayDirty = true;
    this.options.scheduler.request(this);
  }

  private setViewStart(start: number): void {
    const duration = this.viewEnd - this.viewStart;
    const maxStart = Math.max(0, this.options.totalTime - duration);
    this.viewStart = Math.min(maxStart, Math.max(0, start));
    this.viewEnd = this.viewStart + duration;
    this.baseDirty = true;
    this.overlayDirty = true;
    this.options.scheduler.request(this);
  }

  private showTooltip(event: PipelineEvent, x: number, y: number): void {
    const label = this.palette.labelByKind.get(event.kind) ?? event.kind;
    const abbr = this.palette.abbrByKind.get(event.kind) ?? event.kind.slice(0, 1).toUpperCase();
    const ui = getUiStrings().pipeline;
    const unit = this.data.schedule.timeUnit;
    const name = event.label === undefined ? "" : ` · ${event.label}`;
    const devText = event.devices !== undefined && event.devices.length > 0
      ? `D${event.devices.join(",D")}`
      : ui.allDevices;
    const depText = event.dependsOn !== undefined && event.dependsOn.length > 0
      ? event.dependsOn.join(",")
      : ui.noDependencies;
    const conflict = this.conflicts.reasonByEvent.get(event.id);
    const conflictSuffix = conflict !== undefined ? ` · ⚠ ${ui.conflictTag}: ${conflict}` : "";
    this.tooltip.textContent = `${event.id}${name} · [${abbr}] ${label} · batch ${event.batch} · ${formatTime(event.start, unit)}–${formatTime(event.start + event.duration, unit)} (Δ${formatTime(event.duration, unit)}) · S${event.stage} (${devText}) · dep: ${depText}${conflictSuffix}`;
    this.tooltip.hidden = false;
    const left = Math.max(4, Math.min(this.size.width - this.tooltip.offsetWidth - 4, x + 12));
    const top = Math.max(4, Math.min(this.size.height - this.tooltip.offsetHeight - 4, y + 12));
    applyCssProps(this.tooltip, {
      "--fv-tooltip-x": `${left}px`,
      "--fv-tooltip-y": `${top}px`,
    });
  }

  private hideTooltip(): void {
    this.tooltip.hidden = true;
  }

  private canvasPoint(clientX: number, clientY: number): { x: number; y: number } {
    const rect = this.overlayCanvas.getBoundingClientRect();
    const scaleX = rect.width > 0 ? this.size.width / rect.width : 1;
    const scaleY = rect.height > 0 ? this.size.height / rect.height : 1;
    return {
      x: (clientX - rect.left) * scaleX,
      y: (clientY - rect.top) * scaleY,
    };
  }

  private timeToX(time: number): number {
    return LEFT + ((time - this.viewStart) / (this.viewEnd - this.viewStart)) * this.plotWidth();
  }

  private xToTime(x: number): number {
    return this.viewStart + ((x - LEFT) / this.plotWidth()) * (this.viewEnd - this.viewStart);
  }

  private laneY(stage: number): number {
    return TOP + (stage - 1) * (LANE_HEIGHT + LANE_GAP);
  }

  private plotWidth(): number {
    return Math.max(1, this.size.width - LEFT - RIGHT);
  }
}
