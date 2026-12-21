import { getUiStrings } from "../../core/i18n";
import type { Diagnostics } from "../../core/runtime/diagnostics";
import type { FrameScheduler, Renderable } from "../../core/runtime/frameScheduler";
import { ResourceBag } from "../../core/runtime/resourceBag";
import type {
  BooleanParamSpec,
  ParamPresetSpec,
  ParamSpec,
  SandboxParamPresetSpec,
  SandboxParamSpec,
} from "../../core/types";
import { applyCssProps } from "../svg/svgUtil";
import { prefersReducedMotion } from "./printContext";

export type {
  BooleanParamSpec,
  ParamPresetSpec,
  SandboxParamPresetSpec,
  SandboxParamSpec,
};

export type ParamInputSource = "user" | "autoplay";
export type PlaybackPauseReason = "user" | "auto";

export interface ParamControlsHandle {
  (): void;
  pause(reason?: PlaybackPauseReason): void;
  resume(reason?: PlaybackPauseReason): void;
  stopAutoplay(): void;
  isPlaying(): boolean;
  isAutoPaused(): boolean;
  dispose(): void;
}

export interface ParamControlOptions {
  params: ParamSpec[];
  presets?: ParamPresetSpec[];
  values: number[];
  onInput(values: number[], source?: ParamInputSource): void;
  onChange(values: number[]): void;
  diagnostics?: Diagnostics;
  scheduler?: FrameScheduler;
  /** Optional clock provider (ms) for deterministic playback tests; defaults to performance.now. */
  now?: () => number;
}

export interface SandboxParamControlOptions {
  params: SandboxParamSpec[];
  presets?: SandboxParamPresetSpec[];
  values: Record<string, number | boolean>;
  onInput(values: Record<string, number | boolean>, source?: ParamInputSource): void;
  onChange(values: Record<string, number | boolean>): void;
  diagnostics?: Diagnostics;
  scheduler?: FrameScheduler;
  /** Optional clock provider (ms) for deterministic playback tests; defaults to performance.now. */
  now?: () => number;
}

export type SandboxParamControlsHandle = ParamControlsHandle;

