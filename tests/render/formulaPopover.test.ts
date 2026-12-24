import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Diagnostics } from "../../src/core/runtime/diagnostics";
import { ResourceBag } from "../../src/core/runtime/resourceBag";
import type { FormulaPopoverModel } from "../../src/core/expr/toLatex";
import { createPlotContainer } from "../../src/render/ui/container";
import { attachFormulaPopover } from "../../src/render/ui/formulaPopover";
import { createTemplateFrame } from "../../src/templates/shared/templateFrame";

class MockClassList {
  private readonly items = new Set<string>();
  add(...tokens: string[]): void {
    for (const token of tokens) {
      if (token) this.items.add(token);
    }
  }
  remove(...tokens: string[]): void {
    for (const token of tokens) this.items.delete(token);
  }
  toggle(token: string, force?: boolean): boolean {
    const next = force ?? !this.items.has(token);
    if (next) this.items.add(token);
    else this.items.delete(token);
    return next;
  }
  contains(token: string): boolean {
    return this.items.has(token);
  }
}

class MockEl {
  readonly tagName: string;
  readonly classList = new MockClassList();
  readonly attributes = new Map<string, string>();
  readonly dataset: Record<string, string> = {};
  readonly style: Record<string, unknown> = {
    setProperty: (k: string, v: string) => {
      this.style[k] = v;
    },
  };
  readonly listeners = new Map<string, Set<EventListener>>();
  readonly children: MockEl[] = [];
  parent: MockEl | null = null;
  get parentElement(): MockEl | null {
    return this.parent;
  }
  hidden = false;
  tabIndex = 0;
  clientWidth = 640;
  scrollWidth = 100;
  textContent = "";
  ownerDocument = {
    defaultView: null as Window | null,
    createElement: (tag: string) => new MockEl(tag),
  };

  constructor(tagName: string) {
    this.tagName = tagName;
  }

  private applyOptions(opts?: { cls?: string; text?: string; attr?: Record<string, string> }): void {
    if (opts?.cls) {
      for (const token of opts.cls.split(/\s+/)) this.classList.add(token);
    }
    if (opts?.text !== undefined) this.textContent = opts.text;
    if (opts?.attr) {
      for (const [k, v] of Object.entries(opts.attr)) this.setAttribute(k, v);
    }
  }

  createEl(tag: string, opts?: { cls?: string; text?: string; attr?: Record<string, string> }): MockEl {
    const el = new MockEl(tag);
    el.parent = this;
    el.applyOptions(opts);
    this.children.push(el);
    return el;
  }

  createDiv(opts?: { cls?: string; text?: string; attr?: Record<string, string> }): MockEl {
    return this.createEl("div", opts);
  }

