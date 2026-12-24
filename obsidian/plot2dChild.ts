import { MarkdownRenderChild, Notice, stringifyYaml, type App, type MarkdownSectionInformation } from "obsidian";
import { parsePlot2D, type YamlParser } from "../src/core/config/plot2dConfig";
import { normalizeSource } from "../src/core/config/normalizeSource";
import { plot2dToYamlObject } from "../src/core/config/serialize";
import { planPlot2DSave } from "../src/core/config/yamlPatch";
import { validatePlot2DCandidate, type Plot2DAllowedChanges } from "../src/core/config/validateCandidate";
import { buildPlot2DFormulaModel, formatRangeBoundText } from "../src/core/expr/toLatex";
import { hashString } from "../src/core/hash";
import { getUiStrings } from "../src/core/i18n";
import {
  buildPlot2DReadouts,
  resolvePlot2DStyle,
  samplePlot2DInitial,
  type Plot2DModel,
} from "../src/core/runtime/plotModel";
import { ResourceBag } from "../src/core/runtime/resourceBag";
import type { PlotStyle } from "../src/core/types";
import { createPlotContainer, updateReadoutBar, type PlotContainerElements } from "../src/render/ui/container";
import { renderErrorCard, toFastVizError } from "../src/render/ui/errorCard";
import { attachFormulaPopover } from "../src/render/ui/formulaPopover";
import { createParamControls } from "../src/render/ui/paramControls";
import { isPrintContext } from "../src/render/ui/printContext";
import { createToolbar } from "../src/render/ui/toolbar";
import { Plot2DView, type Plot2DLockedTarget } from "../src/render/svg/plot2dView";
import type { Services } from "../src/main";
import {
  buildAnnotatedExportConfig,
  copyStaticPngWithFallback,
  ExportActionLock,
  exportStaticPngToVault,
  ExportTargetCancelledError,
} from "./exportService";
import {
  isPlot2DModelComplete,
  preparePlot2DModelForCache,
  resolveRecoveryIdentity,
  type RecoveryIdentity,
} from "./instanceCache";
import { saveViewToBlock, saveViewWithPreview } from "./saveView";

declare const __FASTVIZ_DEV__: boolean;

export type FastVizChildHostMode = "codeblock" | "embed" | "view" | "preview";

export interface Plot2DChildOptions {
  source: string;
  sourcePath: string;
  app: App;
  getSectionInfo?: () => MarkdownSectionInformation | null;
  parseYaml: YamlParser;
  services: Services;
  hostMode?: FastVizChildHostMode;
  disableSaveToBlock?: boolean;
  onEdit?: () => void;
  stableBlockId?: string;
}

function resolveLocked2D(model: Plot2DModel, t?: Plot2DLockedTarget) {
  const x = t !== undefined ? t.xView : model.xView;
  const y = t !== undefined ? t.yView : model.yView;
  return {
    params: t !== undefined ? t.paramValues : model.paramValues,
    x,
    y,
    styleReset: t !== undefined ? t.styleReset : model.styleReset === true,
    styleOverride: t !== undefined ? t.styleOverride : model.styleOverride,
    xChanged: Math.abs(x.min - model.initialView.x.min) > 1e-9 || Math.abs(x.max - model.initialView.x.max) > 1e-9,
    yChanged: Math.abs(y.min - model.initialView.y.min) > 1e-9 || Math.abs(y.max - model.initialView.y.max) > 1e-9,
  };
}

function defParam(obj: Record<string, number>, key: string, value: number): void {
  Object.defineProperty(obj, key, { value, enumerable: true, configurable: true, writable: true });
}

export function buildPlot2DSaveOverrides(
  model: Plot2DModel,
  lockedTarget?: Plot2DLockedTarget,
): NonNullable<Parameters<typeof plot2dToYamlObject>[1]> {
  const s = resolveLocked2D(model, lockedTarget);
  const paramValues = Object.create(null) as Record<string, number>;
  model.compiled.spec.params.forEach((param, i) => defParam(paramValues, param.name, s.params[i] ?? param.value));
  const overrides: NonNullable<Parameters<typeof plot2dToYamlObject>[1]> = {
    x: s.xChanged ? s.x : undefined,
    y: s.yChanged ? s.y : undefined,
    paramValues,
  };
  if (s.styleReset) overrides.style = null;
  else if (s.styleOverride !== null) overrides.style = s.styleOverride;
  return overrides;
}

