import { getActiveLocale } from "../../core/i18n";
import type { Diagnostics } from "../../core/runtime/diagnostics";
import { ResourceBag } from "../../core/runtime/resourceBag";
import type { PlotStyle, ReadoutValue, ThemeInfo } from "../../core/types";
import { getPlotStylePreset, getSandboxStylePalette } from "../../render/styles";
import { appendSvg, createSvgElement, setSvgAttributes } from "../../render/svg/svgUtil";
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
  private readonly fieldCellsByKey = new Map<string, CachedStructCell[]>();
  private lastComparison: StructComparisonResult | null = null;
  private lastCompareOptimal = false;
  private isDark = false;
  private hoveredEntry: { key: string; entry: StructLayoutEntry } | null = null;
  private pinnedEntry: { key: string; entry: StructLayoutEntry } | null = null;
  private activeHighlightedKey: string | null = null;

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
    const origGridH = origRows * cellH + Math.max(0, origRows - 1) * rowGap;
    const optGridH = optRows * cellH + Math.max(0, optRows - 1) * rowGap;
    const sideBySideW = panelPadX * 2 + panelInnerW * 2 + panelGap;
    const measuredW = Math.round(frame.stage.clientWidth || frame.root.clientWidth || 0);
    const stackPanels = state.compareOptimal && measuredW > 0 && measuredW < sideBySideW;
    const stackGap = 24;

    const totalW = state.compareOptimal && !stackPanels
      ? sideBySideW
      : panelPadX * 2 + panelInnerW;
    const panelBlockH = (gridH: number): number => headerH + colRulerH + gridH;
    const totalH = state.compareOptimal && stackPanels
      ? panelTopY + panelBlockH(origGridH) + stackGap + panelBlockH(optGridH) + 22
      : panelTopY + panelBlockH(state.compareOptimal ? Math.max(origGridH, optGridH) : origGridH) + 22;

    const svg = createSvgElement("svg");
    setSvgAttributes(svg, {
      class: "fv-mem-svg fv-mem-struct-svg",
      width: totalW,
      height: totalH,
      "data-compare-layout": state.compareOptimal ? (stackPanels ? "stacked" : "side-by-side") : "single",
      role: "img",
      "aria-label": spec.title ?? "Struct memory layout",
    });

    const defs = appendSvg(svg, "defs");
    const hatchId = `${this.uid}-pad-hatch`;
    const pattern = appendSvg(defs, "pattern", { id: hatchId, width: 8, height: 8, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" });
    appendSvg(pattern, "rect", { width: 8, height: 8, fill: palette.panel });
    appendSvg(pattern, "line", { x1: 0, y1: 0, x2: 0, y2: 8, stroke: palette.muted, "stroke-opacity": isDark ? 0.35 : 0.28, "stroke-width": 2 });

    const colorByFieldName = new Map<string, string>();
    spec.fields.forEach((f, idx) => {
      colorByFieldName.set(f.name, f.color ?? colors[idx % colors.length] ?? palette.accent);
    });

    const drawLayoutPanel = (
      layout: StructLayoutResult,
      originX: number,
      originY: number,
      panelTitle: string,
      panelKey: string,
    ): void => {
      const panelGroup = appendSvg(svg, "g", { class: "fv-mem-struct-panel", "data-panel": panelKey });
      appendSvg(panelGroup, "text", { x: originX + offsetColW, y: originY + 14, fill: palette.text, "font-family": uiFont, "font-size": 12.5, "font-weight": 700 }, panelTitle);
      const rulerY = originY + headerH + 11;
      for (let col = 0; col < bytesPerRow; col += 1) {
        appendSvg(panelGroup, "text", { x: originX + offsetColW + col * cellW + cellW / 2, y: rulerY, fill: palette.muted, "font-family": monoFont, "font-size": 11, "text-anchor": "middle" }, `+${col}`);
      }
      const gridTop = originY + headerH + colRulerH;
      const numRows = Math.max(1, Math.ceil(layout.totalSize / bytesPerRow));
      for (let row = 0; row < numRows; row += 1) {
        const ry = gridTop + row * (cellH + rowGap);
        appendSvg(panelGroup, "text", { x: originX + offsetColW - 8, y: ry + cellH / 2, fill: palette.muted, "font-family": monoFont, "font-size": 10.5, "text-anchor": "end", "dominant-baseline": "central" }, formatOffsetHex(row * bytesPerRow));
        appendSvg(panelGroup, "rect", { x: originX + offsetColW, y: ry, width: bytesPerRow * cellW, height: cellH, rx: 4, fill: "none", stroke: palette.border, "stroke-width": 1 });
      }

      const nameOccurrence = new Map<string, number>();
      for (const entry of layout.entries) {
        const occ = nameOccurrence.get(entry.name) ?? 0;
        if (entry.kind === "field") nameOccurrence.set(entry.name, occ + 1);
        const entryKey = `${entry.name}#${occ}`;
        let cursor = entry.offset;
        let remaining = entry.size;
        let firstChunk = true;
        const fieldColor = entry.kind === "field" ? (colorByFieldName.get(entry.name) ?? palette.accent) : palette.muted;

        while (remaining > 0) {
          const row = Math.floor(cursor / bytesPerRow);
          const col = cursor % bytesPerRow;
          const span = Math.min(remaining, bytesPerRow - col);
          const rx = originX + offsetColW + col * cellW;
          const ry = gridTop + row * (cellH + rowGap);
          const rw = span * cellW;
          const isPad = entry.kind === "padding";
          const chunkGroup = appendSvg(panelGroup, "g", {
            class: isPad ? "fv-mem-padding-cell" : "fv-mem-struct-cell",
            "data-entry-kind": entry.kind, "data-entry-name": entry.name, "data-entry-key": entryKey, "data-offset": entry.offset, "data-size": entry.size,
          });
          const cellRect = appendSvg(chunkGroup, "rect", isPad
            ? { x: rx + 1, y: ry + 1, width: Math.max(2, rw - 2), height: cellH - 2, rx: 3, fill: `url(#${hatchId})`, stroke: palette.border, "stroke-dasharray": "3 2", "stroke-width": 1 }
            : { x: rx + 1, y: ry + 1, width: Math.max(2, rw - 2), height: cellH - 2, rx: 4, fill: fieldColor, "fill-opacity": isDark ? 0.24 : 0.16, stroke: fieldColor, "stroke-width": 1.25, "data-highlighted": "false" });
          if (!isPad) {
            const list = this.fieldCellsByKey.get(entryKey) ?? [];
            list.push({ rect: cellRect, fieldColor });
            this.fieldCellsByKey.set(entryKey, list);
          }
          for (let b = 1; b < span; b += 1) {
            appendSvg(chunkGroup, "line", { x1: rx + b * cellW, y1: ry + 4, x2: rx + b * cellW, y2: ry + cellH - 4, stroke: isPad ? palette.border : fieldColor, "stroke-opacity": isPad ? 1 : 0.35, "stroke-width": 0.75, "stroke-dasharray": "2 2" });
          }
          const maxChars = Math.max(2, Math.floor((rw - 8) / 6.5));
          appendSvg(chunkGroup, "text", {
            x: rx + rw / 2, y: ry + (!isPad && firstChunk && rw >= 60 ? cellH * 0.37 : cellH / 2),
            fill: isPad ? palette.muted : palette.text, "font-family": isPad ? monoFont : uiFont, "font-size": isPad ? 9.5 : (rw < 44 ? 10 : 11.5),
            "font-weight": isPad ? 500 : 600, "text-anchor": "middle", "dominant-baseline": "central",
          }, isPad ? (rw >= 52 ? `pad (${entry.size}B)` : "pad") : truncateText(firstChunk ? entry.name : `${entry.name}…`, maxChars));
          if (!isPad && firstChunk && rw >= 60) {
            appendSvg(chunkGroup, "text", { x: rx + rw / 2, y: ry + cellH * 0.72, fill: palette.muted, "font-family": monoFont, "font-size": 9.5, "text-anchor": "middle", "dominant-baseline": "central" }, truncateText(`${entry.type} · ${entry.size}B`, Math.max(4, Math.floor((rw - 8) / 5.8))));
          }

          if (entry.kind === "field") {
            svgRes.listen(chunkGroup, "pointerenter", ((ev: PointerEvent) => {
              if (ev.pointerType === "touch") return;
              this.hoveredEntry = { key: entryKey, entry };
              this.syncActiveHighlight(frame);
            }) as EventListener);

            svgRes.listen(chunkGroup, "pointerleave", ((ev: PointerEvent) => {
              if (ev.pointerType === "touch") return;
              if (this.hoveredEntry?.key === entryKey) {
                this.hoveredEntry = null;
                this.syncActiveHighlight(frame);
              }
            }) as EventListener);

            // Mobile tap & desktop click toggles field pin in-place (scoped by offset key)
            svgRes.listen(chunkGroup, "click", () => {
              if (this.pinnedEntry !== null && this.pinnedEntry.key === entryKey) {
                this.pinnedEntry = null;
                if (this.hoveredEntry?.key === entryKey) {
                  this.hoveredEntry = null;
                }
              } else {
                this.pinnedEntry = { key: entryKey, entry };
              }
              this.syncActiveHighlight(frame);
            });
          }

          cursor += span;
          remaining -= span;
          firstChunk = false;
        }
      }
    };

    const origTitle = zh
      ? `当前声明顺序 (${state.arch}, pack=${state.pack}) — ${original.totalSize} B`
      : `Declared Order (${state.arch}, pack=${state.pack}) — ${original.totalSize} B`;
    drawLayoutPanel(original, panelPadX, panelTopY, origTitle, "original");

    if (state.compareOptimal) {
      const optOriginX = stackPanels ? panelPadX : panelPadX + panelInnerW + panelGap;
      const optOriginY = stackPanels ? panelTopY + panelBlockH(origGridH) + stackGap : panelTopY;
      const optTitle = comparison.bytesSaved > 0
        ? (zh
          ? `最优对齐重排 — ${optimized.totalSize} B (节省 ${comparison.bytesSaved} B)`
          : `Optimal Reorder — ${optimized.totalSize} B (Saved ${comparison.bytesSaved} B)`)
        : (zh
          ? `最优对齐重排 — ${optimized.totalSize} B (已最优)`
          : `Optimal Reorder — ${optimized.totalSize} B (Already Optimal)`);
      drawLayoutPanel(optimized, optOriginX, optOriginY, optTitle, "optimized");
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
    this.fieldCellsByKey.clear();
    this.lastComparison = null;
    this.activeHighlightedKey = null;
  }

  private syncActiveHighlight(frame: TemplateFrameElements): void {
    const active = this.hoveredEntry ?? this.pinnedEntry;
    const nextKey = active?.key ?? null;

    if (this.activeHighlightedKey !== nextKey) {
      if (this.activeHighlightedKey !== null) {
        this.setFieldHighlight(this.activeHighlightedKey, false);
      }
      if (nextKey !== null) {
        this.setFieldHighlight(nextKey, true);
      }
      this.activeHighlightedKey = nextKey;
    }

    this.updateReadouts(frame, active?.entry ?? null);
  }

  private setFieldHighlight(entryKey: string, highlighted: boolean): void {
    const cells = this.fieldCellsByKey.get(entryKey);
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
