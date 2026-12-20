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
      if (kids.length > 2) {
        throw new FastVizError(
          "CONFIG_INVALID",
          `二叉树节点 “${n.label}” 最多只能有 2 个子节点，检测到第 3 个子节点 “${kids[2]?.label ?? ""}”；如需多叉树请使用 @tree + kind: nary。`,
        );
      }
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
      if (raw.children.length > 2) {
        throw new FastVizError(
          "CONFIG_INVALID",
          `二叉树节点 “${node.id}” 的 children 最多包含 2 项（左/右子节点），实际为 ${raw.children.length} 项；如需多叉树请使用 kind: nary。`,
        );
      }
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

interface ParsedTreeEdge {
  edgeIndex: number;
  fromId: string;
  toId: string;
  side?: "left" | "right";
  edgeLabel?: string;
}

const TREE_EDGE_LINE_RE = /^([^:\n]+?)\s*->\s*([^:\n]+?)(?:\s*:\s*(.*))?$/;

function parseTreeEdgeString(
  raw: string,
  edgeIndex: number,
): ParsedTreeEdge | null {
  const m = TREE_EDGE_LINE_RE.exec(raw.trim());
  if (m === null || m[1] === undefined || m[2] === undefined) return null;
  const fromId = m[1].trim();
  const toId = m[2].trim();
  if (fromId.length === 0 || toId.length === 0) return null;
  let side: "left" | "right" | undefined;
  let edgeLabel: string | undefined;
  const rawSuffix = m[3]?.trim();
  if (rawSuffix !== undefined && rawSuffix.length > 0) {
    const lowered = rawSuffix.toLowerCase();
    if (lowered === "left" || lowered === "l") {
      side = "left";
    } else if (lowered === "right" || lowered === "r") {
      side = "right";
    } else {
      edgeLabel = rawSuffix;
    }
  }
  return { edgeIndex, fromId, toId, side, edgeLabel };
}

function traceParentCycle(
  startId: string,
  parentOf: ReadonlyMap<string, { parentId: string; edgeIndex: number }>,
): string[] {
  const seenIndex = new Map<string, number>();
  const chain: string[] = [];
  let curr: string | undefined = startId;
  while (curr !== undefined) {
    const idx = seenIndex.get(curr);
    if (idx !== undefined) {
      // Reverse because we walked child -> parent; cycle in parent -> child order
      const loop = chain.slice(idx).reverse();
      loop.push(loop[0]);
      return loop;
    }
    seenIndex.set(curr, chain.length);
    chain.push(curr);
    curr = parentOf.get(curr)?.parentId;
  }
  return [startId];
}

function assertUniqueRootIds(root: TreeNodeData): void {
  const seen = new Set<string>();
  const stack: TreeNodeData[] = [root];
  while (stack.length > 0) {
    const node = stack.pop();
    if (node === undefined) continue;
    if (seen.has(node.id)) {
      throw new FastVizError("CONFIG_INVALID", `树节点 ID “${node.id}” 重复。`, { field: "root" });
    }
    seen.add(node.id);
    if (node.left !== undefined && node.left !== null) stack.push(node.left);
    if (node.right !== undefined && node.right !== null) stack.push(node.right);
    if (node.children !== undefined) {
      for (const child of node.children) stack.push(child);
    }
  }
}

