import { getActiveLocale, getUiStrings } from "../../core/i18n";
import { ResourceBag } from "../../core/runtime/resourceBag";
import { PLOT_STYLES, type PlotStyle, type ReadoutValue, type ThemeInfo } from "../../core/types";
import { getPlotStylePreset, getSandboxStylePalette } from "../../render/styles";
import type { TemplateInstance, TemplateIO } from "../index";
import { createTemplateFrame, type TemplateFrameElements } from "../shared/templateFrame";
import { compileBoolExpr, type VennSetRef } from "./boolExpr";
import { computeVennLayout, hitTestBitmask } from "./layout";
import type { VennLayoutResult, VennSpec, VennStateSnapshot } from "./schema";
import {
  buildVennSvg,
  formatVennNumber,
  formatVennPercent,
  updateVennHighlights,
  type VennSvgRefs,
} from "./vennSvg";
import {
  prepareVennSaveCandidate,
  validateVennCandidate,
  type VennAllowedChanges,
} from "./vennSave";

let nextVennUid = 1;

function isPlotStyle(value: unknown): value is PlotStyle {
  return typeof value === "string" && (PLOT_STYLES as readonly string[]).includes(value);
}

function ownerResizeObserver(win: Window | null): typeof ResizeObserver | null {
  if (win === null) return null;
  return (win as Window & { ResizeObserver?: typeof ResizeObserver }).ResizeObserver ?? null;
}

function resolveVennLayoutWidth(stageWidth: number): number {
  if (!(stageWidth > 0) || stageWidth >= 520) return 640;
  return Math.max(360, Math.min(640, Math.round(stageWidth)));
}

export class VennInstance implements TemplateInstance {
  private readonly uid = `fv-venn-${nextVennUid++}`;
  private readonly resources: ResourceBag;
  private svgResources: ResourceBag | null = null;
  private readonly setRefs: readonly VennSetRef[];
  private layoutWidth = 640;
  private eulerLayout: VennLayoutResult;
  private schematicLayout: VennLayoutResult | null = null;
  private layout: VennLayoutResult;
  private displayMode: "euler" | "schematic";

  private frame: TemplateFrameElements | null = null;
  private svgRefs: VennSvgRefs | null = null;
  private summaryEl: HTMLDivElement | null = null;
  private tableRowEls: Array<{ mask: number; row: HTMLTableRowElement }> = [];

  private presetButtons: Array<{ expr: string; mask: number; label: string; button: HTMLButtonElement }> = [];
  private exprInput: HTMLInputElement | null = null;
  private exprErrorEl: HTMLSpanElement | null = null;
  private clearButton: HTMLButtonElement | null = null;

  private style: PlotStyle;
  private styleExplicit: boolean;
  private activeExpr: string | null;
  private activeMask: number;
  private activeLabel: string | null;
  private pinnedRegionMask: number | null = null;
  private hoverRegionMask: number | null = null;
  private disposed = false;

  constructor(
    private readonly spec: VennSpec,
    private readonly io: TemplateIO,
    private readonly defaultTemplateId?: string,
  ) {
    this.resources = new ResourceBag(io.services.diagnostics);
    this.setRefs = spec.sets.map((s) => ({ index: s.index, id: s.id, label: s.label }));
    this.styleExplicit = spec.style !== null;
    this.style = spec.style ?? io.services.settings().defaultPlotStyle;
    this.activeExpr = spec.initialHighlightExpr;
    this.activeMask = spec.initialHighlightMask;
    this.activeLabel = this.resolveActiveLabel(this.activeExpr, this.activeMask);
    this.eulerLayout = computeVennLayout(spec, 640, spec.height);
    this.layout = this.eulerLayout;
    this.displayMode = spec.layout === "euler" ? "euler" : "schematic";
  }

