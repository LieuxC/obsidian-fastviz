import { isYamlMappingKeyLine } from "../../core/config/detect";
import { FastVizError } from "../../core/errors";
import { PLOT_STYLES, type PlotStyle } from "../../core/types";
import type { TemplateLoadContext } from "../index";
import type {
  ArrayDsSpec,
  DsSpec,
  DsStepSpec,
  DsType,
  FsmDsSpec,
  GraphDsSpec,
  GraphEdgeSpec,
  GraphLayoutMode,
  GraphNodeSpec,
  HashEntrySpec,
  HashProbeSpec,
  HashTableDsSpec,
  LinkedListDsSpec,
  LinkedListNodeSpec,
  StackQueueDsSpec,
} from "./schema";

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

function stripQuotes(raw: string): string {
  const s = raw.trim();
  if ((s.startsWith("\"") && s.endsWith("\"")) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1);
  }
  return s;
}

function normalizeStyle(raw: unknown): PlotStyle | undefined {
  if (typeof raw !== "string") return undefined;
  const lowered = raw.trim().toLowerCase();
  return (PLOT_STYLES as readonly string[]).includes(lowered) ? (lowered as PlotStyle) : undefined;
}

function normalizeLayoutMode(raw: unknown): GraphLayoutMode {
  if (typeof raw !== "string") return "auto";
  const lowered = raw.trim().toLowerCase();
  if (lowered === "sugiyama" || lowered === "layered" || lowered === "dag") return "sugiyama";
  if (lowered === "force" || lowered === "spring" || lowered === "fr") return "force";
  return "auto";
}

export function normalizeDsType(raw: string | null | undefined): DsType | null {
  if (raw === null || raw === undefined) return null;
  const cleaned = raw.trim().toLowerCase().replace(/[\s_]+/g, "-");
  switch (cleaned) {
    case "array":
    case "arr":
    case "grid":
    case "window":
    case "sliding-window":
      return "array";
    case "linked-list":
    case "linkedlist":
    case "list":
    case "slist":
    case "dlist":
      return "linked-list";
    case "stack":
      return "stack";
    case "queue":
      return "queue";
    case "deque":
      return "deque";
    case "hash-table":
    case "hashtable":
    case "hash":
    case "hashmap":
    case "map":
      return "hash-table";
    case "graph":
    case "dag":
    case "digraph":
      return "graph";
    case "fsm":
    case "dfa":
    case "nfa":
    case "automaton":
      return "fsm";
    default:
      return null;
  }
}

function parsePointers(raw: unknown): Record<string, number> {
  if (!isPlainRecord(raw)) return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw)) {
    const n = Number(v);
    if (Number.isFinite(n)) out[k] = Math.trunc(n);
  }
  return out;
}

function parseWindow(raw: unknown): [number, number] | null {
  if (Array.isArray(raw) && raw.length === 2) {
    const a = Number(raw[0]);
    const b = Number(raw[1]);
    if (Number.isFinite(a) && Number.isFinite(b)) {
      return a <= b ? [Math.trunc(a), Math.trunc(b)] : [Math.trunc(b), Math.trunc(a)];
    }
  }
  return null;
}

function parseNumberList(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  const out: number[] = [];
  for (const item of raw) {
    const n = Number(item);
    if (Number.isFinite(n)) out.push(Math.trunc(n));
  }
  return out;
}

function isUnknownArray(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

function formatUnknownScalar(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") {
    return String(value);
  }
  try {
    return JSON.stringify(value) ?? "";
  } catch {
    return "";
  }
}

function parseSteps(raw: unknown): DsStepSpec[] {
  if (!isUnknownArray(raw)) return [];
  const out: DsStepSpec[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i];
    if (!isPlainRecord(item)) continue;
    const highlight = Array.isArray(item.highlight)
      ? item.highlight.map((x) => (typeof x === "number" ? x : String(x)))
      : undefined;
    const visited = Array.isArray(item.visited)
      ? item.visited.map((x) => (typeof x === "number" ? x : String(x)))
      : undefined;
    const edges: Array<[string, string]> | undefined = Array.isArray(item.edges)
      ? item.edges
          .filter((e): e is unknown[] => Array.isArray(e) && e.length >= 2)
          .map((e) => [String(e[0]), String(e[1])] as [string, string])
      : undefined;
    const pointers = item.pointers !== undefined ? parsePointers(item.pointers) : undefined;
    const windowRange = item.window === null
      ? null
      : item.window !== undefined
        ? parseWindow(item.window)
        : undefined;
    let values: Array<string | number | null> | Record<string, string> | undefined;
    if (Array.isArray(item.values)) {
      values = item.values.map((v) =>
        v === null || v === undefined ? null : (typeof v === "number" ? v : String(v)),
      );
    } else if (isPlainRecord(item.values)) {
      values = Object.fromEntries(Object.entries(item.values).map(([k, v]) => [k, String(v)]));
    }

    out.push({
      id: asOptionalString(item.id) ?? `step-${i}`,
      title: asOptionalString(item.title),
      caption: asOptionalString(item.caption ?? item.note ?? item.description),
      highlight,
      visited,
      edges,
      pointers,
      window: windowRange,
      values,
    });
  }
  return out;
}

function parseSimpleBracketArray(text: string): Array<string | number | null> {
  const inner = text.trim().slice(1, -1).trim();
  if (inner.length === 0) return [];
  return inner.split(",").map((part) => {
    const t = stripQuotes(part.trim());
    if (t === "" || t.toLowerCase() === "null") return null;
    const num = Number(t);
    return Number.isFinite(num) && t !== "" ? num : t;
  });
}

