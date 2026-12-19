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
import type { TemplateInstance, TemplateIO } from "../index";
import { createTemplateFrame, type TemplateFrameElements } from "../shared/templateFrame";
import {
  computeNumericRange,
  formatCellValue,
  formatDotProductExpansion,
  sampleHeatmapCellStyle,
} from "./matrixMath";
import type { MatrixBlockSpec, MatrixBrackets, MatrixViewSpec } from "./schema";

interface MatrixCellRef {
  readonly matrixIndex: number;
  readonly row: number;
  readonly col: number;
  readonly rect: SVGRectElement;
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

function measureBlockLayout(block: MatrixBlockSpec, precision: number): {
  cellW: number;
  cellH: number;
  rowLabelW: number;
  colLabelH: number;
  bracketPad: number;
  titleH: number;
  gridW: number;
  gridH: number;
  totalW: number;
  totalH: number;
  rotateColLabels: boolean;
} {
  let maxTokenLen = 2;
  for (const row of block.data) {
    for (const cell of row) {
      const len = formatCellValue(cell, precision).length;
      if (len > maxTokenLen) maxTokenLen = len;
    }
  }
  const baseCellW = block.heatmap
    ? Math.max(42, Math.min(64, maxTokenLen * 8 + 16))
    : Math.max(38, Math.min(82, maxTokenLen * 8.5 + 18));
  const cellW = block.cols > 10 ? Math.min(baseCellW, 38) : baseCellW;
  const cellH = block.rows > 10 ? 30 : (block.heatmap ? 38 : 34);

  let rowLabelW = 0;
  if (block.rowLabels !== null && block.rowLabels.length > 0) {
    const maxRowLabel = Math.max(...block.rowLabels.map((s) => s.length));
    rowLabelW = Math.min(110, Math.max(34, maxRowLabel * 7.2 + 12));
  }

  let colLabelH = 0;
  let rotateColLabels = false;
  if (block.colLabels !== null && block.colLabels.length > 0) {
    const maxColLabel = Math.max(...block.colLabels.map((s) => s.length));
    rotateColLabels = maxColLabel * 6.8 > cellW - 4;
    colLabelH = rotateColLabels ? Math.min(72, Math.max(36, maxColLabel * 5.2 + 14)) : 24;
  }

  const bracketPad = block.brackets === "none" ? 4 : (block.brackets === "norm" ? 16 : 12);
  const titleH = block.label !== null ? 24 : 0;
  const gridW = block.cols * cellW;
  const gridH = block.rows * cellH;
  const totalW = rowLabelW + bracketPad * 2 + gridW;
  const totalH = titleH + colLabelH + gridH;

  return {
    cellW,
    cellH,
    rowLabelW,
    colLabelH,
    bracketPad,
    titleH,
    gridW,
    gridH,
    totalW,
    totalH,
    rotateColLabels,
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
  private resources: ResourceBag | null = null;
  private svgResources: ResourceBag | null = null;
  private style: PlotStyle;

  private cellRefs: MatrixCellRef[] = [];
  private headerRefs: MatrixHeaderRef[] = [];
  private hovered: ActiveCell | null = null;
  private pinned: ActiveCell | null = null;

  constructor(spec: MatrixViewSpec, io: TemplateIO) {
    this.spec = spec;
    this.io = io;
    this.style = spec.style ?? io.services.settings().defaultPlotStyle;
  }

  mount(host: HTMLElement): void {
    this.dispose();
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
        ? () => {
          void this.io.onExportPng?.(frame.staticLayer, "matrix");
        }
        : undefined,
    });
    this.frame = frame;

    resources.add(
      this.io.services.theme.subscribe(() => {
        this.render(true);
      }),
    );

    this.render(false);
  }

