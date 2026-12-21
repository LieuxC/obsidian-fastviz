import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SandboxView, type SandboxModel } from "../../src/sandbox/sandboxView";
import { createMockDom, createMockServices, type MockElement } from "./domStub";

describe("SandboxView", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function createModel(overrides?: Partial<SandboxModel>): SandboxModel {
    return {
      key: "note.md::abc",
      srcdoc: "<!doctype html><body>v1</body>",
      htmlHash: "h1",
      snapshotUrl: null,
      height: 360,
      paramValues: { freq: 2, showGrid: true },
      ...overrides,
    };
  }

  it("renders param controls, sets plotStyle, keeps only reload button, and posts params & theme on ready", async () => {
    const { doc, host } = createMockDom();
    const env = createMockServices();
    const model = createModel();

    const view = new SandboxView({
      host,
      model,
      title: "Pendulum",
      autoHeight: true,
      params: [
        { type: "number", name: "freq", min: 0.5, max: 5, value: 2, step: 0.1 },
        { type: "boolean", name: "showGrid", value: true },
      ],
      paramPresets: [
        { label: "Fast", values: { freq: 4.5, showGrid: false } },
      ],
      style: "ocean",
      services: env.services,
    });

    const rootEl = view.root as unknown as MockElement;
    expect(rootEl.dataset.plotStyle).toBe("ocean");

    const buttons = rootEl.findAll((el) => el.tagName === "button" && el.classList.contains("fastviz-tool-button"));
    expect(buttons.map((b) => b.textContent)).toEqual(["重新加载"]);
    expect(buttons.some((b) => b.textContent.includes("保存"))).toBe(false);

    const paramsBar = view.paramsBar as unknown as MockElement;
    expect(paramsBar.hidden).toBe(false);
    const rangeInput = paramsBar.findAll((el) => el.tagName === "input" && el.type === "range")[0];
    const toggleInput = paramsBar.findAll((el) => el.tagName === "input" && el.type === "checkbox")[0];
    const presetBtn = paramsBar.findAll((el) => el.classList.contains("fastviz-param-preset-btn"))[0];
    expect(rangeInput).toBeDefined();
    expect(toggleInput).toBeDefined();
    expect(presetBtn).toBeDefined();

    // Activate via visibility
    env.setVisible(view.stage, true);
    expect(view.currentState).toBe("LOADED");

    const iframe = (view.stage as unknown as MockElement).findAll((el) => el.tagName === "iframe")[0]!;
    const postSpy = iframe.contentWindow!.postMessage;

    // Simulate ready handshake
    doc.defaultView.dispatchMessage({ type: "fastviz:ready" }, iframe.contentWindow);
    expect(postSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "fastviz:theme",
        theme: env.services.theme.current,
        palette: expect.objectContaining({ style: "ocean" }),
      }),
      "*",
    );
    expect(postSpy).toHaveBeenCalledWith(
      { type: "fastviz:params", params: { freq: 2, showGrid: true } },
      "*",
    );

    postSpy.mockClear();

    // Slider input updates model & posts fastviz:params
    rangeInput!.value = "3.5";
    rangeInput!.dispatchEvent({ type: "input" });
    expect(model.paramValues.freq).toBe(3.5);
    expect(postSpy).toHaveBeenCalledWith(
      { type: "fastviz:params", params: { freq: 3.5, showGrid: true } },
      "*",
    );

    // Checkbox toggle updates model & posts fastviz:params
    toggleInput!.checked = false;
    toggleInput!.dispatchEvent({ type: "change" });
    expect(model.paramValues.showGrid).toBe(false);
    expect(postSpy).toHaveBeenCalledWith(
      { type: "fastviz:params", params: { freq: 3.5, showGrid: false } },
      "*",
    );

    // Preset click updates all affected params & posts fastviz:params
    presetBtn!.dispatchEvent({ type: "click" });
    expect(model.paramValues).toEqual({ freq: 4.5, showGrid: false });
    expect(postSpy).toHaveBeenCalledWith(
      { type: "fastviz:params", params: { freq: 4.5, showGrid: false } },
      "*",
    );

    view.dispose();
    expect(env.diagnostics.snapshot()).toMatchObject({
      listeners: 0,
      timers: 0,
      observers: 0,
      liveSandboxes: 0,
    });
  });

  it("stops autoplay on hide, revoke, and dispose, and preserves paramValues across updateSrcdoc", async () => {
    const { host } = createMockDom();
    const env = createMockServices();
    const model = createModel({ paramValues: { freq: 2 } });

    const view = new SandboxView({
      host,
      model,
      title: "Autoplay Test",
      autoHeight: false,
      params: [{ type: "number", name: "freq", min: 0, max: 10, value: 2, step: 0.5 }],
      services: env.services,
    });

    env.setVisible(view.stage, true);
    expect(view.currentState).toBe("LOADED");

    const paramsBar = view.paramsBar as unknown as MockElement;
    const playBtn = paramsBar.findAll((el) => el.classList.contains("fastviz-param-play"))[0]!;

    // Start autoplay -> scheduler queues rAF
    playBtn.dispatchEvent({ type: "click" });
    expect(playBtn.classList.contains("is-playing")).toBe(true);
    expect(env.pendingRafCount()).toBe(1);

    // Hiding immediately stops autoplay
    env.setVisible(view.stage, false);
    expect(playBtn.classList.contains("is-playing")).toBe(false);
    expect(env.pendingRafCount()).toBe(0);

    // Show again & re-start autoplay, then revoke -> stops autoplay
    env.setVisible(view.stage, true);
    playBtn.dispatchEvent({ type: "click" });
    expect(playBtn.classList.contains("is-playing")).toBe(true);
    view.onRevoke();
    await vi.runAllTimersAsync();
    expect(playBtn.classList.contains("is-playing")).toBe(false);
    expect(env.pendingRafCount()).toBe(0);

    // Re-activate via user click & updateSrcdoc preserving paramValues
    model.paramValues = { freq: 7.5 };
    (view.stage as unknown as MockElement).findAll((el) => el.classList.contains("fastviz-static"))[0]!.dispatchEvent({ type: "click" });
    expect(view.currentState).toBe("LOADED");

    await view.updateSrcdoc("<!doctype html><body>v2</body>", "h2");
    expect(model.srcdoc).toBe("<!doctype html><body>v2</body>");
    expect(model.htmlHash).toBe("h2");
    expect(model.paramValues).toEqual({ freq: 7.5 });
    expect(view.currentState).toBe("LOADED");
    const nextIframe = (view.stage as unknown as MockElement).findAll((el) => el.tagName === "iframe")[0]!;
    expect(nextIframe.srcdoc).toBe("<!doctype html><body>v2</body>");

    view.dispose();
    expect(env.diagnostics.snapshot()).toMatchObject({
      listeners: 0,
      timers: 0,
      observers: 0,
      liveSandboxes: 0,
    });
  });

  it("tracks defaultPlotStyle changes when style is null and hides params bar when empty", () => {
    const { host } = createMockDom();
    const env = createMockServices({ defaultPlotStyle: "fresh" });
    const model = createModel({ paramValues: {} });

    const view = new SandboxView({
      host,
      model,
      title: "Inherited Style",
      autoHeight: false,
      style: null,
      services: env.services,
    });

    const rootEl = view.root as unknown as MockElement;
    expect(rootEl.dataset.plotStyle).toBe("fresh");
    expect((view.paramsBar as unknown as MockElement).hidden).toBe(true);

    env.updateSettings({ defaultPlotStyle: "academic" });
    expect(rootEl.dataset.plotStyle).toBe("academic");

    view.dispose();
  });

  it("activates immediately in printMode, resizes synchronously, settles for PDF export, and disposes cleanly", async () => {
    const { doc, host } = createMockDom();
    const env = createMockServices({ autoActivate: false, maxLiveSandboxes: 0 });
    const model = createModel({ height: 300 });

    const view = new SandboxView({
      host,
      model,
      title: "PDF Embedded HTML",
      autoHeight: true,
      printMode: true,
      services: env.services,
    });

    const rootEl = view.root as unknown as MockElement;
    expect(view.currentState).toBe("LOADED");
    expect(rootEl.classList.contains("is-loaded")).toBe(true);
    expect(env.diagnostics.snapshot().liveSandboxes).toBe(0);

    const iframe = (view.stage as unknown as MockElement).findAll((el) => el.tagName === "iframe")[0]!;
    expect(iframe).toBeDefined();

    // Auto-height updates synchronously in printMode without waiting for rAF scheduler
    doc.defaultView.dispatchMessage({ type: "fastviz:resize", height: 540 }, iframe.contentWindow);
    expect(model.height).toBe(540);
    expect((view.stage as unknown as MockElement).style.height).toBe("540px");

    let readyResolved = false;
    const readyPromise = view.waitUntilReady(1500).then(() => { readyResolved = true; });
    iframe.dispatchEvent({ type: "load" });
    expect(readyResolved).toBe(false);
    await vi.advanceTimersByTimeAsync(220);
    await readyPromise;
    expect(readyResolved).toBe(true);

    view.dispose();
    expect(env.diagnostics.snapshot()).toMatchObject({
      listeners: 0,
      timers: 0,
      observers: 0,
      liveSandboxes: 0,
    });
  });

  it("S8.7b: shows themed shell loading feedback, sanitizes relative source path, ignores stale messages after double reload, and cleans listeners on dispose", async () => {
    const { doc, host } = createMockDom();
    const env = createMockServices({ autoActivate: false });
    const model = createModel({ height: 320 });

    const view = new SandboxView({
      host,
      model,
      title: "Shell Isolation Demo",
      autoHeight: true,
      sourceLabel: "../secret/demos/wave.html",
      network: "none",
      services: env.services,
    });

    const rootEl = view.root as unknown as MockElement;
    const meta = rootEl.querySelector(".fastviz-sandbox-meta");
    expect(meta?.textContent).toContain("secret/demos/wave.html");
    expect(meta?.textContent).not.toContain("..");
    expect(meta?.getAttribute("data-network")).toBe("none");

    // User click activates iframe -> loading overlay shown until ready/load
    const staticEl = (view.stage as unknown as MockElement).findAll((el) => el.classList.contains("fastviz-static"))[0]!;
    staticEl.dispatchEvent({ type: "click" });
    expect(view.currentState).toBe("LOADED");
    const loadingEl = rootEl.querySelector(".fastviz-sandbox-loading")!;
    expect(loadingEl.hidden).toBe(false);
    expect(rootEl.classList.contains("is-loading")).toBe(true);

    const firstIframe = (view.stage as unknown as MockElement).findAll((el) => el.tagName === "iframe")[0]!;
    const firstWin = firstIframe.contentWindow!;
    // Ready handshake clears loading and sends theme via existing fastviz:theme interface
    doc.defaultView.dispatchMessage({ type: "fastviz:ready" }, firstWin);
    expect(loadingEl.hidden).toBe(true);
    expect(rootEl.classList.contains("is-loading")).toBe(false);
    expect(firstWin.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: "fastviz:theme" }),
      "*",
    );

    // Consecutive double reload -> stale first iframe messages MUST be ignored
    const reloadBtn = rootEl.findAll((el) => el.tagName === "button" && el.classList.contains("fastviz-tool-button"))[0]!;
    reloadBtn.dispatchEvent({ type: "click" });
    reloadBtn.dispatchEvent({ type: "click" });
    await vi.runAllTimersAsync();

    const latestIframe = (view.stage as unknown as MockElement).findAll((el) => el.tagName === "iframe")[0]!;
    expect(latestIframe).toBeDefined();
    expect(latestIframe.contentWindow).not.toBe(firstWin);

    // Stale message from firstIframe must NOT mutate height or trigger theme post on old window
    const heightBefore = model.height;
    doc.defaultView.dispatchMessage({ type: "fastviz:resize", height: 999 }, firstWin);
    expect(model.height).toBe(heightBefore);

    // Latest iframe load clears loading state
    latestIframe.dispatchEvent({ type: "load" });
    expect(loadingEl.hidden).toBe(true);

    view.dispose();
    expect(env.diagnostics.snapshot()).toMatchObject({
      listeners: 0,
      timers: 0,
      observers: 0,
      liveSandboxes: 0,
    });
  });
});
