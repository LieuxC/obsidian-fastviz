import { getUiStrings } from "../../core/i18n";
import { ResourceBag } from "../../core/runtime/resourceBag";
import type { VisibilityManager } from "../../core/runtime/visibility";
import { createStore, type Store } from "../../core/state/store";
import { TimelineController, type TimelineClock } from "../../core/state/timeline";
import type { FrameScheduler } from "../../core/runtime/frameScheduler";
import type { Diagnostics } from "../../core/runtime/diagnostics";
import type { ThemeSource } from "../../core/types";
import { applyCssProps } from "../../render/svg/svgUtil";
import type { PipelineData, PipelineScheduleDiagnostics, PipelineState } from "./schema";
import { getActiveEventIds, getPipelineTotalTime, formatTime } from "./palette";
import { TopologyView } from "./topologyView";
import { TimelineView } from "./timelineView";
import { diagnosePipelineSchedule } from "./validate";

export interface PipelineInstanceOptions {
  data: PipelineData;
  height: number;
  scheduler: FrameScheduler;
  theme: ThemeSource;
  diagnostics: Diagnostics;
  visibility?: VisibilityManager;
  isMobile?: boolean;
  clock?: TimelineClock;
}

export interface PipelineStateSnapshot {
  time: number;
  stepIndex: number | null;
}

export class PipelineInstance {
  private readonly resources: ResourceBag;
  private readonly totalTime: number;
  private readonly steps: NonNullable<PipelineData["narrative"]>;
  private readonly store: Store<PipelineState>;
  private readonly timeline: TimelineController;
  private topology: TopologyView | null = null;
  private timelineView: TimelineView | null = null;
  private root: HTMLElement | null = null;
  private timeSlider: HTMLInputElement | null = null;
  private timeLabel: HTMLSpanElement | null = null;
  private playButton: HTMLButtonElement | null = null;
  private stepLabel: HTMLDivElement | null = null;
  private stepText: HTMLDivElement | null = null;
  private pendingRafId: number | null = null;
  private disposed = false;

  constructor(private readonly options: PipelineInstanceOptions) {
    this.resources = new ResourceBag(options.diagnostics);
    this.totalTime = getPipelineTotalTime(options.data);
    this.steps = options.data.narrative ?? [];
    const initialStep = this.steps.reduce<number | null>((current, step, index) => step.at <= 0 ? index : current, null);
    const initialFocus = initialStep !== null
      ? (this.steps[initialStep]?.focus ? [...(this.steps[initialStep]?.focus ?? [])] : getActiveEventIds(options.data, 0))
      : [];
    this.store = createStore<PipelineState>({
      time: 0,
      playing: false,
      speed: 1,
      stepIndex: initialStep,
      focus: initialFocus,
      selectedEventId: null,
      hoverEventId: null,
    });
    const clock: TimelineClock = options.clock ?? {
      now: () => performance.now() / 1000,
      request: (callback: () => void) => {
        this.pendingRafId = window.requestAnimationFrame(() => {
          this.pendingRafId = null;
          if (!this.disposed) callback();
        });
      },
    };
    this.timeline = new TimelineController(
      this.store,
      this.totalTime,
      this.steps,
      clock,
      (time) => getActiveEventIds(options.data, time),
    );
  }

