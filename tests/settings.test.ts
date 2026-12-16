import { beforeEach, describe, expect, it, vi } from "vitest";

interface SettingRow {
  name: string;
  description: string;
  kind: string;
  isHeading: boolean;
  value?: unknown;
  onChange?: (value: never) => unknown;
  onClick?: () => unknown;
}

const { rows, mockState } = vi.hoisted(() => ({
  rows: [] as SettingRow[],
  mockState: { lang: "zh-CN" },
}));

function makeFakeElement(): Record<string, unknown> {
  const el: Record<string, unknown> = {
    open: false,
    ownerDocument: {
      documentElement: {
        get lang() { return mockState.lang; },
      },
      defaultView: {
        localStorage: {
          getItem: (key: string) => (key === "language" ? mockState.lang : null),
        },
      },
    },
    empty: () => undefined,
    createEl: () => makeFakeElement(),
    createDiv: () => makeFakeElement(),
    addEventListener: () => undefined,
  };
  return el;
}

vi.mock("obsidian", () => {
  class FakeSetting {
    private readonly row: SettingRow;

    constructor(_containerEl: HTMLElement) {
      this.row = { name: "", description: "", kind: "", isHeading: false };
      rows.push(this.row);
    }

    setName(name: string): this {
      this.row.name = name;
      return this;
    }

    setDesc(description: string): this {
      this.row.description = description;
      return this;
    }

    setHeading(): this {
      this.row.isHeading = true;
      this.row.kind = "heading";
      return this;
    }

    addToggle(callback: (control: ToggleControl) => unknown): this {
      this.row.kind = "toggle";
      const control: ToggleControl = {
        setValue: (value) => {
          this.row.value = value;
          return control;
        },
        onChange: (onChange) => {
          this.row.onChange = onChange as (value: never) => unknown;
          return control;
        },
      };
      callback(control);
      return this;
    }

    addSlider(callback: (control: SliderControl) => unknown): this {
      this.row.kind = "slider";
      const control: SliderControl = {
        setLimits: () => control,
        setValue: (value) => {
          this.row.value = value;
          return control;
        },
        setDynamicTooltip: () => control,
        onChange: (onChange) => {
          this.row.onChange = onChange as (value: never) => unknown;
          return control;
        },
      };
      callback(control);
      return this;
    }

    addDropdown(callback: (control: DropdownControl) => unknown): this {
      this.row.kind = "dropdown";
      const control: DropdownControl = {
        addOption: () => control,
        setValue: (value) => {
          this.row.value = value;
          return control;
        },
        onChange: (onChange) => {
          this.row.onChange = onChange as (value: never) => unknown;
          return control;
        },
      };
      callback(control);
      return this;
    }

    addText(callback: (control: TextControl) => unknown): this {
      this.row.kind = "text";
      const control: TextControl = {
        inputEl: { type: "", min: "", step: "" },
        setValue: (value) => {
          this.row.value = value;
          return control;
        },
        onChange: (onChange) => {
          this.row.onChange = onChange as (value: never) => unknown;
          return control;
        },
      };
      callback(control);
      return this;
    }

    addButton(callback: (control: ButtonControl) => unknown): this {
      this.row.kind = "button";
      const control: ButtonControl = {
        setButtonText: () => control,
        onClick: (onClick) => {
          this.row.onClick = onClick;
          return control;
        },
      };
      callback(control);
      return this;
    }
  }

  class FakePluginSettingTab {
    containerEl = makeFakeElement();

    constructor(_app: unknown, _plugin: unknown) {}
  }

  return { Setting: FakeSetting, PluginSettingTab: FakePluginSettingTab };
});

interface ToggleControl {
  setValue(value: boolean): this;
  onChange(callback: (value: boolean) => unknown): this;
}

interface SliderControl {
  setLimits(min: number, max: number, step: number): this;
  setValue(value: number): this;
  setDynamicTooltip(): this;
  onChange(callback: (value: number) => unknown): this;
}

interface DropdownControl {
  addOption(value: string, display: string): this;
  setValue(value: string): this;
  onChange(callback: (value: string) => unknown): this;
}

interface TextControl {
  inputEl: { type: string; min: string; step: string };
  setValue(value: string): this;
  onChange(callback: (value: string) => unknown): this;
}

interface ButtonControl {
  setButtonText(text: string): this;
  onClick(callback: () => unknown): this;
}

import { DEFAULT_SETTINGS, FastVizSettingTab, normalizeSettings, type FastVizSettings, type SettingsHost } from "../src/settings";

