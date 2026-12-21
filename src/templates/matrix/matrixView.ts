import { getActiveLocale } from "../../core/i18n";
import { ResourceBag } from "../../core/runtime/resourceBag";
import {
  STYLE_DEFAULT_COLORMAP,
  type Colormap,
  type PlotStyle,
  type ReadoutValue,
} from "../../core/types";
import { getPlotStylePreset, getSandboxStylePalette } from "../../render/styles";
import { createSvgElement, setSvgAttributes } from "../../render/svg/svgUtil";
import { pickAccessibleTextColor } from "../../render/theme";
import type { TemplateInstance, TemplateIO } from "../index";
import { createTemplateFrame, type TemplateFrameElements } from "../shared/templateFrame";
import {
  computeNumericRange,
  formatCellValue,
  formatDotProductExpansion,
  isMissingOrNonNumericCell,
  measureTextWidthUnits,
  normalizeHeatmapValue,
  resolveHeatmapScales,
  sampleHeatmapCellStyle,
  type HeatmapLegendGroup,
  type HeatmapScaleDescriptor,
} from "./matrixMath";
import type { MatrixBlockSpec, MatrixBrackets, MatrixViewSpec } from "./schema";

interface MatrixCellRef {
  readonly matrixIndex: number;
  readonly row: number;
  readonly col: number;
  readonly rect: SVGRectElement;
  readonly innerRing: SVGRectElement | null;
  readonly baseFill: string;
  readonly baseStroke: string;
  readonly baseStrokeWidth: number;
}

interface MatrixHeaderRef {
  readonly matrixIndex: number;
  readonly kind: "row" | "col";
  readonly index: number;
  readonly text: SVGTextElement;
  readonly baseFill: string;
}

interface MatrixFrameIndicatorRef {
  readonly matrixIndex: number;
  readonly kind: "row" | "col";
  readonly index: number;
  readonly rect: SVGRectElement;
}

function ownerResizeObserver(win: Window | null): typeof ResizeObserver | null {
  if (win === null) return null;
  return (win as Window & { ResizeObserver?: typeof ResizeObserver }).ResizeObserver ?? null;
}

interface ActiveCell {
  readonly matrixIndex: number;
  readonly row: number;
  readonly col: number;
}

interface MatrixSnapshot {
  style: PlotStyle;
  pinned: ActiveCell | null;
}

function isZh(): boolean {
  return getActiveLocale() !== "en";
}

