import { describe, expect, it, vi } from "vitest";
import type { App } from "obsidian";
import { createRealYamlHelpers } from "../../fixtures/s0/yamlHelper";
import type { FastVizDocument } from "../../src/core/config/document";
import { createMockDom, createMockServices, type MockElement } from "../sandbox/domStub";

vi.mock("obsidian", async () => {
  const { loadYaml, dumpYaml } = await import("../../fixtures/s0/yamlBridge.mjs");
  return {
    MarkdownRenderChild: class {
      constructor(public containerEl: HTMLElement) {}
      onload(): void {}
      onunload(): void {}
    },
    Notice: class {
      constructor(public message: string) {}
    },
    TFile: class {
      path = "";
      stat = { size: 0 };
    },
    parseYaml: (text: string) => loadYaml(text),
    stringifyYaml: (value: unknown) => dumpYaml(value, { lineWidth: -1, noRefs: true }),
  };
});

import { FastVizRendererHost } from "../../obsidian/fastvizRendererHost";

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

function createFakeApp(): App {
  return {
    vault: {
      getAbstractFileByPath: () => null,
      on: () => ({}),
      offref: () => {},
    },
    fileManager: {
      getAvailablePathForAttachment: async (name: string) => name,
    },
  } as unknown as App;
}

describe("FastVizRendererHost", () => {
  vi.stubGlobal("__FASTVIZ_DEV__", false);

  it("mounts 2D .fastviz doc without save-to-block button, supports onEdit, updates cleanly, and disposes with zero leaks", async () => {
    const { parseYaml, stringifyYaml } = await createRealYamlHelpers();
    const { host: containerEl } = createSvgCapableHost();
    const env = createMockServices();
    const onEdit = vi.fn();

    const renderer = new FastVizRendererHost({
      containerEl,
      app: createFakeApp(),
      services: env.services,
      sourcePath: "FastViz/sine.fastviz",
      mode: "embed",
      parseYaml,
      stringifyYaml,
      onEdit,
      stableId: "embed-1",
    });

    const docV1: FastVizDocument = {
      schemaVersion: 1,
      type: "plot",
      title: "V1",
      height: 320,
      spec: { y: "sin(x)" },
    };
    renderer.mountDocument(docV1);
    expect(env.diagnostics.snapshot().instances).toBe(1);

    const mockRoot = containerEl as unknown as MockElement;
    const errorNodes = mockRoot.findAll((el) => el.classList.contains("fastviz-error"));
    const errorDetails = errorNodes.flatMap((node) => node.findAll((d) => d.textContent.length > 0).map((d) => d.textContent));
    expect(errorDetails).toEqual([]);
    const buttonsV1 = mockRoot.findAll((el) => el.classList.contains("fastviz-tool-button"));
    const labelsV1 = buttonsV1.map((b) => b.getAttribute("aria-label") ?? "");
    expect(labelsV1.some((l) => l.includes("编辑")), `labels=${JSON.stringify(labelsV1)}`).toBe(true);
    expect(labelsV1.some((l) => l.includes("写回代码块"))).toBe(false);

    const editBtn = buttonsV1.find((b) => (b.getAttribute("aria-label") ?? "").includes("编辑"));
    editBtn?.dispatchEvent({ type: "click" });
    expect(onEdit).toHaveBeenCalledTimes(1);

    // Update to a new document — old instance must be unloaded before new one mounts
    const docV2: FastVizDocument = {
      schemaVersion: 1,
      type: "plot",
      title: "V2",
      height: 340,
      spec: { y: "cos(x)" },
    };
    renderer.updateDocument(docV2);
    expect(env.diagnostics.snapshot().instances).toBe(1);

    // Dispose is idempotent and releases all instances/listeners
    renderer.dispose();
    renderer.dispose();
    expect(env.diagnostics.snapshot().instances).toBe(0);
    expect(env.diagnostics.snapshot().listeners).toBe(0);
  });

  it("mounts inline HTML .fastviz doc and renders error cards for malformed YAML", async () => {
    const { parseYaml, stringifyYaml } = await createRealYamlHelpers();
    const { host: containerEl } = createSvgCapableHost();
    const env = createMockServices();

    const renderer = new FastVizRendererHost({
      containerEl,
      app: createFakeApp(),
      services: env.services,
      sourcePath: "FastViz/demo.fastviz",
      mode: "view",
      parseYaml,
      stringifyYaml,
    });

    renderer.mountDocument({
      schemaVersion: 1,
      type: "html",
      title: "Inline Sandbox",
      height: "auto",
      spec: { html: "<div>hello</div>", network: "none" },
    });
    await vi.waitFor(() => {
      const stage = (containerEl as unknown as MockElement).findAll((el) => el.classList.contains("fastviz-sandbox-stage"));
      expect(stage.length).toBe(1);
    });

    renderer.mountRawDocument("schemaVersion: 99\ntype: plot\nspec:\n  y: x");
    const errorCards = (containerEl as unknown as MockElement).findAll((el) => el.classList.contains("fastviz-error"));
    expect(errorCards.length).toBe(1);
    expect(env.diagnostics.snapshot().instances).toBe(0);

    renderer.dispose();
    expect(env.diagnostics.snapshot().listeners).toBe(0);
  });
});
