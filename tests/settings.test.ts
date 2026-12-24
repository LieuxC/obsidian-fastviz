import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  Setting,
  SettingDefinitionGroup,
  SettingDefinitionPage,
  SettingDefinitionRender,
} from "obsidian";

const { mockState, updateSpy } = vi.hoisted(() => ({
  mockState: { lang: "zh-CN", momentLocale: "en" },
  updateSpy: vi.fn(),
}));

vi.mock("obsidian", () => {
  class FakePluginSettingTab {
    containerEl = {
      ownerDocument: {
        documentElement: {
          get lang() { return mockState.lang; },
        },
      },
    };

    constructor(_app: unknown, _plugin: unknown) {}

    update(): void {
      updateSpy();
    }
  }

    return {
    getLanguage: () => mockState.lang,
    moment: {
      locale: () => mockState.momentLocale,
    },
    PluginSettingTab: FakePluginSettingTab,
    MarkdownRenderChild: class {},
    parseYaml: undefined,
    stringifyYaml: undefined,
  };
});

import {
  DEFAULT_SETTINGS,
  FastVizSettingTab,
  detectSettingsLocale,
  normalizeAssetsFolder,
  normalizeSettings,
  resolveTemplateLocale,
  validateAssetsFolderInput,
  type FastVizSettings,
  type SettingsHost,
} from "../src/settings";
import { registerProcessors } from "../obsidian/processors";

