import type { TreeNodeData, TreeSpec } from "./schema";

export interface PositionedTreeNode {
  id: string;
  data: TreeNodeData;
  x: number;
  y: number;
  width: number;
  height: number;
  shape: "circle" | "pill" | "capsule" | "segment" | "nil";
  depth: number;
  degree: number;
  subtreeSize: number;
  parentId: string | null;
  ancestorIds: string[];
  side?: "left" | "right";
  isNullLeaf?: boolean;
  isCollapsed?: boolean;
  hiddenDescendantCount: number;
  /** B-Tree / B+Tree bottom pointer anchor x-coordinates (length = keys.length + 1). */
  pointerAnchors?: number[];
  /** B-Tree / B+Tree vertical divider x-coordinates inside the capsule. */
  slotDividers?: number[];
}

export interface PositionedTreeEdge {
  fromId: string;
  toId: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  label?: string;
  side?: "left" | "right";
  isNullEdge?: boolean;
}

export interface LeafChainLink {
  fromId: string;
  toId: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface HeapArrayCell {
  index: number;
  nodeId: string;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TreeLayoutResult {
  nodes: PositionedTreeNode[];
  edges: PositionedTreeEdge[];
  leafLinks: LeafChainLink[];
  heapCells: HeapArrayCell[];
  width: number;
  height: number;
  nodeById: Map<string, PositionedTreeNode>;
}

interface SubtreeBox {
  id: string;
  data: TreeNodeData;
  relX: number;
  width: number;
  height: number;
  shape: PositionedTreeNode["shape"];
  isNullLeaf: boolean;
  isCollapsed: boolean;
  hiddenDescendantCount: number;
  side?: "left" | "right";
  /** Relative left boundary at each depth relative to this node's x (index 0 = this node). */
  leftContour: number[];
  /** Relative right boundary at each depth relative to this node's x (index 0 = this node). */
  rightContour: number[];
  children: SubtreeBox[];
}

const NODE_MIN_CIRCLE_R = 21;
const LEVEL_HEIGHT = 76;
const SEGMENT_LEVEL_HEIGHT = 86;
const BTREE_LEVEL_HEIGHT = 84;
const SIBLING_GAP = 26;
const BINARY_MIN_HALF_SEP = 38;
const PADDING_X = 44;
const PADDING_Y = 38;

function countDescendants(node: TreeNodeData, isBinary: boolean): number {
  let count = 0;
  if (isBinary) {
    if (node.left !== undefined && node.left !== null) {
      count += 1 + countDescendants(node.left, true);
    }
    if (node.right !== undefined && node.right !== null) {
      count += 1 + countDescendants(node.right, true);
    }
  } else if (node.children !== undefined) {
    for (const child of node.children) {
      count += 1 + countDescendants(child, false);
    }
  }
  return count;
}

function measureWideUnits(text: string): number {
  let units = 0;
  for (const ch of text) {
    units += (ch.codePointAt(0) ?? 0) >= 0x2e80 ? 1.8 : 1;
  }
  return units;
}

function measureNode(
  node: TreeNodeData,
  spec: TreeSpec,
  isNullLeaf: boolean,
): { width: number; height: number; shape: PositionedTreeNode["shape"] } {
  if (isNullLeaf) {
    return { width: 30, height: 20, shape: "nil" };
  }

  if (spec.kind === "btree" || spec.kind === "bplustree" || (node.keys !== undefined && node.keys.length > 0)) {
    const keys = node.keys && node.keys.length > 0 ? node.keys : [node.label];
    const maxKeyUnits = Math.max(2, ...keys.map((k) => measureWideUnits(k)));
    const slotW = Math.max(32, Math.min(88, Math.ceil(maxKeyUnits * 8.4 + 18)));
    const width = Math.max(56, keys.length * slotW);
    return { width, height: 36, shape: "capsule" };
  }

  if (spec.kind === "segment" || node.range !== undefined) {
    const rangeStr = node.range ? `[${node.range[0]},${node.range[1]}]` : "";
    const textW = Math.max(measureWideUnits(node.label) * 8.8, rangeStr.length * 7.2) + 26;
    return { width: Math.max(68, Math.min(180, Math.ceil(textW))), height: 48, shape: "segment" };
  }

  const wideUnits = measureWideUnits(node.label);
  if (wideUnits <= 3) {
    return { width: NODE_MIN_CIRCLE_R * 2, height: NODE_MIN_CIRCLE_R * 2, shape: "circle" };
  }
  const pillW = Math.max(52, Math.min(240, Math.ceil(wideUnits * 8.4 + 26)));
  return { width: pillW, height: 38, shape: "pill" };
}

function minSeparationBetweenContours(
  leftRightContour: readonly number[],
  rightLeftContour: readonly number[],
  gap: number,
): number {
  const commonDepth = Math.min(leftRightContour.length, rightLeftContour.length);
  let required = 0;
  for (let d = 0; d < commonDepth; d += 1) {
    const needed = (leftRightContour[d] ?? 0) - (rightLeftContour[d] ?? 0) + gap;
    if (needed > required) required = needed;
  }
  return required;
}

function mergeContours(
  nodeHalfW: number,
  children: readonly SubtreeBox[],
): { leftContour: number[]; rightContour: number[] } {
  const leftContour: number[] = [-nodeHalfW];
  const rightContour: number[] = [nodeHalfW];

  for (const child of children) {
    for (let d = 0; d < child.leftContour.length; d += 1) {
      const l = child.relX + (child.leftContour[d] ?? 0);
      const r = child.relX + (child.rightContour[d] ?? 0);
      const depthIdx = d + 1;
      if (leftContour[depthIdx] === undefined || l < leftContour[depthIdx]) {
        leftContour[depthIdx] = l;
      }
      if (rightContour[depthIdx] === undefined || r > rightContour[depthIdx]) {
        rightContour[depthIdx] = r;
      }
    }
  }
  return { leftContour, rightContour };
}

function buildSubtreeBox(
  node: TreeNodeData,
  spec: TreeSpec,
  collapsedIds: ReadonlySet<string>,
  nilCounter: { count: number },
  side?: "left" | "right",
  isNullLeaf = false,
): SubtreeBox {
  const { width, height, shape } = measureNode(node, spec, isNullLeaf);
  const halfW = width / 2;
  const hiddenCount = isNullLeaf ? 0 : countDescendants(node, spec.isBinary);
  const isCollapsed = !isNullLeaf && collapsedIds.has(node.id) && hiddenCount > 0;

  if (isNullLeaf || isCollapsed) {
    return {
      id: node.id,
      data: node,
      relX: 0,
      width,
      height,
      shape,
      isNullLeaf,
      isCollapsed,
      hiddenDescendantCount: isCollapsed ? hiddenCount : 0,
      side,
      leftContour: [-halfW],
      rightContour: [halfW],
      children: [],
    };
  }

  if (spec.isBinary) {
    const rawLeft = node.left ?? null;
    const rawRight = node.right ?? null;
    const hasLeft = rawLeft !== null;
    const hasRight = rawRight !== null;

    let leftBox: SubtreeBox | null = null;
    let rightBox: SubtreeBox | null = null;

    if (hasLeft) {
      leftBox = buildSubtreeBox(rawLeft, spec, collapsedIds, nilCounter, "left", false);
    } else if (spec.showNullLeaves) {
      const nilNode: TreeNodeData = { id: `${node.id}__nilL_${nilCounter.count++}`, label: "NIL" };
      leftBox = buildSubtreeBox(nilNode, spec, collapsedIds, nilCounter, "left", true);
    }

    if (hasRight) {
      rightBox = buildSubtreeBox(rawRight, spec, collapsedIds, nilCounter, "right", false);
    } else if (spec.showNullLeaves) {
      const nilNode: TreeNodeData = { id: `${node.id}__nilR_${nilCounter.count++}`, label: "NIL" };
      rightBox = buildSubtreeBox(nilNode, spec, collapsedIds, nilCounter, "right", true);
    }

    if (leftBox !== null && rightBox !== null) {
      const minCenterDist = Math.max(
        BINARY_MIN_HALF_SEP * 2,
        minSeparationBetweenContours(leftBox.rightContour, rightBox.leftContour, SIBLING_GAP),
      );
      leftBox.relX = -minCenterDist / 2;
      rightBox.relX = minCenterDist / 2;
      const children = [leftBox, rightBox];
      const contours = mergeContours(halfW, children);
      return {
        id: node.id,
        data: node,
        relX: 0,
        width,
        height,
        shape,
        isNullLeaf: false,
        isCollapsed: false,
        hiddenDescendantCount: 0,
        side,
        leftContour: contours.leftContour,
        rightContour: contours.rightContour,
        children,
      };
    }

    if (leftBox !== null) {
      // Strict binary left offset: left child MUST sit strictly left of parent (leftBox.relX < 0)
      const leftOffset = Math.max(BINARY_MIN_HALF_SEP, leftBox.width * 0.5 + SIBLING_GAP * 0.5);
      leftBox.relX = -leftOffset;
      const children = [leftBox];
      const contours = mergeContours(halfW, children);
      return {
        id: node.id,
        data: node,
        relX: 0,
        width,
        height,
        shape,
        isNullLeaf: false,
        isCollapsed: false,
        hiddenDescendantCount: 0,
        side,
        leftContour: contours.leftContour,
        rightContour: contours.rightContour,
        children,
      };
    }

    if (rightBox !== null) {
      // Strict binary right offset: right child MUST sit strictly right of parent (rightBox.relX > 0)
      const rightOffset = Math.max(BINARY_MIN_HALF_SEP, rightBox.width * 0.5 + SIBLING_GAP * 0.5);
      rightBox.relX = rightOffset;
      const children = [rightBox];
      const contours = mergeContours(halfW, children);
      return {
        id: node.id,
        data: node,
        relX: 0,
        width,
        height,
        shape,
        isNullLeaf: false,
        isCollapsed: false,
        hiddenDescendantCount: 0,
        side,
        leftContour: contours.leftContour,
        rightContour: contours.rightContour,
        children,
      };
    }

    return {
      id: node.id,
      data: node,
      relX: 0,
      width,
      height,
      shape,
      isNullLeaf: false,
      isCollapsed: false,
      hiddenDescendantCount: 0,
      side,
      leftContour: [-halfW],
      rightContour: [halfW],
      children: [],
    };
  }

  // General N-ary / Trie / Segment / B-Tree / B+Tree contour layout
  const rawChildren = node.children ?? [];
  if (rawChildren.length === 0) {
    return {
      id: node.id,
      data: node,
      relX: 0,
      width,
      height,
      shape,
      isNullLeaf: false,
      isCollapsed: false,
      hiddenDescendantCount: 0,
      side,
      leftContour: [-halfW],
      rightContour: [halfW],
      children: [],
    };
  }

  const childBoxes = rawChildren.map((child) =>
    buildSubtreeBox(child, spec, collapsedIds, nilCounter, undefined, false),
  );

  // Place child 0 at x = 0, then pack each subsequent child against merged right contour
  childBoxes[0].relX = 0;
  let mergedRight = [...childBoxes[0].rightContour];

  const gap = shape === "capsule" ? 30 : SIBLING_GAP;
  for (let i = 1; i < childBoxes.length; i += 1) {
    const nextBox = childBoxes[i];
    const shift = minSeparationBetweenContours(mergedRight, nextBox.leftContour, gap);
    nextBox.relX = shift;
    for (let d = 0; d < nextBox.rightContour.length; d += 1) {
      const r = shift + (nextBox.rightContour[d] ?? 0);
      if (mergedRight[d] === undefined || r > mergedRight[d]) {
        mergedRight[d] = r;
      }
    }
  }

  // Center parent over first & last child
  const midX = ((childBoxes[0]?.relX ?? 0) + (childBoxes[childBoxes.length - 1]?.relX ?? 0)) / 2;
  for (const child of childBoxes) {
    child.relX -= midX;
  }

  const contours = mergeContours(halfW, childBoxes);
  return {
    id: node.id,
    data: node,
    relX: 0,
    width,
    height,
    shape,
    isNullLeaf: false,
    isCollapsed: false,
    hiddenDescendantCount: 0,
    side,
    leftContour: contours.leftContour,
    rightContour: contours.rightContour,
    children: childBoxes,
  };
}

export function layoutTree(
  spec: TreeSpec,
  collapsedIds: ReadonlySet<string> = new Set(),
): TreeLayoutResult {
  const nilCounter = { count: 0 };
  const rootBox = buildSubtreeBox(spec.root, spec, collapsedIds, nilCounter, undefined, false);

  const levelHeight = spec.kind === "segment"
    ? SEGMENT_LEVEL_HEIGHT
    : (spec.kind === "btree" || spec.kind === "bplustree")
      ? BTREE_LEVEL_HEIGHT
      : LEVEL_HEIGHT;

  const nodes: PositionedTreeNode[] = [];
  const edges: PositionedTreeEdge[] = [];
  const nodeById = new Map<string, PositionedTreeNode>();

  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = 0;

  const computeBoundsAndCollect = (
    box: SubtreeBox,
    absX: number,
    depth: number,
    parentId: string | null,
    ancestors: readonly string[],
  ): number => {
    const absY = depth * levelHeight;
    const halfW = box.width / 2;
    const halfH = box.height / 2;
    if (absX - halfW < minX) minX = absX - halfW;
    if (absX + halfW > maxX) maxX = absX + halfW;
    if (absY + halfH > maxY) maxY = absY + halfH;

    const myAncestors = [...ancestors, box.id];
    const positioned: PositionedTreeNode = {
      id: box.id,
      data: box.data,
      x: absX,
      y: absY,
      width: box.width,
      height: box.height,
      shape: box.shape,
      depth,
      degree: box.children.filter((c) => !c.isNullLeaf).length,
      subtreeSize: 1,
      parentId,
      ancestorIds: myAncestors,
      side: box.side,
      isNullLeaf: box.isNullLeaf || undefined,
      isCollapsed: box.isCollapsed || undefined,
      hiddenDescendantCount: box.hiddenDescendantCount,
    };

    nodes.push(positioned);
    nodeById.set(positioned.id, positioned);

    let subSize = box.isNullLeaf ? 0 : 1 + box.hiddenDescendantCount;
    for (const child of box.children) {
      subSize += computeBoundsAndCollect(
        child,
        absX + child.relX,
        depth + 1,
        box.id,
        myAncestors,
      );
    }
    positioned.subtreeSize = subSize;
    return subSize;
  };

  computeBoundsAndCollect(rootBox, 0, 0, null, []);

  // Shift all nodes into positive SVG coordinates with generous padding
  const topExtra = spec.kind === "segment" ? 18 : 10;
  const shiftX = PADDING_X - minX;
  const shiftY = PADDING_Y + topExtra + (rootBox.height / 2);

  for (const node of nodes) {
    node.x = Math.round((node.x + shiftX) * 100) / 100;
    node.y = Math.round((node.y + shiftY) * 100) / 100;

    if (node.shape === "capsule") {
      const keys = node.data.keys && node.data.keys.length > 0 ? node.data.keys : [node.data.label];
      const slotW = node.width / keys.length;
      const leftEdge = node.x - node.width / 2;
      const dividers: number[] = [];
      const anchors: number[] = [];
      for (let i = 0; i <= keys.length; i += 1) {
        const ax = Math.round((leftEdge + i * slotW) * 100) / 100;
        anchors.push(ax);
        if (i > 0 && i < keys.length) {
          dividers.push(ax);
        }
      }
      // Pull outer anchors slightly inward so pointers look seated neatly on the capsule corners
      if (anchors.length >= 2) {
        anchors[0] = Math.round((anchors[0] + 6) * 100) / 100;
        anchors[anchors.length - 1] = Math.round((anchors[anchors.length - 1] - 6) * 100) / 100;
      }
      node.slotDividers = dividers;
      node.pointerAnchors = anchors;
    }
  }

  // Build edges
  const emitEdges = (box: SubtreeBox): void => {
    const parent = nodeById.get(box.id);
    if (parent === undefined) return;
    const childCount = box.children.length;

    for (let i = 0; i < childCount; i += 1) {
      const childBox = box.children[i];
      const child = nodeById.get(childBox.id);
      if (child === undefined) continue;

      let x1 = parent.x;
      let y1 = parent.y + parent.height / 2;
      if (parent.shape === "capsule" && parent.pointerAnchors !== undefined && parent.pointerAnchors.length > 0) {
        const anchorIdx = Math.min(parent.pointerAnchors.length - 1, i);
        x1 = parent.pointerAnchors[anchorIdx] ?? parent.x;
        y1 = parent.y + parent.height / 2;
      } else if (parent.shape === "circle") {
        const dx = child.x - parent.x;
        const dy = child.y - parent.y;
        const dist = Math.hypot(dx, dy) || 1;
        const r = parent.width / 2;
        x1 = parent.x + (dx / dist) * r;
        y1 = parent.y + (dy / dist) * r;
      }

      let x2 = child.x;
      let y2 = child.y - child.height / 2;
      if (child.shape === "circle") {
        const dx = parent.x - child.x;
        const dy = parent.y - child.y;
        const dist = Math.hypot(dx, dy) || 1;
        const r = child.width / 2;
        x2 = child.x + (dx / dist) * r;
        y2 = child.y + (dy / dist) * r;
      }

      edges.push({
        fromId: parent.id,
        toId: child.id,
        x1: Math.round(x1 * 100) / 100,
        y1: Math.round(y1 * 100) / 100,
        x2: Math.round(x2 * 100) / 100,
        y2: Math.round(y2 * 100) / 100,
        label: child.data.edgeLabel,
        side: child.side,
        isNullEdge: child.isNullLeaf || undefined,
      });
      emitEdges(childBox);
    }
  };

  emitEdges(rootBox);

  // Leaf chain links (B+Tree)
  const leafLinks: LeafChainLink[] = [];
  if (spec.leafChain) {
    const visibleLeaves = nodes
      .filter((n) => !n.isNullLeaf && n.degree === 0)
      .sort((a, b) => a.x - b.x);
    for (let i = 0; i < visibleLeaves.length - 1; i += 1) {
      const a = visibleLeaves[i];
      const b = visibleLeaves[i + 1];
      // Only link leaves on the same depth (or all visible leaves if single-level)
      if (Math.abs(a.y - b.y) < 1) {
        leafLinks.push({
          fromId: a.id,
          toId: b.id,
          x1: Math.round((a.x + a.width / 2 + 2) * 100) / 100,
          y1: a.y,
          x2: Math.round((b.x - b.width / 2 - 4) * 100) / 100,
          y2: b.y,
        });
      }
    }
  }

  let totalWidth = Math.max(360, Math.ceil(maxX - minX + PADDING_X * 2));
  let totalHeight = Math.max(200, Math.ceil(maxY + shiftY + PADDING_Y));

  // Heap contiguous array band in the lower SVG region (0-based index [0..n-1])
  const heapCells: HeapArrayCell[] = [];
  if (spec.kind === "heap" && spec.heapItems.length > 0) {
    const maxItemUnits = Math.max(2, ...spec.heapItems.map((it) => measureWideUnits(it.label)));
    const cellW = Math.max(52, Math.min(84, Math.ceil(maxItemUnits * 8.4 + 20)));
    const cellH = 38;
    const arrayTotalW = spec.heapItems.length * cellW;
    totalWidth = Math.max(totalWidth, arrayTotalW + PADDING_X * 2);
    const startX = Math.round(((totalWidth - arrayTotalW) / 2) * 100) / 100;
    const arrayY = Math.round(totalHeight + 24);

    for (let i = 0; i < spec.heapItems.length; i += 1) {
      const item = spec.heapItems[i];
      heapCells.push({
        index: item.index,
        nodeId: item.nodeId,
        label: item.label,
        x: Math.round((startX + i * cellW) * 100) / 100,
        y: arrayY,
        width: cellW,
        height: cellH,
      });
    }
    totalHeight = arrayY + cellH + 46;
  }

  // Re-center tree horizontally if heap array widened the viewBox
  const treeSpan = maxX - minX;
  const treeExpectedWidth = treeSpan + PADDING_X * 2;
  if (totalWidth > treeExpectedWidth) {
    const extraShift = Math.round(((totalWidth - treeExpectedWidth) / 2) * 100) / 100;
    for (const n of nodes) {
      n.x = Math.round((n.x + extraShift) * 100) / 100;
      if (n.pointerAnchors) n.pointerAnchors = n.pointerAnchors.map((ax) => Math.round((ax + extraShift) * 100) / 100);
      if (n.slotDividers) n.slotDividers = n.slotDividers.map((dx) => Math.round((dx + extraShift) * 100) / 100);
    }
    for (const e of edges) {
      e.x1 = Math.round((e.x1 + extraShift) * 100) / 100;
      e.x2 = Math.round((e.x2 + extraShift) * 100) / 100;
    }
    for (const l of leafLinks) {
      l.x1 = Math.round((l.x1 + extraShift) * 100) / 100;
      l.x2 = Math.round((l.x2 + extraShift) * 100) / 100;
    }
  }

  return {
    nodes,
    edges,
    leafLinks,
    heapCells,
    width: totalWidth,
    height: totalHeight,
    nodeById,
  };
}
