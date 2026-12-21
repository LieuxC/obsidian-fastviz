import { getUiStrings } from "../../core/i18n";
import { formatTick } from "../../core/math";
import type { Plot2DModel } from "../../core/runtime/plotModel";
import type { ResourceBag } from "../../core/runtime/resourceBag";
import type { Curve2D, Range, ThemeInfo } from "../../core/types";
import { formatCurveLabels, resolveCurveAppearance, type PlotStylePreset } from "../styles";
import type { Plot2DGeometry } from "./axes2d";
import { applyCssProps, createSvgElement, setSvgAttributes } from "./svgUtil";

export const SNAP_THRESHOLD_PX = 28;
export const MIN_VIEW_SPAN = 1e-12;
export const MAX_VIEW_SPAN = 1e12;

export interface SnapResult {
  seriesId: string;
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
  return formatCurveLabels(curve, 0).shortLabel;
}

const SNAP_FALLBACK_THEME: ThemeInfo = {
  mode: "light",
  textColor: "#1e293b",
  mutedColor: "#64748b",
  gridColor: "#e2e8f0",
  accentColor: "#0284c7",
  backgroundColor: "#ffffff",
  fontFamily: "sans-serif",
};

/** Returns true iff cursorX lies inside a continuous finite sampled segment without crossing a NaN break or asymptote jump. */
function isOnContinuousFunctionSegment(
  points: Float64Array,
  cursorX: number,
  evalY: number,
  ySpan: number,
): boolean {
  const maxStepJump = Math.max(1e-6, ySpan * 1.5);
  for (let i = 0; i + 3 < points.length; i += 2) {
    const x0 = points[i];
    const y0 = points[i + 1];
    const x1 = points[i + 2];
    const y1 = points[i + 3];
    if (!Number.isFinite(x0) || !Number.isFinite(y0) || !Number.isFinite(x1) || !Number.isFinite(y1)) {
      continue;
    }
    const lo = x0 <= x1 ? x0 : x1;
    const hi = x0 <= x1 ? x1 : x0;
    if (cursorX >= lo - 1e-12 && cursorX <= hi + 1e-12) {
      if (Math.abs(y1 - y0) > maxStepJump) return false;
      const segMin = Math.min(y0, y1) - maxStepJump * 0.5;
      const segMax = Math.max(y0, y1) + maxStepJump * 0.5;
      return evalY >= segMin && evalY <= segMax;
    }
  }
  return false;
}

/** Finds the nearest visible curve or sampled point within SNAP_THRESHOLD_PX (CSS px) on continuous segments only. */
export function findNearestSnap(
  model: Plot2DModel,
  preset: PlotStylePreset,
  px: number,
  py: number,
  cursorX: number,
  geometry: Plot2DGeometry,
  theme: ThemeInfo = SNAP_FALLBACK_THEME,
): SnapResult | null {
  const vars = new Float64Array(1 + model.paramValues.length);
  vars[0] = cursorX;
  for (let p = 0; p < model.paramValues.length; p += 1) vars[p + 1] = model.paramValues[p] ?? 0;
  let best: SnapResult | null = null;
  let bestDist = SNAP_THRESHOLD_PX;
  const seriesCount = model.compiled.spec.curves.length;
  const ySpan = Math.max(1e-9, rangeSpan(model.yView));

  model.compiled.curves.forEach((compiledCurve, index) => {
    if (model.hiddenCurves.has(index)) return;
    const appearance = resolveCurveAppearance(model.compiled.spec.curves[index], index, seriesCount, preset, theme);
    const { color, seriesId } = appearance;

    if (compiledCurve.type === "function") {
      const sampled = model.data[index];
      if (sampled === undefined || sampled.points.length < 4) return;
      const y = compiledCurve.y.evaluate(vars);
      if (!Number.isFinite(y)) return;
      if (!isOnContinuousFunctionSegment(sampled.points, cursorX, y, ySpan)) return;
      const sy = geometry.mapY(y);
      if (sy < geometry.top - 4 || sy > geometry.bottom + 4) return;
      const dist = Math.abs(sy - py);
      if (dist < bestDist) {
        bestDist = dist;
        best = { seriesId, curveIndex: index, x: cursorX, y, screenX: px, screenY: sy, color };
      }
      return;
    }

    const sampled = model.data[index];
    if (sampled === undefined) return;
    const pts = sampled.points;
    for (let i = 0; i + 3 < pts.length; i += 2) {
      const x0 = pts[i];
      const y0 = pts[i + 1];
      const x1 = pts[i + 2];
      const y1 = pts[i + 3];
      if (!Number.isFinite(x0) || !Number.isFinite(y0) || !Number.isFinite(x1) || !Number.isFinite(y1)) continue;
      const sx0 = geometry.mapX(x0);
      const sy0 = geometry.mapY(y0);
      const sx1 = geometry.mapX(x1);
      const sy1 = geometry.mapY(y1);
      const segDx = sx1 - sx0;
      const segDy = sy1 - sy0;
      const lenSq = segDx * segDx + segDy * segDy;
      const t = lenSq > 1e-6
        ? Math.min(1, Math.max(0, ((px - sx0) * segDx + (py - sy0) * segDy) / lenSq))
        : 0;
      const sx = sx0 + t * segDx;
      const sy = sy0 + t * segDy;
      const dist = Math.hypot(sx - px, sy - py);
      if (dist < bestDist) {
        bestDist = dist;
        best = {
          seriesId,
          curveIndex: index,
          x: x0 + t * (x1 - x0),
          y: y0 + t * (y1 - y0),
          screenX: sx,
          screenY: sy,
          color,
        };
      }
    }
  });

  return best;
}

