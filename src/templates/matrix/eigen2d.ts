export type Mat2 = readonly [readonly [number, number], readonly [number, number]];

export interface RealEigenvector {
  readonly lambda: number;
  readonly x: number;
  readonly y: number;
}

export type EigenKind =
  | "real-distinct"
  | "repeated-diagonal"
  | "repeated-defective"
  | "complex";

export interface Eigen2DAnalysis {
  readonly matrix: Mat2;
  readonly valid: boolean;
  readonly overflow: boolean;
  readonly scale: number;
  readonly det: number;
  readonly trace: number;
  readonly rank: 0 | 1 | 2;
  readonly singular: boolean;
  readonly illConditioned: boolean;
  readonly singularValues: readonly [number, number];
  readonly conditionNumber: number;
  readonly discriminant: number;
  readonly kind: EigenKind;
  /** Real eigenvalues sorted descending (empty when complex). */
  readonly realEigenvalues: readonly number[];
  /** Complex conjugate eigenvalues α ± βi when kind === "complex". */
  readonly complexEigenvalues: { readonly real: number; readonly imag: number } | null;
  /** Normalized real eigenvector directions (0 for complex, 1 for defective shear, 2 for diagonalizable). */
  readonly eigenvectors: readonly RealEigenvector[];
  /** Human-readable formatted eigenvalues string. */
  readonly formattedEigenvalues: string;
}

/** Relative singular-value ratio threshold σ_min / σ_max below which a 2×2 matrix is rank-1. */
export const MATRIX_RANK_REL_TOL = 1e-12;
/** Relative singular-value ratio threshold below which a full-rank 2×2 matrix is flagged ill-conditioned. */
export const MATRIX_ILL_CONDITIONED_RATIO = 1e-7;
/** Relative discriminant tolerance for classifying repeated vs distinct/complex eigenvalues on normalized B. */
export const MATRIX_DISC_REL_TOL = 1e-12;
/** Relative shift tolerance for testing whether B - λI ≈ 0 (scalar identity / diagonal repeated root). */
export const MATRIX_SHIFT_REL_TOL = 1e-12;
/** Normalized eigenvector residual tolerance ||Bv - λv|| / (||B||_max * ||v||). */
export const MATRIX_EIGENVECTOR_RESIDUAL_TOL = 1e-6;

export const IDENTITY_MAT2: Mat2 = [
  [1, 0],
  [0, 1],
];

export function multiplyMat2(left: Mat2, right: Mat2): Mat2 {
  const a = left[0][0] * right[0][0] + left[0][1] * right[1][0];
  const b = left[0][0] * right[0][1] + left[0][1] * right[1][1];
  const c = left[1][0] * right[0][0] + left[1][1] * right[1][0];
  const d = left[1][0] * right[0][1] + left[1][1] * right[1][1];
  return [
    [a, b],
    [c, d],
  ];
}

/**
 * Composes an ordered list of 2x2 transformations [M1, M2, ..., Mk] where M1 is applied first
 * and Mk last: M = Mk * ... * M2 * M1.
 */
export function composeMat2(matrices: readonly Mat2[]): Mat2 {
  if (matrices.length === 0) return IDENTITY_MAT2;
  let acc: Mat2 = matrices[0];
  for (let i = 1; i < matrices.length; i += 1) {
    acc = multiplyMat2(matrices[i], acc);
  }
  return acc;
}

/** Linear interpolation M(t) = (1 - t) I + t M. */
export function interpolateMat2(m: Mat2, t: number): Mat2 {
  const s = 1 - t;
  return [
    [s + t * m[0][0], t * m[0][1]],
    [t * m[1][0], s + t * m[1][1]],
  ];
}

export function applyMat2(m: Mat2, x: number, y: number): [number, number] {
  return [m[0][0] * x + m[0][1] * y, m[1][0] * x + m[1][1] * y];
}

