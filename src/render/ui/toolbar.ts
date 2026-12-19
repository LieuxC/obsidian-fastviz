import { getUiStrings } from "../../core/i18n";
import type { Diagnostics } from "../../core/runtime/diagnostics";
import { ResourceBag } from "../../core/runtime/resourceBag";
import { PLOT3D_FINISHES, PLOT_STYLES, type Plot3DFinish, type PlotStyle } from "../../core/types";
import { PLOT_STYLE_SWATCHES } from "../styles";
import { applyCssProps, createSvgElement, setSvgAttributes } from "../svg/svgUtil";

export interface ToolbarOptions {
  onResetView?: () => void;
  onCopyPng?: () => void;
  onExportPng?: () => void;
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
  kind?: "plot3d" | "plot" | "template";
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
  parent: HTMLElement,
  doc: Document,
  label: string,
  ariaLabel: string,
  iconPath: string,
): HTMLButtonElement {
  const button = parent.createEl("button", {
    cls: "fastviz-tool-button",
    title: ariaLabel,
    attr: { type: "button", "aria-label": ariaLabel },
  });
  button.append(makeIcon(doc, iconPath));
  button.createSpan({ text: label });
  return button;
}

export function createToolbar(parent: HTMLDivElement, options: ToolbarOptions): ToolbarHandle {
  const doc = parent.ownerDocument;
  const resources = new ResourceBag(options.diagnostics);
  const strings = getUiStrings();
  const chartLabel = options.kind === "plot"
    ? strings.chartNames.plot
    : options.kind === "template"
      ? strings.chartNames.template
      : strings.chartNames.plot3d;
  parent.replaceChildren();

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
    const styleLabel = strings.styles[currentStyle];
    const finishLabel = options.onFinishChange !== undefined ? strings.finishes[currentFinish] : undefined;
    appearanceTrigger.title = strings.toolbar.appearanceTitle(styleLabel, finishLabel);
  };

  const syncStyleUI = (style: PlotStyle): void => {
    currentStyle = style;
    if (appearanceDot !== null) {
      applyCssProps(appearanceDot, { "--fv-swatch-color": PLOT_STYLE_SWATCHES[style] });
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
    const wrap = parent.createDiv({ cls: "fastviz-appearance-wrap" });

    const trigger = wrap.createEl("button", {
      cls: "fastviz-tool-button fastviz-appearance-trigger",
      attr: {
        type: "button",
        "aria-label": strings.toolbar.appearanceAria(chartLabel),
        "aria-haspopup": "true",
        "aria-expanded": "false",
      },
    });

    const dot = trigger.createSpan({ cls: "fastviz-appearance-dot" });
    applyCssProps(dot, { "--fv-swatch-color": PLOT_STYLE_SWATCHES[currentStyle] });

    trigger.createSpan({ text: strings.toolbar.appearance });

    const chevron = makeIcon(doc, "M4 6l4 4 4-4");
    chevron.classList.add("fastviz-appearance-chevron");
    trigger.append(chevron);

    appearanceDot = dot;
    appearanceTrigger = trigger;
    syncTriggerTitle();

    const popover = wrap.createDiv({
      cls: "fastviz-appearance-popover",
      attr: {
        role: "dialog",
        "aria-label": strings.toolbar.appearanceDialogAria(chartLabel),
      },
    });
    popover.hidden = true;

    const addSection = (titleText: string): HTMLDivElement => {
      const section = popover.createDiv({ cls: "fastviz-appearance-section" });
      section.createDiv({ cls: "fastviz-appearance-heading", text: titleText });
      return section.createDiv({ cls: "fastviz-appearance-grid" });
    };

    if (options.onStyleChange !== undefined) {
      const grid = addSection(strings.toolbar.paletteSection);
      for (const styleId of PLOT_STYLES) {
        const chip = grid.createEl("button", {
          cls: "fastviz-appearance-chip",
          title: strings.styles[styleId],
          attr: {
            type: "button",
            "aria-label": strings.toolbar.paletteAria(strings.styles[styleId]),
          },
        });
        const swatch = chip.createSpan({ cls: "fastviz-appearance-dot" });
        applyCssProps(swatch, { "--fv-swatch-color": PLOT_STYLE_SWATCHES[styleId] });
        chip.createSpan({ text: strings.styleShortLabels[styleId] });
        resources.listen(chip, "click", () => {
          syncStyleUI(styleId);
          options.onStyleChange?.(styleId);
        });
        styleButtons.set(styleId, chip);
      }
      syncStyleUI(currentStyle);
    }

    if (options.onFinishChange !== undefined) {
      const grid = addSection(strings.toolbar.finishSection);
      for (const finishId of PLOT3D_FINISHES) {
        const chip = grid.createEl("button", {
          cls: "fastviz-appearance-chip",
          title: strings.finishDescriptions[finishId],
          attr: {
            type: "button",
            "aria-label": strings.toolbar.finishAria(strings.finishes[finishId]),
          },
        });
        chip.createSpan({ text: strings.finishes[finishId] });
        resources.listen(chip, "click", () => {
          syncFinishUI(finishId);
          options.onFinishChange?.(finishId);
        });
        finishButtons.set(finishId, chip);
      }
      syncFinishUI(currentFinish);
    }

    const hasToggles = options.onToggleContours !== undefined
      || options.onToggleFloorProjection !== undefined
      || options.onToggleWireframe !== undefined;

    if (hasToggles) {
      const grid = addSection(strings.toolbar.aidsSection);
      const makeToggleChip = (
        labelText: string,
        ariaLabel: string,
        initial: boolean,
        onToggle: (next: boolean) => void,
      ): HTMLButtonElement => {
        const chip = grid.createEl("button", {
          cls: "fastviz-appearance-chip fastviz-appearance-toggle",
          title: ariaLabel,
          attr: { type: "button", "aria-label": ariaLabel },
        });
        chip.createSpan({ cls: "fastviz-appearance-check" });
        chip.createSpan({ text: labelText });
        syncToggleButton(chip, initial);
        resources.listen(chip, "click", () => {
          const next = chip.getAttribute("aria-pressed") !== "true";
          syncToggleButton(chip, next);
          onToggle(next);
        });
        return chip;
      };

      if (options.onToggleContours !== undefined) {
        contoursButton = makeToggleChip(strings.toolbar.contours, strings.toolbar.contoursAria, currentContours, (next) => {
          currentContours = next;
          options.onToggleContours?.(next);
        });
      }
      if (options.onToggleFloorProjection !== undefined) {
        floorProjectionButton = makeToggleChip(
          strings.toolbar.floorProjection,
          strings.toolbar.floorProjectionAria,
          currentFloorProjection,
          (next) => {
            currentFloorProjection = next;
            options.onToggleFloorProjection?.(next);
          },
        );
      }
      if (options.onToggleWireframe !== undefined) {
        wireframeButton = makeToggleChip(strings.toolbar.wireframe, strings.toolbar.wireframeAria, currentWireframe, (next) => {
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
  }

  if (options.onEqualizeAspect !== undefined) {
    const aspectBtn = createIconButton(
      parent,
      doc,
      strings.toolbar.aspect1to1,
      strings.toolbar.aspect1to1Aria,
      "M2.5 5.5v-3h3M13.5 5.5v-3h-3M2.5 10.5v3h3M13.5 10.5v3h-3",
    );
    resources.listen(aspectBtn, "click", () => options.onEqualizeAspect?.());
  }

  if (options.onResetView !== undefined) {
    const reset = createIconButton(
      parent,
      doc,
      strings.toolbar.reset,
      strings.toolbar.resetAria(chartLabel),
      "M2.5 8a5.5 5.5 0 1 0 1.4-3.65L2.5 5.8M2.5 2.6v3.2h3.2",
    );
    resources.listen(reset, "click", () => options.onResetView?.());
  }

  if (options.onCopyPng !== undefined) {
    const copyButton = createIconButton(
      parent,
      doc,
      strings.toolbar.copy,
      strings.toolbar.copyAria(chartLabel),
      "M5.5 3.5h7v9h-7zM3.5 5.5v8h7",
    );
    resources.listen(copyButton, "click", () => options.onCopyPng?.());
  }

  if (options.onExportPng !== undefined) {
    const exportButton = createIconButton(
      parent,
      doc,
      strings.toolbar.exportPng,
      strings.toolbar.exportPngAria(chartLabel),
      "M8 2.5v7.2M5.2 7l2.8 2.8L10.8 7M3 12.5h10",
    );
    resources.listen(exportButton, "click", () => options.onExportPng?.());
  }

  if (options.onSaveView !== undefined) {
    const save = createIconButton(
      parent,
      doc,
      strings.toolbar.save,
      strings.toolbar.saveAria,
      "M3.5 2.5h7.2L13 4.8v8.7H3.5zM5.5 2.5v3.5h4.5V2.5M5.5 13.5V9.5h5v4",
    );
    resources.listen(save, "click", () => options.onSaveView?.());
  }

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
