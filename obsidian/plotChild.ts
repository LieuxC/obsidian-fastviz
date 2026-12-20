import { MarkdownRenderChild, Notice, stringifyYaml, type App, type MarkdownSectionInformation } from "obsidian";
import { FastVizError } from "../src/core/errors";
import { hashString } from "../src/core/hash";
import { getUiStrings } from "../src/core/i18n";
import type { YamlParser } from "../src/core/config/plot3dConfig";
import { parsePlot3D } from "../src/core/config/plot3dConfig";
import { validatePlot3DCandidate, type Plot3DAllowedChanges } from "../src/core/config/validateCandidate";
import {
  clearLiveSnapshot,
  computeStablePlot3DZRange,
  evaluateReadouts,
  resolvePlot3DBounds,
  resolvePlot3DColormap,
  resolvePlot3DFinish,
  resolvePlot3DStyle,
  samplePlot3D,
  samplePlot3DExtras,
  type Plot3DModel,
} from "../src/core/runtime/plotModel";
import type { Plot3DFinish, PlotStyle } from "../src/core/types";
import type { Services } from "../src/main";
import { paintSurfaces } from "../src/render/software/surfacePainter";
import { createPlotContainer, updateReadoutBar, type PlotContainerElements } from "../src/render/ui/container";
import { renderErrorCard, toFastVizError } from "../src/render/ui/errorCard";
import { createParamControls } from "../src/render/ui/paramControls";
import { isPrintContext } from "../src/render/ui/printContext";
import { createToolbar } from "../src/render/ui/toolbar";
import { plot3dToYamlObject } from "../src/core/config/serialize";
import { planPlot3DSave } from "../src/core/config/yamlPatch";
import { copyStaticPngWithFallback, exportStaticPngToVault } from "./exportService";
import { saveViewToBlock, saveViewWithPreview } from "./saveView";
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

export function buildPlot3DSaveOverrides(model: Plot3DModel): NonNullable<Parameters<typeof plot3dToYamlObject>[1]> {
  const paramValues: Record<string, number> = Object.create(null) as Record<string, number>;
  model.compiled.spec.params.forEach((param, index) => {
    Object.defineProperty(paramValues, param.name, {
      value: model.paramValues[index] ?? param.value,
      enumerable: true,
      configurable: true,
      writable: true,
    });
  });
  const overrides: NonNullable<Parameters<typeof plot3dToYamlObject>[1]> = {
    view: model.view,
    paramValues,
    wireframe: model.wireframe,
    contours: model.contours,
    floorProjection: model.floorProjection,
  };
  if (model.styleReset === true) {
    overrides.style = null;
  } else if (model.styleOverride !== null) {
    overrides.style = model.styleOverride;
  }
  if (model.finishReset === true) {
    overrides.finish = null;
  } else if (model.finishOverride !== null) {
    overrides.finish = model.finishOverride;
  }
  if (model.colormapReset === true) {
    overrides.colormap = null;
  }
  return overrides;
}

export function buildPlot3DAllowedChanges(model: Plot3DModel): Plot3DAllowedChanges {
  const spec = model.compiled.spec;
  const allowed: Plot3DAllowedChanges = {};

  if (
    model.view.yaw !== spec.view.yaw
    || model.view.pitch !== spec.view.pitch
    || model.view.distance !== spec.view.distance
  ) {
    allowed.view = { ...model.view };
  }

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

  if (model.wireframe !== spec.wireframe) allowed.wireframe = model.wireframe;
  if (model.contours !== (spec.contours === true)) allowed.contours = model.contours;
  if (model.floorProjection !== (spec.floorProjection === true)) allowed.floorProjection = model.floorProjection;

  if (model.styleReset === true) {
    allowed.style = null;
  } else if (model.styleOverride !== null) {
    allowed.style = model.styleOverride;
  }

  if (model.finishReset === true) {
    allowed.finish = null;
  } else if (model.finishOverride !== null) {
    allowed.finish = model.finishOverride;
  }

  if (model.colormapReset === true) {
    allowed.colormap = null;
  }

  return allowed;
}

