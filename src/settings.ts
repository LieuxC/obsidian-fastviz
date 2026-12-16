import { PluginSettingTab, Setting, type App, type Plugin } from "obsidian";
import { PLOT3D_FINISHES, PLOT_STYLES, type Plot3DFinish, type PlotStyle } from "./core/types";
import { PLOT3D_FINISH_LABELS, PLOT_STYLE_LABELS } from "./render/styles";

export interface FastVizSettings {
  defaultPlotStyle: PlotStyle;
  defaultPlot3DFinish: Plot3DFinish;
  autoActivate: boolean;
  maxLiveContexts: number;
  maxLiveSandboxes: number;
  idleReleaseMs: number;
  maxPixelRatio: number;
  cacheTtlMs: number;
  sandboxDefaultNetwork: "none" | "cdn";
  sandboxHiddenUnloadMs: number;
  showDiagnosticsBadge: boolean;
}

export const DEFAULT_SETTINGS: FastVizSettings = {
  defaultPlotStyle: "fresh",
  defaultPlot3DFinish: "standard",
  autoActivate: true,
  maxLiveContexts: 4,
  maxLiveSandboxes: 3,
  idleReleaseMs: 30_000,
  maxPixelRatio: 2,
  cacheTtlMs: 10_000,
  sandboxDefaultNetwork: "cdn",
  sandboxHiddenUnloadMs: 15_000,
  showDiagnosticsBadge: false,
};

export interface SettingsHost {
  settings: FastVizSettings;
  updateSettings(patch: Partial<FastVizSettings>): Promise<void>;
}

export type SettingsLocale = "zh" | "en";

const PLOT_STYLE_LABELS_EN: Readonly<Record<PlotStyle, string>> = {
  fresh: "Fresh Mint",
  ocean: "Deep Ocean",
  sunset: "Warm Sunset",
  academic: "Academic",
  monochrome: "Monochrome Ink",
};

const PLOT3D_FINISH_LABELS_EN: Readonly<Record<Plot3DFinish, string>> = {
  standard: "Standard",
  glass: "Liquid Glass",
  jelly: "Translucent Jelly",
  clay: "Sculpted Clay",
  editorial: "Editorial",
  holo: "Hologram",
};

interface SettingsStrings {
  appearanceHeading: string;
  defaultStyleName: string;
  defaultStyleDesc: string;
  defaultFinishName: string;
  defaultFinishDesc: string;
  behaviorHeading: string;
  autoActivateName: string;
  autoActivateDesc: string;
  sandboxNetworkName: string;
  sandboxNetworkDesc: string;
  networkCdn: string;
  networkNone: string;
  advancedSummary: string;
  maxContextsName: string;
  maxContextsDesc: string;
  maxSandboxesName: string;
  maxSandboxesDesc: string;
  maxPixelRatioName: string;
  maxPixelRatioDesc: string;
  idleReleaseName: string;
  idleReleaseDesc: string;
  sandboxUnloadName: string;
  sandboxUnloadDesc: string;
  cacheTtlName: string;
  cacheTtlDesc: string;
  diagnosticsBadgeName: string;
  diagnosticsBadgeDesc: string;
  resetName: string;
  resetDesc: string;
  resetButton: string;
}

