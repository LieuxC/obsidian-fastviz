import type { VennCircleShape } from "./schema";

export interface EulerSolverInput {
  /** Inclusive cardinalities of each set (length 2 or 3). */
  readonly setSizes: readonly number[];
  /** Symmetric pairwise inclusive intersection sizes: pairwise[i][j] = |S_i ∩ S_j|. */
  readonly pairwise: readonly (readonly number[])[];
  /** Target bounding box inside the SVG viewport. */
  readonly box: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
}

export interface EulerSolverOutput {
  readonly circles: readonly VennCircleShape[];
  /** Maximum relative error |achievedLensArea - targetLensArea| / max(1, targetMinSetArea) across all pairs. */
  readonly maxRelativeError: number;
}

const EPS = 1e-9;

/**
 * Exact intersection area of two circles with radii r1, r2 separated by center distance d.
 * Strictly monotonically decreasing for d ∈ [|r1 - r2|, r1 + r2].
 */
export function circleIntersectionArea(r1: number, r2: number, d: number): number {
  if (r1 <= 0 || r2 <= 0) return 0;
  if (d >= r1 + r2) return 0;
  const rMin = Math.min(r1, r2);
  const rMax = Math.max(r1, r2);
  if (d <= rMax - rMin) {
    return Math.PI * rMin * rMin;
  }
  const d2 = d * d;
  const r1Sq = r1 * r1;
  const r2Sq = r2 * r2;
  const cosAlpha = Math.max(-1, Math.min(1, (d2 + r1Sq - r2Sq) / (2 * d * r1)));
  const cosBeta = Math.max(-1, Math.min(1, (d2 + r2Sq - r1Sq) / (2 * d * r2)));
  const part1 = r1Sq * Math.acos(cosAlpha);
  const part2 = r2Sq * Math.acos(cosBeta);
  const term = Math.max(0, (-d + r1 + r2) * (d + r1 - r2) * (d - r1 + r2) * (d + r1 + r2));
  const part3 = 0.5 * Math.sqrt(term);
  return part1 + part2 - part3;
}

/**
 * Solve center-to-center distance `d` between two circles of radii `r1`, `r2`
 * such that their overlap area equals `targetOverlap` (in the same area units as π r^2).
 *
 * Special cases:
 * - Full containment (targetOverlap >= min(π r1^2, π r2^2) - eps):
 *   returns an interior offset `|r1 - r2| * 0.42` so the smaller circle rests visibly inside
 *   the larger circle with generous room for the outer ring label.
 * - Completely disjoint (targetOverlap <= eps):
 *   returns `r1 + r2 + gap` so the two circles are clearly separated.
 */
