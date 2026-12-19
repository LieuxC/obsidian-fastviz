import { getUiStrings } from "../../core/i18n";
import { formatTick } from "../../core/math";
import type { Plot2DModel } from "../../core/runtime/plotModel";
import type { ResourceBag } from "../../core/runtime/resourceBag";
import type { Curve2D, Range } from "../../core/types";
import type { PlotStylePreset } from "../styles";
import type { Plot2DGeometry } from "./axes2d";
import { applyCssProps, createSvgElement, setSvgAttributes } from "./svgUtil";

export const SNAP_THRESHOLD_PX = 28;
export const MIN_VIEW_SPAN = 1e-12;
export const MAX_VIEW_SPAN = 1e12;

export interface SnapResult {
  curveIndex: number;
  x: number;
  y: number;
  screenX: number;
  screenY: number;
  color: string;
}

export function rangeSpan(range: Range): number {
  return range.max - range.min;
}

export function isValidRange(range: Range): boolean {
  return Number.isFinite(range.min) && Number.isFinite(range.max)
    && range.min < range.max && Number.isFinite(range.max - range.min);
}

export function zoomRange(range: Range, anchor: number, factor: number): Range {
  const currentSpan = rangeSpan(range);
  const nextSpan = Math.min(MAX_VIEW_SPAN, Math.max(MIN_VIEW_SPAN, currentSpan * factor));
  const scale = nextSpan / currentSpan;
  return { min: anchor - (anchor - range.min) * scale, max: anchor + (range.max - anchor) * scale };
}

export function clientToPlotRatios(
  svg: SVGSVGElement,
  clientX: number,
  clientY: number,
  geometry: Plot2DGeometry,
): { xRatio: number; yRatio: number } {
  const rect = svg.getBoundingClientRect();
  const pixelX = (clientX - rect.left) * (rect.width > 0 ? geometry.width / rect.width : 1);
  const pixelY = (clientY - rect.top) * (rect.height > 0 ? geometry.height / rect.height : 1);
  return {
    xRatio: (pixelX - geometry.left) / geometry.plotWidth,
    yRatio: (pixelY - geometry.top) / geometry.plotHeight,
  };
}

export function clientToData(
  svg: SVGSVGElement,
  model: Plot2DModel,
  geometry: Plot2DGeometry | null,
  clientX: number,
  clientY: number,
  clampToPlot: boolean,
): { x: number; y: number } | null {
  if (geometry === null) return null;
  const raw = clientToPlotRatios(svg, clientX, clientY, geometry);
  const xRatio = clampToPlot ? Math.min(1, Math.max(0, raw.xRatio)) : raw.xRatio;
  const yRatio = clampToPlot ? Math.min(1, Math.max(0, raw.yRatio)) : raw.yRatio;
  return {
    x: model.xView.min + xRatio * rangeSpan(model.xView),
    y: model.yView.max - yRatio * rangeSpan(model.yView),
  };
}

export function formatReadoutNumber(value: number, span: number): string {
  return formatTick(value, Math.max(1e-9, span / 200));
}

export function resolveCurveColor(
  curve: Curve2D | undefined,
  index: number,
  preset: PlotStylePreset,
): string {
  if (curve?.color !== undefined) return curve.color;
  return preset.curveColors[index % preset.curveColors.length] ?? preset.curveColors[0] ?? "#0284c7";
}

export function curveExpressionLabel(curve: Curve2D): string {
  if (curve.label !== undefined) return curve.label;
  if (curve.type === "function") return curve.y.length > 26 ? `y = ${curve.y.slice(0, 24)}…` : `y = ${curve.y}`;
  if (curve.type === "polar") return curve.r.length > 26 ? `r = ${curve.r.slice(0, 24)}…` : `r = ${curve.r}`;
  if (curve.type === "implicit") {
    const text = curve.expr.includes("=") ? curve.expr : `${curve.expr} = ${curve.iso ?? 0}`;
    return text.length > 28 ? `${text.slice(0, 26)}…` : text;
  }
  const combined = `(${curve.x}, ${curve.y})`;
  return combined.length > 28 ? `${combined.slice(0, 26)}…` : combined;
}