  mount(host: HTMLElement): void {
    if (this.disposed) throw new Error("维恩图模板实例已释放。");
    if (this.frame !== null) return;

    const locale = getActiveLocale();
    const defaultSubtitle = this.buildDefaultSubtitle();

    const frame = createTemplateFrame(host, {
      kind: "venn",
      title: this.spec.title,
      subtitle: this.spec.subtitle ?? defaultSubtitle,
      ariaLabel: this.spec.title ?? (locale === "en" ? "Venn / Euler Diagram" : "维恩图与欧拉图"),
      height: this.spec.heightExplicit ? this.spec.height : undefined,
      minHeight: 220,
      maxHeight: 560,
      style: this.style,
      diagnostics: this.io.services.diagnostics,
      scheduler: this.io.services.scheduler,
      visibility: this.io.services.visibility,
      isMobile: Boolean(this.io.services.isMobile),
      onStyleChange: (nextStyle) => {
        this.style = nextStyle;
        this.styleExplicit = true;
        this.renderSvg(true);
      },
      onReset: () => {
        this.resetState();
      },
      onCopyPng: this.io.onCopyPng !== undefined
        ? () => {
          if (this.frame !== null) void this.io.onCopyPng?.(this.frame.staticLayer);
        }
        : undefined,
      onExportPng: this.io.onExportPng !== undefined
        ? (opts) => {
          if (this.frame !== null) void this.io.onExportPng?.(this.frame.staticLayer, this.spec.layout, opts);
        }
        : undefined,
      onSave: this.io.onSaveSource !== undefined
        ? () => {
          const pendingInput = this.exprInput !== null ? this.exprInput.value.trim() : null;
          const targetExpr = pendingInput !== null && pendingInput !== (this.activeExpr ?? "")
            ? (pendingInput.length > 0 ? pendingInput : null)
            : this.activeExpr;
          const changes: VennAllowedChanges = {};
          if (targetExpr !== this.spec.initialHighlightExpr) {
            changes.highlight = targetExpr;
          }
          if (this.style !== this.spec.style) {
            changes.style = this.style;
          }
          const prep = prepareVennSaveCandidate(this.spec.rawSource, changes);
          void this.io.onSaveSource?.(prep.candidateBody, {
            mode: prep.mode,
            reason: prep.reason,
            validateCandidate: (candidate, parseYaml, parseTemplate) => validateVennCandidate(
              this.spec.rawSource,
              candidate,
              parseYaml,
              this.defaultTemplateId,
              changes,
              parseTemplate,
            ),
          });
        }
        : undefined,
    });
    this.frame = frame;

    const initialW = resolveVennLayoutWidth(frame.stage.clientWidth || frame.root.clientWidth || 0);
    if (initialW !== this.layoutWidth) {
      this.recomputeLayoutsForWidth(initialW);
    }

    this.buildSummarySection(frame);
    this.buildControls(frame.controls);
    this.renderSvg(false);
    this.updateReadouts();

    const Observer = ownerResizeObserver(frame.stage.ownerDocument?.defaultView ?? null);
    if (Observer !== null) {
      const observer = new Observer((entries) => {
        if (this.disposed) return;
        const w = resolveVennLayoutWidth(entries[0]?.contentRect.width ?? frame.stage.clientWidth ?? 0);
        if (Math.abs(w - this.layoutWidth) >= 24) {
          this.recomputeLayoutsForWidth(w);
          this.rebuildSummaryContent();
          this.renderSvg(false);
        }
      });
      observer.observe(frame.stage);
      this.resources.observe(observer);
    }

    this.resources.add(
      this.io.services.theme.subscribe(() => {
        if (!this.disposed) {
          this.renderSvg(true);
        }
      }),
    );

    if (this.io.services.onSettingsChange !== undefined) {
      this.resources.add(
        this.io.services.onSettingsChange((settings) => {
          if (this.disposed || this.styleExplicit) return;
          if (settings.defaultPlotStyle !== this.style) {
            this.style = settings.defaultPlotStyle;
            this.frame?.setStyle(this.style);
            this.renderSvg(true);
          }
        }),
      );
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.svgResources?.dispose();
    this.svgResources = null;
    this.resources.dispose();
    this.frame?.dispose();
    this.frame = null;
    this.svgRefs = null;
    this.summaryEl = null;
    this.tableRowEls = [];
    this.presetButtons = [];
    this.exprInput = null;
    this.exprErrorEl = null;
    this.clearButton = null;
  }

  snapshot(): VennStateSnapshot {
    return {
      style: this.style,
      activeExpr: this.activeExpr,
      activeMask: this.activeMask,
      pinnedRegionMask: this.pinnedRegionMask,
    };
  }

  restore(snapshot: unknown): void {
    if (this.disposed || typeof snapshot !== "object" || snapshot === null) return;
    const raw = snapshot as Partial<VennStateSnapshot>;
    let styleChanged = false;
    if (isPlotStyle(raw.style)) {
      styleChanged = raw.style !== this.style;
      this.style = raw.style;
      this.styleExplicit = true;
      this.frame?.setStyle(this.style);
    }
    if (typeof raw.activeExpr === "string" && raw.activeExpr.trim().length > 0) {
      try {
        const compiled = compileBoolExpr(raw.activeExpr, this.setRefs);
        this.activeExpr = raw.activeExpr;
        this.activeMask = compiled.regionBitmask;
        this.activeLabel = this.resolveActiveLabel(this.activeExpr, this.activeMask);
      } catch {
        this.activeExpr = null;
        this.activeMask = typeof raw.activeMask === "number" ? raw.activeMask : 0;
        this.activeLabel = null;
      }
    } else if (typeof raw.activeMask === "number") {
      this.activeExpr = null;
      this.activeMask = raw.activeMask;
      this.activeLabel = null;
    }
    if (typeof raw.pinnedRegionMask === "number" || raw.pinnedRegionMask === null) {
      this.pinnedRegionMask = raw.pinnedRegionMask;
    }
    this.syncControlsUi();
    if (styleChanged || this.svgRefs === null) {
      this.renderSvg(true);
    } else {
      this.applyHighlightVisuals();
    }
    this.updateReadouts();
  }

  private buildDefaultSubtitle(): string {
    const strings = getUiStrings().venn;
    const n = this.spec.sets.length;
    if (this.spec.layout === "euler") {
      if (this.displayMode === "schematic") {
        return strings.eulerSchematicSubtitle(n);
      }
      const atomic = this.eulerLayout.eulerAtomicError;
      if (atomic !== null) {
        if (atomic.status === "empty-union") return strings.eulerEmptySubtitle(n);
        if (atomic.status === "approximate" || atomic.status === "uncertain") {
          return strings.eulerApproxSubtitle(n);
        }
      }
      return strings.eulerExactSubtitle(n);
    }
    return strings.vennSubtitle(n, 1 << n);
  }

  private recomputeLayoutsForWidth(width: number): void {
    this.layoutWidth = width;
    this.eulerLayout = computeVennLayout(this.spec, width, this.spec.height);
    if (this.schematicLayout !== null) {
      this.schematicLayout = computeVennLayout({ ...this.spec, layout: "venn" }, width, this.spec.height);
    }
    this.layout = this.displayMode === "schematic" && this.schematicLayout !== null
      ? this.schematicLayout
      : this.eulerLayout;
  }

  private toggleDisplayMode(): void {
    if (this.spec.layout !== "euler") return;
    if (this.displayMode === "euler") {
      if (this.schematicLayout === null) {
        this.schematicLayout = computeVennLayout(
          { ...this.spec, layout: "venn" },
          this.layoutWidth,
          this.spec.height,
        );
      }
      this.displayMode = "schematic";
      this.layout = this.schematicLayout;
    } else {
      this.displayMode = "euler";
      this.layout = this.eulerLayout;
    }
    if (this.frame !== null) {
      if (this.spec.subtitle === null) {
        this.frame.setSubtitle(this.buildDefaultSubtitle());
      }
      this.rebuildSummaryContent();
      this.renderSvg(false);
      this.updateReadouts();
    }
  }

  private buildSummarySection(frame: TemplateFrameElements): void {
    if (!this.spec.hasNumericData || this.spec.layout !== "euler") {
      this.summaryEl = null;
      this.tableRowEls = [];
      return;
    }
    const summaryEl = frame.root.createDiv({ cls: "fastviz-venn-summary" });
    if (typeof frame.root.insertBefore === "function" && frame.controls.parentNode === frame.root) {
      frame.root.insertBefore(summaryEl, frame.controls);
    }
    this.summaryEl = summaryEl;
    this.rebuildSummaryContent();
  }

  private rebuildSummaryContent(): void {
    const summaryEl = this.summaryEl;
    if (summaryEl === null) return;
    summaryEl.replaceChildren();
    this.tableRowEls = [];

    const strings = getUiStrings().venn;
    const atomic = this.eulerLayout.eulerAtomicError;
    const isApprox = atomic !== null && (atomic.status === "approximate" || atomic.status === "uncertain");
    const isSchematic = this.displayMode === "schematic";

    // Approximation / layout mode bar
    if (isApprox || isSchematic || atomic?.status === "empty-union") {
      const bar = summaryEl.createDiv({
        cls: isApprox && !isSchematic
          ? "fastviz-venn-approx-bar is-warning"
          : "fastviz-venn-approx-bar",
      });
      const text = isSchematic
        ? strings.schematicNotice
        : atomic?.status === "empty-union"
          ? strings.eulerEmptySubtitle(this.spec.sets.length)
          : strings.approxNotice((Math.round((atomic?.maxAbsShareError ?? 0) * 1000) / 10).toFixed(1));
      bar.createSpan({ cls: "fastviz-venn-approx-text", text });

      const toggleBtn = bar.createEl("button", {
        cls: "fastviz-tool-button fastviz-venn-mode-btn",
        text: isSchematic ? strings.switchToEuler : strings.switchToSchematic,
        attr: { type: "button" },
      });
      this.resources.listen(toggleBtn, "click", () => {
        this.toggleDisplayMode();
      });
    }

    // Disjoint atomic region count table (2^n - 1 regions, preserving zeros; same source as SVG & readouts)
    const n = this.spec.sets.length;
    const regionCount = 1 << n;
    const unionCount = this.spec.regions.slice(1).reduce((acc, r) => acc + (r.size ?? 0), 0);

    const tableWrap = summaryEl.createDiv({ cls: "fastviz-venn-table-wrap" });
    const table = tableWrap.createEl("table", {
      cls: "fastviz-venn-table",
      attr: { "aria-label": strings.regionTableHeading },
    });
    const thead = table.createEl("thead");
    const headRow = thead.createEl("tr");
    headRow.createEl("th", { text: strings.colRegion });
    headRow.createEl("th", { text: strings.colCount, cls: "is-num" });
    headRow.createEl("th", { text: strings.colShare, cls: "is-num" });

    const tbody = table.createEl("tbody");
    const masks: number[] = [];
    for (let m = 1; m < regionCount; m += 1) masks.push(m);
    if (this.spec.universe !== null || (this.spec.regions[0]?.size ?? 0) > 0) {
      masks.push(0);
    }

    for (const m of masks) {
      const region = this.spec.regions[m];
      const count = region.size ?? 0;
      const geomExists = this.layout.regions[m]?.exists ?? false;
      const tr = tbody.createEl("tr", {
        cls: count === 0 ? "fastviz-venn-table-row is-zero" : "fastviz-venn-table-row",
        attr: {
          role: "button",
          tabindex: "0",
          "data-region-mask": String(m),
        },
      });
      const tdRegion = tr.createEl("td", { cls: "fastviz-venn-table-expr" });
      tdRegion.createSpan({ text: region.expression });
      if (m > 0 && !geomExists) {
        tdRegion.createSpan({ cls: "fastviz-venn-missing-badge", text: strings.notDrawnBadge });
      }
      tr.createEl("td", { cls: "is-num", text: formatVennNumber(count) });
      tr.createEl("td", {
        cls: "is-num",
        text: m === 0
          ? formatVennPercent(count, this.spec.totalCount)
          : formatVennPercent(count, unionCount),
      });

      const selectRow = (): void => {
        if (this.pinnedRegionMask === m) {
          this.setSelection(null, 0, null, null);
        } else {
          this.setSelection(null, 1 << m, region.expression, m);
        }
      };
      this.resources.listen(tr, "click", selectRow);
      this.resources.listen(tr, "keydown", (ev) => {
        const ke = ev as KeyboardEvent;
        if (ke.key === "Enter" || ke.key === " ") {
          ke.preventDefault();
          selectRow();
        }
      });
      this.tableRowEls.push({ mask: m, row: tr });
    }
    this.syncTableSelection();
  }

  private syncTableSelection(): void {
    const displayed = this.getDisplayedHighlightMask();
    for (const item of this.tableRowEls) {
      const isSelected = displayed > 0 && ((displayed >>> item.mask) & 1) === 1;
      if (isSelected) item.row.classList.add("is-selected");
      else item.row.classList.remove("is-selected");
      item.row.setAttribute("aria-pressed", isSelected ? "true" : "false");
    }
  }

  private resolveActiveLabel(expr: string | null, mask: number): string | null {
    if (expr === null) return null;
    const matched = this.spec.presets.find((p) => p.expr === expr || p.regionBitmask === mask);
    return matched !== undefined ? matched.label : expr;
  }

  private resetState(): void {
    this.activeExpr = this.spec.initialHighlightExpr;
    this.activeMask = this.spec.initialHighlightMask;
    this.activeLabel = this.resolveActiveLabel(this.activeExpr, this.activeMask);
    this.pinnedRegionMask = null;
    this.hoverRegionMask = null;
    if (this.exprErrorEl !== null) {
      this.exprErrorEl.textContent = "";
      this.exprErrorEl.hidden = true;
    }
    this.syncControlsUi();
    this.applyHighlightVisuals();
    this.updateReadouts();
  }

  private setSelection(
    expr: string | null,
    mask: number,
    label: string | null,
    pinnedMask: number | null = null,
  ): void {
    this.activeExpr = expr;
    this.activeMask = mask;
    this.activeLabel = label;
    this.pinnedRegionMask = pinnedMask;
    if (this.exprErrorEl !== null) {
      this.exprErrorEl.textContent = "";
      this.exprErrorEl.hidden = true;
    }
    this.syncControlsUi();
    this.applyHighlightVisuals();
    this.updateReadouts();
  }

  private buildControls(container: HTMLDivElement): void {
    container.replaceChildren();
    const locale = getActiveLocale();

    // Row 1: Preset chips
    if (this.spec.presets.length > 0) {
      const presetRow = container.createDiv({ cls: "fastviz-venn-presets" });

      for (const preset of this.spec.presets) {
        const btn = presetRow.createEl("button", {
          cls: "fastviz-appearance-chip fastviz-venn-preset-chip",
          text: preset.label,
          title: preset.expr,
          attr: { type: "button", "data-venn-expr": preset.expr },
        });
        this.resources.listen(btn, "click", () => {
          if (
            this.activeMask === preset.regionBitmask
            && this.activeExpr === preset.expr
            && this.pinnedRegionMask === null
          ) {
            this.setSelection(null, 0, null, null);
          } else {
            this.setSelection(preset.expr, preset.regionBitmask, preset.label, null);
          }
        });
        this.presetButtons.push({
          expr: preset.expr,
          mask: preset.regionBitmask,
          label: preset.label,
          button: btn,
        });
      }

      const clearBtn = presetRow.createEl("button", {
        cls: "fastviz-tool-button fastviz-venn-clear-btn",
        text: locale === "en" ? "Clear" : "清除",
        attr: { type: "button" },
      });
      clearBtn.hidden = this.activeMask === 0 && this.pinnedRegionMask === null;
      this.resources.listen(clearBtn, "click", () => {
        this.setSelection(null, 0, null, null);
      });
      this.clearButton = clearBtn;
    }

    // Row 2: Custom set algebra expression input
    const exprRow = container.createDiv({ cls: "fastviz-venn-expr-row" });

    exprRow.createSpan({
      cls: "fastviz-venn-expr-label",
      text: locale === "en" ? "Expression" : "集合表达式",
    });

    const sampleA = this.spec.sets[0]?.id ?? "A";
    const sampleB = this.spec.sets[1]?.id ?? "B";
    const input = exprRow.createEl("input", {
      cls: "fastviz-venn-expr-input",
      attr: {
        type: "text",
        placeholder: locale === "en"
          ? `e.g. ${sampleA} & ${sampleB}, ${sampleA} - ${sampleB}, !(${sampleA} | ${sampleB})`
          : `例如 ${sampleA} & ${sampleB}、${sampleA} - ${sampleB}、!(${sampleA} | ${sampleB})`,
        "aria-label": locale === "en" ? "Set algebra expression" : "集合代数表达式",
      },
    });
    input.value = this.activeExpr ?? "";
    this.exprInput = input;

    const errSpan = exprRow.createSpan({ cls: "fastviz-venn-expr-error" });
    errSpan.hidden = true;
    this.exprErrorEl = errSpan;

    const applyExpr = (): void => {
      const text = input.value.trim();
      if (text.length === 0) {
        this.setSelection(null, 0, null, null);
        return;
      }
      try {
        const compiled = compileBoolExpr(text, this.setRefs);
        const label = this.resolveActiveLabel(text, compiled.regionBitmask);
        this.setSelection(text, compiled.regionBitmask, label, null);
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        errSpan.textContent = msg;
        errSpan.hidden = false;
      }
    };

    this.resources.listen(input, "keydown", (ev) => {
      const keyEvent = ev as KeyboardEvent;
      if (keyEvent.key === "Enter") {
        keyEvent.preventDefault();
        applyExpr();
      } else if (keyEvent.key === "Escape") {
        input.value = "";
        this.setSelection(null, 0, null, null);
      }
    });

    this.resources.listen(input, "change", () => {
      applyExpr();
    });

    this.syncControlsUi();
  }

  private syncControlsUi(): void {
    const effectiveMask = this.pinnedRegionMask !== null ? (1 << this.pinnedRegionMask) : this.activeMask;
    for (const item of this.presetButtons) {
      const isActive = this.pinnedRegionMask === null
        && effectiveMask > 0
        && item.mask === effectiveMask
        && (this.activeExpr === item.expr || this.activeLabel === item.label);
      if (isActive) item.button.classList.add("is-active");
      else item.button.classList.remove("is-active");
    }
    if (this.clearButton !== null) {
      this.clearButton.hidden = effectiveMask === 0 && this.pinnedRegionMask === null;
    }
    if (this.exprInput !== null && this.exprInput.value !== (this.activeExpr ?? "")) {
      this.exprInput.value = this.activeExpr ?? "";
    }
  }

  private resolveSetColors(theme: ThemeInfo): string[] {
    const preset = getPlotStylePreset(this.style, theme);
    return this.spec.sets.map((s, idx) => s.color ?? preset.curveColors[idx % preset.curveColors.length] ?? "#0284c7");
  }

  private renderSvg(preserveCamera: boolean): void {
    if (this.frame === null) return;
    const theme = this.io.services.theme.current;
    const palette = getSandboxStylePalette(this.style, theme);
    const setColors = this.resolveSetColors(theme);
    const isDark = theme.mode === "dark";

    const refs = buildVennSvg({
      uid: this.uid,
      spec: this.displayMode === "schematic" && this.spec.layout === "euler"
        ? { ...this.spec, layout: "venn" }
        : this.spec,
      layout: this.layout,
      palette,
      setColors,
      isDark,
    });
    this.svgRefs = refs;
    this.bindSvgInteraction(refs.svg);

    this.frame.mountSvg(
      refs.svg,
      {
        x: 0,
        y: 0,
        width: this.layout.viewWidth,
        height: this.layout.viewHeight,
        padding: 8,
      },
      preserveCamera,
    );
    this.applyHighlightVisuals();
  }

  private mapClientToSvg(svg: SVGSVGElement, clientX: number, clientY: number): { x: number; y: number } {
    const viewportPoint = this.frame?.viewport.clientToLogical(clientX, clientY);
    if (viewportPoint !== null && viewportPoint !== undefined) {
      return viewportPoint;
    }
    const rect = typeof svg.getBoundingClientRect === "function" ? svg.getBoundingClientRect() : null;
    if (rect !== null && rect.width > 0 && rect.height > 0) {
      const camera = this.frame?.viewport.getCameraBox();
      const vx = camera?.x ?? 0;
      const vy = camera?.y ?? 0;
      const vw = camera?.width ?? this.layout.viewWidth;
      const vh = camera?.height ?? this.layout.viewHeight;
      return {
        x: vx + ((clientX - rect.left) / rect.width) * vw,
        y: vy + ((clientY - rect.top) / rect.height) * vh,
      };
    }
    return { x: clientX, y: clientY };
  }

  private hitTestPoint(x: number, y: number): number | null {
    const u = this.layout.universeBox;
    if (x < u.x || x > u.x + u.width || y < u.y || y > u.y + u.height) {
      return null;
    }
    const mask = hitTestBitmask(this.layout.shapes, x, y);
    if (mask === 0) {
      const compActive = this.spec.universe !== null
        || (this.activeMask & 1) === 1
        || (this.spec.regions[0]?.size ?? 0) > 0;
      return compActive ? 0 : null;
    }
    return mask;
  }

  private bindSvgInteraction(svg: SVGSVGElement): void {
    this.svgResources?.dispose();
    const bag = new ResourceBag(this.io.services.diagnostics);
    this.svgResources = bag;

    bag.listen(svg, "pointermove", (ev) => {
      const pe = ev as PointerEvent;
      if (pe.pointerType === "touch") return;
      const pt = this.mapClientToSvg(svg, pe.clientX, pe.clientY);
      const nextMask = this.hitTestPoint(pt.x, pt.y);
      if (nextMask !== this.hoverRegionMask) {
        this.hoverRegionMask = nextMask;
        this.applyHighlightVisuals();
        this.updateReadouts();
      }
    });

    bag.listen(svg, "pointerleave", () => {
      if (this.hoverRegionMask !== null) {
        this.hoverRegionMask = null;
        this.applyHighlightVisuals();
        this.updateReadouts();
      }
    });

    bag.listen(svg, "click", (ev) => {
      const me = ev as MouseEvent;
      const pt = this.mapClientToSvg(svg, me.clientX, me.clientY);
      const hitMask = this.hitTestPoint(pt.x, pt.y);
      if (hitMask === null) {
        if (this.pinnedRegionMask !== null || this.activeMask !== 0) {
          this.setSelection(null, 0, null, null);
        }
        return;
      }
      if (this.pinnedRegionMask === hitMask) {
        this.setSelection(null, 0, null, null);
      } else {
        const region = this.spec.regions[hitMask];
        const expr = region?.expression ?? null;
        this.setSelection(null, 1 << hitMask, expr, hitMask);
      }
    });
  }

  private getDisplayedHighlightMask(): number {
    if (this.hoverRegionMask !== null) {
      return 1 << this.hoverRegionMask;
    }
    if (this.pinnedRegionMask !== null) {
      return 1 << this.pinnedRegionMask;
    }
    return this.activeMask;
  }

  private applyHighlightVisuals(): void {
    if (this.svgRefs === null) return;
    const theme = this.io.services.theme.current;
    const palette = getSandboxStylePalette(this.style, theme);
    updateVennHighlights({
      uid: this.uid,
      refs: this.svgRefs,
      spec: this.spec,
      layout: this.layout,
      palette,
      isDark: theme.mode === "dark",
      effectiveMask: this.getDisplayedHighlightMask(),
    });
    this.syncTableSelection();
  }

  private updateReadouts(): void {
    if (this.frame === null) return;
    const isEn = getActiveLocale() === "en";
    const items: ReadoutValue[] = [];
    const total = this.spec.totalCount;

    if (this.hoverRegionMask !== null) {
      const region = this.spec.regions[this.hoverRegionMask];
      const desc = region.label !== null ? `${region.expression} (${region.label})` : region.expression;
      items.push({
        label: isEn ? "Region" : "当前分区",
        value: region.mask,
        formatted: desc,
      });
      if (this.spec.hasNumericData) {
        const count = region.size ?? 0;
        items.push({
          label: isEn ? "Count" : "数量",
          value: count,
          formatted: total > 0 ? `${formatVennNumber(count)} (${formatVennPercent(count, total)})` : formatVennNumber(count),
        });
      }
      if (this.spec.hasElements) {
        items.push({
          label: isEn ? "Elements" : "元素",
          value: region.elements.length,
          formatted: region.elements.length > 0 ? region.elements.join(", ") : "∅",
        });
      }
      this.frame.setReadouts(items);
      return;
    }

    const selectionMask = this.pinnedRegionMask !== null ? (1 << this.pinnedRegionMask) : this.activeMask;
    if (selectionMask !== 0) {
      const matchedRegions = this.spec.regions.filter((r) => ((selectionMask >>> r.mask) & 1) === 1);
      const labelText = this.pinnedRegionMask !== null
        ? (this.spec.regions[this.pinnedRegionMask]?.expression ?? "")
        : (this.activeLabel ?? this.activeExpr ?? "");

      items.push({
        label: isEn ? "Selection" : "选中区域",
        value: selectionMask,
        formatted: labelText,
      });

      if (this.spec.hasNumericData) {
        const sum = matchedRegions.reduce((acc, r) => acc + (r.size ?? 0), 0);
        items.push({
          label: isEn ? "Count" : "数量",
          value: sum,
          formatted: total > 0 ? `${formatVennNumber(sum)} (${formatVennPercent(sum, total)})` : formatVennNumber(sum),
        });
      }

      if (this.pinnedRegionMask !== null && !this.layout.regions[this.pinnedRegionMask]?.exists) {
        items.push({
          label: isEn ? "Geometry" : "几何定位",
          value: 0,
          formatted: isEn ? "Table count only (no drawn area)" : "仅表格计数（图中无对应几何面积）",
        });
      }

      if (this.spec.hasElements) {
        const elems = matchedRegions.flatMap((r) => r.elements);
        items.push({
          label: isEn ? "Elements" : "元素",
          value: elems.length,
          formatted: elems.length > 0 ? elems.join(", ") : "∅",
        });
      }

      this.frame.setReadouts(items);
      return;
    }

    // Idle summary readout
    if (this.spec.hasNumericData) {
      const unionCount = this.spec.regions.slice(1).reduce((acc, r) => acc + (r.size ?? 0), 0);
      const unionExpr = `|${this.spec.sets.map((s) => s.id).join(" ∪ ")}|`;
      items.push({
        label: unionExpr,
        value: unionCount,
        formatted: formatVennNumber(unionCount),
      });
      if (this.spec.universe !== null) {
        const compCount = this.spec.regions[0]?.size ?? 0;
        items.push({
          label: isEn ? "Complement" : "补集",
          value: compCount,
          formatted: formatVennNumber(compCount),
        });
      }
      items.push({
        label: isEn ? "Tip" : "交互提示",
        value: 0,
        formatted: isEn ? "Hover or tap a region" : "悬停或点击任意区域查看详情",
      });
    } else {
      items.push({
        label: isEn ? "Tip" : "交互提示",
        value: 0,
        formatted: isEn ? "Hover/tap regions or select a set operation below" : "悬停或点击分区查看表达式，或选用下方集合运算预设",
      });
    }

    this.frame.setReadouts(items);
  }
}