  dispose(): void {
    this.svgResources?.dispose();
    this.svgResources = null;
    this.resources?.dispose();
    this.resources = null;
    this.frame?.dispose();
    this.frame = null;
    this.cellRefs = [];
    this.headerRefs = [];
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
      this.style = snap.style as PlotStyle;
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

  private render(preserveCamera: boolean): void {
    const frame = this.frame;
    if (frame === null) return;

    this.svgResources?.dispose();
    const svgRes = new ResourceBag(this.io.services.diagnostics);
    this.svgResources = svgRes;
    this.cellRefs = [];
    this.headerRefs = [];

    const theme = this.io.services.theme.current;
    const palette = getSandboxStylePalette(this.style, theme);

    const monoFont = "var(--font-monospace, ui-monospace, SFMono-Regular, Menlo, monospace)";
    const uiFont = theme.fontFamily || "sans-serif";

    const layouts = this.spec.matrices.map((b) => measureBlockLayout(b, this.spec.precision));
    const opGap = this.spec.equation !== null ? 40 : 28;
    const padX = 24;
    const padY = 20;

    const maxGridH = Math.max(...layouts.map((l) => l.gridH));
    const maxTopH = Math.max(...layouts.map((l) => l.titleH + l.colLabelH));
    const hasHeatmap = this.spec.matrices.some((m) => m.heatmap);
    const legendH = hasHeatmap ? 34 : 0;
    const extraRight = layouts[layouts.length - 1]?.rotateColLabels ? 24 : 0;

    const contentW = layouts.reduce((acc, l) => acc + l.totalW, 0) + Math.max(0, layouts.length - 1) * opGap;
    const totalW = Math.max(260, contentW + padX * 2 + extraRight);
    const totalH = padY * 2 + maxTopH + maxGridH + legendH;

    const svg = createSvgElement("svg");
    setSvgAttributes(svg, {
      class: "fv-matrix-svg",
      width: totalW,
      height: totalH,
      role: "img",
      "aria-label": this.spec.title ?? "Matrix diagram",
    });

    const gridCenterY = padY + maxTopH + maxGridH / 2;
    let cursorX = (totalW - contentW - extraRight) / 2;

    const eq = this.spec.equation;
    const opSymbol = eq?.op === "*" ? "×" : (eq?.op === "-" ? "−" : "+");

    this.spec.matrices.forEach((block, mIdx) => {
      const lay = layouts[mIdx]!;
      const blockGroup = createSvgElement("g");
      setSvgAttributes(blockGroup, {
        class: "fv-matrix-block",
        "data-matrix-index": mIdx,
        "data-matrix-id": block.id,
      });

      const gridX = cursorX + lay.rowLabelW + lay.bracketPad;
      const gridY = gridCenterY - lay.gridH / 2;

      if (block.label !== null) {
        const titleEl = createSvgElement("text");
        setSvgAttributes(titleEl, {
          x: gridX + lay.gridW / 2,
          y: gridY - lay.colLabelH - 10,
          fill: palette.text,
          "font-family": uiFont,
          "font-size": 12.5,
          "font-weight": 700,
          "text-anchor": "middle",
        });
        titleEl.textContent = block.label;
        blockGroup.append(titleEl);
      }

      if (block.colLabels !== null) {
        for (let c = 0; c < block.cols; c += 1) {
          const textVal = block.colLabels[c] ?? String(c);
          const cx = gridX + c * lay.cellW + lay.cellW / 2;
          const cy = gridY - 10;
          const colLabel = createSvgElement("text");
          if (lay.rotateColLabels) {
            setSvgAttributes(colLabel, {
              x: cx,
              y: cy,
              transform: `rotate(-32 ${cx} ${cy})`,
              fill: palette.muted,
              "font-family": uiFont,
              "font-size": 11,
              "font-weight": 500,
              "text-anchor": "start",
            });
          } else {
            setSvgAttributes(colLabel, {
              x: cx,
              y: cy,
              fill: palette.muted,
              "font-family": uiFont,
              "font-size": 11,
              "font-weight": 500,
              "text-anchor": "middle",
            });
          }
          colLabel.textContent = textVal;
          blockGroup.append(colLabel);
          this.headerRefs.push({
            matrixIndex: mIdx,
            kind: "col",
            index: c,
            text: colLabel,
            baseFill: palette.muted,
          });
        }
      }

      if (block.rowLabels !== null) {
        for (let r = 0; r < block.rows; r += 1) {
          const textVal = block.rowLabels[r] ?? String(r);
          const rowLabel = createSvgElement("text");
          setSvgAttributes(rowLabel, {
            x: gridX - lay.bracketPad - 6,
            y: gridY + r * lay.cellH + lay.cellH / 2,
            fill: palette.muted,
            "font-family": uiFont,
            "font-size": 11,
            "font-weight": 500,
            "text-anchor": "end",
            "dominant-baseline": "central",
          });
          rowLabel.textContent = textVal;
          blockGroup.append(rowLabel);
          this.headerRefs.push({
            matrixIndex: mIdx,
            kind: "row",
            index: r,
            text: rowLabel,
            baseFill: palette.muted,
          });
        }
      }

      const range = block.heatmap ? computeNumericRange(block.data) : null;
      const cmap = this.effectiveColormap(block);

      for (let r = 0; r < block.rows; r += 1) {
        for (let c = 0; c < block.cols; c += 1) {
          const val = block.data[r]?.[c] ?? 0;
          const x = gridX + c * lay.cellW;
          const y = gridY + r * lay.cellH;

          let baseFill = palette.panel;
          let textColor = palette.text;
          let baseStroke = block.heatmap ? palette.surface : palette.border;

          if (block.heatmap && range !== null && typeof val === "number") {
            const span = range.max - range.min;
            const norm = span > 1e-12 ? (val - range.min) / span : 0.5;
            const styled = sampleHeatmapCellStyle(cmap, norm);
            baseFill = styled.fill;
            textColor = styled.text;
          } else {
            baseFill = (r + c) % 2 === 0 ? palette.panel : palette.surface;
            baseStroke = hexWithAlpha(palette.border, 0.75);
          }

          const cellGroup = createSvgElement("g");
          setSvgAttributes(cellGroup, {
            class: "fv-matrix-cell fv-svg-interactive",
            "data-matrix-index": mIdx,
            "data-row": r,
            "data-col": c,
          });

          const rect = createSvgElement("rect");
          setSvgAttributes(rect, {
            x: x + 1,
            y: y + 1,
            width: Math.max(2, lay.cellW - 2),
            height: Math.max(2, lay.cellH - 2),
            rx: block.heatmap ? 3 : 4,
            fill: baseFill,
            stroke: baseStroke,
            "stroke-width": 1,
          });
          cellGroup.append(rect);

          if (this.spec.showValues) {
            const cellText = createSvgElement("text");
            setSvgAttributes(cellText, {
              x: x + lay.cellW / 2,
              y: y + lay.cellH / 2,
              fill: textColor,
              "font-family": monoFont,
              "font-size": lay.cellW < 42 ? 10.5 : 12,
              "font-weight": 500,
              "text-anchor": "middle",
              "dominant-baseline": "central",
            });
            cellText.textContent = formatCellValue(val, this.spec.precision);
            cellGroup.append(cellText);
          }

          this.cellRefs.push({
            matrixIndex: mIdx,
            row: r,
            col: c,
            rect,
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

          // Desktop click & mobile tap pins cell; tapping the same pinned cell again unpins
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

          blockGroup.append(cellGroup);
        }
      }

      for (const splitRow of block.rowSplits) {
        const sy = gridY + splitRow * lay.cellH;
        const line = createSvgElement("line");
        setSvgAttributes(line, {
          class: "fv-matrix-split-row",
          x1: gridX - 2,
          y1: sy,
          x2: gridX + lay.gridW + 2,
          y2: sy,
          stroke: palette.accent,
          "stroke-width": 1.6,
          "stroke-dasharray": "5 3",
        });
        blockGroup.append(line);
      }

      for (const splitCol of block.colSplits) {
        const sx = gridX + splitCol * lay.cellW;
        const line = createSvgElement("line");
        setSvgAttributes(line, {
          class: "fv-matrix-split-col",
          x1: sx,
          y1: gridY - 2,
          x2: sx,
          y2: gridY + lay.gridH + 2,
          stroke: palette.accent,
          "stroke-width": 1.6,
          "stroke-dasharray": "5 3",
        });
        blockGroup.append(line);
      }

      appendBrackets(blockGroup, block.brackets, gridX, gridY, lay.gridW, lay.gridH, palette.text);

      svg.append(blockGroup);

      if (eq !== null && mIdx < this.spec.matrices.length - 1) {
        const symX = cursorX + lay.totalW + opGap / 2;
        const sym = mIdx === eq.leftIndex ? opSymbol : "=";
        const symText = createSvgElement("text");
        setSvgAttributes(symText, {
          class: "fv-matrix-operator",
          x: symX,
          y: gridCenterY,
          fill: palette.text,
          "font-family": uiFont,
          "font-size": 18,
          "font-weight": 700,
          "text-anchor": "middle",
          "dominant-baseline": "central",
        });
        symText.textContent = sym;
        svg.append(symText);
      }

      cursorX += lay.totalW + opGap;
    });

    if (hasHeatmap) {
      const firstHeat = this.spec.matrices.find((m) => m.heatmap)!;
      const range = computeNumericRange(firstHeat.data);
      if (range !== null) {
        const cmap = this.effectiveColormap(firstHeat);
        const barW = Math.min(220, totalW - 120);
        const barH = 10;
        const barX = (totalW - barW) / 2;
        const barY = totalH - 22;
        const steps = 24;
        const segW = barW / steps;
        for (let i = 0; i < steps; i += 1) {
          const t = steps > 1 ? i / (steps - 1) : 0.5;
          const swatch = sampleHeatmapCellStyle(cmap, t);
          const rEl = createSvgElement("rect");
          setSvgAttributes(rEl, {
            x: barX + i * segW,
            y: barY,
            width: segW + 0.5,
            height: barH,
            fill: swatch.fill,
          });
          svg.append(rEl);
        }
        const borderEl = createSvgElement("rect");
        setSvgAttributes(borderEl, {
          x: barX,
          y: barY,
          width: barW,
          height: barH,
          rx: 2,
          fill: "none",
          stroke: palette.border,
          "stroke-width": 1,
        });
        svg.append(borderEl);

        const minTxt = createSvgElement("text");
        setSvgAttributes(minTxt, {
          x: barX - 8,
          y: barY + barH / 2,
          fill: palette.muted,
          "font-family": monoFont,
          "font-size": 10,
          "text-anchor": "end",
          "dominant-baseline": "central",
        });
        minTxt.textContent = formatCellValue(range.min, this.spec.precision);

        const maxTxt = createSvgElement("text");
        setSvgAttributes(maxTxt, {
          x: barX + barW + 8,
          y: barY + barH / 2,
          fill: palette.muted,
          "font-family": monoFont,
          "font-size": 10,
          "text-anchor": "start",
          "dominant-baseline": "central",
        });
        maxTxt.textContent = formatCellValue(range.max, this.spec.precision);
        svg.append(minTxt, maxTxt);
      }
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
  }

  private updateReadouts(): void {
    const frame = this.frame;
    if (frame === null) return;

    const zh = isZh();
    const active = this.getActiveCell();
    const eq = this.spec.equation;
    const readouts: ReadoutValue[] = [];

    if (active === null) {
      if (eq !== null) {
        const A = this.spec.matrices[eq.leftIndex]!;
        const B = this.spec.matrices[eq.rightIndex]!;
        const C = this.spec.matrices[eq.resultIndex]!;
        const opSym = eq.op === "*" ? "×" : (eq.op === "-" ? "−" : "+");
        readouts.push({
          label: zh ? "维度" : "Shape",
          value: C.rows * C.cols,
          formatted: `(${A.rows}×${A.cols}) ${opSym} (${B.rows}×${B.cols}) = (${C.rows}×${C.cols})`,
        });
        readouts.push({
          label: zh ? "提示" : "Hint",
          value: 0,
          formatted: zh ? "悬停或点击结果单元格查看内积展开" : "Hover or click a result cell for dot-product expansion",
        });
      } else {
        const first = this.spec.matrices[0]!;
        readouts.push({
          label: zh ? "维度" : "Shape",
          value: first.rows * first.cols,
          formatted: `${first.rows} × ${first.cols}`,
        });
        const range = computeNumericRange(first.data);
        if (range !== null) {
          readouts.push({
            label: zh ? "值域" : "Range",
            value: range.max - range.min,
            formatted: `[${formatCellValue(range.min, this.spec.precision)}, ${formatCellValue(range.max, this.spec.precision)}]`,
          });
        }
      }
      frame.setReadouts(readouts);
      return;
    }

    const block = this.spec.matrices[active.matrixIndex]!;
    const cellVal = block.data[active.row]?.[active.col] ?? 0;
    const rowTag = block.rowLabels?.[active.row] ?? String(active.row + 1);
    const colTag = block.colLabels?.[active.col] ?? String(active.col + 1);
    const blockName = block.label ?? block.id;

    readouts.push({
      label: `${blockName}[${rowTag}, ${colTag}]`,
      value: typeof cellVal === "number" ? cellVal : 0,
      formatted: formatCellValue(cellVal, this.spec.precision),
    });

    if (eq !== null && active.matrixIndex === eq.resultIndex) {
      const A = this.spec.matrices[eq.leftIndex]!;
      const B = this.spec.matrices[eq.rightIndex]!;
      if (eq.op === "*") {
        const aRow = A.data[active.row] ?? [];
        const bCol = B.data.map((r) => r[active.col] ?? 0);
        const expansion = formatDotProductExpansion(aRow, bCol, cellVal, this.spec.precision);
        readouts.push({
          label: zh ? "内积展开" : "Dot Product",
          value: typeof cellVal === "number" ? cellVal : 0,
          formatted: expansion,
        });
      } else {
        const aVal = A.data[active.row]?.[active.col] ?? 0;
        const bVal = B.data[active.row]?.[active.col] ?? 0;
        const sym = eq.op === "+" ? "+" : "−";
        readouts.push({
          label: zh ? "运算" : "Op",
          value: typeof cellVal === "number" ? cellVal : 0,
          formatted: `${formatCellValue(aVal, this.spec.precision)} ${sym} ${formatCellValue(bVal, this.spec.precision)} = ${formatCellValue(cellVal, this.spec.precision)}`,
        });
      }
    } else if (block.heatmap && typeof cellVal === "number") {
      const rowNums = (block.data[active.row] ?? []).filter((x): x is number => typeof x === "number");
      if (rowNums.length > 0) {
        const rowSum = rowNums.reduce((a, b) => a + b, 0);
        readouts.push({
          label: zh ? "行和" : "Row Sum",
          value: rowSum,
          formatted: formatCellValue(rowSum, this.spec.precision),
        });
      }
    }

    frame.setReadouts(readouts);
  }
}
