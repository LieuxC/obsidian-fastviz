import type { Diagnostics } from "../../core/runtime/diagnostics";
import type { FrameScheduler, Renderable } from "../../core/runtime/frameScheduler";
import { ResourceBag } from "../../core/runtime/resourceBag";
import type { ParamSpec } from "../../core/types";

export interface ParamControlOptions {
  params: ParamSpec[];
  values: number[];
  onInput(values: number[]): void;
  onChange(values: number[]): void;
  diagnostics?: Diagnostics;
  scheduler?: FrameScheduler;
}

let nextParamControlId = 1;
const CYCLE_DURATION_SECONDS = 6;

function snapToStep(value: number, param: ParamSpec): number {
  if (!(param.step > 0)) return Math.min(param.max, Math.max(param.min, value));
  const steps = Math.round((value - param.min) / param.step);
  const snapped = param.min + steps * param.step;
  const clamped = Math.min(param.max, Math.max(param.min, snapped));
  const decimals = param.step.toString().split(".")[1]?.length ?? 0;
  return Number(clamped.toFixed(Math.min(8, decimals + 2)));
}

function progressPercent(value: number, param: ParamSpec): string {
  const span = param.max - param.min;
  if (!(span > 0)) return "50%";
  const ratio = Math.min(1, Math.max(0, (value - param.min) / span));
  return `${(ratio * 100).toFixed(1)}%`;
}

export function createParamControls(parent: HTMLDivElement, options: ParamControlOptions): () => void {
  const doc = parent.ownerDocument;
  const resources = new ResourceBag(options.diagnostics);
  const currentValues = options.params.map((param, index) => options.values[index] ?? param.value);
  const stopAnimations: Array<() => void> = [];
  parent.replaceChildren();
  parent.hidden = options.params.length === 0;

  options.params.forEach((param, index) => {
    const row = doc.createElement("div");
    row.className = "fastviz-param-row";
    const id = `fastviz-param-${nextParamControlId++}`;

    const playBtn = doc.createElement("button");
    playBtn.type = "button";
    playBtn.className = "fastviz-param-play";
    playBtn.textContent = "▶";
    playBtn.title = `自动演示参数 ${param.name}`;
    playBtn.setAttribute("aria-label", `自动演示参数 ${param.name}`);
    playBtn.setAttribute("aria-pressed", "false");

    const name = doc.createElement("label");
    name.className = "fastviz-param-name";
    name.htmlFor = id;
    name.textContent = param.name;

    const initialValue = currentValues[index] ?? param.value;
    const input = doc.createElement("input");
    input.id = id;
    input.className = "fastviz-param-input";
    input.type = "range";
    input.min = String(param.min);
    input.max = String(param.max);
    input.step = String(param.step);
    input.value = String(initialValue);
    input.style.setProperty("--fv-progress", progressPercent(initialValue, param));
    input.setAttribute("aria-label", param.name);

    const numberInput = doc.createElement("input");
    numberInput.className = "fastviz-param-number";
    numberInput.type = "number";
    numberInput.min = String(param.min);
    numberInput.max = String(param.max);
    numberInput.step = String(param.step);
    numberInput.value = String(initialValue);
    numberInput.setAttribute("aria-label", `${param.name} 数值`);

    const syncControls = (nextValue: number): void => {
      currentValues[index] = nextValue;
      input.value = String(nextValue);
      input.style.setProperty("--fv-progress", progressPercent(nextValue, param));
      if (doc.activeElement !== numberInput) {
        numberInput.value = String(nextValue);
      }
    };

    let playing = false;
    let phase = 0;
    let lastTimestamp = 0;
    const span = param.max - param.min;
    if (span > 0) {
      phase = Math.min(1, Math.max(0, (initialValue - param.min) / span)) * 0.5;
    }

    const animTask: Renderable = {
      renderFrame: () => {
        if (!playing || options.scheduler === undefined) return;
        const now = performance.now() / 1000;
        const dt = Math.min(0.1, Math.max(0, now - lastTimestamp));
        lastTimestamp = now;
        phase = (phase + dt / CYCLE_DURATION_SECONDS) % 1;
        // Triangle ping-pong wave in [0, 1]
        const wave = phase < 0.5 ? phase * 2 : 2 - phase * 2;
        const nextVal = snapToStep(param.min + wave * span, param);
        if (nextVal !== currentValues[index]) {
          syncControls(nextVal);
          options.onInput([...currentValues]);
        }
        options.scheduler.request(animTask);
      },
    };

    const stopPlayback = (commitFullResolution: boolean): void => {
      if (!playing) return;
      playing = false;
      playBtn.textContent = "▶";
      playBtn.setAttribute("aria-pressed", "false");
      playBtn.classList.remove("is-playing");
      options.scheduler?.cancel(animTask);
      if (commitFullResolution) {
        options.onChange([...currentValues]);
      }
    };

    stopAnimations.push(() => stopPlayback(false));

    if (options.scheduler !== undefined && span > 0) {
      resources.listen(playBtn, "click", () => {
        if (playing) {
          stopPlayback(true);
          return;
        }
        playing = true;
        const cur = currentValues[index] ?? param.value;
        phase = Math.min(1, Math.max(0, (cur - param.min) / span)) * 0.5;
        lastTimestamp = performance.now() / 1000;
        playBtn.textContent = "⏸";
        playBtn.setAttribute("aria-pressed", "true");
        playBtn.classList.add("is-playing");
        options.scheduler?.request(animTask);
      });
    } else {
      playBtn.hidden = true;
    }

    resources.listen(input, "input", () => {
      stopPlayback(false);
      const nextValue = Number(input.value);
      syncControls(nextValue);
      numberInput.value = String(nextValue);
      options.onInput([...currentValues]);
    });

    resources.listen(input, "change", () => {
      stopPlayback(false);
      const nextValue = Number(input.value);
      syncControls(nextValue);
      numberInput.value = String(nextValue);
      options.onChange([...currentValues]);
    });

    const commitNumber = (): void => {
      stopPlayback(false);
      const parsed = Number(numberInput.value);
      if (!Number.isFinite(parsed)) {
        numberInput.value = String(currentValues[index] ?? param.value);
        return;
      }
      const clamped = Math.min(param.max, Math.max(param.min, parsed));
      syncControls(clamped);
      numberInput.value = String(clamped);
      options.onChange([...currentValues]);
    };

    resources.listen(numberInput, "change", commitNumber);
    resources.listen(numberInput, "keydown", ((event: KeyboardEvent) => {
      if (event.key === "Enter") {
        event.preventDefault();
        commitNumber();
      }
    }) as EventListener);

    row.append(playBtn, name, input, numberInput);
    parent.append(row);
  });

  return () => {
    for (const stop of stopAnimations) stop();
    resources.dispose();
    parent.replaceChildren();
  };
}
