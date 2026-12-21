import type { PipelineState, PipelineData, PipelineEvent, PipelineScheduleDiagnostics } from "./schema";
import type { Store } from "../../core/state/store";
import { ResourceBag } from "../../core/runtime/resourceBag";
import type { FrameScheduler } from "../../core/runtime/frameScheduler";
import type { ThemeInfo, ThemeSource } from "../../core/types";
import type { Diagnostics } from "../../core/runtime/diagnostics";
import type { VisibilityManager } from "../../core/runtime/visibility";
import { appendSvg, applyCssProps, createSvgElement } from "../../render/svg/svgUtil";
import { SvgViewportController } from "../shared/svgViewport";
import { createPipelineLayout, type DeviceGlyph, type PipelineLayout, type Point } from "./isoLayout";
import { createPipelinePalette, indexPipelineConflicts } from "./palette";

const IDLE_COLOR = "var(--background-modifier-border)";

interface DeviceNode {
  glyph: DeviceGlyph;
  group: SVGGElement;
  top: SVGPolygonElement;
  label: SVGTextElement;
  topColor: string | null;
  activeEventId: string | null;
}

function polygonPoints(points: Point[]): string {
  return points.map((point) => `${point.x},${point.y}`).join(" ");
}

export interface TopologyViewOptions {
  host: HTMLElement;
  data: PipelineData;
  store: Store<PipelineState>;
  scheduler: FrameScheduler;
  theme: ThemeSource;
  diagnostics: Diagnostics;
  scheduleDiagnostics?: PipelineScheduleDiagnostics;
  visibility?: VisibilityManager;
  isMobile?: boolean;
  explicitHeight?: number;
  pause?: () => void;
  seek?: (time: number) => void;
}

export class TopologyView {
  private readonly resources: ResourceBag;
  private readonly viewport: SvgViewportController;
  private readonly svg: SVGSVGElement;
  private readonly data: PipelineData;
  private readonly layout: PipelineLayout;
  private readonly palette: ReturnType<typeof createPipelinePalette>;
  private readonly devices: DeviceNode[] = [];
  private readonly stagePolygons = new Map<number, SVGPolygonElement>();
  private readonly stageGroups = new Map<number, SVGGElement>();
  private readonly deviceGroupsByStage = new Map<number, SVGGElement[]>();
  private readonly eventsByStage: PipelineEvent[][];
  private readonly eventById = new Map<string, PipelineEvent>();
  private readonly conflictEventIds: Set<string>;
  private state: PipelineState;
  private themeInfo: ThemeInfo;
  private lastFocusSignature: string | null = null;
  private lastAccentColor: string | null = null;
  private disposed = false;

  constructor(private readonly options: TopologyViewOptions) {
    this.data = options.data;
    this.state = options.store.get();
    this.themeInfo = options.theme.current;
    this.layout = createPipelineLayout(options.data);
    this.palette = createPipelinePalette(options.data);
    this.conflictEventIds = indexPipelineConflicts(options.scheduleDiagnostics).eventIds;
    this.eventsByStage = Array.from({ length: options.data.topology.stages }, () => []);
    for (const event of options.data.schedule.events) {
      this.eventById.set(event.id, event);
      this.eventsByStage[event.stage - 1]?.push(event);
    }
    for (const stageEvents of this.eventsByStage) stageEvents.sort((left, right) => left.start - right.start);

    this.resources = new ResourceBag(options.diagnostics);
    const svg = createSvgElement("svg");
    this.svg = svg;
    svg.classList.add("fastviz-pipeline-topology-svg");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", `流水线拓扑，共 ${options.data.topology.stages} 个 stage，每个 stage ${options.data.topology.devicesPerStage} 个设备`);
    this.buildSvg();
    this.resources.listen(svg, "click", ((event: MouseEvent) => {
      const target = event.target as Element | null;
      if (target !== null && typeof target.closest === "function" && target.closest(".fastviz-pipeline-device") !== null) return;
      if (this.state.selectedEventId !== null) this.options.store.set({ selectedEventId: null });
    }) as EventListener);
    options.host.replaceChildren();
    const staticLayer = options.host.createDiv({ cls: "fastviz-static" });
    this.viewport = new SvgViewportController({
      stage: options.host as HTMLDivElement,
      staticLayer,
      explicitHeight: options.explicitHeight,
      minHeight: 180,
      scheduler: options.scheduler,
      visibility: options.visibility,
      diagnostics: options.diagnostics,
      isMobile: options.isMobile,
    });
    this.viewport.attachSvg(svg, {
      x: this.layout.viewBox.x,
      y: this.layout.viewBox.y,
      width: this.layout.viewBox.width,
      height: this.layout.viewBox.height,
      padding: 0,
    });
    this.resources.add(options.store.subscribe((state, previous) => {
      this.state = state;
      if (
        state.time !== previous.time
        || state.focus !== previous.focus
        || state.selectedEventId !== previous.selectedEventId
        || state.hoverEventId !== previous.hoverEventId
      ) {
        options.scheduler.request(this);
      }
    }));
    this.resources.add(options.theme.subscribe((theme) => {
      this.themeInfo = theme;
      options.scheduler.request(this);
    }));
    this.renderFrame();
  }