  mount(host: HTMLElement): void {
    if (this.disposed) throw new Error("流水线模板实例已释放。");
    if (this.root !== null) return;
    host.replaceChildren();
    const root = host.createEl("section", {
      cls: "fastviz fastviz-template fastviz-pipeline",
      attr: { "aria-label": this.options.data.title ?? "流水线调度可视化" },
    });
    root.tabIndex = 0;
    applyCssProps(root, { "--fv-min-height": `${this.options.height}px` });

    const diagnostics: PipelineScheduleDiagnostics = this.options.data.diagnostics
      ?? diagnosePipelineSchedule(this.options.data.schedule.events, this.options.data.schedule.timeUnit);
    root.dataset.scheduleValid = diagnostics.scheduleValid ? "true" : "false";

    root.createDiv({
      cls: "fastviz-pipeline-title",
      text: this.options.data.title ?? "流水线调度",
    });

    if (!diagnostics.scheduleValid) {
      const diagStrings = getUiStrings().pipelineDiagnostics;
      let bannerText: string;
      if (diagnostics.issues.length > 0) {
        const parts = diagnostics.issues.map((issue) => {
          if (issue.kind === "dependency-cycle") {
            return diagStrings.cycleIssue(issue.cycleIds, issue.paths);
          }
          const fmt = (n: number): string => Number(n.toPrecision(12)).toString();
          return diagStrings.timingIssue(
            issue.eventId,
            issue.dependencyId,
            fmt(issue.predecessorEnd),
            fmt(issue.successorStart),
            fmt(issue.overlapAmount),
            issue.timeUnit,
            issue.path,
          );
        });
        bannerText = `${diagStrings.bannerPrefix(diagnostics.issues.length)}${parts.join("; ")}`;
      } else {
        bannerText = diagStrings.incompleteData;
      }
      root.createDiv({
        cls: "fastviz-pipeline-diagnostics",
        text: bannerText,
        attr: { role: "status", "data-issue-count": String(diagnostics.issues.length) },
      });
    }

    const topoHeight = Math.min(360, Math.max(180, Math.round(this.options.height * 0.34)));
    const topologyHost = root.createDiv({ cls: "fastviz-pipeline-topology" });
    applyCssProps(topologyHost, {
      "--fv-topo-height": `${topoHeight}px`,
      "--fv-stage-height": `${topoHeight}px`,
    });
    const timelineHost = root.createDiv({ cls: "fastviz-pipeline-timeline-host" });
    this.buildControls(root);
    this.root = root;

    this.topology = new TopologyView({
      host: topologyHost,
      data: this.options.data,
      store: this.store,
      scheduler: this.options.scheduler,
      theme: this.options.theme,
      diagnostics: this.options.diagnostics,
      visibility: this.options.visibility,
      isMobile: this.options.isMobile,
      explicitHeight: topoHeight,
    });
    this.timelineView = new TimelineView({
      host: timelineHost,
      data: this.options.data,
      totalTime: this.totalTime,
      store: this.store,
      scheduler: this.options.scheduler,
      theme: this.options.theme,
      diagnostics: this.options.diagnostics,
      pause: () => this.timeline.pause(),
      seek: (time) => this.timeline.seek(time),
    });
    this.resources.add(this.store.subscribe(() => this.updateControls()));
    if (this.options.visibility !== undefined) {
      this.resources.add(this.options.visibility.observe(root, (visible) => {
        if (!visible) this.timeline.pause();
      }));
    }
    this.updateControls();
  }

  snapshot(): PipelineStateSnapshot {
    const state = this.store.get();
    return { time: state.time, stepIndex: state.stepIndex };
  }

  restore(snapshot: unknown): void {
    if (typeof snapshot !== "object" || snapshot === null) return;
    const value = snapshot as Partial<PipelineStateSnapshot>;
    if (typeof value.time !== "number" || !Number.isFinite(value.time)) return;
    this.timeline.pause();
    this.timeline.seek(value.time);
    if (value.stepIndex === null || (typeof value.stepIndex === "number" && Number.isInteger(value.stepIndex))) {
      const next = value.stepIndex === null
        ? null
        : Math.min(this.steps.length - 1, Math.max(-1, value.stepIndex));
      this.store.set({ stepIndex: next === -1 ? null : next });
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.pendingRafId !== null) {
      window.cancelAnimationFrame(this.pendingRafId);
      this.pendingRafId = null;
    }
    this.timeline.dispose();
    this.timelineView?.dispose();
    this.topology?.dispose();
    this.timelineView = null;
    this.topology = null;
    this.resources.dispose();
    this.root?.remove();
    this.root = null;
  }