export class PlotChild extends MarkdownRenderChild {
  private readonly resources: ResourceBag;
  private counted = false;
  private failed = false;
  private unloaded = false;
  private staticParamToken = 0;
  private latestStaticParamToken = 0;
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
      const defaultFinish = (): Plot3DFinish => this.options.services.settings().defaultPlot3DFinish;
      elements.root.dataset.plotStyle = resolvePlot3DStyle(model, defaultStyle());
      elements.root.dataset.plotFinish = resolvePlot3DFinish(model, defaultFinish());
      this.drawStatic(this.options.services.theme.current);

      const unsubscribeTheme = this.options.services.theme.subscribe((theme) => this.drawStatic(theme));
      this.resources.add(unsubscribeTheme);

      const toolbar = createToolbar(elements.toolbar, {
        kind: "plot3d",
        diagnostics: this.options.services.diagnostics,
        style: resolvePlot3DStyle(model, defaultStyle()),
        finish: resolvePlot3DFinish(model, defaultFinish()),
        contours: model.contours,
        floorProjection: model.floorProjection,
        wireframe: model.wireframe,
        onStyleChange: (style) => {
          if (this.controller !== null) {
            this.controller.setStyleOverride(style);
          } else {
            const specStyle = model.compiled.spec.style ?? null;
            model.styleReset = false;
            model.styleOverride = specStyle !== null && style === specStyle ? null : style;
            clearLiveSnapshot(model);
            elements.root.dataset.plotStyle = resolvePlot3DStyle(model, defaultStyle());
            this.drawStatic(this.options.services.theme.current);
          }
        },
        onFinishChange: (finish) => {
          if (this.controller !== null) {
            this.controller.setFinishOverride(finish);
          } else {
            const specFinish = model.compiled.spec.finish ?? null;
            model.finishReset = false;
            model.finishOverride = specFinish !== null && finish === specFinish ? null : finish;
            clearLiveSnapshot(model);
            elements.root.dataset.plotFinish = resolvePlot3DFinish(model, defaultFinish());
            this.drawStatic(this.options.services.theme.current);
          }
        },
        onToggleContours: (enabled) => {
          if (this.controller !== null) {
            this.controller.setContours(enabled);
          } else {
            model.contours = enabled;
            clearLiveSnapshot(model);
            this.drawStatic(this.options.services.theme.current);
          }
        },
        onToggleFloorProjection: (enabled) => {
          if (this.controller !== null) {
            this.controller.setFloorProjection(enabled);
          } else {
            model.floorProjection = enabled;
            clearLiveSnapshot(model);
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
        onCopyPng: () => { void this.copyPng(); },
        onExportPng: () => { void this.exportPng(); },
        onSaveView: () => { void this.saveView(); },
      });
      this.resources.add(toolbar);

      if (spec.params.length > 0 || (spec.paramPresets?.length ?? 0) > 0) {
        this.resources.add(createParamControls(elements.params, {
          params: spec.params,
          presets: spec.paramPresets,
          values: model.paramValues,
          diagnostics: this.options.services.diagnostics,
          scheduler: this.options.services.scheduler,
          onInput: (values) => this.applyParameters(values, false),
          onChange: (values) => this.applyParameters(values, true),
        }));
      }

      updateReadoutBar(elements.readoutBar, evaluateReadouts(model.compiled.readout, model.paramValues));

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
          toolbar.setFinish(resolvePlot3DFinish(model, settings.defaultPlot3DFinish));
          if (this.controller !== null) {
            this.controller.refreshSettings();
          } else {
            elements.root.dataset.plotStyle = resolvePlot3DStyle(model, settings.defaultPlotStyle);
            elements.root.dataset.plotFinish = resolvePlot3DFinish(model, settings.defaultPlot3DFinish);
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
    this.unloaded = true;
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
    const model = this.model;
    if (model === null) return;
    const spec = model.compiled.spec;
    const clamped = values.map((value, index) => {
      const param = spec.params[index];
      return param === undefined ? value : Math.min(param.max, Math.max(param.min, value));
    });
    if (this.container !== null) {
      updateReadoutBar(this.container.readoutBar, evaluateReadouts(model.compiled.readout, clamped));
    }
    if (this.controller !== null) {
      this.controller.queueParameterUpdate(clamped, fullResolution);
      return;
    }
    model.paramValues = clamped;
    clearLiveSnapshot(model);
    const resolution = fullResolution ? spec.resolution : Math.max(20, Math.floor(spec.resolution / 2));
    const workerPool = this.options.services.samplingWorker;
    if (workerPool !== undefined) {
      const token = ++this.staticParamToken;
      void workerPool.samplePlot3DAsync(
        model.key,
        model.compiled,
        clamped,
        resolution,
        model.baseZRange,
      ).then((res) => {
        if (res.superseded || this.unloaded || this.model !== model || token < this.latestStaticParamToken) return;
        this.latestStaticParamToken = token;
        model.data = res.data;
        model.curvesData = res.curvesData;
        model.pointsData = res.pointsData;
        model.vectorsData = res.vectorsData;
        model.dataResolution = resolution;
        this.drawStatic(this.options.services.theme.current);
      }).catch((error: unknown) => {
        console.error("[FastViz] async static parameter resampling failed", error);
      });
      return;
    }
    model.data = samplePlot3D(model.compiled, model.paramValues, resolution, model.baseZRange);
    const extras = samplePlot3DExtras(model.compiled, model.paramValues);
    model.curvesData = extras.curves;
    model.pointsData = extras.points;
    model.vectorsData = extras.vectors;
    model.dataResolution = resolution;
    this.drawStatic(this.options.services.theme.current);
  }

  private drawStatic(theme: import("../src/core/types").ThemeInfo): void {
    if (this.failed || this.container === null || this.model === null) return;
    const settings = this.options.services.settings();
    const activeStyle = resolvePlot3DStyle(this.model, settings.defaultPlotStyle);
    const activeFinish = resolvePlot3DFinish(this.model, settings.defaultPlot3DFinish);
    const activeColormap = resolvePlot3DColormap(this.model, settings.defaultPlotStyle);
    const snapshot = this.model.liveSnapshot;

    if (
      snapshot !== null
      && snapshot.mode === theme.mode
      && snapshot.style === activeStyle
      && snapshot.finish === activeFinish
      && snapshot.contours === this.model.contours
      && snapshot.floorProjection === this.model.floorProjection
    ) {
      if (this.snapshotElement === null) {
        this.container.staticLayer.replaceChildren();
        const image = this.container.staticLayer.createEl("img", {
          cls: "fastviz-snapshot",
          attr: {
            role: "img",
            "aria-label": this.container.stage.getAttribute("aria-label") ?? "3D 曲面图",
          },
        });
        image.src = snapshot.url;
        this.snapshotElement = image;
        this.canvasContext = null;
      } else if (this.snapshotElement.src !== snapshot.url) {
        this.snapshotElement.src = snapshot.url;
      }
      return;
    }
    if (snapshot !== null) clearLiveSnapshot(this.model);

    if (this.canvasContext === null) {
      this.container.staticLayer.replaceChildren();
      const canvas = this.container.staticLayer.createEl("canvas", {
        cls: "fastviz-canvas",
        attr: {
          role: "img",
          "aria-label": this.container.stage.getAttribute("aria-label") ?? "3D 曲面图",
        },
      });
      const context = canvas.getContext("2d");
      if (context === null) throw new FastVizError("INTERNAL", "无法创建 Canvas 2D 渲染上下文。");
      this.canvasContext = context;
      this.snapshotElement = null;
    }

    const spec = this.model.compiled.spec;
    const width = this.container.stage.clientWidth || this.container.root.clientWidth || 640;
    const zRange = resolvePlot3DBounds(
      spec,
      this.model.data,
      this.model.curvesData,
      this.model.pointsData,
      this.model.vectorsData,
      this.model.baseZRange,
    ).z;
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
        vectorsData: this.model.vectorsData,
        finish: activeFinish,
        contours: this.model.contours,
        floorProjection: this.model.floorProjection,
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
      styleReset: false,
      finishOverride: null,
      finishReset: false,
      colormapReset: false,
      contours: spec.contours === true,
      floorProjection: spec.floorProjection === true,
      hiddenSurfaces: new Set<number>(),
      baseZRange,
      data: samplePlot3D(compiled, paramValues, spec.resolution, baseZRange),
      curvesData: extras.curves,
      pointsData: extras.points,
      vectorsData: extras.vectors,
      dataResolution: spec.resolution,
      liveSnapshot: null,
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
      getBlob: () => this.controller?.exportBlob(),
      isMobile: this.options.services.isMobile,
      logLabel: "PNG",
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
      getBlob: () => this.controller?.exportBlob(),
      logLabel: "PNG",
    });
  }

