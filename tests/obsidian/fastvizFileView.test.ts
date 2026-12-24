import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { App, TFile, WorkspaceLeaf } from "obsidian";
import { createRealYamlHelpers } from "../../fixtures/s0/yamlHelper";
import { createMockDom, createMockServices, type MockElement } from "../sandbox/domStub";

vi.mock("obsidian", async () => {
  const { loadYaml, dumpYaml } = await import("../../fixtures/s0/yamlBridge.mjs");
  class FakeMarkdownRenderChild {
    constructor(public containerEl: HTMLElement) {}
    onload(): void {}
    onunload(): void {}
  }
  class FakeTextFileView {
    app: App;
    contentEl: HTMLElement;
    file: TFile | null = null;
    data = "";
    save = vi.fn(async () => undefined);
    requestSave = vi.fn();
    constructor(public leaf: WorkspaceLeaf & { app?: App; contentEl?: HTMLElement }) {
      this.app = (leaf.app ?? {}) as App;
      this.contentEl = leaf.contentEl ?? ({} as HTMLElement);
    }
    getViewType(): string { return ""; }
    getDisplayText(): string { return ""; }
    getIcon(): string { return ""; }
    async onOpen(): Promise<void> {}
    async onClose(): Promise<void> {}
    getViewData(): string { return this.data; }
    setViewData(_data: string, _clear: boolean): void {}
    clear(): void {}
  }
  return {
    MarkdownRenderChild: FakeMarkdownRenderChild,
    TextFileView: FakeTextFileView,
    Notice: class { constructor(public message: string) {} },
    TFile: class { path = ""; basename = ""; stat = { size: 0 }; },
    parseYaml: (text: string) => loadYaml(text),
    stringifyYaml: (value: unknown) => dumpYaml(value, { lineWidth: -1, noRefs: true }),
  };
});

import { FastVizFileView, openFastVizFile, VIEW_TYPE_FASTVIZ } from "../../obsidian/fastvizFileView";

function createSvgCapableHost() {
  const { doc, host } = createMockDom();
  const win = {
    addEventListener: () => {},
    removeEventListener: () => {},
    setTimeout: window.setTimeout.bind(window),
    clearTimeout: window.clearTimeout.bind(window),
    devicePixelRatio: 1,
  };
  (doc as unknown as { defaultView: typeof win }).defaultView = win;
  const enhance = (el: MockElement): MockElement => {
    const origSetAttr = el.setAttribute.bind(el);
    el.setAttribute = (name: string, value: string) => {
      origSetAttr(name, value);
      if (name === "class") el.className = value;
    };
    const ext = el as unknown as Record<string, unknown>;
    ext.clientWidth = 640;
    ext.clientHeight = 360;
    ext.querySelector = (selector: string) => {
      if (selector.startsWith(".")) {
        const cls = selector.slice(1);
        return el.findAll((node) => node.classList.contains(cls))[0] ?? null;
      }
      return null;
    };
    ext.getBoundingClientRect = () => ({ left: 0, top: 0, width: 640, height: 360, right: 640, bottom: 360 });
    return el;
  };
  const origCreate = doc.createElement.bind(doc);
  const docAny = doc as unknown as {
    createElement(tag: string): MockElement;
    createElementNS(ns: string, tag: string): MockElement;
  };
  docAny.createElement = (tag: string) => enhance(origCreate(tag));
  docAny.createElementNS = (_ns: string, tag: string) => enhance(origCreate(tag));
  return { doc, host };
}

