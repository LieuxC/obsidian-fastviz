import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TFile, type App, type EventRef } from "obsidian";
import { SandboxView, type SandboxModel } from "../../src/sandbox/sandboxView";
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

describe("SandboxChild & SandboxView concurrency regression tests", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("ignores stale initial loadSandbox read after a newer modify-triggered reloadFromDisk and leaks zero diagnostics", async () => {
    const { host } = createMockDom();
    const env = createMockServices();
    const htmlPath = "demos/race-initial.html";
    const file = makeTFile(htmlPath, 64);
    const files = new Map([[htmlPath, { file, content: "<body>v1</body>" }]]);
    const modifyListeners = new Set<(f: TFile) => void>();

    const deferredInitialRead: { resolve?: (s: string) => void } = {};
    let readCount = 0;
    const app = {
      vault: {
        getAbstractFileByPath: (p: string) => files.get(p)?.file ?? null,
        cachedRead: vi.fn(async () => {
          readCount += 1;
          if (readCount === 1) {
            return new Promise<string>((resolve) => {
              deferredInitialRead.resolve = resolve;
            });
          }
          return files.get(htmlPath)!.content;
        }),
        on: vi.fn((ev: string, cb: (f: TFile) => void) => {
          if (ev === "modify") modifyListeners.add(cb);
          return { ev, cb } as unknown as EventRef;
        }),
        offref: vi.fn((ref: EventRef) => {
          modifyListeners.delete((ref as unknown as { cb: (f: TFile) => void }).cb);
        }),
      },
    } as unknown as App;

    const child = new SandboxChild(host, {
      source: JSON.stringify({ src: htmlPath }),
      sourcePath: "notes/race.md",
      app,
      parseYaml: (s) => JSON.parse(s),
      services: env.services,
    });

    child.onload();

    // File is modified before initial cachedRead resolves; debounce expires and reloadFromDisk mounts v2
    files.set(htmlPath, { file, content: "<body>v2-newer</body>" });
    for (const cb of [...modifyListeners]) cb(file);
    await vi.advanceTimersByTimeAsync(300);
    await vi.waitFor(() => {
      expect((host as unknown as MockElement).findAll((el) => el.classList.contains("fastviz-sandbox-stage")).length).toBe(1);
    });
    const stage1 = (host as unknown as MockElement).findAll((el) => el.classList.contains("fastviz-sandbox-stage"))[0]!;
    env.setVisible(stage1 as unknown as HTMLElement, true);

    // Stale initial read resolves afterwards
    deferredInitialRead.resolve?.("<body>v1-stale</body>");
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    const iframes = (host as unknown as MockElement).findAll((el) => el.tagName === "iframe");
    expect(iframes.some((frame) => frame.srcdoc.endsWith("<body>v2-newer</body>"))).toBe(true);
    expect(iframes.some((frame) => frame.srcdoc.endsWith("<body>v1-stale</body>"))).toBe(false);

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

  it("reloads updated srcdoc and clears stale snapshot even if updateSrcdoc runs during an in-flight hidden unload", async () => {
    const { doc, host } = createMockDom();
    const env = createMockServices({ autoActivate: false, sandboxHiddenUnloadMs: 100 });
    const model: SandboxModel = {
      key: "race-update-while-unloading",
      srcdoc: "<body>v1</body>",
      htmlHash: "h1",
      snapshotUrl: null,
      height: 300,
      paramValues: {},
    };
    const view = new SandboxView({
      host,
      model,
      title: "RaceUpdate",
      autoHeight: false,
      services: env.services,
    });

    // Activate via user click and become visible
    const staticEl = (view.stage as unknown as MockElement).findAll((el) => el.classList.contains("fastviz-static"))[0]!;
    staticEl.dispatchEvent({ type: "click" });
    env.setVisible(view.stage, true);
    expect(view.currentState).toBe("LOADED");

    // Scroll offscreen -> hiddenTimer triggers unload(true, true, true) waiting up to 500ms for snapshot
    env.setVisible(view.stage, false);
    await vi.advanceTimersByTimeAsync(100);

    const v1Iframe = (view.stage as unknown as MockElement).findAll((el) => el.tagName === "iframe")[0]!;
    // Hot-reload arrives while v1 unload snapshot wait is in-flight
    const updatePromise = view.updateSrcdoc("<body>v2-updated</body>", "h2");
    // Old v1 iframe replies with a snapshot after updateSrcdoc began
    doc.defaultView.dispatchMessage({ type: "fastviz:snapshot", id: 1, url: "data:image/png;base64,OLD_V1" }, v1Iframe.contentWindow);

    await vi.advanceTimersByTimeAsync(600);
    await updatePromise;

    expect(model.srcdoc).toBe("<body>v2-updated</body>");
    expect(model.snapshotUrl).toBeNull();
    expect(view.currentState).toBe("LOADED");
    const currentIframe = (view.stage as unknown as MockElement).findAll((el) => el.tagName === "iframe")[0];
    expect(currentIframe?.srcdoc).toBe("<body>v2-updated</body>");

    view.dispose();
    expect(env.diagnostics.snapshot()).toMatchObject({
      listeners: 0,
      timers: 0,
      observers: 0,
      liveSandboxes: 0,
    });
  });
});
