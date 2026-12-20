/**
 * S0.3a Visual & Interaction Fixture Library.
 *
 * Every entry is self-contained, uses zero user files, preserves `@` directives on line 1
 * (never merges separate blocks into a single YAML), and declares:
 * - id, description, kind, templateId, backend
 * - source: raw FastViz block text
 * - observeFields: key metrics/DOM properties to inspect
 * - actions: optional deterministic interaction triggers
 * - readySignal: completion condition before capture
 * - expectedOutput: documented target behavior
 */
import type { PlotStyle } from "../../src/core/types";
import {
  DUPLICATE_INSTANCE_PLOT3D_SOURCE,
  EULER_NONZERO_TRIPLE_CONTROL_SOURCE,
  EULER_ZERO_TRIPLE_SOURCE,
  HEATMAP_TWO_DOMAINS_SOURCE,
} from "./minimalDefects";

export type VisualFixtureKind = "plot2d" | "plot3d" | "template" | "duplicate-plot3d";
export type VisualFixtureBackend = "svg" | "canvas2d" | "webgl";

export interface VisualFixtureAction {
  readonly id: string;
  readonly description: string;
}

export interface VisualFixture {
  readonly id: string;
  readonly description: string;
  readonly kind: VisualFixtureKind;
  readonly templateId?: string;
  readonly backend: VisualFixtureBackend;
  readonly source: string;
  readonly observeFields: readonly string[];
  readonly actions: readonly VisualFixtureAction[];
  readonly readySignal: string;
  readonly expectedOutput: string;
  /** Controlled simulated delay (ms) for async data loading fixtures such as slow pipeline reads. */
  readonly simulatedReadDelayMs?: number;
  /** Fixed parameter sequences for deterministic interactive/duplicate-block simulations. */
  readonly fixedParamSequence?: readonly number[];
}

function make9CurveSource(style: PlotStyle): string {
  return [
    `title: ${style}`,
    `style: ${style}`,
    `y: ["sin(x)", "cos(x)", "sin(2x)", "cos(2x)", "-sin(x)", "-cos(x)", "0.4*sin(3x)", "0.4*cos(3x)", "0.65*x"]`,
    `x: [-4, 4]`,
    `yRange: [-1.5, 1.5]`,
    `height: 280`,
  ].join("\n");
}

const STYLES: readonly PlotStyle[] = ["fresh", "ocean", "sunset", "academic", "monochrome"];

