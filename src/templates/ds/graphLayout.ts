import type { GraphEdgeSpec, GraphLayoutMode, GraphNodeSpec } from "./schema";

export interface PositionedGraphNode {
  id: string;
  label: string;
  x: number;
  y: number;
  radius: number;
  color?: string;
  start?: boolean;
  accept?: boolean;
}

export interface PositionedGraphEdge {
  id: string;
  from: string;
  to: string;
  label?: string;
  directed: boolean;
  isSelfLoop: boolean;
  /** SVG path "d" attribute. */
  pathD: string;
  /** Non-overlapping label coordinates. */
  labelX: number;
  labelY: number;
}

export interface GraphLayoutResult {
  nodes: PositionedGraphNode[];
  edges: PositionedGraphEdge[];
  width: number;
  height: number;
  algorithm: "manual" | "sugiyama" | "force";
  nodeById: Map<string, PositionedGraphNode>;
}

const NODE_RADIUS = 24;
const PADDING = 58;

/** Deterministic Mulberry32 PRNG for reproducible force-directed layouts. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashGraphSeed(nodes: readonly GraphNodeSpec[]): number {
  let h = 2166136261;
  for (const n of nodes) {
    for (let i = 0; i < n.id.length; i += 1) {
      h ^= n.id.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
  }
  return h >>> 0;
}

function hasCycleDirected(nodes: readonly GraphNodeSpec[], edges: readonly GraphEdgeSpec[]): boolean {
  const adj = new Map<string, string[]>();
  for (const n of nodes) adj.set(n.id, []);
  for (const e of edges) {
    if (e.from === e.to) return true;
    adj.get(e.from)?.push(e.to);
  }
  const color = new Map<string, number>(); // 0=unvisited, 1=visiting, 2=done
  const dfs = (u: string): boolean => {
    color.set(u, 1);
    for (const v of adj.get(u) ?? []) {
      const c = color.get(v) ?? 0;
      if (c === 1) return true;
      if (c === 0 && dfs(v)) return true;
    }
    color.set(u, 2);
    return false;
  };
  for (const n of nodes) {
    if ((color.get(n.id) ?? 0) === 0 && dfs(n.id)) return true;
  }
  return false;
}

/**
 * Sugiyama layered layout (left-to-right):
 * 1. Cycle breaking via DFS from start / source nodes
 * 2. Longest-path layering (pinning start state to layer 0)
 * 3. Forward/backward barycenter crossing minimization (6 sweeps)
 * 4. Coordinate assignment
 */