function hexWithAlpha(hex: string, alpha: number): string {
  const cleaned = hex.trim().replace(/^#/, "");
  if (cleaned.length === 6) {
    const r = Number.parseInt(cleaned.slice(0, 2), 16);
    const g = Number.parseInt(cleaned.slice(2, 4), 16);
    const b = Number.parseInt(cleaned.slice(4, 6), 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }
  }
  return hex;
}

interface BlockLayout {
  cellW: number;
  cellH: number;
  rowLabelW: number;
  colLabelH: number;
  bracketPad: number;
  titleH: number;
  legendH: number;
  gridW: number;
  gridH: number;
  contentW: number;
  totalW: number;
  totalH: number;
  rotateColLabels: boolean;
  attachedLegend: HeatmapLegendGroup | null;
}

function measureLegendMinWidth(group: HeatmapLegendGroup, showPrefix: boolean): number {
  const prefix = showPrefix ? `${group.labels.join(" / ")}: ` : "";
  if (group.domain === null) {
    return Math.ceil(measureTextWidthUnits(`${prefix}No numeric values`) * 7.2 + 24);
  }
  if (group.domain.isConstant) {
    return Math.ceil(measureTextWidthUnits(`${prefix}Constant ${group.minLabel ?? ""}`) * 7.2 + 44);
  }
  const leftW = measureTextWidthUnits(`${prefix}${group.minLabel ?? ""}`) * 7.2 + 12;
  const rightW = measureTextWidthUnits(group.maxLabel ?? "") * 7.2 + 12;
  return Math.ceil(leftW + 96 + rightW);
}

function measureBlockLayout(
  block: MatrixBlockSpec,
  precision: number,
  attachedLegend: HeatmapLegendGroup | null,
  showLegendPrefix: boolean,
): BlockLayout {
  let maxTokenUnits = 2;
  for (const row of block.data) {
    for (const cell of row) {
      const units = measureTextWidthUnits(formatCellValue(cell, precision));
      if (units > maxTokenUnits) maxTokenUnits = units;
    }
  }
  const baseCellW = block.heatmap
    ? Math.max(44, Math.min(76, Math.ceil(maxTokenUnits * 8.2 + 18)))
    : Math.max(40, Math.min(92, Math.ceil(maxTokenUnits * 8.4 + 20)));
  const cellW = block.cols > 10 ? Math.max(42, Math.min(baseCellW, 56)) : baseCellW;
  const cellH = block.rows > 10 ? 32 : (block.heatmap ? 38 : 34);

  let rowLabelW = 0;
  if (block.rowLabels !== null && block.rowLabels.length > 0) {
    const maxRowUnits = Math.max(...block.rowLabels.map((s) => measureTextWidthUnits(s)));
    rowLabelW = Math.min(132, Math.max(36, Math.ceil(maxRowUnits * 7.4 + 14)));
  }

  let colLabelH = 0;
  let rotateColLabels = false;
  if (block.colLabels !== null && block.colLabels.length > 0) {
    const maxColUnits = Math.max(...block.colLabels.map((s) => measureTextWidthUnits(s)));
    rotateColLabels = maxColUnits * 7.2 > cellW - 4;
    colLabelH = rotateColLabels ? Math.min(82, Math.max(40, Math.ceil(maxColUnits * 5.6 + 16))) : 26;
  }

  const bracketPad = block.brackets === "none" ? 6 : (block.brackets === "norm" ? 18 : 14);
  const titleH = block.label !== null ? 26 : 0;
  const titleW = block.label !== null ? Math.ceil(measureTextWidthUnits(block.label) * 7.8 + 16) : 0;
  const legendH = attachedLegend !== null
    ? (attachedLegend.zeroFraction !== null && attachedLegend.domain !== null && !attachedLegend.domain.isConstant ? 38 : 30)
    : 0;
  const legendW = attachedLegend !== null ? measureLegendMinWidth(attachedLegend, showLegendPrefix) : 0;

  const gridW = block.cols * cellW;
  const gridH = block.rows * cellH;
  const contentW = rowLabelW + bracketPad * 2 + gridW;
  const totalW = Math.max(contentW, titleW, legendW);
  const totalH = titleH + colLabelH + gridH + legendH;

  return {
    cellW,
    cellH,
    rowLabelW,
    colLabelH,
    bracketPad,
    titleH,
    legendH,
    gridW,
    gridH,
    contentW,
    totalW,
    totalH,
    rotateColLabels,
    attachedLegend,
  };
}

function appendBrackets(
  parent: SVGGElement,
  brackets: MatrixBrackets,
  gridX: number,
  gridY: number,
  gridW: number,
  gridH: number,
  strokeColor: string,
): void {
  if (brackets === "none") return;

  const leftX = gridX - 7;
  const rightX = gridX + gridW + 7;
  const topY = gridY - 2;
  const botY = gridY + gridH + 2;
  const hook = 7;

  const makePath = (d: string): void => {
    const path = createSvgElement("path");
    setSvgAttributes(path, {
      class: "fv-matrix-bracket",
      d,
      fill: "none",
      stroke: strokeColor,
      "stroke-width": 1.8,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
    });
    parent.append(path);
  };

  if (brackets === "square") {
    makePath(`M ${leftX + hook} ${topY} L ${leftX} ${topY} L ${leftX} ${botY} L ${leftX + hook} ${botY}`);
    makePath(`M ${rightX - hook} ${topY} L ${rightX} ${topY} L ${rightX} ${botY} L ${rightX - hook} ${botY}`);
  } else if (brackets === "round") {
    const curve = Math.min(14, Math.max(7, gridH * 0.14));
    makePath(`M ${leftX + hook} ${topY} Q ${leftX - curve * 0.45} ${(topY + botY) / 2} ${leftX + hook} ${botY}`);
    makePath(`M ${rightX - hook} ${topY} Q ${rightX + curve * 0.45} ${(topY + botY) / 2} ${rightX - hook} ${botY}`);
  } else if (brackets === "det") {
    makePath(`M ${leftX + 2} ${topY} L ${leftX + 2} ${botY}`);
    makePath(`M ${rightX - 2} ${topY} L ${rightX - 2} ${botY}`);
  } else if (brackets === "norm") {
    makePath(`M ${leftX} ${topY} L ${leftX} ${botY} M ${leftX + 4} ${topY} L ${leftX + 4} ${botY}`);
    makePath(`M ${rightX - 4} ${topY} L ${rightX - 4} ${botY} M ${rightX} ${topY} L ${rightX} ${botY}`);
  }
}

export class MatrixViewInstance implements TemplateInstance {
  private readonly spec: MatrixViewSpec;
  private readonly io: TemplateIO;
  private frame: TemplateFrameElements | null = null;
  private hostEl: HTMLElement | null = null;
  private resources: ResourceBag | null = null;
  private svgResources: ResourceBag | null = null;
  private style: PlotStyle;

  private cellRefs: MatrixCellRef[] = [];
  private headerRefs: MatrixHeaderRef[] = [];
  private indicatorRefs: MatrixFrameIndicatorRef[] = [];
  private scaleByBlockIndex: Array<HeatmapScaleDescriptor | null> = [];
  private legendGroups: HeatmapLegendGroup[] = [];
  private hovered: ActiveCell | null = null;
  private pinned: ActiveCell | null = null;
  private lastStageWidth = 0;

  constructor(spec: MatrixViewSpec, io: TemplateIO) {
    this.spec = spec;
    this.io = io;
    this.style = spec.style ?? io.services.settings().defaultPlotStyle;
  }

  mount(host: HTMLElement): void {
    this.dispose();
    this.hostEl = host;
    const resources = new ResourceBag(this.io.services.diagnostics);
    this.resources = resources;

    const frame = createTemplateFrame(host, {
      kind: "matrix",
      title: this.spec.title,
      subtitle: this.spec.subtitle,
      ariaLabel: this.spec.title ?? "Matrix visualization",
      height: this.spec.height,
      minHeight: 140,
      style: this.style,
      diagnostics: this.io.services.diagnostics,
      scheduler: this.io.services.scheduler,
      visibility: this.io.services.visibility,
      isMobile: Boolean(this.io.services.isMobile),
      onStyleChange: (nextStyle) => {
        this.style = nextStyle;
        this.render(true);
      },
      onReset: () => {
        this.pinned = null;
        this.hovered = null;
        this.applyHighlights();
        this.updateReadouts();
      },
      onCopyPng: this.io.onCopyPng !== undefined
        ? () => {
          void this.io.onCopyPng?.(frame.staticLayer);
        }
        : undefined,
      onExportPng: this.io.onExportPng !== undefined
        ? (opts) => {
          void this.io.onExportPng?.(frame.staticLayer, "matrix", opts);
        }
        : undefined,
    });
    this.frame = frame;

    resources.add(
      this.io.services.theme.subscribe(() => {
        this.render(true);
      }),
    );

    const Observer = ownerResizeObserver(frame.stage.ownerDocument?.defaultView ?? null);
    if (Observer !== null) {
      const observer = new Observer((entries) => {
        const w = Math.round(entries[0]?.contentRect.width ?? frame.stage.clientWidth ?? 0);
        if (w > 0 && Math.abs(w - this.lastStageWidth) >= 12) {
          this.render(false);
        }
      });
      observer.observe(frame.stage);
      resources.observe(observer);
    }

    this.render(false);
  }

  dispose(): void {
    this.svgResources?.dispose();
    this.svgResources = null;
    this.resources?.dispose();
    this.resources = null;
    this.frame?.dispose();
    this.frame = null;
    this.hostEl = null;
    this.cellRefs = [];
    this.headerRefs = [];
    this.indicatorRefs = [];
    this.lastStageWidth = 0;
  }

  snapshot(): MatrixSnapshot {
    return {
      style: this.style,
      pinned: this.pinned,
    };
  }

  restore(snapshot: unknown): void {
    if (typeof snapshot !== "object" || snapshot === null) return;
    const snap = snapshot as Partial<MatrixSnapshot>;
    let styleChanged = false;
    if (typeof snap.style === "string" && snap.style !== this.style) {
      this.style = snap.style;
      this.frame?.setStyle(this.style);
      styleChanged = true;
    }
    if (snap.pinned !== undefined) {
      this.pinned = snap.pinned;
    }
    if (this.frame !== null) {
      if (styleChanged || this.cellRefs.length === 0) {
        this.render(true);
      } else {
        this.applyHighlights();
        this.updateReadouts();
      }
    }
  }

  private effectiveColormap(block: MatrixBlockSpec): Colormap {
    return block.colormap ?? this.spec.colormap ?? STYLE_DEFAULT_COLORMAP[this.style];
  }

  private buildHeatmapScales(): {
    scaleByBlockIndex: Array<HeatmapScaleDescriptor | null>;
    legendGroups: HeatmapLegendGroup[];
  } {
    return resolveHeatmapScales(
      this.spec.matrices.map((block) => ({
        blockId: block.id,
        label: block.label ?? block.id,
        heatmap: block.heatmap,
        colormap: this.effectiveColormap(block),
        data: block.data,
      })),
      this.spec.heatmapScale,
      this.spec.precision,
    );
  }

  private render(preserveCamera: boolean): void {
    const frame = this.frame;
    if (frame === null) return;

    this.svgResources?.dispose();
    const svgRes = new ResourceBag(this.io.services.diagnostics);
    this.svgResources = svgRes;
    this.cellRefs = [];
    this.headerRefs = [];
    this.indicatorRefs = [];

    const theme = this.io.services.theme.current;
    const palette = getSandboxStylePalette(this.style, theme);

    const monoFont = "var(--font-monospace, ui-monospace, SFMono-Regular, Menlo, monospace)";
    const uiFont = theme.fontFamily || "sans-serif";
    const zh = isZh();

    const { scaleByBlockIndex, legendGroups } = this.buildHeatmapScales();
    this.scaleByBlockIndex = scaleByBlockIndex;
    this.legendGroups = legendGroups;

    const showLegendPrefix = legendGroups.length > 1 || this.spec.matrices.length > 1;
    const attachedByBlockId = new Map<string, HeatmapLegendGroup>();
    const sharedLegends: HeatmapLegendGroup[] = [];
    for (const group of legendGroups) {
      if (group.blockIds.length === 1) {
        attachedByBlockId.set(group.blockIds[0], group);
      } else {
        sharedLegends.push(group);
      }
    }

    const layouts = this.spec.matrices.map((b) =>
      measureBlockLayout(b, this.spec.precision, attachedByBlockId.get(b.id) ?? null, showLegendPrefix),
    );
    const eq = this.spec.equation;
    const opSymbol = eq?.op === "*" ? "×" : (eq?.op === "-" ? "−" : "+");
    const opGap = eq !== null ? 36 : 26;
    const padX = 16;
    const padY = 16;
    const rowGap = 20;

    const measuredStageW = Math.round(
      frame.stage.clientWidth || frame.root.clientWidth || this.hostEl?.clientWidth || 0,
    );
    this.lastStageWidth = measuredStageW;
    const availableW = measuredStageW > 0 ? Math.max(260, measuredStageW - 8) : 640;

    // Pack complete matrix blocks into rows, wrapping cleanly when container is narrow
    interface MatrixRowPlan {
      readonly indices: number[];
      readonly trailingOp: string | null;
      readonly leadingOp: string | null;
      readonly width: number;
      readonly maxTopH: number;
      readonly maxGridH: number;
      readonly maxLegendH: number;
      readonly height: number;
    }

    const rawRows: number[][] = [];
    let curRow: number[] = [];
    let curW = 0;
    for (let i = 0; i < layouts.length; i += 1) {
      const nextW = layouts[i].totalW + (layouts[i].rotateColLabels ? 20 : 0);
      const needed = curRow.length === 0 ? nextW : curW + opGap + nextW;
      if (curRow.length > 0 && needed + padX * 2 > availableW) {
        rawRows.push(curRow);
        curRow = [i];
        curW = nextW;
      } else {
        curRow.push(i);
        curW = needed;
      }
    }
    if (curRow.length > 0) rawRows.push(curRow);

    const rowPlans: MatrixRowPlan[] = rawRows.map((indices, rIdx) => {
      const firstIdx = indices[0];
      const lastIdx = indices[indices.length - 1];
      const leadingOp = eq !== null && rIdx > 0 && firstIdx === eq.resultIndex ? "=" : null;
      const trailingOp = eq !== null && rIdx < rawRows.length - 1 && lastIdx === eq.leftIndex ? opSymbol : null;
      const blocksW = indices.reduce((acc, idx) => acc + layouts[idx].totalW, 0)
        + Math.max(0, indices.length - 1) * opGap
        + (layouts[lastIdx]?.rotateColLabels ? 20 : 0)
        + (leadingOp !== null ? 24 : 0)
        + (trailingOp !== null ? 24 : 0);
      const maxTopH = Math.max(...indices.map((idx) => layouts[idx].titleH + layouts[idx].colLabelH));
      const maxGridH = Math.max(...indices.map((idx) => layouts[idx].gridH));
      const maxLegendH = Math.max(...indices.map((idx) => layouts[idx].legendH));
      return {
        indices,
        trailingOp,
        leadingOp,
        width: blocksW,
        maxTopH,
        maxGridH,
        maxLegendH,
        height: maxTopH + maxGridH + maxLegendH,
      };
    });

    const sharedLegendRowH = sharedLegends.some((g) => g.zeroFraction !== null && g.domain !== null && !g.domain.isConstant)
      ? 36
      : 28;
    const sharedLegendH = sharedLegends.length > 0 ? sharedLegends.length * sharedLegendRowH + 14 : 0;
    const sharedLegendMinW = sharedLegends.reduce((m, g) => Math.max(m, measureLegendMinWidth(g, showLegendPrefix)), 0);

    const maxRowW = Math.max(sharedLegendMinW, ...rowPlans.map((r) => r.width));
    const totalW = Math.max(240, maxRowW + padX * 2);
    const rowsHeight = rowPlans.reduce((acc, r) => acc + r.height, 0) + Math.max(0, rowPlans.length - 1) * rowGap;
    const totalH = padY * 2 + rowsHeight + sharedLegendH;

    const needsLocalScroll = measuredStageW > 0 && totalW > availableW + 4;
    frame.root.classList.toggle("fv-matrix-scroll", needsLocalScroll);

    const svg = createSvgElement("svg");
    setSvgAttributes(svg, {
      class: "fv-matrix-svg",
      width: totalW,
      height: totalH,
      role: "img",
      "aria-label": this.spec.title ?? "Matrix diagram",
    });

    const addSvg = <K extends keyof SVGElementTagNameMap>(
      parent: SVGElement,
      tag: K,
      attrs: Record<string, string | number>,
      text?: string,
    ): SVGElementTagNameMap[K] => {
      const el = createSvgElement(tag);
      setSvgAttributes(el, attrs);
      if (text !== undefined) el.textContent = text;
      parent.append(el);
      return el;
    };

    const addLegendText = (parent: SVGElement, x: number, y: number, anchor: string, text: string, font = monoFont, size = 12, cls = "fv-matrix-legend-label"): void => {
      addSvg(parent, "text", { class: cls, x, y, fill: palette.muted, "font-family": font, "font-size": size, "text-anchor": anchor, "dominant-baseline": "central" }, text);
    };

    const renderLegendRow = (
      parent: SVGElement,
      group: HeatmapLegendGroup,
      centerX: number,
      rowY: number,
      availW: number,
    ): void => {
      const barH = 10;
      const legendEl = addSvg(parent, "g", {
        class: "fv-matrix-legend",
        "data-legend-blocks": group.blockIds.join(","),
        "data-colormap": group.colormap,
        "data-normalization": group.normalization,
      });

      const prefixText = showLegendPrefix ? `${group.labels.join(" / ")}:` : "";
      if (group.domain === null) {
        const noNum = zh ? "无数值（未映射色阶）" : "No numeric values";
        addLegendText(legendEl, centerX, rowY + barH / 2, "middle", prefixText ? `${prefixText} ${noNum}` : noNum, uiFont);
        return;
      }

      if (group.domain.isConstant) {
        const swatch = sampleHeatmapCellStyle(group.colormap, 0.5);
        const constText = `${prefixText ? `${prefixText} ` : ""}${zh ? "常量" : "Constant"} ${group.minLabel}`;
        const swX = centerX - (measureTextWidthUnits(constText) * 7.2 + 24) / 2;
        addSvg(legendEl, "rect", { x: swX, y: rowY, width: 18, height: barH, rx: 2, fill: swatch.fill, stroke: palette.border, "stroke-width": 1 });
        addLegendText(legendEl, swX + 24, rowY + barH / 2, "start", constText);
        return;
      }

      const minLabelStr = group.minLabel ?? "";
      const maxLabelStr = group.maxLabel ?? "";
      const leftTextStr = prefixText ? `${prefixText} ${minLabelStr}` : minLabelStr;
      const leftEstW = measureTextWidthUnits(leftTextStr) * 7.2 + 10;
      const rightEstW = measureTextWidthUnits(maxLabelStr) * 7.2 + 10;
      const barW = Math.max(68, Math.min(168, availW - leftEstW - rightEstW - 12));
      const barX = centerX - (leftEstW + barW + rightEstW) / 2 + leftEstW;

      const steps = 24;
      const segW = barW / steps;
      for (let i = 0; i < steps; i += 1) {
        addSvg(legendEl, "rect", { x: barX + i * segW, y: rowY, width: segW + 0.5, height: barH, fill: sampleHeatmapCellStyle(group.colormap, i / (steps - 1)).fill });
      }
      addSvg(legendEl, "rect", { x: barX, y: rowY, width: barW, height: barH, rx: 2, fill: "none", stroke: palette.border, "stroke-width": 1 });

      if (group.zeroFraction !== null && group.zeroFraction >= 0 && group.zeroFraction <= 1) {
        const zx = barX + group.zeroFraction * barW;
        addSvg(legendEl, "line", { class: "fv-matrix-legend-zero", x1: zx, y1: rowY - 2, x2: zx, y2: rowY + barH + 2, stroke: palette.text, "stroke-width": 1.4 });
        addLegendText(legendEl, zx, rowY + barH + 11, "middle", "0", monoFont, 10.5, "fv-matrix-legend-zero-label");
      }

      addLegendText(legendEl, barX - 6, rowY + barH / 2, "end", leftTextStr);
      addLegendText(legendEl, barX + barW + 6, rowY + barH / 2, "start", maxLabelStr);
    };

    const appendOperator = (sym: string, x: number, y: number): void => {
      addSvg(svg, "text", { class: "fv-matrix-operator", x, y, fill: palette.text, "font-family": uiFont, "font-size": 18, "font-weight": 700, "text-anchor": "middle", "dominant-baseline": "central" }, sym);
    };

    let cursorY = padY;
    for (const plan of rowPlans) {
      const gridCenterY = cursorY + plan.maxTopH + plan.maxGridH / 2;
      let cursorX = Math.max(padX, (totalW - plan.width) / 2);

      if (plan.leadingOp !== null) {
        appendOperator(plan.leadingOp, cursorX + 10, gridCenterY);
        cursorX += 24;
      }

      plan.indices.forEach((mIdx, posInRow) => {
        const block = this.spec.matrices[mIdx];
        const lay = layouts[mIdx];
        const blockGroup = createSvgElement("g");
        setSvgAttributes(blockGroup, {
          class: "fv-matrix-block",
          "data-matrix-index": mIdx,
          "data-matrix-id": block.id,
        });

        const blockCenterX = cursorX + lay.totalW / 2;
        const innerOffsetX = (lay.totalW - lay.contentW) / 2;
        const gridX = cursorX + innerOffsetX + lay.rowLabelW + lay.bracketPad;
        const gridY = gridCenterY - lay.gridH / 2;

        if (block.label !== null) {
          addSvg(blockGroup, "text", { x: gridX + lay.gridW / 2, y: gridY - lay.colLabelH - 10, fill: palette.text, "font-family": uiFont, "font-size": 13, "font-weight": 700, "text-anchor": "middle" }, block.label);
        }

        for (let c = 0; c < block.cols; c += 1) {
          const ind = addSvg(blockGroup, "rect", { class: "fv-matrix-col-indicator", x: gridX + c * lay.cellW + 4, y: gridY - 5, width: Math.max(4, lay.cellW - 8), height: 2.5, rx: 1.2, fill: palette.accent, opacity: 0, "pointer-events": "none" });
          this.indicatorRefs.push({ matrixIndex: mIdx, kind: "col", index: c, rect: ind });
        }

        for (let r = 0; r < block.rows; r += 1) {
          const ind = addSvg(blockGroup, "rect", { class: "fv-matrix-row-indicator", x: gridX - lay.bracketPad - 3, y: gridY + r * lay.cellH + 4, width: 2.5, height: Math.max(4, lay.cellH - 8), rx: 1.2, fill: palette.accent, opacity: 0, "pointer-events": "none" });
          this.indicatorRefs.push({ matrixIndex: mIdx, kind: "row", index: r, rect: ind });
        }

        if (block.colLabels !== null) {
          for (let c = 0; c < block.cols; c += 1) {
            const cx = gridX + c * lay.cellW + lay.cellW / 2;
            const cy = gridY - 11;
            const colLabel = addSvg(blockGroup, "text", {
              x: cx, y: cy, fill: palette.muted, "font-family": uiFont, "font-size": 12, "font-weight": 500,
              "text-anchor": lay.rotateColLabels ? "start" : "middle",
              ...(lay.rotateColLabels ? { transform: `rotate(-32 ${cx} ${cy})` } : {}),
            }, block.colLabels[c] ?? String(c));
            this.headerRefs.push({ matrixIndex: mIdx, kind: "col", index: c, text: colLabel, baseFill: palette.muted });
          }
        }

        if (block.rowLabels !== null) {
          for (let r = 0; r < block.rows; r += 1) {
            const rowLabel = addSvg(blockGroup, "text", {
              x: gridX - lay.bracketPad - 7, y: gridY + r * lay.cellH + lay.cellH / 2,
              fill: palette.muted, "font-family": uiFont, "font-size": 12, "font-weight": 500, "text-anchor": "end", "dominant-baseline": "central",
            }, block.rowLabels[r] ?? String(r));
            this.headerRefs.push({ matrixIndex: mIdx, kind: "row", index: r, text: rowLabel, baseFill: palette.muted });
          }
        }

        const scaleDesc = scaleByBlockIndex[mIdx] ?? null;

        for (let r = 0; r < block.rows; r += 1) {
          for (let c = 0; c < block.cols; c += 1) {
            const val = block.data[r]?.[c] ?? "";
            const missing = isMissingOrNonNumericCell(val);
            const x = gridX + c * lay.cellW;
            const y = gridY + r * lay.cellH;

            let baseFill: string;
            let textColor = palette.text;
            let baseStroke = block.heatmap ? palette.surface : palette.border;

            if (block.heatmap && scaleDesc !== null && scaleDesc.domain !== null && !missing && typeof val === "number") {
              const styled = sampleHeatmapCellStyle(scaleDesc.colormap, normalizeHeatmapValue(val, scaleDesc.domain));
              baseFill = styled.fill;
              textColor = styled.text;
            } else if (block.heatmap && missing) {
              baseFill = palette.surface;
              baseStroke = hexWithAlpha(palette.muted, 0.55);
              textColor = palette.muted;
            } else {
              baseFill = (r + c) % 2 === 0 ? palette.panel : palette.surface;
              baseStroke = hexWithAlpha(palette.border, 0.75);
            }

            const cellGroup = addSvg(blockGroup, "g", {
              class: "fv-matrix-cell fv-svg-interactive", "data-matrix-index": mIdx, "data-row": r, "data-col": c, "data-cell-kind": missing ? "missing" : "numeric",
            });
            const rect = addSvg(cellGroup, "rect", {
              x: x + 1, y: y + 1, width: Math.max(2, lay.cellW - 2), height: Math.max(2, lay.cellH - 2),
              rx: block.heatmap ? 3 : 4, fill: baseFill, stroke: baseStroke, "stroke-width": 1,
              ...(block.heatmap && missing ? { "stroke-dasharray": "3 2" } : {}),
            });
            if (block.heatmap && missing) {
              addSvg(cellGroup, "line", { class: "fv-matrix-missing-hatch", x1: x + 4, y1: y + lay.cellH - 4, x2: x + lay.cellW - 4, y2: y + 4, stroke: palette.muted, "stroke-opacity": 0.28, "stroke-width": 1, "pointer-events": "none" });
            }
            const innerRing = block.heatmap && !missing
              ? addSvg(cellGroup, "rect", { class: "fv-matrix-cell-inner-ring", x: x + 3, y: y + 3, width: Math.max(2, lay.cellW - 6), height: Math.max(2, lay.cellH - 6), rx: 2, fill: "none", stroke: textColor, "stroke-width": 1.4, "stroke-opacity": 0, "pointer-events": "none" })
              : null;
            if (this.spec.showValues) {
              addSvg(cellGroup, "text", { x: x + lay.cellW / 2, y: y + lay.cellH / 2, fill: textColor, "font-family": monoFont, "font-size": 12, "font-weight": 500, "font-variant-numeric": "tabular-nums", "text-anchor": "middle", "dominant-baseline": "central" }, formatCellValue(val, this.spec.precision));
            }

            this.cellRefs.push({
              matrixIndex: mIdx,
              row: r,
              col: c,
              rect,
              innerRing,
              baseFill,
              baseStroke,
              baseStrokeWidth: 1,
            });

            svgRes.listen(cellGroup, "pointerenter", ((ev: PointerEvent) => {
              if (ev.pointerType === "touch") return;
              this.hovered = { matrixIndex: mIdx, row: r, col: c };
              this.applyHighlights();
              this.updateReadouts();
            }) as EventListener);

            svgRes.listen(cellGroup, "pointerleave", ((ev: PointerEvent) => {
              if (ev.pointerType === "touch") return;
              if (
                this.hovered !== null &&
                this.hovered.matrixIndex === mIdx &&
                this.hovered.row === r &&
                this.hovered.col === c
              ) {
                this.hovered = null;
                this.applyHighlights();
                this.updateReadouts();
              }
            }) as EventListener);

            svgRes.listen(cellGroup, "click", () => {
              if (
                this.pinned !== null &&
                this.pinned.matrixIndex === mIdx &&
                this.pinned.row === r &&
                this.pinned.col === c
              ) {
                this.pinned = null;
                if (
                  this.hovered !== null &&
                  this.hovered.matrixIndex === mIdx &&
                  this.hovered.row === r &&
                  this.hovered.col === c
                ) {
                  this.hovered = null;
                }
              } else {
                this.pinned = { matrixIndex: mIdx, row: r, col: c };
              }
              this.applyHighlights();
              this.updateReadouts();
            });

          }
        }

        for (const splitRow of block.rowSplits) {
          const sy = gridY + splitRow * lay.cellH;
          addSvg(blockGroup, "line", { class: "fv-matrix-split-row", x1: gridX - 2, y1: sy, x2: gridX + lay.gridW + 2, y2: sy, stroke: palette.accent, "stroke-width": 1.6, "stroke-dasharray": "5 3" });
        }

        for (const splitCol of block.colSplits) {
          const sx = gridX + splitCol * lay.cellW;
          addSvg(blockGroup, "line", { class: "fv-matrix-split-col", x1: sx, y1: gridY - 2, x2: sx, y2: gridY + lay.gridH + 2, stroke: palette.accent, "stroke-width": 1.6, "stroke-dasharray": "5 3" });
        }

        appendBrackets(blockGroup, block.brackets, gridX, gridY, lay.gridW, lay.gridH, palette.text);

        // Tightly attach per-block legend directly underneath its own matrix block
        if (lay.attachedLegend !== null) {
          const legendY = gridY + lay.gridH + 10;
          renderLegendRow(blockGroup, lay.attachedLegend, blockCenterX, legendY, Math.max(lay.totalW, 200));
        }

        svg.append(blockGroup);

        if (eq !== null && posInRow < plan.indices.length - 1) {
          const symX = cursorX + lay.totalW + opGap / 2;
          const sym = mIdx === eq.leftIndex ? opSymbol : "=";
          appendOperator(sym, symX, gridCenterY);
        }

        cursorX += lay.totalW + (posInRow < plan.indices.length - 1 ? opGap : 0);
      });

      if (plan.trailingOp !== null) {
        appendOperator(plan.trailingOp, cursorX + 14, gridCenterY);
      }

      cursorY += plan.height + rowGap;
    }

    if (sharedLegends.length > 0) {
      const legendStartY = padY + rowsHeight + 10;
      sharedLegends.forEach((group, gIdx) => {
        renderLegendRow(svg, group, totalW / 2, legendStartY + gIdx * sharedLegendRowH, totalW - 24);
      });
    }

    frame.mountSvg(svg, { x: 0, y: 0, width: totalW, height: totalH, padding: 10 }, preserveCamera);
    this.applyHighlights();
    this.updateReadouts();
  }

  private getActiveCell(): ActiveCell | null {
    return this.hovered ?? this.pinned;
  }

  private applyHighlights(): void {
    const theme = this.io.services.theme.current;
    const preset = getPlotStylePreset(this.style, theme);
    const palette = getSandboxStylePalette(this.style, theme);
    const accentRow = preset.curveColors[0] ?? palette.c1;
    const accentCol = preset.curveColors[1] ?? palette.c2;
    const accentFocus = preset.curveColors[2] ?? palette.accent;

    const active = this.getActiveCell();
    const eq = this.spec.equation;

    for (const cell of this.cellRefs) {
      const block = this.spec.matrices[cell.matrixIndex];
      const isHeatmap = block?.heatmap === true;
      let stroke = cell.baseStroke;
      let strokeWidth = cell.baseStrokeWidth;
      let fill = cell.baseFill;
      let highlighted = false;

      if (active !== null) {
        const isSelf =
          cell.matrixIndex === active.matrixIndex &&
          cell.row === active.row &&
          cell.col === active.col;

        if (isSelf) {
          stroke = accentFocus;
          strokeWidth = 2.4;
          if (!isHeatmap) fill = hexWithAlpha(accentFocus, theme.mode === "dark" ? 0.34 : 0.22);
          highlighted = true;
        } else if (eq !== null && active.matrixIndex === eq.resultIndex) {
          if (eq.op === "*") {
            if (cell.matrixIndex === eq.leftIndex && cell.row === active.row) {
              stroke = accentRow;
              strokeWidth = 2;
              if (!isHeatmap) fill = hexWithAlpha(accentRow, theme.mode === "dark" ? 0.28 : 0.16);
              highlighted = true;
            } else if (cell.matrixIndex === eq.rightIndex && cell.col === active.col) {
              stroke = accentCol;
              strokeWidth = 2;
              if (!isHeatmap) fill = hexWithAlpha(accentCol, theme.mode === "dark" ? 0.28 : 0.16);
              highlighted = true;
            }
          } else if (
            (cell.matrixIndex === eq.leftIndex || cell.matrixIndex === eq.rightIndex) &&
            cell.row === active.row &&
            cell.col === active.col
          ) {
            const c = cell.matrixIndex === eq.leftIndex ? accentRow : accentCol;
            stroke = c;
            strokeWidth = 2;
            if (!isHeatmap) fill = hexWithAlpha(c, theme.mode === "dark" ? 0.28 : 0.16);
            highlighted = true;
          }
        } else if (cell.matrixIndex === active.matrixIndex) {
          if (cell.row === active.row || cell.col === active.col) {
            const c = cell.row === active.row ? accentRow : accentCol;
            stroke = hexWithAlpha(c, 0.75);
            strokeWidth = 1.6;
            if (!isHeatmap) fill = hexWithAlpha(c, theme.mode === "dark" ? 0.18 : 0.10);
            highlighted = true;
          }
        }
      }

      cell.rect.setAttribute("fill", fill);
      cell.rect.setAttribute("stroke", stroke);
      cell.rect.setAttribute("stroke-width", String(strokeWidth));
      cell.rect.setAttribute("data-highlighted", highlighted ? "true" : "false");
      if (cell.innerRing !== null) {
        if (highlighted && isHeatmap) {
          const contrastRing = pickAccessibleTextColor(cell.baseFill)?.color ?? "#0f172a";
          cell.innerRing.setAttribute("stroke", contrastRing);
          cell.innerRing.setAttribute("stroke-opacity", strokeWidth >= 2.2 ? "0.92" : "0.55");
        } else {
          cell.innerRing.setAttribute("stroke-opacity", "0");
        }
      }
    }

    for (const hdr of this.headerRefs) {
      let fill = hdr.baseFill;
      let weight = "500";
      if (active !== null && hdr.matrixIndex === active.matrixIndex) {
        if ((hdr.kind === "row" && hdr.index === active.row) || (hdr.kind === "col" && hdr.index === active.col)) {
          fill = palette.accent;
          weight = "700";
        }
      }
      hdr.text.setAttribute("fill", fill);
      hdr.text.setAttribute("font-weight", weight);
    }

    for (const ind of this.indicatorRefs) {
      const hitRow = active !== null && ind.kind === "row" && ind.index === active.row
        && (ind.matrixIndex === active.matrixIndex || (eq !== null && eq.op === "*" && active.matrixIndex === eq.resultIndex && ind.matrixIndex === eq.leftIndex));
      const hitCol = active !== null && ind.kind === "col" && ind.index === active.col
        && (ind.matrixIndex === active.matrixIndex || (eq !== null && eq.op === "*" && active.matrixIndex === eq.resultIndex && ind.matrixIndex === eq.rightIndex));
      ind.rect.setAttribute("fill", hitRow ? accentRow : (hitCol ? accentCol : palette.accent));
      ind.rect.setAttribute("opacity", hitRow || hitCol ? "0.95" : "0");
    }
  }

  private updateReadouts(): void {
    const frame = this.frame;
    if (frame === null) return;

    const zh = isZh();
    const active = this.getActiveCell();
    const eq = this.spec.equation;
    const readouts: ReadoutValue[] = [];
    const push = (label: string, formatted: string, value = 0): void => { readouts.push({ label, value, formatted }); };
    const shapeLbl = zh ? "维度" : "Shape";
    const rangeLbl = zh ? "值域" : "Range";

    if (active === null) {
      if (eq !== null) {
        const A = this.spec.matrices[eq.leftIndex];
        const B = this.spec.matrices[eq.rightIndex];
        const C = this.spec.matrices[eq.resultIndex];
        const opSym = eq.op === "*" ? "×" : (eq.op === "-" ? "−" : "+");
        push(shapeLbl, `(${A.rows}×${A.cols}) ${opSym} (${B.rows}×${B.cols}) = (${C.rows}×${C.cols})`, C.rows * C.cols);
        if (eq.resultSource === "manual-symbolic") {
          push(zh ? "结果来源" : "Result", zh ? "手填符号示意" : "Hand-filled symbolic illustration");
        }
        push(zh ? "提示" : "Hint", zh ? "悬停或点击结果单元格查看内积展开" : "Hover or click a result cell for dot-product expansion");
      } else if (this.legendGroups.length > 0) {
        const shapeSummary = this.spec.matrices.length === 1
          ? `${this.spec.matrices[0].rows} × ${this.spec.matrices[0].cols}`
          : this.spec.matrices.map((m) => `${m.label ?? m.id}: ${m.rows}×${m.cols}`).join(", ");
        push(shapeLbl, shapeSummary, this.spec.matrices.reduce((acc, m) => acc + m.rows * m.cols, 0));
        const showPrefix = this.legendGroups.length > 1 || this.spec.matrices.length > 1;
        for (const group of this.legendGroups) {
          const lbl = `${showPrefix ? `${group.labels.join("/")} ` : ""}${rangeLbl}`;
          if (group.domain === null) {
            push(lbl, zh ? "无数值" : "No numbers", Number.NaN);
          } else if (group.domain.isConstant) {
            push(lbl, `${zh ? "常量" : "Constant"} ${group.minLabel}`);
          } else {
            const symTag = group.normalization === "symmetric"
              ? (zh ? " (零中心)" : " (0-centered)")
              : (group.normalization === "shared" ? (zh ? " (共享)" : " (shared)") : "");
            push(lbl, `[${group.minLabel}, ${group.maxLabel}]${symTag}`, group.domain.span);
          }
        }
      } else {
        const first = this.spec.matrices[0];
        push(shapeLbl, `${first.rows} × ${first.cols}`, first.rows * first.cols);
        const range = computeNumericRange(first.data);
        if (range !== null) {
          push(rangeLbl, `[${formatCellValue(range.min, this.spec.precision)}, ${formatCellValue(range.max, this.spec.precision)}]`, range.max - range.min);
        }
      }
      frame.setReadouts(readouts);
      return;
    }

    const block = this.spec.matrices[active.matrixIndex];
    const cellVal = block.data[active.row]?.[active.col] ?? "";
    const missing = isMissingOrNonNumericCell(cellVal);
    const numVal = typeof cellVal === "number" && Number.isFinite(cellVal) ? cellVal : Number.NaN;
    push(
      `${block.label ?? block.id}[${block.rowLabels?.[active.row] ?? String(active.row + 1)}, ${block.colLabels?.[active.col] ?? String(active.col + 1)}]`,
      formatCellValue(cellVal, this.spec.precision),
      numVal,
    );

    if (eq !== null && active.matrixIndex === eq.resultIndex) {
      const A = this.spec.matrices[eq.leftIndex];
      const B = this.spec.matrices[eq.rightIndex];
      if (eq.op === "*") {
        push(zh ? "内积展开" : "Dot Product", formatDotProductExpansion(A.data[active.row] ?? [], B.data.map((r) => r[active.col] ?? 0), cellVal, this.spec.precision), numVal);
      } else {
        const aVal = A.data[active.row]?.[active.col] ?? 0;
        const bVal = B.data[active.row]?.[active.col] ?? 0;
        push(zh ? "运算" : "Op", `${formatCellValue(aVal, this.spec.precision)} ${eq.op === "+" ? "+" : "−"} ${formatCellValue(bVal, this.spec.precision)} = ${formatCellValue(cellVal, this.spec.precision)}`, numVal);
      }
    } else if (block.heatmap) {
      const scaleDesc = this.scaleByBlockIndex[active.matrixIndex] ?? null;
      if (missing) {
        push(zh ? "状态" : "Status", zh ? "缺失 / 非数值（未映射色阶）" : "Missing / non-numeric (unmapped)", Number.NaN);
      } else if (scaleDesc !== null && scaleDesc.domain !== null && typeof cellVal === "number") {
        const scaleText = scaleDesc.domain.isConstant
          ? `${zh ? "常量" : "Constant"} ${scaleDesc.minLabel}`
          : `[${scaleDesc.minLabel}, ${scaleDesc.maxLabel}]`;
        push(zh ? "色阶域" : "Scale", `${scaleDesc.label}: ${scaleText}`, normalizeHeatmapValue(cellVal, scaleDesc.domain));
      }
      if (!missing && typeof cellVal === "number") {
        const rowNums = (block.data[active.row] ?? []).filter((x): x is number => typeof x === "number");
        if (rowNums.length > 0) {
          const rowSum = rowNums.reduce((a, b) => a + b, 0);
          push(zh ? "行和" : "Row Sum", formatCellValue(rowSum, this.spec.precision), rowSum);
        }
      }
    }

    frame.setReadouts(readouts);
  }
}
