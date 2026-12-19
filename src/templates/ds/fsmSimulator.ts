import type { Locale } from "../../core/i18n";
import type { DsStepSpec, FsmDsSpec, GraphEdgeSpec } from "./schema";

export const EPSILON_SYMBOL = "ε";

export interface FsmStepFrame extends DsStepSpec {
  activeStates: string[];
  traversedEdges: Array<[string, string]>;
  consumedPrefix: string;
  remainingSuffix: string;
  verdict: "running" | "accepted" | "rejected";
  charIndex: number;
  activeSymbol?: string;
}

export interface FsmSimulationResult {
  input: string;
  accepted: boolean;
  finalStates: string[];
  steps: FsmStepFrame[];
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

export function epsilonClosure(
  seedStates: Iterable<string>,
  edges: readonly GraphEdgeSpec[],
): { states: Set<string>; epsEdges: Array<[string, string]> } {
  const closed = new Set<string>(seedStates);
  const epsEdges: Array<[string, string]> = [];
  const queue: string[] = [...closed];

  while (queue.length > 0) {
    const u = queue.shift()!;
    for (const e of edges) {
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

/**
 * Deterministic DFA + ε-NFA subset-construction step-by-step simulator.
 */
export function simulateFsm(
  spec: FsmDsSpec,
  input: string,
  locale: Locale = "zh",
): FsmSimulationResult {
  const acceptSet = new Set(spec.acceptStates);
  const chars = [...input];
  const steps: FsmStepFrame[] = [];

  const initClosure = epsilonClosure([spec.startState], spec.edges);
  let currentStates = initClosure.states;
  const sortedInit = [...currentStates].sort();
  const initAccepted = sortedInit.some((s) => acceptSet.has(s));
  const initVerdict: "running" | "accepted" | "rejected" = chars.length === 0
    ? (initAccepted ? "accepted" : "rejected")
    : "running";

  const formatStates = (list: readonly string[]): string => (list.length > 0 ? `{${list.join(", ")}}` : "∅");
  const verdictLabel = (v: "running" | "accepted" | "rejected"): string => {
    if (v === "accepted") return locale === "en" ? "ACCEPTED" : "已接受 (ACCEPTED)";
    if (v === "rejected") return locale === "en" ? "REJECTED" : "已拒绝 (REJECTED)";
    return "";
  };

  steps.push({
    id: "fsm-step-0",
    title: locale === "en"
      ? (chars.length === 0 ? `Initial · ${verdictLabel(initVerdict)}` : `Start · Active ${formatStates(sortedInit)}`)
      : (chars.length === 0 ? `初始状态 · ${verdictLabel(initVerdict)}` : `初始状态 · 激活 ${formatStates(sortedInit)}`),
    caption: locale === "en"
      ? (initClosure.epsEdges.length > 0
          ? `ε-closure(${spec.startState}) = ${formatStates(sortedInit)}`
          : `Start state ${formatStates(sortedInit)}${chars.length > 0 ? ` · Input "${input}"` : " · Empty input"}`)
      : (initClosure.epsEdges.length > 0
          ? `ε-闭包(${spec.startState}) = ${formatStates(sortedInit)}`
          : `起始状态 ${formatStates(sortedInit)}${chars.length > 0 ? ` · 输入串 "${input}"` : " · 空输入串"}`),
    highlight: sortedInit,
    edges: initClosure.epsEdges,
    activeStates: sortedInit,
    traversedEdges: initClosure.epsEdges,
    consumedPrefix: "",
    remainingSuffix: input,
    verdict: initVerdict,
    charIndex: -1,
  });

  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i]!;
    const directTargets = new Set<string>();
    const traversedEdges: Array<[string, string]> = [];

    for (const state of currentStates) {
      for (const edge of spec.edges) {
        if (edge.from !== state) continue;
        const syms = parseTransitionSymbols(edge.label);
        if (syms.includes(ch)) {
          directTargets.add(edge.to);
          traversedEdges.push([edge.from, edge.to]);
        }
      }
    }

    const closure = epsilonClosure(directTargets, spec.edges);
    for (const epsEdge of closure.epsEdges) {
      traversedEdges.push(epsEdge);
    }

    currentStates = closure.states;
    const sortedNext = [...currentStates].sort();
    const isLast = i === chars.length - 1;
    const isAccepted = sortedNext.some((s) => acceptSet.has(s));
    const verdict: "running" | "accepted" | "rejected" = isLast
      ? (isAccepted ? "accepted" : "rejected")
      : (sortedNext.length === 0 ? "rejected" : "running");

    const consumed = chars.slice(0, i + 1).join("");
    const remaining = chars.slice(i + 1).join("");

    const title = locale === "en"
      ? `Read '${ch}' → ${formatStates(sortedNext)}${isLast ? ` · ${verdictLabel(verdict)}` : ""}`
      : `读取 '${ch}' → ${formatStates(sortedNext)}${isLast ? ` · ${verdictLabel(verdict)}` : ""}`;

    const caption = locale === "en"
      ? (sortedNext.length === 0
          ? `No transition on '${ch}'. Machine entered dead state ∅.`
          : `Consumed "${consumed}"${remaining.length > 0 ? `, remaining "${remaining}"` : " (end of input)"}. Active: ${formatStates(sortedNext)}`)
      : (sortedNext.length === 0
          ? `当前状态无 '${ch}' 转移边，进入死状态 ∅。`
          : `已读取 "${consumed}"${remaining.length > 0 ? `，剩余 "${remaining}"` : "（输入结束）"}。当前激活状态：${formatStates(sortedNext)}`);

    steps.push({
      id: `fsm-step-${i + 1}`,
      title,
      caption,
      highlight: sortedNext,
      edges: traversedEdges,
      activeStates: sortedNext,
      traversedEdges,
      consumedPrefix: consumed,
      remainingSuffix: remaining,
      verdict,
      charIndex: i,
      activeSymbol: ch,
    });
  }

  const finalStates = [...currentStates].sort();
  const accepted = finalStates.some((s) => acceptSet.has(s));
  return {
    input,
    accepted,
    finalStates,
    steps,
  };
}
