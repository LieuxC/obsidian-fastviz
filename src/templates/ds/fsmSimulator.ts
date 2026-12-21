import type { Locale } from "../../core/i18n";
import type { DsStepSpec, FsmDsSpec, GraphEdgeSpec } from "./schema";

export const EPSILON_SYMBOL = "ε";

export interface FsmStepFrame extends DsStepSpec {
  activeStates: string[];
  traversedEdges: Array<[string, string]>;
  traversedEdgeIds?: string[];
  consumedPrefix: string;
  remainingSuffix: string;
  verdict: "running" | "accepted" | "rejected";
  charIndex: number;
  activeSymbol?: string;
}

export interface CompiledFsmEdge {
  readonly id: string;
  readonly from: string;
  readonly to: string;
}

export interface ClosureResult {
  readonly states: readonly string[];
  readonly epsEdges: readonly [string, string][];
  readonly epsEdgeIds: readonly string[];
}

export interface CompiledFsm {
  readonly startState: string;
  readonly acceptSet: ReadonlySet<string>;
  readonly transitions: ReadonlyMap<string, ReadonlyMap<string, readonly CompiledFsmEdge[]>>;
  readonly epsAdj: ReadonlyMap<string, readonly CompiledFsmEdge[]>;
  readonly edgeParseCount: number;
  closureOfState(state: string): ClosureResult;
  closureOfStates(states: Iterable<string>): ClosureResult;
}

export interface FsmSimulationResult {
  input: string;
  accepted: boolean;
  finalStates: string[];
  steps: FsmStepFrame[];
  readonly chars?: readonly string[];
  readonly compiled?: CompiledFsm;
  readonly locale?: Locale;
}

export function isEpsilonToken(raw: string): boolean {
  const t = raw.trim().toLowerCase();
  return t === "" || t === "eps" || t === "epsilon" || t === "ε" || t === "λ" || t === "\"\"" || t === "''";
}

/**
 * Extracts individual transition symbols from an edge label like "a, b", "0 | 1", or "eps".
 */
export function parseTransitionSymbols(label: string | undefined): string[] {
  if (label === undefined) return [EPSILON_SYMBOL];
  const trimmed = label.trim();
  if (isEpsilonToken(trimmed)) return [EPSILON_SYMBOL];

  const parts = trimmed.split(/[,|]/).map((p) => p.trim());
  const out: string[] = [];
  for (const part of parts) {
    if (isEpsilonToken(part)) {
      out.push(EPSILON_SYMBOL);
    } else {
      out.push(part);
    }
  }
  return out.length > 0 ? out : [EPSILON_SYMBOL];
}

function buildClosureFromAdj(
  seedStates: Iterable<string>,
  epsAdj: ReadonlyMap<string, readonly CompiledFsmEdge[]>,
): ClosureResult {
  const closed = new Set<string>(seedStates);
  const epsEdges: Array<[string, string]> = [];
  const epsEdgeIds: string[] = [];
  const queue: string[] = [...closed];
  let head = 0;

  while (head < queue.length) {
    const u = queue[head];
    head += 1;
    const out = epsAdj.get(u);
    if (out === undefined) continue;
    for (let i = 0; i < out.length; i += 1) {
      const e = out[i];
      epsEdges.push([e.from, e.to]);
      epsEdgeIds.push(e.id);
      if (!closed.has(e.to)) {
        closed.add(e.to);
        queue.push(e.to);
      }
    }
  }

  return {
    states: [...closed].sort(),
    epsEdges,
    epsEdgeIds,
  };
}

/**
 * S9.4a: Precompiles FSM edge labels into per-state symbol & epsilon adjacency indices
 * with on-demand per-state epsilon closure caching and cycle detection.
 */
