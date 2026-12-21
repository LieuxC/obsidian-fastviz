import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TFile, type App, type EventRef } from "obsidian";
import { createMockDom, createMockServices, type MockElement } from "../sandbox/domStub";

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
}));

import { SandboxChild } from "../../obsidian/sandboxChild";

function makeTFile(path: string, size = 128): TFile {
  const file = Object.create(TFile.prototype) as TFile & { path: string; stat: { size: number; ctime: number; mtime: number } };
  file.path = path;
  file.stat = { size, ctime: 0, mtime: 0 };
  return file;
}

function createVaultApp(files: Map<string, { file: TFile; content: string }>) {
  const modifyListeners = new Set<(file: TFile) => void>();

  const app = {
    vault: {
      getAbstractFileByPath: vi.fn((path: string) => files.get(path)?.file ?? null),
      cachedRead: vi.fn(async (file: TFile) => {
        const entry = files.get(file.path);
        if (entry === undefined) throw new Error("ENOENT");
        return entry.content;
      }),
      on: vi.fn((event: string, cb: (file: TFile) => void) => {
        if (event === "modify") modifyListeners.add(cb);
        return { event, cb } as unknown as EventRef;
      }),
      offref: vi.fn((ref: EventRef) => {
        const cb = (ref as unknown as { cb?: (file: TFile) => void }).cb;
        if (cb !== undefined) modifyListeners.delete(cb);
      }),
    },
  } as unknown as App;

  return {
    app,
    emitModify(path: string) {
      const target = files.get(path)?.file ?? makeTFile(path, 0);
      for (const cb of [...modifyListeners]) cb(target);
    },
    listenerCount: () => modifyListeners.size,
  };
}

