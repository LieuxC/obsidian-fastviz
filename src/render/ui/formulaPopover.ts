import type { FormulaPopoverModel } from "../../core/expr/toLatex";
import type { ResourceBag } from "../../core/runtime/resourceBag";

export type MathJaxRenderFn = (latex: string, display?: boolean) => Promise<HTMLElement | null>;

export interface FormulaPopoverOptions {
  stage: HTMLElement;
  model: FormulaPopoverModel;
  resources: ResourceBag;
  renderMath?: MathJaxRenderFn;
  isMobile?: boolean;
  showDelayMs?: number;
}

export interface FormulaPopoverHandle {
  dispose: () => void;
  hide: () => void;
}

const DEFAULT_SHOW_DELAY_MS = 160;
const WHEEL_COOLDOWN_MS = 600;

/**
 * Attaches a Studio Liquid Glass floating LaTeX formula popover to a chart stage.
 * - Uses injected `renderMath` (Obsidian MathJax in host) with plain-text fallback.
 * - Renders MathJax lazily on first reveal and caches the DOM across hovers.
 * - Auto-hides immediately on pointerdown, wheel, and pointerleave to avoid obstructing interaction.
 * - No-op on mobile touch devices or empty formula models.
 */
export function attachFormulaPopover(options: FormulaPopoverOptions): FormulaPopoverHandle {
  const { stage, model, resources, renderMath } = options;
  if (options.isMobile === true || model.formulas.length === 0) {
    return {
      dispose: () => undefined,
      hide: () => undefined,
    };
  }

  const showDelayMs = options.showDelayMs ?? DEFAULT_SHOW_DELAY_MS;
  const popover = stage.createDiv({
    cls: "fastviz-formula-popover",
    attr: { "aria-hidden": "true" },
  });

  let disposed = false;
  let visible = false;
  let interacting = false;
  let wheelCooling = false;
  let rendered = false;
  let renderStarted = false;
  let showTimer: number | null = null;
  let wheelTimer: number | null = null;

  const clearShowTimer = (): void => {
    if (showTimer !== null) {
      resources.clearTimeout(showTimer);
      showTimer = null;
    }
  };

  const clearWheelTimer = (): void => {
    if (wheelTimer !== null) {
      resources.clearTimeout(wheelTimer);
      wheelTimer = null;
    }
  };

  const hide = (): void => {
    clearShowTimer();
    if (!visible) return;
    visible = false;
    popover.classList.remove("is-visible");
  };

  const ensureContentRendered = (): void => {
    if (rendered || renderStarted || disposed) return;
    renderStarted = true;

    const body = popover.createDiv({ cls: "fastviz-formula-popover-body" });
    const list = body.createDiv({ cls: "fastviz-formula-list" });
    const pendingTasks: Array<Promise<void>> = [];

    const renderInto = (host: HTMLElement, latex: string, fallbackText: string): void => {
      // Populate readable fallback immediately so there is never an empty flash while MathJax loads.
      host.textContent = fallbackText;
      host.classList.add("is-fallback");
      if (renderMath === undefined) return;
      const task = renderMath(latex, false)
        .then((node) => {
          if (disposed || node === null) return;
          host.replaceChildren(node);
          host.classList.remove("is-fallback");
        })
        .catch(() => {
          // Keep plain-text fallback when MathJax rejects.
        });
      pendingTasks.push(task);
    };

    for (const entry of model.formulas) {
      const row = list.createDiv({ cls: "fastviz-formula-row" });
      if (entry.label !== undefined && entry.label.length > 0 && entry.label !== entry.plainText) {
        row.createSpan({ cls: "fastviz-formula-tag", text: entry.label });
      }
      const mathHost = row.createSpan({ cls: "fastviz-formula-math" });
      renderInto(mathHost, entry.latex, entry.plainText);
    }

    if (model.overflowCount > 0) {
      list.createSpan({
        cls: "fastviz-formula-more",
        text: `+${model.overflowCount}`,
      });
    }

    if (model.domainsLatex !== null && model.domainsText !== null) {
      const domainEl = body.createDiv({ cls: "fastviz-formula-domains" });
      renderInto(domainEl, model.domainsLatex, model.domainsText);
    }

    rendered = true;
    if (pendingTasks.length > 0) {
      void Promise.all(pendingTasks);
    }
  };

  const show = (): void => {
    clearShowTimer();
    if (disposed || interacting || wheelCooling) return;
    ensureContentRendered();
    if (visible) return;
    visible = true;
    popover.classList.add("is-visible");
  };

  const scheduleShow = (): void => {
    if (disposed || interacting || wheelCooling || visible || showTimer !== null) return;
    showTimer = resources.timeout(() => {
      showTimer = null;
      show();
    }, showDelayMs);
  };

  const isTouchPointer = (event: Event): boolean => {
    const pointerType = (event as PointerEvent).pointerType;
    return pointerType === "touch";
  };

  resources.listen(stage, "pointerenter", (event) => {
    if (isTouchPointer(event)) return;
    scheduleShow();
  });

  resources.listen(stage, "pointermove", (event) => {
    if (isTouchPointer(event)) return;
    if (!visible && !interacting && !wheelCooling && showTimer === null) {
      scheduleShow();
    }
  });

  resources.listen(stage, "pointerleave", () => {
    interacting = false;
    hide();
  });

  resources.listen(stage, "pointerdown", () => {
    interacting = true;
    hide();
  });

  resources.listen(stage, "pointerup", () => {
    interacting = false;
  });

  resources.listen(stage, "pointercancel", () => {
    interacting = false;
  });

  resources.listen(stage, "wheel", () => {
    hide();
    wheelCooling = true;
    clearWheelTimer();
    wheelTimer = resources.timeout(() => {
      wheelTimer = null;
      wheelCooling = false;
    }, WHEEL_COOLDOWN_MS);
  });

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    clearShowTimer();
    clearWheelTimer();
    visible = false;
    popover.remove();
  };

  resources.add(dispose);
  return { dispose, hide };
}
