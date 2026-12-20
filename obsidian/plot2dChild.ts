import { MarkdownRenderChild, Notice, stringifyYaml, type App, type MarkdownSectionInformation } from "obsidian";
import { parsePlot2D, type YamlParser } from "../src/core/config/plot2dConfig";
import { normalizeSource } from "../src/core/config/normalizeSource";
import { plot2dToYamlObject } from "../src/core/config/serialize";
import { planPlot2DSave } from "../src/core/config/yamlPatch";
import { validatePlot2DCandidate, type Plot2DAllowedChanges } from "../src/core/config/validateCandidate";
import { hashString } from "../src/core/hash";
import { getUiStrings } from "../src/core/i18n";
import {
  automaticPlot2DXRange,
  automaticPlot2DYRange,
  buildPlot2DReadouts,
  resolvePlot2DStyle,
  samplePlot2D,
  samplePlot2DExtras,
  samplePlot2DFills,
  samplePlot2DRiemann,
  samplePlot2DVectorField,
  type Plot2DModel,
} from "../src/core/runtime/plotModel";
import { ResourceBag } from "../src/core/runtime/resourceBag";
import type { PlotStyle } from "../src/core/types";
import { createPlotContainer, updateReadoutBar, type PlotContainerElements } from "../src/render/ui/container";
import { renderErrorCard, toFastVizError } from "../src/render/ui/errorCard";
import { createParamControls } from "../src/render/ui/paramControls";
import { createToolbar } from "../src/render/ui/toolbar";
import { Plot2DView } from "../src/render/svg/plot2dView";
import type { Services } from "../src/main";
import { copyStaticPngWithFallback, exportStaticPngToVault } from "./exportService";
import { saveViewToBlock, saveViewWithPreview } from "./saveView";

declare const __FASTVIZ_DEV__: boolean;

export interface Plot2DChildOptions {
  source: string;
  sourcePath: string;
  app: App;
  getSectionInfo: () => MarkdownSectionInformation | null;
  parseYaml: YamlParser;
  services: Services;
}

export function buildPlot2DSaveOverrides(model: Plot2DModel): NonNullable<Parameters<typeof plot2dToYamlObject>[1]> {
  const paramValues: Record<string, number> = Object.create(null) as Record<string, number>;
  model.compiled.spec.params.forEach((param, index) => {
    Object.defineProperty(paramValues, param.name, {
      value: model.paramValues[index] ?? param.value,
      enumerable: true,
      configurable: true,
      writable: true,
    });
  });
  const xChanged = Math.abs(model.xView.min - model.initialView.x.min) > 1e-9
    || Math.abs(model.xView.max - model.initialView.x.max) > 1e-9;
  const yChanged = Math.abs(model.yView.min - model.initialView.y.min) > 1e-9
    || Math.abs(model.yView.max - model.initialView.y.max) > 1e-9;
  const overrides: NonNullable<Parameters<typeof plot2dToYamlObject>[1]> = {
    x: xChanged ? model.xView : undefined,
    y: yChanged ? model.yView : undefined,
    paramValues,
  };
  if (model.styleReset === true) {
    overrides.style = null;
  } else if (model.styleOverride !== null) {
    overrides.style = model.styleOverride;
  }
  return overrides;
}

