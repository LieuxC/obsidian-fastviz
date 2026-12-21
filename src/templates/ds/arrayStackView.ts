import type { ResourceBag } from "../../core/runtime/resourceBag";
import type { SandboxPalette } from "../../render/styles";
import { appendSvg, createSvgElement, setSvgAttributes } from "../../render/svg/svgUtil";
import type { ArrayDsSpec, DsStepSpec, StackQueueDsSpec } from "./schema";

let nextLinearUid = 1;

export interface LinearRenderCallbacks {
  onHoverItem?: (label: string, detail: string) => void;
  onLeaveItem?: () => void;
  onInspectItem?: (label: string, detail: string) => void;
  resources?: ResourceBag;
}

export interface LinearSvgOutput {
  svg: SVGSVGElement;
  width: number;
  height: number;
}

export function measureDsTextUnits(text: string): number {
  let units = 0;
  for (const ch of text) units += (ch.codePointAt(0) ?? 0) >= 0x2e80 ? 1.8 : 1;
  return units;
}

export function bindInteractiveItem(
  el: SVGElement,
  label: string,
  detail: string,
  callbacks: LinearRenderCallbacks,
): void {
  const onEnter = (): void => callbacks.onHoverItem?.(label, detail);
  const onLeave = (): void => callbacks.onLeaveItem?.();
  const onClick = (ev: Event): void => {
    ev.stopPropagation();
    if (callbacks.onInspectItem !== undefined) callbacks.onInspectItem(label, detail);
    else callbacks.onHoverItem?.(label, detail);
  };
  if (callbacks.resources !== undefined) {
    callbacks.resources.listen(el, "mouseenter", onEnter);
    callbacks.resources.listen(el, "mouseleave", onLeave);
    callbacks.resources.listen(el, "click", onClick);
  } else {
    el.addEventListener("mouseenter", onEnter);
    el.addEventListener("mouseleave", onLeave);
    el.addEventListener("click", onClick);
  }
}

export function addArrowMarker(defs: SVGDefsElement, id: string, fill: string): void {
  const marker = createSvgElement("marker");
  setSvgAttributes(marker, {
    id, viewBox: "0 0 10 10", refX: 8, refY: 5, markerWidth: 6.5, markerHeight: 6.5, orient: "auto-start-reverse",
  });
  const path = createSvgElement("path");
  setSvgAttributes(path, { d: "M 0 1.5 L 8.5 5 L 0 8.5 z", fill });
  marker.append(path);
  defs.append(marker);
}

export function appendSvgText(parent: SVGElement, text: string, attrs: Record<string, string | number>): SVGTextElement {
  return appendSvg(parent, "text", attrs, text);
}

export function appendSvgLine(parent: SVGElement, attrs: Record<string, string | number>): SVGLineElement {
  return appendSvg(parent, "line", attrs);
}

export function appendSvgRect(parent: SVGElement, attrs: Record<string, string | number>): SVGRectElement {
  return appendSvg(parent, "rect", attrs);
}

export function createBaseLinearSvg(
  width: number,
  height: number,
  cssClass: string,
  ariaLabel: string,
  palette: SandboxPalette,
): { svg: SVGSVGElement; defs: SVGDefsElement; uid: string } {
  const uid = `fv-ds-${nextLinearUid++}`;
  const svg = createSvgElement("svg");
  setSvgAttributes(svg, {
    class: `fastviz-svg fv-ds-svg ${cssClass}`,
    viewBox: `0 0 ${width} ${height}`,
    role: "img",
    "aria-label": ariaLabel,
    "font-family": palette.font,
  });
  const defs = createSvgElement("defs");
  svg.append(defs);
  return { svg, defs, uid };
}