export const VISUAL_FIXTURES: readonly VisualFixture[] = [
  ...STYLES.map((style): VisualFixture => ({
    id: `plot2d-9curves-${style}`,
    description: `9-curve 2D plot in ${style} preset (VISUAL.md §2)`,
    kind: "plot2d",
    backend: "svg",
    source: make9CurveSource(style),
    observeFields: ["cardRect", "toolbarRowCount", "legendRect", "legendItems", "curves", "hint"],
    actions: [
      { id: "hide-curve-0", description: "Click legend chip 0 to hide curve #1 and verify curve #9 retains identity" },
    ],
    readySignal: "fonts.ready + 3 rAFs (initial) / +3500ms hint fadeout (stable)",
    expectedOutput: "All 9 curves distinguishable; legend does not occlude curves; hiding curve #1 does not shift curve #9 identity.",
  })),
  {
    id: "plot2d-9curves",
    description: "Alias for plot2d-9curves-fresh (9-curve 2D plot)",
    kind: "plot2d",
    backend: "svg",
    source: make9CurveSource("fresh"),
    observeFields: ["cardRect", "toolbarRowCount", "legendRect", "legendItems", "curves", "hint"],
    actions: [
      { id: "hide-curve-0", description: "Click legend chip 0 to hide curve #1 and verify curve #9 retains identity" },
    ],
    readySignal: "fonts.ready + 3 rAFs (initial) / +3500ms hint fadeout (stable)",
    expectedOutput: "Matches plot2d-9curves-fresh.",
  },
  {
    id: "plot2d-1curve",
    description: "Single-curve 2D plot (unoccluded baseline control)",
    kind: "plot2d",
    backend: "svg",
    source: [
      "title: Single Sine",
      "style: fresh",
      'y: "sin(x)"',
      "x: [-4, 4]",
      "yRange: [-1.5, 1.5]",
      "height: 280",
    ].join("\n"),
    observeFields: ["cardRect", "stageRect", "svgTexts", "hint", "curves"],
    actions: [],
    readySignal: "fonts.ready + 3 rAFs (initial) / +3500ms (stable)",
    expectedOutput: "Single clean curve with no legend occlusion and readable axis ticks.",
  },
  {
    id: "plot2d-12curves",
    description: "12-curve high-density 2D plot stressing palette cycling and legend layout",
    kind: "plot2d",
    backend: "svg",
    source: [
      "title: Twelve Curves",
      "style: fresh",
      'y: ["sin(x)", "cos(x)", "sin(2x)", "cos(2x)", "-sin(x)", "-cos(x)", "0.4*sin(3x)", "0.4*cos(3x)", "0.65*x", "-0.65*x", "0.2*x^2-1", "-0.2*x^2+1"]',
      "x: [-4, 4]",
      "yRange: [-1.8, 1.8]",
      "height: 300",
    ].join("\n"),
    observeFields: ["cardRect", "legendRect", "legendItems", "curves", "svgTexts"],
    actions: [
      { id: "hide-curve-0", description: "Hide curve #1 and verify remaining 11 curves preserve style identity" },
    ],
    readySignal: "fonts.ready + 3 rAFs (initial) / +3500ms (stable)",
    expectedOutput: "12 legend entries and 12 curves render without silent drops.",
  },
  {
    id: "plot2d-calculus-field",
    description: "2D Riemann sum + curve (checks initial hint vs x-axis tick overlap)",
    kind: "plot2d",
    backend: "svg",
    source: [
      "title: Riemann Sum",
      "style: fresh",
      'y: "sin(x) + 1.2"',
      "x: [0, 6.28]",
      "yRange: [0, 2.6]",
      "riemann:",
      '  expr: "sin(x) + 1.2"',
      "  domain: [0.5, 5.5]",
      "  n: 12",
      "  method: midpoint",
      "height: 280",
    ].join("\n"),
    observeFields: ["hint", "svgTexts", "stageRect", "readoutRect"],
    actions: [],
    readySignal: "fonts.ready + 3 rAFs (initial) / +3500ms (stable)",
    expectedOutput: "Initial hint does not occlude x-axis ticks; Riemann rectangles and curve stay legible.",
  },
  {
    id: "matrix-two-ranges",
    description: "Two-matrix heatmap with [0,1] and [100,200] domains (S0.3a / VISUAL.md §4)",
    kind: "template",
    templateId: "matrix",
    backend: "svg",
    source: HEATMAP_TWO_DOMAINS_SOURCE,
    observeFields: ["cardRect", "svgTexts", "readoutTexts", "heatmapDomains"],
    actions: [],
    readySignal: "fonts.ready + 3 rAFs",
    expectedOutput: "Both [0, 1] and [100, 200] numeric domains are clearly communicated in legend/readout.",
  },
  {
    id: "matrix-zero",
    description: "Zero 2x2 transformation matrix (rank 0 degenerate control)",
    kind: "template",
    templateId: "matrix",
    backend: "svg",
    source: [
      "@transform",
      "title: Zero Matrix",
      "matrix: [[0, 0], [0, 0]]",
    ].join("\n"),
    observeFields: ["cardRect", "svgTexts", "readoutTexts"],
    actions: [],
    readySignal: "fonts.ready + 3 rAFs",
    expectedOutput: "Rank 0, det 0, eigenvalues 0 without NaN or infinite coordinates.",
  },
  {
    id: "matrix-transform-overlap",
    description: "2D linear transformation checking top-left matrix badge vs basis labels",
    kind: "template",
    templateId: "matrix",
    backend: "svg",
    source: [
      "@transform",
      "title: Shear Transform",
      "matrix: [[1.2, 0.8], [0, 1]]",
      "showEigenvectors: true",
    ].join("\n"),
    observeFields: ["cardRect", "svgTexts", "overlayBoxes"],
    actions: [],
    readySignal: "fonts.ready + 3 rAFs",
    expectedOutput: "Matrix overlay box does not cover basis vector labels.",
  },
  {
    id: "tree-rbtree",
    description: "Red-Black Tree (S0.3a / VISUAL.md §4)",
    kind: "template",
    templateId: "tree",
    backend: "svg",
    source: [
      "@rbtree",
      "title: Red-Black Tree",
      'nodes: ["13:B","8:R","17:R","1:B","11:B","15:B","25:B"]',
    ].join("\n"),
    observeFields: ["cardRect", "svgTexts", "nodeCount"],
    actions: [],
    readySignal: "fonts.ready + 3 rAFs",
    expectedOutput: "All 7 nodes render with red/black semantics and readable node text.",
  },
  {
    id: "tree-long-zh",
    description: "Tree with long Chinese labels testing text clipping and narrow layout",
    kind: "template",
    templateId: "tree",
    backend: "svg",
    source: [
      "@tree",
      "title: 长中文标签语法树",
      "nodes:",
      "  - { id: root, label: 表达式根节点 }",
      "  - { id: left, label: 左侧累加子表达式 }",
      "  - { id: right, label: 右侧归一化因子 }",
      "  - { id: ll, label: 边界条件检查 }",
      "  - { id: lr, label: 浮点容差常量 }",
      "edges:",
      "  - [root, left]",
      "  - [root, right]",
      "  - [left, ll]",
      "  - [left, lr]",
    ].join("\n"),
    observeFields: ["cardRect", "svgTexts", "horizontalOverflowPx"],
    actions: [],
    readySignal: "fonts.ready + 3 rAFs",
    expectedOutput: "Long Chinese node labels remain legible without overlapping siblings.",
  },
  {
    id: "venn-euler-triple-0",
    description: "Three-set Euler diagram with triple intersection = 0 (S0.3a / VISUAL.md §4)",
    kind: "template",
    templateId: "venn",
    backend: "svg",
    source: EULER_ZERO_TRIPLE_SOURCE,
    observeFields: ["cardRect", "title", "subtitle", "svgTexts", "readoutTexts"],
    actions: [],
    readySignal: "fonts.ready + 3 rAFs",
    expectedOutput: "Does not claim exact area proportionality while rendering non-zero triple overlap for count 0.",
  },
  {
    id: "venn-euler-triple-20",
    description: "Three-set Euler diagram control with triple intersection = 20",
    kind: "template",
    templateId: "venn",
    backend: "svg",
    source: EULER_NONZERO_TRIPLE_CONTROL_SOURCE,
    observeFields: ["cardRect", "title", "subtitle", "svgTexts", "readoutTexts"],
    actions: [],
    readySignal: "fonts.ready + 3 rAFs",
    expectedOutput: "Clearly distinguishes atomic region counts from triple=0.",
  },
  {
    id: "mem-bitfield-64-all-ones",
    description: "64-bit quoted all-ones bitfield register (0xffffffffffffffff)",
    kind: "template",
    templateId: "mem",
    backend: "svg",
    source: [
      "@bitfield",
      "title: 64-bit All-Ones Register",
      "bits: 64",
      'value: "0xffffffffffffffff"',
      "fields:",
      "  - { name: SIGN, range: [63, 63] }",
      "  - { name: EXP, range: [62, 52] }",
      "  - { name: MANTISSA, range: [51, 0] }",
    ].join("\n"),
    observeFields: ["cardRect", "svgTexts", "minSvgFontHeightPx", "readoutTexts"],
    actions: [],
    readySignal: "fonts.ready + 3 rAFs",
    expectedOutput: "Retains exact 64-bit value 0xffffffffffffffff (18446744073709551615) and readable bit labels.",
  },
  {
    id: "mem-bitfield-32",
    description: "32-bit bitfield register (checks narrow 342px bit-number shrinkage)",
    kind: "template",
    templateId: "mem",
    backend: "svg",
    source: [
      "@bitfield",
      "title: IEEE 754 float32",
      "bits: 32",
      'value: "0x40490fdb"',
      "fields:",
      "  - { name: S, range: [31, 31] }",
      "  - { name: EXP, range: [30, 23] }",
      "  - { name: FRAC, range: [22, 0] }",
    ].join("\n"),
    observeFields: ["cardRect", "svgTexts", "minSvgFontHeightPx", "horizontalOverflowPx"],
    actions: [],
    readySignal: "fonts.ready + 3 rAFs",
    expectedOutput: "Bit numbers remain >= 10-12 CSS px even at 342px width (baseline shrinks to ~4.3px).",
  },
  {
    id: "ds-empty",
    description: "Empty stack data structure boundary fixture",
    kind: "template",
    templateId: "ds",
    backend: "svg",
    source: [
      "@stack",
      "title: Empty Stack",
      "items: []",
      "capacity: 4",
    ].join("\n"),
    observeFields: ["cardRect", "svgTexts", "readoutTexts"],
    actions: [],
    readySignal: "fonts.ready + 3 rAFs",
    expectedOutput: "Renders empty structure gracefully without throwing or NaN geometry.",
  },
  {
    id: "ds-long-fsm",
    description: "Controlled long FSM simulation (single-state self-loop, 256-char input)",
    kind: "template",
    templateId: "ds",
    backend: "svg",
    source: [
      "@fsm",
      "title: Long FSM Tape (256)",
      "-> ((q0))",
      "q0 -> q0: a",
      `input: "${"a".repeat(256)}"`,
    ].join("\n"),
    observeFields: ["cardRect", "svgTexts", "readoutTexts", "zoomControls"],
    actions: [],
    readySignal: "fonts.ready + 3 rAFs",
    expectedOutput: "Accepts 256-char input cleanly; tape and zoom controls remain usable.",
  },
  {
    id: "ds-fsm-accept",
    description: "Accepting FSM checking top-right verdict badge vs zoom control overlap",
    kind: "template",
    templateId: "ds",
    backend: "svg",
    source: [
      "@fsm",
      "title: Even-a DFA",
      "-> ((q0))",
      "q0 -> q1: a",
      "q1 -> q0: a",
      "q0 -> q0: b",
      "q1 -> q1: b",
      'input: "abba"',
    ].join("\n"),
    observeFields: ["cardRect", "svgTexts", "zoomControls", "verdictBadge"],
    actions: [],
    readySignal: "fonts.ready + 3 rAFs",
    expectedOutput: "Verdict badge does not overlap SVG zoom controls.",
  },
  {
    id: "duplicate-blocks-plot3d",
    description: "Two identical plot3d blocks mounted together with fixed camera and parameters",
    kind: "duplicate-plot3d",
    backend: "canvas2d",
    source: DUPLICATE_INSTANCE_PLOT3D_SOURCE,
    observeFields: ["cardCount", "cardRects", "canvasNonEmpty"],
    actions: [],
    readySignal: "fonts.ready + 3 rAFs (both cards painted)",
    expectedOutput: "Both identical blocks render independently without cross-cancelling parameter updates.",
    fixedParamSequence: [0.1, 0.9, 0.2],
  },
  {
    id: "pipeline-slow-read",
    description: "Controlled slow-read pipeline schedule using synthetic in-repo fixture JSON",
    kind: "template",
    templateId: "pipeline-schedule",
    backend: "svg",
    source: [
      "template: pipeline-schedule",
      "data: synthetic/s0-slow-pipeline.json",
      "height: 420",
    ].join("\n"),
    observeFields: ["cardRect", "svgTexts", "readoutTexts", "simulatedReadDelayMs"],
    actions: [],
    readySignal: "async readText resolves after 120ms + mount + fonts.ready + 3 rAFs",
    expectedOutput: "Loads synthetic pipeline schedule cleanly after simulated async delay without user files.",
    simulatedReadDelayMs: 120,
  },
];

export const VISUAL_FIXTURE_BY_ID: Readonly<Record<string, VisualFixture>> = Object.fromEntries(
  VISUAL_FIXTURES.map((f) => [f.id, f]),
);