export function buildPlot2DAllowedChanges(
  model: Plot2DModel,
  lockedTarget?: Plot2DLockedTarget,
): Plot2DAllowedChanges {
  const s = resolveLocked2D(model, lockedTarget);
  const allowed: Plot2DAllowedChanges = {};
  if (s.xChanged) allowed.x = { ...s.x };
  if (s.yChanged) allowed.y = { ...s.y };
  const changedParams = Object.create(null) as Record<string, number>;
  let hasChangedParam = false;
  model.compiled.spec.params.forEach((param, i) => {
    const current = s.params[i] ?? param.value;
    if (current !== param.value) {
      hasChangedParam = true;
      defParam(changedParams, param.name, current);
    }
  });
  if (hasChangedParam) allowed.paramValues = changedParams;
  if (s.styleReset) allowed.style = null;
  else if (s.styleOverride !== null) allowed.style = s.styleOverride;
  return allowed;
}

let nextPlot2DInstanceSeq = 0;

export class Plot2DChild extends MarkdownRenderChild {
  readonly instanceId: string;
  private _a: RecoveryIdentity | null = null;
  private readonly _b: ResourceBag;
  private readonly _c = new ExportActionLock();
  private _d = false;
  private _e = false;
  private _f = false;
  private _g: Plot2DModel | null = null;
  private _h: Plot2DView | null = null;
  private _i: PlotContainerElements | null = null;

  private readonly _0: Plot2DChildOptions;
  private readonly _2: Services;
  constructor(containerEl: HTMLElement, options: Plot2DChildOptions) {
    super(containerEl);
    this._0 = options;
    this._2 = options.services;
    nextPlot2DInstanceSeq += 1;
    this.instanceId = `plot2d-inst-${nextPlot2DInstanceSeq}`;
    this._b = new ResourceBag(options.services.diagnostics);
  }