describe("FastVizFileView", () => {
  beforeEach(() => {
    vi.stubGlobal("__FASTVIZ_DEV__", false);
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("mounts canvas, switches to source with 150ms validation, saves without sidecar images, and cleans up on close", async () => {
    const { parseYaml, stringifyYaml } = await createRealYamlHelpers();
    const { host: contentEl } = createSvgCapableHost();
    const env = createMockServices();
    const createBinary = vi.fn();
    const app = {
      vault: {
        getAbstractFileByPath: () => null,
        createBinary,
        on: () => ({}),
        offref: () => {},
      },
      fileManager: { getAvailablePathForAttachment: async (name: string) => name },
    } as unknown as App;
    const leaf = { app, contentEl } as unknown as WorkspaceLeaf;

    const view = new FastVizFileView(leaf, env.services, { parseYaml, stringifyYaml });
    view.file = { path: "FastViz/sine.fastviz", basename: "sine" } as TFile;

    await view.onOpen();
    expect(view.getViewType()).toBe(VIEW_TYPE_FASTVIZ);

    const initialYaml = "schemaVersion: 1\ntype: plot\ntitle: Sine\nspec:\n  y: sin(x)\n";
    view.setViewData(initialYaml, true);
    expect(env.diagnostics.snapshot().instances).toBe(1);
    expect(view.isDirty).toBe(false);

    // Toggle to source mode
    view.setMode("source");
    expect(view.currentMode).toBe("source");
    const mockContent = contentEl as unknown as MockElement;
    const textarea = mockContent.findAll((el) => el.tagName === "textarea")[0]!;
    const status = mockContent.findAll((el) => el.classList.contains("fastviz-source-status"))[0]!;
    expect(textarea.value).toBe(initialYaml);
    expect(status.classList.contains("is-error")).toBe(false);

    // Type invalid YAML -> debounced 150ms validation reports error
    textarea.value = "schemaVersion: 99\ntype: plot\nspec:\n  y: x\n";
    textarea.dispatchEvent({ type: "input" });
    expect(view.isDirty).toBe(true);
    await vi.advanceTimersByTimeAsync(160);
    expect(status.classList.contains("is-error")).toBe(true);

    // Fix YAML -> valid again
    const updatedYaml = "schemaVersion: 1\ntype: plot\ntitle: Cosine\nspec:\n  y: cos(x)\n";
    textarea.value = updatedYaml;
    textarea.dispatchEvent({ type: "input" });
    await vi.advanceTimersByTimeAsync(160);
    expect(status.classList.contains("is-error")).toBe(false);

    // Save writes only .fastviz data (never creates .png/.svg sidecars)
    await view.saveDraft();
    expect(view.save).toHaveBeenCalledTimes(1);
    expect(view.getViewData()).toBe(updatedYaml);
    expect(view.isDirty).toBe(false);
    expect(createBinary).not.toHaveBeenCalled();

    // Switching files resets cleanly
    view.setViewData("schemaVersion: 1\ntype: plot\nspec:\n  y: x^2\n", true);
    expect(view.currentMode).toBe("canvas");
    expect(env.diagnostics.snapshot().instances).toBe(1);

    // Closing releases everything
    await view.onClose();
    expect(env.diagnostics.snapshot().instances).toBe(0);
    expect(env.diagnostics.snapshot().listeners).toBe(0);
    expect(env.diagnostics.snapshot().timers).toBe(0);
  });

  it("reuses existing open leaf in openFastVizFile instead of duplicating tabs", async () => {
    const file = { path: "FastViz/demo.fastviz", basename: "demo" } as TFile;
    const { host: contentEl } = createSvgCapableHost();
    const env = createMockServices();
    const existingView = new FastVizFileView({ contentEl } as unknown as WorkspaceLeaf, env.services);
    existingView.file = file;
    const existingLeaf = { view: existingView, openFile: vi.fn() } as unknown as WorkspaceLeaf;
    const setActiveLeaf = vi.fn();
    const getLeaf = vi.fn();
    const app = {
      workspace: {
        getLeavesOfType: vi.fn(() => [existingLeaf]),
        setActiveLeaf,
        getLeaf,
      },
    } as unknown as App;

    const returned = await openFastVizFile(app, file);
    expect(returned).toBe(existingLeaf);
    expect(setActiveLeaf).toHaveBeenCalledWith(existingLeaf, { focus: true });
    expect(getLeaf).not.toHaveBeenCalled();
  });
});
