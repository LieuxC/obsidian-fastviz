import { MarkdownRenderChild, Notice, stringifyYaml, type App, type MarkdownSectionInformation } from "obsidian";
import { FastVizError } from "../src/core/errors";
import { hashString } from "../src/core/hash";
import type { YamlParser } from "../src/core/config/plot3dConfig";
import { parsePlot3D } from "../src/core/config/plot3dConfig";
import {
  clearLiveSnapshot,
  computeStablePlot3DZRange,
  resolvePlot3DColormap,
  resolvePlot3DStyle,
  samplePlot3D,
  samplePlot3DExtras,
  type Plot3DModel,
} from "../src/core/runtime/plotModel";
import type { PlotStyle } from "../src/core/types";
import type { Services } from "../src/main";
import { paintSurfaces } from "../src/render/software/surfacePainter";
import { createPlotContainer, type PlotContainerElements } from "../src/render/ui/container";
import { exportStaticLayerPng } from "../src/render/ui/exportPng";
import { renderErrorCard, toFastVizError } from "../src/render/ui/errorCard";
import { createParamControls } from "../src/render/ui/paramControls";
import { isPrintContext } from "../src/render/ui/printContext";
import { createToolbar } from "../src/render/ui/toolbar";
import { plot3dToYamlObject } from "../src/core/config/serialize";
import { saveViewToBlock } from "./saveView";
import { ResourceBag } from "../src/core/runtime/resourceBag";
import { normalizeSource } from "./instanceCache";
import { Plot3DController } from "../src/render/three/plot3dView";

declare const __FASTVIZ_DEV__: boolean;

export interface PlotChildOptions {
  source: string;
  sourcePath: string;
  app: App;
  getSectionInfo: () => MarkdownSectionInformation | null;
  parseYaml: YamlParser;
  services: Services;
}

export class PlotChild extends MarkdownRenderChild {
  private readonly resources: ResourceBag;
  private counted = false;
  private failed = false;
  private container: PlotContainerElements | null = null;
  private model: Plot3DModel | null = null;
  private controller: Plot3DController | null = null;
  private canvasContext: CanvasRenderingContext2D | null = null;
  private snapshotElement: HTMLImageElement | null = null;

