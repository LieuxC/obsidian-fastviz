import type { ResourceBag } from "../../core/runtime/resourceBag";
import type { SandboxPalette } from "../../render/styles";
import { appendSvg, createSvgElement, setSvgAttributes } from "../../render/svg/svgUtil";
import {
  computeGraphEdgeGeometry,
  type GraphLayoutResult,
  type PositionedGraphEdge,
  type PositionedGraphNode,
} from "./graphLayout";
import type { DsStepSpec, FsmDsSpec, GraphDsSpec } from "./schema";

let nextGraphUid = 1;

export interface GraphNodeDomRef {
  node: PositionedGraphNode;
  group: SVGGElement;
  haloEl: SVGCircleElement;
  outerEl: SVGCircleElement;
  innerRingEl: SVGCircleElement | null;
  labelEl: SVGTextElement;
}

export interface GraphEdgeDomRef {
  edge: PositionedGraphEdge;
  group: SVGGElement;
  pathEl: SVGPathElement;
  labelEl: SVGTextElement | null;
  siblingIdx: number;
  siblingCount: number;
  hasReverse: boolean;
  selfLoopIdx: number;
}

export interface GraphFsmSvgRefs {
  svg: SVGSVGElement;
  layout: GraphLayoutResult;
  uid: string;
  edgesGroup: SVGGElement;
  activeEdgesGroup: SVGGElement;
  startArrowEl: SVGLineElement | null;
  nodeRefs: Map<string, GraphNodeDomRef>;
  edgeRefs: GraphEdgeDomRef[];
}

export interface GraphFsmCallbacks {
  onHoverNode?: (node: PositionedGraphNode) => void;
  onLeaveNode?: () => void;
  onInspectNode?: (node: PositionedGraphNode) => void;
  clientToLogical?: (clientX: number, clientY: number) => { x: number; y: number } | null;
  resources?: ResourceBag;
}

