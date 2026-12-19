import { getActiveLocale } from "../../core/i18n";
import type { Diagnostics } from "../../core/runtime/diagnostics";
import { ResourceBag } from "../../core/runtime/resourceBag";
import type { PlotStyle, ThemeInfo } from "../../core/types";
import { getPlotStylePreset, getSandboxStylePalette } from "../../render/styles";
import { createSvgElement, setSvgAttributes } from "../../render/svg/svgUtil";
import type { TemplateFrameElements } from "../shared/templateFrame";
import { computeRegionsLayout } from "./memoryLayout";
import type { MemorySlotSpec, RegionsMemorySpec } from "./schema";

interface CachedSlotRef {
  readonly rect: SVGRectElement;
  readonly accent: string;
  readonly regionTitle: string;
  readonly slot: MemorySlotSpec;
}

interface CachedCurveRef {
  readonly path: SVGPathElement;
  readonly from: string;
  readonly to: string;
}

function isZh(): boolean {
  return getActiveLocale() !== "en";
}

function truncateText(text: string, maxChars: number): string {
  if (maxChars <= 1) return text.slice(0, 1);
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars - 1)}…`;
}

export class RegionsSubView {
  private readonly uid: string;
  private readonly spec: RegionsMemorySpec;
  private readonly diagnostics?: Diagnostics;
  private svgResources: ResourceBag | null = null;
  private readonly slotRefs = new Map<string, CachedSlotRef>();
  private curveRefs: CachedCurveRef[] = [];
  private surfaceFill = "#ffffff";
  private borderStroke = "#cbd5e1";
  private isDark = false;
  private hoveredSlotId: string | null = null;
  private pinnedSlotId: string | null = null;
  private activeSlotId: string | null = null;

  constructor(uid: string, spec: RegionsMemorySpec, diagnostics?: Diagnostics) {
    this.uid = uid;
    this.spec = spec;
    this.diagnostics = diagnostics;
  }

  render(
    frame: TemplateFrameElements,
    style: PlotStyle,
    theme: ThemeInfo,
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

    this.surfaceFill = palette.surface;
    this.borderStroke = palette.border;
    this.isDark = isDark;

    const layout = computeRegionsLayout(spec.regions, spec.pointers);
    const monoFont = "var(--font-monospace, ui-monospace, SFMono-Regular, Menlo, monospace)";
    const uiFont = theme.fontFamily || "sans-serif";

    // Compute exact bounding box including left register badges & right-side self-column Bezier arcs
    let minX = 0;
    let minY = 0;
    let maxX = layout.width;
    let maxY = layout.height;

    for (const rg of layout.regions) {
      if (rg.x < minX) minX = rg.x;
      if (rg.y < minY) minY = rg.y;
      if (rg.x + rg.width > maxX) maxX = rg.x + rg.width;
      if (rg.y + rg.height > maxY) maxY = rg.y + rg.height;

      rg.slots.forEach((sg, sIdx) => {
        const slot = rg.region.slots[sIdx];
        if (slot?.tag !== undefined && slot.tag.length > 0) {
          const badgeW = Math.max(28, slot.tag.length * 6.5 + 10);
          const badgeLeft = sg.x - badgeW - 6;
          if (badgeLeft < minX) minX = badgeLeft;
        }
      });
    }

    for (const curve of layout.curves) {
      // Account for Bezier control point excursion and optional pointer label text
      const labelHalfW = curve.pointer.label ? curve.pointer.label.length * 3.5 + 10 : 12;
      if (curve.labelX - labelHalfW < minX) minX = curve.labelX - labelHalfW;
      if (curve.labelX + labelHalfW > maxX) maxX = curve.labelX + labelHalfW;
      if (curve.labelY - 12 < minY) minY = curve.labelY - 12;
      if (curve.labelY + 12 > maxY) maxY = curve.labelY + 12;
      if (curve.source.regionId === curve.target.regionId) {
        const arcPeakX = curve.labelX + 12;
        if (arcPeakX > maxX) maxX = arcPeakX;
      }
    }

    const boxW = Math.max(1, maxX - minX);
    const boxH = Math.max(1, maxY - minY);

    const svg = createSvgElement("svg");
    setSvgAttributes(svg, {
      class: "fv-mem-svg fv-mem-regions-svg",
      width: boxW,
      height: boxH,
      role: "img",
      "aria-label": spec.title ?? "Stack and Heap memory diagram",
    });

    const defs = createSvgElement("defs");
    const markerId = `${this.uid}-ptr-arrow`;
    const marker = createSvgElement("marker");
    setSvgAttributes(marker, {
      id: markerId,
      viewBox: "0 0 10 10",
      refX: 8.5,
      refY: 5,
      markerWidth: 6.5,
      markerHeight: 6.5,
      orient: "auto-start-reverse",
    });
    const arrowPath = createSvgElement("path");
    setSvgAttributes(arrowPath, {
      d: "M 0 1 L 9 5 L 0 9 z",
      fill: palette.accent,
    });
    marker.append(arrowPath);
    defs.append(marker);
    svg.append(defs);

    const regionColorByKind = (kind: "stack" | "heap" | "static" | "code", idx: number): string => {
      switch (kind) {
        case "stack":
          return colors[0] ?? palette.c1;
        case "heap":
          return colors[1] ?? palette.c2;
        case "static":
          return colors[3] ?? palette.c4;
        case "code":
          return colors[4] ?? palette.c5;
        default:
          return colors[idx % colors.length] ?? palette.accent;
      }
    };

    layout.regions.forEach((rg, rIdx) => {
      const accent = regionColorByKind(rg.region.kind, rIdx);

      const box = createSvgElement("rect");
      setSvgAttributes(box, {
        x: rg.x,
        y: rg.y,
        width: rg.width,
        height: rg.height,
        rx: 8,
        fill: palette.panel,
        stroke: palette.border,
        "stroke-width": 1.25,
      });
      svg.append(box);

      const headerRect = createSvgElement("rect");
      setSvgAttributes(headerRect, {
        x: rg.x,
        y: rg.y,
        width: rg.width,
        height: rg.headerHeight,
        rx: 8,
        fill: accent,
        "fill-opacity": isDark ? 0.25 : 0.14,
        stroke: accent,
        "stroke-width": 1.2,
      });
      svg.append(headerRect);

      const headerTitle = createSvgElement("text");
      setSvgAttributes(headerTitle, {
        x: rg.x + rg.width / 2,
        y: rg.y + rg.headerHeight / 2,
        fill: palette.text,
        "font-family": uiFont,
        "font-size": 12.5,
        "font-weight": 700,
        "text-anchor": "middle",
        "dominant-baseline": "central",
      });
      headerTitle.textContent = rg.region.title;
      svg.append(headerTitle);

      rg.slots.forEach((sg, sIdx) => {
        const slot = rg.region.slots[sIdx];
        if (slot === undefined) return;
        const slotAccent = slot.color ?? accent;

        const slotGroup = createSvgElement("g");
        setSvgAttributes(slotGroup, {
          class: "fv-mem-slot fv-svg-interactive",
          "data-slot-id": slot.id,
        });

        const slotRect = createSvgElement("rect");
        setSvgAttributes(slotRect, {
          x: sg.x,
          y: sg.y,
          width: sg.width,
          height: sg.height,
          rx: 5,
          fill: palette.surface,
          "fill-opacity": 1,
          stroke: palette.border,
          "stroke-width": 1,
          "data-highlighted": "false",
        });
        slotGroup.append(slotRect);

        this.slotRefs.set(slot.id, {
          rect: slotRect,
          accent: slotAccent,
          regionTitle: rg.region.title,
          slot,
        });

        if (slot.address !== undefined && slot.address.length > 0) {
          const addrText = createSvgElement("text");
          setSvgAttributes(addrText, {
            x: sg.x + 8,
            y: sg.y + 11,
            fill: palette.muted,
            "font-family": monoFont,
            "font-size": 9,
          });
          addrText.textContent = slot.address;
          slotGroup.append(addrText);
        }

        const labelText = createSvgElement("text");
        setSvgAttributes(labelText, {
          x: sg.x + 8,
          y: slot.address ? sg.y + 26 : sg.y + sg.height / 2,
          fill: palette.text,
          "font-family": uiFont,
          "font-size": 11.5,
          "font-weight": 600,
          "dominant-baseline": "central",
        });
        labelText.textContent = truncateText(slot.label, 14);
        slotGroup.append(labelText);

        if (slot.value.length > 0) {
          const valText = createSvgElement("text");
          setSvgAttributes(valText, {
            x: sg.x + sg.width - 8,
            y: sg.y + sg.height / 2,
            fill: slot.ref ? slotAccent : palette.muted,
            "font-family": monoFont,
            "font-size": 11,
            "font-weight": slot.ref ? 600 : 500,
            "text-anchor": "end",
            "dominant-baseline": "central",
          });
          valText.textContent = truncateText(slot.value, 14);
          slotGroup.append(valText);
        }

        if (slot.tag !== undefined && slot.tag.length > 0) {
          const badgeW = Math.max(28, slot.tag.length * 6.5 + 10);
          const badge = createSvgElement("rect");
          setSvgAttributes(badge, {
            x: sg.x - badgeW - 6,
            y: sg.y + (sg.height - 18) / 2,
            width: badgeW,
            height: 18,
            rx: 9,
            fill: slotAccent,
            "fill-opacity": 0.2,
            stroke: slotAccent,
            "stroke-width": 1,
          });
          const badgeText = createSvgElement("text");
          setSvgAttributes(badgeText, {
            x: sg.x - badgeW / 2 - 6,
            y: sg.y + sg.height / 2,
            fill: palette.text,
            "font-family": monoFont,
            "font-size": 9.5,
            "font-weight": 700,
            "text-anchor": "middle",
            "dominant-baseline": "central",
          });
          badgeText.textContent = slot.tag;
          slotGroup.append(badge, badgeText);
        }

        svgRes.listen(slotGroup, "pointerenter", ((ev: PointerEvent) => {
          if (ev.pointerType === "touch") return;
          this.hoveredSlotId = slot.id;
          this.syncActiveSlot(frame);
        }) as EventListener);

        svgRes.listen(slotGroup, "pointerleave", ((ev: PointerEvent) => {
          if (ev.pointerType === "touch") return;
          if (this.hoveredSlotId === slot.id) {
            this.hoveredSlotId = null;
            this.syncActiveSlot(frame);
          }
        }) as EventListener);

        // Mobile tap & desktop click toggles slot pin in-place
        svgRes.listen(slotGroup, "click", () => {
          if (this.pinnedSlotId === slot.id) {
            this.pinnedSlotId = null;
            if (this.hoveredSlotId === slot.id) {
              this.hoveredSlotId = null;
            }
          } else {
            this.pinnedSlotId = slot.id;
          }
          this.syncActiveSlot(frame);
        });

        svg.append(slotGroup);
      });
    });

    for (const curve of layout.curves) {
      const stroke = curve.pointer.color ?? palette.accent;
      const path = createSvgElement("path");
      setSvgAttributes(path, {
        class: "fv-mem-pointer-curve",
        "data-from": curve.pointer.from,
        "data-to": curve.pointer.to,
        d: curve.pathD,
        fill: "none",
        stroke,
        "stroke-width": 2,
        "stroke-opacity": 0.9,
        "marker-end": `url(#${markerId})`,
      });
      svg.append(path);
      this.curveRefs.push({
        path,
        from: curve.source.slotId,
        to: curve.target.slotId,
      });

      if (curve.pointer.label !== undefined && curve.pointer.label.length > 0) {
        const ptrLabel = createSvgElement("text");
        setSvgAttributes(ptrLabel, {
          x: curve.labelX,
          y: curve.labelY,
          fill: stroke,
          "font-family": monoFont,
          "font-size": 10,
          "font-weight": 600,
          "text-anchor": "middle",
        });
        ptrLabel.textContent = curve.pointer.label;
        svg.append(ptrLabel);
      }
    }

    frame.mountSvg(svg, { x: minX, y: minY, width: boxW, height: boxH, padding: 14 }, preserveCamera);
    this.syncActiveSlot(frame);
  }

  clearSelection(frame: TemplateFrameElements): void {
    this.hoveredSlotId = null;
    this.pinnedSlotId = null;
    this.syncActiveSlot(frame);
  }

  dispose(): void {
    this.svgResources?.dispose();
    this.svgResources = null;
    this.slotRefs.clear();
    this.curveRefs = [];
    this.activeSlotId = null;
  }

  private syncActiveSlot(frame: TemplateFrameElements): void {
    const nextSlotId = this.hoveredSlotId ?? this.pinnedSlotId;

    if (this.activeSlotId !== nextSlotId) {
      if (this.activeSlotId !== null) {
        this.applySlotStyle(this.activeSlotId, false);
      }
      if (nextSlotId !== null) {
        this.applySlotStyle(nextSlotId, true);
      }
      this.activeSlotId = nextSlotId;

      for (const curve of this.curveRefs) {
        if (nextSlotId === null) {
          curve.path.setAttribute("stroke-width", "2");
          curve.path.setAttribute("stroke-opacity", "0.9");
        } else {
          const connected = curve.from === nextSlotId || curve.to === nextSlotId;
          curve.path.setAttribute("stroke-width", connected ? "2.8" : "1.5");
          curve.path.setAttribute("stroke-opacity", connected ? "1" : "0.28");
        }
      }
    }

    const activeRef = nextSlotId !== null ? this.slotRefs.get(nextSlotId) : undefined;
    if (activeRef !== undefined) {
      const { slot, regionTitle } = activeRef;
      frame.setReadouts([
        { label: regionTitle, value: 0, formatted: slot.label },
        ...(slot.address ? [{ label: "Addr", value: 0, formatted: slot.address }] : []),
        ...(slot.value ? [{ label: "Value", value: 0, formatted: slot.value }] : []),
        ...(slot.ref ? [{ label: "Points To", value: 0, formatted: slot.ref }] : []),
      ]);
      return;
    }

    const zh = isZh();
    frame.setReadouts([
      { label: zh ? "内存区域" : "Regions", value: this.spec.regions.length, formatted: String(this.spec.regions.length) },
      { label: zh ? "指针连线" : "Pointers", value: this.curveRefs.length, formatted: String(this.curveRefs.length) },
    ]);
  }

  private applySlotStyle(slotId: string, active: boolean): void {
    const ref = this.slotRefs.get(slotId);
    if (ref === undefined) return;
    ref.rect.setAttribute("fill", active ? ref.accent : this.surfaceFill);
    ref.rect.setAttribute("fill-opacity", active ? (this.isDark ? "0.26" : "0.18") : "1");
    ref.rect.setAttribute("stroke", active ? ref.accent : this.borderStroke);
    ref.rect.setAttribute("stroke-width", active ? "1.8" : "1");
    ref.rect.setAttribute("data-highlighted", active ? "true" : "false");
  }
}
