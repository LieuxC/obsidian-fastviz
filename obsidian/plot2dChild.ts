import { MarkdownRenderChild, Notice, type App, type MarkdownSectionInformation } from "obsidian";
import { parsePlot2D, type YamlParser } from "../src/core/config/plot2dConfig";
import { normalizeSource } from "../src/core/config/normalizeSource";
import { hashString } from "../src/core/hash";
import { automaticPlot2DYRange, samplePlot2D, type Plot2DModel } from "../src/core/runtime/plotModel";
import { ResourceBag } from "../src/core/runtime/resourceBag";
import { createPlotContainer, type PlotContainerElements } from "../src/render/ui/container";
import { exportStaticLayerPng } from "../src/render/ui/exportPng";
import { renderErrorCard, toFastVizError } from "../src/render/ui/errorCard";
import { createParamControls } from "../src/render/ui/paramControls";
import { createToolbar } from "../src/render/ui/toolbar";
import { Plot2DView } from "../src/render/svg/plot2dView";
import type { Services } from "../src/main";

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
      this.model = this.options.services.plot2dCache.take(key) ?? this.createModel(key, sourceHash);
      const spec = this.model.compiled.spec;
      const expressions = spec.curves.map((curve) => curve.type === "function"
        ? `y = ${curve.y}`
        : `x = ${curve.x}, y = ${curve.y}`);
      const elements = createPlotContainer(this.containerEl, {
        kind: "plot",
        height: spec.height,
        title: spec.title,
        ariaLabel: `2D 函数图：${expressions.join("；")}；x ∈ [${spec.x.min}, ${spec.x.max}]`,
      });
      this.container = elements;
      const lineStart = this.options.getSectionInfo()?.lineStart ?? 0;
      this.view = new Plot2DView({
        model: this.model,
        stage: elements.stage,
        staticLayer: elements.staticLayer,
        scheduler: this.options.services.scheduler,
        clipId: `fastviz-clip-${hashString(`${key}::${lineStart}`)}`,
      });
      this.resources.add(() => this.view?.dispose());
      this.resources.add(createToolbar(elements.toolbar, {
        kind: "plot",
        onResetView: () => this.view?.resetView(),
        onExportPng: () => { void this.exportPng(); },
      }));
      if (spec.params.length > 0) {
        this.resources.add(createParamControls(elements.params, {
          params: spec.params,
          values: this.model.paramValues,
          onInput: (values) => this.view?.setParamValues(values),
          onChange: (values) => this.view?.setParamValues(values),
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
    const xView = { ...compiled.spec.x };
    if (__FASTVIZ_DEV__) console.debug(`[FastViz] sample ${key}`);
    const firstData = samplePlot2D(compiled, paramValues, xView, compiled.spec.y);
    const yView = compiled.spec.y === null ? automaticPlot2DYRange(firstData) : { ...compiled.spec.y };
    const data = compiled.spec.y === null
      ? samplePlot2D(compiled, paramValues, xView, yView)
      : firstData;
    return {
      kind: "plot",
      key,
      sourceHash,
      compiled,
      paramValues,
      xView,
      yView,
      initialView: { x: { ...xView }, y: { ...yView } },
      data,
    };
  }

  private async exportPng(): Promise<void> {
    const model = this.model;
    const container = this.container;
    if (model === null || container === null) return;
    try {
      const blob = await exportStaticLayerPng(container.staticLayer);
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
}
