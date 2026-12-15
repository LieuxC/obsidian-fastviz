import type { Diagnostics } from "../../core/runtime/diagnostics";
import { ResourceBag } from "../../core/runtime/resourceBag";
import { PLOT3D_FINISHES, PLOT_STYLES, type Plot3DFinish, type PlotStyle } from "../../core/types";
import {
  PLOT3D_FINISH_DESCRIPTIONS,
  PLOT3D_FINISH_LABELS,
  PLOT_STYLE_LABELS,
  PLOT_STYLE_SHORT_LABELS,
  PLOT_STYLE_SWATCHES,
} from "../styles";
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
  finish?: Plot3DFinish;
  onFinishChange?: (finish: Plot3DFinish) => void;
  contours?: boolean;
  onToggleContours?: (enabled: boolean) => void;
  floorProjection?: boolean;
  onToggleFloorProjection?: (enabled: boolean) => void;
  diagnostics?: Diagnostics;
  kind?: "plot3d" | "plot";
}

export interface ToolbarHandle {
  (): void;
  setStyle(style: PlotStyle): void;
  setFinish(finish: Plot3DFinish): void;
  setContours(enabled: boolean): void;
  setFloorProjection(enabled: boolean): void;
  setWireframe(enabled: boolean): void;
}

function setClass(el: HTMLElement, className: string, active: boolean): void {
  if (active) el.classList.add(className);
  else el.classList.remove(className);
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

  let currentStyle: PlotStyle = options.style ?? "fresh";
  let currentFinish: Plot3DFinish = options.finish ?? "standard";
  let currentContours = options.contours ?? false;
  let currentFloorProjection = options.floorProjection ?? false;
  let currentWireframe = options.wireframe ?? false;

  const hasAppearanceControls = options.onStyleChange !== undefined
    || options.onFinishChange !== undefined
    || options.onToggleContours !== undefined
    || options.onToggleFloorProjection !== undefined
    || options.onToggleWireframe !== undefined;

  let appearanceDot: HTMLSpanElement | null = null;
  let appearanceTrigger: HTMLButtonElement | null = null;
  const styleButtons = new Map<PlotStyle, HTMLButtonElement>();
  const finishButtons = new Map<Plot3DFinish, HTMLButtonElement>();
  let contoursButton: HTMLButtonElement | null = null;
  let floorProjectionButton: HTMLButtonElement | null = null;
  let wireframeButton: HTMLButtonElement | null = null;

  const syncTriggerTitle = (): void => {
    if (appearanceTrigger === null) return;
    const styleLabel = PLOT_STYLE_LABELS[currentStyle];
    const finishText = options.onFinishChange !== undefined ? ` · ${PLOT3D_FINISH_LABELS[currentFinish]}` : "";
    appearanceTrigger.title = `外观设置：${styleLabel}${finishText}`;
  };

  const syncStyleUI = (style: PlotStyle): void => {
    currentStyle = style;
    if (appearanceDot !== null) {
      appearanceDot.style.backgroundColor = PLOT_STYLE_SWATCHES[style];
    }
    for (const [id, button] of styleButtons) {
      const active = id === style;
      setClass(button, "is-active", active);
      button.setAttribute("aria-pressed", String(active));
    }
    syncTriggerTitle();
  };

  const syncFinishUI = (finish: Plot3DFinish): void => {
    currentFinish = finish;
    for (const [id, button] of finishButtons) {
      const active = id === finish;
      setClass(button, "is-active", active);
      button.setAttribute("aria-pressed", String(active));
    }
    syncTriggerTitle();
  };

  const syncToggleButton = (button: HTMLButtonElement | null, active: boolean): void => {
    if (button === null) return;
    setClass(button, "is-active", active);
    button.setAttribute("aria-pressed", String(active));
  };

  if (hasAppearanceControls) {
    const wrap = doc.createElement("div");
    wrap.className = "fastviz-appearance-wrap";

    const trigger = doc.createElement("button");
    trigger.type = "button";
    trigger.className = "fastviz-tool-button fastviz-appearance-trigger";
    trigger.setAttribute("aria-label", `调整${chartLabel}外观`);
    trigger.setAttribute("aria-haspopup", "true");
    trigger.setAttribute("aria-expanded", "false");

    const dot = doc.createElement("span");
    dot.className = "fastviz-appearance-dot";
    dot.style.backgroundColor = PLOT_STYLE_SWATCHES[currentStyle];

    const triggerText = doc.createElement("span");
    triggerText.textContent = "外观";

    const chevron = makeIcon(doc, "M4 6l4 4 4-4");
    chevron.classList.add("fastviz-appearance-chevron");
    trigger.append(dot, triggerText, chevron);

    appearanceDot = dot;
    appearanceTrigger = trigger;
    syncTriggerTitle();

    const popover = doc.createElement("div");
    popover.className = "fastviz-appearance-popover";
    popover.setAttribute("role", "dialog");
    popover.setAttribute("aria-label", `${chartLabel}外观设置`);
    popover.hidden = true;

    const addSection = (titleText: string): HTMLDivElement => {
      const section = doc.createElement("div");
      section.className = "fastviz-appearance-section";
      const heading = doc.createElement("div");
      heading.className = "fastviz-appearance-heading";
      heading.textContent = titleText;
      const grid = doc.createElement("div");
      grid.className = "fastviz-appearance-grid";
      section.append(heading, grid);
      popover.append(section);
      return grid;
    };

    if (options.onStyleChange !== undefined) {
      const grid = addSection("配色");
      for (const styleId of PLOT_STYLES) {
        const chip = doc.createElement("button");
        chip.type = "button";
        chip.className = "fastviz-appearance-chip";
        chip.title = PLOT_STYLE_LABELS[styleId];
        chip.setAttribute("aria-label", `配色：${PLOT_STYLE_LABELS[styleId]}`);
        const swatch = doc.createElement("span");
        swatch.className = "fastviz-appearance-dot";
        swatch.style.backgroundColor = PLOT_STYLE_SWATCHES[styleId];
        const label = doc.createElement("span");
        label.textContent = PLOT_STYLE_SHORT_LABELS[styleId];
        chip.append(swatch, label);
        resources.listen(chip, "click", () => {
          syncStyleUI(styleId);
          options.onStyleChange?.(styleId);
        });
        styleButtons.set(styleId, chip);
        grid.append(chip);
      }
      syncStyleUI(currentStyle);
    }

    if (options.onFinishChange !== undefined) {
      const grid = addSection("3D 质感");
      for (const finishId of PLOT3D_FINISHES) {
        const chip = doc.createElement("button");
        chip.type = "button";
        chip.className = "fastviz-appearance-chip";
        chip.title = PLOT3D_FINISH_DESCRIPTIONS[finishId];
        chip.setAttribute("aria-label", `3D 质感：${PLOT3D_FINISH_LABELS[finishId]}`);
        const label = doc.createElement("span");
        label.textContent = PLOT3D_FINISH_LABELS[finishId];
        chip.append(label);
        resources.listen(chip, "click", () => {
          syncFinishUI(finishId);
          options.onFinishChange?.(finishId);
        });
        finishButtons.set(finishId, chip);
        grid.append(chip);
      }
      syncFinishUI(currentFinish);
    }

    const hasToggles = options.onToggleContours !== undefined
      || options.onToggleFloorProjection !== undefined
      || options.onToggleWireframe !== undefined;

    if (hasToggles) {
      const grid = addSection("空间辅助");
      const makeToggleChip = (
        labelText: string,
        ariaLabel: string,
        initial: boolean,
        onToggle: (next: boolean) => void,
      ): HTMLButtonElement => {
        const chip = doc.createElement("button");
        chip.type = "button";
        chip.className = "fastviz-appearance-chip fastviz-appearance-toggle";
        chip.title = ariaLabel;
        chip.setAttribute("aria-label", ariaLabel);
        const indicator = doc.createElement("span");
        indicator.className = "fastviz-appearance-check";
        const label = doc.createElement("span");
        label.textContent = labelText;
        chip.append(indicator, label);
        syncToggleButton(chip, initial);
        resources.listen(chip, "click", () => {
          const next = chip.getAttribute("aria-pressed") !== "true";
          syncToggleButton(chip, next);
          onToggle(next);
        });
        grid.append(chip);
        return chip;
      };

      if (options.onToggleContours !== undefined) {
        contoursButton = makeToggleChip("曲面等高线", "切换曲面等高线显示", currentContours, (next) => {
          currentContours = next;
          options.onToggleContours?.(next);
        });
      }
      if (options.onToggleFloorProjection !== undefined) {
        floorProjectionButton = makeToggleChip("底面投影", "切换底部等高线投影显示", currentFloorProjection, (next) => {
          currentFloorProjection = next;
          options.onToggleFloorProjection?.(next);
        });
      }
      if (options.onToggleWireframe !== undefined) {
        wireframeButton = makeToggleChip("参数网格", "切换曲面参数网格线显示", currentWireframe, (next) => {
          currentWireframe = next;
          options.onToggleWireframe?.(next);
        });
      }
    }

    let isOpen = false;
    const setOpen = (next: boolean): void => {
      if (isOpen === next) return;
      isOpen = next;
      popover.hidden = !next;
      setClass(trigger, "is-open", next);
      trigger.setAttribute("aria-expanded", String(next));
    };

    resources.listen(trigger, "click", (event) => {
      event.stopPropagation();
      setOpen(!isOpen);
    });
    resources.listen(popover, "pointerdown", (event) => {
      event.stopPropagation();
    });
    if (typeof doc.addEventListener === "function") {
      resources.listen(doc, "pointerdown", (event) => {
        if (!isOpen) return;
        const target = event.target as Node | null;
        if (target !== null && typeof wrap.contains === "function" && wrap.contains(target)) return;
        setOpen(false);
      });
      resources.listen(doc, "keydown", (event) => {
        if (isOpen && (event as KeyboardEvent).key === "Escape") {
          setOpen(false);
          if (typeof trigger.focus === "function") trigger.focus();
        }
      });
    }

    wrap.append(trigger, popover);
    items.push(wrap);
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
  }) as ToolbarHandle;

  cleanup.setStyle = (style: PlotStyle): void => {
    syncStyleUI(style);
  };
  cleanup.setFinish = (finish: Plot3DFinish): void => {
    syncFinishUI(finish);
  };
  cleanup.setContours = (enabled: boolean): void => {
    currentContours = enabled;
    syncToggleButton(contoursButton, enabled);
  };
  cleanup.setFloorProjection = (enabled: boolean): void => {
    currentFloorProjection = enabled;
    syncToggleButton(floorProjectionButton, enabled);
  };
  cleanup.setWireframe = (enabled: boolean): void => {
    currentWireframe = enabled;
    syncToggleButton(wireframeButton, enabled);
  };

  return cleanup;
}