function layoutSugiyama(
  nodes: readonly GraphNodeSpec[],
  edges: readonly GraphEdgeSpec[],
  startId?: string,
): Map<string, { x: number; y: number }> {
  const adj = new Map<string, string[]>();
  const inDeg = new Map<string, number>();
  for (const n of nodes) {
    adj.set(n.id, []);
    inDeg.set(n.id, 0);
  }
  for (const e of edges) {
    if (e.from === e.to) continue;
    adj.get(e.from)?.push(e.to);
    inDeg.set(e.to, (inDeg.get(e.to) ?? 0) + 1);
  }

  // Step 1: Cycle breaking via DFS (reverse back-edges only for DAG layering)
  const visitState = new Map<string, number>();
  const dagOut = new Map<string, string[]>();
  const dagIn = new Map<string, string[]>();
  for (const n of nodes) {
    dagOut.set(n.id, []);
    dagIn.set(n.id, []);
  }

  const orderedRoots = [...nodes].sort((a, b) => {
    if (a.id === startId) return -1;
    if (b.id === startId) return 1;
    return (inDeg.get(a.id) ?? 0) - (inDeg.get(b.id) ?? 0);
  });

  const visitedEdgeSet = new Set<string>();
  const dfsBreak = (u: string): void => {
    visitState.set(u, 1);
    for (const v of adj.get(u) ?? []) {
      const key = `${u}->${v}`;
      if (visitedEdgeSet.has(key)) continue;
      visitedEdgeSet.add(key);
      const st = visitState.get(v) ?? 0;
      if (st === 1) {
        // Back edge -> reverse for layering
        dagOut.get(v)?.push(u);
        dagIn.get(u)?.push(v);
      } else {
        dagOut.get(u)?.push(v);
        dagIn.get(v)?.push(u);
        if (st === 0) dfsBreak(v);
      }
    }
    visitState.set(u, 2);
  };

  for (const root of orderedRoots) {
    if ((visitState.get(root.id) ?? 0) === 0) dfsBreak(root.id);
  }

  // Step 2: Longest-path layering via Kahn topological sort
  const remainingIn = new Map<string, number>();
  const layerOf = new Map<string, number>();
  for (const n of nodes) {
    remainingIn.set(n.id, (dagIn.get(n.id) ?? []).length);
    layerOf.set(n.id, 0);
  }
  const queue: string[] = [];
  for (const n of orderedRoots) {
    if ((remainingIn.get(n.id) ?? 0) === 0) queue.push(n.id);
  }
  while (queue.length > 0) {
    const u = queue.shift()!;
    const lu = layerOf.get(u) ?? 0;
    for (const v of dagOut.get(u) ?? []) {
      const nextLayer = Math.max(layerOf.get(v) ?? 0, lu + 1);
      layerOf.set(v, nextLayer);
      const rem = (remainingIn.get(v) ?? 1) - 1;
      remainingIn.set(v, rem);
      if (rem === 0) queue.push(v);
    }
  }

  if (startId !== undefined && layerOf.has(startId)) {
    layerOf.set(startId, 0);
  }

  // Group into layers
  let maxLayer = 0;
  for (const l of layerOf.values()) {
    if (l > maxLayer) maxLayer = l;
  }
  const layers: string[][] = Array.from({ length: maxLayer + 1 }, () => []);
  for (const n of nodes) {
    const l = layerOf.get(n.id) ?? 0;
    layers[l].push(n.id);
  }

  // Step 3: Barycenter crossing minimization (6 sweeps)
  const orderIndex = new Map<string, number>();
  const syncOrder = (): void => {
    for (const layer of layers) {
      for (let i = 0; i < layer.length; i += 1) {
        orderIndex.set(layer[i], i);
      }
    }
  };
  syncOrder();

  for (let sweep = 0; sweep < 6; sweep += 1) {
    // Forward pass (layer 1..maxLayer)
    for (let l = 1; l <= maxLayer; l += 1) {
      layers[l].sort((a, b) => {
        const predsA = (dagIn.get(a) ?? []).map((p) => orderIndex.get(p) ?? 0);
        const predsB = (dagIn.get(b) ?? []).map((p) => orderIndex.get(p) ?? 0);
        const avgA = predsA.length > 0 ? predsA.reduce((s, x) => s + x, 0) / predsA.length : (orderIndex.get(a) ?? 0);
        const avgB = predsB.length > 0 ? predsB.reduce((s, x) => s + x, 0) / predsB.length : (orderIndex.get(b) ?? 0);
        return avgA - avgB;
      });
      syncOrder();
    }
    // Backward pass (maxLayer-1..0)
    for (let l = maxLayer - 1; l >= 0; l -= 1) {
      layers[l].sort((a, b) => {
        const succsA = (dagOut.get(a) ?? []).map((s) => orderIndex.get(s) ?? 0);
        const succsB = (dagOut.get(b) ?? []).map((s) => orderIndex.get(s) ?? 0);
        const avgA = succsA.length > 0 ? succsA.reduce((s, x) => s + x, 0) / succsA.length : (orderIndex.get(a) ?? 0);
        const avgB = succsB.length > 0 ? succsB.reduce((s, x) => s + x, 0) / succsB.length : (orderIndex.get(b) ?? 0);
        return avgA - avgB;
      });
      syncOrder();
    }
  }

  // Step 4: Coordinate assignment (left-to-right layers, vertically centered)
  const layerGap = 136;
  const nodeGap = 96;
  const maxRows = Math.max(1, ...layers.map((l) => l.length));
  const totalH = (maxRows - 1) * nodeGap;
  const coords = new Map<string, { x: number; y: number }>();

  for (let l = 0; l <= maxLayer; l += 1) {
    const layer = layers[l];
    const layerH = (layer.length - 1) * nodeGap;
    const offsetY = (totalH - layerH) / 2;
    for (let i = 0; i < layer.length; i += 1) {
      coords.set(layer[i], {
        x: l * layerGap,
        y: offsetY + i * nodeGap,
      });
    }
  }
  return coords;
}