export function buildGraphFsmSvg(options: {
  spec: GraphDsSpec | FsmDsSpec;
  layout: GraphLayoutResult;
  palette: SandboxPalette;
  ariaLabel: string;
  callbacks?: GraphFsmCallbacks;
}): GraphFsmSvgRefs {
  const { spec, layout, palette, ariaLabel, callbacks = {} } = options;
  const isFsm = spec.type === "fsm";
  const uid = `fv-g-${nextGraphUid++}`;

  const svg = createSvgElement("svg");
  setSvgAttributes(svg, {
    class: `fastviz-svg fv-ds-svg fv-ds-${spec.type}`,
    viewBox: `0 0 ${layout.width} ${layout.height}`,
    role: "img",
    "aria-label": ariaLabel,
    "font-family": palette.font,
  });

  const defs = appendSvg(svg, "defs");
  const addMarker = (id: string, fill: string): void => {
    const m = appendSvg(defs, "marker", { id, viewBox: "0 0 10 10", refX: 8.5, refY: 5, markerWidth: 6.5, markerHeight: 6.5, orient: "auto-start-reverse" });
    appendSvg(m, "path", { d: "M 0 1.5 L 8.5 5 L 0 8.5 z", fill });
  };
  addMarker(`${uid}-arrow`, palette.muted);
  addMarker(`${uid}-arrow-active`, palette.c4);
  addMarker(`${uid}-arrow-start`, palette.accent);

  let startArrowEl: SVGLineElement | null = null;
  if (isFsm) {
    const startNode = layout.nodeById.get(spec.startState);
    if (startNode !== undefined) {
      startArrowEl = appendSvg(svg, "line", {
        class: "fv-fsm-start-arrow", x1: startNode.x - startNode.radius - 32, y1: startNode.y, x2: startNode.x - startNode.radius - 4, y2: startNode.y,
        stroke: palette.accent, "stroke-width": 2.4, "marker-end": `url(#${uid}-arrow-start)`,
      });
    }
  }

  const edgesGroup = appendSvg(svg, "g", { class: "fv-ds-graph-edges" });
  const activeEdgesGroup = appendSvg(svg, "g", { class: "fv-ds-graph-active-edges" });
  const edgeRefs: GraphEdgeDomRef[] = [];

  const pairGroups = new Map<string, PositionedGraphEdge[]>();
  const dirSet = new Set<string>();
  const selfCounts = new Map<string, number>();
  for (const e of layout.edges) {
    if (e.isSelfLoop) continue;
    dirSet.add(`${e.from}->${e.to}`);
    const canon = e.from < e.to ? `${e.from}|${e.to}` : `${e.to}|${e.from}`;
    const list = pairGroups.get(canon) ?? [];
    list.push(e);
    pairGroups.set(canon, list);
  }

  for (const edge of layout.edges) {
    const edgeG = appendSvg(edgesGroup, "g");
    const path = appendSvg(edgeG, "path", {
      class: `fv-ds-graph-edge${edge.isSelfLoop ? " is-self-loop" : ""}`, d: edge.pathD, fill: "none", stroke: palette.muted,
      "stroke-width": 1.8, "stroke-linecap": "round", ...(edge.directed ? { "marker-end": `url(#${uid}-arrow)` } : {}), "data-from": edge.from, "data-to": edge.to,
    });
    const labelEl = edge.label
      ? appendSvg(edgeG, "text", {
        class: "fv-ds-edge-label", x: edge.labelX, y: edge.labelY, fill: palette.text, "font-size": 12, "font-weight": 600, "font-family": "monospace",
        "text-anchor": "middle", "dominant-baseline": "central", stroke: palette.surface, "stroke-width": 4, "paint-order": "stroke",
      }, edge.label)
      : null;

    let selfLoopIdx = 0;
    let siblingIdx = 0;
    let siblingCount = 1;
    let hasReverse = false;
    if (edge.isSelfLoop) {
      selfLoopIdx = selfCounts.get(edge.from) ?? 0;
      selfCounts.set(edge.from, selfLoopIdx + 1);
    } else {
      const canon = edge.from < edge.to ? `${edge.from}|${edge.to}` : `${edge.to}|${edge.from}`;
      const sibs = pairGroups.get(canon) ?? [edge];
      siblingIdx = Math.max(0, sibs.indexOf(edge));
      siblingCount = sibs.length;
      hasReverse = dirSet.has(`${edge.to}->${edge.from}`);
    }
    edgeRefs.push({ edge, group: edgeG, pathEl: path, labelEl, siblingIdx, siblingCount, hasReverse, selfLoopIdx });
  }

  const nodesGroup = appendSvg(svg, "g", { class: "fv-ds-graph-nodes" });
  const nodeRefs = new Map<string, GraphNodeDomRef>();
  for (const node of layout.nodes) {
    const isAccept = node.accept === true;
    const g = appendSvg(nodesGroup, "g", {
      class: ["fv-ds-graph-node", isAccept ? "is-accept" : "", node.start ? "is-start" : ""].filter(Boolean).join(" "),
      "data-node-id": node.id,
    });
    const haloEl = appendSvg(g, "circle", { class: "fv-ds-node-halo-slot", cx: node.x, cy: node.y, r: node.radius + 6, fill: "none", stroke: palette.c4, "stroke-width": 2.4, opacity: 0, visibility: "hidden" });
    const outerEl = appendSvg(g, "circle", { cx: node.x, cy: node.y, r: node.radius, fill: palette.panel, stroke: palette.c1, "stroke-width": 2 });
    const innerRingEl = isAccept ? appendSvg(g, "circle", { class: "fv-fsm-accept-ring", cx: node.x, cy: node.y, r: node.radius - 4.5, fill: "none", stroke: palette.c1, "stroke-width": 1.6 }) : null;

    const labelEl = createSvgElement("text");
    setSvgAttributes(labelEl, {
      x: node.x,
      y: node.y,
      fill: palette.text,
      "font-size": 13,
      "font-weight": 700,
      "font-family": palette.font,
      "text-anchor": "middle",
      "dominant-baseline": "central",
    });
    labelEl.textContent = node.label;
    g.append(labelEl);

    const syncConnectedEdges = (movedNode: PositionedGraphNode): void => {
      for (const ref of edgeRefs) {
        if (ref.edge.from !== movedNode.id && ref.edge.to !== movedNode.id) continue;
        const u = layout.nodeById.get(ref.edge.from);
        const v = layout.nodeById.get(ref.edge.to);
        if (u === undefined || v === undefined) continue;
        const nextGeom = computeGraphEdgeGeometry({
          edge: ref.edge,
          u,
          v,
          siblingIdx: ref.siblingIdx,
          siblingCount: ref.siblingCount,
          hasReverse: ref.hasReverse,
          selfLoopIdx: ref.selfLoopIdx,
        });
        ref.edge.pathD = nextGeom.pathD;
        ref.edge.labelX = nextGeom.labelX;
        ref.edge.labelY = nextGeom.labelY;
        ref.pathEl.setAttribute("d", nextGeom.pathD);
        if (ref.labelEl !== null) {
          ref.labelEl.setAttribute("x", String(nextGeom.labelX));
          ref.labelEl.setAttribute("y", String(nextGeom.labelY));
        }
      }
      if (isFsm && startArrowEl !== null && movedNode.id === spec.startState) {
        setSvgAttributes(startArrowEl, {
          x1: movedNode.x - movedNode.radius - 32,
          y1: movedNode.y,
          x2: movedNode.x - movedNode.radius - 4,
          y2: movedNode.y,
        });
      }
    };

    let dragging = false;
    let dragMoved = false;
    let dragStartX = 0;
    let dragStartY = 0;
    let nodeStartX = node.x;
    let nodeStartY = node.y;

    const onPointerDown = (ev: Event): void => {
      const pe = ev as PointerEvent;
      if (pe.button !== undefined && pe.button !== 0) return;
      pe.stopPropagation();
      const pt = callbacks.clientToLogical?.(pe.clientX, pe.clientY) ?? { x: pe.clientX, y: pe.clientY };
      dragging = true;
      dragMoved = false;
      dragStartX = pt.x;
      dragStartY = pt.y;
      nodeStartX = node.x;
      nodeStartY = node.y;
      try {
        (g as unknown as { setPointerCapture?: (id: number) => void }).setPointerCapture?.(pe.pointerId ?? 1);
      } catch {
        // ignore unsupported capture
      }
    };
    const onPointerMove = (ev: Event): void => {
      if (!dragging) return;
      const pe = ev as PointerEvent;
      pe.stopPropagation();
      const pt = callbacks.clientToLogical?.(pe.clientX, pe.clientY) ?? { x: pe.clientX, y: pe.clientY };
      const dx = pt.x - dragStartX;
      const dy = pt.y - dragStartY;
      if (!dragMoved && Math.hypot(dx, dy) < 3) return;
      dragMoved = true;
      node.x = Math.round((nodeStartX + dx) * 100) / 100;
      node.y = Math.round((nodeStartY + dy) * 100) / 100;
      haloEl.setAttribute("cx", String(node.x));
      haloEl.setAttribute("cy", String(node.y));
      outerEl.setAttribute("cx", String(node.x));
      outerEl.setAttribute("cy", String(node.y));
      if (innerRingEl !== null) {
        innerRingEl.setAttribute("cx", String(node.x));
        innerRingEl.setAttribute("cy", String(node.y));
      }
      labelEl.setAttribute("x", String(node.x));
      labelEl.setAttribute("y", String(node.y));
      syncConnectedEdges(node);
    };
    const onPointerUp = (ev: Event): void => {
      if (!dragging) return;
      const pe = ev as PointerEvent;
      dragging = false;
      try {
        (g as unknown as { releasePointerCapture?: (id: number) => void }).releasePointerCapture?.(pe.pointerId ?? 1);
      } catch {
        // ignore
      }
    };

    const onEnter = (): void => {
      callbacks.onHoverNode?.(node);
    };
    const onLeave = (): void => {
      callbacks.onLeaveNode?.();
    };
    const onClick = (ev: Event): void => {
      ev.stopPropagation();
      if (dragMoved) {
        dragMoved = false;
        return;
      }
      if (callbacks.onInspectNode !== undefined) {
        callbacks.onInspectNode(node);
      } else {
        callbacks.onHoverNode?.(node);
      }
    };
    if (callbacks.resources !== undefined) {
      callbacks.resources.listen(g, "pointerdown", onPointerDown);
      callbacks.resources.listen(g, "pointermove", onPointerMove);
      callbacks.resources.listen(g, "pointerup", onPointerUp);
      callbacks.resources.listen(g, "pointercancel", onPointerUp);
      callbacks.resources.listen(g, "mouseenter", onEnter);
      callbacks.resources.listen(g, "mouseleave", onLeave);
      callbacks.resources.listen(g, "click", onClick);
    } else {
      g.addEventListener("pointerdown", onPointerDown);
      g.addEventListener("pointermove", onPointerMove);
      g.addEventListener("pointerup", onPointerUp);
      g.addEventListener("mouseenter", onEnter);
      g.addEventListener("mouseleave", onLeave);
      g.addEventListener("click", onClick);
    }

    nodeRefs.set(node.id, { node, group: g, haloEl, outerEl, innerRingEl, labelEl });
  }
  svg.append(nodesGroup);

  return {
    svg,
    layout,
    uid,
    edgesGroup,
    activeEdgesGroup,
    startArrowEl,
    nodeRefs,
    edgeRefs,
  };
}

