import { getActiveLocale, getUiStrings } from "../../core/i18n";
import { cameraOffset, makeCameraBasis } from "../../core/math";
import { buildPlot3DReadouts, type Plot3DModel } from "../../core/runtime/plotModel";
import type { ResourceBag } from "../../core/runtime/resourceBag";
import type { Colormap, Plot3DFinish, PlotStyle, Range, ThemeInfo, View3D } from "../../core/types";
import {
  getPlot3DLegendDescriptors,
  getPlotStylePreset,
  resolvePlot3DColorbarState,
  type Plot3DColorbarState,
  type Plot3DLegendDescriptor,
} from "../styles";
import { applyCssProps, createSvgElement, setSvgAttributes } from "../svg/svgUtil";
import { updateReadoutBar } from "../ui/container";
import { canvasToPngBlob } from "../ui/exportPng";

type Vec3 = [number, number, number];

interface GizmoAxisElements {
  axis: "x" | "y" | "z";
  vec: Vec3;
  color: string;
  label: string;
  targetView: Pick<View3D, "yaw" | "pitch">;
  line: SVGLineElement;
  tip: SVGCircleElement;
  text: SVGTextElement;
  group: SVGGElement;
}

export interface Plot3DHudOptions {
  root: HTMLDivElement;
  stage: HTMLDivElement;
  hint: HTMLDivElement;
  badge: HTMLSpanElement;
  readoutBar?: HTMLDivElement;
  legendBar?: HTMLDivElement;
  model: Plot3DModel;
  resources: ResourceBag;
  getStyle: () => PlotStyle;
  getFinish: () => Plot3DFinish;
  getColormap: () => Colormap;
  getTheme: () => ThemeInfo;
  onApplyView: (view: View3D) => void;
  onResetView: () => void;
  onZoomBy: (factor: number) => void;
  onSurfaceVisibilityChange: () => void;
}

