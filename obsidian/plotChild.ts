import { MarkdownRenderChild, Notice, stringifyYaml, type App, type MarkdownSectionInformation } from "obsidian";
import { FastVizError } from "../src/core/errors";
import { buildPlot3DFormulaModel, formatRangeBoundText } from "../src/core/expr/toLatex";
import { hashString } from "../src/core/hash";
import { getActiveLocale, getUiStrings } from "../src/core/i18n";
import { cloneView3D, resolveViewTarget } from "../src/core/math";
import type { YamlParser } from "../src/core/config/plot3dConfig";
import { parsePlot3D } from "../src/core/config/plot3dConfig";
import { validatePlot3DCandidate, type Plot3DAllowedChanges } from "../src/core/config/validateCandidate";
import {
  buildPlot3DFrameCommit,
  buildPlot3DReadouts,
  clearLiveSnapshot,
  commitPlot3DFrame,
  computeStablePlot3DZRange,
  createFrameCommitState,
  isFrameUpdating,
  resolvePlot3DBounds,
  resolvePlot3DColormap,
  resolvePlot3DFinish,
  resolvePlot3DStyle,
  resolvePreviewResolution3D,
  sameParamValues,
  samplePlot3D,
  samplePlot3DExtras,
  type Plot3DModel,
} from "../src/core/runtime/plotModel";
import type { FrameCommitState, FrameQuality, FrameVersionToken, Plot3DFinish, PlotStyle } from "../src/core/types";
import type { Services } from "../src/main";
import { paintSurfaces } from "../src/render/software/surfacePainter";
import { evaluatePlot3DFloorProjectionState, getPlotStylePreset } from "../src/render/styles";
import { createPlotContainer, updateReadoutBar, type PlotContainerElements } from "../src/render/ui/container";
import { renderErrorCard, toFastVizError } from "../src/render/ui/errorCard";
import { canvasToPngBlob } from "../src/render/ui/exportPng";
import { attachFormulaPopover } from "../src/render/ui/formulaPopover";
import { createParamControls, type ParamControlsHandle, type ParamInputSource } from "../src/render/ui/paramControls";
import { isPrintContext } from "../src/render/ui/printContext";
import { createToolbar } from "../src/render/ui/toolbar";
import { plot3dToYamlObject } from "../src/core/config/serialize";
import { planPlot3DSave } from "../src/core/config/yamlPatch";
import {
  buildAnnotatedExportConfig,
  copyStaticPngWithFallback,
  DEFAULT_EXPORT_TIMEOUT_MS,
  ExportActionLock,
  exportStaticPngToVault,
  ExportTargetCancelledError,
} from "./exportService";
import { saveViewToBlock, saveViewWithPreview } from "./saveView";
import { ResourceBag } from "../src/core/runtime/resourceBag";
import {
  allocateSamplingInstanceId,
  buildPlot3DCompileKey,
  type SamplingWorkerPool,
} from "../src/core/runtime/samplingWorkerPool";
import {
  hasDetachedPlot3DBuffers,
  isPlot3DModelComplete,
  normalizeSource,
  preparePlot3DModelForCache,
  resolveRecoveryIdentity,
  type RecoveryIdentity,
} from "./instanceCache";
import { Plot3DController, type Plot3DLockedTarget } from "../src/render/three/plot3dView";

declare const __FASTVIZ_DEV__: boolean;

export interface PlotChildOptions {
  source: string;
  sourcePath: string;
  app: App;
  getSectionInfo?: () => MarkdownSectionInformation | null;
  parseYaml: YamlParser;
  services: Services;
  hostMode?: "codeblock" | "embed" | "view" | "preview";
  disableSaveToBlock?: boolean;
  onEdit?: () => void;
  stableBlockId?: string;
}

export interface ResolvedPlot3DLockedData {
  readonly data: Plot3DModel["data"];
  readonly curvesData: Plot3DModel["curvesData"];
  readonly pointsData: Plot3DModel["pointsData"];
  readonly vectorsData: Plot3DModel["vectorsData"];
}

