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
  const doc = parent.ownerDocument;
  const root = doc.createElement("div");
  root.className = `fastviz fastviz-${options.kind}`;

  const header = doc.createElement("div");
  header.className = "fastviz-header";

  const headerLeft = doc.createElement("div");
  headerLeft.className = "fastviz-header-meta";

  let title: HTMLSpanElement | null = null;
  if (options.title !== null) {
    title = doc.createElement("span");
    title.className = "fastviz-title";
    title.textContent = options.title;
    headerLeft.append(title);
  } else if (options.subtitle !== undefined && options.subtitle !== null) {
    const formulaChip = doc.createElement("span");
    formulaChip.className = "fastviz-subtitle";
    formulaChip.textContent = options.subtitle;
    headerLeft.append(formulaChip);
  }

  const toolbar = doc.createElement("div");
  toolbar.className = "fastviz-toolbar";
  header.append(headerLeft, toolbar);

  const stage = doc.createElement("div");
  stage.className = "fastviz-stage";
  stage.tabIndex = 0;
  stage.style.height = `${options.height}px`;
  stage.setAttribute("aria-label", options.ariaLabel);

  const staticLayer = doc.createElement("div");
  staticLayer.className = "fastviz-static";
  const liveLayer = doc.createElement("div");
  liveLayer.className = "fastviz-live";
  liveLayer.hidden = true;
  const hint = doc.createElement("div");
  hint.className = "fastviz-hint";
  hint.hidden = true;
  const badge = doc.createElement("span");
  badge.className = "fastviz-badge";
  badge.hidden = true;
  stage.append(staticLayer, liveLayer, hint, badge);

  const readoutBar = doc.createElement("div");
  readoutBar.className = "fastviz-readout-bar";
  readoutBar.hidden = true;
  readoutBar.setAttribute("aria-live", "polite");

  const params = doc.createElement("div");
  params.className = "fastviz-params";
  params.hidden = true;

  root.append(header, stage, readoutBar, params);
  parent.replaceChildren(root);
  return { root, header, title, toolbar, stage, staticLayer, liveLayer, hint, badge, readoutBar, params };
}

export function updateReadoutBar(bar: HTMLDivElement, items: readonly ReadoutValue[]): void {
  if (items.length === 0) {
    bar.replaceChildren();
    bar.hidden = true;
    return;
  }
  const doc = bar.ownerDocument;
  const chips = items.map((item) => {
    const chip = doc.createElement("div");
    chip.className = "fastviz-readout-item";
    const label = doc.createElement("span");
    label.className = "fastviz-readout-label";
    label.textContent = item.label;
    const value = doc.createElement("span");
    value.className = "fastviz-readout-value";
    value.textContent = item.formatted;
    chip.append(label, value);
    return chip;
  });
  bar.replaceChildren(...chips);
  bar.hidden = false;
}
