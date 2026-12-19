import { getUiStrings } from "../../core/i18n";
import type { Diagnostics } from "../../core/runtime/diagnostics";
import { ResourceBag } from "../../core/runtime/resourceBag";
import type { VisibilityManager } from "../../core/runtime/visibility";
import { applyCssProps } from "../../render/svg/svgUtil";

export interface StepItem {
  id?: string;
  title: string;
  caption?: string;
}

export interface StepPlayerOptions {
  steps: readonly StepItem[];
  initialIndex?: number;
  /** Base interval in milliseconds at 1x speed (default 900). */
  stepIntervalMs?: number;
  /** Element to observe with VisibilityManager for off-screen auto-pause. */
  observeElement?: HTMLElement;
  /** Element receiving Space / ArrowLeft / ArrowRight keyboard shortcuts (defaults to parent). */
  keyboardTarget?: HTMLElement;
  visibility?: VisibilityManager;
  diagnostics?: Diagnostics;
  onStepChange(index: number, step: StepItem | undefined): void;
}

export interface StepPlayerHandle {
  getIndex(): number;
  isPlaying(): boolean;
  getSpeed(): number;
  setSteps(steps: readonly StepItem[], initialIndex?: number): void;
  goTo(index: number): void;
  next(): void;
  prev(): void;
  play(): void;
  pause(): void;
  toggle(): void;
  setSpeed(speed: number): void;
  dispose(): void;
}

const STEP_SPEEDS = [0.5, 1, 2, 4] as const;