interface RowPlaybackController {
  sync: (nextValue: number, forceNumberSync?: boolean) => void;
  pause: (reason?: PlaybackPauseReason) => void;
  resume: (reason?: PlaybackPauseReason) => void;
  stop: (commitFullResolution?: boolean) => void;
  dispose: () => void;
  isPlaying: () => boolean;
  isAutoPaused: () => boolean;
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

function appendNumericParamRow(
  parent: HTMLDivElement,
  doc: Document,
  resources: ResourceBag,
  param: ParamSpec,
  initialValue: number,
  scheduler: FrameScheduler | undefined,
  nowFn: () => number,
  callbacks: {
    getValue(): number;
    setValue(next: number): void;
    onInput(source: ParamInputSource): void;
    onChange(): void;
  },
): RowPlaybackController {
  const ui = getUiStrings().paramControls;
  const row = parent.createDiv({ cls: "fastviz-param-row" });
  const id = `fastviz-param-${nextParamControlId++}`;

  const playBtn = row.createEl("button", {
    cls: "fastviz-param-play",
    text: "▶",
    title: ui.autoplayParam(param.name),
    attr: {
      type: "button",
      "aria-label": ui.autoplayParam(param.name),
      "aria-pressed": "false",
    },
  });

  const name = row.createEl("label", {
    cls: "fastviz-param-name",
    text: param.name,
  });
  name.htmlFor = id;

  const input = row.createEl("input", {
    cls: "fastviz-param-input",
    type: "range",
    value: String(initialValue),
    attr: { "aria-label": param.name },
  });
  input.id = id;
  input.min = String(param.min);
  input.max = String(param.max);
  input.step = String(param.step);
  applyCssProps(input, { "--fv-progress": progressPercent(initialValue, param) });

  const numberInput = row.createEl("input", {
    cls: "fastviz-param-number",
    type: "number",
    value: String(initialValue),
    attr: { "aria-label": ui.paramValueAria(param.name) },
  });
  numberInput.min = String(param.min);
  numberInput.max = String(param.max);
  numberInput.step = String(param.step);

  const syncControls = (nextValue: number, forceNumberSync = false): void => {
    const clamped = Math.min(param.max, Math.max(param.min, nextValue));
    callbacks.setValue(clamped);
    input.value = String(clamped);
    applyCssProps(input, { "--fv-progress": progressPercent(clamped, param) });
    if (forceNumberSync || doc.activeElement !== numberInput) {
      numberInput.value = String(clamped);
    }
  };

  type PlaybackState = "stopped" | "playing" | "auto-paused" | "disposed";
  let playbackState: PlaybackState = "stopped";
  let phase = 0;
  let lastTimestamp = 0;
  const span = param.max - param.min;
  if (span > 0) {
    phase = Math.min(1, Math.max(0, (initialValue - param.min) / span)) * 0.5;
  }

  const syncPlayButton = (activeVisual: boolean): void => {
    playBtn.textContent = activeVisual ? "⏸" : "▶";
    playBtn.setAttribute("aria-pressed", activeVisual ? "true" : "false");
    if (activeVisual) playBtn.classList.add("is-playing");
    else playBtn.classList.remove("is-playing");
  };

  const animTask: Renderable = {
    renderFrame: () => {
      if (playbackState !== "playing" || scheduler === undefined) return;
      const nowSec = nowFn() / 1000;
      const dt = Math.min(0.1, Math.max(0, nowSec - lastTimestamp));
      lastTimestamp = nowSec;
      phase = (phase + dt / CYCLE_DURATION_SECONDS) % 1;
      // Triangle ping-pong wave in [0, 1]
      const wave = phase < 0.5 ? phase * 2 : 2 - phase * 2;
      const nextVal = snapToStep(param.min + wave * span, param);
      if (nextVal !== callbacks.getValue()) {
        syncControls(nextVal);
        callbacks.onInput("autoplay");
      }
      if (playbackState === "playing") {
        scheduler.request(animTask);
      }
    },
  };

  const stopPlayback = (commitFullResolution: boolean): void => {
    if (playbackState === "disposed" || playbackState === "stopped") return;
    const wasPlaying = playbackState === "playing";
    playbackState = "stopped";
    syncPlayButton(false);
    scheduler?.cancel(animTask);
    if (commitFullResolution && wasPlaying) {
      callbacks.onChange();
    }
  };

  const pausePlayback = (reason: PlaybackPauseReason = "user"): void => {
    if (playbackState === "disposed") return;
    if (reason === "auto") {
      if (playbackState !== "playing") return;
      playbackState = "auto-paused";
      scheduler?.cancel(animTask);
      return;
    }
    stopPlayback(false);
  };

  const resumePlayback = (reason: PlaybackPauseReason = "auto"): void => {
    if (playbackState === "disposed" || scheduler === undefined || !(span > 0)) return;
    if (prefersReducedMotion(doc.defaultView)) return;
    if (reason === "auto") {
      if (playbackState !== "auto-paused") return;
      playbackState = "playing";
      lastTimestamp = nowFn() / 1000;
      syncPlayButton(true);
      scheduler.request(animTask);
      return;
    }
    if (playbackState === "playing") return;
    if (playbackState === "stopped") {
      const cur = callbacks.getValue();
      phase = Math.min(1, Math.max(0, (cur - param.min) / span)) * 0.5;
    }
    playbackState = "playing";
    lastTimestamp = nowFn() / 1000;
    syncPlayButton(true);
    scheduler.request(animTask);
  };

  const disposeRow = (): void => {
    if (playbackState === "disposed") return;
    playbackState = "disposed";
    syncPlayButton(false);
    scheduler?.cancel(animTask);
  };

  if (scheduler !== undefined && span > 0) {
    resources.listen(playBtn, "click", () => {
      if (playbackState === "disposed") return;
      if (playbackState === "playing" || playbackState === "auto-paused") {
        stopPlayback(true);
        return;
      }
      resumePlayback("user");
    });
  } else {
    playBtn.hidden = true;
  }

  resources.listen(input, "input", () => {
    stopPlayback(false);
    const nextValue = Number(input.value);
    syncControls(nextValue, true);
    callbacks.onInput("user");
  });

  resources.listen(input, "change", () => {
    stopPlayback(false);
    const nextValue = Number(input.value);
    syncControls(nextValue, true);
    callbacks.onChange();
  });

  const commitNumber = (): void => {
    stopPlayback(false);
    const parsed = Number(numberInput.value);
    if (!Number.isFinite(parsed)) {
      numberInput.value = String(callbacks.getValue());
      return;
    }
    const clamped = Math.min(param.max, Math.max(param.min, parsed));
    syncControls(clamped, true);
    callbacks.onChange();
  };

  resources.listen(numberInput, "change", commitNumber);
  resources.listen(numberInput, "keydown", ((event: KeyboardEvent) => {
    if (event.key === "Enter") {
      event.preventDefault();
      commitNumber();
    }
  }) as EventListener);

  return {
    sync: syncControls,
    pause: pausePlayback,
    resume: resumePlayback,
    stop: (commitFull = false) => stopPlayback(commitFull),
    dispose: disposeRow,
    isPlaying: () => playbackState === "playing",
    isAutoPaused: () => playbackState === "auto-paused",
  };
}

function appendPresetButtons<T extends { label: string }>(
  parent: HTMLDivElement,
  resources: ResourceBag,
  presets: readonly T[] | undefined,
  onSelect: (preset: T) => void,
): void {
  if (presets === undefined || presets.length === 0) return;
  const bar = parent.createDiv({ cls: "fastviz-param-presets" });
  for (const preset of presets) {
    const button = bar.createEl("button", {
      cls: "fastviz-param-preset-btn",
      text: preset.label,
      attr: { type: "button" },
    });
    resources.listen(button, "click", () => onSelect(preset));
  }
}

function buildParamControlsHandle(
  rows: readonly RowPlaybackController[],
  resources: ResourceBag,
  parent: HTMLDivElement,
): ParamControlsHandle {
  let disposed = false;

  const pause = (reason: PlaybackPauseReason = "user"): void => {
    if (disposed) return;
    for (const row of rows) row.pause(reason);
  };

  const resume = (reason: PlaybackPauseReason = "auto"): void => {
    if (disposed) return;
    for (const row of rows) row.resume(reason);
  };

  const stopAutoplay = (): void => {
    if (disposed) return;
    for (const row of rows) row.stop(false);
  };

  const isPlaying = (): boolean => !disposed && rows.some((row) => row.isPlaying());
  const isAutoPaused = (): boolean => !disposed && rows.some((row) => row.isAutoPaused());

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    for (const row of rows) row.dispose();
    resources.dispose();
    parent.replaceChildren();
  };

