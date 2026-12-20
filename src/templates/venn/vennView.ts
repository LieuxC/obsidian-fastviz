import { getActiveLocale } from "../../core/i18n";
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

export class VennInstance implements TemplateInstance {
  private readonly uid = `fv-venn-${nextVennUid++}`;
  private readonly resources: ResourceBag;
  private svgResources: ResourceBag | null = null;
  private readonly setRefs: readonly VennSetRef[];
  private readonly layout: VennLayoutResult;

  private frame: TemplateFrameElements | null = null;
  private svgRefs: VennSvgRefs | null = null;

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
    this.layout = computeVennLayout(spec, 640, spec.height);
  }

  mount(host: HTMLElement): void {
    if (this.disposed) throw new Error("维恩图模板实例已释放。");
    if (this.frame !== null) return;

    const locale = getActiveLocale();
    const defaultSubtitle = this.buildDefaultSubtitle(locale);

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
        ? () => {
          if (this.frame !== null) void this.io.onExportPng?.(this.frame.staticLayer, this.spec.layout);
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

    this.buildControls(frame.controls);
    this.renderSvg(false);
    this.updateReadouts();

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

  private buildDefaultSubtitle(locale: "zh" | "en"): string {
    const n = this.spec.sets.length;
    if (this.spec.layout === "euler") {
      return locale === "en"
        ? `Euler (${n} sets · area-proportional)`
        : `欧拉图 · ${n} 集合面积比例`;
    }
    const regionCount = 1 << n;
    return locale === "en"
      ? `Venn (${n} sets · ${regionCount} regions)`
      : `维恩图 · ${n} 集合 ${regionCount} 分区`;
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
      spec: this.spec,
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
