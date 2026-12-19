import type { PlotStyle } from "../../core/types";

export const DS_TYPES = [
  "array",
  "linked-list",
  "stack",
  "queue",
  "deque",
  "hash-table",
  "graph",
  "fsm",
] as const;

export type DsType = (typeof DS_TYPES)[number];

export interface DsStepSpec {
  id?: string;
  title?: string;
  caption?: string;
  highlight?: Array<string | number>;
  visited?: Array<string | number>;
  edges?: Array<[string, string]>;
  pointers?: Record<string, number>;
  window?: [number, number] | null;
  values?: Array<string | number | null> | Record<string, string>;
  /** FSM specific simulation metadata. */
  verdict?: "running" | "accepted" | "rejected";
  charIndex?: number;
  activeSymbol?: string;
}

export interface DsBaseSpec {
  type: DsType;
  title: string | null;
  subtitle: string | null;
  style?: PlotStyle;
  height?: number;
  steps: DsStepSpec[];
}

export interface ArrayDsSpec extends DsBaseSpec {
  type: "array";
  values: Array<string | number | null>;
  matrix?: Array<Array<string | number | null>>;
  pointers: Record<string, number>;
  window: [number, number] | null;
  highlight: number[];
  indexStart: number;
}

export interface LinkedListNodeSpec {
  id: string;
  value: string;
  highlight?: boolean;
}

export interface LinkedListDsSpec extends DsBaseSpec {
  type: "linked-list";
  nodes: LinkedListNodeSpec[];
  doubly: boolean;
  cycleTo: number | null;
  pointers: Record<string, number>;
  highlight: number[];
}

export interface StackQueueDsSpec extends DsBaseSpec {
  type: "stack" | "queue" | "deque";
  items: string[];
  highlight: number[];
  capacity?: number;
}

export interface HashEntrySpec {
  key: string;
  value?: string;
}

export interface HashProbeSpec {
  from: number;
  to: number;
  label?: string;
}

export interface HashTableDsSpec extends DsBaseSpec {
  type: "hash-table";
  mode: "chaining" | "probing";
  size: number;
  buckets: HashEntrySpec[][];
  probes: HashProbeSpec[];
  highlight: Array<string | number>;
  hashFn?: string;
}

export interface GraphNodeSpec {
  id: string;
  label: string;
  x?: number;
  y?: number;
  color?: string;
  start?: boolean;
  accept?: boolean;
}

export interface GraphEdgeSpec {
  id: string;
  from: string;
  to: string;
  label?: string;
  weight?: string;
  directed: boolean;
}

export type GraphLayoutMode = "auto" | "sugiyama" | "force";

export interface GraphDsSpec extends DsBaseSpec {
  type: "graph";
  nodes: GraphNodeSpec[];
  edges: GraphEdgeSpec[];
  directed: boolean;
  layout: GraphLayoutMode;
  highlight: string[];
  highlightEdges: Array<[string, string]>;
}

export interface FsmDsSpec extends DsBaseSpec {
  type: "fsm";
  nodes: GraphNodeSpec[];
  edges: GraphEdgeSpec[];
  startState: string;
  acceptStates: string[];
  input: string;
  layout: GraphLayoutMode;
}

export type DsSpec =
  | ArrayDsSpec
  | LinkedListDsSpec
  | StackQueueDsSpec
  | HashTableDsSpec
  | GraphDsSpec
  | FsmDsSpec;
