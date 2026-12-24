import {
  getLanguage,
  moment,
  PluginSettingTab,
  type App,
  type Plugin,
  type Setting,
  type SettingDefinitionItem,
} from "obsidian";
import { PLOT3D_FINISHES, PLOT_STYLES, type Plot3DFinish, type PlotStyle } from "./core/types";
import { PLOT3D_FINISH_LABELS, PLOT_STYLE_LABELS } from "./render/styles";

export type AssetStorageMode = "folder" | "attachments";
export type TemplateLocaleSetting = "auto" | "zh" | "en";

export interface FastVizSettings {
  defaultPlotStyle: PlotStyle;
  defaultPlot3DFinish: Plot3DFinish;
  assetStorageMode: AssetStorageMode;
  assetsFolder: string;
  defaultTemplateLocale: TemplateLocaleSetting;
  enableLegacyGenericFences: boolean;
  enableLegacyPrefixedFences: boolean;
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
  assetStorageMode: "folder",
  assetsFolder: "FastViz",
  defaultTemplateLocale: "auto",
  enableLegacyGenericFences: true,
  enableLegacyPrefixedFences: true,
  autoActivate: true,
  maxLiveContexts: 4,
  maxLiveSandboxes: 3,
  idleReleaseMs: 30_000,
  maxPixelRatio: 2,
  cacheTtlMs: 10_000,
  sandboxDefaultNetwork: "none",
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
  assetsHeading: string;
  assetStorageModeName: string;
  assetStorageModeDesc: string;
  storageModeFolder: string;
  storageModeAttachments: string;
  assetsFolderName: string;
  assetsFolderDesc: string;
  assetsFolderError: string;
  defaultTemplateLocaleName: string;
  defaultTemplateLocaleDesc: string;
  templateLocaleAuto: string;
  templateLocaleZh: string;
  templateLocaleEn: string;
  legacyHeading: string;
  enableLegacyGenericFencesName: string;
  enableLegacyGenericFencesDesc: string;
  enableLegacyPrefixedFencesName: string;
  enableLegacyPrefixedFencesDesc: string;
  behaviorHeading: string;
  autoActivateName: string;
  autoActivateDesc: string;
  sandboxNetworkName: string;
  sandboxNetworkDesc: string;
  networkCdn: string;
  networkNone: string;
  advancedHeading: string;
  advancedDesc: string;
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
  nonNegativeNumberError: string;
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
    assetsHeading: "资产与模板",
    assetStorageModeName: ".fastviz 存储位置",
    assetStorageModeDesc: "新建 .fastviz 可视化资产文件时统一放入指定目录，或跟随 Obsidian 附件设置。",
    storageModeFolder: "统一目录",
    storageModeAttachments: "跟随附件设置",
    assetsFolderName: "资产目录路径",
    assetsFolderDesc: "仅在「统一目录」模式生效，支持子目录（例如 FastViz 或 Assets/FastViz）。",
    assetsFolderError: "请输入有效的 Vault 相对目录路径，不能包含 ..、. 或非法字符。",
    defaultTemplateLocaleName: "默认模板语言",
    defaultTemplateLocaleDesc: "插入模板或新建可视化时使用的默认示例语言。",
    templateLocaleAuto: "跟随界面语言",
    templateLocaleZh: "中文",
    templateLocaleEn: "English",
    legacyHeading: "旧代码块兼容",
    enableLegacyGenericFencesName: "启用泛用围栏（plot / plot3d）",
    enableLegacyGenericFencesDesc: "关闭后不再注册无前缀的 plot 与 plot3d 代码块，避免与其他插件冲突；修改后需重载插件或重启 Obsidian 生效。",
    enableLegacyPrefixedFencesName: "启用带前缀旧围栏（fv-* / fastviz / fastviz-html）",
    enableLegacyPrefixedFencesDesc: "控制是否继续渲染旧版 fv-*、fastviz 与 fastviz-html 代码块；全部迁移为 .fastviz 后可关闭。修改后需重载插件或重启 Obsidian 生效。",
    behaviorHeading: "行为与沙箱",
    autoActivateName: "进入视野自动激活",
    autoActivateDesc: "滚动到图表或 HTML 演示时自动启动交互，滚出视野后自动回收以节省内存。",
    sandboxNetworkName: "HTML 沙箱默认网络",
    sandboxNetworkDesc: "全新安装默认完全离线（none），升级保留已保存的合法偏好。内联 HTML 继承此项，文件型代码块可用 network: none / cdn 单块覆盖。",
    networkCdn: "允许常见 CDN",
    networkNone: "完全禁用网络（离线）",
    advancedHeading: "高级与性能设置",
    advancedDesc: "调整 WebGL 上下文池、沙箱上限、渲染清晰度、空闲释放与诊断选项。",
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
    nonNegativeNumberError: "请输入大于或等于 0 的有限数字。",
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
    assetsHeading: "Assets & templates",
    assetStorageModeName: ".fastviz storage location",
    assetStorageModeDesc: "Store newly created .fastviz asset files in a dedicated folder or follow Obsidian attachment settings.",
    storageModeFolder: "Dedicated folder",
    storageModeAttachments: "Follow attachment settings",
    assetsFolderName: "Assets folder path",
    assetsFolderDesc: "Used only in Dedicated folder mode. Subfolders are supported (e.g. FastViz or Assets/FastViz).",
    assetsFolderError: "Enter a valid vault-relative folder path without .., ., or illegal characters.",
    defaultTemplateLocaleName: "Default template language",
    defaultTemplateLocaleDesc: "Default language for inserted template snippets and new visualizations.",
    templateLocaleAuto: "Follow Obsidian language",
    templateLocaleZh: "中文",
    templateLocaleEn: "English",
    legacyHeading: "Legacy code blocks",
    enableLegacyGenericFencesName: "Enable generic fences (plot / plot3d)",
    enableLegacyGenericFencesDesc: "Disable to release unprefixed plot and plot3d fences for other plugins. Reload the plugin or restart Obsidian to apply.",
    enableLegacyPrefixedFencesName: "Enable prefixed legacy fences (fv-* / fastviz / fastviz-html)",
    enableLegacyPrefixedFencesDesc: "Controls legacy fv-*, fastviz, and fastviz-html code block rendering; can be disabled after migrating to .fastviz. Reload the plugin or restart Obsidian to apply.",
    behaviorHeading: "Behavior & sandbox",
    autoActivateName: "Auto-activate when visible",
    autoActivateDesc: "Activate 3D plots and HTML demos when scrolled into view and release them off-screen.",
    sandboxNetworkName: "Default HTML sandbox network",
    sandboxNetworkDesc: "Defaults to offline (none) on new installs while preserving saved preferences. Inline HTML inherits this policy; file-backed blocks can override it via network: none or cdn.",
    networkCdn: "Allow common CDNs",
    networkNone: "Block network (offline)",
    advancedHeading: "Advanced & performance",
    advancedDesc: "Tune WebGL context limits, sandbox pool size, pixel ratio, idle timeouts, and diagnostics.",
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
    nonNegativeNumberError: "Enter a finite number greater than or equal to 0.",
    diagnosticsBadgeName: "Show diagnostics badge",
    diagnosticsBadgeDesc: "Show runtime state badges (STATIC / LIVE) on charts for debugging.",
    resetName: "Reset to defaults",
    resetDesc: "Restore all settings above to their recommended default values.",
    resetButton: "Reset",
  },
};

