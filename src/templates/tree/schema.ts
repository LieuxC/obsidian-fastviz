import type { PlotStyle } from "../../core/types";

export const TREE_KINDS = [
  "binary",
  "bst",
  "avl",
  "rbtree",
  "nary",
  "trie",
  "segment",
  "btree",
  "bplustree",
  "heap",
] as const;

export type TreeKind = (typeof TREE_KINDS)[number];

export const BINARY_TREE_KINDS: ReadonlySet<TreeKind> = new Set<TreeKind>([
  "binary",
  "bst",
  "avl",
  "rbtree",
  "heap",
]);

export const TRAVERSAL_ORDERS = [
  "none",
  "preorder",
  "inorder",
  "postorder",
  "levelorder",
] as const;

export type TraversalOrder = (typeof TRAVERSAL_ORDERS)[number];

export interface TreeNodeData {
  id: string;
  label: string;
  /** Multi-key slots for B-Tree / B+Tree nodes. */
  keys?: string[];
  /** Explicit binary left child (used when isBinary is true). */
  left?: TreeNodeData | null;
  /** Explicit binary right child (used when isBinary is true). */
  right?: TreeNodeData | null;
  /** General ordered child list (used for n-ary / trie / segment / btree / bplustree). */
  children?: TreeNodeData[];
  /** Node color semantic ("red" | "black") or custom hex/named color. */
  color?: string;
  /** Optional annotation badge (e.g. AVL balance factor "bf=+1" or "-1"). */
  badge?: string;
  /** Segment tree inclusive range [l, r]. */
  range?: [number, number];
  /** Segment tree lazy propagation tag. */
  lazy?: string;
  /** Label on incoming edge from parent (e.g. Trie character or AST role). */
  edgeLabel?: string;
  /** Initial highlight flag (e.g. from trailing "*" token decorator). */
  highlighted?: boolean;
  /** 0-based level-order index for Heap dual view. */
  arrayIndex?: number;
  /** Terminal / end-of-word indicator (e.g. Trie). */
  isTerminal?: boolean;
}

export interface TreeStepSpec {
  id?: string;
  title?: string;
  caption?: string;
  highlight?: string[];
  visited?: string[];
  edges?: Array<[string, string]>;
  badges?: Record<string, string>;
  values?: Record<string, string>;
  sequence?: string[];
}

export interface TreeSpec {
  kind: TreeKind;
  isBinary: boolean;
  title: string | null;
  subtitle: string | null;
  style?: PlotStyle;
  height?: number;
  root: TreeNodeData;
  /** Level-order flat items for heap dual array view. */
  heapItems: Array<{ index: number; nodeId: string; label: string }>;
  /** Whether to draw horizontal leaf chain arrows (default true for bplustree). */
  leafChain: boolean;
  /** Whether to render explicit NIL / empty leaves on missing binary children. */
  showNullLeaves: boolean;
  /** Initial auto-traversal mode (when no custom steps are supplied). */
  traverse: TraversalOrder;
  /** Custom user-authored algorithm steps. */
  steps: TreeStepSpec[];
}

export function isBinaryTreeKind(kind: TreeKind): boolean {
  return BINARY_TREE_KINDS.has(kind);
}
