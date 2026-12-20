import { FastVizError } from "../../core/errors";
import { PLOT_STYLES, type PlotStyle } from "../../core/types";
import type { TemplateLoadContext } from "../index";
import {
  isBinaryTreeKind,
  TRAVERSAL_ORDERS,
  TREE_KINDS,
  type TraversalOrder,
  type TreeKind,
  type TreeNodeData,
  type TreeSpec,
  type TreeStepSpec,
} from "./schema";

interface ParsedToken {
  label: string;
  keys?: string[];
  color?: string;
  badge?: string;
  range?: [number, number];
  lazy?: string;
  highlighted?: boolean;
  isTerminal?: boolean;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asOptionalString(value: unknown): string | undefined {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  return undefined;
}

function normalizeTreeKind(raw: string | null | undefined): TreeKind | null {
  if (raw === null || raw === undefined) return null;
  const cleaned = raw.trim().toLowerCase().replace(/[\s_-]+/g, "");
  switch (cleaned) {
    case "binary":
    case "tree":
      return "binary";
    case "bst":
    case "binarysearchtree":
      return "bst";
    case "avl":
    case "avltree":
      return "avl";
    case "rbtree":
    case "redblack":
    case "redblacktree":
      return "rbtree";
    case "nary":
    case "multiway":
    case "ast":
    case "general":
      return "nary";
    case "trie":
    case "prefix":
    case "prefixtree":
      return "trie";
    case "segment":
    case "segmenttree":
    case "segtree":
      return "segment";
    case "btree":
      return "btree";
    case "bplustree":
    case "bplus":
      return "bplustree";
    case "heap":
    case "minheap":
    case "maxheap":
    case "binaryheap":
      return "heap";
    default:
      return (TREE_KINDS as readonly string[]).includes(cleaned) ? (cleaned as TreeKind) : null;
  }
}

function normalizeStyle(raw: unknown): PlotStyle | undefined {
  if (typeof raw !== "string") return undefined;
  const lowered = raw.trim().toLowerCase();
  return (PLOT_STYLES as readonly string[]).includes(lowered) ? (lowered as PlotStyle) : undefined;
}

function normalizeTraverse(raw: unknown): TraversalOrder {
  if (typeof raw !== "string") return "none";
  const lowered = raw.trim().toLowerCase().replace(/[\s_-]+/g, "");
  if (lowered === "pre" || lowered === "preorder") return "preorder";
  if (lowered === "in" || lowered === "inorder") return "inorder";
  if (lowered === "post" || lowered === "postorder") return "postorder";
  if (lowered === "level" || lowered === "levelorder" || lowered === "bfs") return "levelorder";
  if ((TRAVERSAL_ORDERS as readonly string[]).includes(lowered)) {
    return lowered as TraversalOrder;
  }
  return "none";
}

function isNullToken(raw: unknown): boolean {
  if (raw === null || raw === undefined) return true;
  if (typeof raw === "string") {
    const t = raw.trim().toLowerCase();
    return t === "" || t === "null" || t === "nil" || t === "none" || t === "_" || t === "∅";
  }
  return false;
}

/**
 * Parses inline node token decorators:
 * - "10:B" / "5:R" -> Red-Black color
 * - "15(bf=+1)" -> badge
 * - "8[-1]" -> badge (or segment range "[0,3]" when kind === "segment")
 * - "12*" -> highlighted
 * - "[10 | 20 | 30]" -> multi-key B-Tree node
 */
export function parseNodeToken(raw: string, kindHint?: TreeKind | null): ParsedToken {
  let text = raw.trim();
  if (
    (text.startsWith("\"") && text.endsWith("\"") && text.length >= 2)
    || (text.startsWith("'") && text.endsWith("'") && text.length >= 2)
  ) {
    text = text.slice(1, -1).trim();
  }

  let highlighted = false;
  let isTerminal = false;
  let color: string | undefined;
  let badge: string | undefined;
  let range: [number, number] | undefined;
  let lazy: string | undefined;

  // Check B-Tree multi-key capsule shorthand: "[12 | 25 | 40]" with optional trailing "*"
  if (text.endsWith("*") && text.length > 1) {
    highlighted = true;
    text = text.slice(0, -1).trim();
  }

  if (text.startsWith("[") && text.endsWith("]") && text.includes("|")) {
    const inner = text.slice(1, -1);
    const keys = inner
      .split("|")
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    if (keys.length > 0) {
      return {
        label: keys.join(" | "),
        keys,
        highlighted: highlighted || undefined,
      };
    }
  }

  // Peel trailing decorators iteratively so any ordering works:
  // e.g. "15:R(bf=+1)*", "10(bf=0):B", "8[-1]*", "12[0,3](lazy=+2)"
  let changed = true;
  while (changed && text.length > 0) {
    changed = false;

    if (text.endsWith("*") && text.length > 1) {
      highlighted = true;
      text = text.slice(0, -1).trim();
      changed = true;
      continue;
    }

    if (text.endsWith("$") && kindHint === "trie" && text.length > 1) {
      isTerminal = true;
      text = text.slice(0, -1).trim();
      changed = true;
      continue;
    }

    const colorMatch = /:([RrBb]|red|black)$/i.exec(text);
    if (colorMatch !== null && colorMatch.index > 0) {
      const code = (colorMatch[1] ?? "").toLowerCase();
      color = code === "r" || code === "red" ? "red" : "black";
      text = text.slice(0, colorMatch.index).trim();
      changed = true;
      continue;
    }

    const parenMatch = /\(([^()]+)\)$/.exec(text);
    if (parenMatch !== null && parenMatch.index > 0) {
      const inner = (parenMatch[1] ?? "").trim();
      const lazyMatch = /^lazy\s*=\s*(.+)$/i.exec(inner);
      if (lazyMatch !== null && lazyMatch[1] !== undefined) {
        lazy = lazyMatch[1].trim();
      } else if (badge === undefined) {
        badge = inner;
      }
      text = text.slice(0, parenMatch.index).trim();
      changed = true;
      continue;
    }

    const bracketMatch = /\[([^[\]]+)\]$/.exec(text);
    if (bracketMatch !== null && bracketMatch.index > 0) {
      const inner = (bracketMatch[1] ?? "").trim();
      const rangeMatch = /^(-?\d+)\s*[,..:]+\s*(-?\d+)$/.exec(inner);
      if (rangeMatch !== null && kindHint === "segment") {
        range = [Number(rangeMatch[1]), Number(rangeMatch[2])];
      } else if (badge === undefined) {
        badge = inner;
      }
      text = text.slice(0, bracketMatch.index).trim();
      changed = true;
      continue;
    }
  }

  return {
    label: text.length > 0 ? text : raw.trim(),
    color,
    badge,
    range,
    lazy,
    highlighted: highlighted || undefined,
    isTerminal: isTerminal || undefined,
  };
}

/**
 * Splits a bracketed level-order list like "[10:B, 5:R, 15(bf=+1), null, 7*]"
 * without tripping on commas inside quotes, brackets, or parentheses.
 */
function splitArrayTokens(arrayText: string): string[] {
  const inner = arrayText.trim().slice(1, -1);
  const tokens: string[] = [];
  let current = "";
  let quote: string | null = null;
  let parenDepth = 0;
  let bracketDepth = 0;

  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i] ?? "";
    if (quote !== null) {
      current += ch;
      if (ch === quote && inner[i - 1] !== "\\") {
        quote = null;
      }
      continue;
    }
    if (ch === "\"" || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === "(") parenDepth += 1;
    else if (ch === ")" && parenDepth > 0) parenDepth -= 1;
    else if (ch === "[") bracketDepth += 1;
    else if (ch === "]" && bracketDepth > 0) bracketDepth -= 1;