describe("SandboxChild hot-reload & caching", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("debounces vault modify events by 300ms, preserves paramValues, and cleans up all diagnostics on unload", async () => {
    const { host } = createMockDom();
    const env = createMockServices();
    const htmlPath = "demos/wave.html";
    const files = new Map([
      [htmlPath, { file: makeTFile(htmlPath, 64), content: "<body>v1</body>" }],
      ["other.html", { file: makeTFile("other.html", 64), content: "<body>other</body>" }],
    ]);
    const vaultEnv = createVaultApp(files);

    const yamlObj = {
      src: htmlPath,
      title: "Wave",
      params: {
        freq: [1, 10, 2],
        showAxes: { type: "boolean", value: false },
      },
      ui: true,
      style: "fresh",
    };

    const child = new SandboxChild(host, {
      source: JSON.stringify(yamlObj),
      sourcePath: "notes/physics.md",
      app: vaultEnv.app,
      parseYaml: (s) => JSON.parse(s),
      services: env.services,
    });

    child.onload();
    await vi.waitFor(() => {
      const stage = (host as unknown as MockElement).findAll((el) => el.classList.contains("fastviz-sandbox-stage"));
      expect(stage.length).toBe(1);
    });

    expect(vaultEnv.listenerCount()).toBe(1);
    expect(env.diagnostics.snapshot().instances).toBe(1);
    expect(env.diagnostics.snapshot().listeners).toBeGreaterThanOrEqual(1);

    // Activate view and change params in UI
    const stageEl = (host as unknown as MockElement).findAll((el) => el.classList.contains("fastviz-sandbox-stage"))[0]!;
    env.setVisible(stageEl as unknown as HTMLElement, true);

    const rangeInput = (host as unknown as MockElement).findAll((el) => el.tagName === "input" && el.type === "range")[0]!;
    rangeInput.value = "6.5";
    rangeInput.dispatchEvent({ type: "input" });

    const checkbox = (host as unknown as MockElement).findAll((el) => el.tagName === "input" && el.type === "checkbox")[0]!;
    checkbox.checked = true;
    checkbox.dispatchEvent({ type: "change" });

    // Unrelated file modify is ignored
    vaultEnv.emitModify("other.html");
    await vi.advanceTimersByTimeAsync(400);
    expect(vaultEnv.app.vault.cachedRead).toHaveBeenCalledTimes(1);

    // Rapid consecutive modifications coalesce into a single reload after 300ms
    files.set(htmlPath, { file: makeTFile(htmlPath, 64), content: "<body>v2</body>" });
    vaultEnv.emitModify(htmlPath);
    await vi.advanceTimersByTimeAsync(150);
    files.set(htmlPath, { file: makeTFile(htmlPath, 64), content: "<body>v3</body>" });
    vaultEnv.emitModify(htmlPath);

    await vi.advanceTimersByTimeAsync(299);
    expect(vaultEnv.app.vault.cachedRead).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1);
    await vi.waitFor(() => {
      expect(vaultEnv.app.vault.cachedRead).toHaveBeenCalledTimes(2);
    });

    const iframe = (host as unknown as MockElement).findAll((el) => el.tagName === "iframe")[0]!;
    expect(iframe.srcdoc.endsWith("<body>v3</body>")).toBe(true);
    // Preserved params must be embedded in the newly built srcdoc
    expect(iframe.srcdoc).toContain("6.5");
    expect(iframe.srcdoc).toContain("true");

    // Unload clears watcher, timers, observers, liveSandboxes, and caches the valid model
    child.onunload();
    expect(vaultEnv.listenerCount()).toBe(0);
    expect(env.diagnostics.snapshot()).toMatchObject({
      instances: 0,
      listeners: 0,
      timers: 1, // only cache TTL timer
      observers: 0,
      liveSandboxes: 0,
      cachedModels: 1,
    });

    // Re-mounting after external HTML change while unmounted refreshes srcdoc and preserves paramValues
    files.set(htmlPath, { file: makeTFile(htmlPath, 64), content: "<body>v4-offline</body>" });
    const { host: host2 } = createMockDom();
    const child2 = new SandboxChild(host2, {
      source: JSON.stringify(yamlObj),
      sourcePath: "notes/physics.md",
      app: vaultEnv.app,
      parseYaml: (s) => JSON.parse(s),
      services: env.services,
    });
    child2.onload();
    await vi.waitFor(() => {
      const stage2 = (host2 as unknown as MockElement).findAll((el) => el.classList.contains("fastviz-sandbox-stage"));
      expect(stage2.length).toBe(1);
    });

    const stage2 = (host2 as unknown as MockElement).findAll((el) => el.classList.contains("fastviz-sandbox-stage"))[0]!;
    env.setVisible(stage2 as unknown as HTMLElement, true);
    const iframe2 = (host2 as unknown as MockElement).findAll((el) => el.tagName === "iframe")[0]!;
    expect(iframe2.srcdoc.endsWith("<body>v4-offline</body>")).toBe(true);
    const range2 = (host2 as unknown as MockElement).findAll((el) => el.tagName === "input" && el.type === "range")[0]!;
    expect(range2.value).toBe("6.5");

    child2.onunload();
    env.sandboxCache.clear();
    expect(env.diagnostics.snapshot()).toMatchObject({
      instances: 0,
      listeners: 0,
      timers: 0,
      observers: 0,
      liveSandboxes: 0,
      cachedModels: 0,
    });
  });

  it("discards stale async reads via monotonic revision token and recovers from hot-reload errors", async () => {
    const { host } = createMockDom();
    const env = createMockServices();
    const htmlPath = "demos/stale.html";
    const file = makeTFile(htmlPath, 64);
    const files = new Map([[htmlPath, { file, content: "<body>initial</body>" }]]);
    const vaultEnv = createVaultApp(files);

    const deferredFirstRead: { resolve?: (val: string) => void } = {};
    let readCall = 0;
    (vaultEnv.app.vault.cachedRead as ReturnType<typeof vi.fn>).mockImplementation(async (target: TFile) => {
      readCall += 1;
      if (readCall === 1) return "<body>initial</body>";
      if (readCall === 2) {
        return new Promise<string>((resolve) => {
          deferredFirstRead.resolve = resolve;
        });
      }
      const entry = files.get(target.path);
      if (entry === undefined) throw new Error("missing");
      return entry.content;
    });

    const child = new SandboxChild(host, {
      source: JSON.stringify({ src: htmlPath, params: { k: [0, 10, 3] } }),
      sourcePath: "notes/test.md",
      app: vaultEnv.app,
      parseYaml: (s) => JSON.parse(s),
      services: env.services,
    });
    child.onload();
    await vi.waitFor(() => {
      expect((host as unknown as MockElement).findAll((el) => el.classList.contains("fastviz-sandbox-stage")).length).toBe(1);
    });

    const stage = (host as unknown as MockElement).findAll((el) => el.classList.contains("fastviz-sandbox-stage"))[0]!;
    env.setVisible(stage as unknown as HTMLElement, true);
    const rangeInput = (host as unknown as MockElement).findAll((el) => el.tagName === "input" && el.type === "range")[0]!;
    rangeInput.value = "8";
    rangeInput.dispatchEvent({ type: "input" });

    // Trigger read #2 (slow)
    vaultEnv.emitModify(htmlPath);
    await vi.advanceTimersByTimeAsync(300);
    expect(readCall).toBe(2);

    // Trigger read #3 (fast) before read #2 resolves
    files.set(htmlPath, { file, content: "<body>newest</body>" });
    vaultEnv.emitModify(htmlPath);
    await vi.advanceTimersByTimeAsync(300);
    expect(readCall).toBe(3);

    // Resolve stale read #2 afterwards — must be ignored!
    deferredFirstRead.resolve?.("<body>stale</body>");
    await Promise.resolve();
    await Promise.resolve();

    const iframe = (host as unknown as MockElement).findAll((el) => el.tagName === "iframe")[0]!;
    expect(iframe.srcdoc.endsWith("<body>newest</body>")).toBe(true);

    // Simulate error on hot-reload (file > 2 MB)
    files.set(htmlPath, { file: makeTFile(htmlPath, 3 * 1024 * 1024), content: "<body>huge</body>" });
    vaultEnv.emitModify(htmlPath);
    await vi.advanceTimersByTimeAsync(300);
    await vi.waitFor(() => {
      const errCards = (host as unknown as MockElement).findAll((el) => el.classList.contains("fastviz-error"));
      expect(errCards.length).toBe(1);
    });
    expect(env.diagnostics.snapshot().liveSandboxes).toBe(0);

    // Subsequent valid edit recovers automatically while preserving paramValues
    files.set(htmlPath, { file: makeTFile(htmlPath, 64), content: "<body>recovered</body>" });
    vaultEnv.emitModify(htmlPath);
    await vi.advanceTimersByTimeAsync(300);
    await vi.waitFor(() => {
      const stages = (host as unknown as MockElement).findAll((el) => el.classList.contains("fastviz-sandbox-stage"));
      expect(stages.length).toBe(1);
    });
    const recoveredRange = (host as unknown as MockElement).findAll((el) => el.tagName === "input" && el.type === "range")[0]!;
    expect(recoveredRange.value).toBe("8");

    child.onunload();
    env.sandboxCache.clear();
    expect(env.diagnostics.snapshot()).toMatchObject({
      instances: 0,
      listeners: 0,
      timers: 0,
      observers: 0,
      liveSandboxes: 0,
      cachedModels: 0,
    });
  });

  it("does not cache a failed model when unloaded after a hot-reload error", async () => {
    const { host } = createMockDom();
    const env = createMockServices();
    const htmlPath = "demos/fail.html";
    const files = new Map([[htmlPath, { file: makeTFile(htmlPath, 64), content: "<body>ok</body>" }]]);
    const vaultEnv = createVaultApp(files);

    const child = new SandboxChild(host, {
      source: JSON.stringify({ src: htmlPath }),
      sourcePath: "notes/fail.md",
      app: vaultEnv.app,
      parseYaml: (s) => JSON.parse(s),
      services: env.services,
    });
    child.onload();
    await vi.waitFor(() => {
      expect((host as unknown as MockElement).findAll((el) => el.classList.contains("fastviz-sandbox-stage")).length).toBe(1);
    });

    // Delete file and trigger modify -> error state with retry button and safe relative path
    files.delete(htmlPath);
    vaultEnv.emitModify(htmlPath);
    await vi.advanceTimersByTimeAsync(300);
    await vi.waitFor(() => {
      expect((host as unknown as MockElement).findAll((el) => el.classList.contains("fastviz-error")).length).toBe(1);
    });
    const retryBtn = (host as unknown as MockElement).querySelector(".fastviz-sandbox-retry-btn");
    expect(retryBtn).not.toBeNull();
    // Restore file and click retry -> error card disappears and sandbox mounts
    files.set(htmlPath, { file: makeTFile(htmlPath, 64), content: "<body>retried-ok</body>" });
    retryBtn?.dispatchEvent({ type: "click" });
    await vi.waitFor(() => {
      expect((host as unknown as MockElement).findAll((el) => el.classList.contains("fastviz-error")).length).toBe(0);
      expect((host as unknown as MockElement).findAll((el) => el.classList.contains("fastviz-sandbox-stage")).length).toBe(1);
    });
    // Fail again before unload to preserve original non-caching test invariant
    files.delete(htmlPath);
    vaultEnv.emitModify(htmlPath);
    await vi.advanceTimersByTimeAsync(300);
    await vi.waitFor(() => {
      expect((host as unknown as MockElement).findAll((el) => el.classList.contains("fastviz-error")).length).toBe(1);
    });

    child.onunload();
    expect(env.diagnostics.snapshot().cachedModels).toBe(0);
    expect(env.diagnostics.snapshot()).toMatchObject({
      instances: 0,
      listeners: 0,
      timers: 0,
      observers: 0,
      liveSandboxes: 0,
    });
  });
});
