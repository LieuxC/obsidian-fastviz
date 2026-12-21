import { LIMITS } from "./limits";

export type ImplicitEdgeUnresolvedReason =
  | "non-finite-endpoint"
  | "non-finite-sample"
  | "diverging"
  | "discontinuity"
  | "budget-exhausted"
  | "max-iterations";

export type ImplicitEdgeResult =
  | {
      status: "root";
      t: number;
      residual: number;
      evaluations: number;
      exactEndpoint?: "start" | "end" | "both";
    }
  | {
      status: "none";
      evaluations: number;
    }
  | {
      status: "unresolved";
      reason: ImplicitEdgeUnresolvedReason;
      evaluations: number;
    };

export interface ResolveImplicitEdgeOptions {
  residualRelTol?: number;
  collapseRelTol?: number;
  maxIterations?: number;
  divergeStreakLimit?: number;
}

function normalizedSecantFraction(gLo: number, gHi: number): number {
  const aLo = Math.abs(gLo);
  const aHi = Math.abs(gHi);
  const maxAbs = Math.max(aLo, aHi);
  if (!(maxAbs > 0) || !Number.isFinite(maxAbs)) return 0.5;
  const uLo = aLo / maxAbs;
  const uHi = aHi / maxAbs;
  const denom = uLo + uHi;
  if (!(denom > 0) || !Number.isFinite(denom)) return 0.5;
  return uLo / denom;
}

function sameStrictSign(a: number, b: number): boolean {
  return (a > 0 && b > 0) || (a < 0 && b < 0);
}

/**
 * Pure scale-invariant edge root resolver shared by 2D Marching Squares and 3D Marching Tetrahedra.
 *
 * Given shifted field values g0 = F(p0) - iso and g1 = F(p1) - iso at edge endpoints t=0 and t=1,
 * an evaluator `evaluateAt(t)` returning g(p0 + t * (p1 - p0)), and a remaining evaluation budget:
 * - Excludes non-finite endpoints (unresolved).
 * - Handles exact endpoint hits (g0 === 0, g1 === 0) and double-zero edges deterministically.
 * - Returns "none" for strictly same-sign finite endpoints.
 * - For opposite-sign endpoints, performs scale-normalized interpolation + residual verification
 *   with safeguarded secant/bisection refinement.
 * - Never confirms a root merely because the bracket is narrow or denominator is small:
 *   poles (diverging magnitude), step discontinuities (residual stays near jump height),
 *   non-finite interior evaluations, and exhausted budgets all return "unresolved".
 */