    if (ch === "," && parenDepth === 0 && bracketDepth === 0) {
      tokens.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  if (current.trim().length > 0 || tokens.length > 0) {
    const last = current.trim();
    if (last.length > 0) tokens.push(last);
  }
  return tokens;
}

function buildBinaryFromLevelOrder(
  rawItems: readonly unknown[],
  kind: TreeKind,
): { root: TreeNodeData; heapItems: Array<{ index: number; nodeId: string; label: string }> } {
  if (rawItems.length === 0 || isNullToken(rawItems[0])) {
    throw new FastVizError("CONFIG_INVALID", "树节点数组不能为空，且根节点不能为 null。");
  }

  let seq = 0;
  const makeNode = (raw: unknown, arrayIndex?: number): TreeNodeData => {
    const id = kind === "heap" && arrayIndex !== undefined ? `h${arrayIndex}` : `n${seq}`;
    seq += 1;
    if (isPlainRecord(raw)) {
      return parseYamlNode(raw, () => `n${seq++}`, kind);
    }
    const parsed = parseNodeToken(String(raw), kind);
    return {
      id,
      label: parsed.label,
      keys: parsed.keys,
      color: parsed.color,
      badge: parsed.badge,
      range: parsed.range,
      lazy: parsed.lazy,
      highlighted: parsed.highlighted,
      isTerminal: parsed.isTerminal,
      arrayIndex,
      left: null,
      right: null,
    };
  };

  if (kind === "heap") {
    const nonNullValues = rawItems.filter((item) => !isNullToken(item));
    if (nonNullValues.length === 0) {
      throw new FastVizError("CONFIG_INVALID", "堆数组不能为空。");
    }
    const nodes: TreeNodeData[] = nonNullValues.map((item, idx) => makeNode(item, idx));
    for (let i = 0; i < nodes.length; i += 1) {
      const node = nodes[i];
      const leftIdx = 2 * i + 1;
      const rightIdx = 2 * i + 2;
      node.left = leftIdx < nodes.length ? (nodes[leftIdx] ?? null) : null;
      node.right = rightIdx < nodes.length ? (nodes[rightIdx] ?? null) : null;
    }
    const heapItems = nodes.map((node, idx) => ({
      index: idx,
      nodeId: node.id,
      label: node.label,
    }));
    return { root: nodes[0], heapItems };
  }

  // Standard LeetCode BFS level-order queue construction
  const root = makeNode(rawItems[0], 0);
  const queue: TreeNodeData[] = [root];
  let i = 1;
  while (queue.length > 0 && i < rawItems.length) {
    const current = queue.shift()!;
    if (i < rawItems.length) {
      const leftRaw = rawItems[i++];
      if (!isNullToken(leftRaw)) {
        const leftNode = makeNode(leftRaw);
        current.left = leftNode;
        queue.push(leftNode);
      }
    }
    if (i < rawItems.length) {
      const rightRaw = rawItems[i++];
      if (!isNullToken(rightRaw)) {
        const rightNode = makeNode(rightRaw);
        current.right = rightNode;
        queue.push(rightNode);
      }
    }
  }

  return { root, heapItems: [] };
}

function buildSegmentTreeFromValues(values: readonly unknown[]): TreeNodeData {
  const nums = values.map((v) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  });
  if (nums.length === 0) {
    throw new FastVizError("CONFIG_INVALID", "线段树 values 数组不能为空。");
  }
  let idSeq = 0;
  const build = (l: number, r: number): TreeNodeData => {
    const id = `seg_${idSeq++}`;
    if (l === r) {
      return {
        id,
        label: String(nums[l] ?? 0),
        range: [l, r],
      };
    }
    const mid = Math.floor((l + r) / 2);
    const left = build(l, mid);
    const right = build(mid + 1, r);
    const sum = Number(left.label) + Number(right.label);
    return {
      id,
      label: String(sum),
      range: [l, r],
      children: [left, right],
    };
  };
  return build(0, nums.length - 1);
}