  override onload(): void {
    this._2.diagnostics.inc("instances");
    this._d = true;
    try {
      const normalizedSource = normalizeSource(this._0.source);
      const sourceHash = hashString(normalizedSource);
      const sectionInfoFn = this._0.getSectionInfo ?? (() => null);
      const recoveryIdentity = resolveRecoveryIdentity({
        containerEl: this.containerEl,
        sourcePath: this._0.sourcePath,
        source: this._0.source,
        sourceHash,
        sectionInfo: sectionInfoFn(),
        stableBlockId: this._0.stableBlockId,
      });
      this._a = recoveryIdentity;
      const key = recoveryIdentity.scopeKey;
      const cachedModel = this._2.plot2dCache.take(key, recoveryIdentity);
      if (cachedModel !== null) this._2.diagnostics.inc("cacheHits");
      const rect = typeof this.containerEl.getBoundingClientRect === "function"
        ? this.containerEl.getBoundingClientRect()
        : null;
      const vh = this.containerEl.ownerDocument?.defaultView?.innerHeight ?? 900;
      const offscreen = rect === null || !(rect.width > 0 && rect.height > 0) || rect.bottom < -200 || rect.top > vh + 200;
      const canDefer = !isPrintContext(this.containerEl) && this._2.visibility.canObserve(this.containerEl) && offscreen;
      const model = cachedModel !== null
        ? this._j(cachedModel, canDefer)
        : this._l(key, sourceHash, canDefer);
      model.mountGeneration = (model.mountGeneration ?? 0) + 1;
      this._g = model;
      const spec = model.compiled.spec;
      const expressions = spec.curves.map((curve) => {
        if (curve.type === "function") return `y = ${curve.y}`;
        if (curve.type === "polar") return `r = ${curve.r}`;
        if (curve.type === "implicit") {
          return curve.expr.includes("=") ? curve.expr : `${curve.expr} = ${curve.iso ?? 0}`;
        }
        return `x = ${curve.x}, y = ${curve.y}`;
      });

      const extrasSummary = (): string => {
        const parts: string[] = [];
        if (spec.vectorField !== undefined) parts.push("向量场");
        if (spec.riemann !== undefined) parts.push("黎曼和");
        if ((spec.fills?.length ?? 0) > 0) parts.push(`${spec.fills!.length} 区域`);
        if ((spec.vectors?.length ?? 0) > 0) parts.push(`${spec.vectors!.length} 向量`);
        if ((spec.points?.length ?? 0) > 0) parts.push(`${spec.points!.length} 点`);
        return parts.length > 0 ? `2D (${parts.join(" · ")})` : "2D";
      };

      const firstLabel = expressions[0] ?? extrasSummary();
      const subtitle = expressions.length > 1
        ? `${firstLabel.length > 30 ? `${firstLabel.slice(0, 28)}…` : firstLabel} +${expressions.length - 1}`
        : (firstLabel.length > 36 ? `${firstLabel.slice(0, 34)}…` : firstLabel);

      const ariaBody = expressions.length > 0 ? expressions.join("；") : extrasSummary();
      const elements = createPlotContainer(this.containerEl, {
        kind: "plot",
        height: spec.height,
        title: spec.title,
        subtitle,
        ariaLabel: `2D 函数图：${ariaBody}；x ∈ [${formatRangeBoundText(model.xView.min)}, ${formatRangeBoundText(model.xView.max)}]`,
        resources: this._b,
      });
      this._i = elements;

      if (!isPrintContext(this.containerEl)) {
        attachFormulaPopover({
          stage: elements.stage,
          model: buildPlot2DFormulaModel(spec),
          resources: this._b,
          renderMath: this._2.renderMath,
          isMobile: Boolean(this._2.isMobile),
        });
      }

      const defaultStyle = (): PlotStyle => this._2.settings().defaultPlotStyle;
      const lineStart = this._0.getSectionInfo?.()?.lineStart ?? 0;
      const view = new Plot2DView({
        model,
        root: elements.root,
        stage: elements.stage,
        staticLayer: elements.staticLayer,
        legendBar: elements.legendBar,
        hint: elements.hint,
        statusBar: elements.statusBar,
        badge: elements.badge,
        readoutBar: elements.readoutBar,
        scheduler: this._2.scheduler,
        clipId: `fastviz-clip-${hashString(`${key}::${lineStart}::${this.instanceId}`)}`,
        diagnostics: this._2.diagnostics,
        theme: this._2.theme,
        defaultStyle,
        showDiagnosticsBadge: () => this._2.settings().showDiagnosticsBadge,
        isMobile: Boolean(this._2.isMobile),
        visibility: this._2.visibility,
        instanceId: this.instanceId,
        generation: model.mountGeneration,
        materializeModel: () => this._k(model),
      });
      this._h = view;
      this._b.add(() => view.dispose());

      const allowSaveToBlock = this._0.disableSaveToBlock !== true && this._0.getSectionInfo !== undefined;
      const toolbar = createToolbar(elements.toolbar, {
        kind: "plot",
        diagnostics: this._2.diagnostics,
        style: resolvePlot2DStyle(model, defaultStyle()),
        onStyleChange: (style) => view.setStyleOverride(style),
        onEqualizeAspect: () => view.equalizeAspect(),
        onResetView: () => view.resetView(),
        onCopyPng: () => { void this._n(); },
        onExportPng: () => { void this._o(false); },
        onExportAnnotatedPng: () => { void this._o(true); },
        ...(this._0.onEdit !== undefined ? { onEdit: this._0.onEdit } : {}),
        ...(allowSaveToBlock ? { onSaveView: () => { void this._p(); } } : {}),
      });
      this._b.add(toolbar);

      if (spec.params.length > 0 || (spec.paramPresets?.length ?? 0) > 0) {
        const paramControls = createParamControls(elements.params, {
          params: spec.params,
          presets: spec.paramPresets,
          values: [...(model.targetParamValues ?? model.paramValues)],
          diagnostics: this._2.diagnostics,
          scheduler: this._2.scheduler,
          onInput: (values) => view.setParamValues(values, false),
          onChange: (values) => view.setParamValues(values, true),
        });
        this._b.add(paramControls);
        this._b.add(this._2.visibility.observe(elements.stage, (visible) => {
          if (visible) paramControls.resume("auto");
          else paramControls.pause("auto");
        }));
      }

      updateReadoutBar(elements.readoutBar, buildPlot2DReadouts(model));
      if (this._2.diagnostics.isEnabled() && model.presentedQuality === "final") {
        this._2.diagnostics.recordStage("finalFrame", 0, {
          instanceId: this.instanceId,
          generation: model.mountGeneration,
          revision: model.frameRevision,
          quality: "final",
          outcome: "ok",
          work: model.data.length,
        });
      }

      if (this._2.onSettingsChange !== undefined) {
        this._b.add(this._2.onSettingsChange((settings) => {
          toolbar.setStyle(resolvePlot2DStyle(model, settings.defaultPlotStyle));
          view.refreshSettings();
        }));
      }
    } catch (error) {
      this._e = true;
      this._b.dispose();
      renderErrorCard(this.containerEl, toFastVizError(error), this._0.source);
    }
  }