  private buildControls(root: HTMLElement): void {
    const stepStrings = getUiStrings().stepPlayer;
    const controls = root.createDiv({ cls: "fastviz-pipeline-controls" });
    const back = controls.createEl("button", {
      cls: "fastviz-tool-button",
      text: stepStrings.prev,
      attr: { type: "button" },
    });
    const play = controls.createEl("button", {
      cls: "fastviz-tool-button fastviz-pipeline-play",
      attr: { type: "button" },
    });
    this.playButton = play;
    const next = controls.createEl("button", {
      cls: "fastviz-tool-button",
      text: stepStrings.next,
      attr: { type: "button" },
    });

    const speedLabel = controls.createEl("label", {
      cls: "fastviz-pipeline-speed-label",
      text: stepStrings.speed,
    });
    const speed = speedLabel.createEl("select", {
      cls: "fastviz-pipeline-speed",
      attr: { "aria-label": stepStrings.speedAria },
    });
    for (const value of [0.25, 0.5, 1, 2, 4]) {
      const option = speed.createEl("option", {
        value: String(value),
        text: `${value}x`,
      });
      if (value === 1) option.selected = true;
    }

    const slider = controls.createEl("input", {
      cls: "fastviz-pipeline-time-slider fastviz-param-input",
      type: "range",
      value: "0",
      attr: {
        min: "0",
        max: String(this.totalTime),
        step: String(Math.max(this.totalTime / 1000, 0.001)),
        "aria-label": "流水线当前时间",
      },
    });
    this.timeSlider = slider;
    const time = controls.createSpan({ cls: "fastviz-pipeline-time-label" });
    this.timeLabel = time;

    const stepLabel = root.createDiv({ cls: "fastviz-pipeline-step-label" });
    stepLabel.createEl("strong");
    const stepBody = stepLabel.createDiv({ cls: "fastviz-pipeline-step-text" });
    stepLabel.hidden = this.steps.length === 0;
    this.stepLabel = stepLabel;
    this.stepText = stepBody;

    this.resources.listen(back, "click", () => this.timeline.prev());
    this.resources.listen(play, "click", () => this.timeline.toggle());
    this.resources.listen(next, "click", () => this.timeline.next());
    this.resources.listen(speed, "change", () => this.timeline.setSpeed(Number(speed.value)));
    this.resources.listen(slider, "input", () => {
      this.timeline.pause();
      this.timeline.seek(Number(slider.value));
    });
    this.resources.listen(root, "keydown", ((event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target !== null && typeof target.closest === "function"
        && target.closest("button, input, select, textarea, [contenteditable='true']") !== null) return;
      if (event.key === " ") {
        event.preventDefault();
        this.timeline.toggle();
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        this.timeline.prev();
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        this.timeline.next();
      }
    }) as EventListener);
  }

  private updateControls(): void {
    const state = this.store.get();
    if (this.timeSlider !== null) {
      if (this.timeSlider.ownerDocument.activeElement !== this.timeSlider) {
        this.timeSlider.value = String(state.time);
      }
      const progress = this.totalTime > 0 ? Math.min(100, Math.max(0, (state.time / this.totalTime) * 100)) : 0;
      applyCssProps(this.timeSlider, { "--fv-progress": `${progress.toFixed(1)}%` });
    }
    if (this.timeLabel !== null) this.timeLabel.textContent = formatTime(state.time, this.options.data.schedule.timeUnit);
    const stepStrings = getUiStrings().stepPlayer;
    if (this.playButton !== null) {
      this.playButton.textContent = state.playing ? stepStrings.pause : stepStrings.play;
      this.playButton.setAttribute("aria-pressed", String(state.playing));
      this.playButton.classList.toggle("is-active", state.playing);
    }
    const speed = this.root?.querySelector<HTMLSelectElement>(".fastviz-pipeline-speed");
    if (speed !== null && speed !== undefined) speed.value = String(state.speed);
    if (this.stepLabel !== null) this.stepLabel.hidden = this.steps.length === 0;
    if (this.steps.length > 0) {
      const step = state.stepIndex === null ? undefined : this.steps[state.stepIndex];
      const heading = this.stepLabel?.querySelector("strong");
      if (heading !== undefined && heading !== null) {
        heading.textContent = step === undefined
          ? stepStrings.stepCounter(0, this.steps.length)
          : stepStrings.stepCounter((state.stepIndex ?? 0) + 1, this.steps.length, step.title);
      }
      if (this.stepText !== null) this.stepText.textContent = step?.text ?? "";
    }
  }
}
