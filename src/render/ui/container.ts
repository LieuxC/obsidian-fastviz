import type { Diagnostics } from "../../core/runtime/diagnostics";
import type { ResourceBag } from "../../core/runtime/resourceBag";
import type { ReadoutValue } from "../../core/types";
import { applyCssProps } from "../svg/svgUtil";

export type CardWidthTier = "narrow" | "medium" | "wide";

export const CARD_NARROW_MAX_PX = 480;
export const CARD_MEDIUM_MAX_PX = 720;

export function resolveCardWidthTier(width: number): CardWidthTier {
  if (width < CARD_NARROW_MAX_PX) return "narrow";
  if (width < CARD_MEDIUM_MAX_PX) return "medium";
  return "wide";
}

export function isContainerZeroWidth(stage: HTMLElement, root?: HTMLElement): boolean {
  if (stage.hidden === true || root?.hidden === true) return true;
  if (stage.style?.display === "none" || root?.style?.display === "none") return true;
  if (stage.clientWidth > 0 || (root !== undefined && root.clientWidth > 0)) return false;
  const win = stage.ownerDocument?.defaultView;
  if (win !== null && win !== undefined && typeof win.getComputedStyle === "function" && typeof stage.getBoundingClientRect === "function") {
    return stage.getBoundingClientRect().width === 0;
  }
  return false;
}

function readContentInlineWidth(el: HTMLElement, entry?: ResizeObserverEntry): number {
  const boxSize = entry?.contentBoxSize;
  if (boxSize !== undefined && boxSize.length > 0 && boxSize[0] !== undefined && boxSize[0].inlineSize > 0) {
    return boxSize[0].inlineSize;
  }
  if (entry !== undefined && entry.contentRect.width > 0) return entry.contentRect.width;
  return el.clientWidth;
}

export function observeCardContainer(
  root: HTMLElement,
  onWidthChange?: (width: number, tier: CardWidthTier) => void,
  diagnostics?: Diagnostics,
): () => void {
  const win = root.ownerDocument?.defaultView ?? null;
  let lastWidth = -1;
  let rafId: number | null = null;
  let pendingWidth: number | null = null;
  let disposed = false;

  const applyWidth = (rawWidth: number): void => {
    if (disposed) return;
    const rounded = Math.round(rawWidth);
    if (!(rounded > 0) || rounded === lastWidth) return;
    lastWidth = rounded;
    const tier = resolveCardWidthTier(rounded);
    root.dataset.fvWidthTier = tier;
    root.classList.toggle("is-fv-narrow", tier === "narrow");
    root.classList.toggle("is-fv-medium", tier === "medium");
    root.classList.toggle("is-fv-wide", tier === "wide");
    onWidthChange?.(rounded, tier);
  };

  const scheduleWidth = (rawWidth: number): void => {
    if (disposed || !(rawWidth > 0)) return;
    pendingWidth = rawWidth;
    if (rafId !== null) return;
    if (win !== null && typeof win.requestAnimationFrame === "function") {
      rafId = win.requestAnimationFrame(() => {
        rafId = null;
        const w = pendingWidth;
        pendingWidth = null;
        if (w !== null) applyWidth(w);
      });
    } else {
      const w = pendingWidth;
      pendingWidth = null;
      if (w !== null) applyWidth(w);
    }
  };

  if (root.clientWidth > 0) applyWidth(root.clientWidth);

  const ResizeObserverCtor = win !== null
    ? (win as Window & { ResizeObserver?: typeof ResizeObserver }).ResizeObserver
    : undefined;
  let observer: ResizeObserver | null = null;
  if (typeof ResizeObserverCtor === "function") {
    observer = new ResizeObserverCtor((entries) => {
      const width = readContentInlineWidth(root, entries[0]);
      if (width > 0) scheduleWidth(width);
    });
    observer.observe(root);
    diagnostics?.inc("observers");
  }

  return () => {
    if (disposed) return;
    disposed = true;
    if (rafId !== null && win !== null && typeof win.cancelAnimationFrame === "function") {
      win.cancelAnimationFrame(rafId);
    }
    rafId = null;
    pendingWidth = null;
    if (observer !== null) {
      observer.disconnect();
      observer = null;
      diagnostics?.dec("observers");
    }
  };
}

let srDescCounter = 0;

function nextSrDescriptionId(): string {
  srDescCounter += 1;
  return `fastviz-sr-${srDescCounter}`;
}

export interface PlotContainerElements {
  root: HTMLDivElement;
  header: HTMLDivElement;
  title: HTMLSpanElement | null;
  summaryBar: HTMLDivElement;
  toolbar: HTMLDivElement;
  stage: HTMLDivElement;
  srDescriptionId: string;
  staticLayer: HTMLDivElement;
  liveLayer: HTMLDivElement;
  hint: HTMLDivElement;
  badge: HTMLSpanElement;
  legendBar: HTMLDivElement;
  readoutBar: HTMLDivElement;
  params: HTMLDivElement;
  statusBar: HTMLDivElement;
  dispose: () => void;
}