export function detectSettingsLocale(containerEl?: HTMLElement): SettingsLocale {
  let lang: string;
  try {
    const obsidianLang = getLanguage();
    if (typeof obsidianLang === "string" && obsidianLang.trim().length > 0) {
      lang = obsidianLang;
    } else {
      const momentLocale = moment.locale();
      if (typeof momentLocale === "string" && momentLocale.trim().length > 0) {
        lang = momentLocale;
      } else {
        lang = containerEl?.ownerDocument?.documentElement?.lang ?? "";
      }
    }
  } catch {
    lang = containerEl?.ownerDocument?.documentElement?.lang ?? "";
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

const INVALID_FOLDER_CHARS_RE = /[:*?"<>|\0]/;

export function normalizeAssetsFolder(raw: unknown): string {
  if (typeof raw !== "string") return DEFAULT_SETTINGS.assetsFolder;
  const cleaned = raw.trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  if (cleaned.length === 0) return DEFAULT_SETTINGS.assetsFolder;
  const segments = cleaned.split("/");
  if (segments.some((seg) => seg.length === 0 || seg === "." || seg === ".." || INVALID_FOLDER_CHARS_RE.test(seg))) {
    return DEFAULT_SETTINGS.assetsFolder;
  }
  return segments.join("/");
}

export function validateAssetsFolderInput(raw: string, locale: SettingsLocale = "zh"): string | undefined {
  const t = STRINGS[locale];
  const trimmed = raw.trim().replace(/\\/g, "/");
  if (trimmed.length === 0 || trimmed.startsWith("/") || /^[a-zA-Z]:/.test(trimmed)) {
    return t.assetsFolderError;
  }
  const stripped = trimmed.replace(/\/+$/g, "");
  const segments = stripped.split("/");
  if (segments.some((seg) => seg.length === 0 || seg === "." || seg === ".." || INVALID_FOLDER_CHARS_RE.test(seg))) {
    return t.assetsFolderError;
  }
  return undefined;
}

export function resolveTemplateLocale(
  setting: TemplateLocaleSetting,
  uiLocale: SettingsLocale,
): SettingsLocale {
  return setting === "auto" ? uiLocale : setting;
}

function readAssetStorageMode(data: Record<string, unknown>): AssetStorageMode {
  const raw = Object.hasOwn(data, "assetStorageMode") ? data.assetStorageMode : undefined;
  return raw === "folder" || raw === "attachments" ? raw : DEFAULT_SETTINGS.assetStorageMode;
}

function readTemplateLocaleSetting(data: Record<string, unknown>): TemplateLocaleSetting {
  const raw = Object.hasOwn(data, "defaultTemplateLocale") ? data.defaultTemplateLocale : undefined;
  return raw === "auto" || raw === "zh" || raw === "en" ? raw : DEFAULT_SETTINGS.defaultTemplateLocale;
}

export function normalizeSettings(value: unknown): FastVizSettings {
  const data = isRecord(value) ? value : {};
  const network = Object.hasOwn(data, "sandboxDefaultNetwork") ? data.sandboxDefaultNetwork : undefined;

  return {
    defaultPlotStyle: readPlotStyle(data),
    defaultPlot3DFinish: readPlot3DFinish(data),
    assetStorageMode: readAssetStorageMode(data),
    assetsFolder: normalizeAssetsFolder(Object.hasOwn(data, "assetsFolder") ? data.assetsFolder : undefined),
    defaultTemplateLocale: readTemplateLocaleSetting(data),
    enableLegacyGenericFences: readBoolean(data, "enableLegacyGenericFences", DEFAULT_SETTINGS.enableLegacyGenericFences),
    enableLegacyPrefixedFences: readBoolean(data, "enableLegacyPrefixedFences", DEFAULT_SETTINGS.enableLegacyPrefixedFences),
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

function toSeconds(ms: number): number {
  const seconds = ms / 1000;
  return Number.isInteger(seconds) ? seconds : Number(seconds.toFixed(2));
}

function buildDropdownOptions<T extends string>(
  keys: readonly T[],
  labels: Readonly<Record<T, string>>,
): Record<string, string> {
  const options: Record<string, string> = {};
  for (const key of keys) {
    options[key] = labels[key];
  }
  return options;
}

export class FastVizSettingTab extends PluginSettingTab {
  private readonly host: SettingsHost;

  constructor(app: App, plugin: Plugin & SettingsHost) {
    super(app, plugin);
    this.host = plugin;
  }

  override getSettingDefinitions(): SettingDefinitionItem[] {
    const locale = detectSettingsLocale(this.containerEl);
    const t = STRINGS[locale];
    const styleOptions = buildDropdownOptions(
      PLOT_STYLES,
      locale === "zh" ? PLOT_STYLE_LABELS : PLOT_STYLE_LABELS_EN,
    );
    const finishOptions = buildDropdownOptions(
      PLOT3D_FINISHES,
      locale === "zh" ? PLOT3D_FINISH_LABELS : PLOT3D_FINISH_LABELS_EN,
    );
    const validateNonNegative = (value: number): string | undefined => (
      !Number.isFinite(value) || value < 0 ? t.nonNegativeNumberError : undefined
    );

    return [
      {
        type: "group",
        heading: t.appearanceHeading,
        items: [
          {
            name: t.defaultStyleName,
            desc: t.defaultStyleDesc,
            control: {
              type: "dropdown",
              key: "defaultPlotStyle",
              defaultValue: DEFAULT_SETTINGS.defaultPlotStyle,
              options: styleOptions,
            },
          },
          {
            name: t.defaultFinishName,
            desc: t.defaultFinishDesc,
            control: {
              type: "dropdown",
              key: "defaultPlot3DFinish",
              defaultValue: DEFAULT_SETTINGS.defaultPlot3DFinish,
              options: finishOptions,
            },
          },
        ],
      },
      {
        type: "group",
        heading: t.assetsHeading,
        items: [
          {
            name: t.assetStorageModeName,
            desc: t.assetStorageModeDesc,
            control: {
              type: "dropdown",
              key: "assetStorageMode",
              defaultValue: DEFAULT_SETTINGS.assetStorageMode,
              options: {
                folder: t.storageModeFolder,
                attachments: t.storageModeAttachments,
              },
            },
          },
          {
            name: t.assetsFolderName,
            desc: t.assetsFolderDesc,
            control: {
              type: "text",
              key: "assetsFolder",
              defaultValue: DEFAULT_SETTINGS.assetsFolder,
              placeholder: DEFAULT_SETTINGS.assetsFolder,
              validate: (value: string) => validateAssetsFolderInput(value, locale),
            },
          },
          {
            name: t.defaultTemplateLocaleName,
            desc: t.defaultTemplateLocaleDesc,
            control: {
              type: "dropdown",
              key: "defaultTemplateLocale",
              defaultValue: DEFAULT_SETTINGS.defaultTemplateLocale,
              options: {
                auto: t.templateLocaleAuto,
                zh: t.templateLocaleZh,
                en: t.templateLocaleEn,
              },
            },
          },
        ],
      },
      {
        type: "group",
        heading: t.legacyHeading,
        items: [
          {
            name: t.enableLegacyGenericFencesName,
            desc: t.enableLegacyGenericFencesDesc,
            control: {
              type: "toggle",
              key: "enableLegacyGenericFences",
              defaultValue: DEFAULT_SETTINGS.enableLegacyGenericFences,
            },
          },
          {
            name: t.enableLegacyPrefixedFencesName,
            desc: t.enableLegacyPrefixedFencesDesc,
            control: {
              type: "toggle",
              key: "enableLegacyPrefixedFences",
              defaultValue: DEFAULT_SETTINGS.enableLegacyPrefixedFences,
            },
          },
        ],
      },
      {
        type: "group",
        heading: t.behaviorHeading,
        items: [
          {
            name: t.autoActivateName,
            desc: t.autoActivateDesc,
            control: {
              type: "toggle",
              key: "autoActivate",
              defaultValue: DEFAULT_SETTINGS.autoActivate,
            },
          },
          {
            name: t.sandboxNetworkName,
            desc: t.sandboxNetworkDesc,
            control: {
              type: "dropdown",
              key: "sandboxDefaultNetwork",
              defaultValue: DEFAULT_SETTINGS.sandboxDefaultNetwork,
              options: {
                none: t.networkNone,
                cdn: t.networkCdn,
              },
            },
          },
        ],
      },
      {
        type: "page",
        name: t.advancedHeading,
        desc: t.advancedDesc,
        items: [
          {
            name: t.maxContextsName,
            desc: t.maxContextsDesc,
            control: {
              type: "slider",
              key: "maxLiveContexts",
              defaultValue: DEFAULT_SETTINGS.maxLiveContexts,
              min: 1,
              max: 12,
              step: 1,
            },
          },
          {
            name: t.maxSandboxesName,
            desc: t.maxSandboxesDesc,
            control: {
              type: "slider",
              key: "maxLiveSandboxes",
              defaultValue: DEFAULT_SETTINGS.maxLiveSandboxes,
              min: 1,
              max: 8,
              step: 1,
            },
          },
          {
            name: t.maxPixelRatioName,
            desc: t.maxPixelRatioDesc,
            control: {
              type: "slider",
              key: "maxPixelRatio",
              defaultValue: DEFAULT_SETTINGS.maxPixelRatio,
              min: 1,
              max: 3,
              step: 0.25,
            },
          },
          {
            name: t.idleReleaseName,
            desc: t.idleReleaseDesc,
            control: {
              type: "number",
              key: "idleReleaseMs",
              defaultValue: toSeconds(DEFAULT_SETTINGS.idleReleaseMs),
              min: 0,
              step: 1,
              validate: validateNonNegative,
            },
          },
          {
            name: t.sandboxUnloadName,
            desc: t.sandboxUnloadDesc,
            control: {
              type: "number",
              key: "sandboxHiddenUnloadMs",
              defaultValue: toSeconds(DEFAULT_SETTINGS.sandboxHiddenUnloadMs),
              min: 0,
              step: 1,
              validate: validateNonNegative,
            },
          },
          {
            name: t.cacheTtlName,
            desc: t.cacheTtlDesc,
            control: {
              type: "number",
              key: "cacheTtlMs",
              defaultValue: toSeconds(DEFAULT_SETTINGS.cacheTtlMs),
              min: 0,
              step: 1,
              validate: validateNonNegative,
            },
          },
          {
            name: t.diagnosticsBadgeName,
            desc: t.diagnosticsBadgeDesc,
            control: {
              type: "toggle",
              key: "showDiagnosticsBadge",
              defaultValue: DEFAULT_SETTINGS.showDiagnosticsBadge,
            },
          },
        ],
      },
      {
        name: t.resetName,
        desc: t.resetDesc,
        render: (setting: Setting) => {
          setting.addButton((button) => button
            .setButtonText(t.resetButton)
            .onClick(() => {
              void this.host.updateSettings({ ...DEFAULT_SETTINGS })
                .then(() => this.update())
                .catch((error: unknown) => {
                  console.error("[FastViz] failed to reset settings", error);
                });
            }));
        },
      },
    ];
  }

  override getControlValue(key: string): unknown {
    const current = this.host.settings;
    switch (key) {
      case "defaultPlotStyle":
        return current.defaultPlotStyle;
      case "defaultPlot3DFinish":
        return current.defaultPlot3DFinish;
      case "assetStorageMode":
        return current.assetStorageMode;
      case "assetsFolder":
        return current.assetsFolder;
      case "defaultTemplateLocale":
        return current.defaultTemplateLocale;
      case "enableLegacyGenericFences":
        return current.enableLegacyGenericFences;
      case "enableLegacyPrefixedFences":
        return current.enableLegacyPrefixedFences;
      case "autoActivate":
        return current.autoActivate;
      case "sandboxDefaultNetwork":
        return current.sandboxDefaultNetwork;
      case "maxLiveContexts":
        return current.maxLiveContexts;
      case "maxLiveSandboxes":
        return current.maxLiveSandboxes;
      case "maxPixelRatio":
        return current.maxPixelRatio;
      case "idleReleaseMs":
        return toSeconds(current.idleReleaseMs);
      case "sandboxHiddenUnloadMs":
        return toSeconds(current.sandboxHiddenUnloadMs);
      case "cacheTtlMs":
        return toSeconds(current.cacheTtlMs);
      case "showDiagnosticsBadge":
        return current.showDiagnosticsBadge;
      default:
        return undefined;
    }
  }

  override async setControlValue(key: string, value: unknown): Promise<void> {
    switch (key) {
      case "defaultPlotStyle":
        if (typeof value === "string" && (PLOT_STYLES as readonly string[]).includes(value)) {
          await this.host.updateSettings({ defaultPlotStyle: value as PlotStyle });
        }
        return;
      case "defaultPlot3DFinish":
        if (typeof value === "string" && (PLOT3D_FINISHES as readonly string[]).includes(value)) {
          await this.host.updateSettings({ defaultPlot3DFinish: value as Plot3DFinish });
        }
        return;
      case "assetStorageMode":
        if (value === "folder" || value === "attachments") {
          await this.host.updateSettings({ assetStorageMode: value });
        }
        return;
      case "assetsFolder":
        if (typeof value === "string") {
          await this.host.updateSettings({ assetsFolder: normalizeAssetsFolder(value) });
        }
        return;
      case "defaultTemplateLocale":
        if (value === "auto" || value === "zh" || value === "en") {
          await this.host.updateSettings({ defaultTemplateLocale: value });
        }
        return;
      case "enableLegacyGenericFences":
        if (typeof value === "boolean") {
          await this.host.updateSettings({ enableLegacyGenericFences: value });
        }
        return;
      case "enableLegacyPrefixedFences":
        if (typeof value === "boolean") {
          await this.host.updateSettings({ enableLegacyPrefixedFences: value });
        }
        return;
      case "autoActivate":
        if (typeof value === "boolean") {
          await this.host.updateSettings({ autoActivate: value });
        }
        return;
      case "sandboxDefaultNetwork":
        if (value === "none" || value === "cdn") {
          await this.host.updateSettings({ sandboxDefaultNetwork: value });
        }
        return;
      case "maxLiveContexts":
        if (typeof value === "number" && Number.isFinite(value)) {
          await this.host.updateSettings({ maxLiveContexts: value });
        }
        return;
      case "maxLiveSandboxes":
        if (typeof value === "number" && Number.isFinite(value)) {
          await this.host.updateSettings({ maxLiveSandboxes: value });
        }
        return;
      case "maxPixelRatio":
        if (typeof value === "number" && Number.isFinite(value)) {
          await this.host.updateSettings({ maxPixelRatio: value });
        }
        return;
      case "idleReleaseMs":
        if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
          await this.host.updateSettings({ idleReleaseMs: Math.round(value * 1000) });
        }
        return;
      case "sandboxHiddenUnloadMs":
        if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
          await this.host.updateSettings({ sandboxHiddenUnloadMs: Math.round(value * 1000) });
        }
        return;
      case "cacheTtlMs":
        if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
          await this.host.updateSettings({ cacheTtlMs: Math.round(value * 1000) });
        }
        return;
      case "showDiagnosticsBadge":
        if (typeof value === "boolean") {
          await this.host.updateSettings({ showDiagnosticsBadge: value });
        }
        return;
    }
  }
}
