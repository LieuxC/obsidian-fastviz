import type { SandboxPalette } from "../../render/styles";
import { createSvgElement, setSvgAttributes } from "../../render/svg/svgUtil";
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
    let line = elements[idx]!;
    idx += 1;
    while (idx < elements.length && line.length + 2 + elements[idx]!.length <= maxCharsPerLine) {
      line = `${line}, ${elements[idx]!}`;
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

  // 1. <defs>: clipPaths for each set + exact subtraction masks for every atomic region m with outside sets
  const defs = createSvgElement("defs");

  for (const shape of shapes) {
    const cp = createSvgElement("clipPath");
    cp.setAttribute("id", `${uid}-clip-${shape.setIndex}`);
    cp.append(createShapeElement(shape));
    defs.append(cp);
  }

  for (let m = 0; m < regionCount; m += 1) {
    const outsideIndices: number[] = [];
    for (let i = 0; i < n; i += 1) {
      if (((m >> i) & 1) === 0) outsideIndices.push(i);
    }
    if (outsideIndices.length === 0) continue;

    const maskEl = createSvgElement("mask");
    setSvgAttributes(maskEl, {
      id: `${uid}-out-${m}`,
      maskUnits: "userSpaceOnUse",
      x: 0,
      y: 0,
      width: viewWidth,
      height: viewHeight,
    });

    const bgWhite = createSvgElement("rect");
    if (m === 0) {
      setSvgAttributes(bgWhite, {
        x: universeBox.x,
        y: universeBox.y,
        width: universeBox.width,
        height: universeBox.height,
        rx: universeBox.rx,
        fill: "#ffffff",
      });
    } else {
      setSvgAttributes(bgWhite, {
        x: 0,
        y: 0,
        width: viewWidth,
        height: viewHeight,
        fill: "#ffffff",
      });
    }
    maskEl.append(bgWhite);

    for (const outIdx of outsideIndices) {
      const cutShape = createShapeElement(shapes[outIdx]!);
      setSvgAttributes(cutShape, { fill: "#000000" });
      maskEl.append(cutShape);
    }
    defs.append(maskEl);
  }

  // Diagonal hatch pattern for crisp highlighted region texture (colorblind-friendly)
  const hatch = createSvgElement("pattern");
  setSvgAttributes(hatch, {
    id: `${uid}-hatch`,
    width: 8,
    height: 8,
    patternUnits: "userSpaceOnUse",
    patternTransform: "rotate(45)",
  });
  const hatchLine = createSvgElement("line");
  setSvgAttributes(hatchLine, {
    x1: 0,
    y1: 0,
    x2: 0,
    y2: 8,
    stroke: palette.accent,
    "stroke-width": 1.6,
    "stroke-opacity": isDark ? 0.28 : 0.22,
  });
  hatch.append(hatchLine);
  defs.append(hatch);
  svg.append(defs);

  // 2. Universe Frame
  const universeGroup = createSvgElement("g");
  universeGroup.setAttribute("class", "fastviz-venn-universe");
  const universeRect = createSvgElement("rect");
  setSvgAttributes(universeRect, {
    class: "fastviz-venn-universe-box",
    x: universeBox.x,
    y: universeBox.y,
    width: universeBox.width,
    height: universeBox.height,
    rx: universeBox.rx,
    fill: spec.universe !== null ? palette.panel : "none",
    "fill-opacity": spec.universe !== null ? (isDark ? 0.45 : 0.55) : 0,
    stroke: palette.border,
    "stroke-width": spec.universe !== null ? 1.5 : 1.2,
    "stroke-dasharray": spec.universe !== null ? "none" : "5 4",
    "stroke-opacity": spec.universe !== null ? 0.9 : 0,
  });
  universeGroup.append(universeRect);

  const universeLabelEl = createSvgElement("text");
  setSvgAttributes(universeLabelEl, {
    class: "fastviz-venn-universe-label",
    x: universeBox.x + 12,
    y: universeBox.y + 19,
    fill: palette.muted,
    "font-family": palette.font,
    "font-size": 12,
    "font-weight": 600,
    "text-anchor": "start",
    opacity: spec.universe !== null ? 0.95 : 0,
  });
  const uLabelBase = spec.universe?.label ?? "U";
  const uSizeSuffix = spec.universe?.size !== null && spec.universe?.size !== undefined
    ? ` (${formatVennNumber(spec.universe.size)})`
    : "";
  universeLabelEl.textContent = `${uLabelBase}${uSizeSuffix}`;
  universeGroup.append(universeLabelEl);
  svg.append(universeGroup);

  // 3. Base Translucent Set Fills
  const baseGroup = createSvgElement("g");
  baseGroup.setAttribute("class", "fastviz-venn-bases");
  const baseShapes: SVGElement[] = [];
  for (const shape of shapes) {
    const el = createShapeElement(shape);
    el.setAttribute("class", `fastviz-venn-set fastviz-venn-set-${shape.setIndex}`);
    const color = setColors[shape.setIndex]!;
    setSvgAttributes(el, {
      fill: color,
      "fill-opacity": isDark ? 0.20 : 0.16,
      stroke: "none",
    });
    baseGroup.append(el);
    baseShapes.push(el);
  }
  svg.append(baseGroup);

  // 4. Exact Atomic Region Highlight Overlay Layer
  const highlightGroup = createSvgElement("g");
  setSvgAttributes(highlightGroup, {
    class: "fastviz-venn-highlights",
    "pointer-events": "none",
  });
  svg.append(highlightGroup);

  // 5. Crisp Set Outlines (drawn above highlights so boundaries never get obscured)
  const strokeGroup = createSvgElement("g");
  setSvgAttributes(strokeGroup, {
    class: "fastviz-venn-strokes",
    "pointer-events": "none",
  });
  const strokeShapes: SVGElement[] = [];
  for (const shape of shapes) {
    const el = createShapeElement(shape);
    el.setAttribute("class", `fastviz-venn-outline fastviz-venn-outline-${shape.setIndex}`);
    const color = setColors[shape.setIndex]!;
    setSvgAttributes(el, {
      fill: "none",
      stroke: color,
      "stroke-width": n === 4 ? 2.0 : 2.3,
      "stroke-opacity": 0.9,
    });
    strokeGroup.append(el);
    strokeShapes.push(el);
  }
  svg.append(strokeGroup);

  // 6. Outer Set Labels
  const setLabelsGroup = createSvgElement("g");
  setSvgAttributes(setLabelsGroup, {
    class: "fastviz-venn-set-labels",
    "pointer-events": "none",
  });
  for (const anchor of setLabels) {
    const setSpec = spec.sets[anchor.setIndex]!;
    const color = setColors[anchor.setIndex]!;
    const text = createSvgElement("text");
    setSvgAttributes(text, {
      class: "fastviz-venn-set-label",
      x: anchor.x.toFixed(1),
      y: anchor.y.toFixed(1),
      fill: color,
      "font-family": palette.font,
      "font-size": n === 4 ? 12.5 : 13.5,
      "font-weight": 700,
      "text-anchor": anchor.anchor,
      "dominant-baseline": "central",
      "paint-order": "stroke",
      stroke: palette.surface,
      "stroke-width": 3.5,
      "stroke-linejoin": "round",
    });
    const sizeTag = setSpec.size !== null && setSpec.label.length <= 22
      ? ` (${formatVennNumber(setSpec.size)})`
      : "";
    text.textContent = `${setSpec.label}${sizeTag}`;
    setLabelsGroup.append(text);
  }
  svg.append(setLabelsGroup);

  // 7. Atomic Region Interior Labels (placed at Poles of Inaccessibility)
  const regionLabelsGroup = createSvgElement("g");
  setSvgAttributes(regionLabelsGroup, {
    class: "fastviz-venn-region-labels",
    "pointer-events": "none",
  });
  const regionLabelGroups = new Map<number, SVGGElement>();

  const isFourSet = n === 4;
  for (let m = 0; m < regionCount; m += 1) {
    const rLayout = regions[m]!;
    const rData = spec.regions[m]!;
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
      if (!isZero || spec.layout === "venn" || m === 0) {
        lines.push({
          text: formatVennNumber(val),
          size: isFourSet ? 12 : 14,
          weight: isZero ? 500 : 700,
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
    const startY = rLayout.cy - totalH * 0.5;
    const anchor = m === 0 ? "end" : "middle";

    lines.forEach((lineSpec, idx) => {
      const textEl = createSvgElement("text");
      setSvgAttributes(textEl, {
        x: rLayout.cx.toFixed(1),
        y: (startY + idx * lineHeight).toFixed(1),
        fill: lineSpec.muted ? palette.muted : palette.text,
        "fill-opacity": lineSpec.muted ? 0.65 : 0.96,
        "font-family": palette.font,
        "font-size": lineSpec.size,
        "font-weight": lineSpec.weight,
        "text-anchor": anchor,
        "dominant-baseline": "central",
        "paint-order": "stroke",
        stroke: palette.surface,
        "stroke-width": 3,
        "stroke-linejoin": "round",
      });
      textEl.textContent = lineSpec.text;
      rg.append(textEl);
    });

    regionLabelsGroup.append(rg);
    regionLabelGroups.set(m, rg);
  }
  svg.append(regionLabelsGroup);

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
  const strokeOpacity = hasHighlight ? 0.58 : 0.9;
  for (const el of refs.baseShapes) {
    el.setAttribute("fill-opacity", String(baseOpacity));
  }
  for (const el of refs.strokeShapes) {
    el.setAttribute("stroke-opacity", String(strokeOpacity));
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
      if (!layout.regions[m]!.exists) continue;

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