describe("settings", () => {
  beforeEach(() => {
    rows.splice(0);
    mockState.lang = "zh-CN";
  });

  it("provides defaults and clamps persisted values", () => {
    expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(DEFAULT_SETTINGS.defaultPlotStyle).toBe("fresh");
    expect(DEFAULT_SETTINGS.defaultPlot3DFinish).toBe("standard");
    expect(normalizeSettings({
      defaultPlotStyle: "ocean",
      defaultPlot3DFinish: "jelly",
      autoActivate: false,
      maxLiveContexts: 99,
      maxLiveSandboxes: 0,
      idleReleaseMs: -10,
      maxPixelRatio: 5,
      cacheTtlMs: "invalid",
      sandboxDefaultNetwork: "invalid",
      sandboxHiddenUnloadMs: 5000.8,
      showDiagnosticsBadge: true,
      extra: "ignored",
    })).toEqual({
      ...DEFAULT_SETTINGS,
      defaultPlotStyle: "ocean",
      defaultPlot3DFinish: "jelly",
      autoActivate: false,
      maxLiveContexts: 12,
      maxLiveSandboxes: 1,
      idleReleaseMs: 0,
      maxPixelRatio: 3,
      sandboxHiddenUnloadMs: 5000,
      showDiagnosticsBadge: true,
    });
    expect(normalizeSettings({ defaultPlotStyle: "nonexistent" }).defaultPlotStyle).toBe("fresh");
    expect(normalizeSettings({ defaultPlot3DFinish: "nonexistent" }).defaultPlot3DFinish).toBe("standard");
  });

  it("renders grouped Chinese settings with seconds conversion and reset action", async () => {
    const saved: Partial<FastVizSettings>[] = [];
    const host: SettingsHost = {
      settings: { ...DEFAULT_SETTINGS },
      updateSettings: vi.fn(async (patch) => {
        saved.push(patch);
        host.settings = { ...host.settings, ...patch };
      }),
    };
    const tab = new FastVizSettingTab({} as never, host as never);
    tab.display();

    const headings = rows.filter((row) => row.isHeading).map((row) => row.name);
    expect(headings).toEqual(["外观", "行为与沙箱"]);

    const controls = rows.filter((row) => !row.isHeading);
    expect(controls.every((row) => row.description.length > 0)).toBe(true);

    // Seconds display for ms-backed settings
    const idleRow = controls.find((row) => row.name === "3D 空闲自动释放（秒）");
    expect(idleRow?.value).toBe("30");
    (idleRow?.onChange as ((v: string) => void) | undefined)?.("45");
    await Promise.resolve();
    expect(saved).toContainEqual({ idleReleaseMs: 45_000 });

    (controls.find((row) => row.name === "默认配色风格")?.onChange as ((v: string) => void) | undefined)?.("sunset");
    (controls.find((row) => row.name === "默认 3D 质感")?.onChange as ((v: string) => void) | undefined)?.("glass");
    (controls.find((row) => row.name === "同时运行的 3D 视图上限")?.onChange as ((v: number) => void) | undefined)?.(6);
    (controls.find((row) => row.name === "HTML 沙箱默认网络")?.onChange as ((v: string) => void) | undefined)?.("none");
    await Promise.resolve();
    expect(saved).toContainEqual({ defaultPlotStyle: "sunset" });
    expect(saved).toContainEqual({ defaultPlot3DFinish: "glass" });
    expect(saved).toContainEqual({ maxLiveContexts: 6 });
    expect(saved).toContainEqual({ sandboxDefaultNetwork: "none" });

    // Reset button restores DEFAULT_SETTINGS
    const resetRow = controls.find((row) => row.name === "恢复默认设置");
    resetRow?.onClick?.();
    await Promise.resolve();
    expect(saved.at(-1)).toEqual(DEFAULT_SETTINGS);
  });

  it("switches settings labels to English when Obsidian language is non-Chinese", () => {
    mockState.lang = "en";
    const host: SettingsHost = {
      settings: { ...DEFAULT_SETTINGS },
      updateSettings: vi.fn(async () => undefined),
    };
    const tab = new FastVizSettingTab({} as never, host as never);
    tab.display();

    expect(rows.filter((row) => row.isHeading).map((row) => row.name)).toEqual([
      "Appearance",
      "Behavior & Sandbox",
    ]);
    expect(rows.some((row) => row.name === "Default 3D finish")).toBe(true);
    expect(rows.some((row) => row.name === "Reset to defaults")).toBe(true);
  });
});