function parse2DBracketArray(text: string): Array<Array<string | number | null>> | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith("[[") || !trimmed.endsWith("]]")) return null;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (Array.isArray(parsed) && parsed.every((row) => Array.isArray(row))) {
      return (parsed as unknown[][]).map((row) =>
        row.map((cell) =>
          cell === null || cell === undefined ? null : (typeof cell === "number" ? cell : formatUnknownScalar(cell)),
        ),
      );
    }
  } catch {
    // Fall through to manual row split
  }
  return null;
}

function detectTypeFromBody(body: string): DsType {
  const lines = body
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("#") && !l.startsWith("//"));

  if (lines.length === 0) {
    throw new FastVizError("CONFIG_INVALID", "fv-ds 内容不能为空。");
  }

  for (const line of lines) {
    if (/^->\s*\S+/.test(line) || /\(\([^()]+\)\)/.test(line)) {
      return "fsm";
    }
  }

  // Single-line chain with 2+ arrows (e.g. "1 -> 2 -> 3" or "A <-> B <-> C") -> linked-list
  if (lines.length === 1) {
    const only = lines[0];
    if (only.startsWith("[") && only.endsWith("]")) return "array";
    const arrowCount = (only.match(/<->|<=>|->|=>|→|⇄/g) ?? []).length;
    if (arrowCount >= 2 || /<->|⇄/.test(only)) return "linked-list";
    if (/->|--/.test(only)) return "graph";
  }

  for (const line of lines) {
    if (/(?:->|--)/.test(line)) return "graph";
  }

  if (lines[0].startsWith("[")) return "array";
  return "graph";
}

function detectTypeFromYaml(yaml: Record<string, unknown>): DsType {
  if ("buckets" in yaml || "hashFn" in yaml || "probes" in yaml) return "hash-table";
  if ("start" in yaml || "startState" in yaml || "accept" in yaml || "acceptStates" in yaml || "transitions" in yaml) {
    return "fsm";
  }
  if ("edges" in yaml || "adj" in yaml) return "graph";
  if ("doubly" in yaml || "cycleTo" in yaml) return "linked-list";
  if ("matrix" in yaml || "window" in yaml || "pointers" in yaml) return "array";
  if (Array.isArray(yaml.values) || Array.isArray(yaml.items)) return "array";
  if (Array.isArray(yaml.nodes)) return "linked-list";
  return "array";
}