function buildTrieFromWords(words: readonly string[]): TreeNodeData {
  let seq = 0;
  const root: TreeNodeData = {
    id: `t${seq++}`,
    label: "∅",
    children: [],
  };

  for (const rawWord of words) {
    const word = rawWord.trim();
    if (word.length === 0) continue;
    let curr = root;
    let prefix = "";
    for (let i = 0; i < word.length; i += 1) {
      const ch = word[i] ?? "";
      prefix += ch;
      curr.children = curr.children ?? [];
      let next = curr.children.find((child) => child.edgeLabel === ch);
      if (next === undefined) {
        next = {
          id: `t${seq++}`,
          label: prefix,
          edgeLabel: ch,
          children: [],
        };
        curr.children.push(next);
      }
      curr = next;
    }
    curr.isTerminal = true;
    curr.highlighted = true;
  }

  return root;
}

function parseIndentLevel(line: string): { indent: number; content: string } {
  let indent = 0;
  let i = 0;
  while (i < line.length) {
    const ch = line[i];
    if (ch === " ") {
      indent += 1;
      i += 1;
    } else if (ch === "\t") {
      indent += 2;
      i += 1;
    } else {
      break;
    }
  }
  let content = line.slice(i).trim();
  // Strip optional leading markdown list dash or plus (not "*" to avoid confusion)
  if (content.startsWith("- ") || content.startsWith("+ ")) {
    content = content.slice(2).trim();
  }
  return { indent, content };
}