/** Finds the nearest visible curve or sampled point within SNAP_THRESHOLD_PX of the pointer. */
export function findNearestSnap(
  model: Plot2DModel,
  preset: PlotStylePreset,
  px: number,
  py: number,
  cursorX: number,
  geometry: Plot2DGeometry,
): SnapResult | null {
  const vars = new Float64Array(1 + model.paramValues.length);
  vars[0] = cursorX;
  for (let p = 0; p < model.paramValues.length; p += 1) vars[p + 1] = model.paramValues[p] ?? 0;
  let best: SnapResult | null = null;
  let bestDist = SNAP_THRESHOLD_PX;

  model.compiled.curves.forEach((compiledCurve, index) => {
    if (model.hiddenCurves.has(index)) return;
    const color = resolveCurveColor(model.compiled.spec.curves[index], index, preset);

    if (compiledCurve.type === "function") {
      const y = compiledCurve.y.evaluate(vars);
      if (!Number.isFinite(y)) return;
      const sy = geometry.mapY(y);
      if (sy < geometry.top - 4 || sy > geometry.bottom + 4) return;
      const dist = Math.abs(sy - py);
      if (dist < bestDist) {
        bestDist = dist;
        best = { curveIndex: index, x: cursorX, y, screenX: px, screenY: sy, color };
      }
      return;
    }

    const sampled = model.data[index];
    if (sampled === undefined) return;
    for (let i = 0; i + 1 < sampled.points.length; i += 2) {
      const cx = sampled.points[i];
      const cy = sampled.points[i + 1];
      if (cx === undefined || cy === undefined || !Number.isFinite(cx) || !Number.isFinite(cy)) continue;
      const sx = geometry.mapX(cx);
      const sy = geometry.mapY(cy);
      const dist = Math.hypot(sx - px, sy - py);
      if (dist < bestDist) {
        bestDist = dist;
        best = { curveIndex: index, x: cx, y: cy, screenX: sx, screenY: sy, color };
      }
    }
  });

  return best;
}

export interface Plot2DHudOptions {
  stage: HTMLDivElement;
  model: Plot2DModel;
  resources: ResourceBag;
  getPreset: () => PlotStylePreset;
  onZoomCenter: (factor: number) => void;
  onLegendToggle: () => void;
  onSeedModeChange: (enabled: boolean) => void;
}

/** Manages the 2D stage HUD (zoom/seed buttons, multi-curve legend, floating crosshair readout & SVG overlay). */
export class Plot2DHud {
  private readonly hudElement: HTMLDivElement;
  private readonly legendElement: HTMLDivElement;
  private readonly readoutElement: HTMLDivElement;
  private readonly readoutSwatch: HTMLSpanElement;
  private readonly readoutText: HTMLSpanElement;
  private vLine: SVGLineElement | null = null;
  private hLine: SVGLineElement | null = null;
  private halo: SVGCircleElement | null = null;
  private dot: SVGCircleElement | null = null;
  private crosshairAttached = false;
  private snapAttached = false;
  private hintTimer: number | null = null;
  private fadeTimer: number | null = null;
  private seedMode = false;