export function compileFsm(spec: FsmDsSpec): CompiledFsm {
  const acceptSet = new Set(spec.acceptStates);
  const transitions = new Map<string, Map<string, CompiledFsmEdge[]>>();
  const epsAdj = new Map<string, CompiledFsmEdge[]>();
  let edgeParseCount = 0;

  for (let i = 0; i < spec.edges.length; i += 1) {
    const edge = spec.edges[i];
    const syms = parseTransitionSymbols(edge.label);
    edgeParseCount += 1;
    const compiledEdge: CompiledFsmEdge = { id: edge.id, from: edge.from, to: edge.to };
    const seenSyms = new Set<string>();

    for (let j = 0; j < syms.length; j += 1) {
      const sym = syms[j];
      if (seenSyms.has(sym)) continue;
      seenSyms.add(sym);
      if (sym === EPSILON_SYMBOL) {
        let list = epsAdj.get(edge.from);
        if (list === undefined) {
          list = [];
          epsAdj.set(edge.from, list);
        }
        list.push(compiledEdge);
      } else {
        let bySym = transitions.get(edge.from);
        if (bySym === undefined) {
          bySym = new Map<string, CompiledFsmEdge[]>();
          transitions.set(edge.from, bySym);
        }
        let list = bySym.get(sym);
        if (list === undefined) {
          list = [];
          bySym.set(sym, list);
        }
        list.push(compiledEdge);
      }
    }
  }

  const singleClosureCache = new Map<string, ClosureResult>();
  const closureOfState = (state: string): ClosureResult => {
    const cached = singleClosureCache.get(state);
    if (cached !== undefined) return cached;
    const computed = buildClosureFromAdj([state], epsAdj);
    singleClosureCache.set(state, computed);
    return computed;
  };

  const closureOfStates = (states: Iterable<string>): ClosureResult => {
    const seeds: string[] = [];
    for (const s of states) seeds.push(s);
    if (seeds.length === 0) return { states: [], epsEdges: [], epsEdgeIds: [] };
    if (seeds.length === 1) return closureOfState(seeds[0]);
    return buildClosureFromAdj(seeds, epsAdj);
  };

  return {
    startState: spec.startState,
    acceptSet,
    transitions,
    epsAdj,
    edgeParseCount,
    closureOfState,
    closureOfStates,
  };
}

interface CompiledFsmCacheRecord {
  r: readonly GraphEdgeSpec[];
  n: number;
  s: string;
  a: string;
  c: CompiledFsm;
}

const compiledFsmBySpec = new WeakMap<FsmDsSpec, CompiledFsmCacheRecord>();

export function getCompiledFsm(spec: FsmDsSpec): CompiledFsm {
  const a = spec.acceptStates.join("\u0000");
  const cached = compiledFsmBySpec.get(spec);
  if (
    cached !== undefined
    && cached.r === spec.edges
    && cached.n === spec.edges.length
    && cached.s === spec.startState
    && cached.a === a
  ) {
    return cached.c;
  }
  const c = compileFsm(spec);
  compiledFsmBySpec.set(spec, { r: spec.edges, n: spec.edges.length, s: spec.startState, a, c });
  return c;
}

export function epsilonClosure(
  seedStates: Iterable<string>,
  edges: readonly GraphEdgeSpec[],
): { states: Set<string>; epsEdges: Array<[string, string]> } {
  const closed = new Set<string>(seedStates);
  const epsEdges: Array<[string, string]> = [];
  const queue: string[] = [...closed];
  let head = 0;

  while (head < queue.length) {
    const u = queue[head];
    head += 1;
    for (let i = 0; i < edges.length; i += 1) {
      const e = edges[i];
      if (e.from !== u) continue;
      const syms = parseTransitionSymbols(e.label);
      if (syms.includes(EPSILON_SYMBOL)) {
        epsEdges.push([e.from, e.to]);
        if (!closed.has(e.to)) {
          closed.add(e.to);
          queue.push(e.to);
        }
      }
    }
  }
  return { states: closed, epsEdges };
}

interface SharedInputContext {
  i: string;
  readonly c: readonly string[];
  readonly u: Int32Array;
  readonly s: string;
  readonly l: Locale;
}

function buildUtf16Offsets(chars: readonly string[]): Int32Array {
  const offsets = new Int32Array(chars.length + 1);
  let pos = 0;
  for (let i = 0; i < chars.length; i += 1) {
    offsets[i] = pos;
    pos += chars[i].length;
  }
  offsets[chars.length] = pos;
  return offsets;
}

function formatStates(list: readonly string[]): string {
  return list.length > 0 ? `{${list.join(", ")}}` : "∅";
}

function verdictLabel(v: "running" | "accepted" | "rejected", locale: Locale): string {
  if (v === "accepted") return locale === "en" ? "ACCEPTED" : "已接受 (ACCEPTED)";
  if (v === "rejected") return locale === "en" ? "REJECTED" : "已拒绝 (REJECTED)";
  return "";
}

/**
 * S9.4b: Lightweight O(1)-memory step frame that stores only cursor, active states,
 * and traversed edges/IDs, computing prefix/suffix/title/caption lazily on demand.
 */