  constructor(containerEl: HTMLElement, private readonly options: PlotChildOptions) {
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
      const model = this.options.services.plotCache.take(key) ?? this.createModel(key, sourceHash);
      this.model = model;
      const spec = model.compiled.spec;

      const elements = createPlotContainer(this.containerEl, {
        kind: "plot3d",
        height: spec.height,
        title: spec.title,
        subtitle: this.formulaSummary(spec),
        ariaLabel: this.ariaLabel(spec),
      });
      this.container = elements;

      const defaultStyle = (): PlotStyle => this.options.services.settings().defaultPlotStyle;
      elements.root.dataset.plotStyle = resolvePlot3DStyle(model, defaultStyle());
      this.drawStatic(this.options.services.theme.current);

      const unsubscribeTheme = this.options.services.theme.subscribe((theme) => this.drawStatic(theme));
      this.resources.add(unsubscribeTheme);

      const toolbar = createToolbar(elements.toolbar, {
        kind: "plot3d",
        diagnostics: this.options.services.diagnostics,
        style: resolvePlot3DStyle(model, defaultStyle()),
        wireframe: model.wireframe,
        onStyleChange: (style) => {
          if (this.controller !== null) {
            this.controller.setStyleOverride(style);
          } else {
            model.styleOverride = style;
            clearLiveSnapshot(model);
            elements.root.dataset.plotStyle = style;
            this.drawStatic(this.options.services.theme.current);
          }
        },
        onToggleWireframe: (enabled) => {
          if (this.controller !== null) {
            this.controller.setWireframe(enabled);
          } else {
            model.wireframe = enabled;
            clearLiveSnapshot(model);
            this.drawStatic(this.options.services.theme.current);
          }
        },
        onResetView: () => {
          if (this.controller !== null) {
            this.controller.resetView();
          } else {
            model.view = { ...spec.view };
            clearLiveSnapshot(model);
            this.drawStatic(this.options.services.theme.current);
          }
        },
        onExportPng: () => { void this.exportPng(); },
        onSaveView: () => { void this.saveView(); },
      });
      this.resources.add(toolbar);

      if (spec.params.length > 0) {
        this.resources.add(createParamControls(elements.params, {
          params: spec.params,
          values: model.paramValues,
          diagnostics: this.options.services.diagnostics,
          scheduler: this.options.services.scheduler,
          onInput: (values) => this.applyParameters(values, false),
          onChange: (values) => this.applyParameters(values, true),
        }));
      }

      if (!isPrintContext(this.containerEl)) {
        this.controller = new Plot3DController({
          model,
          elements,
          services: this.options.services,
          drawStatic: (theme) => this.drawStatic(theme),
        });
      }

      if (this.options.services.onSettingsChange !== undefined) {
        this.resources.add(this.options.services.onSettingsChange((settings) => {
          toolbar.setStyle(resolvePlot3DStyle(model, settings.defaultPlotStyle));
          if (this.controller !== null) {
            this.controller.refreshSettings();
          } else {
            elements.root.dataset.plotStyle = resolvePlot3DStyle(model, settings.defaultPlotStyle);
            this.drawStatic(this.options.services.theme.current);
          }
        }));
      }
    } catch (error) {
      this.failed = true;
      if (this.model !== null) clearLiveSnapshot(this.model);
      this.resources.dispose();
      renderErrorCard(this.containerEl, toFastVizError(error), this.options.source);
    }
  }

  override onunload(): void {
    this.controller?.dispose();
    this.controller = null;
    this.resources.dispose();
    const model = this.model;
    if (model !== null) {
      if (this.failed) {
        clearLiveSnapshot(model);
      } else {
        try {
          this.options.services.plotCache.put(model.key, model);
        } catch (error) {
          clearLiveSnapshot(model);
          console.error("[FastViz] failed to cache plot model", error);
        }
      }
    }
    if (this.counted) {
      this.counted = false;
      this.options.services.diagnostics.dec("instances");
    }
    this.container = null;
    this.canvasContext = null;
    this.snapshotElement = null;
    this.model = null;
  }

  private applyParameters(values: number[], fullResolution: boolean): void {
    if (this.controller !== null) {
      this.controller.queueParameterUpdate(values, fullResolution);
      return;
    }
    const model = this.model;
    if (model === null) return;
    const spec = model.compiled.spec;
    model.paramValues = values.map((value, index) => {
      const param = spec.params[index];
      return param === undefined ? value : Math.min(param.max, Math.max(param.min, value));
    });
    clearLiveSnapshot(model);
    const resolution = fullResolution ? spec.resolution : Math.max(20, Math.floor(spec.resolution / 2));
    model.data = samplePlot3D(model.compiled, model.paramValues, resolution, model.baseZRange);
    const extras = samplePlot3DExtras(model.compiled, model.paramValues);
    model.curvesData = extras.curves;
    model.pointsData = extras.points;
    model.dataResolution = resolution;
    this.drawStatic(this.options.services.theme.current);
  }

  private drawStatic(theme: import("../src/core/types").ThemeInfo): void {
    if (this.failed || this.container === null || this.model === null) return;
    const defaultStyle = this.options.services.settings().defaultPlotStyle;
    const activeStyle = resolvePlot3DStyle(this.model, defaultStyle);
    const activeColormap = resolvePlot3DColormap(this.model, defaultStyle);
    const snapshot = this.model.liveSnapshot;

    if (snapshot !== null && snapshot.mode === theme.mode && snapshot.style === activeStyle) {
      if (this.snapshotElement === null) {
        const image = this.container.root.ownerDocument.createElement("img");
        image.className = "fastviz-snapshot";
        image.setAttribute("role", "img");
        image.setAttribute("aria-label", this.container.stage.getAttribute("aria-label") ?? "3D 曲面图");
        image.src = snapshot.url;
        this.container.staticLayer.replaceChildren(image);
        this.snapshotElement = image;
        this.canvasContext = null;
      } else if (this.snapshotElement.src !== snapshot.url) {
        this.snapshotElement.src = snapshot.url;
      }
      return;
    }
    if (snapshot !== null) clearLiveSnapshot(this.model);

    if (this.canvasContext === null) {
      const canvas = this.container.root.ownerDocument.createElement("canvas");
      canvas.className = "fastviz-canvas";
      canvas.setAttribute("role", "img");
      canvas.setAttribute("aria-label", this.container.stage.getAttribute("aria-label") ?? "3D 曲面图");
      this.container.staticLayer.replaceChildren(canvas);
      const context = canvas.getContext("2d");
      if (context === null) throw new FastVizError("INTERNAL", "无法创建 Canvas 2D 渲染上下文。");
      this.canvasContext = context;
      this.snapshotElement = null;
    }

    const spec = this.model.compiled.spec;
    const width = this.container.stage.clientWidth || this.container.root.clientWidth || 640;
    const zRange = this.model.data[0]?.zRange ?? this.model.baseZRange ?? spec.z ?? { min: -1, max: 1 };
    paintSurfaces(
      this.canvasContext,
      width,
      spec.height,
      this.model.data,
      zRange,
      this.model.view,
      theme,
      activeColormap,
      this.model.wireframe,
      activeStyle,
      {
        spec,
        hiddenSurfaces: this.model.hiddenSurfaces,
        curvesData: this.model.curvesData,
        pointsData: this.model.pointsData,
      },
    );
  }

  private createModel(key: string, sourceHash: string): Plot3DModel {
    const compiled = parsePlot3D(this.options.source, this.options.parseYaml);
    const spec = compiled.spec;
    const paramValues = spec.params.map((param) => param.value);
    const baseZRange = computeStablePlot3DZRange(compiled);
    const extras = samplePlot3DExtras(compiled, paramValues);
    if (__FASTVIZ_DEV__) console.debug(`[FastViz] sample ${key}`);
    return {
      kind: "plot3d",
      key,
      sourceHash,
      compiled,
      paramValues,
      view: { ...spec.view },
      wireframe: spec.wireframe,
      styleOverride: null,
      hiddenSurfaces: new Set<number>(),
      baseZRange,
      data: samplePlot3D(compiled, paramValues, spec.resolution, baseZRange),
      curvesData: extras.curves,
      pointsData: extras.points,
      dataResolution: spec.resolution,
      liveSnapshot: null,
    };
  }

  private async exportPng(): Promise<void> {
    const model = this.model;
    const container = this.container;
    if (model === null || container === null) return;
    try {
      const liveBlob = await this.controller?.exportBlob();
      const blob = liveBlob ?? await exportStaticLayerPng(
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
      console.error("[FastViz] PNG export failed", error);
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
    const newBody = stringifyYaml(plot3dToYamlObject(model.compiled.spec, {
      view: model.view,
      paramValues,
      wireframe: model.wireframe,
      style: model.styleOverride ?? model.compiled.spec.style ?? null,
    })).trimEnd();
    await saveViewToBlock(
      this.options.app,
      this.options.sourcePath,
      this.options.getSectionInfo,
      this.options.source,
      newBody,
      "plot3d",
    );
  }

  private formulaSummary(spec: ReturnType<typeof parsePlot3D>["spec"]): string {
    const first = spec.surfaces[0];
    if (first === undefined) return "3D";
    const text = first.type === "explicit"
      ? `z = ${first.z}`
      : `(${first.x}, ${first.y}, ${first.z})`;
    const suffix = spec.surfaces.length > 1 ? ` +${spec.surfaces.length - 1}` : "";
    return text.length > 36 ? `${text.slice(0, 34)}…${suffix}` : `${text}${suffix}`;
  }

  private ariaLabel(spec: ReturnType<typeof parsePlot3D>["spec"]): string {
    const formulas = spec.surfaces.map((surface) => surface.type === "explicit"
      ? `z = ${surface.z}`
      : `x = ${surface.x}, y = ${surface.y}, z = ${surface.z}`);
    const range = (value: { min: number; max: number }): string => `[${value.min}, ${value.max}]`;
    return `3D 曲面：${formulas.join("；")}；x ∈ ${range(spec.x)}；y ∈ ${range(spec.y)}`;
  }
}