  return Object.assign(dispose, {
    pause,
    resume,
    stopAutoplay,
    isPlaying,
    isAutoPaused,
    dispose,
  });
}

export function createParamControls(parent: HTMLDivElement, options: ParamControlOptions): ParamControlsHandle {
  const doc = parent.ownerDocument;
  const resources = new ResourceBag(options.diagnostics);
  const currentValues = options.params.map((param, index) => options.values[index] ?? param.value);
  const rowControllers: RowPlaybackController[] = [];
  const syncByName = new Map<string, (nextValue: number, forceNumberSync?: boolean) => void>();
  const nowFn = options.now ?? (() => performance.now());

  parent.replaceChildren();
  const hasPresets = (options.presets?.length ?? 0) > 0;
  parent.hidden = options.params.length === 0 && !hasPresets;

  appendPresetButtons(parent, resources, options.presets, (preset) => {
    for (const row of rowControllers) row.stop(false);
    for (const [name, value] of Object.entries(preset.values)) {
      const sync = syncByName.get(name);
      if (sync !== undefined && Number.isFinite(value)) {
        sync(value, true);
      }
    }
    options.onChange([...currentValues]);
  });

  options.params.forEach((param, index) => {
    const initialValue = currentValues[index] ?? param.value;
    const row = appendNumericParamRow(
      parent,
      doc,
      resources,
      param,
      initialValue,
      options.scheduler,
      nowFn,
      {
        getValue: () => currentValues[index] ?? param.value,
        setValue: (next) => {
          currentValues[index] = next;
        },
        onInput: (source) => options.onInput([...currentValues], source),
        onChange: () => options.onChange([...currentValues]),
      },
    );
    rowControllers.push(row);
    syncByName.set(param.name, row.sync);
  });

  return buildParamControlsHandle(rowControllers, resources, parent);
}

