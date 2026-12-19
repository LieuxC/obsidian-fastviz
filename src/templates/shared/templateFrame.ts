import type { Diagnostics } from "../../core/runtime/diagnostics";
import type { FrameScheduler } from "../../core/runtime/frameScheduler";
import type { VisibilityManager } from "../../core/runtime/visibility";
import type { PlotStyle, ReadoutValue } from "../../core/types";
import { applyCssProps } from "../../render/svg/svgUtil";
import { updateReadoutBar } from "../../render/ui/container";
import { createToolbar, type ToolbarHandle } from "../../render/ui/toolbar";
import { SvgViewportController, type SvgNaturalBox } from "./svgViewport";

export type TemplateViewportMode = "svg-camera" | "custom";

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
  onExportPng?: () => void;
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
  toolbar: HTMLDivElement;
  toolbarHandle: ToolbarHandle;
  stage: HTMLDivElement;
  staticLayer: HTMLDivElement;
  readoutBar: HTMLDivElement;
  controls: HTMLDivElement;
  viewport: TViewport;
  mountSvg(svg: SVGSVGElement, box: SvgNaturalBox, preserveCamera?: boolean): void;
  setStyle(style: PlotStyle): void;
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
  if (options.title !== undefined && options.title !== null && options.title.length > 0) {
    titleEl = headerMeta.createSpan({ cls: "fastviz-title", text: options.title });
  }
  if (options.subtitle !== undefined && options.subtitle !== null && options.subtitle.length > 0) {
    subtitleEl = headerMeta.createSpan({ cls: "fastviz-subtitle", text: options.subtitle });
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
    onExportPng: options.onExportPng,
    onSaveView: options.onSave,
  });

  const stage = root.createDiv({
    cls: "fastviz-stage fastviz-template-stage",
    attr: { "aria-label": options.ariaLabel },
  });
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
    });
    viewportRef = viewport;
  }

  const readoutBar = root.createDiv({
    cls: "fastviz-readout-bar",
    attr: { "aria-live": "polite" },
  });
  readoutBar.hidden = true;

  const controls = root.createDiv({ cls: "fastviz-template-controls" });

  let disposed = false;

  return {
    root,
    header,
    titleEl,
    subtitleEl,
    toolbar,
    toolbarHandle,
    stage,
    staticLayer,
    readoutBar,
    controls,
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
    setReadouts(items: readonly ReadoutValue[]): void {
      if (disposed) return;
      updateReadoutBar(readoutBar, items);
    },
    setSubtitle(text: string | null): void {
      if (disposed) return;
      if (text === null || text.length === 0) {
        subtitleEl?.remove();
        subtitleEl = null;
        return;
      }
      if (subtitleEl === null) {
        subtitleEl = headerMeta.createSpan({ cls: "fastviz-subtitle", text });
      } else {
        subtitleEl.textContent = text;
      }
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      viewport?.dispose();
      toolbarHandle();
      root.remove();
    },
  };
}
