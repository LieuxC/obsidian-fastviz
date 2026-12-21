import type { SandboxPalette } from "../../render/styles";
import { appendSvg, createSvgElement, setSvgAttributes } from "../../render/svg/svgUtil";
import type { VennLayoutResult, VennShape, VennSpec } from "./schema";

export interface VennSvgRefs {
  svg: SVGSVGElement;
  highlightGroup: SVGGElement;
  universeRect: SVGRectElement;
  universeLabelEl: SVGTextElement;
  baseShapes: SVGElement[];
  strokeShapes: SVGElement[];
  regionLabelGroups: Map<number, SVGGElement>;
}

export function formatVennNumber(n: number): string {
  if (Number.isInteger(n)) return String(n);
  return String(Number(n.toFixed(2)));
}

export function formatVennPercent(part: number, total: number): string {
  if (total <= 0) return "0%";
  const pct = (part / total) * 100;
  return pct >= 10 || Number.isInteger(pct) ? `${pct.toFixed(pct >= 10 ? 1 : 0)}%` : `${pct.toFixed(1)}%`;
}

function createShapeElement(shape: VennShape): SVGElement {
  if (shape.kind === "circle") {
    const circle = createSvgElement("circle");
    setSvgAttributes(circle, {
      cx: shape.cx.toFixed(2),
      cy: shape.cy.toFixed(2),
      r: shape.r.toFixed(2),
    });
    return circle;
  }
  const ellipse = createSvgElement("ellipse");
  setSvgAttributes(ellipse, {
    cx: shape.cx.toFixed(2),
    cy: shape.cy.toFixed(2),
    rx: shape.rx.toFixed(2),
    ry: shape.ry.toFixed(2),
    transform: `rotate(${shape.angleDeg.toFixed(2)} ${shape.cx.toFixed(2)} ${shape.cy.toFixed(2)})`,
  });
  return ellipse;
}

function wrapElementLines(elements: readonly string[], clearance: number, isFourSet: boolean): string[] {
  if (elements.length === 0) return [];
  const maxLines = isFourSet ? 2 : clearance >= 42 ? 4 : clearance >= 28 ? 3 : 2;
  const maxCharsPerLine = isFourSet ? 10 : clearance >= 48 ? 16 : clearance >= 32 ? 13 : 10;

  const lines: string[] = [];
  let idx = 0;
  while (idx < elements.length && lines.length < maxLines) {
    let line = elements[idx];
    idx += 1;
    while (idx < elements.length && line.length + 2 + elements[idx].length <= maxCharsPerLine) {
      line = `${line}, ${elements[idx]}`;
      idx += 1;
    }
    if (line.length > maxCharsPerLine + 2) {
      line = `${line.slice(0, Math.max(4, maxCharsPerLine))}…`;
    }
    lines.push(line);
  }
  const remaining = elements.length - idx;
  if (remaining > 0 && lines.length > 0) {
    lines[lines.length - 1] = `${lines[lines.length - 1]} +${remaining}`;
  }
  return lines;
}

