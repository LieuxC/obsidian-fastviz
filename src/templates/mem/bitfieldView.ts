import { getActiveLocale } from "../../core/i18n";
import type { Diagnostics } from "../../core/runtime/diagnostics";
import { ResourceBag } from "../../core/runtime/resourceBag";
import type { PlotStyle, ReadoutValue, ThemeInfo } from "../../core/types";
import { getPlotStylePreset, getSandboxStylePalette } from "../../render/styles";
import { createSvgElement, setSvgAttributes } from "../../render/svg/svgUtil";
import type { TemplateFrameElements } from "../shared/templateFrame";
import {
  buildBitfieldRowSegments,
  decodeIeee754,
  extractFieldBits,
  formatBinary,
  formatHex,
  getBit,
  maskForBits,
  toSignedTwosComplement,
} from "./bitfield";
import type { BitfieldSpec } from "./schema";

interface CachedBitCell {
  readonly group: SVGGElement;
  readonly rect: SVGRectElement;
  readonly text: SVGTextElement;
  readonly fieldName: string;
  readonly fieldColor: string;
}

interface CachedFieldBand {
  readonly rect: SVGRectElement;
  readonly label: SVGTextElement;
  readonly baseColor: string;
}

interface BitfieldPaletteCache {
  readonly isDark: boolean;
  readonly panel: string;
  readonly border: string;
  readonly text: string;
  readonly muted: string;
}

export interface BitfieldViewCallbacks {
  readonly onBitToggle: (bitIndex: number, fieldIndex: number) => void;
  readonly onFieldInspect: (fieldIndex: number) => void;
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

export class BitfieldSubView {
  private readonly spec: BitfieldSpec;
  private readonly diagnostics?: Diagnostics;
  private svg: SVGSVGElement | null = null;
  private svgResources: ResourceBag | null = null;
  private readonly bitCells = new Map<number, CachedBitCell>();
  private readonly fieldBands = new Map<number, CachedFieldBand[]>();
  private paletteCache: BitfieldPaletteCache | null = null;
  private lastBits: bigint | null = null;
  private lastActiveFieldIndex: number | null = null;

  constructor(spec: BitfieldSpec, diagnostics?: Diagnostics) {
    this.spec = spec;
    this.diagnostics = diagnostics;
  }

  hasSvg(): boolean {
    return this.svg !== null;
  }

