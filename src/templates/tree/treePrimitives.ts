import type { Locale } from "../../core/i18n";
import type { SandboxPalette } from "../../render/styles";
import { createSvgElement, setSvgAttributes } from "../../render/svg/svgUtil";
import type { TreeSpec, TreeStepSpec } from "./schema";
import type {
  HeapArrayCell,
  PositionedTreeEdge,
  PositionedTreeNode,
  TreeLayoutResult,
} from "./treeLayout";

export interface TreeNodeDomRef {
  node: PositionedTreeNode;
  group: SVGGElement;
  shapeEl: SVGCircleElement | SVGRectElement;
  haloEl: SVGCircleElement | SVGRectElement | null;
  innerRingEl: SVGCircleElement | null;
  dividerEls: SVGLineElement[];
  pointerDotEls: SVGCircleElement[];
  labelEl: SVGTextElement | null;
  keyTextEls: SVGTextElement[];
  badgeGroup: SVGGElement | null;
  badgeRect: SVGRectElement | null;
  badgeText: SVGTextElement | null;
  heapIdxCircle: SVGCircleElement | null;
  heapIdxText: SVGTextElement | null;
}

export interface TreeEdgeDomRef {
  edge: PositionedTreeEdge;
  fromNode: PositionedTreeNode | undefined;
  toNode: PositionedTreeNode | undefined;
  lineEl: SVGLineElement;
  labelEl: SVGTextElement | null;
}

export interface HeapCellDomRef {
  cell: HeapArrayCell;
  group: SVGGElement;
  rectEl: SVGRectElement;
  idxEl: SVGTextElement;
}

export interface TreeSvgRefs {
  svg: SVGSVGElement;
  nodeRefs: Map<string, TreeNodeDomRef>;
  edgeRefs: Map<string, TreeEdgeDomRef>;
  heapCellRefs: Map<number, HeapCellDomRef>;
}

export function resolveNodeColor(
  rawColor: string | undefined,
  palette: SandboxPalette,
): { fill: string; stroke: string; text: string } | null {
  if (rawColor === undefined) return null;
  const lowered = rawColor.trim().toLowerCase();
  if (lowered === "red" || lowered === "r") {
    return {
      fill: palette.mode === "dark" ? "#dc2626" : "#ef4444",
      stroke: palette.mode === "dark" ? "#fca5a5" : "#991b1b",
      text: "#ffffff",
    };
  }
  if (lowered === "black" || lowered === "b") {
    return {
      fill: palette.mode === "dark" ? "#1e293b" : "#0f172a",
      stroke: palette.mode === "dark" ? "#94a3b8" : "#334155",
      text: "#f8fafc",
    };
  }
  const named: Record<string, string> = {
    blue: palette.c1,
    green: palette.c2,
    rose: palette.c3,
    amber: palette.c4,
    purple: palette.c5,
    cyan: palette.c6,
  };
  const stroke = named[lowered] ?? rawColor;
  return {
    fill: palette.panel,
    stroke,
    text: palette.text,
  };
}

function matchesStepTarget(node: PositionedTreeNode, targets: ReadonlySet<string>): boolean {
  return targets.has(node.id) || targets.has(node.data.label);
}

