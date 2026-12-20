/**
 * Self-contained synthetic pipeline schedule JSON fixture for S0.3a slow-read testing.
 * Contains zero user files or vault paths.
 */
export const SYNTHETIC_PIPELINE_SLOW_DATA = {
  schemaVersion: 1,
  template: "pipeline-schedule",
  title: "Synthetic Slow-Read Pipeline (S0.3a)",
  topology: {
    stages: 3,
    devicesPerStage: 2,
    layout: "isometric",
    stageLabels: ["Stage 1", "Stage 2", "Stage 3"],
  },
  schedule: {
    timeUnit: "s",
    events: [
      { id: "F1-1", stage: 1, batch: 1, kind: "forward", start: 0, duration: 1 },
      { id: "F2-1", stage: 2, batch: 1, kind: "forward", start: 1, duration: 1, dependsOn: ["F1-1"] },
      { id: "F3-1", stage: 3, batch: 1, kind: "forward", start: 2, duration: 1, dependsOn: ["F2-1"] },
      { id: "B3-1", stage: 3, batch: 1, kind: "backward", start: 3, duration: 2, dependsOn: ["F3-1"] },
      { id: "B2-1", stage: 2, batch: 1, kind: "backward", start: 5, duration: 2, dependsOn: ["B3-1"] },
      { id: "B1-1", stage: 1, batch: 1, kind: "backward", start: 7, duration: 2, dependsOn: ["B2-1"] },
    ],
    kinds: {
      forward: { label: "Forward", color: "#4C78A8" },
      backward: { label: "Backward", color: "#F58518" },
    },
  },
  narrative: [
    { id: "fill", title: "Fill", text: "Micro-batch enters Stage 1.", at: 0 },
    { id: "backward", title: "Backward", text: "Gradients flow back from Stage 3.", at: 3 },
  ],
} as const;

export const SYNTHETIC_PIPELINE_SLOW_JSON = JSON.stringify(SYNTHETIC_PIPELINE_SLOW_DATA);
