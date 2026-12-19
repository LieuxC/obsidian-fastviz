import { getActiveLocale } from "../../core/i18n";
import type { Diagnostics } from "../../core/runtime/diagnostics";
import { ResourceBag } from "../../core/runtime/resourceBag";
import type { PlotStyle, ReadoutValue, ThemeInfo } from "../../core/types";
import { getPlotStylePreset, getSandboxStylePalette } from "../../render/styles";
import { createSvgElement, setSvgAttributes } from "../../render/svg/svgUtil";
import type { TemplateFrameElements } from "../shared/templateFrame";
import {
  computeOptimalStructLayout,
  type StructComparisonResult,
  type StructLayoutEntry,
  type StructLayoutResult,
} from "./memoryLayout";
import type { MemoryArch, StructMemorySpec, StructPack } from "./schema";

interface CachedStructCell {
  readonly rect: SVGRectElement;
  readonly fieldColor: string;
}

export interface StructViewState {
  readonly arch: MemoryArch;
  readonly pack: StructPack;
  readonly compareOptimal: boolean;
}

function isZh(): boolean {
  return getActiveLocale() !== "en";
}

function formatOffsetHex(offset: number): string {
  return `+0x${offset.toString(16).toUpperCase().padStart(2, "0")}`;
}

function truncateText(text: string, maxChars: number): string {
  if (maxChars <= 1) return text.slice(0, 1);
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars - 1)}…`;
}

export class StructSubView {
  private readonly uid: string;
  private readonly spec: StructMemorySpec;
  private readonly diagnostics?: Diagnostics;
  private svgResources: ResourceBag | null = null;
  private readonly fieldCellsByName = new Map<string, CachedStructCell[]>();
  private lastComparison: StructComparisonResult | null = null;
  private lastCompareOptimal = false;
  private isDark = false;
  private hoveredEntry: StructLayoutEntry | null = null;
  private pinnedEntry: StructLayoutEntry | null = null;
  private activeHighlightedName: string | null = null;

  constructor(uid: string, spec: StructMemorySpec, diagnostics?: Diagnostics) {
    this.uid = uid;
    this.spec = spec;
    this.diagnostics = diagnostics;
  }

  render(
    frame: TemplateFrameElements,
    style: PlotStyle,
    theme: ThemeInfo,
    state: StructViewState,
    preserveCamera: boolean,
  ): void {
    this.dispose();
    const svgRes = new ResourceBag(this.diagnostics);
    this.svgResources = svgRes;

    const spec = this.spec;
    const preset = getPlotStylePreset(style, theme);
    const palette = getSandboxStylePalette(style, theme);
    const colors = preset.curveColors;
    const isDark = theme.mode === "dark";
    this.isDark = isDark;

    const comparison = computeOptimalStructLayout(spec.fields, {
      arch: state.arch,
      pack: state.pack,
    });
    this.lastComparison = comparison;
    this.lastCompareOptimal = state.compareOptimal;

    const original = comparison.original;
    const optimized = comparison.optimized;
    const bytesPerRow = spec.bytesPerRow !== null && spec.bytesPerRow > 0 ? spec.bytesPerRow : original.wordSize;

    const zh = isZh();
    const monoFont = "var(--font-monospace, ui-monospace, SFMono-Regular, Menlo, monospace)";
    const uiFont = theme.fontFamily || "sans-serif";

    const cellW = bytesPerRow <= 4 ? 76 : (bytesPerRow <= 8 ? 50 : 34);
    const cellH = 38;
    const rowGap = 6;
    const offsetColW = 58;
    const panelInnerW = offsetColW + bytesPerRow * cellW;
    const panelPadX = 20;
    const panelTopY = 20;
    const headerH = 26;
    const colRulerH = 18;
    const panelGap = 34;

    const origRows = Math.max(1, Math.ceil(original.totalSize / bytesPerRow));
    const optRows = Math.max(1, Math.ceil(optimized.totalSize / bytesPerRow));
    const maxRows = state.compareOptimal ? Math.max(origRows, optRows) : origRows;

    const gridHeight = maxRows * cellH + Math.max(0, maxRows - 1) * rowGap;
    const totalW = state.compareOptimal
      ? panelPadX * 2 + panelInnerW * 2 + panelGap
      : panelPadX * 2 + panelInnerW;
    const totalH = panelTopY + headerH + colRulerH + gridHeight + 22;

    const svg = createSvgElement("svg");
    setSvgAttributes(svg, {
      class: "fv-mem-svg fv-mem-struct-svg",
      width: totalW,
      height: totalH,
      role: "img",
      "aria-label": spec.title ?? "Struct memory layout",
    });

    // Diagonal hatch pattern for padding bytes
    const defs = createSvgElement("defs");
    const hatchId = `${this.uid}-pad-hatch`;
    const pattern = createSvgElement("pattern");
    setSvgAttributes(pattern, {
      id: hatchId,
      width: 8,
      height: 8,
      patternUnits: "userSpaceOnUse",
      patternTransform: "rotate(45)",
    });
    const patBg = createSvgElement("rect");
    setSvgAttributes(patBg, {
      width: 8,
      height: 8,
      fill: palette.panel,
    });
    const patLine = createSvgElement("line");
    setSvgAttributes(patLine, {
      x1: 0,
      y1: 0,
      x2: 0,
      y2: 8,
      stroke: palette.muted,
      "stroke-opacity": isDark ? 0.35 : 0.28,
      "stroke-width": 2,
    });
    pattern.append(patBg, patLine);
    defs.append(pattern);
    svg.append(defs);

    const colorByFieldName = new Map<string, string>();
    spec.fields.forEach((f, idx) => {
      colorByFieldName.set(f.name, f.color ?? colors[idx % colors.length] ?? palette.accent);
    });

    const drawLayoutPanel = (
      layout: StructLayoutResult,
      originX: number,
      panelTitle: string,
      panelKey: string,
    ): void => {
      const panelGroup = createSvgElement("g");
      setSvgAttributes(panelGroup, {
        class: "fv-mem-struct-panel",
        "data-panel": panelKey,
      });

      const heading = createSvgElement("text");
      setSvgAttributes(heading, {
        x: originX + offsetColW,
        y: panelTopY + 14,
        fill: palette.text,
        "font-family": uiFont,
        "font-size": 12.5,
        "font-weight": 700,
      });
      heading.textContent = panelTitle;
      panelGroup.append(heading);

      const rulerY = panelTopY + headerH + 11;
      for (let col = 0; col < bytesPerRow; col += 1) {
        const colLabel = createSvgElement("text");
        setSvgAttributes(colLabel, {
          x: originX + offsetColW + col * cellW + cellW / 2,
          y: rulerY,
          fill: palette.muted,
          "font-family": monoFont,
          "font-size": 10,
          "text-anchor": "middle",
        });
        colLabel.textContent = `+${col}`;
        panelGroup.append(colLabel);
      }

      const gridTop = panelTopY + headerH + colRulerH;
      const numRows = Math.max(1, Math.ceil(layout.totalSize / bytesPerRow));

      for (let row = 0; row < numRows; row += 1) {
        const ry = gridTop + row * (cellH + rowGap);
        const offLabel = createSvgElement("text");
        setSvgAttributes(offLabel, {
          x: originX + offsetColW - 8,
          y: ry + cellH / 2,
          fill: palette.muted,
          "font-family": monoFont,
          "font-size": 10.5,
          "text-anchor": "end",
          "dominant-baseline": "central",
        });
        offLabel.textContent = formatOffsetHex(row * bytesPerRow);
        panelGroup.append(offLabel);

        const rowBg = createSvgElement("rect");
        setSvgAttributes(rowBg, {
          x: originX + offsetColW,
          y: ry,
          width: bytesPerRow * cellW,
          height: cellH,
          rx: 4,
          fill: "none",
          stroke: palette.border,
          "stroke-width": 1,
        });
        panelGroup.append(rowBg);
      }

      for (const entry of layout.entries) {
        let cursor = entry.offset;
        let remaining = entry.size;
        let firstChunk = true;
        const fieldColor = entry.kind === "field"
          ? (colorByFieldName.get(entry.name) ?? palette.accent)
          : palette.muted;

        while (remaining > 0) {
          const row = Math.floor(cursor / bytesPerRow);
          const col = cursor % bytesPerRow;
          const span = Math.min(remaining, bytesPerRow - col);
          const rx = originX + offsetColW + col * cellW;
          const ry = gridTop + row * (cellH + rowGap);
          const rw = span * cellW;

          const chunkGroup = createSvgElement("g");
          setSvgAttributes(chunkGroup, {
            class: entry.kind === "padding" ? "fv-mem-padding-cell" : "fv-mem-struct-cell",
            "data-entry-kind": entry.kind,
            "data-entry-name": entry.name,
            "data-offset": entry.offset,
            "data-size": entry.size,
          });

          const cellRect = createSvgElement("rect");
          if (entry.kind === "padding") {
            setSvgAttributes(cellRect, {
              x: rx + 1,
              y: ry + 1,
              width: Math.max(2, rw - 2),
              height: cellH - 2,
              rx: 3,
              fill: `url(#${hatchId})`,
              stroke: palette.border,
              "stroke-dasharray": "3 2",
              "stroke-width": 1,
            });
          } else {
            setSvgAttributes(cellRect, {
              x: rx + 1,
              y: ry + 1,
              width: Math.max(2, rw - 2),
              height: cellH - 2,
              rx: 4,
              fill: fieldColor,
              "fill-opacity": isDark ? 0.24 : 0.16,
              stroke: fieldColor,
              "stroke-width": 1.25,
              "data-highlighted": "false",
            });
            const list = this.fieldCellsByName.get(entry.name) ?? [];
            list.push({ rect: cellRect, fieldColor });
            this.fieldCellsByName.set(entry.name, list);
          }
          chunkGroup.append(cellRect);

          for (let b = 1; b < span; b += 1) {
            const div = createSvgElement("line");
            setSvgAttributes(div, {
              x1: rx + b * cellW,
              y1: ry + 4,
              x2: rx + b * cellW,
              y2: ry + cellH - 4,
              stroke: entry.kind === "padding" ? palette.border : fieldColor,
              "stroke-opacity": entry.kind === "padding" ? 1 : 0.35,
              "stroke-width": 0.75,
              "stroke-dasharray": "2 2",
            });
            chunkGroup.append(div);
          }

          const maxChars = Math.max(2, Math.floor((rw - 8) / 6.5));
          const label = createSvgElement("text");
          setSvgAttributes(label, {
            x: rx + rw / 2,
            y: ry + (entry.kind === "field" && firstChunk && rw >= 60 ? cellH * 0.37 : cellH / 2),
            fill: entry.kind === "padding" ? palette.muted : palette.text,
            "font-family": entry.kind === "padding" ? monoFont : uiFont,
            "font-size": entry.kind === "padding" ? 9.5 : (rw < 44 ? 10 : 11.5),
            "font-weight": entry.kind === "padding" ? 500 : 600,
            "text-anchor": "middle",
            "dominant-baseline": "central",
          });
          label.textContent = entry.kind === "padding"
            ? (rw >= 52 ? `pad (${entry.size}B)` : "pad")
            : truncateText(firstChunk ? entry.name : `${entry.name}…`, maxChars);
          chunkGroup.append(label);

          if (entry.kind === "field" && firstChunk && rw >= 60) {
            const sub = createSvgElement("text");
            setSvgAttributes(sub, {
              x: rx + rw / 2,
              y: ry + cellH * 0.72,
              fill: palette.muted,
              "font-family": monoFont,
              "font-size": 9.5,
              "text-anchor": "middle",
              "dominant-baseline": "central",
            });
            sub.textContent = truncateText(`${entry.type} · ${entry.size}B`, Math.max(4, Math.floor((rw - 8) / 5.8)));
            chunkGroup.append(sub);
          }

          if (entry.kind === "field") {
            svgRes.listen(chunkGroup, "pointerenter", ((ev: PointerEvent) => {
              if (ev.pointerType === "touch") return;
              this.hoveredEntry = entry;
              this.syncActiveHighlight(frame);
            }) as EventListener);

            svgRes.listen(chunkGroup, "pointerleave", ((ev: PointerEvent) => {
              if (ev.pointerType === "touch") return;
              if (this.hoveredEntry === entry) {
                this.hoveredEntry = null;
                this.syncActiveHighlight(frame);
              }
            }) as EventListener);

            // Mobile tap & desktop click toggles field pin in-place
            svgRes.listen(chunkGroup, "click", () => {
              if (this.pinnedEntry !== null && this.pinnedEntry.name === entry.name) {
                this.pinnedEntry = null;
                if (this.hoveredEntry?.name === entry.name) {
                  this.hoveredEntry = null;
                }
              } else {
                this.pinnedEntry = entry;
              }
              this.syncActiveHighlight(frame);
            });
          }

          panelGroup.append(chunkGroup);
          cursor += span;
          remaining -= span;
          firstChunk = false;
        }
      }

      svg.append(panelGroup);
    };

    const origTitle = zh
      ? `当前声明顺序 (${state.arch}, pack=${state.pack}) — ${original.totalSize} B`
      : `Declared Order (${state.arch}, pack=${state.pack}) — ${original.totalSize} B`;
    drawLayoutPanel(original, panelPadX, origTitle, "original");

    if (state.compareOptimal) {
      const optOriginX = panelPadX + panelInnerW + panelGap;
      const optTitle = comparison.bytesSaved > 0
        ? (zh
          ? `最优对齐重排 — ${optimized.totalSize} B (节省 ${comparison.bytesSaved} B)`
          : `Optimal Reorder — ${optimized.totalSize} B (Saved ${comparison.bytesSaved} B)`)
        : (zh
          ? `最优对齐重排 — ${optimized.totalSize} B (已最优)`
          : `Optimal Reorder — ${optimized.totalSize} B (Already Optimal)`);
      drawLayoutPanel(optimized, optOriginX, optTitle, "optimized");
    }

    frame.mountSvg(svg, { x: 0, y: 0, width: totalW, height: totalH, padding: 8 }, preserveCamera);
    this.syncActiveHighlight(frame);
  }

  clearSelection(frame: TemplateFrameElements): void {
    this.hoveredEntry = null;
    this.pinnedEntry = null;
    this.syncActiveHighlight(frame);
  }

  dispose(): void {
    this.svgResources?.dispose();
    this.svgResources = null;
    this.fieldCellsByName.clear();
    this.lastComparison = null;
    this.activeHighlightedName = null;
  }

  private syncActiveHighlight(frame: TemplateFrameElements): void {
    const activeEntry = this.hoveredEntry ?? this.pinnedEntry;
    const nextName = activeEntry?.name ?? null;

    if (this.activeHighlightedName !== nextName) {
      if (this.activeHighlightedName !== null) {
        this.setFieldHighlight(this.activeHighlightedName, false);
      }
      if (nextName !== null) {
        this.setFieldHighlight(nextName, true);
      }
      this.activeHighlightedName = nextName;
    }

    this.updateReadouts(frame, activeEntry);
  }

  private setFieldHighlight(fieldName: string, highlighted: boolean): void {
    const cells = this.fieldCellsByName.get(fieldName);
    if (cells === undefined) return;
    const opacity = highlighted ? (this.isDark ? "0.42" : "0.32") : (this.isDark ? "0.24" : "0.16");
    const strokeW = highlighted ? "2.2" : "1.25";
    const attrVal = highlighted ? "true" : "false";
    for (const cell of cells) {
      cell.rect.setAttribute("fill-opacity", opacity);
      cell.rect.setAttribute("stroke-width", strokeW);
      cell.rect.setAttribute("data-highlighted", attrVal);
    }
  }

  private updateReadouts(
    frame: TemplateFrameElements,
    activeEntry: StructLayoutEntry | null,
  ): void {
    const comparison = this.lastComparison;
    if (comparison === null) return;
    const { original, optimized, bytesSaved, percentSaved } = comparison;
    const zh = isZh();

    const readouts: ReadoutValue[] = [
      {
        label: zh ? "总大小" : "Total Size",
        value: original.totalSize,
        formatted: `${original.totalSize} B (align ${original.structAlign})`,
      },
      {
        label: zh ? "有效载荷" : "Payload",
        value: original.payloadBytes,
        formatted: `${original.payloadBytes} B`,
      },
      {
        label: "Padding",
        value: original.paddingBytes,
        formatted: `${original.paddingBytes} B (${original.wastePercent.toFixed(1)}%)`,
      },
    ];

    if (this.lastCompareOptimal) {
      readouts.push({
        label: zh ? "重排后" : "Optimized",
        value: optimized.totalSize,
        formatted: bytesSaved > 0
          ? `${optimized.totalSize} B (−${bytesSaved} B / −${percentSaved.toFixed(1)}%)`
          : `${optimized.totalSize} B (0 B saved)`,
      });
    }

    if (activeEntry !== null) {
      readouts.push({
        label: activeEntry.name,
        value: activeEntry.offset,
        formatted: `${activeEntry.type} @ ${formatOffsetHex(activeEntry.offset)}..${formatOffsetHex(activeEntry.offset + activeEntry.size)} (${activeEntry.size}B, align ${activeEntry.align})`,
      });
    }

    frame.setReadouts(readouts);
  }
}