function formatCompactScientific(value: number, sigDigits: number): string {
  const clamped = Math.max(2, Math.min(12, sigDigits));
  const raw = value.toExponential(clamped - 1);
  const match = /^(-?\d+)(?:\.(\d+))?e([+-]?\d+)$/i.exec(raw);
  if (match === null) return raw;
  const intPart = match[1];
  const fracPart = (match[2] ?? "").replace(/0+$/, "");
  const expNum = Number(match[3]);
  const mantissa = fracPart.length > 0 ? `${intPart}.${fracPart}` : intPart;
  return `${mantissa}e${expNum}`;
}

export function formatScalar(value: number, precision = 3): string {
  if (!Number.isFinite(value)) return String(value);
  if (value === 0) return "0";
  const absVal = Math.abs(value);
  const clampedPrecision = Math.max(0, Math.min(12, Math.floor(precision)));
  const fixedCutoff = 0.5 * Math.pow(10, -clampedPrecision);
  if (absVal < fixedCutoff || absVal >= 1e7) {
    return formatCompactScientific(value, Math.max(2, clampedPrecision + 1));
  }
  const rounded = Number(value.toFixed(clampedPrecision));
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

function normalizeCanonical(x: number, y: number): [number, number] | null {
  const len = Math.hypot(x, y);
  if (!(len > 1e-14) || !Number.isFinite(len)) return null;
  let nx = x / len;
  let ny = y / len;
  // Canonical orientation: prefer positive x; if x ≈ 0 prefer positive y
  if (nx < -1e-12 || (Math.abs(nx) <= 1e-12 && ny < 0)) {
    nx = -nx;
    ny = -ny;
  }
  return [Math.abs(nx) < 1e-14 ? 0 : nx, Math.abs(ny) < 1e-14 ? 0 : ny];
}

function nullspaceVector2x2(m00: number, m01: number, m10: number, m11: number): [number, number] | null {
  // Choose the row with larger norm for numerical stability (matrix already normalized to O(1))
  const norm0 = Math.hypot(m00, m01);
  const norm1 = Math.hypot(m10, m11);
  if (norm0 >= norm1 && norm0 > MATRIX_SHIFT_REL_TOL) {
    return normalizeCanonical(-m01, m00);
  }
  if (norm1 > MATRIX_SHIFT_REL_TOL) {
    return normalizeCanonical(m11, -m10);
  }
  return null;
}

function verifyNormalizedEigenvector(
  na: number,
  nb: number,
  nc: number,
  nd: number,
  lamB: number,
  vec: [number, number] | null,
): [number, number] | null {
  if (vec === null) return null;
  const rx = (na - lamB) * vec[0] + nb * vec[1];
  const ry = nc * vec[0] + (nd - lamB) * vec[1];
  const residual = Math.hypot(rx, ry);
  return Number.isFinite(residual) && residual <= MATRIX_EIGENVECTOR_RESIDUAL_TOL ? vec : null;
}

export function analyzeMat2(m: Mat2): Eigen2DAnalysis {
  const a = m[0][0];
  const b = m[0][1];
  const c = m[1][0];
  const d = m[1][1];

  if (!Number.isFinite(a) || !Number.isFinite(b) || !Number.isFinite(c) || !Number.isFinite(d)) {
    return {
      matrix: m,
      valid: false,
      overflow: false,
      scale: Number.NaN,
      det: Number.NaN,
      trace: Number.NaN,
      rank: 0,
      singular: true,
      illConditioned: false,
      singularValues: [Number.NaN, Number.NaN],
      conditionNumber: Number.NaN,
      discriminant: Number.NaN,
      kind: "repeated-diagonal",
      realEigenvalues: [],
      complexEigenvalues: null,
      eigenvectors: [],
      formattedEigenvalues: "—",
    };
  }

  const scale = Math.max(Math.abs(a), Math.abs(b), Math.abs(c), Math.abs(d));
  if (scale === 0) {
    return {
      matrix: m,
      valid: true,
      overflow: false,
      scale: 0,
      det: 0,
      trace: 0,
      rank: 0,
      singular: true,
      illConditioned: false,
      singularValues: [0, 0],
      conditionNumber: Number.POSITIVE_INFINITY,
      discriminant: 0,
      kind: "repeated-diagonal",
      realEigenvalues: [0, 0],
      complexEigenvalues: null,
      eigenvectors: [
        { lambda: 0, x: 1, y: 0 },
        { lambda: 0, x: 0, y: 1 },
      ],
      formattedEigenvalues: "λ₁ = λ₂ = 0 (all axes)",
    };
  }

  // Scale-invariant normalization B = A / s so all entries lie in [-1, 1]
  const na = a / scale;
  const nb = b / scale;
  const nc = c / scale;
  const nd = d / scale;

  const p = na * na + nb * nb + nc * nc + nd * nd;
  const q = na * nd - nb * nc;
  const svInner = Math.sqrt(Math.max(0, p * p - 4 * q * q));
  const sigmaMaxB = Math.sqrt(Math.max(0, (p + svInner) / 2));
  const sigmaMinB = sigmaMaxB > 0 ? Math.abs(q) / sigmaMaxB : 0;
  const svRatio = sigmaMaxB > 0 ? sigmaMinB / sigmaMaxB : 0;

  const rank: 0 | 1 | 2 = svRatio <= MATRIX_RANK_REL_TOL ? 1 : 2;
  const singular = rank < 2;
  const illConditioned =
    (rank === 2 && svRatio < MATRIX_ILL_CONDITIONED_RATIO)
    || (rank === 1 && svRatio > MATRIX_RANK_REL_TOL * 1e-2);
  const conditionNumber = svRatio > 0 ? 1 / svRatio : Number.POSITIVE_INFINITY;

  const det = q * scale * scale;
  const trace = (na + nd) * scale;
  const sigmaMax = sigmaMaxB * scale;
  const sigmaMin = sigmaMinB * scale;
  const overflow = !Number.isFinite(det) || !Number.isFinite(trace) || !Number.isFinite(sigmaMax);

  // Normalized discriminant Δ_B = (a' - d')² + 4 b' c' avoids cancellation from tr² - 4 det
  const diagDiff = na - nd;
  const discB = diagDiff * diagDiff + 4 * nb * nc;
  const discScale = Math.max(1, diagDiff * diagDiff + 4 * Math.abs(nb * nc));
  const discTol = MATRIX_DISC_REL_TOL * discScale;
  const discriminant = discB * scale * scale;
  const trB = na + nd;

  if (discB < -discTol) {
    const realB = trB / 2;
    const imagB = Math.sqrt(-discB) / 2;
    const real = Math.abs(realB) <= MATRIX_SHIFT_REL_TOL ? 0 : realB * scale;
    const imag = imagB * scale;
    const realStr = formatScalar(real, 2);
    const imagStr = formatScalar(imag, 2);
    const formattedEigenvalues = real === 0
      ? `±${imagStr}i`
      : `${realStr} ± ${imagStr}i`;
    return {
      matrix: m,
      valid: true,
      overflow: overflow || !Number.isFinite(real) || !Number.isFinite(imag),
      scale,
      det,
      trace,
      rank,
      singular,
      illConditioned,
      singularValues: [sigmaMax, sigmaMin],
      conditionNumber,
      discriminant,
      kind: "complex",
      realEigenvalues: [],
      complexEigenvalues: { real, imag },
      eigenvectors: [],
      formattedEigenvalues,
    };
  }

  if (Math.abs(discB) <= discTol) {
    const lamB = Math.abs(trB) <= MATRIX_SHIFT_REL_TOL ? 0 : trB / 2;
    const lambda = lamB * scale;
    const m00 = na - lamB;
    const m01 = nb;
    const m10 = nc;
    const m11 = nd - lamB;
    const shiftMax = Math.max(Math.abs(m00), Math.abs(m01), Math.abs(m10), Math.abs(m11));

    if (shiftMax <= MATRIX_SHIFT_REL_TOL) {
      const lamStr = formatScalar(lambda, 2);
      return {
        matrix: m,
        valid: true,
        overflow: overflow || !Number.isFinite(lambda),
        scale,
        det,
        trace,
        rank,
        singular,
        illConditioned,
        singularValues: [sigmaMax, sigmaMin],
        conditionNumber,
        discriminant: 0,
        kind: "repeated-diagonal",
        realEigenvalues: [lambda, lambda],
        complexEigenvalues: null,
        eigenvectors: [
          { lambda, x: 1, y: 0 },
          { lambda, x: 0, y: 1 },
        ],
        formattedEigenvalues: `λ₁ = λ₂ = ${lamStr} (all axes)`,
      };
    }

    const v = verifyNormalizedEigenvector(
      na,
      nb,
      nc,
      nd,
      lamB,
      nullspaceVector2x2(m00, m01, m10, m11),
    );
    const lamStr = formatScalar(lambda, 2);
    return {
      matrix: m,
      valid: true,
      overflow: overflow || !Number.isFinite(lambda),
      scale,
      det,
      trace,
      rank,
      singular,
      illConditioned,
      singularValues: [sigmaMax, sigmaMin],
      conditionNumber,
      discriminant: 0,
      kind: "repeated-defective",
      realEigenvalues: [lambda, lambda],
      complexEigenvalues: null,
      eigenvectors: v !== null ? [{ lambda, x: v[0], y: v[1] }] : [],
      formattedEigenvalues: `λ₁ = λ₂ = ${lamStr} (1D span)`,
    };
  }

  const sqrtDiscB = Math.sqrt(discB);
  const rLarge = trB >= 0 ? (trB + sqrtDiscB) / 2 : (trB - sqrtDiscB) / 2;
  const rSmall = Math.abs(rLarge) > 1e-15 ? q / rLarge : (trB - rLarge);
  const lam1B = Math.max(rLarge, rSmall);
  const lam2B = Math.min(rLarge, rSmall);
  const lambda1 = Math.abs(lam1B) <= MATRIX_SHIFT_REL_TOL ? 0 : lam1B * scale;
  const lambda2 = Math.abs(lam2B) <= MATRIX_SHIFT_REL_TOL ? 0 : lam2B * scale;

  const v1 = verifyNormalizedEigenvector(
    na,
    nb,
    nc,
    nd,
    lam1B,
    nullspaceVector2x2(na - lam1B, nb, nc, nd - lam1B),
  );
  const v2 = verifyNormalizedEigenvector(
    na,
    nb,
    nc,
    nd,
    lam2B,
    nullspaceVector2x2(na - lam2B, nb, nc, nd - lam2B),
  );
  const eigenvectors: RealEigenvector[] = [];
  if (v1 !== null) eigenvectors.push({ lambda: lambda1, x: v1[0], y: v1[1] });
  if (v2 !== null) eigenvectors.push({ lambda: lambda2, x: v2[0], y: v2[1] });

  return {
    matrix: m,
    valid: true,
    overflow: overflow || !Number.isFinite(lambda1) || !Number.isFinite(lambda2),
    scale,
    det,
    trace,
    rank,
    singular,
    illConditioned,
    singularValues: [sigmaMax, sigmaMin],
    conditionNumber,
    discriminant,
    kind: "real-distinct",
    realEigenvalues: [lambda1, lambda2],
    complexEigenvalues: null,
    eigenvectors,
    formattedEigenvalues: `λ₁ = ${formatScalar(lambda1, 2)}, λ₂ = ${formatScalar(lambda2, 2)}`,
  };
}