  override onunload(): void {
    if (this._f) return;
    this._f = true;
    this._b.dispose();
    this._h = null;
    const model = this._g;
    if (model !== null) {
      if (!this._e) {
        preparePlot2DModelForCache(model);
        const latestIdentity = resolveRecoveryIdentity({
          containerEl: this.containerEl,
          sourcePath: this._0.sourcePath,
          source: this._0.source,
          sourceHash: model.sourceHash,
          sectionInfo: this._0.getSectionInfo?.() ?? null,
          stableBlockId: this._0.stableBlockId,
        });
        const cacheIdentity = latestIdentity.reliable
          ? latestIdentity
          : (this._a ?? latestIdentity);
        try {
          this._2.plot2dCache.put(cacheIdentity.scopeKey, model, cacheIdentity);
        } catch (error) {
          console.error("[FastViz] failed to cache 2D plot model", error);
        }
      }
    }
    this._a = null;
    if (this._d) {
      this._d = false;
      this._2.diagnostics.dec("instances");
    }
    this._g = null;
    this._i = null;
  }

  private _j(model: Plot2DModel, deferSampling = false): Plot2DModel {
    if (isPlot2DModelComplete(model)) {
      model.targetParamValues = [...model.paramValues];
      model.targetRevision = 0;
      model.frameRevision = 0;
      model.presentedQuality = "final";
      model.needsRecompute = false;
      return model;
    }
    if (deferSampling) {
      model.data = [];
      model.vectorsData = [];
      model.pointsData = [];
      model.fillsData = [];
      model.riemannData = null;
      model.vectorFieldData = null;
      model.targetRevision = 0;
      model.frameRevision = 0;
      model.presentedQuality = "preview";
      model.needsRecompute = true;
      return model;
    }
    return this._k(model);
  }

  private _k(model: Plot2DModel): Plot2DModel {
    const diag = this._2.diagnostics;
    const trace = diag.isEnabled();
    const tSample = trace ? diag.now() : 0;
    const targetParams = [...(model.targetParamValues ?? model.paramValues)];
    const sampled = samplePlot2DInitial(model.compiled, targetParams, {
      xView: model.xView,
      yView: model.compiled.spec.y !== null ? model.yView : null,
      userSeeds: model.userSeeds,
    });
    if (trace) {
      diag.recordStage("sample", diag.now() - tSample, {
        instanceId: this.instanceId,
        generation: model.mountGeneration,
        quality: "final",
        outcome: "ok",
        work: sampled.stats.curveSamples + sampled.stats.fillSamples,
      });
    }

    model.paramValues = [...targetParams];
    model.targetParamValues = [...targetParams];
    model.xView = sampled.xView;
    model.yView = sampled.yView;
    model.initialView = { x: { ...sampled.xView }, y: { ...sampled.yView } };
    model.data = sampled.data;
    model.vectorsData = sampled.vectorsData;
    model.pointsData = sampled.pointsData;
    model.fillsData = sampled.fillsData;
    model.riemannData = sampled.riemannData;
    model.vectorFieldData = sampled.vectorFieldData;
    model.targetRevision = 0;
    model.frameRevision = 0;
    model.presentedQuality = "final";
    model.needsRecompute = false;
    return model;
  }

  private _l(key: string, sourceHash: string, deferSampling = false): Plot2DModel {
    const diag = this._2.diagnostics;
    const trace = diag.isEnabled();
    const tParse = trace ? diag.now() : 0;
    const compiled = parsePlot2D(this._0.source, this._0.parseYaml);
    if (trace) {
      diag.recordStage("parse", diag.now() - tParse, { instanceId: this.instanceId, outcome: "ok", work: compiled.curves.length });
    }
    const paramValues = compiled.spec.params.map((param) => param.value);
    const xView = { ...compiled.spec.x };
    const yView = compiled.spec.y !== null ? { ...compiled.spec.y } : { min: -1, max: 1 };
    const model: Plot2DModel = {
      kind: "plot",
      key,
      sourceHash,
      compiled,
      paramValues,
      targetParamValues: [...paramValues],
      mountGeneration: 0,
      targetRevision: 0,
      frameRevision: 0,
      presentedQuality: deferSampling ? "preview" : "final",
      needsRecompute: deferSampling,
      styleOverride: null,
      styleReset: false,
      hiddenCurves: new Set<number>(),
      xView,
      yView,
      initialView: { x: { ...xView }, y: { ...yView } },
      data: [],
      vectorsData: [],
      pointsData: [],
      fillsData: [],
      riemannData: null,
      vectorFieldData: null,
      userSeeds: [],
    };
    if (deferSampling) return model;
    if (__FASTVIZ_DEV__) console.debug(`[FastViz] sample ${key}`);
    return this._k(model);
  }