function parseLinkedListLine(text: string): {
  nodes: LinkedListNodeSpec[];
  doubly: boolean;
} {
  const doubly = /<->|<=>|⇄/.test(text);
  const parts = text
    .split(/<->|<=>|->|=>|→|⇄/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
  const filtered = parts.filter((p, idx) => {
    const lower = p.toLowerCase();
    return !(idx === parts.length - 1 && (lower === "null" || lower === "nil" || lower === "∅"));
  });
  const nodes: LinkedListNodeSpec[] = filtered.map((raw, i) => {
    const highlighted = raw.endsWith("*") && raw.length > 1;
    const val = stripQuotes(highlighted ? raw.slice(0, -1).trim() : raw);
    return { id: `ll_${i}`, value: val, highlight: highlighted || undefined };
  });
  if (nodes.length === 0) {
    throw new FastVizError("CONFIG_INVALID", "链表节点列表不能为空。");
  }
  return { nodes, doubly };
}

function simpleHash(key: string, mod: number): number {
  const num = Number(key);
  if (Number.isFinite(num) && key.trim() !== "") {
    return ((Math.trunc(num) % mod) + mod) % mod;
  }
  let hash = 0;
  for (let i = 0; i < key.length; i += 1) {
    hash = (hash * 31 + key.charCodeAt(i)) % mod;
  }
  return ((hash % mod) + mod) % mod;
}

function parseHashEntry(raw: unknown): HashEntrySpec {
  if (isPlainRecord(raw)) {
    const key = asOptionalString(raw.key ?? raw.k) ?? "?";
    const value = asOptionalString(raw.value ?? raw.val ?? raw.v);
    return { key, value };
  }
  const text = String(raw).trim();
  const sepIdx = text.indexOf(":");
  if (sepIdx > 0 && sepIdx < text.length - 1) {
    return { key: text.slice(0, sepIdx).trim(), value: text.slice(sepIdx + 1).trim() };
  }
  return { key: text };
}

export type GraphBodyKind = "shorthand" | "yaml" | "mixed" | "unknown";

const GRAPH_INLINE_META_RE = /^(input|title|layout|directed)\s*:\s*(.*)$/i;
const GRAPH_BLOCK_SCALAR_END_RE = /:\s*[|>][+-]?\d*\s*(?:#.*)?$/;
const GRAPH_FSM_START_RE = /^->\s*[^:\n]+$/;
const GRAPH_FSM_ACCEPT_RE = /^\(\([^()]+\)\)$/;
const GRAPH_DIRECTED_EDGE_RE = /^([^:\n]+?)\s*->\s*([^:\n]+?)(?:\s*:\s*(.*))?$/;
const GRAPH_UNDIRECTED_EDGE_RE = /^([^:\n]+?)\s*--\s*([^:\n]+?)(?:\s*:\s*(.*))?$/;

function countLeadingIndent(line: string): number {
  let n = 0;
  while (n < line.length && (line[n] === " " || line[n] === "\t")) {
    n += line[n] === "\t" ? 2 : 1;
  }
  return n;
}

function isGraphOrFsmEdgeOrStateLine(trimmed: string): boolean {
  if (trimmed.startsWith("- ") || trimmed.startsWith("[") || trimmed.startsWith("{")) {
    return false;
  }
  if (/<->|<=>|⇄/.test(trimmed)) return false;
  if (GRAPH_FSM_START_RE.test(trimmed)) return true;
  if (GRAPH_FSM_ACCEPT_RE.test(trimmed)) return true;

  const dirArrows = trimmed.match(/->/g);
  if (dirArrows !== null && dirArrows.length === 1 && GRAPH_DIRECTED_EDGE_RE.test(trimmed)) {
    const m = GRAPH_DIRECTED_EDGE_RE.exec(trimmed);
    if (m !== null && m[1] !== undefined && m[2] !== undefined) {
      const from = m[1].trim();
      const to = m[2].trim();
      if (from.length > 0 && to.length > 0 && !from.startsWith("- ")) {
        return true;
      }
    }
  }

  const undirArrows = trimmed.match(/--/g);
  if (undirArrows !== null && undirArrows.length === 1 && GRAPH_UNDIRECTED_EDGE_RE.test(trimmed)) {
    const m = GRAPH_UNDIRECTED_EDGE_RE.exec(trimmed);
    if (m !== null && m[1] !== undefined && m[2] !== undefined) {
      const from = m[1].trim();
      const to = m[2].trim();
      if (from.length > 0 && to.length > 0 && !from.startsWith("- ")) {
        return true;
      }
    }
  }

  return false;
}

function isIsolatedGraphNodeLine(trimmed: string): boolean {
  if (trimmed.length === 0) return false;
  if (trimmed.startsWith("- ") || trimmed.startsWith("[") || trimmed.startsWith("]")
    || trimmed.startsWith("{") || trimmed.startsWith("}")) {
    return false;
  }
  if (trimmed.includes(":")) return false;
  return true;
}

/**
 * Classifies a graph/FSM body before YAML parsing so labeled shorthand lines like
 * `A -> B: foo` are routed to `parseGraphOrFsmText` instead of being misread as YAML maps,
 * while explicit YAML blocks (e.g. `edges: [...]`) stay on the YAML path and mixed inputs
 * are rejected explicitly.
 */
export function classifyGraphOrFsmBody(body: string): GraphBodyKind {
  const rawLines = body.replace(/\r\n?/g, "\n").split("\n");
  let edgeOrFsmCount = 0;
  let inlineMetaCount = 0;
  let strictYamlKeyCount = 0;
  let yamlStructureCount = 0;
  let unknownLineCount = 0;

  let blockScalarIndent: number | null = null;
  let activeYamlKeyIndent: number | null = null;

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (trimmed.length === 0) continue;

    const indent = countLeadingIndent(rawLine);

    if (blockScalarIndent !== null) {
      if (indent > blockScalarIndent) {
        yamlStructureCount += 1;
        continue;
      }
      blockScalarIndent = null;
    }

    if (trimmed.startsWith("#") || trimmed.startsWith("//") || trimmed.startsWith("%%")) {
      continue;
    }

    if (activeYamlKeyIndent !== null && indent > activeYamlKeyIndent) {
      yamlStructureCount += 1;
      continue;
    }

    if (trimmed.startsWith("- ") || trimmed === "-" || trimmed.startsWith("]") || trimmed.startsWith("}")) {
      yamlStructureCount += 1;
      continue;
    }

    if (isGraphOrFsmEdgeOrStateLine(trimmed)) {
      edgeOrFsmCount += 1;
      activeYamlKeyIndent = null;
      continue;
    }

    const metaMatch = GRAPH_INLINE_META_RE.exec(trimmed);
    if (metaMatch !== null && metaMatch[2] !== undefined) {
      if (GRAPH_BLOCK_SCALAR_END_RE.test(trimmed)) {
        blockScalarIndent = indent;
        strictYamlKeyCount += 1;
        activeYamlKeyIndent = indent;
      } else if (metaMatch[2].trim().length === 0) {
        strictYamlKeyCount += 1;
        activeYamlKeyIndent = indent;
      } else {
        inlineMetaCount += 1;
        activeYamlKeyIndent = indent;
      }
      continue;
    }

    if (isYamlMappingKeyLine(rawLine)) {
      strictYamlKeyCount += 1;
      activeYamlKeyIndent = indent;
      if (GRAPH_BLOCK_SCALAR_END_RE.test(trimmed)) {
        blockScalarIndent = indent;
      }
      continue;
    }

    if (isIsolatedGraphNodeLine(trimmed)) {
      activeYamlKeyIndent = null;
      continue;
    }

    unknownLineCount += 1;
    activeYamlKeyIndent = null;
  }

  if (edgeOrFsmCount > 0 && (strictYamlKeyCount > 0 || yamlStructureCount > 0)) {
    return "mixed";
  }
  if (edgeOrFsmCount > 0 && strictYamlKeyCount === 0 && yamlStructureCount === 0 && unknownLineCount === 0) {
    return "shorthand";
  }
  if (strictYamlKeyCount > 0 || (inlineMetaCount > 0 && edgeOrFsmCount === 0) || yamlStructureCount > 0) {
    return "yaml";
  }
  return "unknown";
}

function parseGraphOrFsmText(
  body: string,
  isFsm: boolean,
): {
  nodes: GraphNodeSpec[];
  edges: GraphEdgeSpec[];
  directed: boolean;
  startState: string;
  acceptStates: string[];
  input: string;
  title: string | null;
  layout: GraphLayoutMode;
} {
  const lines = body
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("#") && !l.startsWith("//"));

  const nodeMap = new Map<string, GraphNodeSpec>();
  const nodeOrder: GraphNodeSpec[] = [];
  const edges: GraphEdgeSpec[] = [];
  const acceptSet = new Set<string>();
  let startState = "";
  let input = "";
  let title: string | null = null;
  let layout: GraphLayoutMode = "auto";
  let hasDirected = false;
  let hasUndirected = false;

  const cleanStateToken = (raw: string): { id: string; accept: boolean } => {
    const t = raw.trim();
    const doubleParen = /^\(\(([^()]+)\)\)$/.exec(t);
    if (doubleParen !== null && doubleParen[1] !== undefined) {
      return { id: doubleParen[1].trim(), accept: true };
    }
    return { id: t, accept: false };
  };

  const ensureNode = (rawId: string): GraphNodeSpec => {
    const { id, accept } = cleanStateToken(rawId);
    let node = nodeMap.get(id);
    if (node === undefined) {
      node = { id, label: id };
      nodeMap.set(id, node);
      nodeOrder.push(node);
    }
    if (accept) {
      node.accept = true;
      acceptSet.add(id);
    }
    return node;
  };

  let edgeSeq = 0;

  for (const line of lines) {
    // Metadata lines allowed inside L1 DSL (e.g. input: "abba", title: ..., layout: force)
    const metaMatch = /^(input|title|layout|directed)\s*:\s*(.*)$/i.exec(line);
    if (metaMatch !== null && metaMatch[1] !== undefined && metaMatch[2] !== undefined) {
      const key = metaMatch[1].toLowerCase();
      const val = stripQuotes(metaMatch[2].trim());
      if (key === "input") input = val;
      else if (key === "title") title = val.length > 0 ? val : null;
      else if (key === "layout") layout = normalizeLayoutMode(val);
      else if (key === "directed") {
        if (val.toLowerCase() === "true") hasDirected = true;
        if (val.toLowerCase() === "false") hasUndirected = true;
      }
      continue;
    }

    // FSM start state declaration: "-> q0"
    const startMatch = /^->\s*(.+)$/.exec(line);
    if (startMatch !== null && startMatch[1] !== undefined) {
      const node = ensureNode(startMatch[1]);
      node.start = true;
      if (startState === "") startState = node.id;
      continue;
    }

    // FSM accept states declaration: "((q2))" or "((q2, q3))"
    const acceptLineMatch = /^\(\(([^()]+)\)\)$/.exec(line);
    if (acceptLineMatch !== null && acceptLineMatch[1] !== undefined) {
      for (const part of acceptLineMatch[1].split(",")) {
        const cleaned = part.trim();
        if (cleaned.length === 0) continue;
        const node = ensureNode(cleaned);
        node.accept = true;
        acceptSet.add(node.id);
      }
      continue;
    }

    // Directed edge: "u -> v" or "u -> v: label"
    const dirMatch = /^(.+?)\s*->\s*([^:]+?)(?:\s*:\s*(.*))?$/.exec(line);
    if (dirMatch !== null && dirMatch[1] !== undefined && dirMatch[2] !== undefined) {
      const u = ensureNode(dirMatch[1]);
      const v = ensureNode(dirMatch[2]);
      const rawLabel = dirMatch[3] !== undefined ? dirMatch[3].trim() : undefined;
      hasDirected = true;
      edges.push({
        id: `e${edgeSeq++}`,
        from: u.id,
        to: v.id,
        label: rawLabel !== undefined && rawLabel.length > 0 ? rawLabel : undefined,
        weight: !isFsm && rawLabel !== undefined && rawLabel.length > 0 ? rawLabel : undefined,
        directed: true,
      });
      continue;
    }

    // Undirected edge: "u -- v" or "u -- v: weight"
    const undirMatch = /^(.+?)\s*--\s*([^:]+?)(?:\s*:\s*(.*))?$/.exec(line);
    if (undirMatch !== null && undirMatch[1] !== undefined && undirMatch[2] !== undefined) {
      const u = ensureNode(undirMatch[1]);
      const v = ensureNode(undirMatch[2]);
      const rawLabel = undirMatch[3] !== undefined ? undirMatch[3].trim() : undefined;
      hasUndirected = true;
      edges.push({
        id: `e${edgeSeq++}`,
        from: u.id,
        to: v.id,
        label: rawLabel !== undefined && rawLabel.length > 0 ? rawLabel : undefined,
        weight: rawLabel !== undefined && rawLabel.length > 0 ? rawLabel : undefined,
        directed: false,
      });
      continue;
    }

    // Isolated node(s)
    for (const part of line.split(",")) {
      const token = part.trim();
      if (token.length > 0) ensureNode(token);
    }
  }

  if (nodeOrder.length === 0) {
    throw new FastVizError("CONFIG_INVALID", isFsm ? "FSM 至少需要一个状态。" : "图至少需要一个节点。");
  }

  if (isFsm && startState === "") {
    startState = nodeOrder[0].id;
    nodeOrder[0].start = true;
  }

  const directed = isFsm ? true : (hasDirected || !hasUndirected);
  return {
    nodes: nodeOrder,
    edges,
    directed,
    startState,
    acceptStates: [...acceptSet],
    input,
    title,
    layout,
  };
}

