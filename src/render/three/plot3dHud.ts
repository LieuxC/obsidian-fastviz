import { getUiStrings } from "../../core/i18n";
import { cameraPosition, formatTick } from "../../core/math";
import type { Plot3DModel } from "../../core/runtime/plotModel";
import type { ResourceBag } from "../../core/runtime/resourceBag";
import type { Colormap, Plot3DFinish, PlotStyle, Range, ThemeInfo, View3D } from "../../core/types";
import { colormapCssGradient } from "../colormap";
import { getPlotStylePreset, resolveSurfaceAppearance } from "../styles";
import { applyCssProps, createSvgElement, setSvgAttributes } from "../svg/svgUtil";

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

function crossVec(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function dotVec(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function normalizeVec(v: Vec3, fallback: Vec3): Vec3 {
  const length = Math.hypot(v[0], v[1], v[2]);
  if (!(length > 1e-6) || !Number.isFinite(length)) return fallback;
  return [v[0] / length, v[1] / length, v[2] / length];
}

/** Manages the 3D orientation SVG Gizmo, Z colorbar, multi-surface legend chips, hints, and badge. */
export class Plot3DHud {
  private hudElement: HTMLDivElement | null = null;
  private gizmoRootGroup: SVGGElement | null = null;
  private gizmoAxes: GizmoAxisElements[] = [];
  private colorbarElement: HTMLDivElement | null = null;
  private colorbarSwatch: HTMLSpanElement | null = null;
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
  }

  updateGizmo(view: View3D): void {
    if (this.gizmoRootGroup === null || this.gizmoAxes.length === 0) return;
    const camPos = cameraPosition(view, 1);
    const forward = normalizeVec([-camPos[0], -camPos[1], -camPos[2]], [0, 1, 0]);
    const right = normalizeVec(crossVec(forward, [0, 0, 1]), [1, 0, 0]);
    const up = normalizeVec(crossVec(right, forward), [0, 0, 1]);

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

  updateColorbar(zRange: Range): void {
    if (this.colorbarSwatch === null || this.colorbarMinLabel === null || this.colorbarMaxLabel === null) return;
    const step = Math.max(1e-6, (zRange.max - zRange.min) / 4);
    applyCssProps(this.colorbarSwatch, {
      "--fv-colorbar-gradient": colormapCssGradient(this.options.getColormap(), "to right"),
    });
    this.colorbarMinLabel.textContent = formatTick(zRange.min, step);
    this.colorbarMaxLabel.textContent = formatTick(zRange.max, step);
  }

  updateLegendAppearance(): void {
    if (this.legendChips.length === 0) return;
    const spec = this.options.model.compiled.spec;
    const preset = getPlotStylePreset(this.options.getStyle(), this.options.getTheme());
    for (const item of this.legendChips) {
      const visual = resolveSurfaceAppearance(spec, item.index, preset);
      applyCssProps(item.dot, { "--fv-swatch-color": visual.legendColor });
    }
  }

  showHint(message: string): void {
    const { hint, resources } = this.options;
    if (this.hintTimer !== null) resources.clearTimeout(this.hintTimer);
    if (this.fadeTimer !== null) resources.clearTimeout(this.fadeTimer);
    hint.textContent = message;
    hint.hidden = false;
    hint.classList.add("fastviz-hint-visible");
    this.hintTimer = resources.timeout(() => {
      this.hintTimer = null;
      hint.classList.remove("fastviz-hint-visible");
      this.fadeTimer = resources.timeout(() => {
        this.fadeTimer = null;
        hint.hidden = true;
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
    this.hudElement?.remove();
    this.colorbarElement?.remove();
    this.legendElement?.remove();
    this.hudElement = null;
    this.gizmoRootGroup = null;
    this.gizmoAxes = [];
    this.colorbarElement = null;
    this.colorbarSwatch = null;
    this.colorbarMinLabel = null;
    this.colorbarMaxLabel = null;
    this.legendElement = null;
    this.legendChips = [];
    this.hintTimer = null;
    this.fadeTimer = null;
  }

  static exportCanvasPngBlob(sourceCanvas: HTMLCanvasElement, backgroundColor: string): Promise<Blob | null> {
    const exportCanvas = createEl("canvas");
    exportCanvas.width = Math.max(1, sourceCanvas.width);
    exportCanvas.height = Math.max(1, sourceCanvas.height);
    const ctx = exportCanvas.getContext("2d");
    if (ctx === null) return Promise.resolve(null);
    ctx.fillStyle = backgroundColor;
    ctx.fillRect(0, 0, exportCanvas.width, exportCanvas.height);
    ctx.drawImage(sourceCanvas, 0, 0);
    return new Promise((resolve, reject) => {
      exportCanvas.toBlob((blob) => {
        if (blob === null) reject(new Error("浏览器未能生成 PNG 数据。"));
        else resolve(blob);
      }, "image/png");
    });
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
        this.options.onApplyView({ yaw: cfg.targetView.yaw, pitch: cfg.targetView.pitch, distance: model.view.distance });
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
      { label: "XY", title: hudStrings.xyView, onClick: () => this.options.onApplyView({ yaw: -90, pitch: 88, distance: model.view.distance }) },
      { label: "XZ", title: hudStrings.xzView, onClick: () => this.options.onApplyView({ yaw: -90, pitch: 6, distance: model.view.distance }) },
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

    const colorbar = stage.createDiv({ cls: "fastviz-colorbar", attr: { "aria-hidden": "true" } });
    this.colorbarMinLabel = colorbar.createSpan({ cls: "fastviz-colorbar-label" });
    this.colorbarSwatch = colorbar.createSpan({ cls: "fastviz-colorbar-bar" });
    this.colorbarMaxLabel = colorbar.createSpan({ cls: "fastviz-colorbar-label" });
    this.colorbarElement = colorbar;
  }

  private buildLegend(): void {
    const { stage, model, resources } = this.options;
    const spec = model.compiled.spec;
    this.legendElement?.remove();
    this.legendElement = null;
    this.legendChips = [];
    if (spec.surfaces.length <= 1) return;

    const legend = stage.createDiv({ cls: "fastviz-legend" });
    const preset = getPlotStylePreset(this.options.getStyle(), this.options.getTheme());
    this.legendElement = legend;

    spec.surfaces.forEach((_, index) => {
      const visual = resolveSurfaceAppearance(spec, index, preset);
      const hidden = model.hiddenSurfaces.has(index);
      const chip = legend.createEl("button", {
        cls: hidden ? "fastviz-legend-chip is-muted" : "fastviz-legend-chip",
        title: getUiStrings().hud.toggleSurface,
        attr: { type: "button", "aria-pressed": String(!hidden) },
      });
      const dot = chip.createSpan({ cls: "fastviz-legend-dot" });
      applyCssProps(dot, { "--fv-swatch-color": visual.legendColor });
      chip.createSpan({ text: visual.label });

      resources.listen(chip, "click", (event) => {
        event.stopPropagation();
        const hiddenSet = model.hiddenSurfaces;
        if (hiddenSet.has(index)) {
          hiddenSet.delete(index);
        } else if (hiddenSet.size < spec.surfaces.length - 1) {
          hiddenSet.add(index);
        } else {
          return;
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
