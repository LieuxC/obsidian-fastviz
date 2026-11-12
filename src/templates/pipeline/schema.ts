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

