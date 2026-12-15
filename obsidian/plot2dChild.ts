import { MarkdownRenderChild, Notice, stringifyYaml, type App, type MarkdownSectionInformation } from "obsidian";
import { parsePlot2D, type YamlParser } from "../src/core/config/plot2dConfig";
import { normalizeSource } from "../src/core/config/normalizeSource";
import { plot2dToYamlObject } from "../src/core/config/serialize";
import { hashString } from "../src/core/hash";
import {
  automaticPlot2DXRange,
  automaticPlot2DYRange,
  evaluateReadouts,
  resolvePlot2DStyle,
  samplePlot2D,
  samplePlot2DExtras,
  type Plot2DModel,
} from "../src/core/runtime/plotModel";
import { ResourceBag } from "../src/core/runtime/resourceBag";
import type { PlotStyle } from "../src/core/types";
import { createPlotContainer, updateReadoutBar, type PlotContainerElements } from "../src/render/ui/container";
import { exportStaticLayerPng } from "../src/render/ui/exportPng";
import { renderErrorCard, toFastVizError } from "../src/render/ui/errorCard";
import { createParamControls } from "../src/render/ui/paramControls";
import { createToolbar } from "../src/render/ui/toolbar";
import { Plot2DView } from "../src/render/svg/plot2dView";
import type { Services } from "../src/main";
import { saveViewToBlock } from "./saveView";

declare const __FASTVIZ_DEV__: boolean;

export interface Plot2DChildOptions {
  source: string;
  sourcePath: string;
  app: App;
  getSectionInfo: () => MarkdownSectionInformation | null;
  parseYaml: YamlParser;
  services: Services;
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
      const expressions = spec.curves.map((curve) => curve.type === "function"
        ? `y = ${curve.y}`
        : `x = ${curve.x}, y = ${curve.y}`);

      const extrasSummary = (): string => {
        const parts: string[] = [];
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
        scheduler: this.options.services.scheduler,
        clipId: `fastviz-clip-${hashString(`${key}::${lineStart}`)}`,
        diagnostics: this.options.services.diagnostics,
        theme: this.options.services.theme,
        defaultStyle,
        showDiagnosticsBadge: () => this.options.services.settings().showDiagnosticsBadge,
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
        onExportPng: () => { void this.exportPng(); },
        onSaveView: () => { void this.saveView(); },
      });
      this.resources.add(toolbar);

      if (spec.params.length > 0 || (spec.paramPresets?.length ?? 0) > 0) {
        const applyParams = (values: number[]): void => {
          view.setParamValues(values);
          updateReadoutBar(elements.readoutBar, evaluateReadouts(model.compiled.readout, model.paramValues));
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

      updateReadoutBar(elements.readoutBar, evaluateReadouts(model.compiled.readout, model.paramValues));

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
    const allParametricOrNoCurves = compiled.spec.curves.length === 0
      || compiled.spec.curves.every((curve) => curve.type === "parametric");
    const autoFitX = compiled.spec.xExplicit !== true && allParametricOrNoCurves;
    let xView = { ...compiled.spec.x };
    if (__FASTVIZ_DEV__) console.debug(`[FastViz] sample ${key}`);
    const firstData = samplePlot2D(compiled, paramValues, xView, compiled.spec.y);
    if (autoFitX) {
      xView = automaticPlot2DXRange(firstData, extras.vectors, extras.points);
    }
    const yView = compiled.spec.y === null
      ? automaticPlot2DYRange(firstData, extras.vectors, extras.points)
      : { ...compiled.spec.y };
    const data = (compiled.spec.y === null || autoFitX)
      ? samplePlot2D(compiled, paramValues, xView, yView)
      : firstData;
    return {
      kind: "plot",
      key,
      sourceHash,
      compiled,
      paramValues,
      styleOverride: null,
      hiddenCurves: new Set<number>(),
      xView,
      yView,
      initialView: { x: { ...xView }, y: { ...yView } },
      data,
      vectorsData: extras.vectors,
      pointsData: extras.points,
    };
  }

  private async exportPng(): Promise<void> {
    const model = this.model;
    const container = this.container;
    if (model === null || container === null) return;
    try {
      const blob = await exportStaticLayerPng(
        container.staticLayer,
        this.options.services.theme.current.backgroundColor,
      );
      const noteName = this.options.sourcePath.split("/").pop()?.replace(/\.md$/i, "") || "note";
      const filename = `${noteName}-fastviz-${model.sourceHash.slice(0, 8)}.png`;
      const path = await this.options.app.fileManager.getAvailablePathForAttachment(filename, this.options.sourcePath);
      await this.options.app.vault.createBinary(path, await blob.arrayBuffer());
      new Notice(`PNG 已导出：${path}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error("[FastViz] 2D PNG export failed", error);
      new Notice(`PNG 导出失败：${message}`);
    }
  }

  private async saveView(): Promise<void> {
    const model = this.model;
    if (model === null) return;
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
    const newBody = stringifyYaml(plot2dToYamlObject(model.compiled.spec, {
      x: xChanged ? model.xView : undefined,
      y: yChanged ? model.yView : undefined,
      paramValues,
      style: model.styleOverride ?? model.compiled.spec.style ?? null,
    })).trimEnd();
    await saveViewToBlock(
      this.options.app,
      this.options.sourcePath,
      this.options.getSectionInfo,
      this.options.source,
      newBody,
      "plot",
    );
  }
}
