export interface PipelineCycleDiagnostic {
  kind: "dependency-cycle";
  cycleIds: string[];
  paths: string[];
  message: string;
}

export interface PipelineTimingViolation {
  kind: "timing-violation";
  eventId: string;
  dependencyId: string;
  path: string;
  timeUnit: PipelineData["schedule"]["timeUnit"];
  predecessorEnd: number;
  successorStart: number;
  overlapAmount: number;
  message: string;
}

export type PipelineScheduleIssue = PipelineCycleDiagnostic | PipelineTimingViolation;

export interface PipelineScheduleDiagnostics {
  scheduleValid: boolean;
  complete: boolean;
  hasCycle: boolean;
  cycles: PipelineCycleDiagnostic[];
  timingViolations: PipelineTimingViolation[];
  issues: PipelineScheduleIssue[];
}

export interface PipelineData {
  schemaVersion: 1;
  template: "pipeline-schedule";
  title?: string;
  topology: {
    stages: number;
    devicesPerStage: number;
    layout?: "isometric" | "flat";
    stageLabels?: string[];
  };
  schedule: {
    timeUnit: "s" | "ms" | "us" | "step";
    events: PipelineEvent[];
    kinds?: Record<string, { label: string; color?: string }>;
  };
  narrative?: NarrativeStep[];
  diagnostics?: PipelineScheduleDiagnostics;
}

export interface PipelineEvent {
  id: string;
  stage: number;
  batch: number;
  kind: string;
  start: number;
  duration: number;
  devices?: number[];
  dependsOn?: string[];
  label?: string;
}

export interface NarrativeStep {
  id: string;
  title: string;
  text?: string;
  at: number;
  until?: number;
  focus?: string[];
}

export interface PipelineState {
  time: number;
  playing: boolean;
  speed: number;
  stepIndex: number | null;
  focus: string[];
  selectedEventId: string | null;
  hoverEventId: string | null;
}

