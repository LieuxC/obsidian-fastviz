import { ResourceBag } from "../../core/runtime/resourceBag";
import { createStore, type Store } from "../../core/state/store";
import { TimelineController, type TimelineClock } from "../../core/state/timeline";
import type { FrameScheduler } from "../../core/runtime/frameScheduler";
import type { Diagnostics } from "../../core/runtime/diagnostics";
import type { ThemeSource } from "../../core/types";
import type { PipelineData, PipelineState } from "./schema";
import { getActiveEventIds, getPipelineTotalTime, formatTime } from "./palette";
import { TopologyView } from "./topologyView";
import { TimelineView } from "./timelineView";

export interface PipelineInstanceOptions {
  data: PipelineData;
  height: number;
  scheduler: FrameScheduler;
  theme: ThemeSource;
  diagnostics: Diagnostics;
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
        this.pendingRafId = requestAnimationFrame(() => {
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
    const doc = host.ownerDocument;
    const root = doc.createElement("section");
    root.className = "fastviz fastviz-template fastviz-pipeline";
    root.tabIndex = 0;
    root.setAttribute("aria-label", this.options.data.title ?? "流水线调度可视化");
    root.style.minHeight = `${this.options.height}px`;

    const title = doc.createElement("div");
    title.className = "fastviz-pipeline-title";
    title.textContent = this.options.data.title ?? "流水线调度";
    root.append(title);

    const topologyHost = doc.createElement("div");
    topologyHost.className = "fastviz-pipeline-topology";
    topologyHost.style.height = `${Math.min(360, Math.max(180, Math.round(this.options.height * 0.34)))}px`;
    const timelineHost = doc.createElement("div");
    timelineHost.className = "fastviz-pipeline-timeline-host";
    root.append(topologyHost, timelineHost);
    this.buildControls(doc, root);
    host.replaceChildren(root);
    this.root = root;

    this.topology = new TopologyView({
      host: topologyHost,
      data: this.options.data,
      store: this.store,
      scheduler: this.options.scheduler,
      theme: this.options.theme,
      diagnostics: this.options.diagnostics,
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
      cancelAnimationFrame(this.pendingRafId);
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

  private buildControls(doc: Document, root: HTMLElement): void {
    const controls = doc.createElement("div");
    controls.className = "fastviz-pipeline-controls";
    const back = doc.createElement("button");
    back.type = "button";
    back.className = "fastviz-tool-button";
    back.textContent = "◀ 上一步";
    const play = doc.createElement("button");
    play.type = "button";
    play.className = "fastviz-tool-button fastviz-pipeline-play";
    this.playButton = play;
    const next = doc.createElement("button");
    next.type = "button";
    next.className = "fastviz-tool-button";
    next.textContent = "下一步 ▶";

    const speedLabel = doc.createElement("label");
    speedLabel.className = "fastviz-pipeline-speed-label";
    speedLabel.textContent = "速度";
    const speed = doc.createElement("select");
    speed.className = "fastviz-pipeline-speed";
    speed.setAttribute("aria-label", "播放速度");
    for (const value of [0.25, 0.5, 1, 2, 4]) {
      const option = doc.createElement("option");
      option.value = String(value);
      option.textContent = `${value}x`;
      if (value === 1) option.selected = true;
      speed.append(option);
    }
    speedLabel.append(speed);

    const slider = doc.createElement("input");
    slider.className = "fastviz-pipeline-time-slider fastviz-param-input";
    slider.type = "range";
    slider.min = "0";
    slider.max = String(this.totalTime);
    slider.step = String(Math.max(this.totalTime / 1000, 0.001));
    slider.value = "0";
    slider.style.setProperty("--fv-progress", "0%");
    slider.setAttribute("aria-label", "流水线当前时间");
    this.timeSlider = slider;
    const time = doc.createElement("span");
    time.className = "fastviz-pipeline-time-label";
    this.timeLabel = time;

    controls.append(back, play, next, speedLabel, slider, time);
    const stepLabel = doc.createElement("div");
    stepLabel.className = "fastviz-pipeline-step-label";
    const stepTitle = doc.createElement("strong");
    const stepBody = doc.createElement("div");
    stepBody.className = "fastviz-pipeline-step-text";
    stepLabel.append(stepTitle, stepBody);
    stepLabel.hidden = this.steps.length === 0;
    this.stepLabel = stepLabel;
    this.stepText = stepBody;
    root.append(controls, stepLabel);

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
      this.timeSlider.style.setProperty("--fv-progress", `${progress.toFixed(1)}%`);
    }
    if (this.timeLabel !== null) this.timeLabel.textContent = formatTime(state.time, this.options.data.schedule.timeUnit);
    if (this.playButton !== null) {
      this.playButton.textContent = state.playing ? "⏸ 暂停" : "▶ 播放";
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
          ? `步骤 0 / ${this.steps.length}`
          : `步骤 ${(state.stepIndex ?? 0) + 1} / ${this.steps.length}：${step.title}`;
      }
      if (this.stepText !== null) this.stepText.textContent = step?.text ?? "";
    }
  }
}