export function buildArrayView(
  spec: ArrayDsSpec,
  step: DsStepSpec | null,
  palette: SandboxPalette,
  callbacks: LinearRenderCallbacks = {},
): LinearSvgOutput {
  if (spec.matrix !== undefined && spec.matrix.length > 0) {
    const rows = spec.matrix.length;
    const cols = Math.max(1, ...spec.matrix.map((r) => r.length));
    const cellW = 54;
    const cellH = 42;
    const width = Math.max(320, cols * cellW + 112);
    const height = Math.max(180, rows * cellH + 88);
    const startX = Math.round((width - cols * cellW) / 2);
    const startY = Math.round((height - rows * cellH) / 2);

    const { svg } = createBaseLinearSvg(width, height, "fv-ds-array-2d", spec.title ?? "2D Array", palette);
    const stepHi = new Set((step?.highlight ?? []).map(String));

    for (let c = 0; c < cols; c += 1) {
      appendSvgText(svg, String(c), {
        x: startX + c * cellW + cellW / 2, y: startY - 12, fill: palette.muted,
        "font-size": 11, "font-family": "monospace", "text-anchor": "middle",
      });
    }

    for (let r = 0; r < rows; r += 1) {
      appendSvgText(svg, String(r), {
        x: startX - 16, y: startY + r * cellH + cellH / 2, fill: palette.muted,
        "font-size": 11, "font-family": "monospace", "text-anchor": "middle", "dominant-baseline": "central",
      });

      const row = spec.matrix[r] ?? [];
      for (let c = 0; c < cols; c += 1) {
        const val = row[c] === null || row[c] === undefined ? "" : String(row[c]);
        const isHi = stepHi.has(`${r},${c}`) || stepHi.has(String(r * cols + c));
        const g = createSvgElement("g");
        setSvgAttributes(g, { class: `fv-ds-cell${isHi ? " is-highlighted" : ""}`, "data-row": r, "data-col": c });
        appendSvgRect(g, {
          x: startX + c * cellW, y: startY + r * cellH, width: cellW, height: cellH, rx: 4,
          fill: isHi ? (palette.mode === "dark" ? "#0c4a6e" : "#e0f2fe") : palette.panel,
          stroke: isHi ? palette.accent : palette.border, "stroke-width": isHi ? 2.2 : 1.4,
        });
        appendSvgText(g, val, {
          x: startX + c * cellW + cellW / 2, y: startY + r * cellH + cellH / 2, fill: palette.text,
          "font-size": 13.5, "font-weight": 600, "font-family": palette.font,
          "text-anchor": "middle", "dominant-baseline": "central",
        });
        bindInteractiveItem(g, `[${r}][${c}]`, val || "∅", callbacks);
        svg.append(g);
      }
    }
    return { svg, width, height };
  }

  // 1D Array with indices, stacked named pointers, and sliding window
  const values = Array.isArray(step?.values) ? step.values : spec.values;
  const pointers = step?.pointers !== undefined ? step.pointers : spec.pointers;
  const windowRange = step?.window !== undefined ? step.window : spec.window;
  const hiIndices = new Set<number>(
    step?.highlight !== undefined
      ? step.highlight.map((x) => Number(x)).filter((n) => Number.isFinite(n))
      : spec.highlight,
  );

  // Pre-compute max pointer stack depth, cell width & badge width so stacked pointers and multi-digit values never clip
  const preCounts = new Map<number, number>();
  let maxStack = 0;
  let maxPtrBadgeW = 30;
  for (const [name, targetIdx] of Object.entries(pointers)) {
    const relIdx = targetIdx - spec.indexStart;
    if (relIdx < 0 || relIdx >= values.length) continue;
    const next = (preCounts.get(relIdx) ?? 0) + 1;
    preCounts.set(relIdx, next);
    if (next > maxStack) maxStack = next;
    maxPtrBadgeW = Math.max(maxPtrBadgeW, Math.ceil(measureDsTextUnits(name) * 7.6 + 14));
  }
  const maxValUnits = Math.max(
    2,
    ...values.map((v) => measureDsTextUnits(v === null || v === undefined ? "∅" : String(v))),
  );
  const cellW = Math.max(58, Math.min(112, Math.ceil(maxValUnits * 8.4 + 22)));
  const cellH = 44;
  const padX = Math.max(48, Math.ceil(maxPtrBadgeW / 2) + 18);
  const topSpace = maxStack > 0 ? Math.max(78, 50 + maxStack * 24) : 40;
  const totalArrayW = Math.max(1, values.length) * cellW;
  const width = Math.max(360, totalArrayW + padX * 2);
  const height = topSpace + cellH + 58;
  const startX = Math.round((width - totalArrayW) / 2);
  const cellY = topSpace;

  const { svg, defs, uid } = createBaseLinearSvg(width, height, "fv-ds-array", spec.title ?? "Array", palette);
  const ptrColors = [palette.accent, palette.c2, palette.c3, palette.c4, palette.c5, palette.c6];

  if (windowRange !== null && values.length > 0) {
    const [rawL, rawR] = windowRange;
    const l = Math.max(0, Math.min(values.length - 1, rawL - spec.indexStart));
    const r = Math.max(l, Math.min(values.length - 1, rawR - spec.indexStart));
    const winX = startX + l * cellW - 4;
    const winW = (r - l + 1) * cellW + 8;
    appendSvgRect(svg, {
      class: "fv-ds-window-frame",
      x: winX, y: cellY - 5, width: winW, height: cellH + 10, rx: 10,
      fill: palette.accent, "fill-opacity": palette.mode === "dark" ? 0.16 : 0.12,
      stroke: palette.accent, "stroke-width": 2, "stroke-dasharray": "6 3", "data-window": `${rawL}-${rawR}`,
    });
    appendSvgText(svg, `[${rawL}..${rawR}]`, {
      class: "fv-ds-window-label",
      x: winX + winW / 2, y: cellY + cellH + 39, fill: palette.accent,
      "font-size": 11, "font-weight": 700, "font-family": "monospace", "text-anchor": "middle",
    });
  }

  for (let i = 0; i < values.length; i += 1) {
    const rawVal = values[i];
    const displayVal = rawVal === null || rawVal === undefined ? "∅" : String(rawVal);
    const displayIdx = i + spec.indexStart;
    const isHi = hiIndices.has(i) || hiIndices.has(displayIdx);
    const x = startX + i * cellW;

    const g = createSvgElement("g");
    setSvgAttributes(g, { class: `fv-ds-cell${isHi ? " is-highlighted" : ""}`, "data-index": displayIdx });
    appendSvgRect(g, {
      x: x + 1, y: cellY, width: cellW - 2, height: cellH, rx: 6,
      fill: isHi ? (palette.mode === "dark" ? "#422006" : "#fef3c7") : palette.panel,
      stroke: isHi ? palette.c4 : palette.border, "stroke-width": isHi ? 2.6 : 1.6,
    });
    if (isHi) {
      appendSvgRect(g, {
        x: x + 4, y: cellY + 3, width: cellW - 8, height: cellH - 6, rx: 4,
        fill: "none", stroke: palette.c4, "stroke-width": 1, "stroke-dasharray": "3 2", "pointer-events": "none",
      });
    }
    appendSvgText(g, displayVal, {
      x: x + cellW / 2, y: cellY + cellH / 2, fill: rawVal === null ? palette.muted : palette.text,
      "font-size": 14, "font-weight": 700, "font-family": palette.font,
      "text-anchor": "middle", "dominant-baseline": "central",
    });
    appendSvgText(g, `[${displayIdx}]`, {
      class: "fv-ds-index-label",
      x: x + cellW / 2, y: cellY + cellH + 20, fill: isHi ? palette.c4 : palette.muted,
      "font-size": 11.5, "font-weight": isHi ? 700 : 500, "font-family": "monospace",
      "text-anchor": "middle", "dominant-baseline": "central",
    });
    bindInteractiveItem(g, `a[${displayIdx}]`, displayVal, callbacks);
    svg.append(g);
  }

  const slotCounts = new Map<number, number>();
  let pColorIdx = 0;
  for (const [name, targetIdx] of Object.entries(pointers)) {
    const relIdx = targetIdx - spec.indexStart;
    if (relIdx < 0 || relIdx >= values.length) continue;
    const stackLevel = slotCounts.get(relIdx) ?? 0;
    slotCounts.set(relIdx, stackLevel + 1);

    const color = ptrColors[pColorIdx % ptrColors.length] ?? palette.accent;
    const markerId = `${uid}-ptr-${pColorIdx}`;
    addArrowMarker(defs, markerId, color);
    pColorIdx += 1;

    const cx = startX + relIdx * cellW + cellW / 2;
    const badgeW = Math.max(32, Math.ceil(measureDsTextUnits(name) * 7.6 + 14));
    const badgeY = cellY - 38 - stackLevel * 24;

    const ptrG = createSvgElement("g");
    setSvgAttributes(ptrG, {
      class: "fv-ds-pointer",
      "data-pointer": name,
      "data-target": targetIdx,
      "data-stack-level": stackLevel,
    });
    if (stackLevel === 0) {
      appendSvgLine(ptrG, {
        x1: cx, y1: badgeY + 19, x2: cx, y2: cellY - 6, stroke: color, "stroke-width": 2,
        "marker-end": `url(#${markerId})`,
      });
    } else {
      appendSvgLine(ptrG, {
        x1: cx, y1: badgeY + 19, x2: cx, y2: badgeY + 24, stroke: color, "stroke-width": 1.6, "stroke-dasharray": "2 2",
      });
    }
    appendSvgRect(ptrG, { x: cx - badgeW / 2, y: badgeY, width: badgeW, height: 19, rx: 9.5, fill: color });
    appendSvgText(ptrG, name, {
      x: cx, y: badgeY + 9.5, fill: "#ffffff", "font-size": 11, "font-weight": 700,
      "font-family": "monospace", "text-anchor": "middle", "dominant-baseline": "central",
    });
    svg.append(ptrG);
  }

  return { svg, width, height };
}

