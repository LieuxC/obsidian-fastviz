import type { ReadoutValue } from "../../core/types";
import { applyCssProps } from "../svg/svgUtil";

export interface PlotContainerElements {
  root: HTMLDivElement;
  header: HTMLDivElement;
  title: HTMLSpanElement | null;
  toolbar: HTMLDivElement;
  stage: HTMLDivElement;
  staticLayer: HTMLDivElement;
  liveLayer: HTMLDivElement;
  hint: HTMLDivElement;
  badge: HTMLSpanElement;
  readoutBar: HTMLDivElement;
  params: HTMLDivElement;
}

export interface PlotContainerOptions {
  kind: "plot3d" | "plot";
  height: number;
  title: string | null;
  subtitle?: string | null;
  ariaLabel: string;
}

export function createPlotContainer(parent: HTMLElement, options: PlotContainerOptions): PlotContainerElements {
  parent.replaceChildren();
  const root = parent.createDiv({ cls: `fastviz fastviz-${options.kind}` });

  const header = root.createDiv({ cls: "fastviz-header" });
  const headerLeft = header.createDiv({ cls: "fastviz-header-meta" });

  let title: HTMLSpanElement | null = null;
  if (options.title !== null) {
    title = headerLeft.createSpan({ cls: "fastviz-title", text: options.title });
  } else if (options.subtitle !== undefined && options.subtitle !== null) {
    headerLeft.createSpan({ cls: "fastviz-subtitle", text: options.subtitle });
  }

  const toolbar = header.createDiv({ cls: "fastviz-toolbar" });

  const stage = root.createDiv({
    cls: "fastviz-stage",
    attr: { "aria-label": options.ariaLabel },
  });
  stage.tabIndex = 0;
  applyCssProps(stage, { "--fv-stage-height": `${options.height}px` });

  const staticLayer = stage.createDiv({ cls: "fastviz-static" });
  const liveLayer = stage.createDiv({ cls: "fastviz-live" });
  liveLayer.hidden = true;
  const hint = stage.createDiv({ cls: "fastviz-hint" });
  hint.hidden = true;
  const badge = stage.createSpan({ cls: "fastviz-badge" });
  badge.hidden = true;

  const readoutBar = root.createDiv({
    cls: "fastviz-readout-bar",
    attr: { "aria-live": "polite" },
  });
  readoutBar.hidden = true;

  const params = root.createDiv({ cls: "fastviz-params" });
  params.hidden = true;

  return { root, header, title, toolbar, stage, staticLayer, liveLayer, hint, badge, readoutBar, params };
}

export function updateReadoutBar(bar: HTMLDivElement, items: readonly ReadoutValue[]): void {
  bar.replaceChildren();
  if (items.length === 0) {
    bar.hidden = true;
    return;
  }
  for (const item of items) {
    const chip = bar.createDiv({ cls: "fastviz-readout-item" });
    chip.createSpan({ cls: "fastviz-readout-label", text: item.label });
    chip.createSpan({ cls: "fastviz-readout-value", text: item.formatted });
  }
  bar.hidden = false;
}