function parseIndentedOutline(
  body: string,
  kindHint: TreeKind | null,
): { root: TreeNodeData; inferredKind: TreeKind } {
  const rawLines = body
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .filter((line) => {
      const trimmed = line.trim();
      return trimmed.length > 0 && !trimmed.startsWith("#") && !trimmed.startsWith("//");
    });

  if (rawLines.length === 0) {
    throw new FastVizError("CONFIG_INVALID", "树结构内容为空。");
  }

  let seq = 0;
  let hasEdgeLabel = false;
  let hasMultiKey = false;
  let maxChildren = 0;

  interface StackItem {
    indent: number;
    node: TreeNodeData;
  }

  const stack: StackItem[] = [];
  let root: TreeNodeData | null = null;

  for (const rawLine of rawLines) {
    const { indent, content } = parseIndentLevel(rawLine);
    if (content.length === 0) continue;

    // Detect "edgeLabel: nodeSpec" (requires colon followed by whitespace, e.g. "a: cat")
    let edgeLabel: string | undefined;
    let nodeTokenText = content;
    const edgeMatch = /^([^:]+?):\s+(.+)$/.exec(content);
    if (edgeMatch !== null && edgeMatch[1] !== undefined && edgeMatch[2] !== undefined) {
      edgeLabel = edgeMatch[1].trim();
      nodeTokenText = edgeMatch[2].trim();
      hasEdgeLabel = true;
    }

    const parsed = parseNodeToken(nodeTokenText, kindHint);
    if (parsed.keys !== undefined && parsed.keys.length > 0) {
      hasMultiKey = true;
    }

    const node: TreeNodeData = {
      id: `n${seq++}`,
      label: parsed.label,
      keys: parsed.keys,
      color: parsed.color,
      badge: parsed.badge,
      range: parsed.range,
      lazy: parsed.lazy,
      highlighted: parsed.highlighted,
      isTerminal: parsed.isTerminal,
      edgeLabel,
      children: [],
    };

    while (stack.length > 0 && stack[stack.length - 1].indent >= indent) {
      stack.pop();
    }

    if (stack.length === 0) {
      if (root === null) {
        root = node;
      } else {
        // Multiple top-level roots -> wrap in virtual root
        const virtualRoot: TreeNodeData = {
          id: `n${seq++}`,
          label: "root",
          children: [root, node],
        };
        root = virtualRoot;
        stack.push({ indent: -1, node: virtualRoot });
      }
    } else {
      const parent = stack[stack.length - 1].node;
      parent.children = parent.children ?? [];
      parent.children.push(node);
      if (parent.children.length > maxChildren) {
        maxChildren = parent.children.length;
      }
    }
    stack.push({ indent, node });
  }

  if (root === null) {
    throw new FastVizError("CONFIG_INVALID", "无法解析树大纲。");
  }

  let inferredKind: TreeKind = kindHint ?? "nary";
  if (kindHint === null) {
    if (hasMultiKey) inferredKind = "btree";
    else if (hasEdgeLabel) inferredKind = "trie";
    else if (maxChildren > 2) inferredKind = "nary";
    else inferredKind = "nary";
  }

  // If binary kind was explicitly requested via directive (e.g. @binary), convert children[0..1] to left/right
  if (isBinaryTreeKind(inferredKind)) {
    const convertBinary = (n: TreeNodeData): void => {
      const kids = n.children ?? [];
      if (kids.length > 0) {
        n.left = kids[0] ?? null;
        n.right = kids[1] ?? null;
        delete n.children;
        if (n.left !== null) convertBinary(n.left);
        if (n.right !== null) convertBinary(n.right);
      } else {
        n.left = null;
        n.right = null;
        delete n.children;
      }
    };
    convertBinary(root);
  }

  return { root, inferredKind };
}