  private _m(model: Plot2DModel): Plot2DLockedTarget {
    if (this._h === null || this._f) {
      throw new ExportTargetCancelledError("unloaded");
    }
    const target = this._h.captureLockedTarget();
    if (!this._h.flushLockedTarget(target)) {
      throw new ExportTargetCancelledError("superseded");
    }
    if (this._f || this._g !== model) {
      throw new ExportTargetCancelledError("unloaded");
    }
    return target;
  }

  private async _n(): Promise<void> {
    const model = this._g;
    const container = this._i;
    if (model === null || container === null || this._f) return;
    await this._c.run(async () => {
      try {
        this._m(model);
      } catch (error) {
        if (error instanceof ExportTargetCancelledError) {
          if (error.reason !== "unloaded") new Notice(error.message);
          return;
        }
        throw error;
      }
      await copyStaticPngWithFallback({
        app: this._0.app,
        sourcePath: this._0.sourcePath,
        sourceHash: model.sourceHash,
        layer: container.staticLayer,
        backgroundColor: this._2.theme.current.backgroundColor,
        shouldAbort: () => this._f || this._g !== model,
        isMobile: this._2.isMobile,
        logLabel: "2D PNG",
      });
    }, { root: container.root, toolbar: container.toolbar });
  }

  private async _o(annotated = false): Promise<void> {
    const model = this._g;
    const container = this._i;
    if (model === null || container === null || this._f) return;
    await this._c.run(async () => {
      try {
        this._m(model);
      } catch (error) {
        if (error instanceof ExportTargetCancelledError) {
          if (error.reason !== "unloaded") new Notice(error.message);
          return;
        }
        throw error;
      }
      const theme = this._2.theme.current;
      await exportStaticPngToVault({
        app: this._0.app,
        sourcePath: this._0.sourcePath,
        sourceHash: model.sourceHash,
        layer: container.staticLayer,
        backgroundColor: theme.backgroundColor,
        annotated: annotated ? buildAnnotatedExportConfig(container.root, theme) : undefined,
        shouldAbort: () => this._f || this._g !== model,
        logLabel: "2D PNG",
      });
    }, { root: container.root, toolbar: container.toolbar });
  }

  private async _p(): Promise<void> {
    const model = this._g;
    const container = this._i;
    const getSectionInfo = this._0.getSectionInfo;
    if (model === null || this._f || this._0.disableSaveToBlock === true || getSectionInfo === undefined) return;
    await this._c.run(async () => {
      let target: Plot2DLockedTarget;
      try {
        target = this._m(model);
      } catch (error) {
        if (error instanceof ExportTargetCancelledError) {
          if (error.reason !== "unloaded") new Notice(error.message);
          return;
        }
        throw error;
      }
      const overrides = buildPlot2DSaveOverrides(model, target);
      const allowedChanges = buildPlot2DAllowedChanges(model, target);
      let fullCandidate: string;
      try {
        fullCandidate = stringifyYaml(plot2dToYamlObject(model.compiled.spec, overrides)).trimEnd();
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        new Notice(getUiStrings().notices.saveFailed(message));
        return;
      }
      const plan = planPlot2DSave(this._0.source, allowedChanges, fullCandidate, this._0.parseYaml);
      if (plan.mode === "invalid") {
        new Notice(getUiStrings().notices.saveFailed(plan.validation?.summary ?? "候选配置复验失败"));
        return;
      }
      const validateCandidate = (candidate: string) => validatePlot2DCandidate(
        this._0.source,
        candidate,
        this._0.parseYaml,
        allowedChanges,
      );
      if (plan.mode === "needs-preview") {
        await saveViewWithPreview(
          this._0.app,
          this._0.sourcePath,
          getSectionInfo,
          this._0.source,
          plan.candidateBody,
          "plot",
          {
            reasonText: plan.reasonText,
            isL1ToL2: plan.reason === "l1-to-l2",
            validateCandidate,
          },
        );
        return;
      }
      await saveViewToBlock(
        this._0.app,
        this._0.sourcePath,
        getSectionInfo,
        this._0.source,
        plan.candidateBody,
        "plot",
        { validateCandidate },
      );
    }, { root: container?.root, toolbar: container?.toolbar });
  }
}