describe("settings", () => {
  beforeEach(() => {
    mockState.lang = "zh-CN";
    mockState.momentLocale = "en";
    updateSpy.mockClear();
  });

  it("provides defaults and clamps persisted values", () => {
    expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(DEFAULT_SETTINGS.defaultPlotStyle).toBe("fresh");
    expect(DEFAULT_SETTINGS.defaultPlot3DFinish).toBe("standard");
    expect(normalizeSettings({
      defaultPlotStyle: "ocean",
      defaultPlot3DFinish: "jelly",
      assetStorageMode: "attachments",
      assetsFolder: "/Assets/Viz/",
      defaultTemplateLocale: "en",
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
      assetStorageMode: "attachments",
      assetsFolder: "Assets/Viz",
      defaultTemplateLocale: "en",
      enableLegacyGenericFences: true,
      enableLegacyPrefixedFences: true,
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
    expect(normalizeSettings({ assetStorageMode: "invalid" }).assetStorageMode).toBe("folder");
    expect(normalizeSettings({ defaultTemplateLocale: "fr" }).defaultTemplateLocale).toBe("auto");
    expect(normalizeAssetsFolder("../bad")).toBe("FastViz");
    expect(normalizeAssetsFolder("  //  ")).toBe("FastViz");
    expect(normalizeAssetsFolder("Notes\\Charts")).toBe("Notes/Charts");
    expect(validateAssetsFolderInput("FastViz/sub", "zh")).toBeUndefined();
    expect(validateAssetsFolderInput("../escape", "en")).toBeDefined();
    expect(resolveTemplateLocale("auto", "zh")).toBe("zh");
    expect(resolveTemplateLocale("en", "zh")).toBe("en");
  });

  it("defaults sandboxDefaultNetwork to none on fresh/missing/invalid settings while preserving persisted none and legacy cdn", () => {
    expect(DEFAULT_SETTINGS.sandboxDefaultNetwork).toBe("none");
    expect(normalizeSettings(null).sandboxDefaultNetwork).toBe("none");
    expect(normalizeSettings(undefined).sandboxDefaultNetwork).toBe("none");
    expect(normalizeSettings({}).sandboxDefaultNetwork).toBe("none");
    expect(normalizeSettings({ defaultPlotStyle: "ocean" }).sandboxDefaultNetwork).toBe("none");
    expect(normalizeSettings({ sandboxDefaultNetwork: "invalid" }).sandboxDefaultNetwork).toBe("none");
    expect(normalizeSettings({ sandboxDefaultNetwork: "all" }).sandboxDefaultNetwork).toBe("none");
    expect(normalizeSettings({ sandboxDefaultNetwork: true }).sandboxDefaultNetwork).toBe("none");
    expect(normalizeSettings({ sandboxDefaultNetwork: "none" }).sandboxDefaultNetwork).toBe("none");
    expect(normalizeSettings({ sandboxDefaultNetwork: "cdn" }).sandboxDefaultNetwork).toBe("cdn");
  });

  it("exposes declarative 1.13.0 definitions, converts seconds to ms, and resets cleanly", async () => {
    const saved: Partial<FastVizSettings>[] = [];
    const host: SettingsHost = {
      settings: { ...DEFAULT_SETTINGS },
      updateSettings: vi.fn(async (patch) => {
        saved.push(patch);
        host.settings = { ...host.settings, ...patch };
      }),
    };
    const tab = new FastVizSettingTab({} as never, host as never);
    const defs = tab.getSettingDefinitions();

    const groups = defs.filter((item): item is SettingDefinitionGroup => "type" in item && item.type === "group");
    expect(groups.map((g) => g.heading)).toEqual(["外观", "资产与模板", "旧代码块兼容", "行为与沙箱"]);

    const advancedPage = defs.find((item): item is SettingDefinitionPage => "type" in item && item.type === "page");
    expect(advancedPage?.name).toBe("高级与性能设置");
    expect(advancedPage?.items?.length).toBe(7);

    // Seconds conversion via getControlValue / setControlValue
    expect(tab.getControlValue("idleReleaseMs")).toBe(30);
    expect(tab.getControlValue("sandboxHiddenUnloadMs")).toBe(15);
    expect(tab.getControlValue("cacheTtlMs")).toBe(10);

    await tab.setControlValue("idleReleaseMs", 45);
    await tab.setControlValue("defaultPlotStyle", "sunset");
    await tab.setControlValue("defaultPlot3DFinish", "glass");
    await tab.setControlValue("assetStorageMode", "attachments");
    await tab.setControlValue("assetsFolder", "Charts/FastViz");
    await tab.setControlValue("defaultTemplateLocale", "en");
    await tab.setControlValue("maxLiveContexts", 6);
    await tab.setControlValue("sandboxDefaultNetwork", "none");

    expect(saved).toContainEqual({ idleReleaseMs: 45_000 });
    expect(saved).toContainEqual({ defaultPlotStyle: "sunset" });
    expect(saved).toContainEqual({ defaultPlot3DFinish: "glass" });
    expect(saved).toContainEqual({ assetStorageMode: "attachments" });
    expect(saved).toContainEqual({ assetsFolder: "Charts/FastViz" });
    expect(saved).toContainEqual({ defaultTemplateLocale: "en" });
    expect(saved).toContainEqual({ maxLiveContexts: 6 });
    expect(saved).toContainEqual({ sandboxDefaultNetwork: "none" });
    expect(tab.getControlValue("idleReleaseMs")).toBe(45);
    expect(tab.getControlValue("assetStorageMode")).toBe("attachments");
    expect(tab.getControlValue("assetsFolder")).toBe("Charts/FastViz");
    expect(tab.getControlValue("defaultTemplateLocale")).toBe("en");

    // Reset button restores DEFAULT_SETTINGS and calls update()
    const resetDef = defs.find((item): item is SettingDefinitionRender => "render" in item && typeof item.render === "function");
    expect(resetDef?.name).toBe("恢复默认设置");
    let onClickHandler: (() => void) | undefined;
    const fakeSetting = {
      addButton: (cb: (btn: { setButtonText: (t: string) => unknown; onClick: (fn: () => void) => unknown }) => unknown) => {
        const btn = {
          setButtonText: () => btn,
          onClick: (fn: () => void) => {
            onClickHandler = fn;
            return btn;
          },
        };
        cb(btn);
        return fakeSetting;
      },
    };
    resetDef?.render(fakeSetting as unknown as Setting, {} as never);
    onClickHandler?.();
    await Promise.resolve();
    await Promise.resolve();
    expect(saved.at(-1)).toEqual(DEFAULT_SETTINGS);
    expect(updateSpy).toHaveBeenCalledTimes(1);
  });

  it("switches settings labels to English via Obsidian getLanguage()", () => {
    mockState.lang = "en";
    expect(detectSettingsLocale()).toBe("en");

    const host: SettingsHost = {
      settings: { ...DEFAULT_SETTINGS },
      updateSettings: vi.fn(async () => undefined),
    };
    const tab = new FastVizSettingTab({} as never, host as never);
    const defs = tab.getSettingDefinitions();

    const groups = defs.filter((item): item is SettingDefinitionGroup => "type" in item && item.type === "group");
    expect(groups.map((g) => g.heading)).toEqual(["Appearance", "Assets & templates", "Legacy code blocks", "Behavior & sandbox"]);
    expect(defs.some((item) => "type" in item && item.type === "page" && item.name === "Advanced & performance")).toBe(true);
    expect(defs.some((item) => "render" in item && item.name === "Reset to defaults")).toBe(true);
  });

  it("registers legacy code block processors strictly according to fence toggle settings", () => {
    expect(DEFAULT_SETTINGS.enableLegacyGenericFences).toBe(true);
    expect(DEFAULT_SETTINGS.enableLegacyPrefixedFences).toBe(true);
    expect(normalizeSettings({ enableLegacyGenericFences: false }).enableLegacyGenericFences).toBe(false);
    expect(normalizeSettings({ enableLegacyPrefixedFences: false }).enableLegacyPrefixedFences).toBe(false);

    const captureRegistered = (patch: Partial<FastVizSettings>): string[] => {
      const registered: string[] = [];
      const plugin = {
        app: {},
        registerMarkdownCodeBlockProcessor: (lang: string) => {
          registered.push(lang);
        },
      };
      const services = { settings: () => ({ ...DEFAULT_SETTINGS, ...patch }) };
      registerProcessors(plugin as never, services as never);
      return registered;
    };

    const all = captureRegistered({});
    expect(all).toContain("plot");
    expect(all).toContain("plot3d");
    expect(all).toContain("fv-venn");
    expect(all).toContain("fastviz");
    expect(all).toContain("fastviz-html");

    const noGeneric = captureRegistered({ enableLegacyGenericFences: false });
    expect(noGeneric).not.toContain("plot");
    expect(noGeneric).not.toContain("plot3d");
    expect(noGeneric).toContain("fv-venn");
    expect(noGeneric).toContain("fastviz");

    const noPrefixed = captureRegistered({ enableLegacyPrefixedFences: false });
    expect(noPrefixed).toContain("plot");
    expect(noPrefixed).toContain("plot3d");
    expect(noPrefixed).not.toContain("fv-venn");
    expect(noPrefixed).not.toContain("fastviz");
    expect(noPrefixed).not.toContain("fastviz-html");

    expect(captureRegistered({ enableLegacyGenericFences: false, enableLegacyPrefixedFences: false })).toEqual([]);
  });
});
