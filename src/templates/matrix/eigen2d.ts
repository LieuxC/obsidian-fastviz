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
  readonly det: number;
  readonly trace: number;
  readonly rank: 0 | 1 | 2;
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

const EPS = 1e-9;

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
  let acc: Mat2 = matrices[0]!;
  for (let i = 1; i < matrices.length; i += 1) {
    acc = multiplyMat2(matrices[i]!, acc);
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

export function formatScalar(value: number, precision = 3): string {
  if (!Number.isFinite(value)) return String(value);
  const cleaned = Math.abs(value) < 1e-10 ? 0 : value;
  const rounded = Number(cleaned.toFixed(precision));
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

function normalizeCanonical(x: number, y: number): [number, number] | null {
  const len = Math.hypot(x, y);
  if (!(len > EPS)) return null;
  let nx = x / len;
  let ny = y / len;
  // Canonical orientation: prefer positive x; if x ≈ 0 prefer positive y
  if (nx < -EPS || (Math.abs(nx) <= EPS && ny < 0)) {
    nx = -nx;
    ny = -ny;
  }
  return [Math.abs(nx) < 1e-12 ? 0 : nx, Math.abs(ny) < 1e-12 ? 0 : ny];
}

function nullspaceVector2x2(m00: number, m01: number, m10: number, m11: number): [number, number] | null {
  // Choose the row with larger norm for numerical stability
  const norm0 = Math.hypot(m00, m01);
  const norm1 = Math.hypot(m10, m11);
  if (norm0 >= norm1 && norm0 > EPS) {
    return normalizeCanonical(-m01, m00);
  }
  if (norm1 > EPS) {
    return normalizeCanonical(m11, -m10);
  }
  return null;
}

export function analyzeMat2(m: Mat2): Eigen2DAnalysis {
  const a = m[0][0];
  const b = m[0][1];
  const c = m[1][0];
  const d = m[1][1];

  const det = a * d - b * c;
  const trace = a + d;
  const maxEntry = Math.max(Math.abs(a), Math.abs(b), Math.abs(c), Math.abs(d));
  const rank: 0 | 1 | 2 = maxEntry <= EPS ? 0 : (Math.abs(det) > EPS ? 2 : 1);
  const discriminant = trace * trace - 4 * det;

  if (discriminant < -EPS) {
    const real = trace / 2;
    const imag = Math.sqrt(-discriminant) / 2;
    const realStr = formatScalar(real, 2);
    const imagStr = formatScalar(imag, 2);
    const formattedEigenvalues = Math.abs(real) < 1e-9
      ? `±${imagStr}i`
      : `${realStr} ± ${imagStr}i`;
    return {
      matrix: m,
      det,
      trace,
      rank,
      discriminant,
      kind: "complex",
      realEigenvalues: [],
      complexEigenvalues: { real, imag },
      eigenvectors: [],
      formattedEigenvalues,
    };
  }

  if (Math.abs(discriminant) <= EPS) {
    const lambda = trace / 2;
    const m00 = a - lambda;
    const m01 = b;
    const m10 = c;
    const m11 = d - lambda;
    const isScalarIdentity =
      Math.abs(m00) <= EPS && Math.abs(m01) <= EPS && Math.abs(m10) <= EPS && Math.abs(m11) <= EPS;

    if (isScalarIdentity) {
      const lamStr = formatScalar(lambda, 2);
      return {
        matrix: m,
        det,
        trace,
        rank,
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

    const v = nullspaceVector2x2(m00, m01, m10, m11);
    const lamStr = formatScalar(lambda, 2);
    return {
      matrix: m,
      det,
      trace,
      rank,
      discriminant: 0,
      kind: "repeated-defective",
      realEigenvalues: [lambda, lambda],
      complexEigenvalues: null,
      eigenvectors: v !== null ? [{ lambda, x: v[0], y: v[1] }] : [],
      formattedEigenvalues: `λ₁ = λ₂ = ${lamStr} (1D span)`,
    };
  }

  const sqrtDisc = Math.sqrt(discriminant);
  const lambda1 = (trace + sqrtDisc) / 2;
  const lambda2 = (trace - sqrtDisc) / 2;
  const v1 = nullspaceVector2x2(a - lambda1, b, c, d - lambda1);
  const v2 = nullspaceVector2x2(a - lambda2, b, c, d - lambda2);
  const eigenvectors: RealEigenvector[] = [];
  if (v1 !== null) eigenvectors.push({ lambda: lambda1, x: v1[0], y: v1[1] });
  if (v2 !== null) eigenvectors.push({ lambda: lambda2, x: v2[0], y: v2[1] });

  return {
    matrix: m,
    det,
    trace,
    rank,
    discriminant,
    kind: "real-distinct",
    realEigenvalues: [lambda1, lambda2],
    complexEigenvalues: null,
    eigenvectors,
    formattedEigenvalues: `λ₁ = ${formatScalar(lambda1, 2)}, λ₂ = ${formatScalar(lambda2, 2)}`,
  };
}