  createSpan(opts?: { cls?: string; text?: string; attr?: Record<string, string> }): MockEl {
    return this.createEl("span", opts);
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  replaceChildren(...nodes: Array<MockEl | string>): void {
    this.children.length = 0;
    this.textContent = "";
    for (const node of nodes) {
      if (typeof node === "string") {
        this.textContent += node;
      } else {
        node.parent = this;
        this.children.push(node);
      }
    }
  }

  remove(): void {
    if (this.parent !== null) {
      const idx = this.parent.children.indexOf(this);
      if (idx >= 0) this.parent.children.splice(idx, 1);
      this.parent = null;
    }
  }

  addEventListener(type: string, listener: EventListener): void {
    let set = this.listeners.get(type);
    if (set === undefined) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  removeEventListener(type: string, listener: EventListener): void {
    this.listeners.get(type)?.delete(listener);
  }

  dispatch(type: string, extra?: Record<string, unknown>): void {
    const event = { type, ...extra } as unknown as Event;
    for (const listener of this.listeners.get(type) ?? []) {
      listener(event);
    }
  }

  querySelector(selector: string): MockEl | null {
    return this.findAll((el) => matchesSimpleSelector(el, selector))[0] ?? null;
  }

  findAll(predicate: (el: MockEl) => boolean): MockEl[] {
    const out: MockEl[] = [];
    const visit = (node: MockEl): void => {
      if (predicate(node)) out.push(node);
      for (const child of node.children) visit(child);
    };
    visit(this);
    return out;
  }
}

function matchesSimpleSelector(el: MockEl, selector: string): boolean {
  if (selector.startsWith(".")) return el.classList.contains(selector.slice(1));
  return el.tagName === selector;
}

const SAMPLE_MODEL: FormulaPopoverModel = {
  formulas: [
    { latex: "\\cos(x) + \\cos(y) + \\cos(z) = E", plainText: "cos(x) + cos(y) + cos(z) = E" },
  ],
  domainsLatex: "x \\in [-\\pi,\\, \\pi],\\quad y \\in [-\\pi,\\, \\pi]",
  domainsText: "x ∈ [-π, π]；y ∈ [-π, π]",
  overflowCount: 0,
};

describe("formulaPopover", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("reveals after hover delay, renders MathJax lazily once, and caches across hovers", async () => {
    const stage = new MockEl("div");
    const resources = new ResourceBag(new Diagnostics());
    const renderMath = vi.fn(async (latex: string) => {
      const node = new MockEl("mjx-container");
      node.textContent = `MATH:${latex}`;
      return node as unknown as HTMLElement;
    });

    attachFormulaPopover({
      stage: stage as unknown as HTMLElement,
      model: SAMPLE_MODEL,
      resources,
      renderMath,
      showDelayMs: 150,
    });

    const popover = stage.querySelector(".fastviz-formula-popover");
    expect(popover).not.toBeNull();
    expect(popover!.classList.contains("is-visible")).toBe(false);
    expect(renderMath).not.toHaveBeenCalled();

    stage.dispatch("pointerenter", { pointerType: "mouse" });
    vi.advanceTimersByTime(140);
    expect(popover!.classList.contains("is-visible")).toBe(false);

    vi.advanceTimersByTime(20);
    await Promise.resolve();
    expect(popover!.classList.contains("is-visible")).toBe(true);
    expect(renderMath).toHaveBeenCalledTimes(2); // 1 formula + 1 domain line

    const mathHost = popover!.querySelector(".fastviz-formula-math");
    expect(mathHost!.classList.contains("is-fallback")).toBe(false);
    expect(mathHost!.children[0]?.textContent).toBe("MATH:\\cos(x) + \\cos(y) + \\cos(z) = E");

    // Hover out and back in — should NOT invoke renderMath again.
    stage.dispatch("pointerleave");
    expect(popover!.classList.contains("is-visible")).toBe(false);
    stage.dispatch("pointerenter", { pointerType: "mouse" });
    vi.advanceTimersByTime(200);
    await Promise.resolve();
    expect(popover!.classList.contains("is-visible")).toBe(true);
    expect(renderMath).toHaveBeenCalledTimes(2);

    resources.dispose();
  });

  it("hides immediately on pointerdown, wheel, and cancels pending reveal on pointerleave", () => {
    const stage = new MockEl("div");
    const resources = new ResourceBag(new Diagnostics());
    attachFormulaPopover({
      stage: stage as unknown as HTMLElement,
      model: SAMPLE_MODEL,
      resources,
      showDelayMs: 160,
    });
    const popover = stage.querySelector(".fastviz-formula-popover")!;

    // Cancel pending show on pointerleave
    stage.dispatch("pointerenter", { pointerType: "mouse" });
    vi.advanceTimersByTime(80);
    stage.dispatch("pointerleave");
    vi.advanceTimersByTime(200);
    expect(popover.classList.contains("is-visible")).toBe(false);

    // Reveal, then hide on pointerdown
    stage.dispatch("pointerenter", { pointerType: "mouse" });
    vi.advanceTimersByTime(200);
    expect(popover.classList.contains("is-visible")).toBe(true);
    stage.dispatch("pointerdown");
    expect(popover.classList.contains("is-visible")).toBe(false);
    stage.dispatch("pointerup");

    // Reveal, then hide on wheel and respect cooldown
    stage.dispatch("pointermove", { pointerType: "mouse" });
    vi.advanceTimersByTime(200);
    expect(popover.classList.contains("is-visible")).toBe(true);
    stage.dispatch("wheel");
    expect(popover.classList.contains("is-visible")).toBe(false);
    stage.dispatch("pointermove", { pointerType: "mouse" });
    vi.advanceTimersByTime(200);
    expect(popover.classList.contains("is-visible")).toBe(false);

    resources.dispose();
  });

  it("keeps plain-text fallback when renderMath is omitted or returns null", async () => {
    const stage = new MockEl("div");
    const resources = new ResourceBag(new Diagnostics());
    attachFormulaPopover({
      stage: stage as unknown as HTMLElement,
      model: SAMPLE_MODEL,
      resources,
      renderMath: async () => null,
      showDelayMs: 100,
    });

    stage.dispatch("pointerenter", { pointerType: "mouse" });
    vi.advanceTimersByTime(120);
    await Promise.resolve();

    const mathHost = stage.querySelector(".fastviz-formula-math")!;
    expect(mathHost.classList.contains("is-fallback")).toBe(true);
    expect(mathHost.textContent).toBe("cos(x) + cos(y) + cos(z) = E");
    resources.dispose();
  });

  it("is a no-op on mobile or touch pointers", () => {
    const mobileStage = new MockEl("div");
    const mobileRes = new ResourceBag(new Diagnostics());
    attachFormulaPopover({
      stage: mobileStage as unknown as HTMLElement,
      model: SAMPLE_MODEL,
      resources: mobileRes,
      isMobile: true,
    });
    expect(mobileStage.querySelector(".fastviz-formula-popover")).toBeNull();
    mobileRes.dispose();

    const desktopStage = new MockEl("div");
    const desktopRes = new ResourceBag(new Diagnostics());
    attachFormulaPopover({
      stage: desktopStage as unknown as HTMLElement,
      model: SAMPLE_MODEL,
      resources: desktopRes,
      showDelayMs: 100,
    });
    desktopStage.dispatch("pointerenter", { pointerType: "touch" });
    vi.advanceTimersByTime(200);
    expect(desktopStage.querySelector(".fastviz-formula-popover")!.classList.contains("is-visible")).toBe(false);
    desktopRes.dispose();
  });
});

describe("accessible aria-labelledby migration", () => {
  it("uses aria-labelledby + .fastviz-sr-only instead of aria-label on plot stage", () => {
    const host = new MockEl("div");
    const resources = new ResourceBag(new Diagnostics());
    const elements = createPlotContainer(host as unknown as HTMLElement, {
      kind: "plot3d",
      height: 400,
      title: "Fermi Surface",
      ariaLabel: "3D 空间图：cos(x) + cos(y) + cos(z) = E；x ∈ [-π, π]",
      resources,
    });

    const stage = elements.stage as unknown as MockEl;
    const root = elements.root as unknown as MockEl;
    expect(stage.getAttribute("aria-label")).toBeNull();
    expect(stage.getAttribute("aria-labelledby")).toBe(elements.srDescriptionId);
    expect(stage.dataset.fvAriaDescId).toBe(elements.srDescriptionId);

    const srNode = root.querySelector(".fastviz-sr-only");
    expect(srNode).not.toBeNull();
    expect(srNode!.getAttribute("id")).toBe(elements.srDescriptionId);
    expect(srNode!.textContent).toContain("cos(x) + cos(y) + cos(z) = E");
    resources.dispose();
  });

  it("uses aria-labelledby + .fastviz-sr-only instead of aria-label on template stage", () => {
    const host = new MockEl("div");
    const frame = createTemplateFrame(host as unknown as HTMLElement, {
      kind: "venn",
      ariaLabel: "SQL JOIN Venn Diagram",
      viewportMode: "custom",
    });

    const stage = frame.stage as unknown as MockEl;
    const root = frame.root as unknown as MockEl;
    expect(stage.getAttribute("aria-label")).toBeNull();
    const descId = stage.getAttribute("aria-labelledby");
    expect(descId).toBeTruthy();
    expect(stage.dataset.fvAriaDescId).toBe(descId);

    const srNode = root.querySelector(".fastviz-sr-only");
    expect(srNode).not.toBeNull();
    expect(srNode!.getAttribute("id")).toBe(descId);
    expect(srNode!.textContent).toBe("SQL JOIN Venn Diagram");
    frame.dispose();
  });
});