export async function resolvePlot3DLockedTargetData(
  model: Plot3DModel,
  target: Plot3DLockedTarget,
  options: {
    workerPool?: SamplingWorkerPool;
    compileKey?: string;
    isAborted: () => boolean;
    registerAbort?: (cancel: () => void) => () => void;
    timeoutMs?: number;
    setTimeout?: (cb: () => void, ms: number) => number;
    clearTimeout?: (id: number) => void;
  },
): Promise<ResolvedPlot3DLockedData> {
  if (options.isAborted()) {
    throw new ExportTargetCancelledError("unloaded");
  }
  const spec = model.compiled.spec;
  if (
    model.presentedQuality === "final"
    && model.dataResolution === spec.resolution
    && sameParamValues(model.paramValues, target.paramValues)
    && model.data.length === model.compiled.surfaces.length
    && !hasDetachedPlot3DBuffers(model)
  ) {
    return {
      data: model.data,
      curvesData: model.curvesData,
      pointsData: model.pointsData,
      vectorsData: model.vectorsData,
    };
  }

  const workerPool = options.workerPool;
  if (model.baseZRange === null) {
    model.baseZRange = computeStablePlot3DZRange(model.compiled);
  }
  if (workerPool === undefined) {
    const paramsCopy = [...target.paramValues];
    const data = samplePlot3D(model.compiled, paramsCopy, target.resolution, model.baseZRange);
    const extras = samplePlot3DExtras(model.compiled, paramsCopy);
    if (options.isAborted()) {
      throw new ExportTargetCancelledError("unloaded");
    }
    return {
      data,
      curvesData: extras.curves,
      pointsData: extras.points,
      vectorsData: extras.vectors,
    };
  }

  const exportInstanceId = allocateSamplingInstanceId("plot3d-export");
  const timeoutMs = options.timeoutMs ?? DEFAULT_EXPORT_TIMEOUT_MS;
  let settled = false;
  let timedOut = false;

  const setTimer = options.setTimeout ?? (typeof window !== "undefined" ? (cb: () => void, ms: number) => window.setTimeout(cb, ms) : null);
  const clearTimer = options.clearTimeout ?? (typeof window !== "undefined" ? (id: number) => window.clearTimeout(id) : null);
  return new Promise<ResolvedPlot3DLockedData>((resolve, reject) => {
    let timer: number | null = null;
    const cancelTimer = (): void => {
      if (timer !== null && clearTimer !== null) {
        clearTimer(timer);
        timer = null;
      }
    };
    const cleanupAbort = options.registerAbort?.(() => {
      if (settled) return;
      settled = true;
      cancelTimer();
      workerPool.cancelInstance(exportInstanceId);
      reject(new ExportTargetCancelledError("unloaded"));
    });

    if (setTimer !== null && timeoutMs > 0 && Number.isFinite(timeoutMs)) {
      timer = setTimer(() => {
        if (settled) return;
        settled = true;
        timedOut = true;
        timer = null;
        cleanupAbort?.();
        workerPool.cancelInstance(exportInstanceId);
        reject(new ExportTargetCancelledError("timeout"));
      }, timeoutMs);
    }

    void workerPool.samplePlot3DAsync(
      exportInstanceId,
      model.compiled,
      target.paramValues,
      target.resolution,
      model.baseZRange,
      {
        compileKey: options.compileKey ?? buildPlot3DCompileKey(spec),
        token: {
          instanceId: exportInstanceId,
          generation: target.generation,
          revision: target.revision,
          quality: "final",
        },
      },
    ).then((res) => {
      if (settled) return;
      settled = true;
      cancelTimer();
      cleanupAbort?.();
      if (options.isAborted()) {
        reject(new ExportTargetCancelledError("unloaded"));
        return;
      }
      if (res.superseded) {
        reject(new ExportTargetCancelledError(timedOut ? "timeout" : "unavailable"));
        return;
      }
      if (res.error !== undefined) {
        reject(new Error(res.error));
        return;
      }
      resolve({
        data: res.data,
        curvesData: res.curvesData,
        pointsData: res.pointsData,
        vectorsData: res.vectorsData,
      });
    }, (error: unknown) => {
      if (settled) return;
      settled = true;
      cancelTimer();
      cleanupAbort?.();
      reject(error instanceof Error ? error : new Error(String(error)));
    });
  });
}

function resolveLockedSource(model: Plot3DModel, lockedTarget?: Plot3DLockedTarget) {
  const t = lockedTarget;
  return {
    params: t !== undefined ? t.paramValues : model.paramValues,
    view: t !== undefined ? t.view : model.view,
    wireframe: t !== undefined ? t.wireframe : model.wireframe,
    contours: t !== undefined ? t.contours : model.contours,
    floor: t !== undefined ? t.floorProjection : model.floorProjection,
    styleReset: t !== undefined ? t.styleReset : model.styleReset === true,
    styleOverride: t !== undefined ? t.styleOverride : model.styleOverride,
    finishReset: t !== undefined ? t.finishReset : model.finishReset === true,
    finishOverride: t !== undefined ? t.finishOverride : model.finishOverride,
    colormapReset: t !== undefined ? t.colormapReset : model.colormapReset === true,
  };
}

function setNullProtoProp(obj: Record<string, number>, key: string, value: number): void {
  Object.defineProperty(obj, key, { value, enumerable: true, configurable: true, writable: true });
}

export function buildPlot3DSaveOverrides(
  model: Plot3DModel,
  lockedTarget?: Plot3DLockedTarget,
): NonNullable<Parameters<typeof plot3dToYamlObject>[1]> {
  const s = resolveLockedSource(model, lockedTarget);
  const paramValues = Object.create(null) as Record<string, number>;
  model.compiled.spec.params.forEach((param, index) => setNullProtoProp(paramValues, param.name, s.params[index] ?? param.value));
  const overrides: NonNullable<Parameters<typeof plot3dToYamlObject>[1]> = {
    view: s.view,
    paramValues,
    wireframe: s.wireframe,
    contours: s.contours,
    floorProjection: s.floor,
    ...(model.contoursExplicit === true ? { contoursExplicit: true } : {}),
    ...(model.wireframeExplicit === true ? { wireframeExplicit: true } : {}),
    ...(model.floorProjectionExplicit === true ? { floorProjectionExplicit: true } : {}),
  };
  if (s.styleReset) overrides.style = null;
  else if (s.styleOverride !== null) overrides.style = s.styleOverride;
  if (s.finishReset) overrides.finish = null;
  else if (s.finishOverride !== null) overrides.finish = s.finishOverride;
  if (s.colormapReset) overrides.colormap = null;
  return overrides;
}