  constructor(private readonly options: Plot2DHudOptions) {
    const { stage, model, resources } = options;
    const swallow = (event: Event): void => { event.stopPropagation(); };

    const legend = stage.createDiv({ cls: "fastviz-legend" });
    legend.hidden = true;
    resources.listen(legend, "pointerdown", swallow);
    resources.listen(legend, "dblclick", swallow);
    resources.listen(legend, "click", (event) => {
      const target = event.target as HTMLElement | null;
      const chip = target !== null && typeof target.closest === "function"
        ? target.closest<HTMLButtonElement>("[data-curve-index]")
        : null;
      if (chip === null) return;
      event.stopPropagation();
      const index = Number(chip.dataset.curveIndex);
      if (!Number.isInteger(index) || index < 0) return;
      if (model.hiddenCurves.has(index)) model.hiddenCurves.delete(index);
      else model.hiddenCurves.add(index);
      this.rebuildLegend();
      this.options.onLegendToggle();
    });
    this.legendElement = legend;

    const hud = stage.createDiv({ cls: "fastviz-hud-2d" });
    resources.listen(hud, "pointerdown", swallow);
    resources.listen(hud, "dblclick", swallow);
    const uiStrings = getUiStrings();
    const hudStrings = uiStrings.hud;

    if (model.compiled.spec.vectorField !== undefined) {
      const seedTitle = uiStrings.locale === "en"
        ? "Drop streamline seed (tap plot)"
        : "投点模式（点击画布生成流线）";
      const seedBtn = hud.createEl("button", {
        cls: "fastviz-hud-btn fastviz-hud-seed",
        text: "✦",
        title: seedTitle,
        attr: { type: "button", "aria-label": seedTitle, "aria-pressed": "false" },
      });
      resources.listen(seedBtn, "click", (event) => {
        event.stopPropagation();
        this.seedMode = !this.seedMode;
        seedBtn.classList.toggle("is-active", this.seedMode);
        seedBtn.setAttribute("aria-pressed", String(this.seedMode));
        this.options.onSeedModeChange(this.seedMode);
      });
    }

    const zoomIn = hud.createEl("button", {
      cls: "fastviz-hud-btn",
      text: "+",
      title: hudStrings.zoomIn,
      attr: { type: "button", "aria-label": hudStrings.zoomIn },
    });
    resources.listen(zoomIn, "click", (event) => {
      event.stopPropagation();
      this.options.onZoomCenter(1 / 1.25);
    });

    const zoomOut = hud.createEl("button", {
      cls: "fastviz-hud-btn",
      text: "−",
      title: hudStrings.zoomOut,
      attr: { type: "button", "aria-label": hudStrings.zoomOut },
    });
    resources.listen(zoomOut, "click", (event) => {
      event.stopPropagation();
      this.options.onZoomCenter(1.25);
    });
    this.hudElement = hud;

    const readout = stage.createDiv({ cls: "fastviz-readout" });
    readout.hidden = true;
    const swatch = readout.createSpan({ cls: "fastviz-readout-dot" });
    swatch.hidden = true;
    const text = readout.createSpan({ cls: "fastviz-readout-text" });
    this.readoutElement = readout;
    this.readoutSwatch = swatch;
    this.readoutText = text;
  }

  get isSeedMode(): boolean {
    return this.seedMode;
  }

  rebuildLegend(): void {
    const curves = this.options.model.compiled.spec.curves;
    this.legendElement.replaceChildren();
    if (curves.length === 0 || (curves.length === 1 && curves[0]?.label === undefined)) {
      this.legendElement.hidden = true;
      return;
    }
    this.legendElement.hidden = false;
    const preset = this.options.getPreset();
    const hudStrings = getUiStrings().hud;
    curves.forEach((curve, index) => {
      const hidden = this.options.model.hiddenCurves.has(index);
      const chip = this.legendElement.createEl("button", {
        cls: `fastviz-legend-chip${hidden ? " is-muted" : ""}`,
        title: hidden ? hudStrings.toggleCurveShow : hudStrings.toggleCurveHide,
        attr: { type: "button", "aria-pressed": String(!hidden) },
      });
      chip.dataset.curveIndex = String(index);
      const dot = chip.createSpan({ cls: "fastviz-legend-dot" });
      applyCssProps(dot, { "--fv-swatch-color": resolveCurveColor(curve, index, preset) });
      chip.createSpan({ cls: "fastviz-legend-text", text: curveExpressionLabel(curve) });
    });
  }

