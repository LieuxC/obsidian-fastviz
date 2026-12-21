export interface TimelineStep {
  id: string;
  title: string;
  text?: string;
  at: number;
  until?: number;
  focus?: string[];
}

export interface TimelineState {
  time: number;
  playing: boolean;
  speed: number;
  stepIndex: number | null;
  focus: string[];
  selectedEventId: string | null;
  hoverEventId: string | null;
}

export type TimelineWritableState = Pick<TimelineState, "time" | "playing" | "speed" | "stepIndex" | "focus">;
export type TimelinePatch = Partial<TimelineWritableState>;

/**
 * Strongly-typed store slice consumed by TimelineController.
 * Accepts Store<TimelineState> directly, or any extended Store<S> via a typed setter
 * without double assertions or any.
 */
export interface TimelineStore<S extends TimelineState = TimelineState> {
  get(): S;
  set(patch: TimelinePatch): void;
}

export interface TimelineClock {
  now(): number;
  request(callback: () => void): void;
}

const SPEEDS = [0.25, 0.5, 1, 2, 4] as const;

export class TimelineController<S extends TimelineState = TimelineState> {
  private lastTime = 0;
  private disposed = false;
  private readonly steps: TimelineStep[];

  constructor(
    private readonly store: TimelineStore<S>,
    private readonly totalTime: number,
    steps: TimelineStep[],
    private readonly clock: TimelineClock,
    private readonly activeEventIdsAt?: (time: number) => string[],
  ) {
    this.steps = [...steps].sort((left, right) => left.at - right.at);
  }

  play(): void {
    if (this.disposed || this.store.get().playing || this.totalTime <= 0) return;
    const now = this.clock.now();
    if (!Number.isFinite(now)) return;
    const state = this.store.get();
    // 若已播到末尾，点击播放自动从头开始，符合现代播放器直觉
    const restartFromZero = state.time >= this.totalTime;
    const startTime = restartFromZero ? 0 : state.time;
    const startStepIndex = this.indexAt(startTime);
    const activeStep = startStepIndex === null ? undefined : this.steps[startStepIndex];
    const nextFocus = activeStep?.focus !== undefined ? [...activeStep.focus] : [];
    this.lastTime = now;
    this.store.set({
      time: startTime,
      stepIndex: startStepIndex,
      focus: nextFocus,
      playing: true,
    });
    this.clock.request(this.onFrame);
  }

  pause(): void {
    if (this.disposed || !this.store.get().playing) return;
    this.store.set({ playing: false });
  }

  toggle(): void {
    if (this.store.get().playing) this.pause();
    else this.play();
  }

  seek(time: number): void {
    if (this.disposed || !Number.isFinite(time)) return;
    const bounded = Math.min(this.totalTime, Math.max(0, time));
    const current = this.store.get();
    const nextStepIndex = this.indexAt(bounded);
    if (nextStepIndex !== current.stepIndex) {
      const nextStep = nextStepIndex === null ? undefined : this.steps[nextStepIndex];
      const focus = nextStep?.focus !== undefined ? [...nextStep.focus] : [];
      this.store.set({ time: bounded, stepIndex: nextStepIndex, focus });
    } else {
      this.store.set({ time: bounded, stepIndex: nextStepIndex });
    }
  }

  stepTo(index: number): void {
    if (this.disposed || !Number.isInteger(index) || index < 0 || index >= this.steps.length) return;
    const step = this.steps[index];
    if (step === undefined) return;
    this.pause();
    const bounded = Math.min(this.totalTime, Math.max(0, step.at));
    this.store.set({
      time: bounded,
      stepIndex: index,
      focus: step.focus === undefined ? (this.activeEventIdsAt?.(bounded) ?? []) : [...step.focus],
    });
  }

  next(): void {
    const current = this.store.get().stepIndex;
    const target = current === null ? 0 : Math.min(this.steps.length - 1, current + 1);
    this.stepTo(target);
  }

  prev(): void {
    const current = this.store.get().stepIndex;
    const target = current === null ? -1 : Math.max(0, current - 1);
    this.stepTo(target);
  }

  setSpeed(speed: number): void {
    if (this.disposed || !SPEEDS.includes(speed as typeof SPEEDS[number])) return;
    this.store.set({ speed });
  }

  dispose(): void {
    if (this.disposed) return;
    this.store.set({ playing: false });
    this.disposed = true;
  }

  private readonly onFrame = (): void => {
    if (this.disposed || !this.store.get().playing) return;
    const now = this.clock.now();
    if (!Number.isFinite(now)) {
      this.pause();
      return;
    }
    const dt = Math.max(0, now - this.lastTime);
    this.lastTime = now;
    const state = this.store.get();
    const elapsedFraction = dt * state.speed / 10;
    const remaining = Math.max(0, this.totalTime - state.time);
    let nextTime = elapsedFraction >= remaining / this.totalTime
      ? this.totalTime
      : state.time + elapsedFraction * this.totalTime;
    let stopAt: number | null = null;

    for (let index = 0; index < this.steps.length; index += 1) {
      const step = this.steps[index];
      if (step?.until === undefined || step.until <= state.time || step.until > nextTime) continue;
      if (this.indexAt(step.until) === index && (stopAt === null || step.until < stopAt)) stopAt = step.until;
    }
    if (stopAt !== null) nextTime = stopAt;
    if (nextTime >= this.totalTime) {
      nextTime = this.totalTime;
      stopAt = this.totalTime;
    }
    this.seek(nextTime);
    if (stopAt !== null) this.pause();
    else if (this.store.get().playing) this.clock.request(this.onFrame);
  };

  private indexAt(time: number): number | null {
    let index: number | null = null;
    for (let current = 0; current < this.steps.length; current += 1) {
      const step = this.steps[current];
      if (step !== undefined && step.at <= time) index = current;
      else break;
    }
    return index;
  }
}