export function createStepPlayer(parent: HTMLElement, options: StepPlayerOptions): StepPlayerHandle {
  const resources = new ResourceBag(options.diagnostics);
  const strings = getUiStrings().stepPlayer;
  const baseIntervalMs = Math.max(120, options.stepIntervalMs ?? 900);

  let steps: StepItem[] = [...options.steps];
  let currentIndex = clampIndex(options.initialIndex ?? 0, steps.length);
  let playing = false;
  let speed = 1;
  let timerId: number | null = null;
  let disposed = false;

  const root = parent.createDiv({ cls: "fastviz-step-player" });
  const bar = root.createDiv({ cls: "fastviz-step-bar" });

  const prevBtn = bar.createEl("button", {
    cls: "fastviz-tool-button",
    text: strings.prev,
    attr: { type: "button", "aria-label": strings.prev },
  });
  const playBtn = bar.createEl("button", {
    cls: "fastviz-tool-button fastviz-step-play",
    text: strings.play,
    attr: { type: "button", "aria-pressed": "false" },
  });
  const nextBtn = bar.createEl("button", {
    cls: "fastviz-tool-button",
    text: strings.next,
    attr: { type: "button", "aria-label": strings.next },
  });

  const speedLabel = bar.createEl("label", {
    cls: "fastviz-step-speed-label",
    text: strings.speed,
  });
  const speedSelect = speedLabel.createEl("select", {
    cls: "fastviz-step-speed",
    attr: { "aria-label": strings.speedAria },
  });
  for (const value of STEP_SPEEDS) {
    const option = speedSelect.createEl("option", {
      value: String(value),
      text: `${value}x`,
    });
    if (value === 1) option.selected = true;
  }

  const slider = bar.createEl("input", {
    cls: "fastviz-step-slider fastviz-param-input",
    type: "range",
    value: String(currentIndex),
    attr: {
      min: "0",
      max: String(Math.max(0, steps.length - 1)),
      step: "1",
      "aria-label": strings.sliderAria,
    },
  });

  const counterEl = bar.createSpan({ cls: "fastviz-step-counter" });

  const captionBox = root.createDiv({ cls: "fastviz-step-caption" });
  const captionTitle = captionBox.createEl("strong", { cls: "fastviz-step-caption-title" });
  const captionText = captionBox.createDiv({ cls: "fastviz-step-caption-text" });

  function clampIndex(idx: number, length: number): number {
    if (length <= 0) return 0;
    return Math.min(length - 1, Math.max(0, Math.trunc(idx)));
  }

  function clearTimer(): void {
    if (timerId !== null) {
      resources.clearTimeout(timerId);
      timerId = null;
    }
  }

  function syncUi(): void {
    const total = steps.length;
    root.hidden = total === 0;
    if (total === 0) return;

    const step = steps[currentIndex];
    const maxIdx = Math.max(0, total - 1);
    slider.max = String(maxIdx);
    slider.value = String(currentIndex);
    const pct = maxIdx > 0 ? (currentIndex / maxIdx) * 100 : 100;
    applyCssProps(slider, { "--fv-progress": `${pct.toFixed(1)}%` });

    prevBtn.disabled = currentIndex <= 0;
    nextBtn.disabled = currentIndex >= maxIdx;
    playBtn.disabled = total <= 1;
    playBtn.textContent = playing ? strings.pause : strings.play;
    playBtn.setAttribute("aria-pressed", String(playing));
    if (playing) playBtn.classList.add("is-active");
    else playBtn.classList.remove("is-active");
    speedSelect.value = String(speed);

    counterEl.textContent = `${currentIndex + 1} / ${total}`;
    captionTitle.textContent = strings.stepCounter(currentIndex + 1, total, step?.title);
    const caption = step?.caption ?? "";
    captionText.textContent = caption;
    captionText.hidden = caption.length === 0;
  }

  function scheduleNextTick(): void {
    clearTimer();
    if (!playing || disposed || steps.length <= 1) return;
    const delay = Math.max(80, Math.round(baseIntervalMs / speed));
    timerId = resources.timeout(() => {
      timerId = null;
      if (!playing || disposed) return;
      if (currentIndex < steps.length - 1) {
        currentIndex += 1;
        syncUi();
        options.onStepChange(currentIndex, steps[currentIndex]);
        if (currentIndex < steps.length - 1) {
          scheduleNextTick();
        } else {
          pause();
        }
      } else {
        pause();
      }
    }, delay);
  }

  function pause(): void {
    clearTimer();
    if (!playing) return;
    playing = false;
    syncUi();
  }

  function play(): void {
    if (disposed || playing || steps.length <= 1) return;
    if (currentIndex >= steps.length - 1) {
      currentIndex = 0;
      options.onStepChange(currentIndex, steps[currentIndex]);
    }
    playing = true;
    syncUi();
    scheduleNextTick();
  }

  function toggle(): void {
    if (playing) pause();
    else play();
  }

  function goTo(index: number): void {
    if (disposed || steps.length === 0) return;
    pause();
    const nextIdx = clampIndex(index, steps.length);
    if (nextIdx === currentIndex) {
      syncUi();
      return;
    }
    currentIndex = nextIdx;
    syncUi();
    options.onStepChange(currentIndex, steps[currentIndex]);
  }

  function next(): void {
    if (steps.length === 0) return;
    goTo(currentIndex + 1);
  }

  function prev(): void {
    if (steps.length === 0) return;
    goTo(currentIndex - 1);
  }

  function setSpeed(nextSpeed: number): void {
    if (disposed || !(STEP_SPEEDS as readonly number[]).includes(nextSpeed)) return;
    speed = nextSpeed;
    syncUi();
    if (playing) scheduleNextTick();
  }

  function setSteps(nextSteps: readonly StepItem[], initialIndex = 0): void {
    if (disposed) return;
    pause();
    steps = [...nextSteps];
    currentIndex = clampIndex(initialIndex, steps.length);
    syncUi();
    if (steps.length > 0) {
      options.onStepChange(currentIndex, steps[currentIndex]);
    }
  }

  resources.listen(prevBtn, "click", () => prev());
  resources.listen(playBtn, "click", () => toggle());
  resources.listen(nextBtn, "click", () => next());
  resources.listen(speedSelect, "change", () => setSpeed(Number(speedSelect.value)));
  resources.listen(slider, "input", () => goTo(Number(slider.value)));

  const kbTarget = options.keyboardTarget ?? parent;
  resources.listen(kbTarget, "keydown", ((event: KeyboardEvent) => {
    if (steps.length === 0) return;
    const target = event.target as HTMLElement | null;
    if (
      target !== null
      && typeof target.closest === "function"
      && target.closest("button, input, select, textarea, [contenteditable='true']") !== null
    ) {
      return;
    }
    if (event.key === " ") {
      event.preventDefault();
      toggle();
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      prev();
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      next();
    }
  }) as EventListener);

  if (options.visibility !== undefined && options.observeElement !== undefined) {
    resources.add(options.visibility.observe(options.observeElement, (visible) => {
      if (!visible) pause();
    }));
  }

  syncUi();

  return {
    getIndex: () => currentIndex,
    isPlaying: () => playing,
    getSpeed: () => speed,
    setSteps,
    goTo,
    next,
    prev,
    play,
    pause,
    toggle,
    setSpeed,
    dispose(): void {
      if (disposed) return;
      disposed = true;
      clearTimer();
      playing = false;
      resources.dispose();
      root.remove();
    },
  };
}