  updateCrosshairAtClient(
    svg: SVGSVGElement,
    overlay: SVGGElement,
    geometry: Plot2DGeometry | null,
    clientX: number,
    clientY: number,
  ): void {
    if (geometry === null) return;
    const rect = svg.getBoundingClientRect();
    if (!(rect.width > 0) || !(rect.height > 0)) return;
    const px = (clientX - rect.left) * (geometry.width / rect.width);
    const py = (clientY - rect.top) * (geometry.height / rect.height);
    if (px < geometry.left || px > geometry.right || py < geometry.top || py > geometry.bottom) {
      this.clearCrosshair(overlay);
      return;
    }

    const { model } = this.options;
    const xSpan = rangeSpan(model.xView);
    const ySpan = rangeSpan(model.yView);
    const cursorX = model.xView.min + ((px - geometry.left) / geometry.plotWidth) * xSpan;
    const cursorY = model.yView.max - ((py - geometry.top) / geometry.plotHeight) * ySpan;
    const snap = findNearestSnap(model, this.options.getPreset(), px, py, cursorX, geometry);
    const targetX = snap !== null ? snap.screenX : px;
    const targetY = snap !== null ? snap.screenY : py;
    const doc = overlay.ownerDocument;

    if (this.vLine === null || this.hLine === null) {
      this.vLine = createSvgElement(doc, "line");
      this.vLine.setAttribute("class", "fastviz-crosshair");
      this.hLine = createSvgElement(doc, "line");
      this.hLine.setAttribute("class", "fastviz-crosshair");
    }
    if (!this.crosshairAttached) {
      overlay.append(this.vLine, this.hLine);
      this.crosshairAttached = true;
    }

    const sx = targetX.toFixed(2);
    const sy = targetY.toFixed(2);
    setSvgAttributes(this.vLine, { x1: sx, y1: geometry.top, x2: sx, y2: geometry.bottom });
    setSvgAttributes(this.hLine, { x1: geometry.left, y1: sy, x2: geometry.right, y2: sy });

    if (snap !== null) {
      if (this.halo === null || this.dot === null) {
        this.halo = createSvgElement(doc, "circle");
        this.halo.setAttribute("class", "fastviz-snap-halo");
        this.dot = createSvgElement(doc, "circle");
        this.dot.setAttribute("class", "fastviz-snap-dot");
      }
      if (!this.snapAttached) {
        overlay.append(this.halo, this.dot);
        this.snapAttached = true;
      }
      const cx = snap.screenX.toFixed(2);
      const cy = snap.screenY.toFixed(2);
      setSvgAttributes(this.halo, { cx, cy, r: 7, fill: snap.color });
      setSvgAttributes(this.dot, { cx, cy, r: 4.2, fill: snap.color });
    } else if (this.snapAttached) {
      this.halo?.remove();
      this.dot?.remove();
      this.snapAttached = false;
    }

    const xText = formatReadoutNumber(snap !== null ? snap.x : cursorX, xSpan);
    const yText = formatReadoutNumber(snap !== null ? snap.y : cursorY, ySpan);
    this.readoutText.textContent = `(${xText}, ${yText})`;
    if (snap !== null) {
      applyCssProps(this.readoutSwatch, { "--fv-swatch-color": snap.color });
      this.readoutSwatch.hidden = false;
    } else {
      this.readoutSwatch.hidden = true;
    }
    this.readoutElement.hidden = false;
  }

  clearCrosshair(overlay: SVGGElement | null): void {
    if (overlay !== null && (this.crosshairAttached || this.snapAttached)) overlay.replaceChildren();
    this.crosshairAttached = false;
    this.snapAttached = false;
    this.readoutElement.hidden = true;
  }

  showHint(message: string): void {
    const hint = this.options.stage.querySelector<HTMLDivElement>(".fastviz-hint");
    if (hint === null) return;
    const { resources } = this.options;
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

  dispose(): void {
    const { resources } = this.options;
    if (this.hintTimer !== null) {
      resources.clearTimeout(this.hintTimer);
      this.hintTimer = null;
    }
    if (this.fadeTimer !== null) {
      resources.clearTimeout(this.fadeTimer);
      this.fadeTimer = null;
    }
    this.hudElement.remove();
    this.legendElement.remove();
    this.readoutElement.remove();
  }
}