/**
 * Deterministic seeded Fruchterman-Reingold force-directed layout (120 iterations).
 */
function layoutForceDirected(
  nodes: readonly GraphNodeSpec[],
  edges: readonly GraphEdgeSpec[],
): Map<string, { x: number; y: number }> {
  const n = nodes.length;
  const rand = mulberry32(hashGraphSeed(nodes));
  const areaW = Math.max(360, Math.sqrt(n) * 160);
  const areaH = Math.max(260, Math.sqrt(n) * 130);
  const k = Math.sqrt((areaW * areaH) / Math.max(1, n)) * 0.85;

  const pos = nodes.map((_, i) => {
    const angle = (2 * Math.PI * i) / Math.max(1, n);
    const radius = Math.min(areaW, areaH) * 0.34;
    return {
      x: areaW / 2 + Math.cos(angle) * radius + (rand() - 0.5) * 18,
      y: areaH / 2 + Math.sin(angle) * radius + (rand() - 0.5) * 18,
    };
  });

  const idxById = new Map<string, number>();
  nodes.forEach((node, idx) => idxById.set(node.id, idx));

  const edgePairs: Array<[number, number]> = [];
  for (const e of edges) {
    if (e.from === e.to) continue;
    const u = idxById.get(e.from);
    const v = idxById.get(e.to);
    if (u !== undefined && v !== undefined) edgePairs.push([u, v]);
  }

  const iterations = 120;
  const initialTemp = Math.min(areaW, areaH) * 0.14;

  for (let iter = 0; iter < iterations; iter += 1) {
    const disp = Array.from({ length: n }, () => ({ x: 0, y: 0 }));

    // Repulsive forces between all pairs
    for (let i = 0; i < n; i += 1) {
      for (let j = i + 1; j < n; j += 1) {
        let dx = pos[i].x - pos[j].x;
        let dy = pos[i].y - pos[j].y;
        let dist = Math.hypot(dx, dy);
        if (dist < 0.01) {
          dx = (rand() - 0.5) * 2;
          dy = (rand() - 0.5) * 2;
          dist = Math.hypot(dx, dy) || 1;
        }
        const force = (k * k) / dist;
        const fx = (dx / dist) * force;
        const fy = (dy / dist) * force;
        disp[i].x += fx;
        disp[i].y += fy;
        disp[j].x -= fx;
        disp[j].y -= fy;
      }
    }

    // Attractive forces along edges
    for (const [u, v] of edgePairs) {
      const dx = pos[u].x - pos[v].x;
      const dy = pos[u].y - pos[v].y;
      const dist = Math.hypot(dx, dy) || 0.01;
      const force = (dist * dist) / k;
      const fx = (dx / dist) * force;
      const fy = (dy / dist) * force;
      disp[u].x -= fx;
      disp[u].y -= fy;
      disp[v].x += fx;
      disp[v].y += fy;
    }

    // Mild gravity toward center
    const cx = areaW / 2;
    const cy = areaH / 2;
    for (let i = 0; i < n; i += 1) {
      disp[i].x += (cx - pos[i].x) * 0.04;
      disp[i].y += (cy - pos[i].y) * 0.04;
    }

    // Apply clamped displacement with cooling schedule
    const temp = initialTemp * (1 - iter / iterations);
    for (let i = 0; i < n; i += 1) {
      const d = disp[i];
      const len = Math.hypot(d.x, d.y);
      if (len > 0) {
        const step = Math.min(len, temp);
        pos[i].x += (d.x / len) * step;
        pos[i].y += (d.y / len) * step;
      }
    }
  }

  // Final overlap-prevention pass
  const minDist = NODE_RADIUS * 3.1;
  for (let pass = 0; pass < 12; pass += 1) {
    for (let i = 0; i < n; i += 1) {
      for (let j = i + 1; j < n; j += 1) {
        const dx = pos[j].x - pos[i].x;
        const dy = pos[j].y - pos[i].y;
        const dist = Math.hypot(dx, dy) || 0.01;
        if (dist < minDist) {
          const push = (minDist - dist) * 0.5;
          const ux = dx / dist;
          const uy = dy / dist;
          pos[i].x -= ux * push;
          pos[i].y -= uy * push;
          pos[j].x += ux * push;
          pos[j].y += uy * push;
        }
      }
    }
  }

  const coords = new Map<string, { x: number; y: number }>();
  nodes.forEach((node, i) => {
    coords.set(node.id, { x: pos[i].x, y: pos[i].y });
  });
  return coords;
}

