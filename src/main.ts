import {
  MarkdownView,
  Notice,
  Platform,
  Plugin,
  parseYaml as obsidianParseYaml,
  stringifyYaml as obsidianStringifyYaml,
  type WorkspaceLeaf,
} from "obsidian";
import { getUiStrings, setActiveLocale } from "./core/i18n";
import { ContextPool } from "./core/runtime/contextPool";
import { Diagnostics } from "./core/runtime/diagnostics";
import { FrameScheduler } from "./core/runtime/frameScheduler";
import { clearLiveSnapshot, type Plot2DModel, type Plot3DModel } from "./core/runtime/plotModel";
import { SamplingWorkerPool } from "./core/runtime/samplingWorkerPool";
import { VisibilityManager } from "./core/runtime/visibility";
import { FastVizEditSession } from "./core/state/editSession";
import { createObsidianMathRenderer } from "../obsidian/mathRenderer";
import type { MathJaxRenderFn } from "./render/ui/formulaPopover";
import { ThemeWatcher } from "../obsidian/themeWatcher";
import {
  estimateGenericWeight,
  estimatePlot2DWeight,
  estimatePlot3DWeight,
  estimateSandboxWeight,
  InstanceCache,
  lookupWindowScopeId,
  SharedCacheLedger,
  trimPlot2DGeometry,
  trimPlot3DGeometry,
} from "../obsidian/instanceCache";
import {
  FastVizAssetManagerView,
  VIEW_TYPE_FASTVIZ_ASSETS,
  openFastVizAssetManager,
} from "../obsidian/fastvizAssetManager";
import { registerFastVizEmbeds } from "../obsidian/fastvizEmbed";
import { FastVizFileView, VIEW_TYPE_FASTVIZ, openFastVizFile } from "../obsidian/fastvizFileView";
import { ICON_FASTVIZ_PRISM, registerFastVizIcons } from "../obsidian/fastvizIcons";
import {
  FastVizInspectorView,
  VIEW_TYPE_FASTVIZ_INSPECTOR,
  openFastVizCreator,
  openFastVizInspector,
} from "../obsidian/fastvizInspectorView";
import {
  FastVizMigrationModal,
  planNoteMigration,
  planVaultMigration,
} from "../obsidian/fastvizMigration";
import { InsertFastVizTemplateModal } from "../obsidian/insertTemplateModal";
import { registerProcessors } from "../obsidian/processors";
import {
  DEFAULT_SETTINGS,
  detectSettingsLocale,
  FastVizSettingTab,
  normalizeSettings,
  resolveTemplateLocale,
  type FastVizSettings,
} from "./settings";
import type { SandboxModel } from "./sandbox/sandboxView";

export interface Services {
  isMobile?: boolean;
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
  templateCache: InstanceCache<unknown>;
  samplingWorker?: SamplingWorkerPool;
  editSession?: FastVizEditSession;
  renderMath?: MathJaxRenderFn;
}

const MOBILE_MAX_LIVE_POOL = 2;

export default class FastVizPlugin extends Plugin {
  settings: FastVizSettings = { ...DEFAULT_SETTINGS };
  services: Services | null = null;
  private readonly _a = new Set<(settings: FastVizSettings) => void>();
  private lastMarkdownLeaf: WorkspaceLeaf | null = null;

  private _b(): boolean {
    return Boolean(Platform?.isMobile);
  }

  private _c(configured: number): number {
    return this._b() ? Math.min(configured, MOBILE_MAX_LIVE_POOL) : configured;
  }