function parseGraphNodesYaml(rawNodes: unknown): GraphNodeSpec[] {
  if (!Array.isArray(rawNodes)) return [];
  const out: GraphNodeSpec[] = [];
  for (const item of rawNodes) {
    if (typeof item === "string" || typeof item === "number") {
      const id = String(item).trim();
      if (id.length > 0) out.push({ id, label: id });
    } else if (isPlainRecord(item)) {
      const id = asOptionalString(item.id ?? item.name ?? item.label);
      if (id === undefined) continue;
      const label = asOptionalString(item.label ?? item.name) ?? id;
      const x = typeof item.x === "number" && Number.isFinite(item.x) ? item.x : undefined;
      const y = typeof item.y === "number" && Number.isFinite(item.y) ? item.y : undefined;
      out.push({
        id,
        label,
        x,
        y,
        color: asOptionalString(item.color),
        start: item.start === true || undefined,
        accept: item.accept === true || undefined,
      });
    }
  }
  return out;
}

function parseGraphEdgesYaml(
  rawEdges: unknown,
  defaultDirected: boolean,
  nodeMap: Map<string, GraphNodeSpec>,
  nodeOrder: GraphNodeSpec[],
): GraphEdgeSpec[] {
  if (!Array.isArray(rawEdges)) return [];
  const ensure = (id: string): void => {
    if (!nodeMap.has(id)) {
      const created: GraphNodeSpec = { id, label: id };
      nodeMap.set(id, created);
      nodeOrder.push(created);
    }
  };
  const out: GraphEdgeSpec[] = [];
  let seq = 0;

  for (const item of rawEdges) {
    if (typeof item === "string") {
      const dir = /^(.+?)\s*->\s*([^:]+?)(?:\s*:\s*(.*))?$/.exec(item.trim());
      if (dir !== null && dir[1] !== undefined && dir[2] !== undefined) {
        const from = dir[1].trim();
        const to = dir[2].trim();
        const lbl = dir[3]?.trim();
        ensure(from);
        ensure(to);
        out.push({ id: `e${seq++}`, from, to, label: lbl || undefined, weight: lbl || undefined, directed: true });
        continue;
      }
      const undir = /^(.+?)\s*--\s*([^:]+?)(?:\s*:\s*(.*))?$/.exec(item.trim());
      if (undir !== null && undir[1] !== undefined && undir[2] !== undefined) {
        const from = undir[1].trim();
        const to = undir[2].trim();
        const lbl = undir[3]?.trim();
        ensure(from);
        ensure(to);
        out.push({ id: `e${seq++}`, from, to, label: lbl || undefined, weight: lbl || undefined, directed: false });
      }
    } else if (Array.isArray(item) && item.length >= 2) {
      const from = String(item[0]).trim();
      const to = String(item[1]).trim();
      const lbl = item[2] !== undefined ? String(item[2]).trim() : undefined;
      ensure(from);
      ensure(to);
      out.push({ id: `e${seq++}`, from, to, label: lbl, weight: lbl, directed: defaultDirected });
    } else if (isPlainRecord(item)) {
      const from = asOptionalString(item.from ?? item.source ?? item.u);
      const to = asOptionalString(item.to ?? item.target ?? item.v);
      if (from === undefined || to === undefined) continue;
      ensure(from);
      ensure(to);
      const label = asOptionalString(item.label ?? item.on ?? item.symbol ?? item.weight);
      const weight = asOptionalString(item.weight);
      const directed = typeof item.directed === "boolean" ? item.directed : defaultDirected;
      out.push({ id: `e${seq++}`, from, to, label, weight, directed });
    }
  }
  return out;
}

