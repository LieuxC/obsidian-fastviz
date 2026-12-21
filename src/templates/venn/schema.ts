import type { PlotStyle } from "../../core/types";

export type VennLayoutMode = "venn" | "euler";

export type VennPresetMode = "set-ops" | "sql-join" | "none" | "custom";

export interface VennPreset {
  readonly label: string;
  readonly expr: string;
  /** Bitmask over atomic regions m ∈ [0, (1 << setCount) - 1]. Bit m is 1 iff region m matches. */
  readonly regionBitmask: number;
}

export interface VennSetSpec {
  readonly index: number;
  readonly id: string;
  readonly label: string;
  readonly color?: string;
  /** Total inclusive cardinality of this set (null if conceptual-only diagram). */
  readonly size: number | null;
  /** Deduplicated elements belonging to this set. */
  readonly elements: readonly string[];
}

export interface VennAtomicRegion {
  /** Atomic bitmask m ∈ [0, (1 << setCount) - 1]. Bit i is 1 iff inside set i. */
  readonly mask: number;
  /** Exclusive cardinality of this atomic partition (null if conceptual-only). */
  readonly size: number | null;
  /** Elements belonging exclusively to this atomic partition. */
  readonly elements: readonly string[];
  /** Optional custom region label supplied by the user. */
  readonly label: string | null;
  /** Canonical mathematical expression for this atomic region, e.g. "A ∩ B \\ C". */
  readonly expression: string;
}

export interface VennUniverseSpec {
  readonly label: string;
  readonly size: number | null;
  readonly elements: readonly string[];
}

export interface VennSpec {
  readonly kind: "venn";
  readonly layout: VennLayoutMode;
  readonly title: string | null;
  readonly subtitle: string | null;
  readonly height: number;
  readonly heightExplicit?: boolean;
  readonly style: PlotStyle | null;
  readonly sets: readonly VennSetSpec[];
  readonly universe: VennUniverseSpec | null;
  /** All 2^n atomic regions indexed by mask 0..(1 << n) - 1. */
  readonly regions: readonly VennAtomicRegion[];
  /** Whether the spec carries numeric counts or elements. */
  readonly hasNumericData: boolean;
  /** Whether the spec carries element names (L1 element mode or sets[].elements). */
  readonly hasElements: boolean;
  /** Total count across all regions (including universe complement if present, else union size). */
  readonly totalCount: number;
  /** Initial highlight expression text, if any. */
  readonly initialHighlightExpr: string | null;
  /** Initial highlight bitmask over atomic regions, 0 if none. */
  readonly initialHighlightMask: number;
  /** Preset mode & resolved presets. */
  readonly presetMode: VennPresetMode;
  readonly presets: readonly VennPreset[];
  /** Preserved raw source for save-to-block serialization. */
  readonly rawSource: string;
}

export interface VennCircleShape {
  readonly kind: "circle";
  readonly setIndex: number;
  readonly cx: number;
  readonly cy: number;
  readonly r: number;
}

export interface VennEllipseShape {
  readonly kind: "ellipse";
  readonly setIndex: number;
  readonly cx: number;
  readonly cy: number;
  readonly rx: number;
  readonly ry: number;
  /** Rotation angle in degrees (clockwise in SVG coordinates). */
  readonly angleDeg: number;
}

export type VennShape = VennCircleShape | VennEllipseShape;

export interface VennRegionLayout {
  readonly mask: number;
  readonly exists: boolean;
  /** Visual centroid (Pole of Inaccessibility) in SVG viewBox coordinates. */
  readonly cx: number;
  readonly cy: number;
  /** Approximate clearance radius to nearest curve boundary in SVG units. */
  readonly clearance: number;
  /** Sampled grid fraction occupied by this atomic region. */
  readonly areaWeight: number;
}

export interface VennSetLabelAnchor {
  readonly setIndex: number;
  readonly x: number;
  readonly y: number;
  readonly anchor: "start" | "middle" | "end";
}

export interface VennUniverseBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly rx: number;
}

export type EulerAreaAccuracyStatus =
  | "exact"
  | "approximate"
  | "uncertain"
  | "empty-union"
  | "not-applicable";

export interface EulerAtomicRegionError {
  readonly mask: number;
  readonly expression: string;
  readonly targetCount: number;
  readonly targetShare: number;
  readonly renderedShare: number;
  readonly absShareError: number;
  readonly existsInGeometry: boolean;
  readonly hasPositiveCountWithoutGeometry: boolean;
  readonly hasZeroCountWithVisibleArea: boolean;
}

export interface EulerAtomicErrorReport {
  readonly status: EulerAreaAccuracyStatus;
  readonly unionCount: number;
  readonly warnThreshold: number;
  readonly maxAbsShareError: number;
  readonly samplingUncertainty: number;
  readonly gridResolution: number;
  readonly missingGeometryMasks: readonly number[];
  readonly falsePositiveMasks: readonly number[];
  readonly regions: readonly EulerAtomicRegionError[];
}

export interface VennLayoutResult {
  readonly viewWidth: number;
  readonly viewHeight: number;
  readonly shapes: readonly VennShape[];
  readonly regions: readonly VennRegionLayout[];
  readonly setLabels: readonly VennSetLabelAnchor[];
  readonly universeBox: VennUniverseBox;
  /** Combined maximum error for Euler mode (max of pairwise and atomic share error; 0 for Venn mode). */
  readonly eulerMaxError: number;
  /** Pairwise intersection relative area error reported by the circle solver (distinct from atomic total error). */
  readonly eulerPairwiseError: number;
  /** Atomic-region area accuracy report for Euler mode (null for Venn mode). */
  readonly eulerAtomicError: EulerAtomicErrorReport | null;
}

export interface VennStateSnapshot {
  readonly style: PlotStyle;
  readonly activeExpr: string | null;
  readonly activeMask: number;
  readonly pinnedRegionMask: number | null;
}
