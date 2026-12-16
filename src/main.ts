import { Notice, Plugin } from "obsidian";
import { ContextPool } from "./core/runtime/contextPool";
import { Diagnostics } from "./core/runtime/diagnostics";
import { FrameScheduler } from "./core/runtime/frameScheduler";
import { clearLiveSnapshot, type Plot2DModel, type Plot3DModel } from "./core/runtime/plotModel";
import { VisibilityManager } from "./core/runtime/visibility";
import { ThemeWatcher } from "../obsidian/themeWatcher";
import { InstanceCache } from "../obsidian/instanceCache";
import { registerProcessors } from "../obsidian/processors";
import { FastVizSettingTab, DEFAULT_SETTINGS, normalizeSettings, type FastVizSettings } from "./settings";
import type { SandboxModel } from "./sandbox/sandboxView";

declare const __FASTVIZ_DEV__: boolean;

export interface Services {
  settings: () => FastVizSettings;
  onSettingsChange?: (listener: (settings: FastVizSettings) => void) => () => void;
  scheduler: FrameScheduler;
  visibility: VisibilityManager;
  contextPool: ContextPool;
  sandboxPool: ContextPool;
  diagnostics: Diagnostics;
  theme: ThemeWatcher;
  plotCache: InstanceCache<Plot3DModel>;
  plot2dCache: InstanceCache<Plot2DModel>;
  sandboxCache: InstanceCache<SandboxModel>;
}

export default class FastVizPlugin extends Plugin {
  settings: FastVizSettings = { ...DEFAULT_SETTINGS };
  services: Services | null = null;
  private readonly settingsSubscribers = new Set<(settings: FastVizSettings) => void>();

  async onload(): Promise<void> {
    const startupStarted = performance.now();
    await this.loadSettings();

    const diagnostics = new Diagnostics();
    const scheduler = new FrameScheduler();
    const visibility = new VisibilityManager(undefined, diagnostics);
    const contextPool = new ContextPool("webgl", this.settings.maxLiveContexts);
    const sandboxPool = new ContextPool("sandboxes", this.settings.maxLiveSandboxes);
    const theme = new ThemeWatcher(this);
    let plotCacheSize = 0;
    let plot2dCacheSize = 0;
    let sandboxCacheSize = 0;
    const updateCachedModelCount = (): void => diagnostics.set("cachedModels", plotCacheSize + plot2dCacheSize + sandboxCacheSize);
    const plotCache = new InstanceCache<Plot3DModel>({
      ttlMs: this.settings.cacheTtlMs,
      maxEntries: 50,
      onEvict: clearLiveSnapshot,
      setTimeout: window.setTimeout.bind(window),
      clearTimeout: window.clearTimeout.bind(window),
      diagnostics,
      onSizeChange: (size) => { plotCacheSize = size; updateCachedModelCount(); },
    });
    const plot2dCache = new InstanceCache<Plot2DModel>({
      ttlMs: this.settings.cacheTtlMs,
      maxEntries: 50,
      onEvict: () => undefined,
      setTimeout: window.setTimeout.bind(window),
      clearTimeout: window.clearTimeout.bind(window),
      diagnostics,
      onSizeChange: (size) => { plot2dCacheSize = size; updateCachedModelCount(); },
    });
    const sandboxCache = new InstanceCache<SandboxModel>({
      ttlMs: this.settings.cacheTtlMs,
      maxEntries: 50,
      onEvict: (model) => { model.snapshotUrl = null; },
      setTimeout: window.setTimeout.bind(window),
      clearTimeout: window.clearTimeout.bind(window),
      diagnostics,
      onSizeChange: (size) => { sandboxCacheSize = size; updateCachedModelCount(); },
    });
    const services: Services = {
      settings: () => this.settings,
      onSettingsChange: (listener) => {
        this.settingsSubscribers.add(listener);
        return () => this.settingsSubscribers.delete(listener);
      },
      scheduler,
      visibility,
      contextPool,
      sandboxPool,
      diagnostics,
      theme,
      plotCache,
      plot2dCache,
      sandboxCache,
    };
    this.services = services;

    this.addSettingTab(new FastVizSettingTab(this.app, this));
    registerProcessors(this, services);
    this.addCommand({
      id: "show-diagnostics",
      name: "显示诊断信息",
      callback: () => new Notice(JSON.stringify(services.diagnostics.snapshot(), null, 2), 10_000),
    });
    this.register(() => this.disposeServices());
    if (typeof __FASTVIZ_DEV__ !== "undefined" && __FASTVIZ_DEV__) {
      console.log(`[FastViz] loaded in ${(performance.now() - startupStarted).toFixed(2)} ms`);
    }
  }

  async updateSettings(patch: Partial<FastVizSettings>): Promise<void> {
    this.settings = normalizeSettings({ ...this.settings, ...patch });
    this.services?.contextPool.setMax(this.settings.maxLiveContexts);
    this.services?.sandboxPool.setMax(this.settings.maxLiveSandboxes);
    this.services?.plotCache.setTtlMs(this.settings.cacheTtlMs);
    this.services?.plot2dCache.setTtlMs(this.settings.cacheTtlMs);
    this.services?.sandboxCache.setTtlMs(this.settings.cacheTtlMs);
    for (const subscriber of [...this.settingsSubscribers]) {
      try {
        subscriber(this.settings);
      } catch (error) {
        console.error("[FastViz] settings subscriber failed", error);
      }
    }
    await this.saveData(this.settings);
  }

  private async loadSettings(): Promise<void> {
    const stored: unknown = await this.loadData();
    this.settings = normalizeSettings(stored);
  }

  private disposeServices(): void {
    const services = this.services;
    if (services === null) return;
    this.services = null;
    this.settingsSubscribers.clear();
    services.plotCache.dispose();
    services.plot2dCache.dispose();
    services.sandboxCache.dispose();
    services.theme.dispose();
    services.sandboxPool.dispose();
    services.contextPool.dispose();
    services.visibility.dispose();
    services.scheduler.dispose();
  }
}