  render(
    frame: TemplateFrameElements,
    style: PlotStyle,
    theme: ThemeInfo,
    currentBits: bigint,
    activeFieldIndex: number | null,
    callbacks: BitfieldViewCallbacks,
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

    this.paletteCache = {
      isDark,
      panel: palette.panel,
      border: palette.border,
      text: palette.text,
      muted: palette.muted,
    };

    const segments = buildBitfieldRowSegments(spec);
    const rowCount = Math.max(1, Math.ceil(spec.bits / spec.bitsPerRow));
    const showByteRuler = rowCount > 1 && spec.bitsPerRow % 8 === 0;
    const leftMargin = showByteRuler ? 58 : 20;
    const rightMargin = 20;
    const topMargin = 18;
    const bottomMargin = 18;

    const cellW = spec.bitsPerRow <= 8
      ? 48
      : (spec.bitsPerRow <= 16 ? 34 : (spec.bitsPerRow <= 32 ? 22 : 14));
    const gridW = spec.bitsPerRow * cellW;
    const rulerH = 18;
    const fieldBandH = spec.interactive ? 28 : 42;
    const bitBoxH = spec.interactive ? 30 : 0;
    const rowGap = spec.interactive ? 18 : 14;
    const rowTotalH = rulerH + fieldBandH + bitBoxH;

    const totalW = leftMargin + gridW + rightMargin;
    const totalH = topMargin + rowCount * rowTotalH + Math.max(0, rowCount - 1) * rowGap + bottomMargin;

    const svg = createSvgElement("svg");
    setSvgAttributes(svg, {
      class: "fv-mem-svg fv-mem-bitfield-svg",
      width: totalW,
      height: totalH,
      role: "img",
      "aria-label": spec.title ?? "Bitfield diagram",
    });

    const monoFont = "var(--font-monospace, ui-monospace, SFMono-Regular, Menlo, monospace)";
    const uiFont = theme.fontFamily || "sans-serif";

    // Draw row rulers & byte offset labels
    for (let row = 0; row < rowCount; row += 1) {
      const rowY = topMargin + row * (rowTotalH + rowGap);

      if (showByteRuler) {
        const byteOffset = (row * spec.bitsPerRow) / 8;
        const offsetText = createSvgElement("text");
        setSvgAttributes(offsetText, {
          x: leftMargin - 10,
          y: rowY + rulerH + (fieldBandH + bitBoxH) / 2,
          fill: palette.muted,
          "font-family": monoFont,
          "font-size": 11,
          "text-anchor": "end",
          "dominant-baseline": "central",
        });
        offsetText.textContent = formatOffsetHex(byteOffset);
        svg.append(offsetText);
      }

      const bitsInRow = Math.min(spec.bitsPerRow, spec.bits - row * spec.bitsPerRow);
      for (let col = 0; col < bitsInRow; col += 1) {
        const visualSlot = row * spec.bitsPerRow + col;
        const bitLabel = spec.bitOrder === "msb"
          ? spec.bits - 1 - visualSlot
          : (rowCount > 1 ? col : visualSlot);
        const showTick =
          spec.bitsPerRow <= 32 ||
          col === 0 ||
          col === bitsInRow - 1 ||
          col % 4 === 0;
        if (!showTick) continue;

        const tick = createSvgElement("text");
        setSvgAttributes(tick, {
          x: leftMargin + col * cellW + cellW / 2,
          y: rowY + rulerH - 5,
          fill: palette.muted,
          "font-family": monoFont,
          "font-size": cellW >= 20 ? 9.5 : 8,
          "text-anchor": "middle",
        });
        tick.textContent = String(bitLabel);
        svg.append(tick);
      }
    }

    // Draw field spans & optional clickable bit boxes
    for (const seg of segments) {
      const rowY = topMargin + seg.row * (rowTotalH + rowGap);
      const bandY = rowY + rulerH;
      const x = leftMargin + seg.startCol * cellW;
      const w = seg.spanCols * cellW;
      const baseColor = seg.field.color ?? colors[seg.fieldIndex % colors.length] ?? palette.accent;
      const isActive = activeFieldIndex === seg.fieldIndex;

      const group = createSvgElement("g");
      setSvgAttributes(group, {
        class: "fv-mem-field-group",
        "data-field-index": seg.fieldIndex,
        "data-field-name": seg.field.name,
      });

      const bandGroup = createSvgElement("g");
      setSvgAttributes(bandGroup, {
        class: "fv-mem-field-band fv-svg-interactive",
        "data-field-index": seg.fieldIndex,
      });

      const rect = createSvgElement("rect");
      setSvgAttributes(rect, {
        x: x + 0.75,
        y: bandY,
        width: Math.max(2, w - 1.5),
        height: fieldBandH,
        rx: 4,
        fill: baseColor,
        "fill-opacity": this.bandFillOpacity(isActive, isDark),
        stroke: baseColor,
        "stroke-width": isActive ? 2 : 1.2,
      });
      bandGroup.append(rect);

      const maxChars = Math.max(2, Math.floor((w - 8) / 6.8));
      const suffix = !seg.isContinuation && w >= 66 ? ` (${seg.field.bits}b)` : "";
      const displayLabel = truncateText(`${seg.label}${suffix}`, maxChars);
      const labelEl = createSvgElement("text");
      setSvgAttributes(labelEl, {
        x: x + w / 2,
        y: bandY + fieldBandH / 2,
        fill: palette.text,
        "font-family": uiFont,
        "font-size": w < 30 ? 9.5 : 11.5,
        "font-weight": isActive ? 700 : 600,
        "text-anchor": "middle",
        "dominant-baseline": "central",
      });
      labelEl.textContent = displayLabel;
      bandGroup.append(labelEl);

      const bandList = this.fieldBands.get(seg.fieldIndex) ?? [];
      bandList.push({ rect, label: labelEl, baseColor });
      this.fieldBands.set(seg.fieldIndex, bandList);

      svgRes.listen(group, "pointerenter", ((ev: PointerEvent) => {
        if (ev.pointerType === "touch") return;
        callbacks.onFieldInspect(seg.fieldIndex);
      }) as EventListener);

      // Mobile tap & desktop click on field band inspects the field
      svgRes.listen(bandGroup, "click", () => {
        callbacks.onFieldInspect(seg.fieldIndex);
      });

      group.append(bandGroup);

      // Clickable 0/1 bit cells when interactive
      if (spec.interactive) {
        const bitY = bandY + fieldBandH + 2;
        seg.bitIndices.forEach((bitIndex, localIdx) => {
          const bx = leftMargin + (seg.startCol + localIdx) * cellW;
          const bitVal = getBit(currentBits, bitIndex);

          const bitGroup = createSvgElement("g");
          setSvgAttributes(bitGroup, {
            class: "fv-mem-bit-cell fv-svg-interactive",
            "data-bit-index": bitIndex,
            "data-bit-value": bitVal,
            role: "button",
            tabindex: 0,
            "aria-label": `Bit ${bitIndex} (${seg.field.name}): ${bitVal}`,
          });

          const bitRect = createSvgElement("rect");
          setSvgAttributes(bitRect, {
            x: bx + 0.75,
            y: bitY,
            width: Math.max(2, cellW - 1.5),
            height: bitBoxH - 2,
            rx: 3,
            fill: bitVal === 1 ? baseColor : palette.panel,
            "fill-opacity": bitVal === 1 ? (isDark ? 0.42 : 0.25) : 1,
            stroke: bitVal === 1 ? baseColor : palette.border,
            "stroke-width": bitVal === 1 ? 1.4 : 1,
          });
          bitGroup.append(bitRect);

          const bitText = createSvgElement("text");
          setSvgAttributes(bitText, {
            x: bx + cellW / 2,
            y: bitY + (bitBoxH - 2) / 2,
            fill: bitVal === 1 ? palette.text : palette.muted,
            "font-family": monoFont,
            "font-size": cellW >= 20 ? 12 : 10,
            "font-weight": bitVal === 1 ? 700 : 500,
            "text-anchor": "middle",
            "dominant-baseline": "central",
          });
          bitText.textContent = String(bitVal);
          bitGroup.append(bitText);

          this.bitCells.set(bitIndex, {
            group: bitGroup,
            rect: bitRect,
            text: bitText,
            fieldName: seg.field.name,
            fieldColor: baseColor,
          });

          const onFlip = (): void => {
            callbacks.onBitToggle(bitIndex, seg.fieldIndex);
          };

          svgRes.listen(bitGroup, "click", (ev) => {
            ev.stopPropagation();
            onFlip();
          });
          svgRes.listen(bitGroup, "keydown", ((ev: KeyboardEvent) => {
            if (ev.key === "Enter" || ev.key === " ") {
              ev.preventDefault();
              onFlip();
            }
          }) as EventListener);

          group.append(bitGroup);
        });
      }

      svg.append(group);
    }

    this.svg = svg;
    this.lastBits = currentBits;
    this.lastActiveFieldIndex = activeFieldIndex;

    frame.mountSvg(svg, { x: 0, y: 0, width: totalW, height: totalH, padding: 8 }, preserveCamera);
    this.updateReadouts(frame, currentBits, activeFieldIndex);
  }

