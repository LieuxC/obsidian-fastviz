import { beforeEach, describe, expect, it, vi } from "vitest";

interface SettingRow {
  name: string;
  description: string;
  kind: string;
  onChange?: (value: never) => unknown;
}

const { rows } = vi.hoisted(() => ({ rows: [] as SettingRow[] }));

vi.mock("obsidian", () => {
  class FakeSetting {
    private readonly row: SettingRow;

    constructor(_containerEl: HTMLElement) {
      this.row = { name: "", description: "", kind: "" };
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

    addToggle(callback: (control: ToggleControl) => unknown): this {
      this.row.kind = "toggle";
      const control: ToggleControl = {
        setValue: () => control,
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
        setValue: () => control,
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
        setValue: () => control,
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
        setValue: () => control,
        onChange: (onChange) => {
          this.row.onChange = onChange as (value: never) => unknown;
          return control;
        },
      };
      callback(control);
      return this;
    }
  }

  class FakePluginSettingTab {
    containerEl = {
      empty: () => undefined,
      createEl: () => undefined,
    };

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

import { DEFAULT_SETTINGS, FastVizSettingTab, normalizeSettings, type FastVizSettings, type SettingsHost } from "../src/settings";

describe("settings", () => {
  beforeEach(() => rows.splice(0));

  it("provides defaults and clamps persisted values", () => {
    expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(DEFAULT_SETTINGS.defaultPlotStyle).toBe("fresh");
    expect(DEFAULT_SETTINGS.defaultPlot3DFinish).toBe("standard");
    expect(normalizeSettings({
      defaultPlotStyle: "ocean",
      defaultPlot3DFinish: "glass",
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
      defaultPlot3DFinish: "glass",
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

  it("renders every setting with a description and persists control changes", async () => {
    const saved: Partial<FastVizSettings>[] = [];
    const host: SettingsHost = {
      settings: { ...DEFAULT_SETTINGS },
      updateSettings: vi.fn(async (patch) => { saved.push(patch); }),
    };
    const tab = new FastVizSettingTab({} as never, host as never);
    tab.display();

    expect(rows.map((row) => row.name)).toEqual([
      "默认图表风格",
      "默认 3D 质感",
      "可见时自动激活",
      "WebGL 上下文上限",
      "沙箱运行上限",
      "空闲释放时间",
      "最大像素比",
      "模型缓存时长",
      "沙箱默认网络",
      "隐藏沙箱卸载时间",
      "显示诊断徽标",
    ]);
    expect(rows.every((row) => row.description.length > 0)).toBe(true);

    (rows.find((row) => row.name === "默认图表风格")?.onChange as ((v: string) => void) | undefined)?.("sunset");
    await Promise.resolve();
    expect(saved).toContainEqual({ defaultPlotStyle: "sunset" });

    (rows.find((row) => row.name === "默认 3D 质感")?.onChange as ((v: string) => void) | undefined)?.("glass");
    await Promise.resolve();
    expect(saved).toContainEqual({ defaultPlot3DFinish: "glass" });

    (rows.find((row) => row.name === "WebGL 上下文上限")?.onChange as ((v: number) => void) | undefined)?.(6);
    await Promise.resolve();
    expect(saved).toContainEqual({ maxLiveContexts: 6 });

    (rows.find((row) => row.name === "沙箱默认网络")?.onChange as ((v: string) => void) | undefined)?.("none");
    await Promise.resolve();
    expect(saved).toContainEqual({ sandboxDefaultNetwork: "none" });
  });
});