export function computeGraphEdgeGeometry(options: {
  edge: Pick<GraphEdgeSpec, "id" | "from" | "to" | "label" | "weight" | "directed">;
  u: PositionedGraphNode;
  v: PositionedGraphNode;
  siblingIdx: number;
  siblingCount: number;
  hasReverse: boolean;
  selfLoopIdx: number;
}): PositionedGraphEdge {
  const { edge, u, v, siblingIdx, siblingCount, hasReverse, selfLoopIdx } = options;
  if (edge.from === edge.to) {
    const r = u.radius;
    const spread = 12 + selfLoopIdx * 4;
    const loopH = 54 + selfLoopIdx * 18;
    const sx = u.x - spread;
    const sy = u.y - Math.sqrt(Math.max(1, r * r - spread * spread));
    const ex = u.x + spread;
    const ey = sy;
    const c1x = u.x - (34 + selfLoopIdx * 10);
    const c1y = u.y - r - loopH;
    const c2x = u.x + (34 + selfLoopIdx * 10);
    const c2y = u.y - r - loopH;
    return {
      id: edge.id,
      from: edge.from,
      to: edge.to,
      label: edge.label ?? edge.weight,
      directed: edge.directed,
      isSelfLoop: true,
      pathD: `M ${sx.toFixed(2)} ${sy.toFixed(2)} C ${c1x.toFixed(2)} ${c1y.toFixed(2)}, ${c2x.toFixed(2)} ${c2y.toFixed(2)}, ${ex.toFixed(2)} ${ey.toFixed(2)}`,
      labelX: Math.round(u.x * 100) / 100,
      labelY: Math.round((u.y - r - loopH * 0.78 - 8) * 100) / 100,
    };
  }

  const dx = v.x - u.x;
  const dy = v.y - u.y;
  const dist = Math.hypot(dx, dy) || 1;
  const ux = dx / dist;
  const uy = dy / dist;
  const px = -uy;
  const py = ux;

  let curveOffset = 0;
  if (siblingCount > 1 || hasReverse) {
    if (hasReverse && siblingCount === 2) {
      curveOffset = 28;
    } else {
      const centered = siblingIdx - (siblingCount - 1) / 2;
      curveOffset = centered * 28;
    }
  }

  if (Math.abs(curveOffset) < 0.5) {
    const x1 = u.x + ux * (u.radius + 1);
    const y1 = u.y + uy * (u.radius + 1);
    const x2 = v.x - ux * (v.radius + (edge.directed ? 5 : 1));
    const y2 = v.y - uy * (v.radius + (edge.directed ? 5 : 1));
    return {
      id: edge.id,
      from: edge.from,
      to: edge.to,
      label: edge.label ?? edge.weight,
      directed: edge.directed,
      isSelfLoop: false,
      pathD: `M ${x1.toFixed(2)} ${y1.toFixed(2)} L ${x2.toFixed(2)} ${y2.toFixed(2)}`,
      labelX: Math.round(((x1 + x2) / 2 + px * 14) * 100) / 100,
      labelY: Math.round(((y1 + y2) / 2 + py * 14) * 100) / 100,
    };
  }

  const mx = (u.x + v.x) / 2 + px * curveOffset;
  const my = (u.y + v.y) / 2 + py * curveOffset;
  const d1 = Math.hypot(mx - u.x, my - u.y) || 1;
  const d2 = Math.hypot(v.x - mx, v.y - my) || 1;
  const x1 = u.x + ((mx - u.x) / d1) * (u.radius + 1);
  const y1 = u.y + ((my - u.y) / d1) * (u.radius + 1);
  const x2 = v.x - ((v.x - mx) / d2) * (v.radius + (edge.directed ? 5 : 1));
  const y2 = v.y - ((v.y - my) / d2) * (v.radius + (edge.directed ? 5 : 1));
  const qx = 0.25 * x1 + 0.5 * mx + 0.25 * x2;
  const qy = 0.25 * y1 + 0.5 * my + 0.25 * y2;
  const sign = curveOffset >= 0 ? 1 : -1;
  return {
    id: edge.id,
    from: edge.from,
    to: edge.to,
    label: edge.label ?? edge.weight,
    directed: edge.directed,
    isSelfLoop: false,
    pathD: `M ${x1.toFixed(2)} ${y1.toFixed(2)} Q ${mx.toFixed(2)} ${my.toFixed(2)}, ${x2.toFixed(2)} ${y2.toFixed(2)}`,
    labelX: Math.round((qx + px * 12 * sign) * 100) / 100,
    labelY: Math.round((qy + py * 12 * sign) * 100) / 100,
  };
}