function parseRange(raw: unknown): [number, number] | undefined {
  if (Array.isArray(raw) && raw.length === 2) {
    const a = Number(raw[0]);
    const b = Number(raw[1]);
    if (Number.isFinite(a) && Number.isFinite(b)) return [a, b];
  }
  return undefined;
}

function parseYamlNode(
  raw: unknown,
  nextId: () => string,
  kind: TreeKind,
): TreeNodeData {
  if (typeof raw === "string" || typeof raw === "number") {
    const parsed = parseNodeToken(String(raw), kind);
    return {
      id: nextId(),
      label: parsed.label,
      keys: parsed.keys,
      color: parsed.color,
      badge: parsed.badge,
      range: parsed.range,
      lazy: parsed.lazy,
      highlighted: parsed.highlighted,
      isTerminal: parsed.isTerminal,
    };
  }

  if (!isPlainRecord(raw)) {
    throw new FastVizError("CONFIG_INVALID", "树节点定义必须是对象、字符串或数字。");
  }

  const keys = Array.isArray(raw.keys)
    ? raw.keys.map((k) => String(k).trim()).filter((k) => k.length > 0)
    : undefined;

  const rawLabel = asOptionalString(raw.label ?? raw.value ?? raw.val ?? raw.name ?? raw.id);
  const parsedToken = rawLabel !== undefined ? parseNodeToken(rawLabel, kind) : null;

  const id = asOptionalString(raw.id) ?? nextId();
  const label = keys !== undefined && keys.length > 0
    ? keys.join(" | ")
    : (parsedToken?.label ?? id);

  const color = asOptionalString(raw.color) ?? parsedToken?.color;
  const badge = asOptionalString(raw.badge ?? raw.bf) ?? parsedToken?.badge;
  const range = parseRange(raw.range) ?? parsedToken?.range;
  const lazy = asOptionalString(raw.lazy) ?? parsedToken?.lazy;
  const edgeLabel = asOptionalString(raw.edgeLabel ?? raw.edge);
  const highlighted = raw.highlighted === true || raw.highlight === true || parsedToken?.highlighted === true;
  const isTerminal = raw.terminal === true || raw.isTerminal === true || parsedToken?.isTerminal === true;

  const node: TreeNodeData = {
    id,
    label,
    keys: keys ?? parsedToken?.keys,
    color,
    badge,
    range,
    lazy,
    edgeLabel,
    highlighted: highlighted || undefined,
    isTerminal: isTerminal || undefined,
  };

  if (isBinaryTreeKind(kind)) {
    if ("left" in raw || "right" in raw) {
      node.left = isNullToken(raw.left) ? null : parseYamlNode(raw.left, nextId, kind);
      node.right = isNullToken(raw.right) ? null : parseYamlNode(raw.right, nextId, kind);
    } else if (isUnknownArray(raw.children)) {
      const leftRaw = raw.children[0];
      const rightRaw = raw.children[1];
      node.left = isNullToken(leftRaw) ? null : parseYamlNode(leftRaw, nextId, kind);
      node.right = isNullToken(rightRaw) ? null : parseYamlNode(rightRaw, nextId, kind);
    } else {
      node.left = null;
      node.right = null;
    }
  } else if (Array.isArray(raw.children)) {
    node.children = raw.children
      .filter((child) => !isNullToken(child))
      .map((child) => parseYamlNode(child, nextId, kind));
  } else if ("left" in raw || "right" in raw) {
    const kids: TreeNodeData[] = [];
    if (!isNullToken(raw.left)) kids.push(parseYamlNode(raw.left, nextId, kind));
    if (!isNullToken(raw.right)) kids.push(parseYamlNode(raw.right, nextId, kind));
    if (kids.length > 0) node.children = kids;
  }

  return node;
}

