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

export type {
  BooleanParamSpec,
  ParamPresetSpec,
  SandboxParamPresetSpec,
  SandboxParamSpec,
};

export interface ParamControlOptions {
  params: ParamSpec[];
  presets?: ParamPresetSpec[];
  values: number[];
  onInput(values: number[]): void;
  onChange(values: number[]): void;
  diagnostics?: Diagnostics;
  scheduler?: FrameScheduler;
}

export interface SandboxParamControlOptions {
  params: SandboxParamSpec[];
  presets?: SandboxParamPresetSpec[];
  values: Record<string, number | boolean>;
  onInput(values: Record<string, number | boolean>): void;
  onChange(values: Record<string, number | boolean>): void;
  diagnostics?: Diagnostics;
  scheduler?: FrameScheduler;
}

export type SandboxParamControlsHandle = (() => void) & { stopAutoplay(): void };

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
  stopAnimations: Array<() => void>,
  callbacks: {
    getValue(): number;
    setValue(next: number): void;
    onInput(): void;
    onChange(): void;
  },
): (nextValue: number, forceNumberSync?: boolean) => void {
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

  let playing = false;
  let phase = 0;
  let lastTimestamp = 0;
  const span = param.max - param.min;
  if (span > 0) {
    phase = Math.min(1, Math.max(0, (initialValue - param.min) / span)) * 0.5;
  }

  const animTask: Renderable = {
    renderFrame: () => {
      if (!playing || scheduler === undefined) return;
      const now = performance.now() / 1000;
      const dt = Math.min(0.1, Math.max(0, now - lastTimestamp));
      lastTimestamp = now;
      phase = (phase + dt / CYCLE_DURATION_SECONDS) % 1;
      // Triangle ping-pong wave in [0, 1]
      const wave = phase < 0.5 ? phase * 2 : 2 - phase * 2;
      const nextVal = snapToStep(param.min + wave * span, param);
      if (nextVal !== callbacks.getValue()) {
        syncControls(nextVal);
        callbacks.onInput();
      }
      scheduler.request(animTask);
    },
  };

  const stopPlayback = (commitFullResolution: boolean): void => {
    if (!playing) return;
    playing = false;
    playBtn.textContent = "▶";
    playBtn.setAttribute("aria-pressed", "false");
    playBtn.classList.remove("is-playing");
    scheduler?.cancel(animTask);
    if (commitFullResolution) {
      callbacks.onChange();
    }
  };

  stopAnimations.push(() => stopPlayback(false));

  if (scheduler !== undefined && span > 0) {
    resources.listen(playBtn, "click", () => {
      if (playing) {
        stopPlayback(true);
        return;
      }
      playing = true;
      const cur = callbacks.getValue();
      phase = Math.min(1, Math.max(0, (cur - param.min) / span)) * 0.5;
      lastTimestamp = performance.now() / 1000;
      playBtn.textContent = "⏸";
      playBtn.setAttribute("aria-pressed", "true");
      playBtn.classList.add("is-playing");
      scheduler.request(animTask);
    });
  } else {
    playBtn.hidden = true;
  }

  resources.listen(input, "input", () => {
    stopPlayback(false);
    const nextValue = Number(input.value);
    syncControls(nextValue, true);
    callbacks.onInput();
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

  return syncControls;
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

export function createParamControls(parent: HTMLDivElement, options: ParamControlOptions): () => void {
  const doc = parent.ownerDocument;
  const resources = new ResourceBag(options.diagnostics);
  const currentValues = options.params.map((param, index) => options.values[index] ?? param.value);
  const stopAnimations: Array<() => void> = [];
  const syncByName = new Map<string, (nextValue: number, forceNumberSync?: boolean) => void>();

  parent.replaceChildren();
  const hasPresets = (options.presets?.length ?? 0) > 0;
  parent.hidden = options.params.length === 0 && !hasPresets;

  appendPresetButtons(parent, resources, options.presets, (preset) => {
    for (const stop of stopAnimations) stop();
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
    const sync = appendNumericParamRow(
      parent,
      doc,
      resources,
      param,
      initialValue,
      options.scheduler,
      stopAnimations,
      {
        getValue: () => currentValues[index] ?? param.value,
        setValue: (next) => {
          currentValues[index] = next;
        },
        onInput: () => options.onInput([...currentValues]),
        onChange: () => options.onChange([...currentValues]),
      },
    );
    syncByName.set(param.name, sync);
  });

  return () => {
    for (const stop of stopAnimations) stop();
    resources.dispose();
    parent.replaceChildren();
  };
}

export function createSandboxParamControls(
  parent: HTMLDivElement,
  options: SandboxParamControlOptions,
): SandboxParamControlsHandle {
  const doc = parent.ownerDocument;
  const resources = new ResourceBag(options.diagnostics);
  const currentValues: Record<string, number | boolean> = {};
  const stopAnimations: Array<() => void> = [];
  const syncNumericByName = new Map<string, (nextValue: number, forceNumberSync?: boolean) => void>();
  const syncBooleanByName = new Map<string, (nextValue: boolean) => void>();

  const stopAutoplay = (): void => {
    for (const stop of stopAnimations) stop();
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
    stopAutoplay();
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
      const sync = appendNumericParamRow(
        parent,
        doc,
        resources,
        param,
        initialValue,
        options.scheduler,
        stopAnimations,
        {
          getValue: () => (typeof currentValues[param.name] === "number" ? (currentValues[param.name] as number) : param.value),
          setValue: (next) => {
            currentValues[param.name] = next;
          },
          onInput: () => options.onInput({ ...currentValues }),
          onChange: () => options.onChange({ ...currentValues }),
        },
      );
      syncNumericByName.set(param.name, sync);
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
        stopAutoplay();
        currentValues[param.name] = toggle.checked;
        options.onChange({ ...currentValues });
      });
    }
  }

  const dispose = (): void => {
    stopAutoplay();
    resources.dispose();
    parent.replaceChildren();
  };
  return Object.assign(dispose, { stopAutoplay });
}
