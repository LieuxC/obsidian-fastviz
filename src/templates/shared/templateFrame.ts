import type { Diagnostics } from "../../core/runtime/diagnostics";
import type { FrameScheduler } from "../../core/runtime/frameScheduler";
import type { VisibilityManager } from "../../core/runtime/visibility";
import type { PlotStyle, ReadoutValue, ThemeInfo } from "../../core/types";
import { applyCssProps } from "../../render/svg/svgUtil";
import { applyUiSemanticTheme } from "../../render/theme";
import { observeCardContainer, updateReadoutBar } from "../../render/ui/container";
import { createToolbar, type ToolbarHandle } from "../../render/ui/toolbar";
import { SvgViewportController, type SvgNaturalBox } from "./svgViewport";

export type TemplateViewportMode = "svg-camera" | "custom";

let templateSrDescCounter = 0;

export interface TemplateFrameOptions {
  /** CSS modifier suffix for the template root, e.g. "venn", "tree", "ds", "mem", "matrix". */
  kind: string;
  title?: string | null;
  subtitle?: string | null;
  ariaLabel: string;
  height?: number;
  minHeight?: number;
  maxHeight?: number;
  style?: PlotStyle;
  onStyleChange?: (style: PlotStyle) => void;
  onReset?: () => void;
  onCopyPng?: () => void;
  onExportPng?: (options?: { annotated?: boolean }) => void;
  onSave?: () => void;
  diagnostics?: Diagnostics;
  scheduler?: FrameScheduler;
  visibility?: VisibilityManager;
  isMobile?: boolean;
  showZoomHud?: boolean;
  /**
   * "svg-camera" (default): attaches SvgViewportController (viewBox pan/zoom).
   * "custom": lets the view manage its own world-space camera & pointer/wheel interactions.
   */
  viewportMode?: TemplateViewportMode;
}

export interface TemplateFrameElements<TViewport extends SvgViewportController | null = SvgViewportController> {
  root: HTMLDivElement;
  header: HTMLDivElement;
  titleEl: HTMLSpanElement | null;
  subtitleEl: HTMLSpanElement | null;
  summaryBar: HTMLDivElement;
  toolbar: HTMLDivElement;
  toolbarHandle: ToolbarHandle;
  stage: HTMLDivElement;
  staticLayer: HTMLDivElement;
  legendBar: HTMLDivElement;
  readoutBar: HTMLDivElement;
  controls: HTMLDivElement;
  statusBar: HTMLDivElement;
  viewport: TViewport;
  mountSvg(svg: SVGSVGElement, box: SvgNaturalBox, preserveCamera?: boolean): void;
  setStyle(style: PlotStyle): void;
  setTheme(theme: ThemeInfo): void;
  setReadouts(items: readonly ReadoutValue[]): void;
  setSubtitle(text: string | null): void;
  dispose(): void;
}