export function buildTreeSvg(options: {
  uid: string;
  spec: TreeSpec;
  layout: TreeLayoutResult;
  palette: SandboxPalette;
  locale: Locale;
  ariaLabel: string;
}): TreeSvgRefs {
  const { uid, spec, layout, palette, locale, ariaLabel } = options;

  const svg = createSvgElement("svg");
  setSvgAttributes(svg, {
    class: `fastviz-svg fv-tree-svg fv-tree-kind-${spec.kind}`,
    viewBox: `0 0 ${layout.width} ${layout.height}`,
    role: "img",
    "aria-label": ariaLabel,
    "font-family": palette.font,
  });

  // Defs: arrowhead marker for B+Tree leaf chain
  const defs = createSvgElement("defs");
  const leafMarkerId = `${uid}-leaf-arrow`;
  const leafMarker = createSvgElement("marker");
  setSvgAttributes(leafMarker, {
    id: leafMarkerId,
    viewBox: "0 0 10 10",
    refX: 8,
    refY: 5,
    markerWidth: 6,
    markerHeight: 6,
    orient: "auto-start-reverse",
  });
  const leafArrowPath = createSvgElement("path");
  setSvgAttributes(leafArrowPath, {
    d: "M 0 1.5 L 8.5 5 L 0 8.5 z",
    fill: palette.c2,
  });
  leafMarker.append(leafArrowPath);
  defs.append(leafMarker);
  svg.append(defs);

  // 1. Edges layer
  const edgesGroup = createSvgElement("g");
  setSvgAttributes(edgesGroup, { class: "fv-tree-edges" });
  const edgeRefs = new Map<string, TreeEdgeDomRef>();

  for (const edge of layout.edges) {
    const fromNode = layout.nodeById.get(edge.fromId);
    const toNode = layout.nodeById.get(edge.toId);
    const edgeKey = `${edge.fromId}->${edge.toId}`;

    const line = createSvgElement("line");
    setSvgAttributes(line, {
      class: "fv-tree-edge",
      x1: edge.x1,
      y1: edge.y1,
      x2: edge.x2,
      y2: edge.y2,
      stroke: edge.isNullEdge ? palette.muted : palette.border,
      "stroke-width": edge.isNullEdge ? 1.2 : 1.8,
      "stroke-linecap": "round",
      ...(edge.isNullEdge ? { "stroke-dasharray": "4 3", opacity: 0.6 } : {}),
      "data-from": edge.fromId,
      "data-to": edge.toId,
    });
    edgesGroup.append(line);

    let labelEl: SVGTextElement | null = null;
    if (edge.label !== undefined && edge.label.length > 0) {
      const mx = (edge.x1 + edge.x2) / 2;
      const my = (edge.y1 + edge.y2) / 2;
      const dx = edge.x2 - edge.x1;
      const offsetX = dx < -4 ? -10 : dx > 4 ? 10 : 12;
      const edgeText = createSvgElement("text");
      setSvgAttributes(edgeText, {
        class: "fv-tree-edge-label",
        x: Math.round((mx + offsetX) * 100) / 100,
        y: Math.round(my * 100) / 100,
        fill: palette.muted,
        "font-size": 11.5,
        "font-weight": 600,
        "font-family": palette.font,
        "text-anchor": "middle",
        "dominant-baseline": "central",
        stroke: palette.surface,
        "stroke-width": 3,
        "paint-order": "stroke",
      });
      edgeText.textContent = edge.label;
      edgesGroup.append(edgeText);
      labelEl = edgeText;
    }

    edgeRefs.set(edgeKey, { edge, fromNode, toNode, lineEl: line, labelEl });
  }
  svg.append(edgesGroup);

  // 2. B+Tree horizontal leaf chain layer
  if (layout.leafLinks.length > 0) {
    const leafGroup = createSvgElement("g");
    setSvgAttributes(leafGroup, { class: "fv-tree-leaf-links" });
    for (const link of layout.leafLinks) {
      const line = createSvgElement("line");
      setSvgAttributes(line, {
        class: "fv-tree-leaf-link",
        x1: link.x1,
        y1: link.y1,
        x2: link.x2,
        y2: link.y2,
        stroke: palette.c2,
        "stroke-width": 1.8,
        "stroke-dasharray": "5 3",
        "marker-end": `url(#${leafMarkerId})`,
        "data-from": link.fromId,
        "data-to": link.toId,
      });
      leafGroup.append(line);
    }
    svg.append(leafGroup);
  }

  // 3. Nodes layer
  const nodesGroup = createSvgElement("g");
  setSvgAttributes(nodesGroup, { class: "fv-tree-nodes" });
  const nodeRefs = new Map<string, TreeNodeDomRef>();

  for (const node of layout.nodes) {
    const g = createSvgElement("g");
    setSvgAttributes(g, {
      class: `fv-tree-node fv-tree-shape-${node.shape}${node.isCollapsed ? " is-collapsed" : ""}`,
      "data-node-id": node.id,
      ...(node.data.arrayIndex !== undefined ? { "data-heap-index": node.data.arrayIndex } : {}),
    });

    // Pre-allocated step halo (toggled in-place via class & visibility)
    let haloEl: SVGCircleElement | SVGRectElement | null = null;
    if (!node.isNullLeaf) {
      if (node.shape === "circle") {
        const halo = createSvgElement("circle");
        setSvgAttributes(halo, {
          class: "fv-tree-halo",
          cx: node.x,
          cy: node.y,
          r: node.width / 2 + 6,
          fill: "none",
          stroke: palette.c4,
          "stroke-width": 2.5,
          opacity: 0,
          visibility: "hidden",
        });
        g.append(halo);
        haloEl = halo;
      } else {
        const halo = createSvgElement("rect");
        setSvgAttributes(halo, {
          class: "fv-tree-halo",
          x: node.x - node.width / 2 - 5,
          y: node.y - node.height / 2 - 5,
          width: node.width + 10,
          height: node.height + 10,
          rx: 12,
          fill: "none",
          stroke: palette.c4,
          "stroke-width": 2.5,
          opacity: 0,
          visibility: "hidden",
        });
        g.append(halo);
        haloEl = halo;
      }
    }

    let shapeEl: SVGCircleElement | SVGRectElement;
    let innerRingEl: SVGCircleElement | null = null;
    const dividerEls: SVGLineElement[] = [];
    const pointerDotEls: SVGCircleElement[] = [];
    let labelEl: SVGTextElement | null = null;
    const keyTextEls: SVGTextElement[] = [];

    if (node.shape === "circle") {
      const circle = createSvgElement("circle");
      setSvgAttributes(circle, {
        cx: node.x,
        cy: node.y,
        r: node.width / 2,
        fill: palette.panel,
        stroke: palette.c1,
        "stroke-width": 2,
      });
      g.append(circle);
      shapeEl = circle;

      if (node.data.isTerminal) {
        const innerRing = createSvgElement("circle");
        setSvgAttributes(innerRing, {
          cx: node.x,
          cy: node.y,
          r: node.width / 2 - 4,
          fill: "none",
          stroke: palette.c1,
          "stroke-width": 1.4,
        });
        g.append(innerRing);
        innerRingEl = innerRing;
      }

      const txt = createSvgElement("text");
      setSvgAttributes(txt, {
        x: node.x,
        y: node.y,
        fill: palette.text,
        "font-size": 13,
        "font-weight": 600,
        "font-family": palette.font,
        "text-anchor": "middle",
        "dominant-baseline": "central",
      });
      txt.textContent = node.data.label;
      g.append(txt);
      labelEl = txt;
    } else if (node.shape === "capsule") {
      const leftX = node.x - node.width / 2;
      const topY = node.y - node.height / 2;
      const rect = createSvgElement("rect");
      setSvgAttributes(rect, {
        x: leftX,
        y: topY,
        width: node.width,
        height: node.height,
        rx: 8,
        fill: palette.panel,
        stroke: palette.c1,
        "stroke-width": 2,
      });
      g.append(rect);
      shapeEl = rect;

      const keys = node.data.keys && node.data.keys.length > 0 ? node.data.keys : [node.data.label];
      const slotW = node.width / keys.length;

      if (node.slotDividers) {
        for (const dx of node.slotDividers) {
          const divLine = createSvgElement("line");
          setSvgAttributes(divLine, {
            x1: dx,
            y1: topY + 2,
            x2: dx,
            y2: topY + node.height - 2,
            stroke: palette.c1,
            "stroke-width": 1.2,
            opacity: 0.65,
          });
          g.append(divLine);
          dividerEls.push(divLine);
        }
      }

      for (let k = 0; k < keys.length; k += 1) {
        const keyText = createSvgElement("text");
        setSvgAttributes(keyText, {
          x: Math.round((leftX + (k + 0.5) * slotW) * 100) / 100,
          y: node.y,
          fill: palette.text,
          "font-size": 12.5,
          "font-weight": 600,
          "font-family": palette.font,
          "text-anchor": "middle",
          "dominant-baseline": "central",
        });
        keyText.textContent = keys[k] ?? "";
        g.append(keyText);
        keyTextEls.push(keyText);
      }
      if (keyTextEls.length === 1 && (!node.data.keys || node.data.keys.length === 0)) {
        labelEl = keyTextEls[0] ?? null;
      }

      if (node.degree > 0 && node.pointerAnchors) {
        for (const ax of node.pointerAnchors) {
          const dot = createSvgElement("circle");
          setSvgAttributes(dot, {
            cx: ax,
            cy: topY + node.height,
            r: 2.6,
            fill: palette.c1,
          });
          g.append(dot);
          pointerDotEls.push(dot);
        }
      }
    } else if (node.shape === "segment") {
      const leftX = node.x - node.width / 2;
      const topY = node.y - node.height / 2;
      const rect = createSvgElement("rect");
      setSvgAttributes(rect, {
        x: leftX,
        y: topY,
        width: node.width,
        height: node.height,
        rx: 9,
        fill: palette.panel,
        stroke: palette.c1,
        "stroke-width": 2,
      });
      g.append(rect);
      shapeEl = rect;

      if (node.data.range !== undefined) {
        const pillW = Math.min(node.width - 8, 52);
        const rangePill = createSvgElement("rect");
        setSvgAttributes(rangePill, {
          x: node.x - pillW / 2,
          y: topY - 9,
          width: pillW,
          height: 16,
          rx: 8,
          fill: palette.accent,
        });
        g.append(rangePill);

        const rangeText = createSvgElement("text");
        setSvgAttributes(rangeText, {
          class: "fv-tree-range-label",
          x: node.x,
          y: topY - 1,
          fill: "#ffffff",
          "font-size": 9.5,
          "font-weight": 700,
          "font-family": "monospace",
          "text-anchor": "middle",
          "dominant-baseline": "central",
        });
        rangeText.textContent = `[${node.data.range[0]},${node.data.range[1]}]`;
        g.append(rangeText);
      }

      const valText = createSvgElement("text");
      setSvgAttributes(valText, {
        x: node.x,
        y: node.y + 4,
        fill: palette.text,
        "font-size": 14,
        "font-weight": 700,
        "font-family": palette.font,
        "text-anchor": "middle",
        "dominant-baseline": "central",
      });
      valText.textContent = node.data.label;
      g.append(valText);
      labelEl = valText;

      if (node.data.lazy !== undefined) {
        const lazyText = `lazy:${node.data.lazy}`;
        const lw = Math.max(42, lazyText.length * 6.2 + 8);
        const lazyPill = createSvgElement("rect");
        setSvgAttributes(lazyPill, {
          class: "fv-tree-lazy-badge",
          x: leftX + node.width - lw + 8,
          y: topY + node.height - 9,
          width: lw,
          height: 15,
          rx: 7,
          fill: palette.c4,
        });
        g.append(lazyPill);

        const lazyEl = createSvgElement("text");
        setSvgAttributes(lazyEl, {
          x: leftX + node.width - lw / 2 + 8,
          y: topY + node.height - 1.5,
          fill: "#ffffff",
          "font-size": 9,
          "font-weight": 700,
          "font-family": "monospace",
          "text-anchor": "middle",
          "dominant-baseline": "central",
        });
        lazyEl.textContent = lazyText;
        g.append(lazyEl);
      }
    } else {
      const rect = createSvgElement("rect");
      setSvgAttributes(rect, {
        x: node.x - node.width / 2,
        y: node.y - node.height / 2,
        width: node.width,
        height: node.height,
        rx: node.isNullLeaf ? 4 : 10,
        fill: node.isNullLeaf ? palette.surface : palette.panel,
        stroke: node.isNullLeaf ? palette.border : palette.c1,
        "stroke-width": node.isNullLeaf ? 1.2 : 2,
      });
      g.append(rect);
      shapeEl = rect;

      const txt = createSvgElement("text");
      setSvgAttributes(txt, {
        x: node.x,
        y: node.y,
        fill: node.isNullLeaf ? palette.muted : palette.text,
        "font-size": node.isNullLeaf ? 9.5 : 12.5,
        "font-weight": 600,
        "font-family": node.isNullLeaf ? "monospace" : palette.font,
        "text-anchor": "middle",
        "dominant-baseline": "central",
      });
      txt.textContent = node.data.label;
      g.append(txt);
      labelEl = txt;
    }

    // Dynamic badge slot (top-right corner, supports static AVL/custom badges & per-step badge overrides)
    let badgeGroup: SVGGElement | null = null;
    let badgeRect: SVGRectElement | null = null;
    let badgeText: SVGTextElement | null = null;
    if (!node.isNullLeaf) {
      badgeGroup = createSvgElement("g");
      setSvgAttributes(badgeGroup, {
        class: "fv-tree-badge-group",
        visibility: "hidden",
      });
      const by = node.y - node.height / 2 - 7;
      badgeRect = createSvgElement("rect");
      setSvgAttributes(badgeRect, {
        class: "fv-tree-badge-slot",
        x: node.x + node.width / 2 - 6,
        y: by,
        width: 24,
        height: 15,
        rx: 7.5,
        fill: palette.c5,
      });
      badgeGroup.append(badgeRect);

      badgeText = createSvgElement("text");
      setSvgAttributes(badgeText, {
        x: node.x + node.width / 2 + 6,
        y: by + 7.5,
        fill: "#ffffff",
        "font-size": 9.5,
        "font-weight": 700,
        "font-family": "monospace",
        "text-anchor": "middle",
        "dominant-baseline": "central",
      });
      badgeGroup.append(badgeText);
      g.append(badgeGroup);
    }

    // Heap 0..n-1 index badge (top-left)
    let heapIdxCircle: SVGCircleElement | null = null;
    let heapIdxText: SVGTextElement | null = null;
    if (spec.kind === "heap" && node.data.arrayIndex !== undefined) {
      heapIdxCircle = createSvgElement("circle");
      setSvgAttributes(heapIdxCircle, {
        cx: node.x - node.width / 2 + 2,
        cy: node.y - node.height / 2 + 2,
        r: 8.5,
        fill: palette.panel,
        stroke: palette.border,
        "stroke-width": 1.2,
      });
      g.append(heapIdxCircle);

      heapIdxText = createSvgElement("text");
      setSvgAttributes(heapIdxText, {
        x: node.x - node.width / 2 + 2,
        y: node.y - node.height / 2 + 2,
        fill: palette.muted,
        "font-size": 9,
        "font-weight": 700,
        "font-family": "monospace",
        "text-anchor": "middle",
        "dominant-baseline": "central",
      });
      heapIdxText.textContent = String(node.data.arrayIndex);
      g.append(heapIdxText);
    }

    // Collapsed subtree indicator (+k)
    if (node.isCollapsed && node.hiddenDescendantCount > 0) {
      const collapseText = `+${node.hiddenDescendantCount}`;
      const cw = Math.max(24, collapseText.length * 7 + 8);
      const cy = node.y + node.height / 2 + 3;
      const cRect = createSvgElement("rect");
      setSvgAttributes(cRect, {
        class: "fv-tree-collapse-badge",
        x: node.x - cw / 2,
        y: cy,
        width: cw,
        height: 15,
        rx: 7.5,
        fill: palette.accent,
      });
      g.append(cRect);

      const cLabel = createSvgElement("text");
      setSvgAttributes(cLabel, {
        x: node.x,
        y: cy + 7.5,
        fill: "#ffffff",
        "font-size": 9.5,
        "font-weight": 700,
        "font-family": "monospace",
        "text-anchor": "middle",
        "dominant-baseline": "central",
      });
      cLabel.textContent = collapseText;
      g.append(cLabel);
    }

    nodesGroup.append(g);
    nodeRefs.set(node.id, {
      node,
      group: g,
      shapeEl,
      haloEl,
      innerRingEl,
      dividerEls,
      pointerDotEls,
      labelEl,
      keyTextEls,
      badgeGroup,
      badgeRect,
      badgeText,
      heapIdxCircle,
      heapIdxText,
    });
  }
  svg.append(nodesGroup);

  // 4. Heap Contiguous Array Dual View
  const heapCellRefs = new Map<number, HeapCellDomRef>();
  if (layout.heapCells.length > 0) {
    const heapGroup = createSvgElement("g");
    setSvgAttributes(heapGroup, { class: "fv-tree-heap-array" });

    const firstCell = layout.heapCells[0]!;
    const sectionLabel = createSvgElement("text");
    setSvgAttributes(sectionLabel, {
      x: layout.width / 2,
      y: firstCell.y - 10,
      fill: palette.muted,
      "font-size": 11,
      "font-weight": 600,
      "font-family": palette.font,
      "text-anchor": "middle",
    });
    sectionLabel.textContent = locale === "en"
      ? "Contiguous Array Representation [0..n-1]"
      : "底层连续数组表示 [0..n-1]";
    heapGroup.append(sectionLabel);

    for (const cell of layout.heapCells) {
      const cellG = createSvgElement("g");
      setSvgAttributes(cellG, {
        class: "fv-tree-heap-cell",
        "data-heap-index": cell.index,
        "data-node-id": cell.nodeId,
      });

      const rect = createSvgElement("rect");
      setSvgAttributes(rect, {
        x: cell.x,
        y: cell.y,
        width: cell.width,
        height: cell.height,
        rx: 5,
        fill: palette.panel,
        stroke: palette.border,
        "stroke-width": 1.5,
      });
      cellG.append(rect);

      const valEl = createSvgElement("text");
      setSvgAttributes(valEl, {
        x: cell.x + cell.width / 2,
        y: cell.y + cell.height / 2,
        fill: palette.text,
        "font-size": 13,
        "font-weight": 600,
        "font-family": palette.font,
        "text-anchor": "middle",
        "dominant-baseline": "central",
      });
      valEl.textContent = cell.label;
      cellG.append(valEl);

      const idxEl = createSvgElement("text");
      setSvgAttributes(idxEl, {
        x: cell.x + cell.width / 2,
        y: cell.y + cell.height + 14,
        fill: palette.muted,
        "font-size": 10.5,
        "font-weight": 500,
        "font-family": "monospace",
        "text-anchor": "middle",
        "dominant-baseline": "central",
      });
      idxEl.textContent = `[${cell.index}]`;
      cellG.append(idxEl);

      heapGroup.append(cellG);
      heapCellRefs.set(cell.index, { cell, group: cellG, rectEl: rect, idxEl });
    }
    svg.append(heapGroup);
  }

  return { svg, nodeRefs, edgeRefs, heapCellRefs };
}