  /**
   * In-place bit-flip / preset / active-field update: ZERO SVG rebuild!
   * Updates only the changed bit cells' textContent, fill, fill-opacity, stroke,
   * active field band styling, and readout bar.
   */
  updateInPlace(
    frame: TemplateFrameElements,
    currentBits: bigint,
    activeFieldIndex: number | null,
  ): boolean {
    if (this.svg === null || this.paletteCache === null) return false;
    const pal = this.paletteCache;

    if (this.spec.interactive && this.lastBits !== currentBits) {
      const prevBits = this.lastBits;
      const activeFillOpacity = pal.isDark ? "0.42" : "0.25";
      for (const [bitIndex, cell] of this.bitCells) {
        const bitVal = getBit(currentBits, bitIndex);
        if (prevBits !== null && getBit(prevBits, bitIndex) === bitVal) continue;

        const isOne = bitVal === 1;
        cell.group.setAttribute("data-bit-value", String(bitVal));
        cell.group.setAttribute("aria-label", `Bit ${bitIndex} (${cell.fieldName}): ${bitVal}`);
        cell.text.textContent = String(bitVal);
        cell.text.setAttribute("fill", isOne ? pal.text : pal.muted);
        cell.text.setAttribute("font-weight", isOne ? "700" : "500");
        cell.rect.setAttribute("fill", isOne ? cell.fieldColor : pal.panel);
        cell.rect.setAttribute("fill-opacity", isOne ? activeFillOpacity : "1");
        cell.rect.setAttribute("stroke", isOne ? cell.fieldColor : pal.border);
        cell.rect.setAttribute("stroke-width", isOne ? "1.4" : "1");
      }
      this.lastBits = currentBits;
    }

    if (this.lastActiveFieldIndex !== activeFieldIndex) {
      if (this.lastActiveFieldIndex !== null) {
        this.applyFieldBandState(this.lastActiveFieldIndex, false, pal.isDark);
      }
      if (activeFieldIndex !== null) {
        this.applyFieldBandState(activeFieldIndex, true, pal.isDark);
      }
      this.lastActiveFieldIndex = activeFieldIndex;
    }

    this.updateReadouts(frame, currentBits, activeFieldIndex);
    return true;
  }