  renderFrame(): void {
    if (this.disposed) return;
    this.updateDeviceColors();
    this.updateFocus();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.options.scheduler.cancel(this);
    this.viewport.dispose();
    this.resources.dispose();
    this.svg.remove();
    this.devices.length = 0;
    this.stagePolygons.clear();
    this.stageGroups.clear();
    this.deviceGroupsByStage.clear();
  }

  private buildSvg(): void {
    const markerId = `fastviz-pipeline-arrow-${Math.random().toString(36).slice(2)}`;
    const defs = appendSvg(this.svg, "defs");
    const marker = appendSvg(defs, "marker", { id: markerId, viewBox: "0 0 10 10", refX: 8, refY: 5, markerWidth: 5, markerHeight: 5, orient: "auto-start-reverse" });
    appendSvg(marker, "path", { d: "M 0 0 L 10 5 L 0 10 z", fill: "var(--text-muted)" });

    const stageLabels = this.data.topology.stageLabels;
    for (const stage of this.layout.stages) {
      const group = appendSvg(this.svg, "g", { class: "fastviz-pipeline-stage", "data-stage": stage.stage });
      const plate = appendSvg(group, "polygon", { class: "fastviz-pipeline-stage-plate", points: polygonPoints(stage.plate) });
      this.stagePolygons.set(stage.stage, plate);
      this.stageGroups.set(stage.stage, group);
      appendSvg(group, "text", { class: "fastviz-pipeline-stage-label", x: stage.label.x, y: stage.label.y, "text-anchor": "middle" }, stageLabels?.[stage.stage - 1] ?? `Stage ${stage.stage}`);
    }

    const arrowLayer = appendSvg(this.svg, "g", { class: "fastviz-pipeline-stage-arrows" });
    for (const item of this.layout.arrows) {
      appendSvg(arrowLayer, "line", { x1: item.from.x, y1: item.from.y, x2: item.to.x, y2: item.to.y, "marker-end": `url(#${markerId})` });
    }

    for (const glyph of this.layout.devices) {
      const group = appendSvg(this.svg, "g", {
        class: "fastviz-pipeline-device", "data-stage": glyph.stage, "data-device": glyph.device,
        role: "button", tabindex: 0, "aria-label": `Stage ${glyph.stage}, device ${glyph.device}`,
      });
      applyCssProps(group, { "--fastviz-device-color": IDLE_COLOR });
      const stageDevices = this.deviceGroupsByStage.get(glyph.stage) ?? [];
      stageDevices.push(group);
      this.deviceGroupsByStage.set(glyph.stage, stageDevices);
      if (this.layout.layout === "isometric") {
        appendSvg(group, "polygon", { class: "fastviz-pipeline-device-side fastviz-pipeline-device-left", points: polygonPoints(glyph.left), fill: "color-mix(in srgb, var(--fastviz-device-color) 85%, black)" });
        appendSvg(group, "polygon", { class: "fastviz-pipeline-device-side fastviz-pipeline-device-right", points: polygonPoints(glyph.right), fill: "color-mix(in srgb, var(--fastviz-device-color) 70%, black)" });
      }
      const top = appendSvg(group, "polygon", { class: "fastviz-pipeline-device-top", points: polygonPoints(glyph.top), fill: IDLE_COLOR });
      const label = appendSvg(group, "text", { class: "fastviz-pipeline-device-label", x: glyph.center.x, y: glyph.center.y + 3 }, `D${glyph.device}`);
      const activateDevice = (): void => this.selectDevice(glyph.stage, glyph.device);
      this.resources.listen(group, "click", (ev) => { ev.stopPropagation(); activateDevice(); });
      this.resources.listen(group, "keydown", ((ev: KeyboardEvent) => {
        if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); ev.stopPropagation(); activateDevice(); }
      }) as EventListener);
      this.devices.push({ glyph, group, top, label, topColor: IDLE_COLOR, activeEventId: null });
    }
  }

  private selectDevice(stage: number, device: number): void {
    const active = this.eventAt(stage, device, this.state.time);
    const stageEvents = this.eventsByStage[stage - 1] ?? [];
    const matching = active ?? stageEvents.find((ev) => ev.devices === undefined || ev.devices.includes(device)) ?? null;
    if (matching === null) {
      if (this.state.selectedEventId !== null) this.options.store.set({ selectedEventId: null });
      return;
    }
    this.options.pause?.();
    if (this.state.selectedEventId === matching.id) {
      this.options.store.set({ selectedEventId: null });
      return;
    }
    if (active === null) this.options.seek?.(matching.start);
    this.options.store.set({ selectedEventId: matching.id });
  }

  private updateDeviceColors(): void {
    const selectedEvent = this.state.selectedEventId !== null ? this.eventById.get(this.state.selectedEventId) : undefined;
    const hoveredEvent = this.state.hoverEventId !== null ? this.eventById.get(this.state.hoverEventId) : undefined;
    for (const node of this.devices) {
      const event = this.eventAt(node.glyph.stage, node.glyph.device, this.state.time);
      const color = event !== null ? (this.palette.colorByKind.get(event.kind) ?? IDLE_COLOR) : IDLE_COLOR;
      const isSelected = selectedEvent !== undefined
        && selectedEvent.stage === node.glyph.stage
        && (selectedEvent.devices === undefined || selectedEvent.devices.includes(node.glyph.device));
      const isHovered = hoveredEvent !== undefined
        && hoveredEvent.stage === node.glyph.stage
        && (hoveredEvent.devices === undefined || hoveredEvent.devices.includes(node.glyph.device));
      const isConflict = (event !== null && this.conflictEventIds.has(event.id))
        || (isSelected && selectedEvent !== undefined && this.conflictEventIds.has(selectedEvent.id));
      node.group.classList.toggle("is-active", event !== null);
      node.group.classList.toggle("is-selected", isSelected);
      node.group.classList.toggle("is-hovered", isHovered);
      node.group.classList.toggle("is-conflict", isConflict);
      node.group.setAttribute("aria-pressed", String(isSelected));
      if (color !== node.topColor || (event?.id ?? null) !== node.activeEventId) {
        node.topColor = color;
        node.activeEventId = event?.id ?? null;
        node.top.setAttribute("fill", color);
        applyCssProps(node.group, { "--fastviz-device-color": color });
        const abbr = event !== null ? (this.palette.abbrByKind.get(event.kind) ?? event.kind.slice(0, 1).toUpperCase()) : "";
        node.label.textContent = event !== null ? abbr : `D${node.glyph.device}`;
        node.group.setAttribute(
          "aria-label",
          event === null
            ? `Stage ${node.glyph.stage}, device ${node.glyph.device}, idle`
            : `Stage ${node.glyph.stage}, device ${node.glyph.device}, active ${event.id} (${this.palette.labelByKind.get(event.kind) ?? event.kind})`,
        );
      }
    }
  }

  private eventAt(stage: number, device: number, time: number): PipelineEvent | null {
    const events = this.eventsByStage[stage - 1] ?? [];
    let low = 0;
    let high = events.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      const event = events[middle];
      if (event !== undefined && event.start <= time) low = middle + 1;
      else high = middle;
    }
    for (let index = low - 1; index >= 0; index -= 1) {
      const event = events[index];
      if (event === undefined || time >= event.start + event.duration) continue;
      if (event.devices !== undefined && !event.devices.includes(device)) continue;
      return event;
    }
    return null;
  }

  private updateFocus(): void {
    const signature = `${this.state.focus.join("\0")}|${this.state.selectedEventId ?? ""}`;
    if (signature === this.lastFocusSignature && this.themeInfo.accentColor === this.lastAccentColor) return;
    this.lastFocusSignature = signature;
    this.lastAccentColor = this.themeInfo.accentColor;
    const focusedStages = new Set<number>();
    for (const id of this.state.focus) {
      const event = this.eventById.get(id);
      if (event !== undefined) focusedStages.add(event.stage);
    }
    const selectedEvent = this.state.selectedEventId !== null ? this.eventById.get(this.state.selectedEventId) : undefined;
    if (selectedEvent !== undefined) focusedStages.add(selectedEvent.stage);
    for (const [stage, group] of this.stageGroups) {
      const active = focusedStages.size === 0 || focusedStages.has(stage);
      const opacity = active ? "1" : "0.45";
      applyCssProps(group, { opacity });
      for (const deviceGroup of this.deviceGroupsByStage.get(stage) ?? []) {
        applyCssProps(deviceGroup, { opacity });
      }
      const plate = this.stagePolygons.get(stage);
      if (plate !== undefined) {
        const emphasized = (selectedEvent !== undefined && selectedEvent.stage === stage)
          || (active && focusedStages.size > 0);
        plate.setAttribute("stroke", emphasized ? this.themeInfo.accentColor : "var(--background-modifier-border)");
        plate.setAttribute("stroke-width", emphasized ? "2.5" : "1");
      }
    }
  }
}
