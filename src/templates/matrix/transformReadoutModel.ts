import type { ReadoutValue } from "../../core/types";
import { formatScalar, type Eigen2DAnalysis, type Mat2 } from "./eigen2d";

export interface TransformReadoutInput {
  readonly analysis: Eigen2DAnalysis;
  readonly matrix: Mat2;
  readonly t: number;
  readonly zh: boolean;
  readonly zeroBasisNotes: readonly string[];
}

/**
 * Pure structured readout builder for 2D linear transform view.
 * Derives det/tr/rank/eigenvalues/matrix/zero-basis exclusively from the unified Eigen2DAnalysis.
 */
export function buildTransformReadouts(input: TransformReadoutInput): ReadoutValue[] {
  const { analysis, matrix: mNow, t, zh, zeroBasisNotes } = input;
  const isFull = t >= 0.999;
  const matLabel = isFull ? "M" : `M(${t.toFixed(2)})`;
  const illNote = analysis.illConditioned
    ? (zh ? " (病态估计)" : " (ill-conditioned est.)")
    : "";

  let detText: string;
  if (!analysis.valid) {
    detText = "—";
  } else if (analysis.overflow && !Number.isFinite(analysis.det)) {
    detText = zh ? "溢出" : "overflow";
  } else {
    const detNote = analysis.singular
      ? (zh ? " (奇异)" : " (singular)")
      : (analysis.det < 0 ? (zh ? " (定向翻转)" : " (flipped)") : "");
    detText = `${formatScalar(analysis.det, 3)}${detNote}${illNote}`;
  }

  const traceText = !analysis.valid
    ? "—"
    : (analysis.overflow && !Number.isFinite(analysis.trace)
      ? (zh ? "溢出" : "overflow")
      : formatScalar(analysis.trace, 3));

  const rankText = !analysis.valid
    ? "—"
    : `${analysis.rank}${illNote}`;

  const eigenText = !analysis.valid
    ? "—"
    : `${analysis.formattedEigenvalues}${illNote}`;

  const readouts: ReadoutValue[] = [
    {
      label: `det(${matLabel})`,
      value: analysis.det,
      formatted: detText,
    },
    {
      label: `tr(${matLabel})`,
      value: analysis.trace,
      formatted: traceText,
    },
    {
      label: zh ? "秩 Rank" : "Rank",
      value: analysis.rank,
      formatted: rankText,
    },
    {
      label: zh ? "特征值" : "Eigenvalues",
      value: analysis.realEigenvalues[0] ?? 0,
      formatted: eigenText,
    },
    {
      label: matLabel,
      value: analysis.det,
      formatted: `[[${formatScalar(mNow[0][0], 2)}, ${formatScalar(mNow[0][1], 2)}], [${formatScalar(mNow[1][0], 2)}, ${formatScalar(mNow[1][1], 2)}]]`,
    },
  ];
  if (zeroBasisNotes.length > 0) {
    readouts.push({
      label: zh ? "零向量" : "Zero basis",
      value: 0,
      formatted: zeroBasisNotes.join(", "),
    });
  }
  return readouts;
}
