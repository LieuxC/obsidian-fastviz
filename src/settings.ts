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

export class FastVizSettingTab extends PluginSettingTab {
  private readonly host: SettingsHost;

  constructor(app: App, plugin: Plugin & SettingsHost) {
    super(app, plugin);
    this.host = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl("h2", { text: "FastViz 设置" });

    new Setting(containerEl)
      .setName("默认图表风格")
      .setDesc("未在代码块中指定 style 时默认使用的配色与视觉预设。")
      .addDropdown((dropdown) => {
        for (const styleId of PLOT_STYLES) {
          dropdown.addOption(styleId, PLOT_STYLE_LABELS[styleId]);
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
      .setName("默认 3D 质感")
      .setDesc("未在 plot3d 代码块中指定 finish 时默认使用的 3D 表面渲染质感。")
      .addDropdown((dropdown) => {
        for (const finishId of PLOT3D_FINISHES) {
          dropdown.addOption(finishId, PLOT3D_FINISH_LABELS[finishId]);
        }
        return dropdown
          .setValue(this.host.settings.defaultPlot3DFinish)
          .onChange((value) => {
            if ((PLOT3D_FINISHES as readonly string[]).includes(value)) {
              this.save({ defaultPlot3DFinish: value as Plot3DFinish });
            }
          });
      });

    new Setting(containerEl)
      .setName("可见时自动激活")
      .setDesc("图表或沙箱进入可视区域时自动申请运行资源；资源池已满时不会挤占其他实例。")
      .addToggle((toggle) => toggle
        .setValue(this.host.settings.autoActivate)
        .onChange((value) => this.save({ autoActivate: value })));

    new Setting(containerEl)
      .setName("WebGL 上下文上限")
      .setDesc("同时运行的 3D 图表数量，范围为 1 到 12。")
      .addSlider((slider) => slider
        .setLimits(1, 12, 1)
        .setValue(this.host.settings.maxLiveContexts)
        .onChange((value) => this.save({ maxLiveContexts: value })));

    new Setting(containerEl)
      .setName("沙箱运行上限")
      .setDesc("同时加载的交互式 HTML 沙箱数量，范围为 1 到 8。")
      .addSlider((slider) => slider
        .setLimits(1, 8, 1)
        .setValue(this.host.settings.maxLiveSandboxes)
        .onChange((value) => this.save({ maxLiveSandboxes: value })));

    this.addMillisecondsSetting(containerEl, "空闲释放时间", "LIVE 图表空闲多久后释放资源；设为 0 可关闭空闲释放。", this.host.settings.idleReleaseMs,
      (value) => this.save({ idleReleaseMs: value }));

    new Setting(containerEl)
      .setName("最大像素比")
      .setDesc("限制画布的设备像素比，范围为 1 到 3；较低的值可减少显卡负载。")
      .addSlider((slider) => slider
        .setLimits(1, 3, 0.1)
        .setValue(this.host.settings.maxPixelRatio)
        .onChange((value) => this.save({ maxPixelRatio: value })));

    this.addMillisecondsSetting(containerEl, "模型缓存时长", "代码块重建时，在此时长内复用已解析和采样的模型。", this.host.settings.cacheTtlMs,
      (value) => this.save({ cacheTtlMs: value }));

    new Setting(containerEl)
      .setName("沙箱默认网络")
      .setDesc("新建 fastviz-html 沙箱默认采用的网络策略；单个代码块可覆盖此设置。")
      .addDropdown((dropdown) => dropdown
        .addOption("none", "禁用网络")
        .addOption("cdn", "允许常见 CDN")
        .setValue(this.host.settings.sandboxDefaultNetwork)
        .onChange((value) => {
          if (value === "none" || value === "cdn") this.save({ sandboxDefaultNetwork: value });
        }));

    this.addMillisecondsSetting(containerEl, "隐藏沙箱卸载时间", "沙箱隐藏后等待多久再卸载 iframe，以便短暂切换时恢复更快。", this.host.settings.sandboxHiddenUnloadMs,
      (value) => this.save({ sandboxHiddenUnloadMs: value }));

    new Setting(containerEl)
      .setName("显示诊断徽标")
      .setDesc("在每个图表实例角落显示运行状态，便于开发和排查资源占用。")
      .addToggle((toggle) => toggle
        .setValue(this.host.settings.showDiagnosticsBadge)
        .onChange((value) => this.save({ showDiagnosticsBadge: value })));
  }

  private addMillisecondsSetting(
    container: HTMLElement,
    name: string,
    description: string,
    value: number,
    update: (value: number) => void,
  ): void {
    new Setting(container)
      .setName(name)
      .setDesc(description)
      .addText((text) => {
        text.setValue(String(value));
        text.inputEl.type = "number";
        text.inputEl.min = "0";
        text.inputEl.step = "1";
        text.onChange((raw) => {
          if (raw.trim() === "") return;
          const parsed = Number(raw);
          if (Number.isFinite(parsed)) update(Math.max(0, Math.floor(parsed)));
        });
      });
  }

  private save(patch: Partial<FastVizSettings>): void {
    void this.host.updateSettings(patch).catch((error: unknown) => {
      console.error("[FastViz] failed to save settings", error);
    });
  }
}
