import { describe, expect, it, vi } from "vitest";
import { FastVizError } from "../../src/core/errors";
import type { ThemeInfo } from "../../src/core/types";
import {
  createThemeOnlyTemplateInstance,
  getTemplateFactory,
  resolveTemplateId,
  type TemplateThemeOnlyServices,
} from "../../src/templates";
import { MAX_PIPELINE_BYTES, pipelineTemplateFactory, validatePipelineParams } from "../../src/templates/pipeline";
import { createMockDom, type MockElement } from "../sandbox/domStub";

describe("S10.2 narrow template services & relocated pipeline factory", () => {
  it("S10.2a: mounts, re-renders on theme change, and disposes a theme-only template without plugin or Vault", () => {
    const listeners = new Set<(theme: ThemeInfo) => void>();
    let currentTheme: ThemeInfo = {
      mode: "light",
      accentColor: "#2563eb",
      textColor: "#111827",
      mutedColor: "#6b7280",
      gridColor: "#e5e7eb",
      backgroundColor: "#ffffff",
      fontFamily: "sans-serif",
    };
    const themeOnly: TemplateThemeOnlyServices = {
      theme: {
        get current(): ThemeInfo {
          return currentTheme;
        },
        subscribe(listener: (theme: ThemeInfo) => void): () => void {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      },
    };

    const render = vi.fn((host: HTMLElement, theme: ThemeInfo) => {
      host.replaceChildren();
      host.createDiv({ text: `mode:${theme.mode}` });
    });

    const { host } = createMockDom();
    const instance = createThemeOnlyTemplateInstance(themeOnly, render);
    instance.mount(host);
    expect(render).toHaveBeenCalledTimes(1);
    expect((host as unknown as MockElement).children[0]?.textContent).toBe("mode:light");

    currentTheme = { ...currentTheme, mode: "dark", backgroundColor: "#111827", textColor: "#f9fafb" };
    for (const listener of listeners) listener(currentTheme);
    expect(render).toHaveBeenCalledTimes(2);
    expect((host as unknown as MockElement).children[0]?.textContent).toBe("mode:dark");

    instance.dispose();
    expect(listeners.size).toBe(0);
    // Double dispose is safe and theme updates after dispose do not re-render
    instance.dispose();
    for (const listener of listeners) listener(currentTheme);
    expect(render).toHaveBeenCalledTimes(2);
  });

  it("S10.2b: resolves pipeline and pipeline-schedule to the same factory and validates params strictly", () => {
    expect(resolveTemplateId("pipeline").templateId).toBe("pipeline-schedule");
    expect(resolveTemplateId("pipeline-schedule").templateId).toBe("pipeline-schedule");
    expect(getTemplateFactory("pipeline-schedule")).toBe(pipelineTemplateFactory);
    expect(MAX_PIPELINE_BYTES).toBe(5 * 1024 * 1024);

    expect(validatePipelineParams({ data: "demos/pipe.json", height: 480 })).toEqual({
      dataPath: "demos/pipe.json",
      height: 480,
    });
    expect(() => validatePipelineParams({ data: "demos/pipe.json", extra: true })).toThrow(FastVizError);
    expect(() => validatePipelineParams({ data: "../secret.json" })).toThrow(FastVizError);
    expect(() => validatePipelineParams({ data: "demos/pipe.txt" })).toThrow(FastVizError);
    expect(() => validatePipelineParams({ data: "demos/pipe.json", height: 50 })).toThrow(FastVizError);

    // Inline pipeline mode
    const inlineResult = validatePipelineParams({
      height: 440,
      topology: { stages: 2, devicesPerStage: 1, layout: "flat" },
      schedule: {
        timeUnit: "step",
        events: [
          { id: "f0", stage: 1, batch: 0, kind: "fwd", start: 0, duration: 1 },
          { id: "f1", stage: 2, batch: 0, kind: "fwd", start: 1, duration: 1, dependsOn: ["f0"] },
        ],
      },
    });
    expect(inlineResult.dataPath).toBeNull();
    expect(inlineResult.height).toBe(440);
    expect(pipelineTemplateFactory.dataPath?.({
      topology: { stages: 1, devicesPerStage: 1 },
      schedule: { timeUnit: "step", events: [{ id: "e1", stage: 1, batch: 0, kind: "fwd", start: 0, duration: 1 }] },
    })).toBeNull();

    // Reject mixing data + inline fields
    expect(() => validatePipelineParams({
      data: "demos/pipe.json",
      topology: { stages: 1, devicesPerStage: 1 },
    })).toThrow(FastVizError);
    // Reject empty params
    expect(() => validatePipelineParams({})).toThrow(FastVizError);
  });
});