export function createSandboxParamControls(
  parent: HTMLDivElement,
  options: SandboxParamControlOptions,
): SandboxParamControlsHandle {
  const doc = parent.ownerDocument;
  const resources = new ResourceBag(options.diagnostics);
  const currentValues: Record<string, number | boolean> = {};
  const rowControllers: RowPlaybackController[] = [];
  const syncNumericByName = new Map<string, (nextValue: number, forceNumberSync?: boolean) => void>();
  const syncBooleanByName = new Map<string, (nextValue: boolean) => void>();
  const nowFn = options.now ?? (() => performance.now());

  const stopAll = (): void => {
    for (const row of rowControllers) row.stop(false);
  };

  for (const param of options.params) {
    const raw = Object.hasOwn(options.values, param.name) ? options.values[param.name] : undefined;
    if (param.type === "number") {
      const val = typeof raw === "number" && Number.isFinite(raw)
        ? Math.min(param.max, Math.max(param.min, raw))
        : param.value;
      Object.defineProperty(currentValues, param.name, {
        value: val,
        enumerable: true,
        configurable: true,
        writable: true,
      });
    } else {
      const val = typeof raw === "boolean" ? raw : param.value;
      Object.defineProperty(currentValues, param.name, {
        value: val,
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }
  }

  parent.replaceChildren();
  const hasPresets = (options.presets?.length ?? 0) > 0;
  parent.hidden = options.params.length === 0 && !hasPresets;

  appendPresetButtons(parent, resources, options.presets, (preset) => {
    stopAll();
    for (const [name, value] of Object.entries(preset.values)) {
      if (typeof value === "number" && Number.isFinite(value)) {
        syncNumericByName.get(name)?.(value, true);
      } else if (typeof value === "boolean") {
        syncBooleanByName.get(name)?.(value);
      }
    }
    options.onChange({ ...currentValues });
  });

  for (const param of options.params) {
    if (param.type === "number") {
      const initialValue = typeof currentValues[param.name] === "number"
        ? (currentValues[param.name] as number)
        : param.value;
      const row = appendNumericParamRow(
        parent,
        doc,
        resources,
        param,
        initialValue,
        options.scheduler,
        nowFn,
        {
          getValue: () => (typeof currentValues[param.name] === "number" ? (currentValues[param.name] as number) : param.value),
          setValue: (next) => {
            currentValues[param.name] = next;
          },
          onInput: (source) => options.onInput({ ...currentValues }, source),
          onChange: () => options.onChange({ ...currentValues }),
        },
      );
      rowControllers.push(row);
      syncNumericByName.set(param.name, row.sync);
    } else {
      const row = parent.createDiv({ cls: "fastviz-param-row fastviz-param-row-toggle" });
      const id = `fastviz-param-${nextParamControlId++}`;

      const name = row.createEl("label", {
        cls: "fastviz-param-name",
        text: param.name,
      });
      name.htmlFor = id;

      const toggle = row.createEl("input", {
        cls: "fastviz-param-toggle",
        type: "checkbox",
        attr: { "aria-label": param.name },
      });
      toggle.id = id;
      toggle.checked = Boolean(currentValues[param.name]);

      const syncBool = (nextValue: boolean): void => {
        currentValues[param.name] = nextValue;
        toggle.checked = nextValue;
      };
      syncBooleanByName.set(param.name, syncBool);

      resources.listen(toggle, "change", () => {
        stopAll();
        currentValues[param.name] = toggle.checked;
        options.onChange({ ...currentValues });
      });
    }
  }

  return buildParamControlsHandle(rowControllers, resources, parent);
}
