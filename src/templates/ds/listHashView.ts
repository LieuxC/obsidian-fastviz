import type { SandboxPalette } from "../../render/styles";
import { appendSvg } from "../../render/svg/svgUtil";
import {
  addArrowMarker,
  bindInteractiveItem,
  createBaseLinearSvg,
  measureDsTextUnits,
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

  const maxValUnits = Math.max(
    2,
    ...spec.nodes.map((node, idx) =>
      measureDsTextUnits(valOverrides?.[idx] !== undefined && valOverrides[idx] !== null ? String(valOverrides[idx]) : node.value),
    ),
  );
  const valW = Math.max(50, Math.min(120, Math.ceil(maxValUnits * 8.4 + 20)));
  const ptrCompartmentW = 24;
  const nodeW = valW + ptrCompartmentW;
  const nodeH = 40;
  const gap = 46;
  const padX = 48;
  const topSpace = maxStack > 0 ? Math.max(70, 48 + maxStack * 22) : 36;
  const bottomSpace = spec.cycleTo !== null ? 92 : 46;
  const nullSpace = spec.cycleTo === null ? 64 : 22;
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
  addArrowMarker(defs, `${uid}-ll-bwd-arrow`, palette.c2);
  addArrowMarker(defs, `${uid}-ll-cycle-arrow`, palette.c3);

  const ptrColors = [palette.accent, palette.c2, palette.c4, palette.c5];

  for (let i = 0; i < spec.nodes.length; i += 1) {
    const node = spec.nodes[i];
    const displayVal = valOverrides?.[i] !== undefined && valOverrides[i] !== null
      ? String(valOverrides[i])
      : node.value;
    const isHi = hiIndices.has(i) || node.highlight === true;
    const x = startX + i * (nodeW + gap);

    const g = appendSvg(svg, "g", { class: `fv-ds-ll-node${isHi ? " is-highlighted" : ""}`, "data-index": i });
    appendSvg(g, "rect", {
      x, y: nodeY, width: nodeW, height: nodeH, rx: 7,
      fill: isHi ? (palette.mode === "dark" ? "#422006" : "#fef3c7") : palette.panel,
      stroke: isHi ? palette.c4 : palette.c1, "stroke-width": isHi ? 2.4 : 1.8,
    });
    appendSvg(g, "line", { x1: x + valW, y1: nodeY + 2, x2: x + valW, y2: nodeY + nodeH - 2, stroke: isHi ? palette.c4 : palette.border, "stroke-width": 1.3 });
    appendSvg(g, "text", { x: x + valW / 2, y: nodeY + nodeH / 2, fill: palette.text, "font-size": 13.5, "font-weight": 700, "font-family": palette.font, "text-anchor": "middle", "dominant-baseline": "central" }, displayVal);
    appendSvg(g, "circle", { cx: x + valW + (nodeW - valW) / 2, cy: nodeY + nodeH / 2, r: 3.2, fill: palette.c1 });
    appendSvg(g, "text", { x: x + nodeW / 2, y: nodeY + nodeH + 15, fill: palette.muted, "font-size": 10, "font-family": "monospace", "text-anchor": "middle" }, `#${i}`);
    bindInteractiveItem(g, `node[${i}]`, displayVal, callbacks);

    if (i < spec.nodes.length - 1) {
      const nextX = startX + (i + 1) * (nodeW + gap);
      if (spec.doubly) {
        appendSvg(svg, "line", { class: "fv-ds-ll-edge", x1: x + nodeW, y1: nodeY + nodeH * 0.34, x2: nextX - 3, y2: nodeY + nodeH * 0.34, stroke: palette.c1, "stroke-width": 1.8, "marker-end": `url(#${uid}-ll-arrow)` });
        appendSvg(svg, "line", { class: "fv-ds-ll-edge", x1: nextX, y1: nodeY + nodeH * 0.68, x2: x + nodeW + 3, y2: nodeY + nodeH * 0.68, stroke: palette.c2, "stroke-width": 1.8, "stroke-dasharray": "4 2", "marker-end": `url(#${uid}-ll-bwd-arrow)` });
      } else {
        appendSvg(svg, "line", { class: "fv-ds-ll-edge", x1: x + nodeW, y1: nodeY + nodeH / 2, x2: nextX - 3, y2: nodeY + nodeH / 2, stroke: palette.c1, "stroke-width": 1.9, "marker-end": `url(#${uid}-ll-arrow)` });
      }
    }
  }

  const lastX = startX + (spec.nodes.length - 1) * (nodeW + gap);
  if (spec.cycleTo !== null) {
    const targetX = startX + spec.cycleTo * (nodeW + gap) + nodeW / 2;
    const fromX = lastX + nodeW;
    const fromY = nodeY + nodeH / 2;
    const dropX = fromX + 18;
    const arcY = nodeY + nodeH + 66;
    appendSvg(svg, "path", {
      class: "fv-ds-ll-cycle", d: `M ${fromX} ${fromY} L ${dropX} ${fromY} Q ${dropX + 6} ${arcY}, ${targetX} ${arcY} L ${targetX} ${nodeY + nodeH + 4}`,
      fill: "none", stroke: palette.c3, "stroke-width": 2.2, "stroke-dasharray": "5 3", "marker-end": `url(#${uid}-ll-cycle-arrow)`, "data-cycle-to": spec.cycleTo,
    });
    appendSvg(svg, "text", { class: "fv-ds-ll-cycle-label", x: (dropX + targetX) / 2, y: arcY + 14, fill: palette.c3, "font-size": 11, "font-weight": 700, "font-family": "monospace", "text-anchor": "middle" }, `cycle → #${spec.cycleTo}`);
  } else {
    const nullX = lastX + nodeW + 30;
    const midY = nodeY + nodeH / 2;
    appendSvg(svg, "line", { x1: lastX + nodeW, y1: midY, x2: nullX, y2: midY, stroke: palette.muted, "stroke-width": 1.6 });
    appendSvg(svg, "line", { x1: nullX, y1: midY, x2: nullX, y2: midY + 10, stroke: palette.muted, "stroke-width": 1.6 });
    [10, 6.5, 3].forEach((half, b) => {
      appendSvg(svg, "line", { class: "fv-ds-null-ground", x1: nullX - half, y1: midY + 10 + b * 4, x2: nullX + half, y2: midY + 10 + b * 4, stroke: palette.muted, "stroke-width": 1.6 });
    });
    appendSvg(svg, "text", { x: nullX, y: midY - 10, fill: palette.muted, "font-size": 9.5, "font-weight": 700, "font-family": "monospace", "text-anchor": "middle" }, "NULL");
  }

  const slotCounts = new Map<number, number>();
  let cIdx = 0;
  for (const [name, targetIdx] of Object.entries(pointers)) {
    if (targetIdx < 0 || targetIdx >= spec.nodes.length) continue;
    const stackLevel = slotCounts.get(targetIdx) ?? 0;
    slotCounts.set(targetIdx, stackLevel + 1);
    const color = ptrColors[cIdx % ptrColors.length] ?? palette.accent;
    const markerId = `${uid}-ll-ptr-${cIdx++}`;
    addArrowMarker(defs, markerId, color);
    const cx = startX + targetIdx * (nodeW + gap) + nodeW / 2;
    const badgeW = Math.max(36, name.length * 7.2 + 12);
    const badgeY = nodeY - 36 - stackLevel * 21;
    if (stackLevel === 0) {
      appendSvg(svg, "line", { x1: cx, y1: badgeY + 18, x2: cx, y2: nodeY - 4, stroke: color, "stroke-width": 1.8, "marker-end": `url(#${markerId})` });
    }
    appendSvg(svg, "rect", { x: cx - badgeW / 2, y: badgeY, width: badgeW, height: 18, rx: 9, fill: color });
    appendSvg(svg, "text", { x: cx, y: badgeY + 9, fill: "#ffffff", "font-size": 10, "font-weight": 700, "font-family": "monospace", "text-anchor": "middle", "dominant-baseline": "central" }, name);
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
      const probe = spec.probes[p];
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
      const g = appendSvg(svg, "g", { class: `fv-ds-hash-slot${isHi ? " is-highlighted" : ""}` });
      appendSvg(g, "rect", {
        x: x + 2, y: slotY, width: slotW - 4, height: slotH, rx: 6,
        fill: isHi ? (palette.mode === "dark" ? "#422006" : "#fef3c7") : entry !== undefined ? palette.panel : palette.surface,
        stroke: isHi ? palette.c4 : (entry !== undefined ? palette.c1 : palette.border),
        "stroke-width": isHi ? 2.4 : 1.6,
        ...(entry === undefined ? { "stroke-dasharray": "4 3" } : {}),
      });
      appendSvg(g, "text", { x: x + slotW / 2, y: slotY + slotH / 2, fill: entry !== undefined ? palette.text : palette.muted, "font-size": 12.5, "font-weight": entry !== undefined ? 700 : 400, "font-family": palette.font, "text-anchor": "middle", "dominant-baseline": "central" }, entry !== undefined ? (entry.value ? `${entry.key}:${entry.value}` : entry.key) : "∅");
      appendSvg(g, "text", { x: x + slotW / 2, y: slotY + slotH + 17, fill: palette.muted, "font-size": 10.5, "font-family": "monospace", "text-anchor": "middle" }, `[${i}]`);
      bindInteractiveItem(g, `slot[${i}]`, entry ? entry.key : "empty", callbacks);
    }

    spec.probes.forEach((probe, p) => {
      const x1 = startX + probe.from * slotW + slotW / 2;
      const x2 = startX + probe.to * slotW + slotW / 2;
      const arcH = 26 + Math.abs(probe.to - probe.from) * 8 + (p % 2) * 10;
      appendSvg(svg, "path", { class: "fv-ds-probe-arc", d: `M ${x1} ${slotY - 2} Q ${(x1 + x2) / 2} ${slotY - arcH}, ${x2} ${slotY - 4}`, fill: "none", stroke: palette.c4, "stroke-width": 2, "marker-end": `url(#${uid}-hash-probe-arrow)` });
    });

    return { svg, width, height };
  }

  let maxEntryUnits = 6;
  for (const chain of spec.buckets) {
    for (const entry of chain) {
      maxEntryUnits = Math.max(maxEntryUnits, measureDsTextUnits(entry.value !== undefined ? `${entry.key}: ${entry.value}` : entry.key));
    }
  }
  const bucketW = Math.max(52, String(Math.max(0, spec.size - 1)).length * 9 + 30);
  const rowH = 42;
  const nodeW = Math.max(88, Math.min(188, Math.ceil(maxEntryUnits * 7.8 + 22)));
  const chainGap = 32;
  const padX = 36;
  const padY = 44;
  const maxChain = Math.max(1, ...spec.buckets.map((b) => b.length));
  const width = Math.max(400, padX * 2 + bucketW + 36 + maxChain * (nodeW + chainGap) + 56);
  const height = Math.max(200, padY + 24 + spec.size * rowH);
  const bucketX = padX;

  const { svg, defs, uid } = createBaseLinearSvg(width, height, "fv-ds-hash-chaining", spec.title ?? "Hash Table", palette);
  addArrowMarker(defs, `${uid}-hash-arrow`, palette.c1);
  appendSvg(svg, "text", { x: bucketX + bucketW / 2, y: 22, fill: palette.muted, "font-size": 11.5, "font-weight": 700, "font-family": "monospace", "text-anchor": "middle" }, "Bucket");
  appendSvg(svg, "text", { x: bucketX + bucketW + 36, y: 22, fill: palette.muted, "font-size": 11.5, "font-weight": 700, "font-family": "monospace", "text-anchor": "start" }, "Entries →");

  for (let b = 0; b < spec.size; b += 1) {
    const chain = spec.buckets[b] ?? [];
    const y = padY + b * rowH;
    const midY = y + (rowH - 8) / 2;
    const isBucketHi = hiSet.has(String(b));
    const bucketG = appendSvg(svg, "g", { class: "fv-ds-hash-slot" });
    appendSvg(bucketG, "rect", {
      class: `fv-ds-hash-bucket${isBucketHi ? " is-highlighted" : ""}`, x: bucketX, y, width: bucketW, height: rowH - 8, rx: 5,
      fill: isBucketHi ? (palette.mode === "dark" ? "#0c4a6e" : "#e0f2fe") : palette.panel,
      stroke: isBucketHi ? palette.accent : palette.border, "stroke-width": isBucketHi ? 2.2 : 1.5,
    });
    appendSvg(bucketG, "text", { x: bucketX + bucketW / 2, y: midY, fill: isBucketHi ? palette.accent : palette.muted, "font-size": 12, "font-weight": 700, "font-family": "monospace", "text-anchor": "middle", "dominant-baseline": "central" }, String(b));
    bindInteractiveItem(bucketG, `bucket[${b}]`, chain.length > 0 ? chain.map((e) => (e.value !== undefined ? `${e.key}:${e.value}` : e.key)).join(" → ") : "∅", callbacks);

    if (chain.length === 0) {
      appendSvg(svg, "text", { x: bucketX + bucketW + 18, y: midY, fill: palette.muted, "font-size": 11, "font-family": "monospace", "dominant-baseline": "central" }, "∅");
      continue;
    }

    let prevRightX = bucketX + bucketW;
    for (let j = 0; j < chain.length; j += 1) {
      const entry = chain[j];
      const nx = bucketX + bucketW + 32 + j * (nodeW + chainGap);
      const isEntryHi = hiSet.has(entry.key) || isBucketHi;
      appendSvg(svg, "line", { x1: prevRightX + 2, y1: midY, x2: nx - 3, y2: midY, stroke: isEntryHi ? palette.accent : palette.c1, "stroke-width": 1.8, "marker-end": `url(#${uid}-hash-arrow)` });
      const g = appendSvg(svg, "g", { class: `fv-ds-hash-entry${isEntryHi ? " is-highlighted" : ""}`, "data-bucket": b, "data-chain-index": j });
      appendSvg(g, "rect", { x: nx, y, width: nodeW, height: rowH - 8, rx: 6, fill: isEntryHi ? (palette.mode === "dark" ? "#422006" : "#fef3c7") : palette.panel, stroke: isEntryHi ? palette.c4 : palette.c1, "stroke-width": isEntryHi ? 2.4 : 1.6 });
      if (isEntryHi) {
        appendSvg(g, "rect", { x: nx + 3, y: y + 3, width: nodeW - 6, height: rowH - 14, rx: 4, fill: "none", stroke: palette.c4, "stroke-width": 1, "stroke-dasharray": "3 2", "pointer-events": "none" });
      }
      const labelStr = entry.value !== undefined ? `${entry.key}: ${entry.value}` : entry.key;
      const maxFitChars = Math.max(10, Math.floor((nodeW - 16) / 7.2));
      appendSvg(g, "text", { x: nx + nodeW / 2, y: midY, fill: palette.text, "font-size": 12, "font-weight": 600, "font-family": palette.font, "text-anchor": "middle", "dominant-baseline": "central" }, labelStr.length > maxFitChars ? `${labelStr.slice(0, maxFitChars - 1)}…` : labelStr);
      bindInteractiveItem(g, `bucket[${b}] #${j}`, labelStr, callbacks);
      prevRightX = nx + nodeW;
    }
    appendSvg(svg, "text", { x: prevRightX + 14, y: midY, fill: palette.muted, "font-size": 10, "font-family": "monospace", "dominant-baseline": "central" }, "→ ∅");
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