export function createTemplateFrame(
  host: HTMLElement,
  options: TemplateFrameOptions & { viewportMode: "custom" },
): TemplateFrameElements<null>;
export function createTemplateFrame(
  host: HTMLElement,
  options: TemplateFrameOptions,
): TemplateFrameElements<SvgViewportController>;
export function createTemplateFrame(
  host: HTMLElement,
  options: TemplateFrameOptions,
): TemplateFrameElements<SvgViewportController | null> {
  host.replaceChildren();
  const root = host.createDiv({
    cls: `fastviz fastviz-template fastviz-tpl-${options.kind}`,
  });
  const initialStyle: PlotStyle = options.style ?? "fresh";
  root.dataset.plotStyle = initialStyle;

  const header = root.createDiv({ cls: "fastviz-header" });
  const headerMeta = header.createDiv({ cls: "fastviz-header-meta" });

  let titleEl: HTMLSpanElement | null = null;
  let subtitleEl: HTMLSpanElement | null = null;
  const trimmedTitle = options.title !== undefined && options.title !== null ? options.title.trim() : "";
  if (trimmedTitle.length > 0) {
    titleEl = headerMeta.createSpan({ cls: "fastviz-title", text: options.title as string });
  } else {
    headerMeta.hidden = true;
    header.classList.add("is-titleless");
  }

  let viewportRef: SvgViewportController | null = null;

  const toolbar = header.createDiv({ cls: "fastviz-toolbar" });
  const toolbarHandle = createToolbar(toolbar, {
    kind: "template",
    diagnostics: options.diagnostics,
    style: initialStyle,
    onStyleChange: options.onStyleChange !== undefined
      ? (nextStyle) => {
        root.dataset.plotStyle = nextStyle;
        options.onStyleChange?.(nextStyle);
      }
      : undefined,
    onResetView: options.onReset !== undefined
      ? () => {
        viewportRef?.reset();
        options.onReset?.();
      }
      : undefined,
    onCopyPng: options.onCopyPng,
    onExportPng: options.onExportPng !== undefined ? () => options.onExportPng?.() : undefined,
    onExportAnnotatedPng: options.onExportPng !== undefined ? () => options.onExportPng?.({ annotated: true }) : undefined,
    onSaveView: options.onSave,
  });

  const summaryBar = root.createDiv({ cls: "fastviz-summary" });
  const trimmedSubtitle = options.subtitle !== undefined && options.subtitle !== null ? options.subtitle.trim() : "";
  if (trimmedSubtitle.length > 0) {
    subtitleEl = summaryBar.createSpan({ cls: "fastviz-subtitle", text: options.subtitle as string });
    summaryBar.hidden = false;
  } else {
    summaryBar.hidden = true;
  }

  const srDescriptionId = `fastviz-sr-tpl-${++templateSrDescCounter}`;
  root.createSpan({
    cls: "fastviz-sr-only",
    text: options.ariaLabel,
    attr: { id: srDescriptionId },
  });

  const stage = root.createDiv({
    cls: "fastviz-stage fastviz-template-stage",
    attr: { role: "region", "aria-labelledby": srDescriptionId },
  });
  if (stage.dataset !== undefined) {
    stage.dataset.fvAriaDescId = srDescriptionId;
  }
  stage.tabIndex = 0;

  const staticLayer = stage.createDiv({ cls: "fastviz-static" });

  let viewport: SvgViewportController | null = null;
  if (options.viewportMode === "custom") {
    const stageProps: Record<string, string> = {};
    if (options.height !== undefined) {
      stageProps["--fv-stage-height"] = `${options.height}px`;
    }
    if (options.minHeight !== undefined) {
      stageProps["--fv-stage-min-height"] = `${options.minHeight}px`;
    }
    if (Object.keys(stageProps).length > 0) {
      applyCssProps(stage, stageProps);
    }
  } else {
    viewport = new SvgViewportController({
      stage,
      staticLayer,
      explicitHeight: options.height,
      minHeight: options.minHeight,
      maxHeight: options.maxHeight,
      scheduler: options.scheduler,
      visibility: options.visibility,
      diagnostics: options.diagnostics,
      isMobile: options.isMobile,
      showZoomHud: options.showZoomHud,
      externalWidthObserver: true,
    });
    viewportRef = viewport;
  }

  const legendBar = root.createDiv({ cls: "fastviz-legend-bar" });
  legendBar.hidden = true;

  const readoutBar = root.createDiv({
    cls: "fastviz-readout-bar",
    attr: { "aria-live": "polite" },
  });
  readoutBar.hidden = true;

  const controls = root.createDiv({ cls: "fastviz-template-controls" });

  const statusBar = root.createDiv({ cls: "fastviz-status-bar" });
  statusBar.hidden = true;

  const stopCardObserver = observeCardContainer(
    root,
    (width) => {
      viewport?.handleContainerWidth(width);
      toolbarHandle.syncLayout?.();
    },
    options.diagnostics,
  );
  let disposed = false;

  return {
    root,
    header,
    titleEl,
    subtitleEl,
    summaryBar,
    toolbar,
    toolbarHandle,
    stage,
    staticLayer,
    legendBar,
    readoutBar,
    controls,
    statusBar,
    viewport,
    mountSvg(svg: SVGSVGElement, box: SvgNaturalBox, preserveCamera = false): void {
      if (disposed) return;
      if (viewport !== null) {
        viewport.attachSvg(svg, box, preserveCamera);
        return;
      }
      applyCssProps(svg, { width: "100%", height: "100%" });
      if (svg.parentElement !== staticLayer) {
        staticLayer.replaceChildren(svg);
      }
    },
    setStyle(style: PlotStyle): void {
      if (disposed) return;
      root.dataset.plotStyle = style;
      toolbarHandle.setStyle(style);
    },
    setTheme(theme: ThemeInfo): void {
      if (disposed) return;
      applyUiSemanticTheme(root, theme);
    },
    setReadouts(items: readonly ReadoutValue[]): void {
      if (disposed) return;
      updateReadoutBar(readoutBar, items);
    },
    setSubtitle(text: string | null): void {
      if (disposed) return;
      if (text === null || text.trim().length === 0) {
        subtitleEl?.remove();
        subtitleEl = null;
        summaryBar.hidden = true;
        return;
      }
      if (subtitleEl === null) {
        subtitleEl = summaryBar.createSpan({ cls: "fastviz-subtitle", text });
      } else {
        subtitleEl.textContent = text;
      }
      summaryBar.hidden = false;
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      stopCardObserver();
      viewport?.dispose();
      toolbarHandle();
      root.remove();
    },
  };
}