class LightweightFsmStep implements FsmStepFrame {
  readonly id: string;
  readonly highlight: string[];
  readonly edges: Array<[string, string]>;
  readonly activeStates: string[];
  readonly traversedEdges: Array<[string, string]>;
  readonly traversedEdgeIds: string[];
  verdict: "running" | "accepted" | "rejected";
  readonly charIndex: number;
  readonly activeSymbol?: string;
  private _c: SharedInputContext;

  constructor(
    ctx: SharedInputContext,
    stepNum: number,
    activeStates: string[],
    traversedEdges: Array<[string, string]>,
    traversedEdgeIds: string[],
    verdict: "running" | "accepted" | "rejected",
    charIndex: number,
    activeSymbol?: string,
  ) {
    this._c = ctx;
    this.id = `fsm-step-${stepNum}`;
    this.activeStates = activeStates;
    this.highlight = activeStates;
    this.traversedEdges = traversedEdges;
    this.edges = traversedEdges;
    this.traversedEdgeIds = traversedEdgeIds;
    this.verdict = verdict;
    this.charIndex = charIndex;
    if (activeSymbol !== undefined) this.activeSymbol = activeSymbol;
  }

  _r(ctx: SharedInputContext, verdict: "running" | "accepted" | "rejected"): LightweightFsmStep {
    return new LightweightFsmStep(
      ctx,
      this.charIndex + 1,
      this.activeStates,
      this.traversedEdges,
      this.traversedEdgeIds,
      verdict,
      this.charIndex,
      this.activeSymbol,
    );
  }

  private _o(): number {
    const endIdx = this.charIndex + 1;
    return endIdx <= 0 ? 0 : (this._c.u[endIdx] ?? this._c.i.length);
  }

  get consumedPrefix(): string {
    return this._c.i.slice(0, this._o());
  }

  get remainingSuffix(): string {
    return this._c.i.slice(this._o());
  }

  get title(): string {
    const { l, c } = this._c;
    const en = l === "en";
    const st = formatStates(this.activeStates);
    if (this.charIndex < 0) {
      if (c.length === 0) return `${en ? "Initial" : "初始状态"} · ${verdictLabel(this.verdict, l)}`;
      return en ? `Start · Active ${st}` : `初始状态 · 激活 ${st}`;
    }
    const tail = this.charIndex === c.length - 1 ? ` · ${verdictLabel(this.verdict, l)}` : "";
    return `${en ? "Read" : "读取"} '${this.activeSymbol ?? ""}' → ${st}${tail}`;
  }

  get caption(): string {
    const { l, c, i, s } = this._c;
    const en = l === "en";
    const st = formatStates(this.activeStates);
    if (this.charIndex < 0) {
      if (this.traversedEdges.length > 0) return `${en ? "ε-closure" : "ε-闭包"}(${s}) = ${st}`;
      const tail = c.length > 0 ? ` · ${en ? "Input" : "输入串"} "${i}"` : (en ? " · Empty input" : " · 空输入串");
      return `${en ? "Start state" : "起始状态"} ${st}${tail}`;
    }
    const ch = this.activeSymbol ?? "";
    if (this.activeStates.length === 0) {
      return en
        ? `No transition on '${ch}'. Machine entered dead state ∅.`
        : `当前状态无 '${ch}' 转移边，进入死状态 ∅。`;
    }
    const a = this.consumedPrefix;
    const b = this.remainingSuffix;
    return en
      ? `Consumed "${a}"${b.length > 0 ? `, remaining "${b}"` : " (end of input)"}. Active: ${st}`
      : `已读取 "${a}"${b.length > 0 ? `，剩余 "${b}"` : "（输入结束）"}。当前激活状态：${st}`;
  }
}

function computeVerdict(
  states: readonly string[],
  acceptSet: ReadonlySet<string>,
  isLast: boolean,
  isInitial: boolean,
): "running" | "accepted" | "rejected" {
  if (isLast) {
    return states.some((s) => acceptSet.has(s)) ? "accepted" : "rejected";
  }
  if (isInitial) return "running";
  return states.length === 0 ? "rejected" : "running";
}