export function layoutGraph(options: {
  nodes: readonly GraphNodeSpec[];
  edges: readonly GraphEdgeSpec[];
  directed: boolean;
  isFsm?: boolean;
  startState?: string;
  mode?: GraphLayoutMode;
}): GraphLayoutResult {
  const { nodes, edges, directed, isFsm = false, startState, mode = "auto" } = options;

  const allManual = nodes.length > 0 && nodes.every((n) => n.x !== undefined && n.y !== undefined);

  let algorithm: "manual" | "sugiyama" | "force";
  let rawCoords: Map<string, { x: number; y: number }>;

  if (allManual) {
    algorithm = "manual";
    rawCoords = new Map(nodes.map((n) => [n.id, { x: n.x!, y: n.y! }]));
  } else if (mode === "sugiyama") {
    algorithm = "sugiyama";
    rawCoords = layoutSugiyama(nodes, edges, startState);
  } else if (mode === "force") {
    algorithm = "force";
    rawCoords = layoutForceDirected(nodes, edges);
  } else if (isFsm || (directed && !hasCycleDirected(nodes, edges))) {
    algorithm = "sugiyama";
    rawCoords = layoutSugiyama(nodes, edges, startState);
  } else {
    algorithm = "force";
    rawCoords = layoutForceDirected(nodes, edges);
  }

  // Normalize coordinates into positive viewBox with padding (extra top space for self-loops & left space for FSM entry arrow)
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const pt of rawCoords.values()) {
    if (pt.x < minX) minX = pt.x;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.y > maxY) maxY = pt.y;
  }
  if (!Number.isFinite(minX)) {
    minX = 0;
    maxX = 0;
    minY = 0;
    maxY = 0;
  }

  const selfLoopsByNode = new Map<string, number>();
  let maxSelfLoops = 0;
  for (const e of edges) {
    if (e.from === e.to) {
      const next = (selfLoopsByNode.get(e.from) ?? 0) + 1;
      selfLoopsByNode.set(e.from, next);
      if (next > maxSelfLoops) maxSelfLoops = next;
    }
  }
  const padLeft = isFsm ? PADDING + 38 : PADDING;
  const padTop = Math.max(
    isFsm ? PADDING + 14 : PADDING,
    maxSelfLoops > 0 ? PADDING + 38 + (maxSelfLoops - 1) * 18 : PADDING,
  );
  const padRight = PADDING + 18;
  const padBottom = PADDING + 18;

  const positionedNodes: PositionedGraphNode[] = [];
  const nodeById = new Map<string, PositionedGraphNode>();

  for (const n of nodes) {
    const raw = rawCoords.get(n.id) ?? { x: 0, y: 0 };
    const x = Math.round((raw.x - minX + padLeft) * 100) / 100;
    const y = Math.round((raw.y - minY + padTop) * 100) / 100;
    const radius = Math.max(NODE_RADIUS, Math.min(36, Math.ceil(n.label.length * 4.4 + 13)));
    const positioned: PositionedGraphNode = {
      id: n.id,
      label: n.label,
      x,
      y,
      radius,
      color: n.color,
      start: n.start,
      accept: n.accept,
    };
    positionedNodes.push(positioned);
    nodeById.set(positioned.id, positioned);
  }

  const width = Math.max(380, Math.ceil(maxX - minX + padLeft + padRight));
  const height = Math.max(220, Math.ceil(maxY - minY + padTop + padBottom));

  // Center graph horizontally if min width widened the canvas
  const contentSpanX = maxX - minX + padLeft + padRight;
  if (width > contentSpanX) {
    const dx = Math.round(((width - contentSpanX) / 2) * 100) / 100;
    for (const n of positionedNodes) {
      n.x = Math.round((n.x + dx) * 100) / 100;
    }
  }

  // Group edges between same pair to curve bidirectional / parallel edges cleanly
  const pairGroups = new Map<string, GraphEdgeSpec[]>();
  const dirSet = new Set<string>();
  for (const e of edges) {
    if (e.from === e.to) continue;
    dirSet.add(`${e.from}->${e.to}`);
    const canon = e.from < e.to ? `${e.from}|${e.to}` : `${e.to}|${e.from}`;
    const list = pairGroups.get(canon) ?? [];
    list.push(e);
    pairGroups.set(canon, list);
  }

  const selfLoopCount = new Map<string, number>();
  const positionedEdges: PositionedGraphEdge[] = [];

  for (const e of edges) {
    const u = nodeById.get(e.from);
    const v = nodeById.get(e.to);
    if (u === undefined || v === undefined) continue;

    if (e.from === e.to) {
      const selfLoopIdx = selfLoopCount.get(e.from) ?? 0;
      selfLoopCount.set(e.from, selfLoopIdx + 1);
      positionedEdges.push(computeGraphEdgeGeometry({
        edge: e, u, v, siblingIdx: 0, siblingCount: 1, hasReverse: false, selfLoopIdx,
      }));
      continue;
    }

    const canon = e.from < e.to ? `${e.from}|${e.to}` : `${e.to}|${e.from}`;
    const siblings = pairGroups.get(canon) ?? [e];
    const hasReverse = dirSet.has(`${e.to}->${e.from}`);
    positionedEdges.push(computeGraphEdgeGeometry({
      edge: e,
      u,
      v,
      siblingIdx: Math.max(0, siblings.indexOf(e)),
      siblingCount: siblings.length,
      hasReverse,
      selfLoopIdx: 0,
    }));
  }

  return {
    nodes: positionedNodes,
    edges: positionedEdges,
    width,
    height,
    algorithm,
    nodeById,
  };
}