export function solveCircleDistance(
  r1: number,
  r2: number,
  targetOverlap: number,
  disjointGap?: number,
): number {
  const minArea = Math.PI * Math.min(r1, r2) * Math.min(r1, r2);
  const gap = disjointGap ?? Math.max(0.18 * Math.min(r1, r2), 0.12 * Math.max(r1, r2));

  if (targetOverlap <= EPS) {
    return r1 + r2 + gap;
  }
  if (targetOverlap >= minArea - EPS * Math.max(1, minArea)) {
    return Math.abs(r1 - r2) * 0.42;
  }

  let lo = Math.abs(r1 - r2);
  let hi = r1 + r2;
  // 48 steps of bisection gives ~2^-48 ≈ 3.5e-15 relative precision.
  for (let step = 0; step < 48; step += 1) {
    const mid = 0.5 * (lo + hi);
    const area = circleIntersectionArea(r1, r2, mid);
    if (area > targetOverlap) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return 0.5 * (lo + hi);
}

interface Point2D {
  x: number;
  y: number;
}

function initialThreeCirclePositions(d01: number, d02: number, d12: number): [Point2D, Point2D, Point2D] {
  const p0: Point2D = { x: -0.5 * d01, y: 0 };
  const p1: Point2D = { x: 0.5 * d01, y: 0 };

  if (d01 <= 1e-6) {
    // Circles 0 and 1 are concentric; place circle 2 to the right/above.
    return [p0, p1, { x: d02, y: 0 }];
  }

  // Exact triangle intersection when triangle inequality holds, clamped cleanly otherwise.
  const xLocal = (d02 * d02 - d12 * d12 + d01 * d01) / (2 * d01);
  const ySq = d02 * d02 - xLocal * xLocal;
  const yLocal = ySq > 1e-8 ? -Math.sqrt(ySq) : -Math.max(0.05, 0.25 * Math.min(d02, d12));
  const p2: Point2D = { x: p0.x + xLocal, y: yLocal };
  return [p0, p1, p2];
}

function optimizeThreeCirclePositions(
  initial: [Point2D, Point2D, Point2D],
  targets: readonly [number, number, number],
): [Point2D, Point2D, Point2D] {
  const pts: [Point2D, Point2D, Point2D] = [
    { ...initial[0] },
    { ...initial[1] },
    { ...initial[2] },
  ];
  const pairs: ReadonlyArray<readonly [number, number, number]> = [
    [0, 1, targets[0]],
    [0, 2, targets[1]],
    [1, 2, targets[2]],
  ];

  // Deterministic damped gradient descent minimizing sum_{i<j} (||c_i - c_j|| - d_ij)^2.
  const steps = 150;
  for (let iter = 0; iter < steps; iter += 1) {
    const lr = 0.22 * (1 - 0.55 * (iter / steps));
    const gx = [0, 0, 0];
    const gy = [0, 0, 0];

    for (const [i, j, target] of pairs) {
      const pi = pts[i]!;
      const pj = pts[j]!;
      let dx = pj.x - pi.x;
      let dy = pj.y - pi.y;
      let dist = Math.hypot(dx, dy);
      if (dist < 1e-7) {
        // Deterministic symmetry breaker if two centers coincide while target > 0.
        if (target > 1e-6) {
          const angle = (i * 2.1 + j * 1.3);
          dx = Math.cos(angle) * 1e-4;
          dy = Math.sin(angle) * 1e-4;
          dist = 1e-4;
        } else {
          continue;
        }
      }
      const err = dist - target;
      const ux = dx / dist;
      const uy = dy / dist;
      gx[i]! -= err * ux;
      gy[i]! -= err * uy;
      gx[j]! += err * ux;
      gy[j]! += err * uy;
    }

    for (let k = 0; k < 3; k += 1) {
      pts[k]!.x -= lr * gx[k]!;
      pts[k]!.y -= lr * gy[k]!;
    }
  }

  return pts;
}

export function solveEulerLayout(input: EulerSolverInput): EulerSolverOutput {
  const n = input.setSizes.length;
  // Normalize areas so the largest set has radius 1.0 (area = π).
  const positiveSizes = input.setSizes.map((v) => Math.max(0, v));
  const maxSize = Math.max(1e-6, ...positiveSizes);
  const areaScale = Math.PI / maxSize;

  // Give zero-size sets a tiny visual floor so they remain inspectable if present.
  const radii = positiveSizes.map((s) => (s > 0 ? Math.sqrt((s * areaScale) / Math.PI) : 0.16));

  let unitCenters: Point2D[];

  if (n === 2) {
    const overlap01 = Math.max(0, Math.min(positiveSizes[0]!, positiveSizes[1]!, input.pairwise[0]?.[1] ?? 0));
    const d01 = solveCircleDistance(radii[0]!, radii[1]!, overlap01 * areaScale);
    unitCenters = [
      { x: -0.5 * d01, y: 0 },
      { x: 0.5 * d01, y: 0 },
    ];
  } else {
    const o01 = Math.max(0, Math.min(positiveSizes[0]!, positiveSizes[1]!, input.pairwise[0]?.[1] ?? 0));
    const o02 = Math.max(0, Math.min(positiveSizes[0]!, positiveSizes[2]!, input.pairwise[0]?.[2] ?? 0));
    const o12 = Math.max(0, Math.min(positiveSizes[1]!, positiveSizes[2]!, input.pairwise[1]?.[2] ?? 0));

    const d01 = solveCircleDistance(radii[0]!, radii[1]!, o01 * areaScale);
    const d02 = solveCircleDistance(radii[0]!, radii[2]!, o02 * areaScale);
    const d12 = solveCircleDistance(radii[1]!, radii[2]!, o12 * areaScale);

    const init = initialThreeCirclePositions(d01, d02, d12);
    unitCenters = optimizeThreeCirclePositions(init, [d01, d02, d12]);
  }

  // Compute pairwise relative area error before viewport scaling (scale-invariant).
  let maxRelativeError = 0;
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      const pi = unitCenters[i]!;
      const pj = unitCenters[j]!;
      const dist = Math.hypot(pj.x - pi.x, pj.y - pi.y);
      const achievedArea = circleIntersectionArea(radii[i]!, radii[j]!, dist);
      const targetSize = Math.max(0, Math.min(positiveSizes[i]!, positiveSizes[j]!, input.pairwise[i]?.[j] ?? 0));
      const targetArea = targetSize * areaScale;
      const denom = Math.max(1e-6, Math.min(positiveSizes[i]!, positiveSizes[j]!) * areaScale);
      const relErr = Math.abs(achievedArea - targetArea) / denom;
      if (relErr > maxRelativeError) maxRelativeError = relErr;
    }
  }

  // Fit unit circles cleanly into the target viewport box with padding for outer set labels.
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < n; i += 1) {
    const c = unitCenters[i]!;
    const r = radii[i]!;
    minX = Math.min(minX, c.x - r);
    maxX = Math.max(maxX, c.x + r);
    minY = Math.min(minY, c.y - r);
    maxY = Math.max(maxY, c.y + r);
  }

  const spanX = Math.max(1e-4, maxX - minX);
  const spanY = Math.max(1e-4, maxY - minY);
  const scale = Math.min(input.box.width / spanX, input.box.height / spanY);
  const midX = 0.5 * (minX + maxX);
  const midY = 0.5 * (minY + maxY);
  const targetMidX = input.box.x + 0.5 * input.box.width;
  const targetMidY = input.box.y + 0.5 * input.box.height;

  const circles: VennCircleShape[] = unitCenters.map((c, setIndex) => ({
    kind: "circle",
    setIndex,
    cx: targetMidX + (c.x - midX) * scale,
    cy: targetMidY + (c.y - midY) * scale,
    r: radii[setIndex]! * scale,
  }));

  return { circles, maxRelativeError };
}