export function updateTreeVisuals(options: {
  refs: TreeSvgRefs;
  layout: TreeLayoutResult;
  palette: SandboxPalette;
  step: TreeStepSpec | null;
  focusNodeId: string | null;
  focusHeapIndex: number | null;
}): void {
  const { refs, layout, palette, step, focusNodeId, focusHeapIndex } = options;

  const stepHighlightSet = new Set(step?.highlight ?? []);
  const stepVisitedSet = new Set(step?.visited ?? []);
  const stepEdgeSet = new Set((step?.edges ?? []).map(([u, v]) => `${u}->${v}`));

  const focusedNode = focusNodeId !== null ? (layout.nodeById.get(focusNodeId) ?? null) : null;
  const ancestorSet = new Set<string>(focusedNode?.ancestorIds ?? []);
  const ancestorEdges = new Set<string>();
  if (focusedNode !== null) {
    for (let i = 0; i < focusedNode.ancestorIds.length - 1; i += 1) {
      ancestorEdges.add(`${focusedNode.ancestorIds[i]}->${focusedNode.ancestorIds[i + 1]}`);
    }
  }

  let heapFocusIdx: number | null = focusHeapIndex;
  if (heapFocusIdx === null && focusedNode?.data.arrayIndex !== undefined) {
    heapFocusIdx = focusedNode.data.arrayIndex;
  }
  const heapParentIdx = heapFocusIdx !== null && heapFocusIdx > 0 ? Math.floor((heapFocusIdx - 1) / 2) : null;
  const heapLeftIdx = heapFocusIdx !== null ? 2 * heapFocusIdx + 1 : null;
  const heapRightIdx = heapFocusIdx !== null ? 2 * heapFocusIdx + 2 : null;

  // 1. Update edges in-place
  for (const [edgeKey, ref] of refs.edgeRefs.entries()) {
    const { edge, fromNode, toNode, lineEl, labelEl } = ref;
    const labelEdgeKey = fromNode && toNode ? `${fromNode.data.label}->${toNode.data.label}` : "";
    const isStepEdge = stepEdgeSet.has(edgeKey) || stepEdgeSet.has(labelEdgeKey);
    const isAncestorEdge = ancestorEdges.has(edgeKey);
    const isHeapRelationEdge = heapFocusIdx !== null
      && fromNode?.data.arrayIndex !== undefined
      && toNode?.data.arrayIndex !== undefined
      && (
        (fromNode.data.arrayIndex === heapParentIdx && toNode.data.arrayIndex === heapFocusIdx)
        || (fromNode.data.arrayIndex === heapFocusIdx
          && (toNode.data.arrayIndex === heapLeftIdx || toNode.data.arrayIndex === heapRightIdx))
      );

    const strokeColor = isStepEdge
      ? palette.c4
      : (isAncestorEdge || isHeapRelationEdge)
        ? palette.accent
        : edge.isNullEdge
          ? palette.muted
          : palette.border;
    const strokeWidth = isStepEdge || isAncestorEdge || isHeapRelationEdge
      ? 2.6
      : edge.isNullEdge
        ? 1.2
        : 1.8;

    lineEl.setAttribute(
      "class",
      `fv-tree-edge${isStepEdge ? " is-step-active" : ""}${isAncestorEdge ? " is-ancestor" : ""}`,
    );
    lineEl.setAttribute("stroke", strokeColor);
    lineEl.setAttribute("stroke-width", String(strokeWidth));

    if (labelEl !== null) {
      labelEl.setAttribute("fill", isAncestorEdge || isStepEdge ? palette.accent : palette.muted);
    }
  }

  // 2. Update nodes in-place
  for (const ref of refs.nodeRefs.values()) {
    const { node } = ref;
    const isStepActive = matchesStepTarget(node, stepHighlightSet);
    const isStepVisited = !isStepActive && matchesStepTarget(node, stepVisitedSet);
    const isAncestor = ancestorSet.has(node.id);
    const isFocused = focusNodeId === node.id || (heapFocusIdx !== null && node.data.arrayIndex === heapFocusIdx);

    let heapRole: "self" | "parent" | "child" | null = null;
    if (heapFocusIdx !== null && node.data.arrayIndex !== undefined) {
      if (node.data.arrayIndex === heapFocusIdx) heapRole = "self";
      else if (node.data.arrayIndex === heapParentIdx) heapRole = "parent";
      else if (node.data.arrayIndex === heapLeftIdx || node.data.arrayIndex === heapRightIdx) heapRole = "child";
    }

    const classList = [
      "fv-tree-node",
      `fv-tree-shape-${node.shape}`,
      isStepActive ? "is-step-active" : "",
      isStepVisited ? "is-step-visited" : "",
      isAncestor ? "is-ancestor" : "",
      isFocused ? "is-hovered" : "",
      heapRole !== null ? `is-heap-${heapRole}` : "",
      node.isCollapsed ? "is-collapsed" : "",
    ].filter(Boolean).join(" ");
    ref.group.setAttribute("class", classList);

    const resolvedCustom = resolveNodeColor(node.data.color, palette);
    let fill = resolvedCustom?.fill ?? palette.panel;
    let stroke = resolvedCustom?.stroke ?? palette.c1;
    let textFill = resolvedCustom?.text ?? palette.text;
    let strokeWidth = 2;

    if (node.isNullLeaf) {
      fill = palette.surface;
      stroke = palette.border;
      textFill = palette.muted;
      strokeWidth = 1.2;
    } else if (isStepActive) {
      stroke = palette.c4;
      strokeWidth = 3;
      if (resolvedCustom === null) {
        fill = palette.mode === "dark" ? "#422006" : "#fef3c7";
      }
    } else if (heapRole === "self") {
      stroke = palette.accent;
      strokeWidth = 3;
      fill = palette.mode === "dark" ? "#0c4a6e" : "#e0f2fe";
    } else if (heapRole === "parent") {
      stroke = palette.c5;
      strokeWidth = 2.6;
    } else if (heapRole === "child") {
      stroke = palette.c2;
      strokeWidth = 2.6;
    } else if (isStepVisited && resolvedCustom === null) {
      fill = palette.mode === "dark" ? "#064e3b" : "#d1fae5";
      stroke = palette.c2;
    } else if (isAncestor) {
      stroke = palette.accent;
      strokeWidth = 2.6;
    } else if (node.data.highlighted && resolvedCustom === null) {
      fill = palette.mode === "dark" ? "#0c4a6e" : "#e0f2fe";
      stroke = palette.accent;
      strokeWidth = 2.4;
    }

    if (ref.haloEl !== null) {
      ref.haloEl.setAttribute("class", isStepActive ? "fv-tree-halo fv-tree-active-halo" : "fv-tree-halo");
      ref.haloEl.setAttribute("stroke", palette.c4);
      ref.haloEl.setAttribute("opacity", isStepActive ? "0.65" : "0");
      ref.haloEl.setAttribute("visibility", isStepActive ? "visible" : "hidden");
    }

    ref.shapeEl.setAttribute("fill", fill);
    ref.shapeEl.setAttribute("stroke", stroke);
    ref.shapeEl.setAttribute("stroke-width", String(strokeWidth));

    if (ref.innerRingEl !== null) {
      ref.innerRingEl.setAttribute("stroke", stroke);
    }
    for (const divLine of ref.dividerEls) {
      divLine.setAttribute("stroke", stroke);
    }
    for (const dot of ref.pointerDotEls) {
      dot.setAttribute("fill", stroke);
    }

    const displayLabel = step?.values?.[node.id] ?? step?.values?.[node.data.label] ?? node.data.label;
    if (ref.labelEl !== null) {
      ref.labelEl.setAttribute("fill", textFill);
      if (ref.labelEl.textContent !== displayLabel) {
        ref.labelEl.textContent = displayLabel;
      }
    } else {
      for (const kt of ref.keyTextEls) {
        kt.setAttribute("fill", textFill);
      }
    }

    const displayBadge = step?.badges?.[node.id] ?? step?.badges?.[node.data.label] ?? node.data.badge;
    if (ref.badgeGroup !== null && ref.badgeRect !== null && ref.badgeText !== null) {
      if (displayBadge !== undefined && displayBadge.length > 0) {
        const bw = Math.max(24, displayBadge.length * 6.5 + 10);
        const bx = node.x + node.width / 2 - bw / 2 + 6;
        ref.badgeGroup.setAttribute("visibility", "visible");
        ref.badgeRect.setAttribute("class", "fv-tree-badge");
        ref.badgeRect.setAttribute("x", String(bx));
        ref.badgeRect.setAttribute("width", String(bw));
        ref.badgeText.setAttribute("x", String(bx + bw / 2));
        if (ref.badgeText.textContent !== displayBadge) {
          ref.badgeText.textContent = displayBadge;
        }
      } else {
        ref.badgeGroup.setAttribute("visibility", "hidden");
        ref.badgeRect.setAttribute("class", "fv-tree-badge-slot");
        if (ref.badgeText.textContent !== "") {
          ref.badgeText.textContent = "";
        }
      }
    }

    if (ref.heapIdxCircle !== null && ref.heapIdxText !== null) {
      ref.heapIdxCircle.setAttribute("fill", heapRole === "self" ? palette.accent : palette.panel);
      ref.heapIdxText.setAttribute("fill", heapRole === "self" ? "#ffffff" : palette.muted);
    }
  }

  // 3. Update heap array cells in-place
  for (const ref of refs.heapCellRefs.values()) {
    const { cell, group, rectEl, idxEl } = ref;
    let cellRole: "self" | "parent" | "child" | null = null;
    if (heapFocusIdx !== null) {
      if (cell.index === heapFocusIdx) cellRole = "self";
      else if (cell.index === heapParentIdx) cellRole = "parent";
      else if (cell.index === heapLeftIdx || cell.index === heapRightIdx) cellRole = "child";
    }
    const isStepCell = stepHighlightSet.has(cell.nodeId) || stepHighlightSet.has(cell.label);

    group.setAttribute(
      "class",
      `fv-tree-heap-cell${cellRole !== null ? ` is-heap-${cellRole}` : ""}${isStepCell ? " is-step-active" : ""}`,
    );

    let cFill = palette.panel;
    let cStroke = palette.border;
    let cStrokeW = 1.5;
    if (isStepCell) {
      cFill = palette.mode === "dark" ? "#422006" : "#fef3c7";
      cStroke = palette.c4;
      cStrokeW = 2.4;
    } else if (cellRole === "self") {
      cFill = palette.mode === "dark" ? "#0c4a6e" : "#e0f2fe";
      cStroke = palette.accent;
      cStrokeW = 2.4;
    } else if (cellRole === "parent") {
      cStroke = palette.c5;
      cStrokeW = 2.2;
    } else if (cellRole === "child") {
      cStroke = palette.c2;
      cStrokeW = 2.2;
    }

    rectEl.setAttribute("fill", cFill);
    rectEl.setAttribute("stroke", cStroke);
    rectEl.setAttribute("stroke-width", String(cStrokeW));
    idxEl.setAttribute("fill", cellRole === "self" ? palette.accent : palette.muted);
    idxEl.setAttribute("font-weight", cellRole === "self" ? "700" : "500");
  }
}