function buildFromNodesAndEdges(
  rawNodes: readonly unknown[],
  rawEdges: readonly unknown[],
  kind: TreeKind,
): TreeNodeData {
  let seq = 0;
  const nextId = (): string => `n${seq++}`;
  const nodeMap = new Map<string, TreeNodeData>();
  const order: TreeNodeData[] = [];

  for (const rawNode of rawNodes) {
    if (isPlainRecord(rawNode)) {
      const node = parseYamlNode(rawNode, nextId, kind);
      nodeMap.set(node.id, node);
      order.push(node);
    } else if (!isNullToken(rawNode)) {
      const parsed = parseNodeToken(String(rawNode), kind);
      const id = parsed.label;
      const node: TreeNodeData = {
        id,
        label: parsed.label,
        keys: parsed.keys,
        color: parsed.color,
        badge: parsed.badge,
        range: parsed.range,
        lazy: parsed.lazy,
        highlighted: parsed.highlighted,
      };
      nodeMap.set(id, node);
      order.push(node);
    }
  }

  const hasParent = new Set<string>();
  const ensureNode = (id: string): TreeNodeData => {
    const existing = nodeMap.get(id);
    if (existing !== undefined) return existing;
    const created: TreeNodeData = { id, label: id };
    nodeMap.set(id, created);
    order.push(created);
    return created;
  };

  for (const rawEdge of rawEdges) {
    let fromId: string | undefined;
    let toId: string | undefined;
    let side: "left" | "right" | undefined;
    let edgeLabel: string | undefined;

    if (Array.isArray(rawEdge) && rawEdge.length >= 2) {
      fromId = asOptionalString(rawEdge[0]);
      toId = asOptionalString(rawEdge[1]);
      if (rawEdge[2] !== undefined) edgeLabel = asOptionalString(rawEdge[2]);
    } else if (isPlainRecord(rawEdge)) {
      fromId = asOptionalString(rawEdge.from ?? rawEdge.parent ?? rawEdge.source);
      toId = asOptionalString(rawEdge.to ?? rawEdge.child ?? rawEdge.target);
      const rawSide = asOptionalString(rawEdge.side);
      if (rawSide === "left" || rawSide === "right") side = rawSide;
      edgeLabel = asOptionalString(rawEdge.label);
    }

    if (fromId === undefined || toId === undefined) continue;
    const parent = ensureNode(fromId);
    const child = ensureNode(toId);
    if (edgeLabel !== undefined) child.edgeLabel = edgeLabel;
    hasParent.add(child.id);

    if (isBinaryTreeKind(kind)) {
      if (side === "left") {
        parent.left = child;
      } else if (side === "right") {
        parent.right = child;
      } else if (parent.left === undefined || parent.left === null) {
        parent.left = child;
      } else {
        parent.right = child;
      }
    } else {
      parent.children = parent.children ?? [];
      parent.children.push(child);
    }
  }

  if (order.length === 0) {
    throw new FastVizError("CONFIG_INVALID", "树 nodes 列表为空。");
  }
  const root = order.find((n) => !hasParent.has(n.id)) ?? order[0];
  return root;
}

