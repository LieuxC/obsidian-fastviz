import type { ReadoutValue } from "../../core/types";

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
  const root = parent.createEl("div", { cls: `fastviz fastviz-${options.kind}` });

  const header = root.createEl("div", { cls: "fastviz-header" });
  const headerLeft = header.createEl("div", { cls: "fastviz-header-meta" });

  let title: HTMLSpanElement | null = null;
  if (options.title !== null) {
    title = headerLeft.createEl("span", { cls: "fastviz-title", text: options.title });
  } else if (options.subtitle !== undefined && options.subtitle !== null) {
    headerLeft.createEl("span", { cls: "fastviz-subtitle", text: options.subtitle });
  }

  const toolbar = header.createEl("div", { cls: "fastviz-toolbar" });

  const stage = root.createEl("div", {
    cls: "fastviz-stage",
    attr: { "aria-label": options.ariaLabel },
  });
  stage.tabIndex = 0;
  stage.style.height = `${options.height}px`;

  const staticLayer = stage.createEl("div", { cls: "fastviz-static" });
  const liveLayer = stage.createEl("div", { cls: "fastviz-live" });
  liveLayer.hidden = true;
  const hint = stage.createEl("div", { cls: "fastviz-hint" });
  hint.hidden = true;
  const badge = stage.createEl("span", { cls: "fastviz-badge" });
  badge.hidden = true;

  const readoutBar = root.createEl("div", {
    cls: "fastviz-readout-bar",
    attr: { "aria-live": "polite" },
  });
  readoutBar.hidden = true;

  const params = root.createEl("div", { cls: "fastviz-params" });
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
    const chip = bar.createEl("div", { cls: "fastviz-readout-item" });
    chip.createEl("span", { cls: "fastviz-readout-label", text: item.label });
    chip.createEl("span", { cls: "fastviz-readout-value", text: item.formatted });
  }
  bar.hidden = false;
}