export function buildPlot3DAllowedChanges(
  model: Plot3DModel,
  lockedTarget?: Plot3DLockedTarget,
): Plot3DAllowedChanges {
  const spec = model.compiled.spec;
  const s = resolveLockedSource(model, lockedTarget);
  const allowed: Plot3DAllowedChanges = {};

  const currTarget = resolveViewTarget(s.view);
  const specTarget = resolveViewTarget(spec.view);
  if (
    s.view.yaw !== spec.view.yaw
    || s.view.pitch !== spec.view.pitch
    || s.view.distance !== spec.view.distance
    || currTarget[0] !== specTarget[0]
    || currTarget[1] !== specTarget[1]
    || currTarget[2] !== specTarget[2]
  ) {
    allowed.view = cloneView3D(s.view);
  }

  const changedParams = Object.create(null) as Record<string, number>;
  let hasChangedParam = false;
  spec.params.forEach((param, index) => {
    const current = s.params[index] ?? param.value;
    if (current !== param.value) {
      hasChangedParam = true;
      setNullProtoProp(changedParams, param.name, current);
    }
  });
  if (hasChangedParam) allowed.paramValues = changedParams;
  if (s.wireframe !== spec.wireframe) allowed.wireframe = s.wireframe;
  if (s.contours !== (spec.contours === true)) allowed.contours = s.contours;
  if (s.floor !== (spec.floorProjection === true)) allowed.floorProjection = s.floor;
  if (s.styleReset) allowed.style = null;
  else if (s.styleOverride !== null) allowed.style = s.styleOverride;
  if (s.finishReset) allowed.finish = null;
  else if (s.finishOverride !== null) allowed.finish = s.finishOverride;
  if (s.colormapReset) allowed.colormap = null;
  return allowed;
}

export class PlotChild extends MarkdownRenderChild {
  readonly instanceId: string;
  private _a = "";
  private _b: RecoveryIdentity | null = null;
  private readonly _c: ResourceBag;
  private readonly _d = new ExportActionLock();
  private readonly _e = new Set<() => void>();
  private _f = false;
  private _g = false;
  private _h = false;
  private _i: FrameCommitState | null = null;
  private _j: readonly number[] = [];
  private _k: PlotContainerElements | null = null;
  private _l: Plot3DModel | null = null;
  private _m: Plot3DController | null = null;
  private _n: CanvasRenderingContext2D | null = null;
  private _o: HTMLImageElement | null = null;

  private readonly _0: PlotChildOptions;
  private readonly _2: Services;
  constructor(containerEl: HTMLElement, options: PlotChildOptions) {
    super(containerEl);
    this._0 = options;
    this._2 = options.services;
    this.instanceId = allocateSamplingInstanceId("plot3d");
    this._c = new ResourceBag(options.services.diagnostics);
  }