  private async saveView(): Promise<void> {
    const model = this.model;
    if (model === null) return;
    const overrides = buildPlot3DSaveOverrides(model);
    const allowedChanges = buildPlot3DAllowedChanges(model);
    let fullCandidate: string;
    try {
      fullCandidate = stringifyYaml(plot3dToYamlObject(model.compiled.spec, overrides)).trimEnd();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      new Notice(getUiStrings().notices.saveFailed(message));
      return;
    }
    const plan = planPlot3DSave(this.options.source, allowedChanges, fullCandidate, this.options.parseYaml);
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
        "plot3d",
        {
          reasonText: plan.reasonText,
          isL1ToL2: plan.reason === "l1-to-l2",
          validateCandidate: (candidate) => validatePlot3DCandidate(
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
      "plot3d",
      {
        validateCandidate: (candidate) => validatePlot3DCandidate(
          this.options.source,
          candidate,
          this.options.parseYaml,
          allowedChanges,
        ),
      },
    );
  }

  private formulaSummary(spec: ReturnType<typeof parsePlot3D>["spec"]): string {
    const first = spec.surfaces[0];
    if (first === undefined) {
      const parts: string[] = [];
      if ((spec.vectors?.length ?? 0) > 0) parts.push(`${spec.vectors!.length} 向量`);
      if ((spec.curves?.length ?? 0) > 0) parts.push(`${spec.curves!.length} 曲线`);
      if ((spec.points?.length ?? 0) > 0) parts.push(`${spec.points!.length} 点`);
      return parts.length > 0 ? `3D (${parts.join(" · ")})` : "3D";
    }
    const text = first.type === "explicit"
      ? `z = ${first.z}`
      : first.type === "implicit"
        ? (first.expr.includes("=") ? first.expr : `${first.expr} = ${first.iso ?? 0}`)
        : `(${first.x}, ${first.y}, ${first.z})`;
    const suffix = spec.surfaces.length > 1 ? ` +${spec.surfaces.length - 1}` : "";
    return text.length > 36 ? `${text.slice(0, 34)}…${suffix}` : `${text}${suffix}`;
  }

  private ariaLabel(spec: ReturnType<typeof parsePlot3D>["spec"]): string {
    const formulas = spec.surfaces.map((surface) => surface.type === "explicit"
      ? `z = ${surface.z}`
      : surface.type === "implicit"
        ? (surface.expr.includes("=") ? surface.expr : `${surface.expr} = ${surface.iso ?? 0}`)
        : `x = ${surface.x}, y = ${surface.y}, z = ${surface.z}`);
    const range = (value: { min: number; max: number }): string => `[${value.min}, ${value.max}]`;
    const body = formulas.length > 0 ? formulas.join("；") : this.formulaSummary(spec);
    return `3D 空间图：${body}；x ∈ ${range(spec.x)}；y ∈ ${range(spec.y)}`;
  }
}
