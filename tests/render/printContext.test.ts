import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("obsidian", () => ({
  MarkdownRenderChild: class {
    constructor(public containerEl: HTMLElement) {}
    onload(): void {}
    onunload(): void {}
  },
  TFile: class {
    path = "";
    stat = { size: 0 };
  },
  Notice: class {},
  Modal: class {},
}));

import { TFile } from "obsidian";
import { TemplateChild } from "../../obsidian/templateChild";
import { collectCardAnnotationSnapshot, composeAnnotatedPng } from "../../src/render/ui/exportPng";
import { createParamControls } from "../../src/render/ui/paramControls";
import { isPrintContext, prefersReducedMotion, registerPrintLifecycle } from "../../src/render/ui/printContext";
import { createToolbar, VIEW_OUTPUT_CAPABILITIES, type ViewOutputKind } from "../../src/render/ui/toolbar";
import { createStepPlayer } from "../../src/templates/shared/stepPlayer";
import { createMockDom, createMockServices, type MockElement } from "../sandbox/domStub";

describe("isPrintContext", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("detects an ancestor print container", () => {
    const element = { closest: vi.fn(() => ({})) } as unknown as HTMLElement;

    expect(isPrintContext(element)).toBe(true);
    expect(element.closest).toHaveBeenCalledWith(".print");
  });

  it("returns false outside print export", () => {
    const element = { closest: vi.fn(() => null) } as unknown as HTMLElement;

    expect(isPrintContext(element)).toBe(false);
  });

  it("S8.8a: exposes exact 9-view output capabilities synchronized with bilingual README docs and toolbar actions", async () => {
    const allKinds: ViewOutputKind[] = ["plot", "plot3d", "matrix", "venn", "tree", "ds", "mem", "pipeline", "sandbox"];
    expect(Object.keys(VIEW_OUTPUT_CAPABILITIES).sort()).toEqual([...allKinds].sort());
    expect(VIEW_OUTPUT_CAPABILITIES.plot.saveToBlock).toBe(true);
    expect(VIEW_OUTPUT_CAPABILITIES.plot3d.saveToBlock).toBe(true);
    expect(VIEW_OUTPUT_CAPABILITIES.venn.saveToBlock).toBe(true);
    expect(VIEW_OUTPUT_CAPABILITIES.matrix.saveToBlock).toBe(false);
    expect(VIEW_OUTPUT_CAPABILITIES.pipeline.copyPng).toBe(false);
    expect(VIEW_OUTPUT_CAPABILITIES.pipeline.exportPng).toBe(false);
    expect(VIEW_OUTPUT_CAPABILITIES.sandbox.copyPng).toBe(false);
    expect(VIEW_OUTPUT_CAPABILITIES.sandbox.exportPng).toBe(false);

    // Toolbar renders only backed actions — no fake no-op buttons
    const { host } = createMockDom();
    const toolbarEl = host.createDiv();
    const onExport = vi.fn();
    const onAnnotated = vi.fn();
    const cleanup = createToolbar(toolbarEl, {
      kind: "template",
      onExportPng: onExport,
      onExportAnnotatedPng: onAnnotated,
    });
    const mockBar = toolbarEl as unknown as MockElement;
    const buttons = mockBar.findAll((el) => el.tagName === "button");
    expect(buttons.some((b) => b.textContent.includes("保存"))).toBe(false);
    expect(buttons.some((b) => b.textContent.includes("复制"))).toBe(false);
    const annotatedItem = buttons.find((b) => b.getAttribute("role") === "menuitem" && (b.getAttribute("aria-label") ?? "").includes("标题与图例"));
    expect(annotatedItem).toBeDefined();
    annotatedItem?.dispatchEvent({ type: "click" });
    expect(onAnnotated).toHaveBeenCalledTimes(1);
    expect(onExport).not.toHaveBeenCalled();
    cleanup();

    // Bilingual README tables mention all 9 view types and sandbox non-screenshot boundary
    const fsSpec = "node:fs";
    const pathSpec = "node:path";
    const fsMod = (await import(fsSpec)) as { readFileSync(p: string, enc: string): string };
    const pathMod = (await import(pathSpec)) as { resolve(...parts: string[]): string };
    const readmeEn = fsMod.readFileSync(pathMod.resolve("README.md"), "utf8");
    const readmeZh = fsMod.readFileSync(pathMod.resolve("README.zh-CN.md"), "utf8");
    for (const kind of allKinds) {
      expect(readmeEn).toContain(`\`${kind}\``);
      expect(readmeZh).toContain(`\`${kind}\``);
    }
    expect(readmeEn).toContain("Export with notes");
    expect(readmeEn).toContain("do not promise generic PNG screenshots");
    expect(readmeZh).toContain("带说明导出");
    expect(readmeZh).toContain("不为任意作者 HTML 承诺通用 PNG 截图");
  });

  it("S8.8b: collects committed annotation snapshot (excluding hidden series & solid-surface fake colorbars) and respects pixel budget + resource cleanup", async () => {
    const { host } = createMockDom();
    const card = host.createDiv({ cls: "fastviz" });
    card.createSpan({ cls: "fastviz-title", text: "9-Curve Plot" });
    const legend = card.createDiv({ cls: "fastviz-legend" });
    for (let i = 0; i < 9; i += 1) {
      const chip = legend.createEl("button", {
        cls: i === 2 ? "fastviz-legend-chip is-muted" : "fastviz-legend-chip",
        attr: { type: "button", "aria-pressed": String(i !== 2) },
      });
      chip.dataset.seriesColor = `#0${i}84c7`;
      chip.dataset.dashArray = i % 2 === 1 ? "6 3" : "solid";
      chip.createSpan({ cls: "fastviz-legend-text", text: `f${i}(x)` });
    }
    // Hidden colorbar (solid-color 3D surface) MUST NOT appear in snapshot
    const hiddenCb = card.createDiv({ cls: "fastviz-colorbar" });
    hiddenCb.hidden = true;
    hiddenCb.dataset.gradientCss = "linear-gradient(90deg, #000, #fff)";
    // Visible warning banner
    card.createDiv({ cls: "fastviz-approx-banner", text: "Area approximate" });

    const snap = collectCardAnnotationSnapshot(card);
    expect(snap.title).toBe("9-Curve Plot");
    expect(snap.legend).toHaveLength(8);
    expect(snap.legend?.some((item) => item.label === "f2(x)")).toBe(false);
    expect(snap.legend?.find((item) => item.label === "f1(x)")?.dash).toBe("6 3");
    expect(snap.colorbars).toBeUndefined();
    expect(snap.warnings).toEqual(["Area approximate"]);

    // Verify composeAnnotatedPng pixel-budget downgrade + cleanup on both success and failure
    const revokedUrls: string[] = [];
    const origCreateUrl = URL.createObjectURL;
    const origRevokeUrl = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => "blob:mock-1");
    URL.revokeObjectURL = vi.fn((u: string) => { revokedUrls.push(u); });
    const createdCanvases: Array<{ width: number; height: number }> = [];
    const origCreateEl = (globalThis as unknown as { createEl: (tag: string) => MockElement }).createEl;
    (globalThis as unknown as { createEl: (tag: string) => MockElement }).createEl = (tag: string) => {
      const el = origCreateEl(tag);
      if (tag === "canvas") {
        createdCanvases.push(el as unknown as { width: number; height: number });
        (el as unknown as { getContext: () => unknown; toBlob: (cb: (b: Blob) => void) => void }).getContext = () => ({
          scale: () => undefined,
          fillRect: () => undefined,
          drawImage: () => undefined,
          fillText: () => undefined,
          measureText: (t: string) => ({ width: t.length * 7 }),
          beginPath: () => undefined,
          moveTo: () => undefined,
          lineTo: () => undefined,
          stroke: () => undefined,
          strokeRect: () => undefined,
          save: () => undefined,
          restore: () => undefined,
          setLineDash: () => undefined,
          createLinearGradient: () => ({ addColorStop: () => undefined }),
        });
        (el as unknown as { toBlob: (cb: (b: Blob) => void) => void }).toBlob = (cb) => {
          cb(new Blob(["PNG"], { type: "image/png" }));
        };
      }
      if (tag === "img") {
        (el as unknown as { naturalWidth: number; naturalHeight: number; decode: () => Promise<void> }).naturalWidth = 800;
        (el as unknown as { naturalHeight: number }).naturalHeight = 400;
        (el as unknown as { decode: () => Promise<void> }).decode = () => Promise.resolve();
      }
      return el;
    };
    try {
      const res = await composeAnnotatedPng(new Blob(["FIG"], { type: "image/png" }), {
        scale: 2,
        maxPixels: 500_000,
        annotation: snap,
      });
      expect(res.downgraded).toBe(true);
      expect(res.scale).toBeLessThan(2);
      expect(res.width * res.height).toBeLessThanOrEqual(520_000);
      expect(revokedUrls).toEqual(["blob:mock-1"]);
      // Every temporary canvas was released (width/height zeroed)
      expect(createdCanvases.every((c) => c.width === 0 && c.height === 0)).toBe(true);
    } finally {
      URL.createObjectURL = origCreateUrl;
      URL.revokeObjectURL = origRevokeUrl;
      (globalThis as unknown as { createEl: (tag: string) => MockElement }).createEl = origCreateEl;
    }
  });

  it("S8.8c: TemplateChild.waitForPrintReady settles on timeout/unload without stale overwrite and registerPrintLifecycle restores state cleanly", async () => {
    vi.useFakeTimers();
    const env = createMockServices();
    let resolveSlow: (val: string) => void = () => undefined;
    const mockFile = Object.assign(Object.create(TFile.prototype) as TFile, { path: "slow.json", stat: { size: 100 } });
    const slowApp = {
      vault: {
        getAbstractFileByPath: () => mockFile,
        cachedRead: () => new Promise<string>((r) => { resolveSlow = r; }),
        on: () => ({}),
        offref: () => undefined,
      },
      metadataCache: { getFirstLinkpathDest: () => mockFile },
    };

    // 1. Timeout shows explicit placeholder and invalidates late slow result
    const { host } = createMockDom();
    const child = new TemplateChild(host, {
      source: "template: pipeline-schedule\ndata: slow.json",
      sourcePath: "note.md",
      app: slowApp as never,
      parseYaml: () => ({ template: "pipeline-schedule", data: "slow.json" }),
      services: env.services,
    });
    child.onload();
    const waitPromise = child.waitForPrintReady(200);
    await vi.advanceTimersByTimeAsync(200);
    expect(await waitPromise).toBe("timeout");
    expect((host as unknown as MockElement).querySelector(".fastviz-print-timeout-placeholder")).not.toBeNull();
    // Late slow read MUST NOT overwrite placeholder
    resolveSlow("{}");
    await Promise.resolve();
    await Promise.resolve();
    expect((host as unknown as MockElement).querySelector(".fastviz-print-timeout-placeholder")).not.toBeNull();
    child.onunload();

    // 2. Unload resolves pending waitForPrintReady immediately with zero leaked timers
    const { host: host2 } = createMockDom();
    const child2 = new TemplateChild(host2, {
      source: "template: pipeline-schedule\ndata: slow.json",
      sourcePath: "note.md",
      app: slowApp as never,
      parseYaml: () => ({ template: "pipeline-schedule", data: "slow.json" }),
      services: env.services,
    });
    child2.onload();
    const wait2 = child2.waitForPrintReady(5000);
    child2.onunload();
    expect(await wait2).toBe("unloaded");
    expect(env.diagnostics.snapshot().timers).toBe(0);

    // 3. registerPrintLifecycle handles beforeprint / afterprint / cancel / repeat & cleans listeners
    const listeners = new Map<string, Set<() => void>>();
    const mockWin = {
      addEventListener: (ev: string, fn: () => void) => {
        if (!listeners.has(ev)) listeners.set(ev, new Set());
        listeners.get(ev)!.add(fn);
      },
      removeEventListener: (ev: string, fn: () => void) => {
        listeners.get(ev)?.delete(fn);
      },
    } as unknown as Window;
    const onBefore = vi.fn();
    const onAfter = vi.fn();
    const stop = registerPrintLifecycle(mockWin, { onBeforePrint: onBefore, onAfterPrint: onAfter });
    listeners.get("beforeprint")?.forEach((fn) => fn());
    listeners.get("beforeprint")?.forEach((fn) => fn()); // idempotent
    expect(onBefore).toHaveBeenCalledTimes(1);
    listeners.get("afterprint")?.forEach((fn) => fn());
    expect(onAfter).toHaveBeenCalledTimes(1);
    // Repeat print then dispose while in print -> restores automatically and clears listeners
    listeners.get("beforeprint")?.forEach((fn) => fn());
    stop();
    expect(onAfter).toHaveBeenCalledTimes(2);
    expect(listeners.get("beforeprint")?.size ?? 0).toBe(0);
    expect(listeners.get("afterprint")?.size ?? 0).toBe(0);
  });

  it("S8.8d: honors prefers-reduced-motion by disabling autoplay while preserving manual step/slider and keyboard Escape focus return", () => {
    const { doc, host } = createMockDom();
    const reducedWin = Object.assign(doc.defaultView, {
      matchMedia: (q: string) => ({ matches: q === "(prefers-reduced-motion: reduce)" }),
    }) as unknown as Window;
    expect(prefersReducedMotion(reducedWin)).toBe(true);

    const env = createMockServices();
    const steps: number[] = [];
    const playerHost = host.createDiv();
    const player = createStepPlayer(playerHost, {
      steps: [{ title: "S1" }, { title: "S2" }, { title: "S3" }],
      onStepChange: (i) => steps.push(i),
      diagnostics: env.services.diagnostics,
    });
    // Autoplay is blocked under reduced motion
    player.play();
    expect(player.isPlaying()).toBe(false);
    // Manual stepping still works
    player.next();
    expect(player.getIndex()).toBe(1);
    expect(steps).toEqual([1]);
    player.dispose();

    // ParamControls autoplay is also blocked under reduced motion while manual input still works
    const paramHost = host.createDiv();
    const inputs: number[] = [];
    const params = createParamControls(paramHost, {
      params: [{ name: "a", min: 0, max: 10, value: 2, step: 1 }],
      values: [2],
      scheduler: env.services.scheduler,
      diagnostics: env.services.diagnostics,
      onInput: (vals) => inputs.push(vals[0]!),
      onChange: () => undefined,
    });
    const playBtn = (paramHost as unknown as MockElement).querySelector(".fastviz-param-play")!;
    playBtn.dispatchEvent({ type: "click" });
    expect(params.isPlaying()).toBe(false);
    const range = (paramHost as unknown as MockElement).querySelector(".fastviz-param-input")!;
    range.value = "7";
    range.dispatchEvent({ type: "input" });
    expect(inputs).toEqual([7]);
    params.dispose();

    // Toolbar Escape closes More menu and returns focus to trigger button
    const toolbarHost = host.createDiv();
    const cleanup = createToolbar(toolbarHost, {
      kind: "plot",
      onCopyPng: () => undefined,
      onExportPng: () => undefined,
    });
    const moreTrigger = (toolbarHost as unknown as MockElement).querySelector(".fastviz-more-trigger")!;
    const focusSpy = vi.fn();
    (moreTrigger as unknown as { focus: () => void }).focus = focusSpy;
    moreTrigger.dispatchEvent({ type: "click" });
    expect(moreTrigger.getAttribute("aria-expanded")).toBe("true");
    (doc as unknown as MockElement).dispatchEvent({ type: "keydown", key: "Escape" });
    expect(moreTrigger.getAttribute("aria-expanded")).toBe("false");
    expect(focusSpy).toHaveBeenCalledTimes(1);
    cleanup();
  });
});
