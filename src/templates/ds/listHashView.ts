import type { SandboxPalette } from "../../render/styles";
import { createSvgElement, setSvgAttributes } from "../../render/svg/svgUtil";
import {
  addArrowMarker,
  bindInteractiveItem,
  createBaseLinearSvg,
  type LinearRenderCallbacks,
  type LinearSvgOutput,
} from "./arrayStackView";
import type { DsStepSpec, HashTableDsSpec, LinkedListDsSpec } from "./schema";

export function buildLinkedListView(
  spec: LinkedListDsSpec,
  step: DsStepSpec | null,
  palette: SandboxPalette,
  callbacks: LinearRenderCallbacks = {},
): LinearSvgOutput {
  const pointers = step?.pointers !== undefined ? step.pointers : spec.pointers;
  const hiIndices = new Set<number>(
    step?.highlight !== undefined
      ? step.highlight.map((x) => Number(x)).filter((n) => Number.isFinite(n))
      : spec.highlight,
  );
  const valOverrides = Array.isArray(step?.values) ? step.values : null;

  // Pre-compute max pointer stack depth so stacked pointer pins never clip at top
  const preCounts = new Map<number, number>();
  let maxStack = 0;
  for (const targetIdx of Object.values(pointers)) {
    if (targetIdx < 0 || targetIdx >= spec.nodes.length) continue;
    const next = (preCounts.get(targetIdx) ?? 0) + 1;
    preCounts.set(targetIdx, next);
    if (next > maxStack) maxStack = next;
  }

  const nodeW = 74;
  const valW = 50;
  const nodeH = 38;
  const gap = 42;
  const padX = 48;
  const topSpace = maxStack > 0 ? Math.max(68, 46 + maxStack * 21) : 36;
  const bottomSpace = spec.cycleTo !== null ? 78 : 44;
  const nullSpace = spec.cycleTo === null ? 62 : 18;
  const contentW = spec.nodes.length * nodeW + Math.max(0, spec.nodes.length - 1) * gap + nullSpace;
  const width = Math.max(380, contentW + padX * 2);
  const height = topSpace + nodeH + bottomSpace;
  const startX = Math.round((width - contentW) / 2);
  const nodeY = topSpace;

  const { svg, defs, uid } = createBaseLinearSvg(
    width,
    height,
    "fv-ds-linked-list",
    spec.title ?? "Linked List",
    palette,
  );
  addArrowMarker(defs, `${uid}-ll-arrow`, palette.c1);
  addArrowMarker(defs, `${uid}-ll-cycle-arrow`, palette.c3);

  const ptrColors = [palette.accent, palette.c2, palette.c4, palette.c5];

  for (let i = 0; i < spec.nodes.length; i += 1) {
    const node = spec.nodes[i]!;
    const displayVal = valOverrides?.[i] !== undefined && valOverrides[i] !== null
      ? String(valOverrides[i])
      : node.value;
    const isHi = hiIndices.has(i) || node.highlight === true;
    const x = startX + i * (nodeW + gap);

    const g = createSvgElement("g");
    setSvgAttributes(g, {
      class: `fv-ds-ll-node${isHi ? " is-highlighted" : ""}`,
      "data-index": i,
    });

    const rect = createSvgElement("rect");
    setSvgAttributes(rect, {
      x,
      y: nodeY,
      width: nodeW,
      height: nodeH,
      rx: 7,
      fill: isHi ? (palette.mode === "dark" ? "#422006" : "#fef3c7") : palette.panel,
      stroke: isHi ? palette.c4 : palette.c1,
      "stroke-width": isHi ? 2.4 : 1.8,
    });
    g.append(rect);

    const div = createSvgElement("line");
    setSvgAttributes(div, {
      x1: x + valW,
      y1: nodeY + 2,
      x2: x + valW,
      y2: nodeY + nodeH - 2,
      stroke: isHi ? palette.c4 : palette.border,
      "stroke-width": 1.3,
    });
    g.append(div);

    const valEl = createSvgElement("text");
    setSvgAttributes(valEl, {
      x: x + valW / 2,
      y: nodeY + nodeH / 2,
      fill: palette.text,
      "font-size": 13.5,
      "font-weight": 700,
      "font-family": palette.font,
      "text-anchor": "middle",
      "dominant-baseline": "central",
    });
    valEl.textContent = displayVal;
    g.append(valEl);

    const dot = createSvgElement("circle");
    setSvgAttributes(dot, {
      cx: x + valW + (nodeW - valW) / 2,
      cy: nodeY + nodeH / 2,
      r: 3.2,
      fill: palette.c1,
    });
    g.append(dot);

    const idxEl = createSvgElement("text");
    setSvgAttributes(idxEl, {
      x: x + nodeW / 2,
      y: nodeY + nodeH + 15,
      fill: palette.muted,
      "font-size": 10,
      "font-family": "monospace",
      "text-anchor": "middle",
    });
    idxEl.textContent = `#${i}`;
    g.append(idxEl);

    bindInteractiveItem(g, `node[${i}]`, displayVal, callbacks);
    svg.append(g);

    if (i < spec.nodes.length - 1) {
      const nextX = startX + (i + 1) * (nodeW + gap);
      if (spec.doubly) {
        const fwd = createSvgElement("line");
        setSvgAttributes(fwd, {
          class: "fv-ds-ll-edge",
          x1: x + nodeW,
          y1: nodeY + nodeH * 0.34,
          x2: nextX - 3,
          y2: nodeY + nodeH * 0.34,
          stroke: palette.c1,
          "stroke-width": 1.8,
          "marker-end": `url(#${uid}-ll-arrow)`,
        });
        svg.append(fwd);

        const bwd = createSvgElement("line");
        setSvgAttributes(bwd, {
          class: "fv-ds-ll-edge",
          x1: nextX,
          y1: nodeY + nodeH * 0.68,
          x2: x + nodeW + 3,
          y2: nodeY + nodeH * 0.68,
          stroke: palette.c2,
          "stroke-width": 1.8,
          "marker-end": `url(#${uid}-ll-arrow)`,
        });
        svg.append(bwd);
      } else {
        const line = createSvgElement("line");
        setSvgAttributes(line, {
          class: "fv-ds-ll-edge",
          x1: x + valW + (nodeW - valW) / 2 + 3,
          y1: nodeY + nodeH / 2,
          x2: nextX - 3,
          y2: nodeY + nodeH / 2,
          stroke: palette.c1,
          "stroke-width": 1.9,
          "marker-end": `url(#${uid}-ll-arrow)`,
        });
        svg.append(line);
      }
    }
  }

  // Last node termination: NULL ground symbol OR curved bottom cycle arc
  const lastX = startX + (spec.nodes.length - 1) * (nodeW + gap);
  if (spec.cycleTo !== null) {
    const targetX = startX + spec.cycleTo * (nodeW + gap) + nodeW / 2;
    const fromX = lastX + valW + (nodeW - valW) / 2;
    const fromY = nodeY + nodeH;
    const arcY = nodeY + nodeH + 56;
    const path = createSvgElement("path");
    setSvgAttributes(path, {
      class: "fv-ds-ll-cycle",
      d: `M ${fromX} ${fromY} C ${fromX} ${arcY}, ${targetX} ${arcY}, ${targetX} ${fromY + 4}`,
      fill: "none",
      stroke: palette.c3,
      "stroke-width": 2.2,
      "stroke-dasharray": "5 3",
      "marker-end": `url(#${uid}-ll-cycle-arrow)`,
      "data-cycle-to": spec.cycleTo,
    });
    svg.append(path);
  } else {
    const nullX = lastX + nodeW + 30;
    const midY = nodeY + nodeH / 2;
    const tailLine = createSvgElement("line");
    setSvgAttributes(tailLine, {
      x1: lastX + valW + (nodeW - valW) / 2 + 3,
      y1: midY,
      x2: nullX,
      y2: midY,
      stroke: palette.muted,
      "stroke-width": 1.6,
    });
    svg.append(tailLine);

    const stem = createSvgElement("line");
    setSvgAttributes(stem, {
      x1: nullX,
      y1: midY,
      x2: nullX,
      y2: midY + 10,
      stroke: palette.muted,
      "stroke-width": 1.6,
    });
    svg.append(stem);
    const bars = [10, 6.5, 3];
    for (let b = 0; b < bars.length; b += 1) {
      const half = bars[b]!;
      const by = midY + 10 + b * 4;
      const bar = createSvgElement("line");
      setSvgAttributes(bar, {
        class: "fv-ds-null-ground",
        x1: nullX - half,
        y1: by,
        x2: nullX + half,
        y2: by,
        stroke: palette.muted,
        "stroke-width": 1.6,
      });
      svg.append(bar);
    }
    const nullText = createSvgElement("text");
    setSvgAttributes(nullText, {
      x: nullX,
      y: midY - 10,
      fill: palette.muted,
      "font-size": 9.5,
      "font-weight": 700,
      "font-family": "monospace",
      "text-anchor": "middle",
    });
    nullText.textContent = "NULL";
    svg.append(nullText);
  }

  // Named pointer pins (head, curr, prev, etc.)
  const slotCounts = new Map<number, number>();
  let cIdx = 0;
  for (const [name, targetIdx] of Object.entries(pointers)) {
    if (targetIdx < 0 || targetIdx >= spec.nodes.length) continue;
    const stackLevel = slotCounts.get(targetIdx) ?? 0;
    slotCounts.set(targetIdx, stackLevel + 1);
    const color = ptrColors[cIdx % ptrColors.length] ?? palette.accent;
    const markerId = `${uid}-ll-ptr-${cIdx}`;
    addArrowMarker(defs, markerId, color);
    cIdx += 1;

    const cx = startX + targetIdx * (nodeW + gap) + nodeW / 2;
    const badgeW = Math.max(36, name.length * 7.2 + 12);
    const badgeY = nodeY - 36 - stackLevel * 21;

    if (stackLevel === 0) {
      const arrow = createSvgElement("line");
      setSvgAttributes(arrow, {
        x1: cx,
        y1: badgeY + 18,
        x2: cx,
        y2: nodeY - 4,
        stroke: color,
        "stroke-width": 1.8,
        "marker-end": `url(#${markerId})`,
      });
      svg.append(arrow);
    }

    const pill = createSvgElement("rect");
    setSvgAttributes(pill, {
      x: cx - badgeW / 2,
      y: badgeY,
      width: badgeW,
      height: 18,
      rx: 9,
      fill: color,
    });
    svg.append(pill);

    const lbl = createSvgElement("text");
    setSvgAttributes(lbl, {
      x: cx,
      y: badgeY + 9,
      fill: "#ffffff",
      "font-size": 10,
      "font-weight": 700,
      "font-family": "monospace",
      "text-anchor": "middle",
      "dominant-baseline": "central",
    });
    lbl.textContent = name;
    svg.append(lbl);
  }

  return { svg, width, height };
}