const STRINGS: Readonly<Record<SettingsLocale, SettingsStrings>> = {
  zh: {
    appearanceHeading: "外观",
    defaultStyleName: "默认配色风格",
    defaultStyleDesc: "未在代码块中指定 style 时使用的默认配色。",
    defaultFinishName: "默认 3D 质感",
    defaultFinishDesc: "未在 plot3d 代码块中指定 finish 时使用的默认表面材质。",
    behaviorHeading: "行为与沙箱",
    autoActivateName: "进入视野自动激活",
    autoActivateDesc: "滚动到图表或 HTML 演示时自动启动交互，滚出视野后自动回收以节省内存。",
    sandboxNetworkName: "HTML 沙箱默认网络",
    sandboxNetworkDesc: "fastviz-html 沙箱默认网络策略（单个代码块可用 network 字段覆盖）。",
    networkCdn: "允许常见 CDN",
    networkNone: "完全禁用网络（离线）",
    advancedSummary: "高级与性能设置",
    maxContextsName: "同时运行的 3D 视图上限",
    maxContextsDesc: "同一时间保持 WebGL 激活的 3D 图表数量（1–12），超限时自动将最早的图退回静态预览。",
    maxSandboxesName: "同时运行的 HTML 沙箱上限",
    maxSandboxesDesc: "同一时间保持加载的交互式 HTML 沙箱数量（1–8）。",
    maxPixelRatioName: "渲染清晰度上限",
    maxPixelRatioDesc: "限制 3D 画布的设备像素比（1–3），调低可显著降低显卡负载。",
    idleReleaseName: "3D 空闲自动释放（秒）",
    idleReleaseDesc: "停止交互多久后释放 WebGL 上下文并保留静态截帧，设为 0 可关闭。",
    sandboxUnloadName: "隐藏沙箱卸载延迟（秒）",
    sandboxUnloadDesc: "沙箱滚出视野后延迟多久卸载 iframe，便于短暂来回滚动时快速恢复。",
    cacheTtlName: "模型缓存保留（秒）",
    cacheTtlDesc: "笔记重新渲染时复用已解析与采样数据的时长。",
    diagnosticsBadgeName: "显示诊断状态徽标",
    diagnosticsBadgeDesc: "在图表角落显示运行状态（STATIC / LIVE），便于排查性能与资源占用。",
    resetName: "恢复默认设置",
    resetDesc: "将以上全部选项恢复为推荐默认值。",
    resetButton: "恢复默认",
  },
  en: {
    appearanceHeading: "Appearance",
    defaultStyleName: "Default color theme",
    defaultStyleDesc: "Default color palette when a code block omits style.",
    defaultFinishName: "Default 3D finish",
    defaultFinishDesc: "Default 3D surface material when a plot3d block omits finish.",
    behaviorHeading: "Behavior & Sandbox",
    autoActivateName: "Auto-activate when visible",
    autoActivateDesc: "Activate 3D plots and HTML demos when scrolled into view and release them off-screen.",
    sandboxNetworkName: "Default HTML sandbox network",
    sandboxNetworkDesc: "Default network policy for fastviz-html blocks (can be overridden per block via network).",
    networkCdn: "Allow common CDNs",
    networkNone: "Block network (offline)",
    advancedSummary: "Advanced & Performance",
    maxContextsName: "Max live 3D views",
    maxContextsDesc: "Maximum concurrent WebGL 3D plots (1–12); older plots fall back to static snapshots.",
    maxSandboxesName: "Max live HTML sandboxes",
    maxSandboxesDesc: "Maximum concurrent active HTML sandbox iframes (1–8).",
    maxPixelRatioName: "Max pixel ratio",
    maxPixelRatioDesc: "Caps canvas device pixel ratio (1–3); lower values reduce GPU load on high-DPI displays.",
    idleReleaseName: "3D idle release (seconds)",
    idleReleaseDesc: "Seconds of inactivity before releasing WebGL to a static snapshot (0 disables).",
    sandboxUnloadName: "Hidden sandbox unload (seconds)",
    sandboxUnloadDesc: "Seconds to wait after a sandbox leaves the viewport before unloading its iframe.",
    cacheTtlName: "Model cache duration (seconds)",
    cacheTtlDesc: "Seconds to reuse parsed and sampled models across note re-renders.",
    diagnosticsBadgeName: "Show diagnostics badge",
    diagnosticsBadgeDesc: "Show runtime state badges (STATIC / LIVE) on charts for debugging.",
    resetName: "Reset to defaults",
    resetDesc: "Restore all settings above to their recommended default values.",
    resetButton: "Reset",
  },
};