function buildFromNodesAndEdges(
  rawNodes: readonly unknown[],
  rawEdges: readonly unknown[],
  kind: TreeKind,
  options: { allowImplicitNodes?: boolean } = {},
): TreeNodeData {
  const allowImplicitNodes = options.allowImplicitNodes === true || rawNodes.length === 0;
  let seq = 0;
  const nextId = (): string => `n${seq++}`;
  const nodeMap = new Map<string, TreeNodeData>();
  const order: TreeNodeData[] = [];

  // 1. Validate & collect declared nodes first (reject duplicate IDs before building)
  for (let i = 0; i < rawNodes.length; i += 1) {
    const rawNode = rawNodes[i];
    if (isNullToken(rawNode)) {
      throw new FastVizError("CONFIG_INVALID", `树节点 nodes[${i}] 不能为空。`, { field: `nodes[${i}]` });
    }
    let node: TreeNodeData;
    if (isPlainRecord(rawNode)) {
      node = parseYamlNode(rawNode, nextId, kind);
    } else {
      const parsed = parseNodeToken(String(rawNode), kind);
      const id = parsed.label;
      node = {
        id,
        label: parsed.label,
        keys: parsed.keys,
        color: parsed.color,
        badge: parsed.badge,
        range: parsed.range,
        lazy: parsed.lazy,
        highlighted: parsed.highlighted,
        ...(isBinaryTreeKind(kind) ? { left: null, right: null } : {}),
      };
    }
    if (nodeMap.has(node.id)) {
      throw new FastVizError(
        "CONFIG_INVALID",
        `树节点 ID “${node.id}” 重复（nodes[${i}]）；相同标签的节点请使用不同的 id。`,
        { field: `nodes[${i}]` },
      );
    }
    if (isBinaryTreeKind(kind)) {
      if (node.left === undefined) node.left = null;
      if (node.right === undefined) node.right = null;
    }
    nodeMap.set(node.id, node);
    order.push(node);
  }

  const ensureImplicitNode = (id: string): TreeNodeData => {
    const existing = nodeMap.get(id);
    if (existing !== undefined) return existing;
    const parsed = parseNodeToken(id, kind);
    const created: TreeNodeData = {
      id,
      label: parsed.label,
      keys: parsed.keys,
      color: parsed.color,
      badge: parsed.badge,
      range: parsed.range,
      lazy: parsed.lazy,
      highlighted: parsed.highlighted,
      ...(isBinaryTreeKind(kind) ? { left: null, right: null } : {}),
    };
    nodeMap.set(id, created);
    order.push(created);
    return created;
  };

  // 2. Parse and validate every edge before mutating tree pointers
  const parsedEdges: ParsedTreeEdge[] = [];
  for (let i = 0; i < rawEdges.length; i += 1) {
    const rawEdge = rawEdges[i];
    let parsedEdge: ParsedTreeEdge | null = null;

    if (typeof rawEdge === "string") {
      parsedEdge = parseTreeEdgeString(rawEdge, i);
    } else if (Array.isArray(rawEdge) && rawEdge.length >= 2) {
      const fromId = asOptionalString(rawEdge[0]);
      const toId = asOptionalString(rawEdge[1]);
      let edgeLabel: string | undefined;
      let side: "left" | "right" | undefined;
      if (rawEdge[2] !== undefined) {
        const third = asOptionalString(rawEdge[2]);
        if (third === "left" || third === "right") {
          side = third;
        } else {
          edgeLabel = third;
        }
      }
      if (rawEdge[3] !== undefined) {
        const fourth = asOptionalString(rawEdge[3]);
        if (fourth === "left" || fourth === "right") {
          side = fourth;
        } else if (fourth !== undefined) {
          throw new FastVizError("CONFIG_INVALID", `edges[${i}] 的槽位 side 只支持 left 或 right（收到“${fourth}”）。`, {
            field: `edges[${i}]`,
          });
        }
      }
      if (fromId !== undefined && toId !== undefined) {
        parsedEdge = { edgeIndex: i, fromId, toId, side, edgeLabel };
      }
    } else if (isPlainRecord(rawEdge)) {
      const fromId = asOptionalString(rawEdge.from ?? rawEdge.parent ?? rawEdge.source);
      const toId = asOptionalString(rawEdge.to ?? rawEdge.child ?? rawEdge.target);
      let side: "left" | "right" | undefined;
      if (rawEdge.side !== undefined) {
        const rawSide = asOptionalString(rawEdge.side)?.toLowerCase();
        if (rawSide === "left" || rawSide === "right") {
          side = rawSide;
        } else {
          throw new FastVizError("CONFIG_INVALID", `edges[${i}].side 只支持 left 或 right。`, {
            field: `edges[${i}].side`,
          });
        }
      }
      const edgeLabel = asOptionalString(rawEdge.label);
      if (fromId !== undefined && toId !== undefined) {
        parsedEdge = { edgeIndex: i, fromId, toId, side, edgeLabel };
      }
    }

    if (parsedEdge === null) {
      throw new FastVizError("CONFIG_INVALID", `树边 edges[${i}] 缺少有效的起点和终点节点。`, {
        field: `edges[${i}]`,
      });
    }

    if (!allowImplicitNodes) {
      if (!nodeMap.has(parsedEdge.fromId)) {
        throw new FastVizError(
          "CONFIG_INVALID",
          `树边 edges[${i}] 引用了未声明的父节点 “${parsedEdge.fromId}”。`,
          { field: `edges[${i}]` },
        );
      }
      if (!nodeMap.has(parsedEdge.toId)) {
        throw new FastVizError(
          "CONFIG_INVALID",
          `树边 edges[${i}] 引用了未声明的子节点 “${parsedEdge.toId}”。`,
          { field: `edges[${i}]` },
        );
      }
    } else {
      ensureImplicitNode(parsedEdge.fromId);
      ensureImplicitNode(parsedEdge.toId);
    }

    if (parsedEdge.fromId === parsedEdge.toId) {
      throw new FastVizError(
        "CONFIG_INVALID",
        `树不允许自环边：${parsedEdge.fromId} -> ${parsedEdge.toId}（edges[${i}]）。`,
        { field: `edges[${i}]` },
      );
    }

    parsedEdges.push(parsedEdge);
  }

  if (order.length === 0) {
    throw new FastVizError("CONFIG_INVALID", "树 nodes 列表为空。");
  }

  // 3. Check single-parent constraint and binary slot / max-children conflicts
  const parentOf = new Map<string, { parentId: string; edgeIndex: number }>();
  const binarySlots = new Map<
    string,
    { left?: { to: string; edgeIndex: number }; right?: { to: string; edgeIndex: number } }
  >();
  const childrenAdj = new Map<string, string[]>();
  const resolvedAssignments: Array<{ edge: ParsedTreeEdge; slot?: "left" | "right" }> = [];

  for (const edge of parsedEdges) {
    const existingParent = parentOf.get(edge.toId);
    if (existingParent !== undefined) {
      throw new FastVizError(
        "CONFIG_INVALID",
        `节点 “${edge.toId}” 不能有多个父节点：已有 ${existingParent.parentId} -> ${edge.toId}（edges[${existingParent.edgeIndex}]），与 ${edge.fromId} -> ${edge.toId}（edges[${edge.edgeIndex}]）冲突。`,
        { field: `edges[${edge.edgeIndex}]` },
      );
    }
    parentOf.set(edge.toId, { parentId: edge.fromId, edgeIndex: edge.edgeIndex });

    if (isBinaryTreeKind(kind)) {
      let slots = binarySlots.get(edge.fromId);
      if (slots === undefined) {
        slots = {};
        binarySlots.set(edge.fromId, slots);
      }
      let chosenSlot: "left" | "right";
      if (edge.side === "left") {
        if (slots.left !== undefined) {
          throw new FastVizError(
            "CONFIG_INVALID",
            `二叉树节点 “${edge.fromId}” 的左子节点槽位冲突：已有 ${slots.left.to}（edges[${slots.left.edgeIndex}]），与 ${edge.toId}（edges[${edge.edgeIndex}]）冲突。`,
            { field: `edges[${edge.edgeIndex}]` },
          );
        }
        chosenSlot = "left";
      } else if (edge.side === "right") {
        if (slots.right !== undefined) {
          throw new FastVizError(
            "CONFIG_INVALID",
            `二叉树节点 “${edge.fromId}” 的右子节点槽位冲突：已有 ${slots.right.to}（edges[${slots.right.edgeIndex}]），与 ${edge.toId}（edges[${edge.edgeIndex}]）冲突。`,
            { field: `edges[${edge.edgeIndex}]` },
          );
        }
        chosenSlot = "right";
      } else if (slots.left === undefined) {
        chosenSlot = "left";
      } else if (slots.right === undefined) {
        chosenSlot = "right";
      } else {
        throw new FastVizError(
          "CONFIG_INVALID",
          `二叉树节点 “${edge.fromId}” 已有两个子节点（${slots.left.to}、${slots.right.to}），第 3 条边 ${edge.fromId} -> ${edge.toId}（edges[${edge.edgeIndex}]）冲突；如需多叉树请使用 kind: nary。`,
          { field: `edges[${edge.edgeIndex}]` },
        );
      }
      slots[chosenSlot] = { to: edge.toId, edgeIndex: edge.edgeIndex };
      resolvedAssignments.push({ edge, slot: chosenSlot });
    } else {
      resolvedAssignments.push({ edge });
    }

    const list = childrenAdj.get(edge.fromId) ?? [];
    list.push(edge.toId);
    childrenAdj.set(edge.fromId, list);
  }

  // 4. Validate root uniqueness, acyclicity, and full connectivity BEFORE building tree pointers
  const roots = order.filter((n) => !parentOf.has(n.id));
  if (roots.length === 0) {
    const cyclePath = traceParentCycle(order[0].id, parentOf);
    throw new FastVizError(
      "CONFIG_INVALID",
      `树存在环且无根节点：${cyclePath.join(" -> ")}。`,
      { field: "edges" },
    );
  }
  if (roots.length > 1) {
    const isolated = roots.filter((r) => (childrenAdj.get(r.id)?.length ?? 0) === 0);
    const rootList = roots.map((r) => r.id).join("、");
    const detailMsg = isolated.length > 0
      ? `存在孤立节点或多余根节点（${isolated.map((n) => n.id).join("、")}），全部零入度节点：${rootList}`
      : `存在多个独立根节点（${rootList}）`;
    throw new FastVizError(
      "CONFIG_INVALID",
      `树必须连通且仅有唯一根节点：${detailMsg}。`,
      { field: "nodes" },
    );
  }

  const root = roots[0];
  const visited = new Set<string>();
  const bfsQueue: string[] = [root.id];
  visited.add(root.id);
  for (let head = 0; head < bfsQueue.length; head += 1) {
    const currId = bfsQueue[head];
    const nextIds = childrenAdj.get(currId) ?? [];
    for (const childId of nextIds) {
      if (visited.has(childId)) {
        const cyclePath = traceParentCycle(childId, parentOf);
        throw new FastVizError(
          "CONFIG_INVALID",
          `树中检测到环：${cyclePath.join(" -> ")}。`,
          { field: "edges" },
        );
      }
      visited.add(childId);
      bfsQueue.push(childId);
    }
  }

  if (visited.size !== order.length) {
    const unreached = order.filter((n) => !visited.has(n.id));
    const cyclePath = traceParentCycle(unreached[0].id, parentOf);
    throw new FastVizError(
      "CONFIG_INVALID",
      `树不连通且存在不可达子环：${cyclePath.join(" -> ")}（未连接节点：${unreached.map((n) => n.id).join("、")}）。`,
      { field: "edges" },
    );
  }

  // 5. All structural invariants verified -> assemble tree nodes cleanly
  for (const { edge, slot } of resolvedAssignments) {
    const parent = nodeMap.get(edge.fromId);
    const child = nodeMap.get(edge.toId);
    if (parent === undefined || child === undefined) continue;
    if (edge.edgeLabel !== undefined) child.edgeLabel = edge.edgeLabel;
    if (isBinaryTreeKind(kind)) {
      if (slot === "left") {
        parent.left = child;
      } else {
        parent.right = child;
      }
    } else {
      parent.children = parent.children ?? [];
      parent.children.push(child);
    }
  }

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
      assertUniqueRootIds(root);
      if (kind === "heap") {
        heapItems = collectHeapItemsFromBinary(root);
      }
    } else if (Array.isArray(yaml.edges)) {
      const rawNodes = Array.isArray(yaml.nodes) ? yaml.nodes : [];
      root = buildFromNodesAndEdges(rawNodes, yaml.edges, kind, {
        allowImplicitNodes: !Array.isArray(yaml.nodes),
      });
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

  // Edge-list shorthand lines: e.g. "A -> B\nA -> C" or "A -> B: left"
  const rawNonEmptyLines = trimmed
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("#") && !l.startsWith("//"));
  if (rawNonEmptyLines.length > 0 && rawNonEmptyLines.every((l) => TREE_EDGE_LINE_RE.test(l))) {
    let kind: TreeKind = directiveKind ?? "binary";
    const root = buildFromNodesAndEdges([], rawNonEmptyLines, kind, { allowImplicitNodes: true });
    if (directiveKind === null && hasAnyRbColor(root)) {
      kind = "rbtree";
    }
    const heapItems = kind === "heap" ? collectHeapItemsFromBinary(root) : [];
    return { root, kind, heapItems };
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