  async onload(): Promise<void> {
    setActiveLocale(detectSettingsLocale());
    registerFastVizIcons();
    await this._d();

    const isMobile = this._b();
    const diagnostics = new Diagnostics();
    const scheduler = new FrameScheduler(undefined, undefined, diagnostics);
    const visibility = new VisibilityManager(undefined, diagnostics);
    const contextPool = new ContextPool("webgl", this._c(this.settings.maxLiveContexts), undefined, diagnostics);
    const sandboxPool = new ContextPool("sandboxes", this._c(this.settings.maxLiveSandboxes), undefined, diagnostics);
    const theme = new ThemeWatcher(this);
    const samplingWorker = new SamplingWorkerPool({ diagnostics });
    const editSession = new FastVizEditSession({
      parseYaml: obsidianParseYaml,
      stringifyYaml: obsidianStringifyYaml,
    });
    const renderMath = createObsidianMathRenderer();
    let plotCacheSize = 0;
    let plot2dCacheSize = 0;
    let sandboxCacheSize = 0;
    let templateCacheSize = 0;
    const updateCachedModelCount = (): void => diagnostics.set(
      "cachedModels",
      plotCacheSize + plot2dCacheSize + sandboxCacheSize + templateCacheSize,
    );
    const sharedCacheLedger = new SharedCacheLedger({ diagnostics });
    const plotCache = new InstanceCache<Plot3DModel>({
      ttlMs: this.settings.cacheTtlMs,
      maxEntries: 50,
      onEvict: clearLiveSnapshot,
      setTimeout: window.setTimeout.bind(window),
      clearTimeout: window.clearTimeout.bind(window),
      diagnostics,
      ledger: sharedCacheLedger,
      estimateWeight: estimatePlot3DWeight,
      trimSnapshot: (model) => {
        if (model.liveSnapshot === null) return false;
        clearLiveSnapshot(model);
        return true;
      },
      trimGeometry: trimPlot3DGeometry,
      onSizeChange: (size) => { plotCacheSize = size; updateCachedModelCount(); },
    });
    const plot2dCache = new InstanceCache<Plot2DModel>({
      ttlMs: this.settings.cacheTtlMs,
      maxEntries: 50,
      onEvict: () => undefined,
      setTimeout: window.setTimeout.bind(window),
      clearTimeout: window.clearTimeout.bind(window),
      diagnostics,
      ledger: sharedCacheLedger,
      estimateWeight: estimatePlot2DWeight,
      trimGeometry: trimPlot2DGeometry,
      onSizeChange: (size) => { plot2dCacheSize = size; updateCachedModelCount(); },
    });
    const sandboxCache = new InstanceCache<SandboxModel>({
      ttlMs: this.settings.cacheTtlMs,
      maxEntries: 50,
      onEvict: (model) => { model.snapshotUrl = null; },
      setTimeout: window.setTimeout.bind(window),
      clearTimeout: window.clearTimeout.bind(window),
      diagnostics,
      ledger: sharedCacheLedger,
      estimateWeight: estimateSandboxWeight,
      trimSnapshot: (model) => {
        if (model.snapshotUrl === null) return false;
        model.snapshotUrl = null;
        return true;
      },
      onSizeChange: (size) => { sandboxCacheSize = size; updateCachedModelCount(); },
    });
    const templateCache = new InstanceCache<unknown>({
      ttlMs: this.settings.cacheTtlMs,
      maxEntries: 50,
      onEvict: () => undefined,
      setTimeout: window.setTimeout.bind(window),
      clearTimeout: window.clearTimeout.bind(window),
      diagnostics,
      ledger: sharedCacheLedger,
      estimateWeight: (model) => estimateGenericWeight(model, "template"),
      onSizeChange: (size) => { templateCacheSize = size; updateCachedModelCount(); },
    });
    const services: Services = {
      isMobile,
      settings: () => this.settings,
      onSettingsChange: (listener) => {
        this._a.add(listener);
        return () => this._a.delete(listener);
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
      templateCache,
      samplingWorker,
      editSession,
      renderMath,
    };
    this.services = services;

    const resolveTargetMarkdownView = (): MarkdownView | null => {
      const active = this.app.workspace.getActiveViewOfType(MarkdownView);
      if (active !== null && active.file !== null) return active;
      const leaves = typeof this.app.workspace.getLeavesOfType === "function"
        ? this.app.workspace.getLeavesOfType("markdown")
        : [];
      if (this.lastMarkdownLeaf !== null && leaves.includes(this.lastMarkdownLeaf)) {
        const view = this.lastMarkdownLeaf.view;
        if (view instanceof MarkdownView && view.file !== null) return view;
      }
      for (const leaf of leaves) {
        if (leaf.view instanceof MarkdownView && leaf.view.file !== null) {
          return leaf.view;
        }
      }
      return null;
    };

    const openCreateStudio = (): void => {
      const targetView = resolveTargetMarkdownView();
      const locale = resolveTemplateLocale(this.settings.defaultTemplateLocale, detectSettingsLocale());
      void openFastVizCreator(this.app, {
        sourceNotePath: targetView?.file?.path ?? "",
        targetNoteName: targetView?.file?.name ?? "",
        editor: targetView?.editor ?? null,
        resolveTargetNote: () => {
          const view = resolveTargetMarkdownView();
          if (view === null || view.file === null) return null;
          return { path: view.file.path, name: view.file.name, editor: view.editor };
        },
        locale,
      });
    };

    this.addSettingTab(new FastVizSettingTab(this.app, this));
    this.registerView(VIEW_TYPE_FASTVIZ, (leaf) => new FastVizFileView(leaf, services, {
      onRequestInspector: (file) => {
        void openFastVizInspector(this.app, file);
      },
    }));
    this.registerView(VIEW_TYPE_FASTVIZ_INSPECTOR, (leaf) => new FastVizInspectorView(leaf, services, {
      editSession,
      onCreateNew: openCreateStudio,
      getSettings: () => this.settings,
    }));
    this.registerView(VIEW_TYPE_FASTVIZ_ASSETS, (leaf) => new FastVizAssetManagerView(leaf, services, {
      onCreateNew: openCreateStudio,
      onOpenInspector: (file) => {
        void openFastVizInspector(this.app, file);
      },
      onOpenCanvas: (file) => {
        void openFastVizFile(this.app, file);
      },
    }));
    this.registerExtensions(["fastviz"], VIEW_TYPE_FASTVIZ);
    registerFastVizEmbeds(this, services, {
      onOpenFile: (file) => {
        void openFastVizInspector(this.app, file);
      },
    });
    registerProcessors(this, services);
    if (typeof this.addRibbonIcon === "function") {
      this.addRibbonIcon(ICON_FASTVIZ_PRISM, getUiStrings().assetManager.ribbonTooltip, () => {
        void openFastVizAssetManager(this.app);
      });
    }
    this.addCommand({
      id: "create-fastviz",
      name: getUiStrings().commands.createFastViz,
      callback: openCreateStudio,
    });
    this.addCommand({
      id: "open-fastviz-inspector",
      name: getUiStrings().commands.openInspector,
      callback: () => {
        const activeFileView = this.app.workspace.getActiveViewOfType(FastVizFileView);
        void openFastVizInspector(this.app, activeFileView?.file ?? null);
      },
    });
    this.addCommand({
      id: "open-fastviz-assets",
      name: getUiStrings().commands.openAssets,
      callback: () => {
        void openFastVizAssetManager(this.app);
      },
    });
    this.addCommand({
      id: "migrate-note-to-fastviz",
      name: getUiStrings().commands.migrateNote,
      callback: () => {
        const activeView = this.app.workspace.getActiveViewOfType(MarkdownView);
        const file = activeView?.file ?? null;
        if (file === null) {
          new Notice(getUiStrings().migration.emptyNotice);
          return;
        }
        void planNoteMigration(this.app, file, this.settings)
          .then((plans) => {
            if (plans.length === 0) {
              new Notice(getUiStrings().migration.emptyNotice);
              return;
            }
            new FastVizMigrationModal(
              this.app,
              plans,
              getUiStrings().migration.modalTitleNote(file.name),
            ).open();
          })
          .catch((error: unknown) => {
            const message = error instanceof Error ? error.message : String(error);
            new Notice(getUiStrings().migration.failedNotice(message));
          });
      },
    });
    this.addCommand({
      id: "migrate-vault-to-fastviz",
      name: getUiStrings().commands.migrateVault,
      callback: () => {
        void planVaultMigration(this.app, this.settings)
          .then((plans) => {
            if (plans.length === 0) {
              new Notice(getUiStrings().migration.emptyNotice);
              return;
            }
            new FastVizMigrationModal(
              this.app,
              plans,
              getUiStrings().migration.modalTitleVault,
            ).open();
          })
          .catch((error: unknown) => {
            const message = error instanceof Error ? error.message : String(error);
            new Notice(getUiStrings().migration.failedNotice(message));
          });
      },
    });
    this.addCommand({
      id: "insert-template",
      name: getUiStrings().commands.insertVisualization,
      editorCallback: (editor) => {
        const locale = resolveTemplateLocale(this.settings.defaultTemplateLocale, detectSettingsLocale());
        new InsertFastVizTemplateModal(this.app, editor, locale).open();
      },
    });
    this.addCommand({
      id: "show-diagnostics",
      name: getUiStrings().commands.showDiagnostics,
      callback: () => new Notice(JSON.stringify(services.diagnostics.snapshot(), null, 2), 10_000),
    });
    if (typeof this.app?.workspace?.on === "function") {
      this.registerEvent(this.app.workspace.on("active-leaf-change", (leaf) => {
        const view = leaf?.view;
        if (view instanceof MarkdownView && view.file !== null && leaf !== null) {
          this.lastMarkdownLeaf = leaf;
          return;
        }
        if (!(view instanceof FastVizFileView) || view.file === null) return;
        if (editSession.state.dirty) return;
        const inspectorLeaf = this.app.workspace.getLeavesOfType(VIEW_TYPE_FASTVIZ_INSPECTOR)[0];
        if (inspectorLeaf?.view instanceof FastVizInspectorView) {
          void inspectorLeaf.view.bindFile(view.file);
        }
      }));
      this.registerEvent(this.app.workspace.on("window-close", (_workspaceWin, closedWindow) => {
        if (closedWindow !== null && closedWindow !== undefined) {
          scheduler.disposeWindow(closedWindow);
        }
        const windowId = lookupWindowScopeId(closedWindow);
        if (windowId === null) return;
        plotCache.evictByWindow(windowId);
        plot2dCache.evictByWindow(windowId);
        sandboxCache.evictByWindow(windowId);
        templateCache.evictByWindow(windowId);
      }));
    }
    this.register(() => this._e());
  }

  async updateSettings(patch: Partial<FastVizSettings>): Promise<void> {
    this.settings = normalizeSettings({ ...this.settings, ...patch });
    this.services?.contextPool.setMax(this._c(this.settings.maxLiveContexts));
    this.services?.sandboxPool.setMax(this._c(this.settings.maxLiveSandboxes));
    this.services?.plotCache.setTtlMs(this.settings.cacheTtlMs);
    this.services?.plot2dCache.setTtlMs(this.settings.cacheTtlMs);
    this.services?.sandboxCache.setTtlMs(this.settings.cacheTtlMs);
    this.services?.templateCache.setTtlMs(this.settings.cacheTtlMs);
    for (const subscriber of [...this._a]) {
      try {
        subscriber(this.settings);
      } catch (error) {
        console.error("[FastViz] settings subscriber failed", error);
      }
    }
    await this.saveData(this.settings);
  }

  private async _d(): Promise<void> {
    const stored: unknown = await this.loadData();
    this.settings = normalizeSettings(stored);
  }

  private _e(): void {
    const services = this.services;
    if (services === null) return;
    this.services = null;
    this._a.clear();
    services.samplingWorker?.dispose();
    services.plotCache.dispose();
    services.plot2dCache.dispose();
    services.sandboxCache.dispose();
    services.templateCache.dispose();
    services.theme.dispose();
    services.sandboxPool.dispose();
    services.contextPool.dispose();
    services.visibility.dispose();
    services.scheduler.dispose();
  }
}