export function renderArraySvg(
  _doc: Document,
  spec: ArrayDsSpec,
  step: DsStepSpec | null,
  palette: SandboxPalette,
  callbacks: LinearRenderCallbacks = {},
): SVGSVGElement {
  return buildArrayView(spec, step, palette, callbacks).svg;
}

export function buildStackQueueView(
  spec: StackQueueDsSpec,
  step: DsStepSpec | null,
  palette: SandboxPalette,
  callbacks: LinearRenderCallbacks = {},
): LinearSvgOutput {
  const items = Array.isArray(step?.values)
    ? step.values.filter((v): v is string | number => v !== null).map(String)
    : spec.items;
  const hiIndices = new Set<number>(
    step?.highlight !== undefined
      ? step.highlight.map((x) => Number(x)).filter((n) => Number.isFinite(n))
      : spec.highlight,
  );

  const isFull = spec.capacity !== undefined && items.length >= spec.capacity;
  const isEmpty = items.length === 0;

  if (spec.type === "stack") {
    const slotW = Math.max(112, Math.min(180, Math.ceil(Math.max(4, ...items.map(measureDsTextUnits)) * 8.4 + 28)));
    const slotH = 34;
    const slots = Math.max(spec.capacity ?? 0, items.length, 3);
    const padY = 66;
    const width = Math.max(360, slotW + 220);
    const frameH = slots * slotH + 12;
    const height = Math.max(220, padY + frameH + 40);
    const frameX = Math.round((width - slotW) / 2);
    const frameTopY = padY;
    const frameBottomY = frameTopY + frameH;

    const { svg, defs, uid } = createBaseLinearSvg(width, height, "fv-ds-stack", spec.title ?? "Stack", palette);
    addArrowMarker(defs, `${uid}-stk-in`, palette.c2);
    addArrowMarker(defs, `${uid}-stk-out`, palette.c3);
    addArrowMarker(defs, `${uid}-stk-top`, palette.accent);

    const uPath = createSvgElement("path");
    setSvgAttributes(uPath, {
      d: `M ${frameX - 6} ${frameTopY} L ${frameX - 6} ${frameBottomY} L ${frameX + slotW + 6} ${frameBottomY} L ${frameX + slotW + 6} ${frameTopY}`,
      fill: "none", stroke: isFull ? palette.c4 : palette.border, "stroke-width": 2.4, "stroke-linejoin": "round",
    });
    svg.append(uPath);

    if (!isFull) {
      const pushPath = createSvgElement("path");
      setSvgAttributes(pushPath, {
        class: "fv-ds-op-arrow",
        d: `M ${frameX - 54} ${frameTopY - 26} Q ${frameX + 12} ${frameTopY - 30}, ${frameX + 24} ${frameTopY - 4}`,
        fill: "none", stroke: palette.c2, "stroke-width": 1.8, "marker-end": `url(#${uid}-stk-in)`,
      });
      svg.append(pushPath);
      appendSvgText(svg, "push", {
        x: frameX - 58, y: frameTopY - 26, fill: palette.c2, "font-size": 11.5, "font-weight": 700,
        "font-family": "monospace", "text-anchor": "end", "dominant-baseline": "central",
      });
    }

    if (!isEmpty) {
      const popPath = createSvgElement("path");
      setSvgAttributes(popPath, {
        class: "fv-ds-op-arrow",
        d: `M ${frameX + slotW - 24} ${frameTopY - 4} Q ${frameX + slotW - 12} ${frameTopY - 30}, ${frameX + slotW + 54} ${frameTopY - 26}`,
        fill: "none", stroke: palette.c3, "stroke-width": 1.8, "stroke-dasharray": "4 2", "marker-end": `url(#${uid}-stk-out)`,
      });
      svg.append(popPath);
      appendSvgText(svg, "pop", {
        x: frameX + slotW + 58, y: frameTopY - 26, fill: palette.c3, "font-size": 11.5, "font-weight": 700,
        "font-family": "monospace", "text-anchor": "start", "dominant-baseline": "central",
      });
    }

    if (isEmpty) {
      appendSvgText(svg, "EMPTY (top = -1)", {
        class: "fv-ds-state-badge",
        "data-ds-state": "empty",
        x: frameX + slotW / 2, y: frameTopY + frameH / 2, fill: palette.muted,
        "font-size": 12, "font-weight": 600, "font-family": "monospace",
        "text-anchor": "middle", "dominant-baseline": "central",
      });
    } else if (isFull) {
      appendSvgText(svg, `FULL (${items.length}/${spec.capacity})`, {
        class: "fv-ds-state-badge",
        "data-ds-state": "full",
        x: frameX + slotW / 2, y: frameTopY - 14, fill: palette.c4,
        "font-size": 11.5, "font-weight": 700, "font-family": "monospace",
        "text-anchor": "middle", "dominant-baseline": "central",
      });
    }

    for (let i = 0; i < items.length; i += 1) {
      const val = items[i];
      const isTop = i === items.length - 1;
      const isHi = hiIndices.has(i) || isTop;
      const y = frameBottomY - 6 - (i + 1) * slotH;

      const g = createSvgElement("g");
      setSvgAttributes(g, { class: `fv-ds-stack-item${isTop ? " is-top" : ""}` });
      appendSvgRect(g, {
        x: frameX, y: y + 2, width: slotW, height: slotH - 4, rx: 6,
        fill: isTop ? (palette.mode === "dark" ? "#0c4a6e" : "#e0f2fe") : palette.panel,
        stroke: isHi ? palette.accent : palette.border, "stroke-width": isTop ? 2.4 : 1.5,
      });
      if (isTop) {
        appendSvgRect(g, {
          x: frameX + 3, y: y + 5, width: slotW - 6, height: slotH - 10, rx: 4,
          fill: "none", stroke: palette.accent, "stroke-width": 1, "stroke-dasharray": "3 2", "pointer-events": "none",
        });
      }
      appendSvgText(g, val, {
        x: frameX + slotW / 2, y: y + slotH / 2, fill: palette.text,
        "font-size": 13.5, "font-weight": 700, "font-family": palette.font,
        "text-anchor": "middle", "dominant-baseline": "central",
      });
      bindInteractiveItem(g, `stack[${i}]`, isTop ? `${val} (top)` : val, callbacks);
      svg.append(g);

      if (isTop) {
        appendSvgLine(svg, {
          class: "fv-ds-top-arrow",
          x1: frameX - 42, y1: y + slotH / 2, x2: frameX - 10, y2: y + slotH / 2,
          stroke: palette.accent, "stroke-width": 2, "marker-end": `url(#${uid}-stk-top)`,
        });
        appendSvgText(svg, `top [${i}]`, {
          x: frameX - 46, y: y + slotH / 2, fill: palette.accent, "font-size": 11.5, "font-weight": 700,
          "font-family": "monospace", "text-anchor": "end", "dominant-baseline": "central",
        });
      }
    }

    return { svg, width, height };
  }

  // Queue or Deque horizontal channel (supports empty, single, full, and circular wrap-around pointers)
  const stepPtrs = step?.pointers;
  const frontPtr = stepPtrs?.front ?? stepPtrs?.head;
  const rearPtr = stepPtrs?.rear ?? stepPtrs?.tail;
  const isCircularWrap = spec.capacity !== undefined && frontPtr !== undefined && rearPtr !== undefined && rearPtr < frontPtr;
  const cellW = Math.max(58, Math.min(96, Math.ceil(Math.max(2, ...items.map(measureDsTextUnits)) * 8.4 + 22)));
  const cellH = 44;
  const count = Math.max(spec.capacity ?? 0, items.length, 3);
  const channelW = count * cellW + 12;
  const padX = 104;
  const width = Math.max(436, channelW + padX * 2);
  const height = isCircularWrap ? 216 : 190;
  const startX = Math.round((width - channelW) / 2);
  const channelY = 70;
  const midY = channelY + cellH / 2;
  const isDeque = spec.type === "deque";

  const { svg, defs, uid } = createBaseLinearSvg(
    width, height, `fv-ds-${spec.type}`, spec.title ?? spec.type, palette,
  );
  addArrowMarker(defs, `${uid}-q-in`, palette.c2);
  addArrowMarker(defs, `${uid}-q-out`, palette.c3);
  addArrowMarker(defs, `${uid}-q-wrap`, palette.accent);

  appendSvgLine(svg, {
    x1: startX, y1: channelY - 5, x2: startX + channelW, y2: channelY - 5,
    stroke: isFull ? palette.c4 : palette.border, "stroke-width": 2.4,
  });
  appendSvgLine(svg, {
    x1: startX, y1: channelY + cellH + 5, x2: startX + channelW, y2: channelY + cellH + 5,
    stroke: isFull ? palette.c4 : palette.border, "stroke-width": 2.4,
  });

  const topArrowY = midY - (isDeque ? 8 : 0);
  if (!isEmpty) {
    appendSvgLine(svg, {
      class: "fv-ds-op-arrow",
      x1: startX - 8, y1: topArrowY, x2: startX - 48, y2: topArrowY,
      stroke: palette.c3, "stroke-width": 1.9, "stroke-dasharray": "4 2", "marker-end": `url(#${uid}-q-out)`,
    });
    appendSvgText(svg, isDeque ? "popL" : "deq", {
      x: startX - 52, y: topArrowY, fill: palette.c3, "font-size": 11, "font-weight": 700,
      "font-family": "monospace", "text-anchor": "end", "dominant-baseline": "central",
    });
  }

  if (!isFull) {
    appendSvgLine(svg, {
      class: "fv-ds-op-arrow",
      x1: startX + channelW + 48, y1: topArrowY, x2: startX + channelW + 8, y2: topArrowY,
      stroke: palette.c2, "stroke-width": 1.9, "marker-end": `url(#${uid}-q-in)`,
    });
    appendSvgText(svg, isDeque ? "pushR" : "enq", {
      x: startX + channelW + 52, y: topArrowY, fill: palette.c2, "font-size": 11, "font-weight": 700,
      "font-family": "monospace", "text-anchor": "start", "dominant-baseline": "central",
    });
  }

  if (isDeque) {
    if (!isFull) {
      appendSvgLine(svg, {
        class: "fv-ds-op-arrow",
        x1: startX - 48, y1: midY + 10, x2: startX - 8, y2: midY + 10,
        stroke: palette.c2, "stroke-width": 1.8, "marker-end": `url(#${uid}-q-in)`,
      });
    }
    if (!isEmpty) {
      appendSvgLine(svg, {
        class: "fv-ds-op-arrow",
        x1: startX + channelW + 8, y1: midY + 10, x2: startX + channelW + 48, y2: midY + 10,
        stroke: palette.c3, "stroke-width": 1.8, "stroke-dasharray": "4 2", "marker-end": `url(#${uid}-q-out)`,
      });
    }
  }

  if (isEmpty) {
    appendSvgText(svg, "EMPTY", {
      class: "fv-ds-state-badge",
      "data-ds-state": "empty",
      x: startX + channelW / 2, y: midY, fill: palette.muted,
      "font-size": 12, "font-weight": 600, "font-family": "monospace",
      "text-anchor": "middle", "dominant-baseline": "central",
    });
  } else if (isFull) {
    appendSvgText(svg, `FULL (${items.length}/${spec.capacity})`, {
      class: "fv-ds-state-badge",
      "data-ds-state": "full",
      x: startX + channelW / 2, y: 20, fill: palette.c4,
      "font-size": 11.5, "font-weight": 700, "font-family": "monospace",
      "text-anchor": "middle", "dominant-baseline": "central",
    });
  }

  const effectiveFront = !isEmpty ? (frontPtr !== undefined ? Math.max(0, Math.min(count - 1, frontPtr)) : 0) : -1;
  const effectiveRear = !isEmpty ? (rearPtr !== undefined ? Math.max(0, Math.min(count - 1, rearPtr)) : items.length - 1) : -1;

  for (let i = 0; i < items.length; i += 1) {
    const val = items[i];
    const x = startX + 6 + i * cellW;
    const isFront = i === effectiveFront;
    const isRear = i === effectiveRear;
    const isHi = hiIndices.has(i);

    const g = createSvgElement("g");
    setSvgAttributes(g, { class: "fv-ds-queue-item", "data-index": i });
    appendSvgRect(g, {
      x: x + 2, y: channelY + 2, width: cellW - 4, height: cellH - 4, rx: 6,
      fill: isHi ? (palette.mode === "dark" ? "#422006" : "#fef3c7") : palette.panel,
      stroke: isHi ? palette.c4 : (isFront || isRear ? palette.accent : palette.border),
      "stroke-width": isHi || isFront || isRear ? 2.2 : 1.5,
    });
    if (isHi) {
      appendSvgRect(g, {
        x: x + 5, y: channelY + 5, width: cellW - 10, height: cellH - 10, rx: 4,
        fill: "none", stroke: palette.c4, "stroke-width": 1, "stroke-dasharray": "3 2", "pointer-events": "none",
      });
    }
    appendSvgText(g, val, {
      x: x + cellW / 2, y: channelY + cellH / 2, fill: palette.text,
      "font-size": 13.5, "font-weight": 700, "font-family": palette.font,
      "text-anchor": "middle", "dominant-baseline": "central",
    });
    bindInteractiveItem(g, `${spec.type}[${i}]`, val, callbacks);
    svg.append(g);

    if (isFront) {
      appendSvgLine(svg, {
        class: "fv-ds-front-arrow",
        x1: x + cellW / 2, y1: channelY - 22, x2: x + cellW / 2, y2: channelY - 6,
        stroke: palette.c3, "stroke-width": 1.6, "marker-end": `url(#${uid}-q-out)`,
      });
      appendSvgText(svg, isRear ? `front=rear [${i}]` : `front [${i}]`, {
        class: "fv-ds-front-label",
        x: x + cellW / 2, y: channelY - 28, fill: palette.c3,
        "font-size": 11.5, "font-weight": 700, "font-family": "monospace", "text-anchor": "middle",
      });
    }
    if (isRear && !isFront) {
      appendSvgLine(svg, {
        class: "fv-ds-rear-arrow",
        x1: x + cellW / 2, y1: channelY + cellH + 22, x2: x + cellW / 2, y2: channelY + cellH + 6,
        stroke: palette.c2, "stroke-width": 1.6, "marker-end": `url(#${uid}-q-in)`,
      });
      appendSvgText(svg, `rear [${i}]`, {
        class: "fv-ds-rear-label",
        x: x + cellW / 2, y: channelY + cellH + 34, fill: palette.c2,
        "font-size": 11.5, "font-weight": 700, "font-family": "monospace", "text-anchor": "middle",
      });
    }
  }

  if (isCircularWrap) {
    const wrapFromX = startX + 6 + (count - 1) * cellW + cellW / 2;
    const wrapToX = startX + 6 + cellW / 2;
    const wrapY = channelY + cellH + 56;
    const wrapPath = createSvgElement("path");
    setSvgAttributes(wrapPath, {
      class: "fv-ds-queue-wrap",
      d: `M ${wrapFromX} ${channelY + cellH + 6} C ${wrapFromX} ${wrapY}, ${wrapToX} ${wrapY}, ${wrapToX} ${channelY + cellH + 9}`,
      fill: "none", stroke: palette.accent, "stroke-width": 1.8, "stroke-dasharray": "5 3",
      "marker-end": `url(#${uid}-q-wrap)`,
    });
    svg.append(wrapPath);
    appendSvgText(svg, `wrap ${count - 1} → 0`, {
      class: "fv-ds-queue-wrap-label",
      x: (wrapFromX + wrapToX) / 2, y: wrapY + 8, fill: palette.accent,
      "font-size": 11, "font-weight": 700, "font-family": "monospace", "text-anchor": "middle",
    });
  }

  return { svg, width, height };
}

export function renderStackQueueSvg(
  _doc: Document,
  spec: StackQueueDsSpec,
  step: DsStepSpec | null,
  palette: SandboxPalette,
  callbacks: LinearRenderCallbacks = {},
): SVGSVGElement {
  return buildStackQueueView(spec, step, palette, callbacks).svg;
}
