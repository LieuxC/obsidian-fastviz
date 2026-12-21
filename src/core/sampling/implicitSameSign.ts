import type { ImplicitEdgeResult } from "./implicitEdge";
import { LIMITS } from "./limits";

const GOLDEN_RATIO_CONJ = 0.3819660112501051; // (3 - sqrt(5)) / 2

function sameStrictSign(a: number, b: number): boolean {
  return (a > 0 && b > 0) || (a < 0 && b < 0);
}

/**
 * Isolated experimental detector for same-sign even-multiplicity roots along a 1D grid edge.
 *
 * Preconditions:
 * - g0, g1 are finite and share the same strict sign (both > 0 or both < 0).
 * - gPrev / gNext (optional immediate 1D neighbor values along the same grid axis) support
 *   a local valley check so flat/monotone regions are rejected in 0 extra evaluations.
 *
 * Method:
 * 1. Check optional 1D neighborhood valley support (prevents flat/constant or ramp edges).
 * 2. Probe midpoint t = 0.5; require either midpoint dip or strictly interior convex vertex.
 * 3. Run bounded parabolic + golden-section minimization on |g(t)| in [0, 1].
 * 4. Confirm a root ONLY if the converged interior minimum satisfies both:
 *    - |g(t*)| <= zeroRelTol * (max(|g0|, |g1|) - |g(t*)|)
 *    - |g(t*)| <= zeroRelTol * neighborScale
 *    Positive-offset valleys like (x - 0.03)^2 + 1e-6 converge to a strictly positive minimum
 *    and are rejected cleanly as "none" (never confirmed as a root).
 */