  override onload(): void {
    this._2.diagnostics.inc("instances");
    this._f = true;
    try {
      const normalizedSource = normalizeSource(this._0.source);
      const sourceHash = hashString(normalizedSource);
      const recoveryIdentity = resolveRecoveryIdentity({
        containerEl: this.containerEl,
        sourcePath: this._0.sourcePath,
        source: this._0.source,
        sourceHash,
        sectionInfo: this._0.getSectionInfo?.() ?? null,
        stableBlockId: this._0.stableBlockId,
      });
      this._b = recoveryIdentity;
      const cachedModel = this._2.plotCache.take(recoveryIdentity.scopeKey, recoveryIdentity);
      if (cachedModel !== null) this._2.diagnostics.inc("cacheHits");
      const printMode = isPrintContext(this.containerEl);
      const canDefer = !printMode && this._2.visibility.canObserve(this.containerEl);
      const model = cachedModel !== null
        ? this._t(cachedModel, canDefer)
        : this._u(recoveryIdentity.scopeKey, sourceHash, canDefer);
      model.mountGeneration = (model.mountGeneration ?? 0) + 1;
      this._l = model;
      this._a = buildPlot3DCompileKey(model.compiled.spec);
      this._i = createFrameCommitState(
        this.instanceId,
        model.presentedQuality ?? "final",
        model.mountGeneration,
      );
      this._j = Object.freeze([...(model.targetParamValues ?? model.paramValues)]);
      const spec = model.compiled.spec;

      const elements = createPlotContainer(this.containerEl, {
        kind: "plot3d",
        height: spec.height,
        title: spec.title,
        subtitle: this._B(spec),
        ariaLabel: this._C(spec),
        resources: this._c,
      });
      this._k = elements;

      if (!printMode) {
        attachFormulaPopover({
          stage: elements.stage,
          model: buildPlot3DFormulaModel(spec),
          resources: this._c,
          renderMath: this._2.renderMath,
          isMobile: Boolean(this._2.isMobile),
        });
      }

      const defaultStyle = (): PlotStyle => this._2.settings().defaultPlotStyle;
      const defaultFinish = (): Plot3DFinish => this._2.settings().defaultPlot3DFinish;
      elements.root.dataset.plotStyle = resolvePlot3DStyle(model, defaultStyle());
      elements.root.dataset.plotFinish = resolvePlot3DFinish(model, defaultFinish());
      if (model.needsRecompute !== true || model.data.length === model.compiled.surfaces.length) {
        this._s(this._2.theme.current);
        if (this._2.diagnostics.isEnabled() && model.presentedQuality === "final") {
          this._2.diagnostics.recordStage("finalFrame", 0, {
            instanceId: this.instanceId,
            generation: model.mountGeneration,
            revision: model.frameRevision,
            quality: "final",
            outcome: "ok",
            work: model.dataResolution,
          });
        }
      }

      const unsubscribeTheme = this._2.theme.subscribe((theme) => this._s(theme));
      this._c.add(unsubscribeTheme);

      const applyStaticFlag = (fn: () => void): void => {
        fn();
        clearLiveSnapshot(model);
        this._s(this._2.theme.current);
      };
      const allowSaveToBlock = this._0.disableSaveToBlock !== true && this._0.getSectionInfo !== undefined;
      const toolbar = createToolbar(elements.toolbar, {
        kind: "plot3d",
        diagnostics: this._2.diagnostics,
        style: resolvePlot3DStyle(model, defaultStyle()),
        finish: resolvePlot3DFinish(model, defaultFinish()),
        contours: model.contours,
        floorProjection: model.floorProjection,
        wireframe: model.wireframe,
        onStyleChange: (style) => {
          if (this._m !== null) {
            this._m.setStyleOverride(style);
          } else {
            applyStaticFlag(() => {
              const specStyle = model.compiled.spec.style ?? null;
              model.styleReset = false;
              model.styleOverride = specStyle !== null && style === specStyle ? null : style;
              elements.root.dataset.plotStyle = resolvePlot3DStyle(model, defaultStyle());
            });
          }
        },
        onFinishChange: (finish) => {
          if (this._m !== null) {
            this._m.setFinishOverride(finish);
          } else {
            applyStaticFlag(() => {
              const specFinish = model.compiled.spec.finish ?? null;
              model.finishReset = false;
              model.finishOverride = specFinish !== null && finish === specFinish ? null : finish;
              elements.root.dataset.plotFinish = resolvePlot3DFinish(model, defaultFinish());
            });
          }
        },
        onToggleContours: (enabled) => {
          if (this._m !== null) this._m.setContours(enabled);
          else applyStaticFlag(() => { model.contours = enabled; });
        },
        onToggleFloorProjection: (enabled) => {
          if (this._m !== null) this._m.setFloorProjection(enabled);
          else applyStaticFlag(() => { model.floorProjection = enabled; });
        },
        onToggleWireframe: (enabled) => {
          if (this._m !== null) this._m.setWireframe(enabled);
          else applyStaticFlag(() => { model.wireframe = enabled; });
        },
        onResetView: () => {
          if (this._m !== null) {
            this._m.resetView();
          } else {
            model.view = { ...spec.view };
            clearLiveSnapshot(model);
            this._s(this._2.theme.current);
          }
        },
        onCopyPng: () => { void this._y(); },
        onExportPng: () => { void this._z(false); },
        onExportAnnotatedPng: () => { void this._z(true); },
        ...(this._0.onEdit !== undefined ? { onEdit: this._0.onEdit } : {}),
        ...(allowSaveToBlock ? { onSaveView: () => { void this._A(); } } : {}),
      });
      this._c.add(toolbar);
      const syncFloorAvailability = (): void => {
        const bounds = resolvePlot3DBounds(
          spec, model.data, model.curvesData, model.pointsData, model.vectorsData, model.baseZRange,
        );
        const preset = getPlotStylePreset(resolvePlot3DStyle(model, defaultStyle()), this._2.theme.current);
        const floorState = evaluatePlot3DFloorProjectionState(spec, model.data, model.hiddenSurfaces, bounds.z, preset);
        const reasonText = floorState.reason === "ok"
          ? undefined
          : getUiStrings().toolbar.floorUnavailable[floorState.reason];
        toolbar.setFloorProjectionAvailability?.(floorState.available, reasonText);
      };
      syncFloorAvailability();

      let paramControls: ParamControlsHandle | null = null;
      if (spec.params.length > 0 || (spec.paramPresets?.length ?? 0) > 0) {
        paramControls = createParamControls(elements.params, {
          params: spec.params,
          presets: spec.paramPresets,
          values: [...(model.targetParamValues ?? model.paramValues)],
          diagnostics: this._2.diagnostics,
          scheduler: this._2.scheduler,
          onInput: (values, source) => this._p(values, false, source),
          onChange: (values) => this._p(values, true, "user"),
        });
        this._c.add(paramControls);
      }

      updateReadoutBar(elements.readoutBar, buildPlot3DReadouts(model));

      if (!isPrintContext(this.containerEl)) {
        this._m = new Plot3DController({
          model,
          elements,
          services: this._2,
          drawStatic: (theme) => this._s(theme),
          instanceId: this.instanceId,
          compileKey: this._a,
          generation: model.mountGeneration,
          onVisibilityChange: (visible) => {
            if (visible) paramControls?.resume("auto");
            else paramControls?.pause("auto");
          },
          onFloorAvailabilityChange: syncFloorAvailability,
        });
      }

      if (this._2.onSettingsChange !== undefined) {
        this._c.add(this._2.onSettingsChange((settings) => {
          toolbar.setStyle(resolvePlot3DStyle(model, settings.defaultPlotStyle));
          toolbar.setFinish(resolvePlot3DFinish(model, settings.defaultPlot3DFinish));
          if (this._m !== null) {
            this._m.refreshSettings();
          } else {
            elements.root.dataset.plotStyle = resolvePlot3DStyle(model, settings.defaultPlotStyle);
            elements.root.dataset.plotFinish = resolvePlot3DFinish(model, settings.defaultPlot3DFinish);
            this._s(this._2.theme.current);
          }
        }));
      }
    } catch (error) {
      this._g = true;
      if (this._l !== null) clearLiveSnapshot(this._l);
      this._c.dispose();
      renderErrorCard(this.containerEl, toFastVizError(error), this._0.source);
    }
  }