export function buildVennSvg(options: {
  uid: string;
  spec: VennSpec;
  layout: VennLayoutResult;
  palette: SandboxPalette;
  setColors: readonly string[];
  isDark: boolean;
}): VennSvgRefs {
  const { uid, spec, layout, palette, setColors, isDark } = options;
  const { viewWidth, viewHeight, shapes, regions, setLabels, universeBox } = layout;
  const n = spec.sets.length;
  const regionCount = 1 << n;

  const svg = createSvgElement("svg");
  setSvgAttributes(svg, {
    class: "fastviz-svg fastviz-venn-svg",
    viewBox: `0 0 ${viewWidth} ${viewHeight}`,
    role: "img",
    "aria-label": spec.title ?? "Venn diagram",
    "font-family": palette.font,
  });

  const defs = appendSvg(svg, "defs");
  for (const shape of shapes) {
    const cp = appendSvg(defs, "clipPath", { id: `${uid}-clip-${shape.setIndex}` });
    cp.append(createShapeElement(shape));
  }
  for (let m = 0; m < regionCount; m += 1) {
    const outsideIndices: number[] = [];
    for (let i = 0; i < n; i += 1) if (((m >> i) & 1) === 0) outsideIndices.push(i);
    if (outsideIndices.length === 0) continue;
    const maskEl = appendSvg(defs, "mask", { id: `${uid}-out-${m}`, maskUnits: "userSpaceOnUse", x: 0, y: 0, width: viewWidth, height: viewHeight });
    appendSvg(maskEl, "rect", m === 0
      ? { x: universeBox.x, y: universeBox.y, width: universeBox.width, height: universeBox.height, rx: universeBox.rx, fill: "#ffffff" }
      : { x: 0, y: 0, width: viewWidth, height: viewHeight, fill: "#ffffff" });
    for (const outIdx of outsideIndices) {
      const cutShape = createShapeElement(shapes[outIdx]);
      cutShape.setAttribute("fill", "#000000");
      maskEl.append(cutShape);
    }
  }
  const hatch = appendSvg(defs, "pattern", { id: `${uid}-hatch`, width: 8, height: 8, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" });
  appendSvg(hatch, "line", { x1: 0, y1: 0, x2: 0, y2: 8, stroke: palette.accent, "stroke-width": 1.6, "stroke-opacity": isDark ? 0.28 : 0.22 });

  const universeGroup = appendSvg(svg, "g", { class: "fastviz-venn-universe" });
  const universeRect = appendSvg(universeGroup, "rect", {
    class: "fastviz-venn-universe-box", x: universeBox.x, y: universeBox.y, width: universeBox.width, height: universeBox.height, rx: universeBox.rx,
    fill: spec.universe !== null ? palette.panel : "none", "fill-opacity": spec.universe !== null ? (isDark ? 0.45 : 0.55) : 0,
    stroke: palette.border, "stroke-width": spec.universe !== null ? 1.5 : 1.2,
    "stroke-dasharray": spec.universe !== null ? "none" : "5 4", "stroke-opacity": spec.universe !== null ? 0.9 : 0,
  });
  const uSizeSuffix = spec.universe?.size !== null && spec.universe?.size !== undefined ? ` (${formatVennNumber(spec.universe.size)})` : "";
  const universeLabelEl = appendSvg(universeGroup, "text", {
    class: "fastviz-venn-universe-label", x: universeBox.x + 12, y: universeBox.y + 19, fill: palette.muted,
    "font-family": palette.font, "font-size": 12, "font-weight": 600, "text-anchor": "start", opacity: spec.universe !== null ? 0.95 : 0,
  }, `${spec.universe?.label ?? "U"}${uSizeSuffix}`);

  const baseGroup = appendSvg(svg, "g", { class: "fastviz-venn-bases" });
  const baseShapes: SVGElement[] = shapes.map((shape) => {
    const el = createShapeElement(shape);
    setSvgAttributes(el, { class: `fastviz-venn-set fastviz-venn-set-${shape.setIndex}`, fill: setColors[shape.setIndex], "fill-opacity": isDark ? 0.20 : 0.16, stroke: "none" });
    baseGroup.append(el);
    return el;
  });

  const highlightGroup = appendSvg(svg, "g", { class: "fastviz-venn-highlights", "pointer-events": "none" });
  const strokeGroup = appendSvg(svg, "g", { class: "fastviz-venn-strokes", "pointer-events": "none" });
  const dashPatterns = ["none", "7 3", "10 3 2 3", "3 3"];
  const strokeShapes: SVGElement[] = shapes.map((shape) => {
    const el = createShapeElement(shape);
    setSvgAttributes(el, {
      class: `fastviz-venn-outline fastviz-venn-outline-${shape.setIndex}`, fill: "none", stroke: setColors[shape.setIndex],
      "stroke-width": n === 4 ? 2.0 : 2.3, "stroke-opacity": 0.9, "stroke-dasharray": dashPatterns[shape.setIndex % dashPatterns.length],
    });
    strokeGroup.append(el);
    return el;
  });

  const setLabelsGroup = appendSvg(svg, "g", { class: "fastviz-venn-set-labels", "pointer-events": "none" });
  for (const anchor of setLabels) {
    const setSpec = spec.sets[anchor.setIndex];
    const rawLabel = setSpec.label.length > 26 ? `${setSpec.label.slice(0, 24)}…` : setSpec.label;
    const fullText = `${rawLabel}${setSpec.size !== null ? ` (${formatVennNumber(setSpec.size)})` : ""}`;
    const estW = fullText.length * 7.6;
    let lx = anchor.x;
    let textAnchor = anchor.anchor;
    if (textAnchor === "start" && lx + estW > viewWidth - 10) {
      lx = Math.max(10, viewWidth - 10);
      textAnchor = "end";
    } else if (textAnchor === "end" && lx - estW < 10) {
      lx = Math.min(viewWidth - 10, 10);
      textAnchor = "start";
    } else if (textAnchor === "middle") {
      lx = Math.min(Math.max(10 + estW * 0.5, lx), Math.max(10 + estW * 0.5, viewWidth - 10 - estW * 0.5));
    }
    appendSvg(setLabelsGroup, "text", {
      class: "fastviz-venn-set-label", x: lx.toFixed(1), y: Math.max(14, Math.min(viewHeight - 12, anchor.y)).toFixed(1),
      fill: setColors[anchor.setIndex], "font-family": palette.font, "font-size": n === 4 ? 12.5 : 13.5, "font-weight": 700,
      "text-anchor": textAnchor, "dominant-baseline": "central", "paint-order": "stroke", stroke: palette.surface, "stroke-width": 3.5, "stroke-linejoin": "round",
    }, fullText);
  }

  const regionLabelsGroup = appendSvg(svg, "g", { class: "fastviz-venn-region-labels", "pointer-events": "none" });
  const regionLabelGroups = new Map<number, SVGGElement>();

  const isFourSet = n === 4;
  for (let m = 0; m < regionCount; m += 1) {
    const rLayout = regions[m];
    const rData = spec.regions[m];
    if (!rLayout.exists) continue;
    if (m === 0 && spec.universe === null && (rData.size ?? 0) === 0 && rData.label === null) {
      continue;
    }

    const rg = createSvgElement("g");
    setSvgAttributes(rg, {
      class: "fastviz-venn-region-label",
      "data-region-mask": String(m),
    });

    const lines: Array<{ text: string; size: number; weight: number; muted: boolean }> = [];
    if (spec.hasElements) {
      if (rData.elements.length > 0) {
        const wrapped = wrapElementLines(rData.elements, rLayout.clearance, isFourSet);
        const fontSize = isFourSet ? 10.5 : wrapped.length >= 3 ? 11 : 12;
        for (const ln of wrapped) {
          lines.push({ text: ln, size: fontSize, weight: 600, muted: false });
        }
        if (rData.label !== null) {
          lines.push({ text: rData.label, size: 10, weight: 500, muted: true });
        }
      } else if (m > 0 && spec.layout === "venn") {
        lines.push({ text: "∅", size: isFourSet ? 10.5 : 11.5, weight: 500, muted: true });
      } else if (m === 0 && (rData.size ?? 0) > 0) {
        lines.push({ text: formatVennNumber(rData.size!), size: 11.5, weight: 600, muted: true });
      }
    } else if (spec.hasNumericData) {
      const val = rData.size ?? 0;
      const isZero = val === 0;
      // Always label 0 inside any visibly rendered geometric region (e.g. Euler triple overlap = 0)
      if (!isZero || spec.layout === "venn" || m === 0 || rLayout.clearance >= 6) {
        lines.push({
          text: formatVennNumber(val),
          size: isFourSet ? 12 : 14,
          weight: isZero ? 600 : 700,
          muted: isZero,
        });
      }
      if (rData.label !== null) {
        lines.push({
          text: rData.label,
          size: isFourSet ? 9.5 : 10.5,
          weight: 500,
          muted: true,
        });
      }
    } else if (rData.label !== null) {
      lines.push({
        text: rData.label,
        size: isFourSet ? 10.5 : 12,
        weight: 600,
        muted: false,
      });
    }

    if (lines.length === 0) continue;

    const lineHeight = isFourSet ? 13 : 15;
    const totalH = (lines.length - 1) * lineHeight;
    const maxLineW = Math.max(...lines.map((l) => l.text.length * l.size * 0.58));
    const needsLeader = m > 0 && rLayout.clearance > 0 && rLayout.clearance < Math.max(10, maxLineW * 0.42);
    const diagCx = viewWidth * 0.5;
    const diagCy = viewHeight * 0.5;
    let tx = rLayout.cx;
    let ty = rLayout.cy;
    let anchor: "start" | "middle" | "end" = m === 0 ? "end" : "middle";

    if (needsLeader) {
      const dx = rLayout.cx - diagCx;
      const dy = rLayout.cy - diagCy;
      const dist = Math.hypot(dx, dy);
      const ux = dist > 1 ? dx / dist : 1;
      const uy = dist > 1 ? dy / dist : -0.5;
      const push = Math.max(30, rLayout.clearance + 24);
      tx = Math.min(Math.max(16, rLayout.cx + ux * push), viewWidth - 16);
      ty = Math.min(Math.max(20, rLayout.cy + uy * push), viewHeight - 16);
      anchor = ux >= 0 ? "start" : "end";
      const leader = createSvgElement("line");
      setSvgAttributes(leader, {
        class: "fastviz-venn-leader",
        x1: rLayout.cx.toFixed(1),
        y1: rLayout.cy.toFixed(1),
        x2: tx.toFixed(1),
        y2: ty.toFixed(1),
        stroke: palette.muted,
        "stroke-width": 1.1,
        "stroke-dasharray": "2 2",
      });
      const dot = createSvgElement("circle");
      setSvgAttributes(dot, {
        cx: rLayout.cx.toFixed(1),
        cy: rLayout.cy.toFixed(1),
        r: 2.3,
        fill: palette.text,
      });
      rg.append(leader, dot);
      tx += anchor === "start" ? 4 : -4;
    }

    const startY = ty - totalH * 0.5;

    lines.forEach((lineSpec, idx) => {
      const textEl = createSvgElement("text");
      setSvgAttributes(textEl, {
        x: tx.toFixed(1),
        y: (startY + idx * lineHeight).toFixed(1),
        fill: lineSpec.muted ? palette.text : palette.text,
        "fill-opacity": lineSpec.muted ? 0.86 : 0.98,
        "font-family": palette.font,
        "font-size": lineSpec.size,
        "font-weight": lineSpec.weight,
        "text-anchor": anchor,
        "dominant-baseline": "central",
        "paint-order": "stroke",
        stroke: palette.surface,
        "stroke-width": 3.4,
        "stroke-linejoin": "round",
      });
      textEl.textContent = lineSpec.text;
      rg.append(textEl);
    });

    regionLabelsGroup.append(rg);
    regionLabelGroups.set(m, rg);
  }

  return {
    svg,
    highlightGroup,
    universeRect,
    universeLabelEl,
    baseShapes,
    strokeShapes,
    regionLabelGroups,
  };
}

export function updateVennHighlights(options: {
  uid: string;
  refs: VennSvgRefs;
  spec: VennSpec;
  layout: VennLayoutResult;
  palette: SandboxPalette;
  isDark: boolean;
  effectiveMask: number;
}): void {
  const { uid, refs, spec, layout, palette, isDark, effectiveMask } = options;
  const { viewWidth, viewHeight, universeBox } = layout;
  const n = spec.sets.length;
  const regionCount = 1 << n;
  const hasHighlight = effectiveMask !== 0;

  // Dim non-highlighted base fills when a highlight is active so the selection stands out cleanly
  const baseOpacity = hasHighlight ? (isDark ? 0.08 : 0.06) : (isDark ? 0.20 : 0.16);
  for (const el of refs.baseShapes) {
    el.setAttribute("fill-opacity", String(baseOpacity));
  }
  for (let i = 0; i < refs.strokeShapes.length; i += 1) {
    const el = refs.strokeShapes[i];
    let involvesSelected = false;
    if (hasHighlight) {
      for (let m = 1; m < regionCount; m += 1) {
        if (((effectiveMask >>> m) & 1) === 1 && ((m >> i) & 1) === 1) {
          involvesSelected = true;
          break;
        }
      }
    }
    el.setAttribute("stroke-opacity", hasHighlight ? (involvesSelected ? "1" : "0.42") : "0.9");
    el.setAttribute("stroke-width", hasHighlight && involvesSelected ? (n === 4 ? "2.6" : "3.0") : (n === 4 ? "2.0" : "2.3"));
  }

  // Reveal dashed universe frame whenever complement region m = 0 is highlighted
  const compHighlighted = (effectiveMask & 1) === 1;
  refs.universeRect.setAttribute(
    "stroke-opacity",
    spec.universe !== null ? "0.9" : compHighlighted ? "0.75" : "0",
  );
  refs.universeRect.setAttribute("stroke", compHighlighted ? palette.accent : palette.border);
  refs.universeLabelEl.setAttribute(
    "opacity",
    spec.universe !== null || compHighlighted ? "0.95" : "0",
  );

  // Build exact clipped + masked highlight layers for each active atomic region m
  refs.highlightGroup.replaceChildren();
  if (hasHighlight) {
    const fillOpacity = isDark ? 0.44 : 0.34;
    for (let m = 0; m < regionCount; m += 1) {
      if (((effectiveMask >>> m) & 1) === 0) continue;
      if (!layout.regions[m].exists) continue;

      const insideIndices: number[] = [];
      let hasOutside = false;
      for (let i = 0; i < n; i += 1) {
        if (((m >> i) & 1) === 1) insideIndices.push(i);
        else hasOutside = true;
      }

      const regionNode = createSvgElement("g");
      setSvgAttributes(regionNode, {
        class: "fastviz-venn-highlight-region",
        "data-region-mask": String(m),
      });
      if (hasOutside) {
        regionNode.setAttribute("mask", `url(#${uid}-out-${m})`);
      }

      let leafParent: SVGElement = regionNode;
      for (const inIdx of insideIndices) {
        const clipGroup = createSvgElement("g");
        clipGroup.setAttribute("clip-path", `url(#${uid}-clip-${inIdx})`);
        leafParent.append(clipGroup);
        leafParent = clipGroup;
      }

      const fillRect = createSvgElement("rect");
      if (m === 0) {
        setSvgAttributes(fillRect, {
          x: universeBox.x,
          y: universeBox.y,
          width: universeBox.width,
          height: universeBox.height,
          rx: universeBox.rx,
          fill: palette.accent,
          "fill-opacity": isDark ? 0.32 : 0.24,
        });
      } else {
        setSvgAttributes(fillRect, {
          x: 0,
          y: 0,
          width: viewWidth,
          height: viewHeight,
          fill: palette.accent,
          "fill-opacity": fillOpacity,
        });
      }
      leafParent.append(fillRect);

      const hatchRect = createSvgElement("rect");
      if (m === 0) {
        setSvgAttributes(hatchRect, {
          x: universeBox.x,
          y: universeBox.y,
          width: universeBox.width,
          height: universeBox.height,
          rx: universeBox.rx,
          fill: `url(#${uid}-hatch)`,
        });
      } else {
        setSvgAttributes(hatchRect, {
          x: 0,
          y: 0,
          width: viewWidth,
          height: viewHeight,
          fill: `url(#${uid}-hatch)`,
        });
      }
      leafParent.append(hatchRect);

      refs.highlightGroup.append(regionNode);
    }
  }

  for (const [m, group] of refs.regionLabelGroups.entries()) {
    const selected = hasHighlight ? (((effectiveMask >>> m) & 1) === 1) : true;
    group.setAttribute("opacity", selected ? "1" : "0.42");
  }
}