export function resolveSameSignEdgeRoot(
  g0: number,
  g1: number,
  evaluateAt: (t: number) => number,
  remainingBudget: number,
  options?: {
    gPrev?: number;
    gNext?: number;
    zeroRelTol?: number;
    maxIterations?: number;
  },
): ImplicitEdgeResult {
  if (!Number.isFinite(g0) || !Number.isFinite(g1)) {
    return { status: "unresolved", reason: "non-finite-endpoint", evaluations: 0 };
  }
  if (!sameStrictSign(g0, g1)) {
    return { status: "none", evaluations: 0 };
  }

  const sign = g0 > 0 ? 1 : -1;
  const y0 = Math.abs(g0);
  const y1 = Math.abs(g1);
  const endMax = Math.max(y0, y1);
  const endMin = Math.min(y0, y1);
  if (!(endMax > 0)) {
    return { status: "none", evaluations: 0 };
  }

  // Optional 1D neighbor valley filter (0 extra evaluations):
  // For any even-order zero touching inside [0, 1], neighbors one step outside must rise steeply
  // (for quadratic t^2, max(yPrev, yNext) / min(y0, y1) >= 9). Reject flat, monotone, or shallow
  // positive-valley edges (like chords outside a sphere) before spending any evaluation budget.
  const gPrev = options?.gPrev;
  const gNext = options?.gNext;
  let neighborScale = endMax;
  let hasNeighbor = false;
  let neighborMax = 0;
  if (gPrev !== undefined && Number.isFinite(gPrev)) {
    if (gPrev * sign >= 0) {
      const yPrev = Math.abs(gPrev);
      if (yPrev < y0) return { status: "none", evaluations: 0 };
      hasNeighbor = true;
      if (yPrev > neighborMax) neighborMax = yPrev;
      if (yPrev > neighborScale) neighborScale = yPrev;
    }
  }
  if (gNext !== undefined && Number.isFinite(gNext)) {
    if (gNext * sign >= 0) {
      const yNext = Math.abs(gNext);
      if (yNext < y1) return { status: "none", evaluations: 0 };
      hasNeighbor = true;
      if (yNext > neighborMax) neighborMax = yNext;
      if (yNext > neighborScale) neighborScale = yNext;
    }
  }
  if (hasNeighbor && neighborMax < 2.5 * endMin) {
    return { status: "none", evaluations: 0 };
  }
  if (!hasNeighbor && y0 === y1) {
    return { status: "none", evaluations: 0 };
  }

  const maxIterations = Math.max(4, Math.floor(options?.maxIterations ?? LIMITS.implicitSameSignMaxIterations));
  const allowedBudget = Number.isFinite(remainingBudget) ? Math.max(0, Math.floor(remainingBudget)) : maxIterations;
  if (allowedBudget <= 0) {
    return { status: "unresolved", reason: "budget-exhausted", evaluations: 0 };
  }

  const zeroRelTol = options?.zeroRelTol ?? LIMITS.implicitSameSignZeroRelTol;
  let evaluations = 0;

  // Step 1: Midpoint probe
  const gmRaw = evaluateAt(0.5);
  evaluations += 1;
  if (!Number.isFinite(gmRaw)) {
    return { status: "unresolved", reason: "non-finite-sample", evaluations };
  }
  if (gmRaw === 0) {
    return { status: "root", t: 0.5, residual: 0, evaluations };
  }
  // If midpoint flipped sign, this edge actually has an undetected pair of opposite-sign crossings
  if (gmRaw * sign < 0) {
    return { status: "unresolved", reason: "discontinuity", evaluations };
  }

  const ym = Math.abs(gmRaw);
  // Require strict interior curvature (either midpoint dips below both endpoints,
  // or the quadratic through (0, y0), (0.5, ym), (1, y1) has its minimum strictly inside (0, 1)).
  const secondDiff = y0 - 2 * ym + y1;
  if (!(secondDiff > 0)) {
    return { status: "none", evaluations };
  }
  const quadVertex = 0.5 + 0.25 * (y0 - y1) / secondDiff;
  const hasInteriorDip = ym < endMin || (quadVertex > 0.001 && quadVertex < 0.999);
  if (!hasInteriorDip) {
    return { status: "none", evaluations };
  }

  // Step 2: Bounded Brent-style parabolic + golden-section minimization on [a, b]
  let a = 0;
  let b = 1;
  let x = 0.5;
  let fx = ym;
  let w = y0 <= y1 ? 0 : 1;
  let fw = Math.min(y0, y1);
  let v = y0 <= y1 ? 1 : 0;
  let fv = Math.max(y0, y1);

  const evalCap = Math.min(maxIterations, allowedBudget);

  // Immediately evaluate the quadratic vertex if it is distinct from 0.5
  let firstCandidate: number | null =
    quadVertex > 1e-6 && quadVertex < 1 - 1e-6 && Math.abs(quadVertex - 0.5) > 1e-4
      ? quadVertex
      : null;

  while (evaluations < evalCap) {
    const localVar = endMax - fx;
    if (localVar > 0 && fx <= zeroRelTol * localVar && fx <= zeroRelTol * neighborScale) {
      return { status: "root", t: x, residual: fx, evaluations };
    }

    const tol = 1e-8;
    if (b - a <= tol) {
      // Converged to a strictly positive interior minimum -> positive offset, NOT a root
      return { status: "none", evaluations };
    }

    let u: number;
    if (firstCandidate !== null) {
      u = firstCandidate;
      firstCandidate = null;
    } else {
      // Parabolic fit through (v, fv), (w, fw), (x, fx)
      const r = (x - w) * (fx - fv);
      const q = (x - v) * (fx - fw);
      const p = (x - v) * q - (x - w) * r;
      const denom = 2 * (q - r);
      const mid = 0.5 * (a + b);
      let cand = Number.NaN;
      if (Math.abs(denom) > 0 && Number.isFinite(p / denom)) {
        const step = -p / denom;
        const next = x + step;
        if (next > a + 1e-9 && next < b - 1e-9 && Math.abs(next - x) > 1e-11) {
          cand = next;
        }
      }
      if (Number.isFinite(cand)) {
        u = cand;
      } else {
        // Golden-section step into the larger sub-interval
        u = x >= mid ? x - GOLDEN_RATIO_CONJ * (x - a) : x + GOLDEN_RATIO_CONJ * (b - x);
      }
    }

    const guRaw = evaluateAt(u);
    evaluations += 1;
    if (!Number.isFinite(guRaw)) {
      return { status: "unresolved", reason: "non-finite-sample", evaluations };
    }
    if (guRaw === 0) {
      return { status: "root", t: u, residual: 0, evaluations };
    }
    if (guRaw * sign < 0) {
      return { status: "unresolved", reason: "discontinuity", evaluations };
    }

    const fu = Math.abs(guRaw);
    if (fu <= fx) {
      if (u < x) b = x;
      else a = x;
      v = w; fv = fw;
      w = x; fw = fx;
      x = u; fx = fu;
    } else {
      if (u < x) a = u;
      else b = u;
      if (fu <= fw || w === x) {
        v = w; fv = fw;
        w = u; fw = fu;
      } else if (fu <= fv || v === x || v === w) {
        v = u; fv = fu;
      }
    }
  }

  const finalLocalVar = endMax - fx;
  if (finalLocalVar > 0 && fx <= zeroRelTol * finalLocalVar && fx <= zeroRelTol * neighborScale) {
    return { status: "root", t: x, residual: fx, evaluations };
  }
  if (b - a <= 1e-6) {
    return { status: "none", evaluations };
  }
  return {
    status: "unresolved",
    reason: allowedBudget < maxIterations ? "budget-exhausted" : "max-iterations",
    evaluations,
  };
}
