import type { ResourceBag } from "../../core/runtime/resourceBag";
import type { SandboxPalette } from "../../render/styles";
import { createSvgElement, setSvgAttributes } from "../../render/svg/svgUtil";
import type { GraphLayoutResult, PositionedGraphEdge, PositionedGraphNode } from "./graphLayout";
import type { DsStepSpec, FsmDsSpec, GraphDsSpec } from "./schema";

let nextGraphUid = 1;

export interface GraphNodeDomRef {
  node: PositionedGraphNode;
  group: SVGGElement;
  haloEl: SVGCircleElement;
  outerEl: SVGCircleElement;
  innerRingEl: SVGCircleElement | null;
}

export interface GraphEdgeDomRef {
  edge: PositionedGraphEdge;
  pathEl: SVGPathElement;
  labelEl: SVGTextElement | null;
}

export interface GraphFsmSvgRefs {
  svg: SVGSVGElement;
  layout: GraphLayoutResult;
  uid: string;
  nodeRefs: Map<string, GraphNodeDomRef>;
  edgeRefs: GraphEdgeDomRef[];
  verdictGroup: SVGGElement | null;
  verdictPill: SVGRectElement | null;
  verdictText: SVGTextElement | null;
}

export interface GraphFsmCallbacks {
  onHoverNode?: (node: PositionedGraphNode) => void;
  onLeaveNode?: () => void;
  onInspectNode?: (node: PositionedGraphNode) => void;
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

  const defs = createSvgElement("defs");
  const addMarker = (id: string, fill: string): void => {
    const m = createSvgElement("marker");
    setSvgAttributes(m, {
      id,
      viewBox: "0 0 10 10",
      refX: 8.5,
      refY: 5,
      markerWidth: 6.5,
      markerHeight: 6.5,
      orient: "auto-start-reverse",
    });
    const p = createSvgElement("path");
    setSvgAttributes(p, { d: "M 0 1.5 L 8.5 5 L 0 8.5 z", fill });
    m.append(p);
    defs.append(m);
  };
  addMarker(`${uid}-arrow`, palette.muted);
  addMarker(`${uid}-arrow-active`, palette.c4);
  addMarker(`${uid}-arrow-start`, palette.accent);
  svg.append(defs);

  // FSM entry arrow pointing into startState
  if (isFsm) {
    const startNode = layout.nodeById.get(spec.startState);
    if (startNode !== undefined) {
      const entryArrow = createSvgElement("line");
      setSvgAttributes(entryArrow, {
        class: "fv-fsm-start-arrow",
        x1: startNode.x - startNode.radius - 32,
        y1: startNode.y,
        x2: startNode.x - startNode.radius - 4,
        y2: startNode.y,
        stroke: palette.accent,
        "stroke-width": 2.4,
        "marker-end": `url(#${uid}-arrow-start)`,
      });
      svg.append(entryArrow);
    }
  }

  // Edges layer
  const edgesGroup = createSvgElement("g");
  setSvgAttributes(edgesGroup, { class: "fv-ds-graph-edges" });
  const edgeRefs: GraphEdgeDomRef[] = [];

  for (const edge of layout.edges) {
    const path = createSvgElement("path");
    setSvgAttributes(path, {
      class: `fv-ds-graph-edge${edge.isSelfLoop ? " is-self-loop" : ""}`,
      d: edge.pathD,
      fill: "none",
      stroke: palette.muted,
      "stroke-width": 1.8,
      "stroke-linecap": "round",
      ...(edge.directed ? { "marker-end": `url(#${uid}-arrow)` } : {}),
      "data-from": edge.from,
      "data-to": edge.to,
    });
    edgesGroup.append(path);

    let labelEl: SVGTextElement | null = null;
    if (edge.label !== undefined && edge.label.length > 0) {
      const lbl = createSvgElement("text");
      setSvgAttributes(lbl, {
        class: "fv-ds-edge-label",
        x: edge.labelX,
        y: edge.labelY,
        fill: palette.text,
        "font-size": 12,
        "font-weight": 600,
        "font-family": "monospace",
        "text-anchor": "middle",
        "dominant-baseline": "central",
        stroke: palette.surface,
        "stroke-width": 4,
        "paint-order": "stroke",
      });
      lbl.textContent = edge.label;
      edgesGroup.append(lbl);
      labelEl = lbl;
    }

    edgeRefs.push({ edge, pathEl: path, labelEl });
  }
  svg.append(edgesGroup);

  // Nodes layer
  const nodesGroup = createSvgElement("g");
  setSvgAttributes(nodesGroup, { class: "fv-ds-graph-nodes" });
  const nodeRefs = new Map<string, GraphNodeDomRef>();