function isUnknownArray(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

function parseSteps(rawSteps: unknown): TreeStepSpec[] {
  if (!isUnknownArray(rawSteps)) return [];
  const out: TreeStepSpec[] = [];
  for (let i = 0; i < rawSteps.length; i += 1) {
    const item = rawSteps[i];
    if (!isPlainRecord(item)) continue;
    const highlight = Array.isArray(item.highlight)
      ? item.highlight.map((x) => String(x))
      : undefined;
    const visited = Array.isArray(item.visited)
      ? item.visited.map((x) => String(x))
      : undefined;
    const edges: Array<[string, string]> | undefined = Array.isArray(item.edges)
      ? item.edges
          .filter((e): e is unknown[] => Array.isArray(e) && e.length >= 2)
          .map((e) => [String(e[0]), String(e[1])] as [string, string])
      : undefined;
    const badges: Record<string, string> | undefined = isPlainRecord(item.badges)
      ? Object.fromEntries(Object.entries(item.badges).map(([k, v]) => [k, String(v)]))
      : undefined;
    const values: Record<string, string> | undefined = isPlainRecord(item.values)
      ? Object.fromEntries(Object.entries(item.values).map(([k, v]) => [k, String(v)]))
      : undefined;
    const sequence = Array.isArray(item.sequence)
      ? item.sequence.map((x) => String(x))
      : undefined;

    out.push({
      id: asOptionalString(item.id) ?? `step-${i}`,
      title: asOptionalString(item.title),
      caption: asOptionalString(item.caption ?? item.note ?? item.description),
      highlight,
      visited,
      edges,
      badges,
      values,
      sequence,
    });
  }
  return out;
}

function collectHeapItemsFromBinary(root: TreeNodeData): Array<{ index: number; nodeId: string; label: string }> {
  const items: Array<{ index: number; nodeId: string; label: string }> = [];
  const queue: TreeNodeData[] = [root];
  let idx = 0;
  while (queue.length > 0) {
    const node = queue.shift()!;
    node.arrayIndex = idx;
    items.push({ index: idx, nodeId: node.id, label: node.label });
    idx += 1;
    if (node.left !== undefined && node.left !== null) queue.push(node.left);
    if (node.right !== undefined && node.right !== null) queue.push(node.right);
  }
  return items;
}

function detectKindFromYamlNode(raw: unknown): TreeKind | null {
  if (!isPlainRecord(raw)) return null;
  if (Array.isArray(raw.keys)) return "btree";
  if (Array.isArray(raw.range)) return "segment";
  if (Array.isArray(raw.children)) return "nary";
  return null;
}

function hasAnyRbColor(node: TreeNodeData): boolean {
  if (node.color === "red" || node.color === "black") return true;
  if (node.left && hasAnyRbColor(node.left)) return true;
  if (node.right && hasAnyRbColor(node.right)) return true;
  if (node.children) {
    for (const c of node.children) {
      if (hasAnyRbColor(c)) return true;
    }
  }
  return false;
}

export function parseTreeSpec(ctx: TemplateLoadContext): TreeSpec {
  const directiveKind = normalizeTreeKind(ctx.directive);
  const yaml = ctx.parsedYaml;

  // Case 1: L2 YAML object
  if (yaml !== null) {
    const explicitKind = normalizeTreeKind(asOptionalString(yaml.kind ?? yaml.type));
    let kind: TreeKind = explicitKind
      ?? directiveKind
      ?? (Array.isArray(yaml.words) ? "trie" : null)
      ?? (yaml.leafChain === true ? "bplustree" : null)
      ?? detectKindFromYamlNode(yaml.root)
      ?? "binary";

    let root: TreeNodeData;
    let heapItems: Array<{ index: number; nodeId: string; label: string }> = [];
    let seq = 0;
    const nextId = (): string => `n${seq++}`;

    if (yaml.root !== undefined) {
      root = parseYamlNode(yaml.root, nextId, kind);
      if (kind === "heap") {
        heapItems = collectHeapItemsFromBinary(root);
      }
    } else if (Array.isArray(yaml.nodes) && Array.isArray(yaml.edges)) {
      root = buildFromNodesAndEdges(yaml.nodes, yaml.edges, kind);
      if (kind === "heap") {
        heapItems = collectHeapItemsFromBinary(root);
      }
    } else if (Array.isArray(yaml.nodes)) {
      const built = buildBinaryFromLevelOrder(yaml.nodes, kind);
      root = built.root;
      heapItems = built.heapItems;
    } else if (Array.isArray(yaml.heap)) {
      kind = explicitKind ?? "heap";
      const built = buildBinaryFromLevelOrder(yaml.heap, "heap");
      root = built.root;
      heapItems = built.heapItems;
    } else if (Array.isArray(yaml.items) || Array.isArray(yaml.values)) {
      const list = (Array.isArray(yaml.items) ? yaml.items : yaml.values) as unknown[];
      if (kind === "segment") {
        root = buildSegmentTreeFromValues(list);
      } else {
        const built = buildBinaryFromLevelOrder(list, kind);
        root = built.root;
        heapItems = built.heapItems;
      }
    } else if (Array.isArray(yaml.words)) {
      kind = explicitKind ?? "trie";
      root = buildTrieFromWords(yaml.words.map((w) => String(w)));
    } else if (typeof yaml.tree === "string") {
      const sub = parseTreeText(yaml.tree, explicitKind ?? directiveKind);
      root = sub.root;
      kind = explicitKind ?? directiveKind ?? sub.kind;
      heapItems = sub.heapItems;
    } else {
      throw new FastVizError(
        "CONFIG_INVALID",
        "fv-tree YAML 配置需要提供 root、nodes、items/values、heap 或 words 字段。",
      );
    }

    if (explicitKind === null && directiveKind === null && kind === "binary" && hasAnyRbColor(root)) {
      kind = "rbtree";
    }

    const rawHeight = typeof yaml.height === "number" && Number.isFinite(yaml.height)
      ? Math.max(180, Math.min(1400, Math.round(yaml.height)))
      : undefined;

    return {
      kind,
      isBinary: isBinaryTreeKind(kind),
      title: asOptionalString(yaml.title) ?? null,
      subtitle: asOptionalString(yaml.subtitle) ?? null,
      style: normalizeStyle(yaml.style),
      height: rawHeight,
      root,
      heapItems,
      leafChain: typeof yaml.leafChain === "boolean" ? yaml.leafChain : kind === "bplustree",
      showNullLeaves: yaml.showNullLeaves === true,
      traverse: normalizeTraverse(yaml.traverse),
      steps: parseSteps(yaml.steps),
    };
  }

  // Case 2: L1 Shorthand (Level-order array or Indented outline)
  const parsedText = parseTreeText(ctx.bodySource, directiveKind);
  return {
    kind: parsedText.kind,
    isBinary: isBinaryTreeKind(parsedText.kind),
    title: null,
    subtitle: null,
    root: parsedText.root,
    heapItems: parsedText.heapItems,
    leafChain: parsedText.kind === "bplustree",
    showNullLeaves: false,
    traverse: "none",
    steps: [],
  };
}

function parseTreeText(
  bodySource: string,
  directiveKind: TreeKind | null,
): { root: TreeNodeData; kind: TreeKind; heapItems: Array<{ index: number; nodeId: string; label: string }> } {
  const trimmed = bodySource.trim();
  if (trimmed.length === 0) {
    throw new FastVizError("CONFIG_INVALID", "fv-tree 内容不能为空。");
  }

  // Collapse multi-line bracketed array like "[\n  10, 5, 15\n]"
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    const collapsed = trimmed.replace(/\s*\n\s*/g, " ");
    const tokens = splitArrayTokens(collapsed);
    let kind: TreeKind = directiveKind ?? "binary";
    if (kind === "segment") {
      return { root: buildSegmentTreeFromValues(tokens), kind, heapItems: [] };
    }
    const built = buildBinaryFromLevelOrder(tokens, kind);
    if (directiveKind === null && hasAnyRbColor(built.root)) {
      kind = "rbtree";
    }
    return { root: built.root, kind, heapItems: built.heapItems };
  }

  // Otherwise parse as indented outline
  const outline = parseIndentedOutline(trimmed, directiveKind);
  let kind = outline.inferredKind;
  if (directiveKind === null && kind === "binary" && hasAnyRbColor(outline.root)) {
    kind = "rbtree";
  }
  const heapItems = kind === "heap" ? collectHeapItemsFromBinary(outline.root) : [];
  return { root: outline.root, kind, heapItems };
}