  updateReadouts(
    frame: TemplateFrameElements,
    currentBits: bigint,
    activeFieldIndex: number | null,
  ): void {
    const spec = this.spec;
    const readouts: ReadoutValue[] = [];
    const zh = isZh();

    if (spec.interactive) {
      const unsignedVal = currentBits & maskForBits(spec.bits);
      const signedVal = toSignedTwosComplement(unsignedVal, spec.bits);
      readouts.push({
        label: "Hex",
        value: Number(unsignedVal),
        formatted: formatHex(unsignedVal, spec.bits),
      });
      readouts.push({
        label: "UInt",
        value: Number(unsignedVal),
        formatted: unsignedVal.toString(10),
      });
      readouts.push({
        label: zh ? "Int(补码)" : "Int (2's)",
        value: Number(signedVal),
        formatted: signedVal.toString(10),
      });

      if (spec.ieee754 !== null) {
        const decoded = decodeIeee754(spec.ieee754, unsignedVal);
        readouts.push({
          label: zh ? "分类" : "Class",
          value: decoded.numericValue,
          formatted: decoded.classificationLabel,
        });
        if (decoded.unbiasedExp !== null) {
          readouts.push({
            label: "E - bias",
            value: decoded.unbiasedExp,
            formatted: `${decoded.expBits} - ${decoded.bias} = ${decoded.unbiasedExp}`,
          });
        }
        readouts.push({
          label: zh ? "真值" : "Value",
          value: decoded.numericValue,
          formatted: decoded.formattedValue,
        });
        readouts.push({
          label: zh ? "展开式" : "Formula",
          value: decoded.numericValue,
          formatted: decoded.formula,
        });
      }

      if (activeFieldIndex !== null) {
        const field = spec.fields[activeFieldIndex];
        if (field !== undefined) {
          const fVal = extractFieldBits(unsignedVal, field.highBit, field.lowBit);
          const binPreview = field.bits <= 12 ? ` · 0b${formatBinary(fVal, field.bits)}` : "";
          readouts.push({
            label: `${field.name} [${field.highBit}:${field.lowBit}]`,
            value: Number(fVal),
            formatted: `${fVal.toString(10)} (${formatHex(fVal, field.bits)}${binPreview})`,
          });
        }
      }
    } else {
      readouts.push({
        label: zh ? "总位宽" : "Total Bits",
        value: spec.bits,
        formatted: `${spec.bits} bits (${(spec.bits / 8).toFixed(spec.bits % 8 === 0 ? 0 : 1)} B)`,
      });
      readouts.push({
        label: zh ? "字段数" : "Fields",
        value: spec.fields.length,
        formatted: String(spec.fields.length),
      });
      if (activeFieldIndex !== null) {
        const field = spec.fields[activeFieldIndex];
        if (field !== undefined) {
          const desc = field.description ? ` — ${field.description}` : "";
          readouts.push({
            label: field.name,
            value: field.bits,
            formatted: `${field.bits} bits${desc}`,
          });
        }
      }
    }

    frame.setReadouts(readouts);
  }

  dispose(): void {
    this.svgResources?.dispose();
    this.svgResources = null;
    this.bitCells.clear();
    this.fieldBands.clear();
    this.svg = null;
    this.paletteCache = null;
    this.lastBits = null;
    this.lastActiveFieldIndex = null;
  }

  private bandFillOpacity(isActive: boolean, isDark: boolean): string {
    if (isActive) return isDark ? "0.38" : "0.28";
    return isDark ? "0.22" : "0.14";
  }

  private applyFieldBandState(fieldIndex: number, isActive: boolean, isDark: boolean): void {
    const bands = this.fieldBands.get(fieldIndex);
    if (bands === undefined) return;
    const opacity = this.bandFillOpacity(isActive, isDark);
    const strokeW = isActive ? "2" : "1.2";
    const weight = isActive ? "700" : "600";
    for (const band of bands) {
      band.rect.setAttribute("fill-opacity", opacity);
      band.rect.setAttribute("stroke-width", strokeW);
      band.label.setAttribute("font-weight", weight);
    }
  }
}
