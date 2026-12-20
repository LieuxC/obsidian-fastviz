/**
 * S0.1b Minimal Defect Fixtures (baseline 39f65c7).
 *
 * Pure synthetic inputs with zero user content or vault paths.
 * Each fixture defines:
 * - id: stable readable identifier usable for targeted test selection (-t <id>)
 * - language: FastViz fenced code block language
 * - targetTask: review plan task responsible for fixing the defect
 * - entryPoint: real production entry point exercised by the probe
 * - source: raw block source text
 * - expected: documented correct specification (never the buggy baseline output)
 */

export type MinimalDefectId =
  | "save-small-range"
  | "implicit-pole"
  | "matrix-scale"
  | "graph-labeled-edge"
  | "heatmap-two-domains"
  | "euler-zero-triple"
  | "duplicate-instance";

export interface MinimalDefectFixture {
  readonly id: MinimalDefectId;
  readonly title: string;
  readonly language: "plot" | "plot3d" | "fv-matrix" | "fv-ds" | "fv-venn";
  readonly targetTask: string;
  readonly entryPoint: string;
  readonly source: string;
  readonly secondarySource?: string;
  readonly secondaryLanguage?: "plot" | "plot3d" | "fv-matrix" | "fv-ds" | "fv-venn";
  readonly expected: string;
  readonly testFile: string;
}

export const SAVE_SMALL_RANGE_PLOT_SOURCE = [
  "y: x",
  "x: [0, 0.00001]",
].join("\n");

export const SAVE_SMALL_RANGE_PLOT3D_SOURCE = [
  "z: a*x",
  "params:",
  "  a:",
  "    min: 0",
  "    max: 1",
  "    value: 0.5",
  "    step: 0.00001",
].join("\n");

export const IMPLICIT_POLE_2D_SOURCE = [
  "implicit: \"1/(x-0.03) = 0\"",
  "x: [-1, 1]",
  "yRange: [-1, 1]",
].join("\n");

export const IMPLICIT_POLE_3D_SOURCE = [
  "implicit: \"1/(x-0.03) = 0\"",
  "x: [-1, 1]",
  "y: [-1, 1]",
  "zRange: [-1, 1]",
  "resolution: 28",
].join("\n");

export const IMPLICIT_TRUE_ROOT_2D_SOURCE = [
  "implicit: \"x-0.03 = 0\"",
  "x: [-1, 1]",
  "yRange: [-1, 1]",
].join("\n");

export const IMPLICIT_SCALED_ROOT_2D_SOURCE = [
  "implicit: \"1e-16*(x-0.03) = 0\"",
  "x: [-1, 1]",
  "yRange: [-1, 1]",
].join("\n");

export const MATRIX_SCALE_IDENTITY_SOURCE = [
  "@transform",
  "matrix: [[0.00001, 0], [0, 0.00001]]",
].join("\n");

export const MATRIX_SCALE_ROTATION_SOURCE = [
  "@transform",
  "matrix: [[0, -0.00001], [0.00001, 0]]",
].join("\n");

export const GRAPH_LABELED_EDGE_SOURCE = [
  "@graph",
  "A -> B: foo",
  "B -> C: bar",
].join("\n");

export const HEATMAP_TWO_DOMAINS_SOURCE = [
  "title: Two ranges",
  "heatmap: true",
  "matrices:",
  "  - [[0, 0.5, 1], [0.1, 0.2, 0.9]]",
  "  - [[100, 150, 200], [110, 120, 190]]",
].join("\n");

export const EULER_ZERO_TRIPLE_SOURCE = [
  "@euler",
  "title: Triple intersection = 0",
  "sets:",
  "  - {id: A, size: 100}",
  "  - {id: B, size: 100}",
  "  - {id: C, size: 100}",
  "intersections:",
  "  \"A & B\": 40",
  "  \"B & C\": 40",
  "  \"A & C\": 40",
  "  \"A & B & C\": 0",
].join("\n");

export const EULER_NONZERO_TRIPLE_CONTROL_SOURCE = [
  "@euler",
  "title: Triple intersection = 20",
  "sets:",
  "  - {id: A, size: 100}",
  "  - {id: B, size: 100}",
  "  - {id: C, size: 100}",
  "intersections:",
  "  \"A & B\": 40",
  "  \"B & C\": 40",
  "  \"A & C\": 40",
  "  \"A & B & C\": 20",
].join("\n");

export const DUPLICATE_INSTANCE_PLOT3D_SOURCE = [
  "z: a * sin(x) * cos(y)",
  "params:",
  "  a: [0, 1, 0.5]",
  "resolution: 12",
].join("\n");