export interface PlacementRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type ReadoutPlacement =
  | { placement: "tr" | "tl" | "br" | "bl"; left: number; top: number }
  | { placement: "docked" };

function rectsOverlap(a: PlacementRect, b: PlacementRect): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

/**
 * Tests candidate floating readout corners (top-right, top-left, bottom-right, bottom-left)
 * against stage bounds, pointer exclusion box, and reserved zones; falls back to bottom status bar.
 */
export function chooseReadoutPlacement(
  stageW: number,
  stageH: number,
  pointerX: number,
  pointerY: number,
  readoutW: number,
  readoutH: number,
  exclusions: readonly PlacementRect[] = [],
): ReadoutPlacement {
  const pad = 8;
  const bottomSafe = 28;
  const usableW = stageW - pad * 2;
  const usableH = stageH - pad - bottomSafe;
  if (readoutW > usableW || readoutH > usableH || stageW < 180 || stageH < 96) {
    return { placement: "docked" };
  }
  const pointerBox: PlacementRect = { x: pointerX - 18, y: pointerY - 18, width: 36, height: 36 };
  const candidates: Array<{ placement: "tr" | "tl" | "br" | "bl"; left: number; top: number }> = [
    { placement: "tr", left: stageW - pad - readoutW, top: pad },
    { placement: "tl", left: pad, top: pad },
    { placement: "br", left: stageW - pad - readoutW, top: stageH - bottomSafe - readoutH },
    { placement: "bl", left: pad, top: stageH - bottomSafe - readoutH },
  ];
  for (const cand of candidates) {
    if (cand.left < pad || cand.top < pad || cand.left + readoutW > stageW - pad || cand.top + readoutH > stageH - bottomSafe) {
      continue;
    }
    const box: PlacementRect = { x: cand.left, y: cand.top, width: readoutW, height: readoutH };
    if (rectsOverlap(box, pointerBox)) continue;
    let blocked = false;
    for (const ex of exclusions) {
      if (rectsOverlap(box, ex)) {
        blocked = true;
        break;
      }
    }
    if (!blocked) return cand;
  }
  return { placement: "docked" };
}

export interface Plot2DLegendDescriptor {
  readonly seriesId: string;
  readonly index: number;
  readonly label: string;
  readonly fullLabel: string;
  readonly color: string;
  readonly strokeWidth: number;
  readonly dashArray: string | null;
  readonly opacity: number;
  readonly hidden: boolean;
}

export interface Plot2DHudOptions {
  root?: HTMLDivElement;
  stage: HTMLDivElement;
  legendBar?: HTMLDivElement;
  hint?: HTMLDivElement;
  statusBar?: HTMLDivElement;
  model: Plot2DModel;
  resources: ResourceBag;
  getPreset: () => PlotStylePreset;
  getTheme?: () => ThemeInfo;
  onZoomCenter: (factor: number) => void;
  onLegendToggle: () => void;
  onLegendFocus?: (curveIndex: number | null) => void;
  onSeedModeChange: (enabled: boolean) => void;
}

/** Manages the 2D stage HUD (zoom/seed buttons, multi-curve legend, floating crosshair readout & SVG overlay). */
export class Plot2DHud {
  private readonly hudElement: HTMLDivElement;
  private readonly legendHost: HTMLDivElement;
  private readonly legendIsExternal: boolean;
  private readonly legendElement: HTMLDivElement;
  private legendChips: Array<{
    button: HTMLButtonElement;
    line: SVGLineElement;
    stateIcon: HTMLSpanElement;
    textSpan: HTMLSpanElement;
    index: number;
  }> = [];
  private legendExpandBtn: HTMLButtonElement | null = null;
  private legendExpanded = false;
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
  private readoutPinned = false;
  private readonly statusBarElement: HTMLDivElement | null;
  private readonly hintElement: HTMLDivElement | null;