  for (const node of layout.nodes) {
    const isAccept = node.accept === true;

    const g = createSvgElement("g");
    setSvgAttributes(g, {
      class: [
        "fv-ds-graph-node",
        isAccept ? "is-accept" : "",
        node.start ? "is-start" : "",
      ].filter(Boolean).join(" "),
      "data-node-id": node.id,
    });

    // Pre-allocated active halo (toggled in-place without rebuilding DOM)
    const haloEl = createSvgElement("circle");
    setSvgAttributes(haloEl, {
      class: "fv-ds-node-halo-slot",
      cx: node.x,
      cy: node.y,
      r: node.radius + 6,
      fill: "none",
      stroke: palette.c4,
      "stroke-width": 2.4,
      opacity: 0,
      visibility: "hidden",
    });
    g.append(haloEl);

    const outerEl = createSvgElement("circle");
    setSvgAttributes(outerEl, {
      cx: node.x,
      cy: node.y,
      r: node.radius,
      fill: palette.panel,
      stroke: palette.c1,
      "stroke-width": 2,
    });
    g.append(outerEl);

    let innerRingEl: SVGCircleElement | null = null;
    if (isAccept) {
      const inner = createSvgElement("circle");
      setSvgAttributes(inner, {
        class: "fv-fsm-accept-ring",
        cx: node.x,
        cy: node.y,
        r: node.radius - 4.5,
        fill: "none",
        stroke: palette.c1,
        "stroke-width": 1.6,
      });
      g.append(inner);
      innerRingEl = inner;
    }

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

    const onEnter = (): void => {
      callbacks.onHoverNode?.(node);
    };
    const onLeave = (): void => {
      callbacks.onLeaveNode?.();
    };
    const onClick = (ev: Event): void => {
      ev.stopPropagation();
      if (callbacks.onInspectNode !== undefined) {
        callbacks.onInspectNode(node);
      } else {
        callbacks.onHoverNode?.(node);
      }
    };
    if (callbacks.resources !== undefined) {
      callbacks.resources.listen(g, "mouseenter", onEnter);
      callbacks.resources.listen(g, "mouseleave", onLeave);
      callbacks.resources.listen(g, "click", onClick);
    } else {
      g.addEventListener("mouseenter", onEnter);
      g.addEventListener("mouseleave", onLeave);
      g.addEventListener("click", onClick);
    }

    nodesGroup.append(g);
    nodeRefs.set(node.id, { node, group: g, haloEl, outerEl, innerRingEl });
  }
  svg.append(nodesGroup);

  // Pre-allocated FSM Verdict Badge (top-right corner, toggled in-place on final step)
  let verdictGroup: SVGGElement | null = null;
  let verdictPill: SVGRectElement | null = null;
  let verdictText: SVGTextElement | null = null;
  if (isFsm) {
    const bw = 92;
    const bh = 24;
    const bx = layout.width - bw - 14;
    const by = 12;

    verdictGroup = createSvgElement("g");
    setSvgAttributes(verdictGroup, {
      class: "fv-fsm-verdict-slot",
      visibility: "hidden",
    });

    verdictPill = createSvgElement("rect");
    setSvgAttributes(verdictPill, {
      x: bx,
      y: by,
      width: bw,
      height: bh,
      rx: 12,
      fill: "#10b981",
    });
    verdictGroup.append(verdictPill);

    verdictText = createSvgElement("text");
    setSvgAttributes(verdictText, {
      x: bx + bw / 2,
      y: by + bh / 2,
      fill: "#ffffff",
      "font-size": 11,
      "font-weight": 700,
      "font-family": "monospace",
      "text-anchor": "middle",
      "dominant-baseline": "central",
    });
    verdictGroup.append(verdictText);
    svg.append(verdictGroup);
  }

  return {
    svg,
    layout,
    uid,
    nodeRefs,
    edgeRefs,
    verdictGroup,
    verdictPill,
    verdictText,
  };
}

export function updateGraphFsmVisuals(options: {
  refs: GraphFsmSvgRefs;
  spec: GraphDsSpec | FsmDsSpec;
  step: DsStepSpec | null;
  palette: SandboxPalette;
}): void {
  const { refs, spec, step, palette } = options;
  const isFsm = spec.type === "fsm";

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

  // 1. Update edges in-place
  for (const ref of refs.edgeRefs) {
    const { edge, pathEl, labelEl } = ref;
    const isEdgeActive = activeEdges.has(`${edge.from}->${edge.to}`)
      || (!edge.directed && activeEdges.has(`${edge.to}->${edge.from}`));

    pathEl.setAttribute(
      "class",
      `fv-ds-graph-edge${isEdgeActive ? " is-active" : ""}${edge.isSelfLoop ? " is-self-loop" : ""}`,
    );
    pathEl.setAttribute("stroke", isEdgeActive ? palette.c4 : palette.muted);
    pathEl.setAttribute("stroke-width", isEdgeActive ? "2.8" : "1.8");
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

  // 3. Update FSM Verdict Badge in-place
  if (isFsm && refs.verdictGroup !== null && refs.verdictPill !== null && refs.verdictText !== null) {
    if (step !== null && (step.verdict === "accepted" || step.verdict === "rejected")) {
      const accepted = step.verdict === "accepted";
      refs.verdictGroup.setAttribute("class", `fv-fsm-verdict ${accepted ? "is-accepted" : "is-rejected"}`);
      refs.verdictGroup.setAttribute("data-verdict", step.verdict);
      refs.verdictGroup.setAttribute("visibility", "visible");
      refs.verdictPill.setAttribute("fill", accepted ? "#10b981" : "#f43f5e");
      refs.verdictText.textContent = accepted ? "ACCEPTED" : "REJECTED";
    } else {
      refs.verdictGroup.setAttribute("class", "fv-fsm-verdict-slot");
      refs.verdictGroup.removeAttribute("data-verdict");
      refs.verdictGroup.setAttribute("visibility", "hidden");
      refs.verdictText.textContent = "";
    }
  }
}
