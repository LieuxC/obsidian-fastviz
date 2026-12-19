import type { PipelineState, PipelineData, PipelineEvent } from "./schema";
import type { Store } from "../../core/state/store";
import { ResourceBag } from "../../core/runtime/resourceBag";
import type { FrameScheduler } from "../../core/runtime/frameScheduler";
import type { ThemeInfo, ThemeSource } from "../../core/types";
import type { Diagnostics } from "../../core/runtime/diagnostics";
import type { VisibilityManager } from "../../core/runtime/visibility";
import { applyCssProps, createSvgElement } from "../../render/svg/svgUtil";
import { SvgViewportController } from "../shared/svgViewport";
import { createPipelineLayout, type DeviceGlyph, type PipelineLayout, type Point } from "./isoLayout";
import { createPipelinePalette } from "./palette";

const IDLE_COLOR = "var(--background-modifier-border)";

interface DeviceNode {
  glyph: DeviceGlyph;
  group: SVGGElement;
  top: SVGPolygonElement;
  topColor: string | null;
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
  visibility?: VisibilityManager;
  isMobile?: boolean;
  explicitHeight?: number;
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
      if (state.time !== previous.time || state.focus !== previous.focus) options.scheduler.request(this);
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
    const defs = createSvgElement("defs");
    const marker = createSvgElement("marker");
    marker.setAttribute("id", `fastviz-pipeline-arrow-${Math.random().toString(36).slice(2)}`);
    marker.setAttribute("viewBox", "0 0 10 10");
    marker.setAttribute("refX", "8");
    marker.setAttribute("refY", "5");
    marker.setAttribute("markerWidth", "5");
    marker.setAttribute("markerHeight", "5");
    marker.setAttribute("orient", "auto-start-reverse");
    const arrow = createSvgElement("path");
    arrow.setAttribute("d", "M 0 0 L 10 5 L 0 10 z");
    arrow.setAttribute("fill", "var(--text-muted)");
    marker.append(arrow);
    defs.append(marker);
    this.svg.append(defs);

    const markerId = marker.id;
    const arrowLayer = createSvgElement("g");
    arrowLayer.classList.add("fastviz-pipeline-stage-arrows");
    for (const item of this.layout.arrows) {
      const line = createSvgElement("line");
      line.setAttribute("x1", String(item.from.x));
      line.setAttribute("y1", String(item.from.y));
      line.setAttribute("x2", String(item.to.x));
      line.setAttribute("y2", String(item.to.y));
      line.setAttribute("marker-end", `url(#${markerId})`);
      arrowLayer.append(line);
    }
    const stageLabels = this.data.topology.stageLabels;
    for (const stage of this.layout.stages) {
      const group = createSvgElement("g");
      group.classList.add("fastviz-pipeline-stage");
      group.setAttribute("data-stage", String(stage.stage));
      const plate = createSvgElement("polygon");
      plate.classList.add("fastviz-pipeline-stage-plate");
      plate.setAttribute("points", polygonPoints(stage.plate));
      group.append(plate);
      this.stagePolygons.set(stage.stage, plate);
      this.stageGroups.set(stage.stage, group);

      const label = createSvgElement("text");
      label.classList.add("fastviz-pipeline-stage-label");
      label.setAttribute("x", String(stage.label.x));
      label.setAttribute("y", String(stage.label.y));
      label.setAttribute("text-anchor", "middle");
      label.textContent = stageLabels?.[stage.stage - 1] ?? `Stage ${stage.stage}`;
      group.append(label);
      this.svg.append(group);
    }

    this.svg.append(arrowLayer);

    for (const glyph of this.layout.devices) {
      const group = createSvgElement("g");
      group.classList.add("fastviz-pipeline-device");
      group.setAttribute("data-stage", String(glyph.stage));
      group.setAttribute("data-device", String(glyph.device));
      group.setAttribute("aria-label", `Stage ${glyph.stage}, device ${glyph.device}`);
      applyCssProps(group, { "--fastviz-device-color": IDLE_COLOR });
      const stageDevices = this.deviceGroupsByStage.get(glyph.stage) ?? [];
      stageDevices.push(group);
      this.deviceGroupsByStage.set(glyph.stage, stageDevices);
      if (this.layout.layout === "isometric") {
        const left = createSvgElement("polygon");
        left.classList.add("fastviz-pipeline-device-side", "fastviz-pipeline-device-left");
        left.setAttribute("points", polygonPoints(glyph.left));
        left.setAttribute("fill", "color-mix(in srgb, var(--fastviz-device-color) 85%, black)");
        const right = createSvgElement("polygon");
        right.classList.add("fastviz-pipeline-device-side", "fastviz-pipeline-device-right");
        right.setAttribute("points", polygonPoints(glyph.right));
        right.setAttribute("fill", "color-mix(in srgb, var(--fastviz-device-color) 70%, black)");
        group.append(left, right);
      }
      const top = createSvgElement("polygon");
      top.classList.add("fastviz-pipeline-device-top");
      top.setAttribute("points", polygonPoints(glyph.top));
      top.setAttribute("fill", IDLE_COLOR);
      group.append(top);
      this.devices.push({ glyph, group, top, topColor: IDLE_COLOR });
      this.svg.append(group);
    }
  }

  private updateDeviceColors(): void {
    for (const node of this.devices) {
      const color = this.colorAt(node.glyph.stage, node.glyph.device, this.state.time);
      if (color === node.topColor) continue;
      node.topColor = color;
      node.top.setAttribute("fill", color);
      applyCssProps(node.group, { "--fastviz-device-color": color });
      node.group.setAttribute("aria-label", `Stage ${node.glyph.stage}, device ${node.glyph.device}${color === IDLE_COLOR ? ", idle" : ", active"}`);
    }
  }

  private colorAt(stage: number, device: number, time: number): string {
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
      return this.palette.colorByKind.get(event.kind) ?? IDLE_COLOR;
    }
    return IDLE_COLOR;
  }

  private updateFocus(): void {
    const signature = this.state.focus.join("\0");
    if (signature === this.lastFocusSignature && this.themeInfo.accentColor === this.lastAccentColor) return;
    this.lastFocusSignature = signature;
    this.lastAccentColor = this.themeInfo.accentColor;
    const focusedStages = new Set<number>();
    for (const id of this.state.focus) {
      const event = this.eventById.get(id);
      if (event !== undefined) focusedStages.add(event.stage);
    }
    for (const [stage, group] of this.stageGroups) {
      const active = focusedStages.size === 0 || focusedStages.has(stage);
      const opacity = active ? "1" : "0.45";
      applyCssProps(group, { opacity });
      for (const deviceGroup of this.deviceGroupsByStage.get(stage) ?? []) {
        applyCssProps(deviceGroup, { opacity });
      }
      const plate = this.stagePolygons.get(stage);
      if (plate !== undefined) {
        plate.setAttribute("stroke", active && focusedStages.size > 0 ? this.themeInfo.accentColor : "var(--background-modifier-border)");
        plate.setAttribute("stroke-width", active && focusedStages.size > 0 ? "2.5" : "1");
      }
    }
  }
}