export const MINIMAL_DEFECT_FIXTURES: readonly MinimalDefectFixture[] = [
  {
    id: "save-small-range",
    title: "Small range and step survive save round-trip",
    language: "plot",
    targetTask: "S1.1",
    entryPoint: "parsePlot2D -> plot2dToYamlObject -> parsePlot2D; parsePlot3D -> plot3dToYamlObject -> parsePlot3D",
    source: SAVE_SMALL_RANGE_PLOT_SOURCE,
    secondarySource: SAVE_SMALL_RANGE_PLOT3D_SOURCE,
    secondaryLanguage: "plot3d",
    expected: "x stays [0, 0.00001] and step stays 0.00001 across two serialize/re-parse cycles without collapsing to 0.",
    testFile: "tests/core/s0MinimalFixtures.test.ts",
  },
  {
    id: "implicit-pole",
    title: "Pole 1/(x-0.03)=0 is not rendered as a zero contour/surface",
    language: "plot",
    targetTask: "S4.1",
    entryPoint: "parsePlot2D -> samplePlot2D; parsePlot3D -> samplePlot3D",
    source: IMPLICIT_POLE_2D_SOURCE,
    secondarySource: IMPLICIT_POLE_3D_SOURCE,
    secondaryLanguage: "plot3d",
    expected: "1/(x-0.03)=0 produces empty geometry (0 points in 2D, 0 triangles in 3D); x-0.03=0 and 1e-16*(x-0.03)=0 yield the same x=0.03 root.",
    testFile: "tests/core/s0MinimalFixtures.test.ts",
  },
  {
    id: "matrix-scale",
    title: "1e-5 scaled 2x2 matrices preserve rank 2 and eigenvalue classification",
    language: "fv-matrix",
    targetTask: "S3.3",
    entryPoint: "parseTemplateSource -> parseMatrixSpec -> analyzeMat2",
    source: MATRIX_SCALE_IDENTITY_SOURCE,
    secondarySource: MATRIX_SCALE_ROTATION_SOURCE,
    secondaryLanguage: "fv-matrix",
    expected: "1e-5*I has rank 2 with repeated eigenvalue 1e-5; 1e-5*R90 has rank 2 with complex conjugate eigenvalues +/-1e-5i.",
    testFile: "tests/templates/s0MinimalFixtures.test.ts",
  },
  {
    id: "graph-labeled-edge",
    title: "@graph shorthand with labeled edges does not misroute to YAML failure",
    language: "fv-ds",
    targetTask: "S2.1",
    entryPoint: "parseTemplateSource -> parseDsSpec",
    source: GRAPH_LABELED_EDGE_SOURCE,
    expected: "Parses as graph with 3 nodes (A, B, C) and 2 directed edges A->B (label foo) and B->C (label bar).",
    testFile: "tests/templates/s0MinimalFixtures.test.ts",
  },
  {
    id: "heatmap-two-domains",
    title: "Two heatmap matrices with distinct domains expose both scales",
    language: "fv-matrix",
    targetTask: "S3.4",
    entryPoint: "parseTemplateSource -> parseMatrixSpec -> matrixTemplateFactory.loadContext",
    source: HEATMAP_TWO_DOMAINS_SOURCE,
    expected: "Both numeric ranges [0, 1] and [100, 200] are surfaced to the reader rather than showing only [0, 1].",
    testFile: "tests/templates/s0MinimalFixtures.test.ts",
  },
  {
    id: "euler-zero-triple",
    title: "Three-set Euler layout distinguishes triple intersection 0 vs 20",
    language: "fv-venn",
    targetTask: "S3.5",
    entryPoint: "parseTemplateSource -> parseVennSource -> computeVennLayout",
    source: EULER_ZERO_TRIPLE_SOURCE,
    secondarySource: EULER_NONZERO_TRIPLE_CONTROL_SOURCE,
    secondaryLanguage: "fv-venn",
    expected: "Atomic region error detects non-zero rendered triple overlap when A&B&C=0 instead of claiming exact area proportion (~1e-15 error).",
    testFile: "tests/templates/s0MinimalFixtures.test.ts",
  },
  {
    id: "duplicate-instance",
    title: "Two identical plot3d blocks do not cancel each other in worker queue",
    language: "plot3d",
    targetTask: "S5.1",
    entryPoint: "plotChild key derivation + SamplingWorkerPool.samplePlot3DAsync",
    source: DUPLICATE_INSTANCE_PLOT3D_SOURCE,
    expected: "Submitting A1=0.1, B1=0.9, A2=0.2 keeps B1 isolated from A2 so B finishes at 0.9 and A finishes at 0.2.",
    testFile: "tests/obsidian/s0MinimalFixtures.test.ts",
  },
];

export const MINIMAL_DEFECT_BY_ID: Readonly<Record<MinimalDefectId, MinimalDefectFixture>> = Object.fromEntries(
  MINIMAL_DEFECT_FIXTURES.map((fixture) => [fixture.id, fixture]),
) as Readonly<Record<MinimalDefectId, MinimalDefectFixture>>;