function dotVec(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/** Manages the 3D orientation SVG Gizmo, Z colorbar, multi-surface legend chips, hints, and badge. */
export class Plot3DHud {
  private hudElement: HTMLDivElement | null = null;
  private gizmoRootGroup: SVGGElement | null = null;
  private gizmoAxes: GizmoAxisElements[] = [];
  private colorbarElement: HTMLDivElement | null = null;
  private colorbarSwatch: HTMLSpanElement | null = null;
  private colorbarZeroMark: HTMLSpanElement | null = null;
  private colorbarMinLabel: HTMLSpanElement | null = null;
  private colorbarMaxLabel: HTMLSpanElement | null = null;
  private legendElement: HTMLDivElement | null = null;
  private legendChips: Array<{ chip: HTMLButtonElement; dot: HTMLSpanElement; index: number }> = [];
  private hintTimer: number | null = null;
  private fadeTimer: number | null = null;

  constructor(private readonly options: Plot3DHudOptions) {
    this.syncDataset();
    this.buildHud();
    this.buildLegend();
  }

  syncDataset(): void {
    this.options.root.dataset.plotStyle = this.options.getStyle();
    this.options.root.dataset.plotFinish = this.options.getFinish();
  }

  updateHud(view: View3D, zRange: Range): void {
    this.updateGizmo(view);
    this.updateColorbar(zRange);
    this.syncReadouts();
  }

  syncReadouts(): void {
    if (this.options.readoutBar === undefined) return;
    updateReadoutBar(this.options.readoutBar, buildPlot3DReadouts(this.options.model));
  }

  updateGizmo(view: View3D): void {
    if (this.gizmoRootGroup === null || this.gizmoAxes.length === 0) return;
    const camPos = cameraOffset(view, 1);
    const { dir: forward, right, up } = makeCameraBasis(camPos, [0, 0, 0]);

    const center = 28;
    const arm = 16.5;
    const projected = this.gizmoAxes.map((item) => ({
      item,
      sx: center + arm * dotVec(item.vec, right),
      sy: center - arm * dotVec(item.vec, up),
      depth: dotVec(item.vec, forward),
    }));

    projected.sort((left, rightItem) => rightItem.depth - left.depth);
    for (const { item, sx, sy, depth } of projected) {
      const opacity = (depth > 0.35 ? 0.52 : 0.96).toFixed(2);
      const sxStr = sx.toFixed(2);
      const syStr = sy.toFixed(2);
      setSvgAttributes(item.line, { x2: sxStr, y2: syStr, opacity });
      setSvgAttributes(item.tip, { cx: sxStr, cy: syStr, opacity });
      setSvgAttributes(item.text, { x: sxStr, y: syStr, opacity });
      this.gizmoRootGroup.append(item.group);
    }
  }

  getColorbarDescriptor(zRange: Range): Plot3DColorbarState {
    const preset = getPlotStylePreset(this.options.getStyle(), this.options.getTheme());
    return resolvePlot3DColorbarState(
      this.options.model.compiled.spec,
      this.options.model.hiddenSurfaces,
      zRange,
      preset,
      this.options.getColormap(),
      getActiveLocale(),
    );
  }

  getLegendDescriptors(): Plot3DLegendDescriptor[] {
    const preset = getPlotStylePreset(this.options.getStyle(), this.options.getTheme());
    return getPlot3DLegendDescriptors(
      this.options.model.compiled.spec,
      this.options.model.hiddenSurfaces,
      preset,
      this.options.getColormap(),
    );
  }

  updateColorbar(zRange: Range): void {
    if (
      this.colorbarElement === null
      || this.colorbarSwatch === null
      || this.colorbarMinLabel === null
      || this.colorbarMaxLabel === null
    ) return;
    const state = this.getColorbarDescriptor(zRange);
    this.colorbarElement.hidden = !state.visible;
    if (!state.visible) {
      this.colorbarElement.setAttribute("aria-hidden", "true");
      this.colorbarElement.removeAttribute("aria-label");
      return;
    }
    this.colorbarElement.removeAttribute("aria-hidden");
    this.colorbarElement.setAttribute("role", "img");
    this.colorbarElement.setAttribute("aria-label", state.ariaLabel);
    this.colorbarElement.dataset.gradientCss = state.gradientCss;
    applyCssProps(this.colorbarSwatch, {
      "--fv-colorbar-gradient": state.gradientCss,
    });
    this.colorbarMinLabel.textContent = state.minLabel;
    this.colorbarMaxLabel.textContent = state.maxLabel;
    if (this.colorbarZeroMark !== null) {
      if (state.zeroFraction !== null) {
        this.colorbarZeroMark.hidden = false;
        applyCssProps(this.colorbarZeroMark, {
          "--fv-zero-pos": `${(state.zeroFraction * 100).toFixed(2)}%`,
        });
      } else {
        this.colorbarZeroMark.hidden = true;
      }
    }
  }

  updateLegendAppearance(): void {
    if (this.legendChips.length === 0) return;
    const descriptors = this.getLegendDescriptors();
    for (const item of this.legendChips) {
      const desc = descriptors[item.index];
      if (desc === undefined) continue;
      applyCssProps(item.dot, { "--fv-swatch-color": desc.swatchCss });
      item.dot.classList.toggle("is-gradient", desc.swatchKind === "gradient");
    }
  }

  private syncStatusBar(): void {
    const bar = this.options.hint.parentElement;
    if (bar !== null && bar.classList.contains("fastviz-status-bar")) {
      bar.hidden = this.options.hint.hidden;
    }
  }

  showHint(message: string): void {
    const { hint, resources } = this.options;
    if (this.hintTimer !== null) resources.clearTimeout(this.hintTimer);
    if (this.fadeTimer !== null) resources.clearTimeout(this.fadeTimer);
    hint.textContent = message;
    hint.hidden = false;
    hint.classList.add("fastviz-hint-visible");
    this.syncStatusBar();
    this.hintTimer = resources.timeout(() => {
      this.hintTimer = null;
      hint.classList.remove("fastviz-hint-visible");
      this.fadeTimer = resources.timeout(() => {
        this.fadeTimer = null;
        hint.hidden = true;
        this.syncStatusBar();
      }, 250);
    }, 3000);
  }

  hideHint(): void {
    const { hint, resources } = this.options;
    if (this.hintTimer !== null) resources.clearTimeout(this.hintTimer);
    if (this.fadeTimer !== null) resources.clearTimeout(this.fadeTimer);
    this.hintTimer = null;
    this.fadeTimer = null;
    hint.hidden = true;
    hint.classList.remove("fastviz-hint-visible");
    this.syncStatusBar();
  }

  syncBadge(state: string, fallbackBadgeText: string | null, showDiag: boolean): void {
    const badge = this.options.badge;
    if (fallbackBadgeText !== null && showDiag) {
      badge.textContent = `${fallbackBadgeText} · ${state}`;
      badge.hidden = false;
    } else if (fallbackBadgeText !== null) {
      badge.textContent = fallbackBadgeText;
      badge.hidden = false;
    } else if (showDiag) {
      badge.textContent = state;
      badge.hidden = false;
    } else {
      badge.hidden = true;
    }
  }

  dispose(): void {
    this.hideHint();
    this.hudElement?.remove();
    this.colorbarElement?.remove();
    this.legendElement?.remove();
    if (this.options.legendBar !== undefined) {
      this.options.legendBar.hidden = true;
    }
    this.hudElement = null;
    this.gizmoRootGroup = null;
    this.gizmoAxes = [];
    this.colorbarElement = null;
    this.colorbarSwatch = null;
    this.colorbarZeroMark = null;
    this.colorbarMinLabel = null;
    this.colorbarMaxLabel = null;
    this.legendElement = null;
    this.legendChips = [];
  }

  static exportCanvasPngBlob(sourceCanvas: HTMLCanvasElement, backgroundColor: string): Promise<Blob | null> {
    return canvasToPngBlob(sourceCanvas, backgroundColor);
  }

  private buildHud(): void {
    const { stage, resources, model } = this.options;
    const doc = stage.ownerDocument;
    const hud = stage.createDiv({ cls: "fastviz-hud-3d" });
    const swallow = (event: Event): void => { event.stopPropagation(); };
    resources.listen(hud, "pointerdown", swallow);
    resources.listen(hud, "dblclick", swallow);

    const hudStrings = getUiStrings().hud;
    const gizmoSvg = createSvgElement(doc, "svg");
    gizmoSvg.classList.add("fastviz-gizmo");
    setSvgAttributes(gizmoSvg, {
      viewBox: "0 0 56 56",
      width: 56,
      height: 56,
      role: "group",
      "aria-label": hudStrings.gizmoAria,
    });
    const ring = createSvgElement(doc, "circle");
    ring.classList.add("fastviz-gizmo-ring");
    setSvgAttributes(ring, { cx: 28, cy: 28, r: 24 });
    const rootGroup = createSvgElement(doc, "g");
    this.gizmoRootGroup = rootGroup;
    gizmoSvg.append(ring, rootGroup);
    hud.append(gizmoSvg);

    const axisConfigs: Array<{
      axis: "x" | "y" | "z";
      vec: Vec3;
      color: string;
      label: string;
      targetView: Pick<View3D, "yaw" | "pitch">;
    }> = [
      { axis: "x", vec: [1, 0, 0], color: "#f43f5e", label: "X", targetView: { yaw: 0, pitch: 10 } },
      { axis: "y", vec: [0, 1, 0], color: "#10b981", label: "Y", targetView: { yaw: 90, pitch: 10 } },
      { axis: "z", vec: [0, 0, 1], color: "#0ea5e9", label: "Z", targetView: { yaw: -90, pitch: 88 } },
    ];

    this.gizmoAxes = axisConfigs.map((cfg) => {
      const group = createSvgElement(doc, "g");
      group.classList.add("fastviz-gizmo-axis");
      setSvgAttributes(group, {
        role: "button",
        tabindex: 0,
        "aria-label": hudStrings.gizmoAxisAria(cfg.label),
      });

      const line = createSvgElement(doc, "line");
      setSvgAttributes(line, { x1: 28, y1: 28, x2: 28, y2: 28, stroke: cfg.color, "stroke-width": 1.8, "stroke-linecap": "round" });
      const tip = createSvgElement(doc, "circle");
      setSvgAttributes(tip, { cx: 28, cy: 28, r: 6.2, fill: cfg.color });
      const text = createSvgElement(doc, "text");
      text.classList.add("fastviz-gizmo-label");
      setSvgAttributes(text, { x: 28, y: 28, "text-anchor": "middle", "dominant-baseline": "central" });
      text.textContent = cfg.label;

      group.append(line, tip, text);
      rootGroup.append(group);

      const snapToAxis = (event: Event): void => {
        event.preventDefault();
        event.stopPropagation();
        this.options.onApplyView({
          ...model.view,
          yaw: cfg.targetView.yaw,
          pitch: cfg.targetView.pitch,
          distance: model.view.distance,
        });
      };
      resources.listen(group, "click", snapToAxis);
      resources.listen(group, "keydown", ((event: KeyboardEvent) => {
        if (event.key === "Enter" || event.key === " ") snapToAxis(event);
      }) as EventListener);
      return { ...cfg, line, tip, text, group };
    });

    const controlsRow = hud.createDiv({ cls: "fastviz-hud-pills" });
    const presets: Array<{ label: string; title: string; onClick: () => void }> = [
      { label: "ISO", title: hudStrings.isoView, onClick: () => this.options.onResetView() },
      { label: "XY", title: hudStrings.xyView, onClick: () => this.options.onApplyView({ ...model.view, yaw: -90, pitch: 88, distance: model.view.distance }) },
      { label: "XZ", title: hudStrings.xzView, onClick: () => this.options.onApplyView({ ...model.view, yaw: -90, pitch: 6, distance: model.view.distance }) },
      { label: "+", title: hudStrings.zoomIn, onClick: () => this.options.onZoomBy(1 / 1.18) },
      { label: "−", title: hudStrings.zoomOut, onClick: () => this.options.onZoomBy(1.18) },
    ];
    for (const item of presets) {
      const btn = controlsRow.createEl("button", {
        cls: "fastviz-hud-btn",
        text: item.label,
        title: item.title,
        attr: { type: "button", "aria-label": item.title },
      });
      resources.listen(btn, "click", (event) => {
        event.stopPropagation();
        item.onClick();
      });
    }
    this.hudElement = hud;

    const colorbar = stage.createDiv({ cls: "fastviz-colorbar" });
    this.colorbarMinLabel = colorbar.createSpan({ cls: "fastviz-colorbar-label" });
    this.colorbarSwatch = colorbar.createSpan({ cls: "fastviz-colorbar-bar" });
    this.colorbarZeroMark = this.colorbarSwatch.createSpan({ cls: "fastviz-colorbar-zero", attr: { "aria-hidden": "true" } });
    this.colorbarZeroMark.hidden = true;
    this.colorbarMaxLabel = colorbar.createSpan({ cls: "fastviz-colorbar-label" });
    this.colorbarElement = colorbar;
  }

  private buildLegend(): void {
    const { stage, legendBar, model, resources } = this.options;
    const spec = model.compiled.spec;
    this.legendElement?.remove();
    this.legendElement = null;
    this.legendChips = [];
    if (spec.surfaces.length <= 1) {
      if (legendBar !== undefined) legendBar.hidden = true;
      return;
    }

    const useExternal = legendBar !== undefined;
    const host = useExternal ? legendBar : stage;
    const legend = host.createDiv({ cls: useExternal ? "fastviz-legend is-external" : "fastviz-legend" });
    if (useExternal) {
      legendBar.hidden = false;
    }
    const descriptors = this.getLegendDescriptors();
    this.legendElement = legend;

    descriptors.forEach((desc) => {
      const index = desc.index;
      const chip = legend.createEl("button", {
        cls: desc.hidden ? "fastviz-legend-chip is-muted" : "fastviz-legend-chip",
        title: getUiStrings().hud.toggleSurface,
        attr: { type: "button", "aria-pressed": String(!desc.hidden) },
      });
      const dot = chip.createSpan({
        cls: desc.swatchKind === "gradient" ? "fastviz-legend-dot is-gradient" : "fastviz-legend-dot",
      });
      chip.dataset.swatchCss = desc.swatchCss;
      applyCssProps(dot, { "--fv-swatch-color": desc.swatchCss });
      chip.createSpan({ text: desc.label });

      resources.listen(chip, "click", (event) => {
        event.stopPropagation();
        const hiddenSet = model.hiddenSurfaces;
        if (hiddenSet.has(index)) {
          hiddenSet.delete(index);
        } else {
          hiddenSet.add(index);
        }
        const nowHidden = hiddenSet.has(index);
        chip.classList.toggle("is-muted", nowHidden);
        chip.setAttribute("aria-pressed", String(!nowHidden));
        this.options.onSurfaceVisibilityChange();
      });
      resources.listen(chip, "pointerdown", (event) => { event.stopPropagation(); });
      this.legendChips.push({ chip, dot, index });
    });
  }
}