export function parseDsSpec(ctx: TemplateLoadContext): DsSpec {
  const directiveType = normalizeDsType(ctx.directive);
  const yaml = ctx.parsedYaml;

  if (yaml !== null) {
    const edgeLikeYamlKeys = Object.keys(yaml).filter((k) => /->|--/.test(k));
    if (edgeLikeYamlKeys.length > 0) {
      throw new FastVizError(
        "CONFIG_INVALID",
        `检测到 YAML 字段与图边简写混写（${edgeLikeYamlKeys[0]}）。请统一改用纯简写（如 \`A -> B: foo\`）或完整 YAML（如 \`edges: [[A, B, foo]]\`）。`,
      );
    }
    const explicitType = normalizeDsType(asOptionalString(yaml.type ?? yaml.kind));
    const type: DsType = explicitType ?? directiveType ?? detectTypeFromYaml(yaml);
    const title = asOptionalString(yaml.title) ?? null;
    const subtitle = asOptionalString(yaml.subtitle) ?? null;
    const style = normalizeStyle(yaml.style);
    const height = typeof yaml.height === "number" && Number.isFinite(yaml.height)
      ? Math.max(160, Math.min(1400, Math.round(yaml.height)))
      : undefined;
    const steps = parseSteps(yaml.steps);

    if (type === "array") {
      let matrix: Array<Array<string | number | null>> | undefined;
      let values: Array<string | number | null> = [];
      if (Array.isArray(yaml.matrix)) {
        matrix = (yaml.matrix as unknown[]).map((row) =>
          Array.isArray(row)
            ? row.map((c) => (c === null || c === undefined ? null : (typeof c === "number" ? c : String(c))))
            : [typeof row === "number" ? row : String(row)],
        );
      }
      const rawVals = yaml.values ?? yaml.items ?? yaml.data;
      if (Array.isArray(rawVals)) {
        if (rawVals.length > 0 && Array.isArray(rawVals[0])) {
          matrix = (rawVals as unknown[]).map((row) =>
            Array.isArray(row)
              ? row.map((c) => (c === null || c === undefined ? null : (typeof c === "number" ? c : String(c))))
              : [String(row)],
          );
        } else {
          values = rawVals.map((v) =>
            v === null || v === undefined ? null : (typeof v === "number" ? v : String(v)),
          );
        }
      }
      if (values.length === 0 && (matrix === undefined || matrix.length === 0)) {
        throw new FastVizError("CONFIG_INVALID", "数组配置需要提供 values、items 或 matrix。");
      }
      const indexStart = typeof yaml.indexStart === "number" && Number.isFinite(yaml.indexStart)
        ? Math.trunc(yaml.indexStart)
        : 0;
      const spec: ArrayDsSpec = {
        type: "array",
        title,
        subtitle,
        style,
        height,
        steps,
        values,
        matrix,
        pointers: parsePointers(yaml.pointers),
        window: parseWindow(yaml.window),
        highlight: parseNumberList(yaml.highlight),
        indexStart,
      };
      return spec;
    }

    if (type === "linked-list") {
      let nodes: LinkedListNodeSpec[] = [];
      let doubly = yaml.doubly === true;
      const rawNodes = yaml.nodes ?? yaml.values ?? yaml.items;
      if (typeof rawNodes === "string") {
        const parsed = parseLinkedListLine(rawNodes);
        nodes = parsed.nodes;
        doubly = doubly || parsed.doubly;
      } else if (Array.isArray(rawNodes)) {
        nodes = rawNodes.map((n, i) => {
          if (isPlainRecord(n)) {
            return {
              id: asOptionalString(n.id) ?? `ll_${i}`,
              value: asOptionalString(n.value ?? n.val ?? n.label) ?? String(i),
              highlight: n.highlight === true || undefined,
            };
          }
          return { id: `ll_${i}`, value: String(n) };
        });
      }
      if (nodes.length === 0) {
        throw new FastVizError("CONFIG_INVALID", "链表配置需要提供 nodes 或 values。");
      }
      const cycleTo = typeof yaml.cycleTo === "number" && Number.isFinite(yaml.cycleTo)
        ? Math.max(0, Math.min(nodes.length - 1, Math.trunc(yaml.cycleTo)))
        : null;
      const spec: LinkedListDsSpec = {
        type: "linked-list",
        title,
        subtitle,
        style,
        height,
        steps,
        nodes,
        doubly,
        cycleTo,
        pointers: parsePointers(yaml.pointers),
        highlight: parseNumberList(yaml.highlight),
      };
      return spec;
    }

    if (type === "stack" || type === "queue" || type === "deque") {
      const rawItems = yaml.items ?? yaml.values ?? yaml.data;
      const items = Array.isArray(rawItems) ? rawItems.map((x) => String(x)) : [];
      const capacity = typeof yaml.capacity === "number" && Number.isFinite(yaml.capacity)
        ? Math.max(items.length, Math.trunc(yaml.capacity))
        : undefined;
      const spec: StackQueueDsSpec = {
        type,
        title,
        subtitle,
        style,
        height,
        steps,
        items,
        highlight: parseNumberList(yaml.highlight),
        capacity,
      };
      return spec;
    }

    if (type === "hash-table") {
      const MAX_HASH_BUCKETS = 32;
      const MIN_HASH_BUCKETS = 2;
      const mode: "chaining" | "probing" = asOptionalString(yaml.mode)?.toLowerCase() === "probing"
        ? "probing"
        : "chaining";

      let explicitSize: number | null = null;
      if (yaml.size !== undefined) {
        if (typeof yaml.size !== "number" || !Number.isSafeInteger(yaml.size)) {
          throw new FastVizError("CONFIG_INVALID", "哈希表 size 必须是安全整数。", { field: "size" });
        }
        if (yaml.size < MIN_HASH_BUCKETS || yaml.size > MAX_HASH_BUCKETS) {
          throw new FastVizError(
            "CONFIG_LIMIT",
            `哈希表 size 必须在 ${MIN_HASH_BUCKETS} 到 ${MAX_HASH_BUCKETS} 之间（收到 ${yaml.size}）。`,
            { field: "size" },
          );
        }
        explicitSize = yaml.size;
      }

      let size: number;
      const buckets: HashEntrySpec[][] = [];

      if (isUnknownArray(yaml.buckets)) {
        const arrLen = yaml.buckets.length;
        if (arrLen > MAX_HASH_BUCKETS) {
          throw new FastVizError(
            "CONFIG_LIMIT",
            `哈希表 buckets 长度（${arrLen}）超过最大桶上限 ${MAX_HASH_BUCKETS}。`,
            { field: "buckets" },
          );
        }
        if (explicitSize !== null && arrLen > explicitSize) {
          throw new FastVizError(
            "CONFIG_INVALID",
            `哈希表 buckets 长度（${arrLen}）超出显式指定的 size（${explicitSize}）。`,
            { field: "buckets" },
          );
        }
        size = explicitSize ?? arrLen;
        for (let i = 0; i < size; i += 1) {
          const rawBucket = yaml.buckets[i];
          if (Array.isArray(rawBucket)) {
            buckets.push(rawBucket.map(parseHashEntry));
          } else if (rawBucket !== null && rawBucket !== undefined) {
            buckets.push([parseHashEntry(rawBucket)]);
          } else {
            buckets.push([]);
          }
        }
      } else if (isPlainRecord(yaml.buckets)) {
        const validatedEntries: Array<{ idx: number; rawValue: unknown }> = [];
        const seenKeys = new Map<number, string>();
        let maxKey = -1;

        for (const [rawKey, rawValue] of Object.entries(yaml.buckets)) {
          const trimmedKey = rawKey.trim();
          if (!/^\d+$/.test(trimmedKey)) {
            throw new FastVizError(
              "CONFIG_INVALID",
              `哈希桶键 “${rawKey}” 非法：必须是非负整数字面量（不允许负数、小数或非数字键）。`,
              { field: `buckets[${rawKey}]` },
            );
          }
          const idx = Number(trimmedKey);
          if (!Number.isSafeInteger(idx) || idx < 0) {
            throw new FastVizError(
              "CONFIG_INVALID",
              `哈希桶键 “${rawKey}” 超出安全整数范围。`,
              { field: `buckets[${rawKey}]` },
            );
          }
          const prevKey = seenKeys.get(idx);
          if (prevKey !== undefined) {
            throw new FastVizError(
              "CONFIG_INVALID",
              `哈希桶键冲突：规范化后桶索引 ${idx} 重复（“${prevKey}” 与 “${rawKey}”）。`,
              { field: `buckets[${rawKey}]` },
            );
          }
          if (explicitSize !== null && idx >= explicitSize) {
            throw new FastVizError(
              "CONFIG_INVALID",
              `哈希桶键 ${idx} 超出显式指定的 size（${explicitSize}，合法范围 0..${explicitSize - 1}）。`,
              { field: `buckets[${rawKey}]` },
            );
          }
          if (idx >= MAX_HASH_BUCKETS) {
            throw new FastVizError(
              "CONFIG_LIMIT",
              `哈希桶键 ${idx} 超出最大桶上限 ${MAX_HASH_BUCKETS}（合法范围 0..${MAX_HASH_BUCKETS - 1}）。`,
              { field: `buckets[${rawKey}]` },
            );
          }
          seenKeys.set(idx, rawKey);
          if (idx > maxKey) maxKey = idx;
          validatedEntries.push({ idx, rawValue });
        }

        size = explicitSize ?? (validatedEntries.length > 0 ? maxKey + 1 : 5);
        for (let i = 0; i < size; i += 1) buckets.push([]);
        for (const { idx, rawValue } of validatedEntries) {
          if (Array.isArray(rawValue)) {
            buckets[idx] = rawValue.map(parseHashEntry);
          } else if (rawValue !== null && rawValue !== undefined) {
            buckets[idx] = [parseHashEntry(rawValue)];
          }
        }
      } else if (Array.isArray(yaml.entries) || Array.isArray(yaml.items)) {
        const rawEntries = (Array.isArray(yaml.entries) ? yaml.entries : yaml.items) as unknown[];
        size = explicitSize ?? Math.max(5, Math.min(13, rawEntries.length + 2));
        for (let i = 0; i < size; i += 1) buckets.push([]);
        for (const rawEntry of rawEntries) {
          const entry = parseHashEntry(rawEntry);
          const idx = simpleHash(entry.key, size);
          buckets[idx].push(entry);
        }
      } else {
        throw new FastVizError("CONFIG_INVALID", "哈希表配置需要提供 buckets 或 entries。");
      }

      const probes: HashProbeSpec[] = [];
      if (Array.isArray(yaml.probes)) {
        for (const p of yaml.probes) {
          if (Array.isArray(p) && p.length >= 2) {
            const from = Number(p[0]);
            const to = Number(p[1]);
            if (Number.isFinite(from) && Number.isFinite(to)) {
              probes.push({ from: Math.trunc(from), to: Math.trunc(to), label: p[2] !== undefined ? String(p[2]) : undefined });
            }
          } else if (isPlainRecord(p)) {
            const from = Number(p.from);
            const to = Number(p.to);
            if (Number.isFinite(from) && Number.isFinite(to)) {
              probes.push({ from: Math.trunc(from), to: Math.trunc(to), label: asOptionalString(p.label) });
            }
          }
        }
      }

      const highlight: Array<string | number> = Array.isArray(yaml.highlight)
        ? yaml.highlight.map((x) => (typeof x === "number" ? x : String(x)))
        : [];

      const spec: HashTableDsSpec = {
        type: "hash-table",
        title,
        subtitle,
        style,
        height,
        steps,
        mode,
        size,
        buckets,
        probes,
        highlight,
        hashFn: asOptionalString(yaml.hashFn),
      };
      return spec;
    }

    if (type === "fsm") {
      const rawNodes = parseGraphNodesYaml(yaml.states ?? yaml.nodes);
      const nodeMap = new Map<string, GraphNodeSpec>(rawNodes.map((n) => [n.id, n]));
      const nodeOrder = [...rawNodes];
      const edges = parseGraphEdgesYaml(yaml.transitions ?? yaml.edges, true, nodeMap, nodeOrder);

      let startState = asOptionalString(yaml.start ?? yaml.startState) ?? "";
      if (startState.length > 0 && !nodeMap.has(startState)) {
        const n: GraphNodeSpec = { id: startState, label: startState, start: true };
        nodeMap.set(startState, n);
        nodeOrder.unshift(n);
      }
      if (startState === "") {
        const markedStart = nodeOrder.find((n) => n.start === true);
        startState = markedStart?.id ?? nodeOrder[0]?.id ?? "";
      }
      if (startState === "" || nodeOrder.length === 0) {
        throw new FastVizError("CONFIG_INVALID", "FSM 配置需要提供 states/transitions。");
      }
      const startNode = nodeMap.get(startState);
      if (startNode) startNode.start = true;

      const rawAccept = yaml.accept ?? yaml.acceptStates ?? [];
      const acceptList = Array.isArray(rawAccept)
        ? rawAccept.map((s) => String(s).trim()).filter((s) => s.length > 0)
        : typeof rawAccept === "string"
          ? [rawAccept.trim()]
          : [];
      const acceptSet = new Set<string>(acceptList);
      for (const n of nodeOrder) {
        if (n.accept) acceptSet.add(n.id);
        if (acceptSet.has(n.id)) n.accept = true;
      }

      const spec: FsmDsSpec = {
        type: "fsm",
        title,
        subtitle,
        style,
        height,
        steps,
        nodes: nodeOrder,
        edges,
        startState,
        acceptStates: [...acceptSet],
        input: typeof yaml.input === "string" ? yaml.input : (typeof yaml.input === "number" ? String(yaml.input) : ""),
        layout: normalizeLayoutMode(yaml.layout),
      };
      return spec;
    }

    // Graph YAML
    const directed = typeof yaml.directed === "boolean" ? yaml.directed : true;
    const rawNodes = parseGraphNodesYaml(yaml.nodes);
    const nodeMap = new Map<string, GraphNodeSpec>(rawNodes.map((n) => [n.id, n]));
    const nodeOrder = [...rawNodes];
    const edges = parseGraphEdgesYaml(yaml.edges, directed, nodeMap, nodeOrder);

    if (nodeOrder.length === 0) {
      throw new FastVizError("CONFIG_INVALID", "图配置至少需要一个节点或一条边。");
    }

    const highlight = Array.isArray(yaml.highlight) ? yaml.highlight.map((x) => String(x)) : [];
    const highlightEdges: Array<[string, string]> = Array.isArray(yaml.highlightEdges)
      ? yaml.highlightEdges
          .filter((e): e is unknown[] => Array.isArray(e) && e.length >= 2)
          .map((e) => [String(e[0]), String(e[1])] as [string, string])
      : [];

    const spec: GraphDsSpec = {
      type: "graph",
      title,
      subtitle,
      style,
      height,
      steps,
      nodes: nodeOrder,
      edges,
      directed,
      layout: normalizeLayoutMode(yaml.layout),
      highlight,
      highlightEdges,
    };
    return spec;
  }

  // Case 2: L1 Shorthand text
  const body = ctx.bodySource.trim();
  if (body.length === 0) {
    throw new FastVizError("CONFIG_INVALID", "fv-ds 内容不能为空。");
  }

  const type = directiveType ?? detectTypeFromBody(body);

  if (type === "array") {
    const matrix = parse2DBracketArray(body);
    if (matrix !== null) {
      return {
        type: "array",
        title: null,
        subtitle: null,
        steps: [],
        values: [],
        matrix,
        pointers: {},
        window: null,
        highlight: [],
        indexStart: 0,
      };
    }
    const values = body.startsWith("[") && body.endsWith("]")
      ? parseSimpleBracketArray(body)
      : body.split(/[\s,]+/).filter(Boolean).map((t) => {
          const n = Number(t);
          return Number.isFinite(n) ? n : t;
        });
    return {
      type: "array",
      title: null,
      subtitle: null,
      steps: [],
      values,
      pointers: {},
      window: null,
      highlight: [],
      indexStart: 0,
    };
  }

  if (type === "linked-list") {
    const firstLine = body.split("\n")[0] ?? body;
    const parsed = parseLinkedListLine(firstLine);
    return {
      type: "linked-list",
      title: null,
      subtitle: null,
      steps: [],
      nodes: parsed.nodes,
      doubly: parsed.doubly,
      cycleTo: null,
      pointers: { head: 0 },
      highlight: [],
    };
  }

  if (type === "stack" || type === "queue" || type === "deque") {
    const rawItems = body.startsWith("[") && body.endsWith("]")
      ? parseSimpleBracketArray(body).map((x) => (x === null ? "null" : String(x)))
      : body.split(/[\s,]+/).filter(Boolean);
    return {
      type,
      title: null,
      subtitle: null,
      steps: [],
      items: rawItems,
      highlight: [],
    };
  }

  if (type === "fsm") {
    const parsed = parseGraphOrFsmText(body, true);
    return {
      type: "fsm",
      title: parsed.title,
      subtitle: null,
      steps: [],
      nodes: parsed.nodes,
      edges: parsed.edges,
      startState: parsed.startState,
      acceptStates: parsed.acceptStates,
      input: parsed.input,
      layout: parsed.layout,
    };
  }

  if (type === "graph") {
    const parsed = parseGraphOrFsmText(body, false);
    return {
      type: "graph",
      title: parsed.title,
      subtitle: null,
      steps: [],
      nodes: parsed.nodes,
      edges: parsed.edges,
      directed: parsed.directed,
      layout: parsed.layout,
      highlight: [],
      highlightEdges: [],
    };
  }

  throw new FastVizError("CONFIG_INVALID", `暂不支持的 fv-ds L1 语法（类型：${type}）。`);
}