export function detectSettingsLocale(containerEl?: HTMLElement): SettingsLocale {
  let lang = "";
  try {
    const win = containerEl?.ownerDocument?.defaultView ?? (typeof window !== "undefined" ? window : null);
    const stored = win?.localStorage?.getItem("language");
    if (typeof stored === "string" && stored.trim().length > 0) {
      lang = stored;
    } else {
      const momentLocale = (globalThis as { moment?: { locale?: () => string } }).moment?.locale?.();
      if (typeof momentLocale === "string" && momentLocale.trim().length > 0) {
        lang = momentLocale;
      } else {
        lang = containerEl?.ownerDocument?.documentElement?.lang ?? "";
      }
    }
  } catch {
    lang = "";
  }
  return /^zh\b/i.test(lang.trim()) ? "zh" : "en";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readBoolean(data: Record<string, unknown>, key: keyof FastVizSettings, fallback: boolean): boolean {
  const value = Object.hasOwn(data, key) ? data[key] : undefined;
  return typeof value === "boolean" ? value : fallback;
}

function readClampedNumber(
  data: Record<string, unknown>,
  key: keyof FastVizSettings,
  fallback: number,
  min: number,
  max: number,
  integer = false,
): number {
  const raw = Object.hasOwn(data, key) ? data[key] : undefined;
  if (typeof raw !== "number" || !Number.isFinite(raw)) return fallback;
  const value = integer ? Math.trunc(raw) : raw;
  return Math.min(max, Math.max(min, value));
}

function readPlotStyle(data: Record<string, unknown>): PlotStyle {
  const raw = Object.hasOwn(data, "defaultPlotStyle") ? data.defaultPlotStyle : undefined;
  if (typeof raw === "string" && (PLOT_STYLES as readonly string[]).includes(raw)) {
    return raw as PlotStyle;
  }
  return DEFAULT_SETTINGS.defaultPlotStyle;
}

function readPlot3DFinish(data: Record<string, unknown>): Plot3DFinish {
  const raw = Object.hasOwn(data, "defaultPlot3DFinish") ? data.defaultPlot3DFinish : undefined;
  if (typeof raw === "string" && (PLOT3D_FINISHES as readonly string[]).includes(raw)) {
    return raw as Plot3DFinish;
  }
  return DEFAULT_SETTINGS.defaultPlot3DFinish;
}

export function normalizeSettings(value: unknown): FastVizSettings {
  const data = isRecord(value) ? value : {};
  const network = Object.hasOwn(data, "sandboxDefaultNetwork") ? data.sandboxDefaultNetwork : undefined;

  return {
    defaultPlotStyle: readPlotStyle(data),
    defaultPlot3DFinish: readPlot3DFinish(data),
    autoActivate: readBoolean(data, "autoActivate", DEFAULT_SETTINGS.autoActivate),
    maxLiveContexts: readClampedNumber(data, "maxLiveContexts", DEFAULT_SETTINGS.maxLiveContexts, 1, 12, true),
    maxLiveSandboxes: readClampedNumber(data, "maxLiveSandboxes", DEFAULT_SETTINGS.maxLiveSandboxes, 1, 8, true),
    idleReleaseMs: readClampedNumber(data, "idleReleaseMs", DEFAULT_SETTINGS.idleReleaseMs, 0, Number.MAX_SAFE_INTEGER, true),
    maxPixelRatio: readClampedNumber(data, "maxPixelRatio", DEFAULT_SETTINGS.maxPixelRatio, 1, 3),
    cacheTtlMs: readClampedNumber(data, "cacheTtlMs", DEFAULT_SETTINGS.cacheTtlMs, 0, Number.MAX_SAFE_INTEGER, true),
    sandboxDefaultNetwork: network === "none" || network === "cdn" ? network : DEFAULT_SETTINGS.sandboxDefaultNetwork,
    sandboxHiddenUnloadMs: readClampedNumber(
      data,
      "sandboxHiddenUnloadMs",
      DEFAULT_SETTINGS.sandboxHiddenUnloadMs,
      0,
      Number.MAX_SAFE_INTEGER,
      true,
    ),
    showDiagnosticsBadge: readBoolean(data, "showDiagnosticsBadge", DEFAULT_SETTINGS.showDiagnosticsBadge),
  };
}

function msToSecondsText(ms: number): string {
  const seconds = ms / 1000;
  return Number.isInteger(seconds) ? String(seconds) : String(Number(seconds.toFixed(2)));
}

export class FastVizSettingTab extends PluginSettingTab {
  private readonly host: SettingsHost;
  private advancedOpen = false;

  constructor(app: App, plugin: Plugin & SettingsHost) {
    super(app, plugin);
    this.host = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    const locale = detectSettingsLocale(containerEl);
    const t = STRINGS[locale];
    const styleLabels = locale === "zh" ? PLOT_STYLE_LABELS : PLOT_STYLE_LABELS_EN;
    const finishLabels = locale === "zh" ? PLOT3D_FINISH_LABELS : PLOT3D_FINISH_LABELS_EN;

    new Setting(containerEl).setName(t.appearanceHeading).setHeading();

    new Setting(containerEl)
      .setName(t.defaultStyleName)
      .setDesc(t.defaultStyleDesc)
      .addDropdown((dropdown) => {
        for (const styleId of PLOT_STYLES) {
          dropdown.addOption(styleId, styleLabels[styleId]);
        }
        return dropdown
          .setValue(this.host.settings.defaultPlotStyle)
          .onChange((value) => {
            if ((PLOT_STYLES as readonly string[]).includes(value)) {
              this.save({ defaultPlotStyle: value as PlotStyle });
            }
          });
      });

    new Setting(containerEl)
      .setName(t.defaultFinishName)
      .setDesc(t.defaultFinishDesc)
      .addDropdown((dropdown) => {
        for (const finishId of PLOT3D_FINISHES) {
          dropdown.addOption(finishId, finishLabels[finishId]);
        }
        return dropdown
          .setValue(this.host.settings.defaultPlot3DFinish)
          .onChange((value) => {
            if ((PLOT3D_FINISHES as readonly string[]).includes(value)) {
              this.save({ defaultPlot3DFinish: value as Plot3DFinish });
            }
          });
      });

    new Setting(containerEl).setName(t.behaviorHeading).setHeading();

    new Setting(containerEl)
      .setName(t.autoActivateName)
      .setDesc(t.autoActivateDesc)
      .addToggle((toggle) => toggle
        .setValue(this.host.settings.autoActivate)
        .onChange((value) => this.save({ autoActivate: value })));

    new Setting(containerEl)
      .setName(t.sandboxNetworkName)
      .setDesc(t.sandboxNetworkDesc)
      .addDropdown((dropdown) => dropdown
        .addOption("cdn", t.networkCdn)
        .addOption("none", t.networkNone)
        .setValue(this.host.settings.sandboxDefaultNetwork)
        .onChange((value) => {
          if (value === "none" || value === "cdn") this.save({ sandboxDefaultNetwork: value });
        }));

    const details = containerEl.createEl("details", { cls: "fastviz-settings-advanced" });
    details.open = this.advancedOpen;
    details.addEventListener?.("toggle", () => {
      this.advancedOpen = details.open;
    });
    details.createEl("summary", { text: t.advancedSummary });
    const advancedBody = details.createDiv({ cls: "fastviz-settings-advanced-body" });

    new Setting(advancedBody)
      .setName(t.maxContextsName)
      .setDesc(t.maxContextsDesc)
      .addSlider((slider) => slider
        .setLimits(1, 12, 1)
        .setValue(this.host.settings.maxLiveContexts)
        .setDynamicTooltip()
        .onChange((value) => this.save({ maxLiveContexts: value })));

    new Setting(advancedBody)
      .setName(t.maxSandboxesName)
      .setDesc(t.maxSandboxesDesc)
      .addSlider((slider) => slider
        .setLimits(1, 8, 1)
        .setValue(this.host.settings.maxLiveSandboxes)
        .setDynamicTooltip()
        .onChange((value) => this.save({ maxLiveSandboxes: value })));

    new Setting(advancedBody)
      .setName(t.maxPixelRatioName)
      .setDesc(t.maxPixelRatioDesc)
      .addSlider((slider) => slider
        .setLimits(1, 3, 0.25)
        .setValue(this.host.settings.maxPixelRatio)
        .setDynamicTooltip()
        .onChange((value) => this.save({ maxPixelRatio: value })));

    this.addSecondsSetting(
      advancedBody,
      t.idleReleaseName,
      t.idleReleaseDesc,
      this.host.settings.idleReleaseMs,
      (ms) => this.save({ idleReleaseMs: ms }),
    );

    this.addSecondsSetting(
      advancedBody,
      t.sandboxUnloadName,
      t.sandboxUnloadDesc,
      this.host.settings.sandboxHiddenUnloadMs,
      (ms) => this.save({ sandboxHiddenUnloadMs: ms }),
    );

    this.addSecondsSetting(
      advancedBody,
      t.cacheTtlName,
      t.cacheTtlDesc,
      this.host.settings.cacheTtlMs,
      (ms) => this.save({ cacheTtlMs: ms }),
    );

    new Setting(advancedBody)
      .setName(t.diagnosticsBadgeName)
      .setDesc(t.diagnosticsBadgeDesc)
      .addToggle((toggle) => toggle
        .setValue(this.host.settings.showDiagnosticsBadge)
        .onChange((value) => this.save({ showDiagnosticsBadge: value })));

    new Setting(containerEl)
      .setName(t.resetName)
      .setDesc(t.resetDesc)
      .addButton((button) => button
        .setButtonText(t.resetButton)
        .onClick(() => {
          void this.host.updateSettings({ ...DEFAULT_SETTINGS })
            .then(() => this.display())
            .catch((error: unknown) => {
              console.error("[FastViz] failed to reset settings", error);
            });
        }));
  }

  private addSecondsSetting(
    container: HTMLElement,
    name: string,
    description: string,
    valueMs: number,
    updateMs: (ms: number) => void,
  ): void {
    new Setting(container)
      .setName(name)
      .setDesc(description)
      .addText((text) => {
        text.setValue(msToSecondsText(valueMs));
        text.inputEl.type = "number";
        text.inputEl.min = "0";
        text.inputEl.step = "1";
        text.onChange((raw) => {
          if (raw.trim() === "") return;
          const seconds = Number(raw);
          if (Number.isFinite(seconds) && seconds >= 0) {
            updateMs(Math.round(seconds * 1000));
          }
        });
      });
  }

  private save(patch: Partial<FastVizSettings>): void {
    void this.host.updateSettings(patch).catch((error: unknown) => {
      console.error("[FastViz] failed to save settings", error);
    });
  }
}