export function updateGraphFsmVisuals(options: {
  refs: GraphFsmSvgRefs;
  spec: GraphDsSpec | FsmDsSpec;
  step: DsStepSpec | null;
  palette: SandboxPalette;
}): void {
  const { refs, spec, step, palette } = options;

  const activeNodes = new Set<string>(
    step?.highlight !== undefined
      ? step.highlight.map(String)
      : (spec.type === "graph" ? spec.highlight : [spec.startState]),
  );
  const visitedNodes = new Set<string>((step?.visited ?? []).map(String));
  const activeEdges = new Set<string>(
    (step?.edges !== undefined ? step.edges : (spec.type === "graph" ? spec.highlightEdges : []))
      .map(([u, v]) => `${u}->${v}`),
  );

  // 1. Update edges in-place (inactive in edgesGroup, active promoted to activeEdgesGroup with extra dash style)
  for (const ref of refs.edgeRefs) {
    const { edge, group, pathEl, labelEl } = ref;
    const isEdgeActive = activeEdges.has(`${edge.from}->${edge.to}`)
      || (!edge.directed && activeEdges.has(`${edge.to}->${edge.from}`));

    const targetParent = isEdgeActive ? refs.activeEdgesGroup : refs.edgesGroup;
    if (group.parentNode !== targetParent) {
      targetParent.append(group);
    }

    pathEl.setAttribute(
      "class",
      `fv-ds-graph-edge${isEdgeActive ? " is-active" : ""}${edge.isSelfLoop ? " is-self-loop" : ""}`,
    );
    pathEl.setAttribute("stroke", isEdgeActive ? palette.c4 : palette.muted);
    pathEl.setAttribute("stroke-width", isEdgeActive ? "2.8" : "1.8");
    if (isEdgeActive) {
      pathEl.setAttribute("stroke-dasharray", "8 3");
    } else {
      pathEl.removeAttribute("stroke-dasharray");
    }
    if (edge.directed) {
      pathEl.setAttribute(
        "marker-end",
        isEdgeActive ? `url(#${refs.uid}-arrow-active)` : `url(#${refs.uid}-arrow)`,
      );
    }

    if (labelEl !== null) {
      labelEl.setAttribute("fill", isEdgeActive ? palette.c4 : palette.text);
      labelEl.setAttribute("font-weight", isEdgeActive ? "700" : "600");
    }
  }

  // 2. Update nodes in-place
  for (const ref of refs.nodeRefs.values()) {
    const { node, group, haloEl, outerEl, innerRingEl } = ref;
    const isActive = activeNodes.has(node.id);
    const isVisited = !isActive && visitedNodes.has(node.id);
    const isAccept = node.accept === true;

    group.setAttribute(
      "class",
      [
        "fv-ds-graph-node",
        isActive ? "is-active" : "",
        isVisited ? "is-visited" : "",
        isAccept ? "is-accept" : "",
        node.start ? "is-start" : "",
      ].filter(Boolean).join(" "),
    );

    haloEl.setAttribute("class", isActive ? "fv-ds-node-halo" : "fv-ds-node-halo-slot");
    haloEl.setAttribute("stroke", palette.c4);
    haloEl.setAttribute("opacity", isActive ? "0.65" : "0");
    haloEl.setAttribute("visibility", isActive ? "visible" : "hidden");

    let fill = palette.panel;
    let stroke = palette.c1;
    if (isActive) {
      fill = palette.mode === "dark" ? "#422006" : "#fef3c7";
      stroke = palette.c4;
    } else if (isVisited) {
      fill = palette.mode === "dark" ? "#064e3b" : "#d1fae5";
      stroke = palette.c2;
    }

    outerEl.setAttribute("fill", fill);
    outerEl.setAttribute("stroke", stroke);
    outerEl.setAttribute("stroke-width", isActive ? "2.8" : "2");

    if (innerRingEl !== null) {
      innerRingEl.setAttribute("stroke", stroke);
    }
  }
}
