import type { Diagnostics } from "../../core/runtime/diagnostics";
import { ResourceBag } from "../../core/runtime/resourceBag";
import { PLOT_STYLES, type PlotStyle } from "../../core/types";
import { PLOT_STYLE_LABELS } from "../styles";
import { createSvgElement, setSvgAttributes } from "../svg/svgUtil";

export interface ToolbarOptions {
  onResetView(): void;
  onExportPng(): void;
  onSaveView?: () => void;
  onEqualizeAspect?: () => void;
  wireframe?: boolean;
  onToggleWireframe?: (enabled: boolean) => void;
  style?: PlotStyle;
  onStyleChange?: (style: PlotStyle) => void;
  diagnostics?: Diagnostics;
  kind?: "plot3d" | "plot";
}

export interface ToolbarHandle {
  (): void;
  setStyle(style: PlotStyle): void;
}

function makeIcon(doc: Document, pathData: string): SVGSVGElement {
  const svg = createSvgElement(doc, "svg");
  svg.classList.add("fastviz-icon");
  setSvgAttributes(svg, {
    viewBox: "0 0 16 16",
    width: 13,
    height: 13,
    fill: "none",
    stroke: "currentColor",
    "stroke-width": 1.5,
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "aria-hidden": "true",
  });
  const path = createSvgElement(doc, "path");
  path.setAttribute("d", pathData);
  svg.append(path);
  return svg;
}

function createIconButton(
  doc: Document,
  label: string,
  ariaLabel: string,
  iconPath: string,
): HTMLButtonElement {
  const button = doc.createElement("button");
  button.type = "button";
  button.className = "fastviz-tool-button";
  button.title = ariaLabel;
  button.setAttribute("aria-label", ariaLabel);
  const text = doc.createElement("span");
  text.textContent = label;
  button.append(makeIcon(doc, iconPath), text);
  return button;
}

export function createToolbar(parent: HTMLDivElement, options: ToolbarOptions): ToolbarHandle {
  const doc = parent.ownerDocument;
  const resources = new ResourceBag(options.diagnostics);
  const chartLabel = options.kind === "plot" ? "2D 函数图" : "3D 图";
  const items: HTMLElement[] = [];

  let styleSelect: HTMLSelectElement | null = null;
  if (options.onStyleChange !== undefined) {
    const select = doc.createElement("select");
    select.className = "fastviz-style-select";
    select.title = "切换图表配色风格";
    select.setAttribute("aria-label", `切换${chartLabel}配色风格`);
    for (const styleId of PLOT_STYLES) {
      const opt = doc.createElement("option");
      opt.value = styleId;
      opt.textContent = PLOT_STYLE_LABELS[styleId];
      if (styleId === (options.style ?? "fresh")) opt.selected = true;
      select.append(opt);
    }
    resources.listen(select, "change", () => {
      const value = select.value as PlotStyle;
      if ((PLOT_STYLES as readonly string[]).includes(value)) {
        options.onStyleChange?.(value);
      }
    });
    styleSelect = select;
    items.push(select);
  }

  if (options.onToggleWireframe !== undefined) {
    let active = options.wireframe ?? false;
    const wireBtn = createIconButton(
      doc,
      "网格",
      "切换曲面网格线显示",
      "M2 3.5h12M2 8h12M2 12.5h12M3.5 2v12M8 2v12M12.5 2v12",
    );
    wireBtn.setAttribute("aria-pressed", String(active));
    if (active) wireBtn.classList.add("is-active");
    resources.listen(wireBtn, "click", () => {
      active = !active;
      wireBtn.setAttribute("aria-pressed", String(active));
      wireBtn.classList.toggle("is-active", active);
      options.onToggleWireframe?.(active);
    });
    items.push(wireBtn);
  }

  if (options.onEqualizeAspect !== undefined) {
    const aspectBtn = createIconButton(
      doc,
      "1:1",
      "将 X 与 Y 坐标轴设为 1:1 等比例",
      "M2.5 5.5v-3h3M13.5 5.5v-3h-3M2.5 10.5v3h3M13.5 10.5v3h-3",
    );
    resources.listen(aspectBtn, "click", () => options.onEqualizeAspect?.());
    items.push(aspectBtn);
  }

  const reset = createIconButton(
    doc,
    "重置",
    `重置${chartLabel}视图`,
    "M2.5 8a5.5 5.5 0 1 0 1.4-3.65L2.5 5.8M2.5 2.6v3.2h3.2",
  );
  resources.listen(reset, "click", () => options.onResetView());
  items.push(reset);

  const exportButton = createIconButton(
    doc,
    "导出",
    `导出${chartLabel}为 PNG`,
    "M8 2.5v7.2M5.2 7l2.8 2.8L10.8 7M3 12.5h10",
  );
  resources.listen(exportButton, "click", () => options.onExportPng());
  items.push(exportButton);

  if (options.onSaveView !== undefined) {
    const save = createIconButton(
      doc,
      "保存",
      "将当前视图和参数写回代码块",
      "M3.5 2.5h7.2L13 4.8v8.7H3.5zM5.5 2.5v3.5h4.5V2.5M5.5 13.5V9.5h5v4",
    );
    resources.listen(save, "click", () => options.onSaveView?.());
    items.push(save);
  }

  parent.replaceChildren(...items);

  const cleanup = (() => {
    resources.dispose();
    parent.replaceChildren();
  }) as ToolbarHandle;

  cleanup.setStyle = (style: PlotStyle): void => {
    if (styleSelect !== null && styleSelect.value !== style) {
      styleSelect.value = style;
    }
  };

  return cleanup;
}