function advanceOneStep(
  compiled: CompiledFsm,
  ctx: SharedInputContext,
  currentStates: readonly string[],
  charIndex: number,
  isLast: boolean,
): { nextStates: string[]; step: LightweightFsmStep } {
  const ch = ctx.c[charIndex];
  const directTargets = new Set<string>();
  const traversedEdges: Array<[string, string]> = [];
  const traversedEdgeIds: string[] = [];

  for (let sIdx = 0; sIdx < currentStates.length; sIdx += 1) {
    const bySym = compiled.transitions.get(currentStates[sIdx]);
    if (bySym === undefined) continue;
    const matched = bySym.get(ch);
    if (matched === undefined) continue;
    for (let eIdx = 0; eIdx < matched.length; eIdx += 1) {
      const edge = matched[eIdx];
      directTargets.add(edge.to);
      traversedEdges.push([edge.from, edge.to]);
      traversedEdgeIds.push(edge.id);
    }
  }

  const closure = compiled.closureOfStates(directTargets);
  for (let i = 0; i < closure.epsEdges.length; i += 1) {
    traversedEdges.push(closure.epsEdges[i]);
    traversedEdgeIds.push(closure.epsEdgeIds[i]);
  }

  const nextStates = [...closure.states];
  const verdict = computeVerdict(nextStates, compiled.acceptSet, isLast, false);
  const step = new LightweightFsmStep(
    ctx,
    charIndex + 1,
    nextStates,
    traversedEdges,
    traversedEdgeIds,
    verdict,
    charIndex,
    ch,
  );
  return { nextStates, step };
}

/**
 * Deterministic DFA + ε-NFA subset-construction step-by-step simulator.
 * Uses precompiled adjacency indices (S9.4a) and lightweight lazy step frames (S9.4b).
 */
export function simulateFsm(
  spec: FsmDsSpec,
  input: string,
  locale: Locale = "zh",
): FsmSimulationResult {
  return simulateFsmIncremental(spec, input, null, locale);
}

/**
 * S9.4b: Incremental FSM simulator that reuses the common code-point prefix when
 * the compiled graph and locale match, avoiding full re-simulation on append/edit.
 */
export function simulateFsmIncremental(
  spec: FsmDsSpec,
  input: string,
  previous: FsmSimulationResult | null,
  locale: Locale = "zh",
): FsmSimulationResult {
  const compiled = getCompiledFsm(spec);
  const chars = Array.from(input);
  const utf16Offsets = buildUtf16Offsets(chars);
  const ctx: SharedInputContext = {
    i: input,
    c: chars,
    u: utf16Offsets,
    s: compiled.startState,
    l: locale,
  };

  let commonPrefix = 0;
  const canReuse = previous !== null
    && previous.compiled === compiled
    && previous.locale === locale
    && previous.chars !== undefined
    && previous.steps.length === previous.chars.length + 1;

  if (canReuse && previous.chars !== undefined) {
    const prevChars = previous.chars;
    const limit = Math.min(prevChars.length, chars.length);
    while (commonPrefix < limit && prevChars[commonPrefix] === chars[commonPrefix]) {
      commonPrefix += 1;
    }
  }

  const steps = new Array<FsmStepFrame>(chars.length + 1);
  let currentStates: string[];

  if (canReuse && commonPrefix > 0) {
    for (let k = 0; k <= commonPrefix; k += 1) {
      const prevStep = previous.steps[k] as LightweightFsmStep;
      const isInitial = k === 0;
      const isLast = k === chars.length;
      const verdict = computeVerdict(prevStep.activeStates, compiled.acceptSet, isLast, isInitial);
      steps[k] = prevStep._r(ctx, verdict);
    }
    currentStates = [...steps[commonPrefix].activeStates];
  } else {
    const initClosure = compiled.closureOfState(compiled.startState);
    currentStates = [...initClosure.states];
    const initVerdict = computeVerdict(currentStates, compiled.acceptSet, chars.length === 0, true);
    steps[0] = new LightweightFsmStep(
      ctx,
      0,
      currentStates,
      [...initClosure.epsEdges],
      [...initClosure.epsEdgeIds],
      initVerdict,
      -1,
    );
    commonPrefix = 0;
  }

  for (let i = commonPrefix; i < chars.length; i += 1) {
    const { nextStates, step } = advanceOneStep(compiled, ctx, currentStates, i, i === chars.length - 1);
    currentStates = nextStates;
    steps[i + 1] = step;
  }

  const finalStates = [...currentStates];
  const accepted = finalStates.some((s) => compiled.acceptSet.has(s));
  return {
    input,
    accepted,
    finalStates,
    steps,
    chars,
    compiled,
    locale,
  };
}