export function resolveImplicitEdge(
  g0: number,
  g1: number,
  evaluateAt: (t: number) => number,
  remainingBudget: number,
  options?: ResolveImplicitEdgeOptions,
): ImplicitEdgeResult {
  if (!Number.isFinite(g0) || !Number.isFinite(g1)) {
    return { status: "unresolved", reason: "non-finite-endpoint", evaluations: 0 };
  }

  if (g0 === 0 && g1 === 0) {
    return { status: "root", t: 0.5, residual: 0, evaluations: 0, exactEndpoint: "both" };
  }
  if (g0 === 0) {
    return { status: "root", t: 0, residual: 0, evaluations: 0, exactEndpoint: "start" };
  }
  if (g1 === 0) {
    return { status: "root", t: 1, residual: 0, evaluations: 0, exactEndpoint: "end" };
  }

  if (sameStrictSign(g0, g1)) {
    return { status: "none", evaluations: 0 };
  }

  const maxIterations = Math.max(1, Math.floor(options?.maxIterations ?? LIMITS.implicitEdgeMaxIterations));
  const allowedBudget = Number.isFinite(remainingBudget) ? Math.max(0, Math.floor(remainingBudget)) : maxIterations;
  if (allowedBudget <= 0) {
    return { status: "unresolved", reason: "budget-exhausted", evaluations: 0 };
  }

  const residualRelTol = options?.residualRelTol ?? LIMITS.implicitEdgeResidualRelTol;
  const collapseRelTol = options?.collapseRelTol ?? LIMITS.implicitEdgeCollapseRelTol;
  const divergeStreakLimit = Math.max(2, Math.floor(options?.divergeStreakLimit ?? LIMITS.implicitEdgeDivergeStreak));

  const abs0 = Math.abs(g0);
  const abs1 = Math.abs(g1);
  const initialScale = Math.max(abs0, abs1);
  const minInitialAbs = Math.min(abs0, abs1);

  let lo = 0;
  let hi = 1;
  let gLo = g0;
  let gHi = g1;
  let wLo = 1;
  let wHi = 1;

  let evaluations = 0;
  let divergeStreak = 0;
  let sameSideStreak = 0;
  let lastReplacedSide: "lo" | "hi" | null = null;
  let forceNextBisection = false;
  let bestInteriorAbs = Number.POSITIVE_INFINITY;
  let prevBracketMin = minInitialAbs;

  const evalCap = Math.min(maxIterations, allowedBudget);

  for (let iter = 0; iter < evalCap; iter += 1) {
    const span = hi - lo;
    if (span <= 8 * Number.EPSILON) {
      const bracketMax = Math.max(Math.abs(gLo), Math.abs(gHi));
      if (bracketMax <= collapseRelTol * initialScale) {
        const bestT = Math.abs(gLo) <= Math.abs(gHi) ? lo : hi;
        return {
          status: "root",
          t: bestT,
          residual: Math.min(Math.abs(gLo), Math.abs(gHi)),
          evaluations,
        };
      }
      return { status: "unresolved", reason: "discontinuity", evaluations };
    }

    let t: number;
    let usedBisection = false;
    if (forceNextBisection || sameSideStreak >= 3) {
      t = lo + span * 0.5;
      usedBisection = true;
    } else {
      const alpha = normalizedSecantFraction(wLo * gLo, wHi * gHi);
      const cand = lo + span * alpha;
      if (cand > lo && cand < hi) {
        t = cand;
      } else {
        t = lo + span * 0.5;
        usedBisection = true;
      }
    }

    const gm = evaluateAt(t);
    evaluations += 1;

    if (!Number.isFinite(gm)) {
      return { status: "unresolved", reason: "non-finite-sample", evaluations };
    }

    const absGm = Math.abs(gm);
    const bracketDecayed = Math.max(Math.abs(gLo), Math.abs(gHi)) <= 0.6 * initialScale;
    if (
      gm === 0
      || (absGm <= residualRelTol * initialScale && (absGm <= 0.1 * minInitialAbs || bracketDecayed))
    ) {
      return {
        status: "root",
        t,
        residual: absGm,
        evaluations,
      };
    }

    const prevBest = bestInteriorAbs;
    if (absGm < bestInteriorAbs) {
      bestInteriorAbs = absGm;
    }

    // Update opposite-sign bracket with Illinois damping on the retained endpoint
    const replaceLo = sameStrictSign(gLo, gm);
    if (replaceLo) {
      lo = t;
      gLo = gm;
      wLo = 1;
      if (lastReplacedSide === "lo") {
        sameSideStreak += 1;
        wHi *= 0.5;
      } else {
        sameSideStreak = 1;
        wHi = 1;
      }
      lastReplacedSide = "lo";
    } else {
      hi = t;
      gHi = gm;
      wHi = 1;
      if (lastReplacedSide === "hi") {
        sameSideStreak += 1;
        wLo *= 0.5;
      } else {
        sameSideStreak = 1;
        wLo = 1;
      }
      lastReplacedSide = "hi";
    }
    if (usedBisection) {
      wLo = 1;
      wHi = 1;
      sameSideStreak = 0;
    }

    const currBracketMin = Math.min(Math.abs(gLo), Math.abs(gHi));
    const improved = absGm < Math.min(prevBest, minInitialAbs) * 0.5;
    // After a bisection step, allow Illinois secant on the newly tightened bracket;
    // force bisection if a secant step blew up or failed to reduce residual on a pole/jump.
    forceNextBisection = !usedBisection && absGm >= Math.min(prevBest, minInitialAbs);

    // Detect poles / divergence: magnitude grows while never improving below initial endpoints
    const noResidualImprovement = bestInteriorAbs >= minInitialAbs * 0.99;
    const magnitudeGrowing = absGm > initialScale || currBracketMin > prevBracketMin * 1.1;
    if (noResidualImprovement && magnitudeGrowing) {
      divergeStreak += 1;
      if (divergeStreak >= divergeStreakLimit) {
        return { status: "unresolved", reason: "diverging", evaluations };
      }
    } else if (improved) {
      divergeStreak = 0;
    }

    prevBracketMin = currBracketMin;
  }

  // Final check if bracket collapsed right on the last evaluation
  if (hi - lo <= 8 * Number.EPSILON) {
    const bracketMax = Math.max(Math.abs(gLo), Math.abs(gHi));
    if (bracketMax <= collapseRelTol * initialScale) {
      const bestT = Math.abs(gLo) <= Math.abs(gHi) ? lo : hi;
      return {
        status: "root",
        t: bestT,
        residual: Math.min(Math.abs(gLo), Math.abs(gHi)),
        evaluations,
      };
    }
    return { status: "unresolved", reason: "discontinuity", evaluations };
  }

  return {
    status: "unresolved",
    reason: allowedBudget < maxIterations ? "budget-exhausted" : "max-iterations",
    evaluations,
  };
}