  override onunload(): void {
    if (this._h) return;
    this._h = true;
    for (const abort of [...this._e]) {
      abort();
    }
    this._e.clear();
    const staticIncomplete = this._i !== null && isFrameUpdating(this._i);
    if (this._i !== null) {
      this._i.disposed = true;
    }
    this._2.samplingWorker?.cancelInstance(this.instanceId);
    this._m?.dispose();
    this._m = null;
    this._c.dispose();
    const model = this._l;
    if (model !== null) {
      if (staticIncomplete) {
        model.needsRecompute = true;
      }
      if (this._g) {
        clearLiveSnapshot(model);
      } else {
        preparePlot3DModelForCache(model);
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
          : (this._b ?? latestIdentity);
        try {
          this._2.plotCache.put(cacheIdentity.scopeKey, model, cacheIdentity);
        } catch (error) {
          clearLiveSnapshot(model);
          console.error("[FastViz] failed to cache plot model", error);
        }
      }
    }
    this._b = null;
    if (this._f) {
      this._f = false;
      this._2.diagnostics.dec("instances");
    }
    this._k = null;
    this._n = null;
    this._o = null;
    this._l = null;
  }

  private _p(values: number[], fullResolution: boolean, source: ParamInputSource = "user"): void {
    const model = this._l;
    if (model === null || this._h) return;
    const spec = model.compiled.spec;
    const requestParams = Object.freeze(values.map((value, index) => {
      const param = spec.params[index];
      return param === undefined ? value : Math.min(param.max, Math.max(param.min, value));
    }));
    if (this._m !== null) {
      this._m.queueParameterUpdate(requestParams, fullResolution, source);
      return;
    }
    const commitState = this._i;
    if (commitState === null || commitState.disposed) return;

    const quality: FrameQuality = fullResolution ? "final" : "preview";
    const targetChanged = !sameParamValues(this._j, requestParams);
    if (!targetChanged) {
      const alreadyFinal = commitState.committedRevision === commitState.targetRevision
        && commitState.committedQuality === "final";
      if (alreadyFinal) return;
      if (quality === "preview" && commitState.committedRevision === commitState.targetRevision) return;
    } else {
      commitState.targetRevision += 1;
      this._j = requestParams;
      model.targetParamValues = [...requestParams];
      model.targetRevision = commitState.targetRevision;
    }

    const token: FrameVersionToken = Object.freeze({
      instanceId: this.instanceId,
      generation: commitState.generation,
      revision: commitState.targetRevision,
      quality,
    });
    model.needsRecompute = true;
    this._r(commitState);

    const resolution = fullResolution
      ? spec.resolution
      : resolvePreviewResolution3D(spec.resolution, spec.surfaces.length);
    const workerPool = this._2.samplingWorker;
    if (workerPool !== undefined) {
      void workerPool.samplePlot3DAsync(
        this.instanceId,
        model.compiled,
        requestParams,
        resolution,
        model.baseZRange,
        { compileKey: this._a, token },
      ).then((res) => {
        if (res.superseded || this._h || this._l !== model || commitState.disposed) return;
        if (res.error !== undefined) {
          console.error("[FastViz] static sampling and sync fallback failed:", res.error);
          this._q(res.error);
          return;
        }
        const frame = buildPlot3DFrameCommit(
          model,
          token,
          requestParams,
          res.data,
          res.curvesData,
          res.pointsData,
          res.vectorsData,
          resolution,
        );
        if (!commitPlot3DFrame(model, commitState, frame)) return;
        if (this._k !== null) {
          updateReadoutBar(this._k.readoutBar, frame.readouts);
        }
        this._r(commitState);
        this._s(this._2.theme.current);
        if (token.quality === "final" && this._2.diagnostics.isEnabled()) {
          this._2.diagnostics.recordStage("finalFrame", 0, {
            instanceId: this.instanceId,
            generation: token.generation,
            revision: token.revision,
            quality: "final",
            outcome: "ok",
            work: resolution,
          });
        }
      }).catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        console.error("[FastViz] async static parameter resampling failed", error);
        this._q(message);
      });
      return;
    }

    try {
      const diag = this._2.diagnostics;
      const trace = diag.isEnabled();
      const t0 = trace ? diag.now() : 0;
      const paramsCopy = [...requestParams];
      const data = samplePlot3D(model.compiled, paramsCopy, resolution, model.baseZRange, { quality });
      const extras = samplePlot3DExtras(model.compiled, paramsCopy);
      if (trace) {
        diag.recordStage("sample", diag.now() - t0, {
          instanceId: this.instanceId,
          generation: token.generation,
          revision: token.revision,
          quality: token.quality,
          outcome: "syncFallback",
          work: resolution,
        });
      }
      const frame = buildPlot3DFrameCommit(
        model,
        token,
        requestParams,
        data,
        extras.curves,
        extras.points,
        extras.vectors,
        resolution,
      );
      if (!commitPlot3DFrame(model, commitState, frame)) return;
      if (this._k !== null) {
        updateReadoutBar(this._k.readoutBar, frame.readouts);
      }
      this._r(commitState);
      this._s(this._2.theme.current);
      if (token.quality === "final" && trace) {
        diag.recordStage("finalFrame", 0, {
          instanceId: this.instanceId,
          generation: token.generation,
          revision: token.revision,
          quality: "final",
          outcome: "ok",
          work: resolution,
        });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error("[FastViz] sync static parameter resampling failed", error);
      this._q(message);
    }
  }

  private _q(message: string): void {
    const container = this._k;
    if (container === null || this._h) return;
    delete container.root.dataset.updating;
    container.root.removeAttribute("aria-busy");
    container.badge.textContent = getActiveLocale() === "zh" ? `采样失败：${message}` : `Sampling failed: ${message}`;
    container.badge.hidden = false;
  }

  private _r(commitState: FrameCommitState): void {
    const container = this._k;
    if (container === null) return;
    const updating = !this._h && isFrameUpdating(commitState);
    if (updating) {
      container.root.dataset.updating = "true";
      container.root.setAttribute("aria-busy", "true");
      container.badge.textContent = getActiveLocale() === "zh" ? "更新中…" : "Updating…";
      container.badge.hidden = false;
    } else {
      delete container.root.dataset.updating;
      container.root.removeAttribute("aria-busy");
      container.badge.hidden = true;
    }
  }

  private _s(theme: import("../src/core/types").ThemeInfo): void {
    if (this._g || this._k === null || this._l === null) return;
    if (this._l.needsRecompute === true && this._l.data.length === 0 && this._l.compiled.surfaces.length > 0) {
      return;
    }
    const settings = this._2.settings();
    const activeStyle = resolvePlot3DStyle(this._l, settings.defaultPlotStyle);
    const activeFinish = resolvePlot3DFinish(this._l, settings.defaultPlot3DFinish);
    const activeColormap = resolvePlot3DColormap(this._l, settings.defaultPlotStyle);
    const snapshot = this._l.liveSnapshot;

    if (
      snapshot !== null
      && snapshot.mode === theme.mode
      && snapshot.style === activeStyle
      && snapshot.finish === activeFinish
      && snapshot.contours === this._l.contours
      && snapshot.floorProjection === this._l.floorProjection
    ) {
      if (this._o === null) {
        this._k.staticLayer.replaceChildren();
        const image = this._k.staticLayer.createEl("img", {
          cls: "fastviz-snapshot",
          attr: {
            role: "img",
            "aria-labelledby": this._k.srDescriptionId,
          },
        });
        image.src = snapshot.url;
        this._o = image;
        this._n = null;
      } else if (this._o.src !== snapshot.url) {
        this._o.src = snapshot.url;
      }
      return;
    }
    if (snapshot !== null) clearLiveSnapshot(this._l);

    if (this._n === null) {
      this._k.staticLayer.replaceChildren();
      const canvas = this._k.staticLayer.createEl("canvas", {
        cls: "fastviz-canvas",
        attr: {
          role: "img",
          "aria-labelledby": this._k.srDescriptionId,
        },
      });
      const context = canvas.getContext("2d");
      if (context === null) throw new FastVizError("INTERNAL", "无法创建 Canvas 2D 渲染上下文。");
      this._n = context;
      this._o = null;
    }

    const spec = this._l.compiled.spec;
    const width = Math.round(this._k.stage.clientWidth || this._k.root.clientWidth || 640);
    const height = Math.round(this._k.stage.clientHeight || spec.height);
    const zRange = resolvePlot3DBounds(
      spec,
      this._l.data,
      this._l.curvesData,
      this._l.pointsData,
      this._l.vectorsData,
      this._l.baseZRange,
    ).z;
    const diag = this._2.diagnostics;
    const trace = diag.isEnabled();
    const drawStart = trace ? diag.now() : 0;
    paintSurfaces(
      this._n,
      width,
      height,
      this._l.data,
      zRange,
      this._l.view,
      theme,
      activeColormap,
      this._l.wireframe,
      activeStyle,
      {
        spec,
        hiddenSurfaces: this._l.hiddenSurfaces,
        curvesData: this._l.curvesData,
        pointsData: this._l.pointsData,
        vectorsData: this._l.vectorsData,
        finish: activeFinish,
        contours: this._l.contours,
        contoursExplicit: this._l.contoursExplicit,
        wireframeExplicit: this._l.wireframeExplicit,
        floorProjection: this._l.floorProjection,
        autoFrame: this._l.autoFrame,
      },
    );
    if (trace) {
      diag.recordStage("draw", diag.now() - drawStart, {
        instanceId: this.instanceId,
        generation: this._l.mountGeneration,
        revision: this._l.frameRevision,
        quality: this._l.presentedQuality,
        outcome: "ok",
        work: this._l.data.length,
      });
    }
  }

  private _t(model: Plot3DModel, deferSampling = false): Plot3DModel {
    if (isPlot3DModelComplete(model)) {
      model.targetParamValues = [...model.paramValues];
      model.targetRevision = 0;
      model.frameRevision = 0;
      model.presentedQuality = "final";
      model.needsRecompute = false;
      return model;
    }
    clearLiveSnapshot(model);
    if (deferSampling) {
      model.data = [];
      model.curvesData = [];
      model.pointsData = [];
      model.vectorsData = [];
      model.dataResolution = 0;
      model.targetRevision = 0;
      model.frameRevision = 0;
      model.presentedQuality = "preview";
      model.needsRecompute = true;
      return model;
    }
    const spec = model.compiled.spec;
    const targetParams = [...(model.targetParamValues ?? model.paramValues)];
    if (model.baseZRange === null) {
      model.baseZRange = computeStablePlot3DZRange(model.compiled);
    }
    const extras = samplePlot3DExtras(model.compiled, targetParams);
    model.paramValues = [...targetParams];
    model.targetParamValues = [...targetParams];
    model.data = samplePlot3D(model.compiled, targetParams, spec.resolution, model.baseZRange);
    model.curvesData = extras.curves;
    model.pointsData = extras.points;
    model.vectorsData = extras.vectors;
    model.dataResolution = spec.resolution;
    model.targetRevision = 0;
    model.frameRevision = 0;
    model.presentedQuality = "final";
    model.needsRecompute = false;
    return model;
  }

  private _u(key: string, sourceHash: string, deferSampling = false): Plot3DModel {
    const diag = this._2.diagnostics;
    const trace = diag.isEnabled();
    const tParse = trace ? diag.now() : 0;
    const compiled = parsePlot3D(this._0.source, this._0.parseYaml);
    if (trace) {
      diag.recordStage("parse", diag.now() - tParse, { instanceId: this.instanceId, outcome: "ok", work: compiled.surfaces.length });
    }
    const spec = compiled.spec;
    const paramValues = spec.params.map((param) => param.value);
    const model: Plot3DModel = {
      kind: "plot3d",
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
      view: cloneView3D(spec.view),
      wireframe: spec.wireframe,
      styleOverride: null,
      styleReset: false,
      finishOverride: null,
      finishReset: false,
      colormapReset: false,
      contours: spec.contours === true,
      floorProjection: spec.floorProjection === true,
      hiddenSurfaces: new Set<number>(),
      baseZRange: spec.z !== null ? { ...spec.z } : null,
      data: [],
      curvesData: [],
      pointsData: [],
      vectorsData: [],
      dataResolution: 0,
      liveSnapshot: null,
    };
    if (deferSampling) return model;
    const tSample = trace ? diag.now() : 0;
    model.baseZRange = computeStablePlot3DZRange(compiled);
    const extras = samplePlot3DExtras(compiled, paramValues);
    if (__FASTVIZ_DEV__) console.debug(`[FastViz] sample ${key}`);
    model.data = samplePlot3D(compiled, paramValues, spec.resolution, model.baseZRange);
    model.curvesData = extras.curves;
    model.pointsData = extras.points;
    model.vectorsData = extras.vectors;
    model.dataResolution = spec.resolution;
    if (trace) {
      diag.recordStage("sample", diag.now() - tSample, {
        instanceId: this.instanceId,
        quality: "final",
        outcome: "ok",
        work: spec.resolution,
      });
    }
    return model;
  }

  private _v(model: Plot3DModel): Plot3DLockedTarget {
    if (this._m !== null) {
      return this._m.captureLockedTarget();
    }
    const targetParams = this._j.length > 0
      ? this._j
      : (model.targetParamValues ?? model.paramValues);
    return {
      paramValues: Object.freeze([...targetParams]),
      view: cloneView3D(model.view),
      wireframe: model.wireframe,
      contours: model.contours,
      floorProjection: model.floorProjection,
      styleOverride: model.styleOverride,
      styleReset: model.styleReset === true,
      finishOverride: model.finishOverride,
      finishReset: model.finishReset === true,
      colormapReset: model.colormapReset === true,
      hiddenSurfaces: new Set(model.hiddenSurfaces),
      revision: this._i?.targetRevision ?? 0,
      generation: this._i?.generation ?? (model.mountGeneration ?? 1),
      resolution: model.compiled.spec.resolution,
    };
  }

  private _w(cancel: () => void): () => void {
    this._e.add(cancel);
    return () => {
      this._e.delete(cancel);
    };
  }

  private async _x(
    model: Plot3DModel,
    container: PlotContainerElements,
    target: Plot3DLockedTarget,
  ): Promise<Blob> {
    const resolved = await resolvePlot3DLockedTargetData(model, target, {
      workerPool: this._2.samplingWorker,
      compileKey: this._a,
      isAborted: () => this._h || this._l !== model,
      registerAbort: (cancel) => this._w(cancel),
    });
    if (this._h || this._l !== model) {
      throw new ExportTargetCancelledError("unloaded");
    }

    if (this._m !== null && this._m.matchesLockedTarget(target)) {
      const liveBlob = await this._m.exportBlob(target);
      if (liveBlob !== null) return liveBlob;
    }

    const theme = this._2.theme.current;
    const settings = this._2.settings();
    const spec = model.compiled.spec;
    const lockedModelView: Plot3DModel = {
      ...model,
      paramValues: [...target.paramValues],
      view: target.view,
      wireframe: target.wireframe,
      contours: target.contours,
      floorProjection: target.floorProjection,
      styleOverride: target.styleOverride,
      styleReset: target.styleReset,
      finishOverride: target.finishOverride,
      finishReset: target.finishReset,
      colormapReset: target.colormapReset,
      hiddenSurfaces: new Set(target.hiddenSurfaces),
    };
    const activeStyle = resolvePlot3DStyle(lockedModelView, settings.defaultPlotStyle);
    const activeFinish = resolvePlot3DFinish(lockedModelView, settings.defaultPlot3DFinish);
    const activeColormap = resolvePlot3DColormap(lockedModelView, settings.defaultPlotStyle);
    const width = container.stage.clientWidth || container.root.clientWidth || 640;
    const zRange = resolvePlot3DBounds(
      spec,
      resolved.data,
      resolved.curvesData,
      resolved.pointsData,
      resolved.vectorsData,
      model.baseZRange,
    ).z;

    const canvas = createEl("canvas");
    const context = canvas.getContext("2d");
    if (context === null) {
      throw new ExportTargetCancelledError("unavailable");
    }
    paintSurfaces(
      context,
      width,
      spec.height,
      resolved.data,
      zRange,
      target.view,
      theme,
      activeColormap,
      target.wireframe,
      activeStyle,
      {
        spec,
        hiddenSurfaces: lockedModelView.hiddenSurfaces,
        curvesData: resolved.curvesData,
        pointsData: resolved.pointsData,
        vectorsData: resolved.vectorsData,
        finish: activeFinish,
        contours: target.contours,
        floorProjection: target.floorProjection,
      },
    );
    return canvasToPngBlob(canvas, theme.backgroundColor);
  }

  private async _y(): Promise<void> {
    const model = this._l;
    const container = this._k;
    if (model === null || container === null || this._h) return;
    await this._d.run(async () => {
      const target = this._v(model);
      await copyStaticPngWithFallback({
        app: this._0.app,
        sourcePath: this._0.sourcePath,
        sourceHash: model.sourceHash,
        layer: container.staticLayer,
        backgroundColor: this._2.theme.current.backgroundColor,
        getBlob: () => this._x(model, container, target),
        shouldAbort: () => this._h || this._l !== model,
        isMobile: this._2.isMobile,
        logLabel: "PNG",
      });
    }, { root: container.root, toolbar: container.toolbar });
  }

  private async _z(annotated = false): Promise<void> {
    const model = this._l;
    const container = this._k;
    if (model === null || container === null || this._h) return;
    await this._d.run(async () => {
      const target = this._v(model);
      const theme = this._2.theme.current;
      const annotatedConfig = annotated ? buildAnnotatedExportConfig(container.root, theme) : undefined;
      await exportStaticPngToVault({
        app: this._0.app,
        sourcePath: this._0.sourcePath,
        sourceHash: model.sourceHash,
        layer: container.staticLayer,
        backgroundColor: theme.backgroundColor,
        annotated: annotatedConfig,
        getBlob: () => this._x(model, container, target),
        shouldAbort: () => this._h || this._l !== model,
        logLabel: "PNG",
      });
    }, { root: container.root, toolbar: container.toolbar });
  }

  private async _A(): Promise<void> {
    const model = this._l;
    const container = this._k;
    if (model === null || this._h) return;
    await this._d.run(async () => {
      const target = this._v(model);
      try {
        await resolvePlot3DLockedTargetData(model, target, {
          workerPool: this._2.samplingWorker,
          compileKey: this._a,
          isAborted: () => this._h || this._l !== model,
          registerAbort: (cancel) => this._w(cancel),
        });
      } catch (error) {
        if (error instanceof ExportTargetCancelledError) {
          if (error.reason !== "unloaded") new Notice(error.message);
          return;
        }
        const message = error instanceof Error ? error.message : String(error);
        new Notice(getUiStrings().notices.saveFailed(message));
        return;
      }
      if (this._h || this._l !== model) return;

      const overrides = buildPlot3DSaveOverrides(model, target);
      const allowedChanges = buildPlot3DAllowedChanges(model, target);
      let fullCandidate: string;
      try {
        fullCandidate = stringifyYaml(plot3dToYamlObject(model.compiled.spec, overrides)).trimEnd();
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        new Notice(getUiStrings().notices.saveFailed(message));
        return;
      }
      const plan = planPlot3DSave(this._0.source, allowedChanges, fullCandidate, this._0.parseYaml);
      if (plan.mode === "invalid") {
        new Notice(getUiStrings().notices.saveFailed(plan.validation?.summary ?? "候选配置复验失败"));
        return;
      }
      const validateCandidate = (candidate: string) => validatePlot3DCandidate(
        this._0.source,
        candidate,
        this._0.parseYaml,
        allowedChanges,
      );
      const getSectionInfo = this._0.getSectionInfo;
      if (this._0.disableSaveToBlock === true || getSectionInfo === undefined) return;
      if (plan.mode === "needs-preview") {
        await saveViewWithPreview(
          this._0.app,
          this._0.sourcePath,
          getSectionInfo,
          this._0.source,
          plan.candidateBody,
          "plot3d",
          { reasonText: plan.reasonText, isL1ToL2: plan.reason === "l1-to-l2", validateCandidate },
        );
        return;
      }
      await saveViewToBlock(
        this._0.app,
        this._0.sourcePath,
        getSectionInfo,
        this._0.source,
        plan.candidateBody,
        "plot3d",
        { validateCandidate },
      );
    }, { root: container?.root, toolbar: container?.toolbar });
  }

  private _B(spec: ReturnType<typeof parsePlot3D>["spec"]): string {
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

  private _C(spec: ReturnType<typeof parsePlot3D>["spec"]): string {
    const formulas = spec.surfaces.map((surface) => surface.type === "explicit"
      ? `z = ${surface.z}`
      : surface.type === "implicit"
        ? (surface.expr.includes("=") ? surface.expr : `${surface.expr} = ${surface.iso ?? 0}`)
        : `x = ${surface.x}, y = ${surface.y}, z = ${surface.z}`);
    const range = (value: { min: number; max: number }): string => `[${formatRangeBoundText(value.min)}, ${formatRangeBoundText(value.max)}]`;
    const body = formulas.length > 0 ? formulas.join("；") : this._B(spec);
    return `3D 空间图：${body}；x ∈ ${range(spec.x)}；y ∈ ${range(spec.y)}`;
  }
}