export function renderLinkedListSvg(
  _doc: Document,
  spec: LinkedListDsSpec,
  step: DsStepSpec | null,
  palette: SandboxPalette,
  callbacks: LinearRenderCallbacks = {},
): SVGSVGElement {
  return buildLinkedListView(spec, step, palette, callbacks).svg;
}

export function buildHashTableView(
  spec: HashTableDsSpec,
  step: DsStepSpec | null,
  palette: SandboxPalette,
  callbacks: LinearRenderCallbacks = {},
): LinearSvgOutput {
  const hiSet = new Set<string>(
    (step?.highlight !== undefined ? step.highlight : spec.highlight).map(String),
  );

  if (spec.mode === "probing") {
    const slotW = 64;
    const slotH = 44;
    const padX = 44;
    let maxArcPeak = 0;
    for (let p = 0; p < spec.probes.length; p += 1) {
      const probe = spec.probes[p]!;
      const arcH = 26 + Math.abs(probe.to - probe.from) * 8 + (p % 2) * 10;
      if (arcH * 0.58 > maxArcPeak) maxArcPeak = arcH * 0.58;
    }
    const topSpace = spec.probes.length > 0 ? Math.max(78, Math.ceil(maxArcPeak + 24)) : 42;
    const width = Math.max(380, spec.size * slotW + padX * 2);
    const height = topSpace + slotH + 54;
    const startX = Math.round((width - spec.size * slotW) / 2);
    const slotY = topSpace;

    const { svg, defs, uid } = createBaseLinearSvg(
      width,
      height,
      "fv-ds-hash-probing",
      spec.title ?? "Hash Table",
      palette,
    );
    addArrowMarker(defs, `${uid}-hash-probe-arrow`, palette.c4);

    for (let i = 0; i < spec.size; i += 1) {
      const entry = spec.buckets[i]?.[0];
      const x = startX + i * slotW;
      const isHi = hiSet.has(String(i)) || (entry !== undefined && hiSet.has(entry.key));

      const g = createSvgElement("g");
      setSvgAttributes(g, { class: `fv-ds-hash-slot${isHi ? " is-highlighted" : ""}` });

      const rect = createSvgElement("rect");
      setSvgAttributes(rect, {
        x: x + 2,
        y: slotY,
        width: slotW - 4,
        height: slotH,
        rx: 6,
        fill: isHi
          ? (palette.mode === "dark" ? "#422006" : "#fef3c7")
          : entry !== undefined
            ? palette.panel
            : palette.surface,
        stroke: isHi ? palette.c4 : (entry !== undefined ? palette.c1 : palette.border),
        "stroke-width": isHi ? 2.4 : 1.6,
        ...(entry === undefined ? { "stroke-dasharray": "4 3" } : {}),
      });
      g.append(rect);

      const text = createSvgElement("text");
      setSvgAttributes(text, {
        x: x + slotW / 2,
        y: slotY + slotH / 2,
        fill: entry !== undefined ? palette.text : palette.muted,
        "font-size": 12.5,
        "font-weight": entry !== undefined ? 700 : 400,
        "font-family": palette.font,
        "text-anchor": "middle",
        "dominant-baseline": "central",
      });
      text.textContent = entry !== undefined ? (entry.value ? `${entry.key}:${entry.value}` : entry.key) : "∅";
      g.append(text);

      const idx = createSvgElement("text");
      setSvgAttributes(idx, {
        x: x + slotW / 2,
        y: slotY + slotH + 17,
        fill: palette.muted,
        "font-size": 10.5,
        "font-family": "monospace",
        "text-anchor": "middle",
      });
      idx.textContent = `[${i}]`;
      g.append(idx);

      bindInteractiveItem(g, `slot[${i}]`, entry ? entry.key : "empty", callbacks);
      svg.append(g);
    }

    for (let p = 0; p < spec.probes.length; p += 1) {
      const probe = spec.probes[p]!;
      const x1 = startX + probe.from * slotW + slotW / 2;
      const x2 = startX + probe.to * slotW + slotW / 2;
      const arcH = 26 + Math.abs(probe.to - probe.from) * 8 + (p % 2) * 10;
      const path = createSvgElement("path");
      setSvgAttributes(path, {
        class: "fv-ds-probe-arc",
        d: `M ${x1} ${slotY - 2} Q ${(x1 + x2) / 2} ${slotY - arcH}, ${x2} ${slotY - 4}`,
        fill: "none",
        stroke: palette.c4,
        "stroke-width": 2,
        "marker-end": `url(#${uid}-hash-probe-arrow)`,
      });
      svg.append(path);
    }

    return { svg, width, height };
  }

  // Separate Chaining: vertical bucket array 0..m-1 on left, linked chains extending right
  const bucketW = 48;
  const rowH = 42;
  const nodeW = 86;
  const chainGap = 28;
  const padX = 40;
  const padY = 34;
  const maxChain = Math.max(1, ...spec.buckets.map((b) => b.length));
  const width = Math.max(400, padX * 2 + bucketW + 34 + maxChain * (nodeW + chainGap) + 52);
  const height = Math.max(200, padY * 2 + spec.size * rowH);
  const bucketX = padX;

  const { svg, defs, uid } = createBaseLinearSvg(
    width,
    height,
    "fv-ds-hash-chaining",
    spec.title ?? "Hash Table",
    palette,
  );
  addArrowMarker(defs, `${uid}-hash-arrow`, palette.c1);

  for (let b = 0; b < spec.size; b += 1) {
    const chain = spec.buckets[b] ?? [];
    const y = padY + b * rowH;
    const midY = y + (rowH - 8) / 2;
    const isBucketHi = hiSet.has(String(b));

    const bucketG = createSvgElement("g");
    setSvgAttributes(bucketG, { class: "fv-ds-hash-slot" });

    const bRect = createSvgElement("rect");
    setSvgAttributes(bRect, {
      class: `fv-ds-hash-bucket${isBucketHi ? " is-highlighted" : ""}`,
      x: bucketX,
      y,
      width: bucketW,
      height: rowH - 8,
      rx: 5,
      fill: isBucketHi ? (palette.mode === "dark" ? "#0c4a6e" : "#e0f2fe") : palette.panel,
      stroke: isBucketHi ? palette.accent : palette.border,
      "stroke-width": isBucketHi ? 2.2 : 1.5,
    });
    bucketG.append(bRect);

    const bText = createSvgElement("text");
    setSvgAttributes(bText, {
      x: bucketX + bucketW / 2,
      y: midY,
      fill: isBucketHi ? palette.accent : palette.muted,
      "font-size": 12,
      "font-weight": 700,
      "font-family": "monospace",
      "text-anchor": "middle",
      "dominant-baseline": "central",
    });
    bText.textContent = String(b);
    bucketG.append(bText);

    const bucketSummary = chain.length > 0
      ? chain.map((e) => (e.value !== undefined ? `${e.key}:${e.value}` : e.key)).join(" → ")
      : "∅";
    bindInteractiveItem(bucketG, `bucket[${b}]`, bucketSummary, callbacks);
    svg.append(bucketG);

    if (chain.length === 0) {
      const emptyEl = createSvgElement("text");
      setSvgAttributes(emptyEl, {
        x: bucketX + bucketW + 18,
        y: midY,
        fill: palette.muted,
        "font-size": 11,
        "font-family": "monospace",
        "dominant-baseline": "central",
      });
      emptyEl.textContent = "∅";
      svg.append(emptyEl);
      continue;
    }

    let prevRightX = bucketX + bucketW;
    for (let j = 0; j < chain.length; j += 1) {
      const entry = chain[j]!;
      const nx = bucketX + bucketW + 32 + j * (nodeW + chainGap);
      const isEntryHi = hiSet.has(entry.key) || isBucketHi;

      const arrow = createSvgElement("line");
      setSvgAttributes(arrow, {
        x1: prevRightX + 2,
        y1: midY,
        x2: nx - 3,
        y2: midY,
        stroke: isEntryHi ? palette.accent : palette.c1,
        "stroke-width": 1.8,
        "marker-end": `url(#${uid}-hash-arrow)`,
      });
      svg.append(arrow);

      const g = createSvgElement("g");
      setSvgAttributes(g, { class: `fv-ds-hash-entry${isEntryHi ? " is-highlighted" : ""}` });

      const nRect = createSvgElement("rect");
      setSvgAttributes(nRect, {
        x: nx,
        y,
        width: nodeW,
        height: rowH - 8,
        rx: 6,
        fill: isEntryHi ? (palette.mode === "dark" ? "#422006" : "#fef3c7") : palette.panel,
        stroke: isEntryHi ? palette.c4 : palette.c1,
        "stroke-width": isEntryHi ? 2.2 : 1.6,
      });
      g.append(nRect);

      const labelStr = entry.value !== undefined ? `${entry.key}: ${entry.value}` : entry.key;
      const nText = createSvgElement("text");
      setSvgAttributes(nText, {
        x: nx + nodeW / 2,
        y: midY,
        fill: palette.text,
        "font-size": 12,
        "font-weight": 600,
        "font-family": palette.font,
        "text-anchor": "middle",
        "dominant-baseline": "central",
      });
      nText.textContent = labelStr.length > 11 ? `${labelStr.slice(0, 10)}…` : labelStr;
      g.append(nText);

      bindInteractiveItem(g, `bucket[${b}]`, labelStr, callbacks);
      svg.append(g);

      prevRightX = nx + nodeW;
    }

    const nullLbl = createSvgElement("text");
    setSvgAttributes(nullLbl, {
      x: prevRightX + 14,
      y: midY,
      fill: palette.muted,
      "font-size": 10,
      "font-family": "monospace",
      "dominant-baseline": "central",
    });
    nullLbl.textContent = "→ ∅";
    svg.append(nullLbl);
  }

  return { svg, width, height };
}

export function renderHashTableSvg(
  _doc: Document,
  spec: HashTableDsSpec,
  step: DsStepSpec | null,
  palette: SandboxPalette,
  callbacks: LinearRenderCallbacks = {},
): SVGSVGElement {
  return buildHashTableView(spec, step, palette, callbacks).svg;
}