  constructor(private readonly options: Plot2DHudOptions) {
    const { root, stage, model, resources } = options;
    const swallow = (event: Event): void => { event.stopPropagation(); };

    const externalLegendBar = options.legendBar
      ?? root?.querySelector<HTMLDivElement>(".fastviz-legend-bar")
      ?? null;
    this.legendHost = externalLegendBar ?? stage;
    this.legendIsExternal = externalLegendBar !== null;
    const legend = this.legendHost.createDiv({
      cls: this.legendIsExternal ? "fastviz-legend is-external" : "fastviz-legend",
    });
    legend.hidden = true;
    resources.listen(legend, "pointerdown", swallow);
    resources.listen(legend, "dblclick", swallow);
    resources.listen(legend, "click", (event) => {
      const target = event.target as HTMLElement | null;
      const expandBtn = target !== null && typeof target.closest === "function"
        ? target.closest<HTMLButtonElement>(".fastviz-legend-expand")
        : null;
      if (expandBtn !== null) {
        event.stopPropagation();
        this.legendExpanded = !this.legendExpanded;
        this.syncLegendOverflow();
        return;
      }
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
    resources.listen(legend, "pointerover", (event) => {
      const target = event.target as HTMLElement | null;
      const chip = target !== null && typeof target.closest === "function"
        ? target.closest<HTMLButtonElement>("[data-curve-index]")
        : null;
      if (chip === null) return;
      const index = Number(chip.dataset.curveIndex);
      if (Number.isInteger(index) && !model.hiddenCurves.has(index)) {
        this.options.onLegendFocus?.(index);
      }
    });
    resources.listen(legend, "pointerleave", () => {
      this.options.onLegendFocus?.(null);
    });
    resources.listen(legend, "focusin", (event) => {
      const target = event.target as HTMLElement | null;
      const chip = target !== null && typeof target.closest === "function"
        ? target.closest<HTMLButtonElement>("[data-curve-index]")
        : null;
      if (chip === null) return;
      const index = Number(chip.dataset.curveIndex);
      if (Number.isInteger(index) && !model.hiddenCurves.has(index)) {
        this.options.onLegendFocus?.(index);
      }
    });
    resources.listen(legend, "focusout", () => {
      this.options.onLegendFocus?.(null);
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
    this.statusBarElement = options.statusBar
      ?? options.root?.querySelector<HTMLDivElement>(".fastviz-status-bar")
      ?? null;
    this.hintElement = options.hint
      ?? this.statusBarElement?.querySelector<HTMLDivElement>(".fastviz-hint")
      ?? options.root?.querySelector<HTMLDivElement>(".fastviz-hint")
      ?? options.stage.querySelector<HTMLDivElement>(".fastviz-hint")
      ?? null;
    resources.listen(readout, "click", (event) => {
      if (!this.readoutPinned) return;
      event.stopPropagation();
      this.readoutPinned = false;
      this.readoutElement.classList.remove("is-pinned");
      this.readoutElement.hidden = true;
      this.syncStatusBarVisibility();
    });
  }

  get isSeedMode(): boolean {
    return this.seedMode;
  }

  get isPinned(): boolean {
    return this.readoutPinned;
  }

  setPinned(pinned: boolean): void {
    this.readoutPinned = pinned;
    this.readoutElement.classList.toggle("is-pinned", pinned);
  }

  private syncStatusBarVisibility(): void {
    if (this.statusBarElement === null) return;
    const hint = this.hintElement;
    const hintVisible = hint !== null
      && !hint.hidden
      && (hint.parentElement === this.statusBarElement || this.options.hint === hint);
    const dockedReadoutVisible = this.readoutElement.classList.contains("is-docked")
      && !this.readoutElement.hidden;
    this.statusBarElement.hidden = !hintVisible && !dockedReadoutVisible;
  }

  private positionReadout(pointerX: number, pointerY: number, geometry: Plot2DGeometry): void {
    const stageW = this.options.stage.clientWidth || geometry.width;
    const stageH = this.options.stage.clientHeight || geometry.height;
    const roW = Math.max(96, this.readoutElement.offsetWidth || 124);
    const roH = Math.max(24, this.readoutElement.offsetHeight || 26);
    const exclusions: PlacementRect[] = [];
    const hudW = this.hudElement.offsetWidth || 72;
    const hudH = this.hudElement.offsetHeight || 34;
    exclusions.push({ x: stageW - hudW - 14, y: 6, width: hudW + 10, height: hudH + 10 });
    const badge = this.options.stage.querySelector<HTMLElement>(".fastviz-badge");
    if (badge !== null && !badge.hidden) {
      exclusions.push({ x: 6, y: 6, width: (badge.offsetWidth || 84) + 8, height: (badge.offsetHeight || 24) + 8 });
    }
    const placement = chooseReadoutPlacement(stageW, stageH, pointerX, pointerY, roW, roH, exclusions);
    if (placement.placement === "docked" && this.statusBarElement !== null) {
      if (this.readoutElement.parentElement !== this.statusBarElement) {
        this.statusBarElement.append(this.readoutElement);
      }
      this.readoutElement.classList.remove("is-positioned");
      this.readoutElement.classList.add("is-docked");
    } else {
      if (this.readoutElement.parentElement !== this.options.stage) {
        this.options.stage.append(this.readoutElement);
      }
      this.readoutElement.classList.remove("is-docked");
      if (placement.placement !== "docked") {
        this.readoutElement.classList.add("is-positioned");
        applyCssProps(this.readoutElement, {
          "--fv-ro-left": `${Math.round(placement.left)}px`,
          "--fv-ro-top": `${Math.round(placement.top)}px`,
        });
      }
    }
    this.syncStatusBarVisibility();
  }

  getLegendDescriptors(): readonly Plot2DLegendDescriptor[] {
    const curves = this.options.model.compiled.spec.curves;
    const preset = this.options.getPreset();
    const theme = this.options.getTheme?.() ?? SNAP_FALLBACK_THEME;
    return curves.map((curve, index) => {
      const app = resolveCurveAppearance(curve, index, curves.length, preset, theme);
      return {
        seriesId: app.seriesId,
        index,
        label: app.shortLabel,
        fullLabel: app.fullLabel,
        color: app.color,
        strokeWidth: app.strokeWidth,
        dashArray: app.dashArray,
        opacity: app.opacity,
        hidden: this.options.model.hiddenCurves.has(index),
      };
    });
  }

  private syncLegendOverflow(): void {
    const total = this.legendChips.length;
    const hasOverflow = total > 4;
    this.legendElement.classList.toggle("is-expanded", this.legendExpanded);
    this.legendChips.forEach((entry, i) => {
      entry.button.classList.toggle("is-narrow-overflow", hasOverflow && !this.legendExpanded && i >= 4);
    });
    if (this.legendExpandBtn !== null) {
      if (!hasOverflow) {
        this.legendExpandBtn.hidden = true;
      } else {
        this.legendExpandBtn.hidden = false;
        const isEn = getUiStrings().locale === "en";
        this.legendExpandBtn.textContent = this.legendExpanded
          ? (isEn ? "Show fewer" : "收起图例")
          : (isEn ? `Show all ${total}` : `显示全部 ${total} 项`);
        this.legendExpandBtn.setAttribute("aria-expanded", String(this.legendExpanded));
      }
    }
  }

  rebuildLegend(): void {
    const curves = this.options.model.compiled.spec.curves;
    if (curves.length === 0 || (curves.length === 1 && curves[0]?.label === undefined)) {
      this.legendElement.replaceChildren();
      this.legendChips = [];
      this.legendExpandBtn = null;
      this.legendElement.hidden = true;
      if (this.legendIsExternal) this.legendHost.hidden = true;
      return;
    }
    this.legendElement.hidden = false;
    if (this.legendIsExternal) this.legendHost.hidden = false;

    const preset = this.options.getPreset();
    const theme = this.options.getTheme?.() ?? SNAP_FALLBACK_THEME;
    const uiStrings = getUiStrings();
    const hudStrings = uiStrings.hud;
    const doc = this.legendElement.ownerDocument;

    // Update chips in place when series count matches so keyboard focus is preserved on toggle/theme switch
    const canReuse = this.legendChips.length === curves.length;
    if (!canReuse) {
      this.legendElement.replaceChildren();
      this.legendChips = [];
      this.legendExpandBtn = null;
      curves.forEach((_curve, index) => {
        const chip = this.legendElement.createEl("button", {
          cls: "fastviz-legend-chip",
          attr: { type: "button" },
        });
        chip.dataset.curveIndex = String(index);
        const svgSample = createSvgElement(doc, "svg");
        svgSample.classList.add("fastviz-legend-sample");
        setSvgAttributes(svgSample, {
          viewBox: "0 0 28 12",
          width: 28,
          height: 12,
          "aria-hidden": "true",
        });
        const line = createSvgElement(doc, "line");
        setSvgAttributes(line, {
          x1: 2,
          y1: 6,
          x2: 26,
          y2: 6,
          "stroke-linecap": "round",
        });
        svgSample.append(line);
        chip.append(svgSample);
        const stateIcon = chip.createSpan({
          cls: "fastviz-legend-state",
          attr: { "aria-hidden": "true" },
        });
        const textSpan = chip.createSpan({ cls: "fastviz-legend-text" });
        this.legendChips.push({ button: chip, line, stateIcon, textSpan, index });
      });
      if (curves.length > 4) {
        this.legendExpandBtn = this.legendElement.createEl("button", {
          cls: "fastviz-legend-expand",
          attr: { type: "button", "aria-expanded": String(this.legendExpanded) },
        });
      }
    }

    curves.forEach((curve, index) => {
      const entry = this.legendChips[index];
      if (entry === undefined) return;
      const app = resolveCurveAppearance(curve, index, curves.length, preset, theme);
      const hidden = this.options.model.hiddenCurves.has(index);
      entry.button.classList.toggle("is-muted", hidden);
      entry.button.dataset.seriesId = app.seriesId;
      entry.button.dataset.seriesColor = app.color;
      entry.button.dataset.dashArray = app.dashArray ?? "solid";
      entry.button.setAttribute("aria-pressed", String(!hidden));
      const actionHint = hidden ? hudStrings.toggleCurveShow : hudStrings.toggleCurveHide;
      const lowContrastNote = app.lowContrastColor
        ? (uiStrings.locale === "en" ? " (low contrast)" : "（低对比度）")
        : "";
      const dashNote = app.dashArray !== null
        ? (uiStrings.locale === "en" ? " [dashed]" : " [虚线]")
        : "";
      entry.button.title = `${app.fullLabel}${dashNote}${lowContrastNote} — ${actionHint}`;
      entry.button.setAttribute("aria-label", `${app.fullLabel}${dashNote}${lowContrastNote} — ${actionHint}`);

      setSvgAttributes(entry.line, {
        stroke: app.color,
        "stroke-width": Math.min(3.2, Math.max(1.8, app.strokeWidth)).toFixed(2),
        "stroke-opacity": app.opacity.toFixed(2),
      });
      if (app.dashArray !== null) entry.line.setAttribute("stroke-dasharray", app.dashArray);
      else entry.line.removeAttribute("stroke-dasharray");

      entry.stateIcon.textContent = hidden ? "⊘" : "";
      entry.stateIcon.hidden = !hidden;
      entry.textSpan.textContent = app.shortLabel;
    });

    this.syncLegendOverflow();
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
    const snap = findNearestSnap(
      model,
      this.options.getPreset(),
      px,
      py,
      cursorX,
      geometry,
      this.options.getTheme?.() ?? SNAP_FALLBACK_THEME,
    );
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
    this.positionReadout(targetX, targetY, geometry);
  }

  clearCrosshair(overlay: SVGGElement | null): void {
    if (overlay !== null && (this.crosshairAttached || this.snapAttached)) overlay.replaceChildren();
    this.crosshairAttached = false;
    this.snapAttached = false;
    this.readoutPinned = false;
    this.readoutElement.classList.remove("is-pinned");
    this.readoutElement.hidden = true;
    this.syncStatusBarVisibility();
  }

  showHint(message: string): void {
    const hint = this.hintElement ?? this.options.stage.querySelector<HTMLDivElement>(".fastviz-hint");
    if (hint === null) return;
    const { resources } = this.options;
    if (this.hintTimer !== null) resources.clearTimeout(this.hintTimer);
    if (this.fadeTimer !== null) resources.clearTimeout(this.fadeTimer);
    hint.textContent = message;
    hint.hidden = false;
    hint.classList.add("fastviz-hint-visible");
    this.syncStatusBarVisibility();
    this.hintTimer = resources.timeout(() => {
      this.hintTimer = null;
      hint.classList.remove("fastviz-hint-visible");
      this.fadeTimer = resources.timeout(() => {
        this.fadeTimer = null;
        hint.hidden = true;
        this.syncStatusBarVisibility();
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
    this.legendChips = [];
    this.legendExpandBtn = null;
    if (this.legendIsExternal) this.legendHost.hidden = true;
    this.readoutElement.remove();
    this.syncStatusBarVisibility();
  }
}