export function buildPlot2DAllowedChanges(model: Plot2DModel): Plot2DAllowedChanges {
  const spec = model.compiled.spec;
  const allowed: Plot2DAllowedChanges = {};

  const xChanged = Math.abs(model.xView.min - model.initialView.x.min) > 1e-9
    || Math.abs(model.xView.max - model.initialView.x.max) > 1e-9;
  const yChanged = Math.abs(model.yView.min - model.initialView.y.min) > 1e-9
    || Math.abs(model.yView.max - model.initialView.y.max) > 1e-9;
  if (xChanged) allowed.x = { ...model.xView };
  if (yChanged) allowed.y = { ...model.yView };

  const changedParams: Record<string, number> = Object.create(null) as Record<string, number>;
  let hasChangedParam = false;
  spec.params.forEach((param, index) => {
    const current = model.paramValues[index] ?? param.value;
    if (current !== param.value) {
      hasChangedParam = true;
      Object.defineProperty(changedParams, param.name, {
        value: current,
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }
  });
  if (hasChangedParam) allowed.paramValues = changedParams;

  if (model.styleReset === true) {
    allowed.style = null;
  } else if (model.styleOverride !== null) {
    allowed.style = model.styleOverride;
  }

  return allowed;
}

export class Plot2DChild extends MarkdownRenderChild {
  private readonly resources: ResourceBag;
  private counted = false;
  private failed = false;
  private model: Plot2DModel | null = null;
  private view: Plot2DView | null = null;
  private container: PlotContainerElements | null = null;

  constructor(containerEl: HTMLElement, private readonly options: Plot2DChildOptions) {
    super(containerEl);
    this.resources = new ResourceBag(options.services.diagnostics);
  }

  override onload(): void {
    this.options.services.diagnostics.inc("instances");
    this.counted = true;
    try {
      const normalizedSource = normalizeSource(this.options.source);
      const sourceHash = hashString(normalizedSource);
      const key = `${this.options.sourcePath}::${sourceHash}`;
      const model = this.options.services.plot2dCache.take(key) ?? this.createModel(key, sourceHash);
      this.model = model;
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
        ariaLabel: `2D 函数图：${ariaBody}；x ∈ [${model.xView.min}, ${model.xView.max}]`,
      });
      this.container = elements;

      const defaultStyle = (): PlotStyle => this.options.services.settings().defaultPlotStyle;
      const lineStart = this.options.getSectionInfo()?.lineStart ?? 0;
      const view = new Plot2DView({
        model,
        root: elements.root,
        stage: elements.stage,
        staticLayer: elements.staticLayer,
        badge: elements.badge,
        readoutBar: elements.readoutBar,
        scheduler: this.options.services.scheduler,
        clipId: `fastviz-clip-${hashString(`${key}::${lineStart}`)}`,
        diagnostics: this.options.services.diagnostics,
        theme: this.options.services.theme,
        defaultStyle,
        showDiagnosticsBadge: () => this.options.services.settings().showDiagnosticsBadge,
        isMobile: Boolean(this.options.services.isMobile),
        visibility: this.options.services.visibility,
      });
      this.view = view;
      this.resources.add(() => view.dispose());

      const toolbar = createToolbar(elements.toolbar, {
        kind: "plot",
        diagnostics: this.options.services.diagnostics,
        style: resolvePlot2DStyle(model, defaultStyle()),
        onStyleChange: (style) => view.setStyleOverride(style),
        onEqualizeAspect: () => view.equalizeAspect(),
        onResetView: () => view.resetView(),
        onCopyPng: () => { void this.copyPng(); },
        onExportPng: () => { void this.exportPng(); },
        onSaveView: () => { void this.saveView(); },
      });
      this.resources.add(toolbar);

      if (spec.params.length > 0 || (spec.paramPresets?.length ?? 0) > 0) {
        const applyParams = (values: number[]): void => {
          view.setParamValues(values);
          updateReadoutBar(elements.readoutBar, buildPlot2DReadouts(model));
        };
        this.resources.add(createParamControls(elements.params, {
          params: spec.params,
          presets: spec.paramPresets,
          values: model.paramValues,
          diagnostics: this.options.services.diagnostics,
          scheduler: this.options.services.scheduler,
          onInput: applyParams,
          onChange: applyParams,
        }));
      }

      updateReadoutBar(elements.readoutBar, buildPlot2DReadouts(model));

      if (this.options.services.onSettingsChange !== undefined) {
        this.resources.add(this.options.services.onSettingsChange((settings) => {
          toolbar.setStyle(resolvePlot2DStyle(model, settings.defaultPlotStyle));
          view.refreshSettings();
        }));
      }
    } catch (error) {
      this.failed = true;
      this.resources.dispose();
      renderErrorCard(this.containerEl, toFastVizError(error), this.options.source);
    }
  }

  override onunload(): void {
    this.resources.dispose();
    this.view = null;
    const model = this.model;
    if (model !== null) {
      if (!this.failed) {
        try {
          this.options.services.plot2dCache.put(model.key, model);
        } catch (error) {
          console.error("[FastViz] failed to cache 2D plot model", error);
        }
      }
    }
    if (this.counted) {
      this.counted = false;
      this.options.services.diagnostics.dec("instances");
    }
    this.model = null;
    this.container = null;
  }

  private createModel(key: string, sourceHash: string): Plot2DModel {
    const compiled = parsePlot2D(this.options.source, this.options.parseYaml);
    const paramValues = compiled.spec.params.map((param) => param.value);
    const extras = samplePlot2DExtras(compiled, paramValues);
    const riemannData = samplePlot2DRiemann(compiled, paramValues);

    const hasFunctions = compiled.spec.curves.some((curve) => curve.type === "function");
    const hasVectorField = compiled.vectorField !== null;
    const allPolar = compiled.spec.curves.length > 0
      && compiled.spec.curves.every((curve) => curve.type === "polar");
    const autoFitX = compiled.spec.xExplicit !== true
      && !hasFunctions
      && !hasVectorField
      && (compiled.spec.curves.length > 0
        || (compiled.spec.vectors?.length ?? 0) > 0
        || (compiled.spec.points?.length ?? 0) > 0
        || riemannData !== null);

    let xView = { ...compiled.spec.x };
    if (__FASTVIZ_DEV__) console.debug(`[FastViz] sample ${key}`);
    const firstData = samplePlot2D(compiled, paramValues, xView, compiled.spec.y);
    if (autoFitX) {
      const hasFiniteGeometry = firstData.some((c) => c.yFinite !== null)
        || extras.vectors.some((v) => v.valid)
        || extras.points.some((p) => p.valid)
        || (riemannData !== null && Number.isFinite(riemannData.domain.min));
      if (hasFiniteGeometry) {
        xView = automaticPlot2DXRange(firstData, extras.vectors, extras.points, riemannData);
      }
    }

    const firstFills = samplePlot2DFills(compiled, paramValues, xView);
    let yView = compiled.spec.y !== null
      ? { ...compiled.spec.y }
      : (hasVectorField
        && compiled.spec.curves.length === 0
        && extras.vectors.length === 0
        && extras.points.length === 0
        && firstFills.length === 0
        && riemannData === null)
        ? { ...xView }
        : automaticPlot2DYRange(firstData, extras.vectors, extras.points, firstFills, riemannData);

    // Polar grid / polar-only scenes auto-fit a 1:1 square range when x & yRange are omitted.
    if (compiled.spec.xExplicit !== true && compiled.spec.y === null && (compiled.spec.polarGrid === true || allPolar)) {
      const cx = (xView.min + xView.max) * 0.5;
      const cy = (yView.min + yView.max) * 0.5;
      const halfSpan = Math.max(xView.max - xView.min, yView.max - yView.min) * 0.5;
      if (Number.isFinite(halfSpan) && halfSpan > 0) {
        xView = { min: cx - halfSpan, max: cx + halfSpan };
        yView = { min: cy - halfSpan, max: cy + halfSpan };
      }
    }

    const needResampleCurves = compiled.spec.y === null || autoFitX;
    const data = needResampleCurves
      ? samplePlot2D(compiled, paramValues, xView, yView)
      : firstData;
    const fillsData = needResampleCurves
      ? samplePlot2DFills(compiled, paramValues, xView)
      : firstFills;
    const userSeeds: Array<[number, number]> = [];
    const vectorFieldData = samplePlot2DVectorField(compiled, paramValues, xView, yView, userSeeds);

    return {
      kind: "plot",
      key,
      sourceHash,
      compiled,
      paramValues,
      styleOverride: null,
      styleReset: false,
      hiddenCurves: new Set<number>(),
      xView,
      yView,
      initialView: { x: { ...xView }, y: { ...yView } },
      data,
      vectorsData: extras.vectors,
      pointsData: extras.points,
      fillsData,
      riemannData,
      vectorFieldData,
      userSeeds,
    };
  }

  private async copyPng(): Promise<void> {
    const model = this.model;
    const container = this.container;
    if (model === null || container === null) return;
    await copyStaticPngWithFallback({
      app: this.options.app,
      sourcePath: this.options.sourcePath,
      sourceHash: model.sourceHash,
      layer: container.staticLayer,
      backgroundColor: this.options.services.theme.current.backgroundColor,
      isMobile: this.options.services.isMobile,
      logLabel: "2D PNG",
    });
  }

  private async exportPng(): Promise<void> {
    const model = this.model;
    const container = this.container;
    if (model === null || container === null) return;
    await exportStaticPngToVault({
      app: this.options.app,
      sourcePath: this.options.sourcePath,
      sourceHash: model.sourceHash,
      layer: container.staticLayer,
      backgroundColor: this.options.services.theme.current.backgroundColor,
      logLabel: "2D PNG",
    });
  }

  private async saveView(): Promise<void> {
    const model = this.model;
    if (model === null) return;
    const overrides = buildPlot2DSaveOverrides(model);
    const allowedChanges = buildPlot2DAllowedChanges(model);
    let fullCandidate: string;
    try {
      fullCandidate = stringifyYaml(plot2dToYamlObject(model.compiled.spec, overrides)).trimEnd();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      new Notice(getUiStrings().notices.saveFailed(message));
      return;
    }
    const plan = planPlot2DSave(this.options.source, allowedChanges, fullCandidate, this.options.parseYaml);
    if (plan.mode === "invalid") {
      new Notice(getUiStrings().notices.saveFailed(plan.validation?.summary ?? "候选配置复验失败"));
      return;
    }
    if (plan.mode === "needs-preview") {
      await saveViewWithPreview(
        this.options.app,
        this.options.sourcePath,
        this.options.getSectionInfo,
        this.options.source,
        plan.candidateBody,
        "plot",
        {
          reasonText: plan.reasonText,
          isL1ToL2: plan.reason === "l1-to-l2",
          validateCandidate: (candidate) => validatePlot2DCandidate(
            this.options.source,
            candidate,
            this.options.parseYaml,
            allowedChanges,
          ),
        },
      );
      return;
    }
    await saveViewToBlock(
      this.options.app,
      this.options.sourcePath,
      this.options.getSectionInfo,
      this.options.source,
      plan.candidateBody,
      "plot",
      {
        validateCandidate: (candidate) => validatePlot2DCandidate(
          this.options.source,
          candidate,
          this.options.parseYaml,
          allowedChanges,
        ),
      },
    );
  }
}
