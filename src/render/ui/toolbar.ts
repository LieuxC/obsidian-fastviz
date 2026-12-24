import { getUiStrings } from "../../core/i18n";
import type { Diagnostics } from "../../core/runtime/diagnostics";
import { ResourceBag } from "../../core/runtime/resourceBag";
import { PLOT3D_FINISHES, PLOT_STYLES, type Plot3DFinish, type PlotStyle } from "../../core/types";
import { PLOT_STYLE_SWATCHES } from "../styles";
import { applyCssProps, createSvgElement, setSvgAttributes } from "../svg/svgUtil";

export type ViewOutputKind =
  | "plot"
  | "plot3d"
  | "matrix"
  | "venn"
  | "tree"
  | "ds"
  | "mem"
  | "pipeline"
  | "sandbox";

export interface ViewOutputCapabilities {
  readonly copyPng: boolean;
  readonly exportPng: boolean;
  readonly exportAnnotatedPng: boolean;
  readonly saveToBlock: boolean;
  readonly printPdf: "full" | "best-effort";
}

const mkCaps = (fig: boolean, save: boolean, pdf: "full" | "best-effort" = "full"): ViewOutputCapabilities => ({
  copyPng: fig,
  exportPng: fig,
  exportAnnotatedPng: fig,
  saveToBlock: save,
  printPdf: pdf,
});

export const VIEW_OUTPUT_CAPABILITIES: Readonly<Record<ViewOutputKind, ViewOutputCapabilities>> = {
  plot: mkCaps(true, true),
  plot3d: mkCaps(true, true),
  matrix: mkCaps(true, false),
  venn: mkCaps(true, true),
  tree: mkCaps(true, false),
  ds: mkCaps(true, false),
  mem: mkCaps(true, false),
  pipeline: mkCaps(false, false),
  sandbox: mkCaps(false, false, "best-effort"),
};

