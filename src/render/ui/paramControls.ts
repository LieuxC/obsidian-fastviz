import type { ParamSpec } from "../../core/types";

export interface ParamControlOptions {
  params: ParamSpec[];
  values: number[];
  onInput(values: number[]): void;
  onChange(values: number[]): void;
}

let nextParamControlId = 1;

export function createParamControls(parent: HTMLDivElement, options: ParamControlOptions): () => void {
  const doc = parent.ownerDocument;
  const currentValues = options.params.map((param, index) => options.values[index] ?? param.value);
  const cleanups: Array<() => void> = [];
  parent.replaceChildren();
  parent.hidden = options.params.length === 0;

  options.params.forEach((param, index) => {
    const row = doc.createElement("label");
    row.className = "fastviz-param-row";
    const id = `fastviz-param-${nextParamControlId++}`;
    row.htmlFor = id;

    const name = doc.createElement("span");
    name.className = "fastviz-param-name";
    name.textContent = param.name;

    const input = doc.createElement("input");
    input.id = id;
    input.className = "fastviz-param-input";
    input.type = "range";
    input.min = String(param.min);
    input.max = String(param.max);
    input.step = String(param.step);
    input.value = String(currentValues[index] ?? param.value);
    input.setAttribute("aria-label", param.name);

    const output = doc.createElement("output");
    output.className = "fastviz-param-value";
    output.htmlFor = id;
    output.textContent = input.value;

    const updateValue = (): number[] => {
      currentValues[index] = Number(input.value);
      output.textContent = input.value;
      return [...currentValues];
    };
    const onInput = (): void => options.onInput(updateValue());
    const onChange = (): void => options.onChange(updateValue());
    input.addEventListener("input", onInput);
    input.addEventListener("change", onChange);
    cleanups.push(() => {
      input.removeEventListener("input", onInput);
      input.removeEventListener("change", onChange);
    });

    row.append(name, input, output);
    parent.append(row);
  });

  return () => {
    for (const cleanup of cleanups) cleanup();
    parent.replaceChildren();
  };
}