export interface PlotContainerOptions {
  kind: "plot3d" | "plot";
  height: number;
  title: string | null;
  subtitle?: string | null;
  ariaLabel: string;
  resources?: ResourceBag;
}

export function syncHeaderToolbarOverflow(header: HTMLElement, toolbar: HTMLElement): void {
  const headerW = header.clientWidth;
  if (!(headerW > 0)) return;
  toolbar.classList.remove("is-toolbar-compact");
  const metaEl = header.querySelector<HTMLElement>(".fastviz-header-meta");
  const metaHidden = metaEl === null || metaEl.hidden;
  const minTitleSpace = metaHidden ? 0 : Math.min(200, Math.round(headerW * 0.35));
  if (toolbar.scrollWidth > headerW - minTitleSpace - 24) {
    toolbar.classList.add("is-toolbar-compact");
  }
}

export function createPlotContainer(parent: HTMLElement, options: PlotContainerOptions): PlotContainerElements {
  parent.replaceChildren();
  const root = parent.createDiv({ cls: `fastviz fastviz-${options.kind}` });

  const header = root.createDiv({ cls: "fastviz-header" });
  const headerLeft = header.createDiv({ cls: "fastviz-header-meta" });

  let title: HTMLSpanElement | null = null;
  const trimmedTitle = options.title !== null ? options.title.trim() : "";
  const trimmedSub = options.subtitle !== undefined && options.subtitle !== null ? options.subtitle.trim() : "";
  if (trimmedTitle.length > 0) {
    title = headerLeft.createSpan({ cls: "fastviz-title", text: options.title as string });
  } else if (trimmedSub.length > 0) {
    headerLeft.createSpan({ cls: "fastviz-subtitle", text: options.subtitle as string });
  } else {
    headerLeft.hidden = true;
    header.classList.add("is-titleless");
  }

  const toolbar = header.createDiv({ cls: "fastviz-toolbar" });

  const summaryBar = root.createDiv({ cls: "fastviz-summary" });
  summaryBar.hidden = true;

  const srDescriptionId = nextSrDescriptionId();
  root.createSpan({
    cls: "fastviz-sr-only",
    text: options.ariaLabel,
    attr: { id: srDescriptionId },
  });

  const stage = root.createDiv({
    cls: "fastviz-stage",
    attr: { "aria-labelledby": srDescriptionId },
  });
  if (stage.dataset !== undefined) {
    stage.dataset.fvAriaDescId = srDescriptionId;
  }
  stage.tabIndex = 0;
  applyCssProps(stage, { "--fv-stage-height": `${options.height}px` });

  const staticLayer = stage.createDiv({ cls: "fastviz-static" });
  const liveLayer = stage.createDiv({ cls: "fastviz-live" });
  liveLayer.hidden = true;
  const badge = stage.createSpan({ cls: "fastviz-badge" });
  badge.hidden = true;

  const legendBar = root.createDiv({ cls: "fastviz-legend-bar" });
  legendBar.hidden = true;

  const readoutBar = root.createDiv({
    cls: "fastviz-readout-bar",
    attr: { "aria-live": "polite" },
  });
  readoutBar.hidden = true;

  const params = root.createDiv({ cls: "fastviz-params" });
  params.hidden = true;

  const statusBar = root.createDiv({ cls: "fastviz-status-bar" });
  statusBar.hidden = true;
  const hint = statusBar.createDiv({ cls: "fastviz-hint" });
  hint.hidden = true;

  const stopObserver = observeCardContainer(root, () => {
    syncHeaderToolbarOverflow(header, toolbar);
  });
  options.resources?.add(stopObserver);

  return {
    root,
    header,
    title,
    summaryBar,
    toolbar,
    stage,
    srDescriptionId,
    staticLayer,
    liveLayer,
    hint,
    badge,
    legendBar,
    readoutBar,
    params,
    statusBar,
    dispose: stopObserver,
  };
}

export function updateReadoutBar(bar: HTMLDivElement, items: readonly ReadoutValue[]): void {
  bar.replaceChildren();
  if (items.length === 0) {
    bar.hidden = true;
    return;
  }
  for (const item of items) {
    const cls = item.status === "warning"
      ? "fastviz-readout-item is-warning"
      : item.status === "error"
        ? "fastviz-readout-item is-error"
        : "fastviz-readout-item";
    const chip = bar.createDiv({
      cls,
      title: item.title,
      ...(item.status !== undefined ? { attr: { "data-status": item.status } } : {}),
    });
    chip.createSpan({ cls: "fastviz-readout-label", text: item.label });
    chip.createSpan({ cls: "fastviz-readout-value", text: item.formatted });
  }
  bar.hidden = false;
}