export interface ToolbarOptions {
  onResetView?: () => void;
  onCopyPng?: () => void;
  onExportPng?: () => void;
  onExportAnnotatedPng?: () => void;
  onSaveView?: () => void;
  onEdit?: () => void;
  onEqualizeAspect?: () => void;
  onToggleHelp?: () => void;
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
  setFloorProjectionAvailability?(available: boolean, disabledReason?: string): void;
  setWireframe(enabled: boolean): void;
  syncLayout?: () => void;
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

function positionPopover(trigger: HTMLElement, popover: HTMLElement): void {
  const win = trigger.ownerDocument?.defaultView ?? null;
  if (win === null || typeof trigger.getBoundingClientRect !== "function") return;
  const rect = trigger.getBoundingClientRect();
  if (!(rect.width > 0) && !(rect.height > 0)) return;
  const vh = win.innerHeight || 0;
  const vw = win.innerWidth || 0;
  if (vh > 0) {
    const spaceBelow = vh - rect.bottom - 12;
    const spaceAbove = rect.top - 12;
    const flipUp = spaceBelow < 220 && spaceAbove > spaceBelow;
    setClass(popover, "is-flipped-up", flipUp);
    const maxH = Math.max(120, Math.floor(flipUp ? spaceAbove : spaceBelow));
    applyCssProps(popover, { "--fv-popover-max-h": `${maxH}px` });
  }
  if (vw > 0) {
    const alignLeft = rect.right < 260 && (vw - rect.left) > rect.right;
    setClass(popover, "is-align-left", alignLeft);
  }
}

function createIconButton(
  parent: HTMLElement,
  doc: Document,
  label: string,
  ariaLabel: string,
  iconPath: string,
  extraCls?: string,
): HTMLButtonElement {
  const button = parent.createEl("button", {
    cls: extraCls !== undefined ? `fastviz-tool-button ${extraCls}` : "fastviz-tool-button",
    title: ariaLabel,
    attr: { type: "button", "aria-label": ariaLabel },
  });
  button.append(makeIcon(doc, iconPath));
  button.createSpan({ cls: "fastviz-tool-label", text: label });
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

    trigger.createSpan({ cls: "fastviz-tool-label", text: strings.toolbar.appearance });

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
      if (next) positionPopover(trigger, popover);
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

  const ASPECT_ICON = "M2.5 5.5v-3h3M13.5 5.5v-3h-3M2.5 10.5v3h3M13.5 10.5v3h-3";
  const EDIT_ICON = "M11.5 2.5l2 2L5.5 12.5H3.5v-2l8-8z";
  const COPY_ICON = "M5.5 3.5h7v9h-7zM3.5 5.5v8h7";
  const EXPORT_ICON = "M8 2.5v7.2M5.2 7l2.8 2.8L10.8 7M3 12.5h10";
  const SAVE_ICON = "M3.5 2.5h7.2L13 4.8v8.7H3.5zM5.5 2.5v3.5h4.5V2.5M5.5 13.5V9.5h5v4";
  const HELP_ICON = "M6.2 6.2a2 2 0 1 1 2.7 1.8c-.6.3-.9.7-.9 1.4M8 12.2v.2";

  if (options.onEdit !== undefined) {
    const editBtn = createIconButton(
      parent,
      doc,
      strings.toolbar.edit,
      strings.toolbar.editAria(chartLabel),
      EDIT_ICON,
    );
    resources.listen(editBtn, "click", () => options.onEdit?.());
  }

  if (options.onEqualizeAspect !== undefined) {
    const aspectBtn = createIconButton(
      parent,
      doc,
      strings.toolbar.aspect1to1,
      strings.toolbar.aspect1to1Aria,
      ASPECT_ICON,
      "fastviz-tool-narrow-collapse",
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

  interface OverflowAction {
    label: string;
    ariaLabel: string;
    icon: string;
    onClick: () => void;
    narrowOnly?: boolean;
  }

  const overflowActions: OverflowAction[] = [];

  if (options.onEqualizeAspect !== undefined) {
    overflowActions.push({
      label: strings.toolbar.aspect1to1,
      ariaLabel: strings.toolbar.aspect1to1Aria,
      icon: ASPECT_ICON,
      onClick: () => options.onEqualizeAspect?.(),
      narrowOnly: true,
    });
  }

  if (options.onCopyPng !== undefined) {
    const copyButton = createIconButton(
      parent,
      doc,
      strings.toolbar.copy,
      strings.toolbar.copyAria(chartLabel),
      COPY_ICON,
      "fastviz-tool-secondary",
    );
    resources.listen(copyButton, "click", () => options.onCopyPng?.());
    overflowActions.push({
      label: strings.toolbar.copy,
      ariaLabel: strings.toolbar.copyAria(chartLabel),
      icon: COPY_ICON,
      onClick: () => options.onCopyPng?.(),
    });
  }

  if (options.onExportPng !== undefined) {
    const exportButton = createIconButton(
      parent,
      doc,
      strings.toolbar.exportPng,
      strings.toolbar.exportPngAria(chartLabel),
      EXPORT_ICON,
      "fastviz-tool-secondary",
    );
    resources.listen(exportButton, "click", () => options.onExportPng?.());
    overflowActions.push({
      label: strings.toolbar.exportPng,
      ariaLabel: strings.toolbar.exportPngAria(chartLabel),
      icon: EXPORT_ICON,
      onClick: () => options.onExportPng?.(),
    });
  }

  if (options.onExportAnnotatedPng !== undefined) {
    overflowActions.push({
      label: strings.toolbar.exportAnnotatedPng,
      ariaLabel: strings.toolbar.exportAnnotatedPngAria(chartLabel),
      icon: EXPORT_ICON,
      onClick: () => options.onExportAnnotatedPng?.(),
    });
  }

  if (options.onSaveView !== undefined) {
    const save = createIconButton(
      parent,
      doc,
      strings.toolbar.save,
      strings.toolbar.saveAria,
      SAVE_ICON,
      "fastviz-tool-secondary",
    );
    resources.listen(save, "click", () => options.onSaveView?.());
    overflowActions.push({
      label: strings.toolbar.save,
      ariaLabel: strings.toolbar.saveAria,
      icon: SAVE_ICON,
      onClick: () => options.onSaveView?.(),
    });
  }

  if (options.onToggleHelp !== undefined) {
    overflowActions.push({
      label: strings.toolbar.help,
      ariaLabel: strings.toolbar.helpAria(chartLabel),
      icon: HELP_ICON,
      onClick: () => options.onToggleHelp?.(),
    });
  }

  const hasSecondaryOverflow = overflowActions.some((a) => a.narrowOnly !== true);
  if (overflowActions.length > 0) {
    const moreWrap = parent.createDiv({
      cls: hasSecondaryOverflow
        ? "fastviz-more-wrap"
        : "fastviz-more-wrap fastviz-more-only-narrow",
    });
    const moreTrigger = moreWrap.createEl("button", {
      cls: "fastviz-tool-button fastviz-more-trigger",
      title: strings.toolbar.moreAria(chartLabel),
      attr: {
        type: "button",
        "aria-label": strings.toolbar.moreAria(chartLabel),
        "aria-haspopup": "menu",
        "aria-expanded": "false",
      },
    });
    moreTrigger.append(makeIcon(doc, "M3.5 8a1 1 0 1 0 0 .01M8 8a1 1 0 1 0 0 .01M12.5 8a1 1 0 1 0 0 .01"));
    moreTrigger.createSpan({ cls: "fastviz-tool-label", text: strings.toolbar.more });

    const moreMenu = moreWrap.createDiv({
      cls: "fastviz-more-menu",
      attr: {
        role: "menu",
        "aria-label": strings.toolbar.moreMenuAria(chartLabel),
      },
    });
    moreMenu.hidden = true;

    let moreOpen = false;
    const setMoreOpen = (next: boolean): void => {
      if (moreOpen === next) return;
      moreOpen = next;
      moreMenu.hidden = !next;
      setClass(moreTrigger, "is-open", next);
      moreTrigger.setAttribute("aria-expanded", String(next));
      if (next) positionPopover(moreTrigger, moreMenu);
    };

    const menuItems: HTMLButtonElement[] = [];
    for (const action of overflowActions) {
      const item = moreMenu.createEl("button", {
        cls: action.narrowOnly === true
          ? "fastviz-more-item fastviz-more-only-narrow"
          : "fastviz-more-item",
        title: action.ariaLabel,
        attr: {
          type: "button",
          role: "menuitem",
          "aria-label": action.ariaLabel,
        },
      });
      item.append(makeIcon(doc, action.icon));
      item.createSpan({ text: action.label });
      resources.listen(item, "click", (event) => {
        event.stopPropagation();
        setMoreOpen(false);
        action.onClick();
      });
      menuItems.push(item);
    }

    resources.listen(moreMenu, "keydown", ((event: KeyboardEvent) => {
      if (!moreOpen || menuItems.length === 0) return;
      const idx = menuItems.findIndex((btn) => btn === doc.activeElement);
      if (event.key === "ArrowDown") {
        event.preventDefault();
        menuItems[(idx + 1) % menuItems.length]?.focus();
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        menuItems[(idx - 1 + menuItems.length) % menuItems.length]?.focus();
      } else if (event.key === "Home") {
        event.preventDefault();
        menuItems[0]?.focus();
      } else if (event.key === "End") {
        event.preventDefault();
        menuItems[menuItems.length - 1]?.focus();
      }
    }) as EventListener);

    resources.listen(moreTrigger, "click", (event) => {
      event.stopPropagation();
      setMoreOpen(!moreOpen);
    });
    resources.listen(moreMenu, "pointerdown", (event) => {
      event.stopPropagation();
    });
    if (typeof doc.addEventListener === "function") {
      resources.listen(doc, "pointerdown", (event) => {
        if (!moreOpen) return;
        const target = event.target as Node | null;
        if (target !== null && typeof moreWrap.contains === "function" && moreWrap.contains(target)) return;
        setMoreOpen(false);
      });
      resources.listen(doc, "keydown", (event) => {
        if (moreOpen && (event as KeyboardEvent).key === "Escape") {
          setMoreOpen(false);
          if (typeof moreTrigger.focus === "function") moreTrigger.focus();
        }
      });
    }
  }

  const syncLayout = (): void => {
    const headerEl = parent.parentElement;
    if (headerEl === null) return;
    const headerW = headerEl.clientWidth;
    if (!(headerW > 0)) return;
    parent.classList.remove("is-toolbar-compact");
    const metaEl = headerEl.querySelector<HTMLElement>(".fastviz-header-meta");
    const metaHidden = metaEl === null || metaEl.hidden;
    const minTitleSpace = metaHidden ? 0 : Math.min(200, Math.round(headerW * 0.35));
    if (parent.scrollWidth > headerW - minTitleSpace - 24) {
      parent.classList.add("is-toolbar-compact");
    }
  };

  const cleanup = (() => {
    resources.dispose();
  }) as ToolbarHandle;

  cleanup.syncLayout = syncLayout;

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
  cleanup.setFloorProjectionAvailability = (available: boolean, disabledReason?: string): void => {
    if (floorProjectionButton === null) return;
    floorProjectionButton.disabled = !available;
    floorProjectionButton.setAttribute("aria-disabled", String(!available));
    setClass(floorProjectionButton, "is-disabled", !available);
    floorProjectionButton.title = !available && disabledReason !== undefined
      ? disabledReason
      : strings.toolbar.floorProjectionAria;
  };
  cleanup.setWireframe = (enabled: boolean): void => {
    currentWireframe = enabled;
    syncToggleButton(wireframeButton, enabled);
  };

  return cleanup;
}
