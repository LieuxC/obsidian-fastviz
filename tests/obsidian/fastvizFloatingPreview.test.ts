import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { App } from "obsidian";
import { createRealYamlHelpers } from "../../fixtures/s0/yamlHelper";
import { packFastVizDocument } from "../../src/core/config/document";
import { setActiveLocale } from "../../src/core/i18n";
import { createMockDom, createMockServices, type MockElement } from "../sandbox/domStub";

vi.mock("obsidian", async () => {
  const { loadYaml, dumpYaml } = await import("../../fixtures/s0/yamlBridge.mjs");
  return {
    MarkdownRenderChild: class {
      constructor(public containerEl: HTMLElement) {}
      onload(): void {}
      onunload(): void {}
    },
    parseYaml: (text: string) => loadYaml(text),
    stringifyYaml: (value: unknown) => dumpYaml(value, { lineWidth: -1, noRefs: true }),
  };
});

import {
  FastVizFloatingPreview,
  canMountFloatingPreview,
  computeFloatingPreviewRect,
} from "../../obsidian/fastvizFloatingPreview";

let parseYaml: (text: string) => unknown;
let stringifyYaml: (value: unknown) => string;

beforeAll(async () => {
  const helpers = await createRealYamlHelpers();
  parseYaml = helpers.parseYaml;
  stringifyYaml = helpers.stringifyYaml;
});

beforeEach(() => {
  setActiveLocale("zh");
});

describe("computeFloatingPreviewRect", () => {
  it("anchors standard (460x380) and large (620x480) to the left of the right sidebar with 14px gap", () => {
    const std = computeFloatingPreviewRect({
      anchorRect: { left: 960, top: 40, width: 320, height: 760 },
      viewportWidth: 1280,
      viewportHeight: 800,
      expanded: false,
      dragOffset: { dx: 0, dy: 0 },
    });
    expect(std).not.toBeNull();
    expect(std!.width).toBe(460);
    expect(std!.height).toBe(380);
    expect(std!.left).toBe(960 - 14 - 460);
    expect(std!.top).toBe(52);
    expect(std!.stageHeight).toBe(320);

    const large = computeFloatingPreviewRect({
      anchorRect: { left: 960, top: 40, width: 320, height: 760 },
      viewportWidth: 1280,
      viewportHeight: 800,
      expanded: true,
      dragOffset: { dx: 0, dy: 0 },
    });
    expect(large!.width).toBe(620);
    expect(large!.height).toBe(480);
    expect(large!.left + large!.width).toBeLessThanOrEqual(960 - 14);
  });

  it("clamps dragged positions so the portal never overlaps the right sidebar or leaves the viewport", () => {
    const draggedRight = computeFloatingPreviewRect({
      anchorRect: { left: 960, top: 40, width: 320, height: 760 },
      viewportWidth: 1280,
      viewportHeight: 800,
      expanded: false,
      dragOffset: { dx: 900, dy: 900 },
    })!;
    expect(draggedRight.left + draggedRight.width).toBeLessThanOrEqual(960 - 14);
    expect(draggedRight.top + draggedRight.height).toBeLessThanOrEqual(800 - 28);

    const draggedLeft = computeFloatingPreviewRect({
      anchorRect: { left: 960, top: 40, width: 320, height: 760 },
      viewportWidth: 1280,
      viewportHeight: 800,
      expanded: false,
      dragOffset: { dx: -2000, dy: -2000 },
    })!;
    expect(draggedLeft.left).toBe(16);
    expect(draggedLeft.top).toBe(46);
  });

  it("returns null on narrow viewports, tight space, or collapsed sidebar", () => {
    expect(computeFloatingPreviewRect({
      anchorRect: { left: 400, top: 40, width: 300, height: 600 },
      viewportWidth: 700,
      viewportHeight: 640,
      expanded: false,
      dragOffset: { dx: 0, dy: 0 },
    })).toBeNull();

    expect(computeFloatingPreviewRect({
      anchorRect: { left: 320, top: 40, width: 480, height: 600 },
      viewportWidth: 800,
      viewportHeight: 640,
      expanded: false,
      dragOffset: { dx: 0, dy: 0 },
    })).toBeNull();

    expect(computeFloatingPreviewRect({
      anchorRect: { left: 960, top: 40, width: 0, height: 760 },
      viewportWidth: 1280,
      viewportHeight: 800,
      expanded: false,
      dragOffset: { dx: 0, dy: 0 },
    })).toBeNull();
  });
});

describe("FastVizFloatingPreview lifecycle", () => {
  it("mounts on document.body, toggles size/visibility, auto-hides on sidebar collapse, and disposes cleanly", () => {
    const { doc } = createMockDom();
    const body = doc.createElement("div") as unknown as MockElement & HTMLElement;
    const anchor = doc.createElement("div") as unknown as MockElement & HTMLElement;
    let currentRect = { left: 960, top: 40, width: 320, height: 760, right: 1280, bottom: 800 };
    (anchor as unknown as { getBoundingClientRect: () => typeof currentRect }).getBoundingClientRect = () => currentRect;

    const win = {
      innerWidth: 1280,
      innerHeight: 800,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    const fakeDoc = Object.assign(doc, { body, defaultView: win });
    (anchor as unknown as { ownerDocument: typeof fakeDoc }).ownerDocument = fakeDoc;

    const servicesEnv = createMockServices();
    expect(canMountFloatingPreview(anchor, true)).toBe(false);
    expect(canMountFloatingPreview(anchor, false)).toBe(true);

    const wsHandlers = new Map<string, () => void>();
    const app = {
      workspace: {
        on: vi.fn((event: string, cb: () => void) => {
          wsHandlers.set(event, cb);
          return { event, cb };
        }),
        offref: vi.fn((ref: { event: string }) => {
          wsHandlers.delete(ref.event);
        }),
      },
    } as unknown as App;

    const onHide = vi.fn();
    const fp = new FastVizFloatingPreview({
      app,
      services: servicesEnv.services,
      anchorEl: anchor,
      sourcePath: "notes/demo.md",
      parseYaml,
      stringifyYaml,
      onHide,
    });

    const portal = fp.element as unknown as MockElement;
    expect(portal).not.toBeNull();
    expect(body.children.includes(portal)).toBe(true);
    expect(portal.hidden).toBe(false);
    expect(portal.styleVars.get("--fv-float-width")).toBe("460px");

    const sampleDoc = packFastVizDocument({
      type: "plot",
      title: "Sine Wave",
      height: 360,
      spec: { y: ["sin(x)"], x: [-3.14, 3.14] },
    });
    fp.setDocument(sampleDoc, (d, h) => ({ ...d, height: h, spec: { ...d.spec } }));
    expect(servicesEnv.diagnostics.snapshot().instances).toBe(1);
    expect(portal.findAll((el) => el.classList.contains("fastviz-floating-preview-title"))[0]?.textContent).toBe("Sine Wave");

    // Toggle large size
    portal.findAll((el) => el.getAttribute("data-action") === "toggle-floating-size")[0]!.dispatchEvent({
      type: "click",
      stopPropagation: () => {},
    });
    expect(fp.isExpanded).toBe(true);
    expect(portal.styleVars.get("--fv-float-width")).toBe("620px");

    // Auto-hide when right sidebar collapses
    currentRect = { left: 1280, top: 40, width: 0, height: 0, right: 1280, bottom: 40 };
    wsHandlers.get("layout-change")?.();
    expect(portal.hidden).toBe(true);

    // Re-show when sidebar reopens
    currentRect = { left: 960, top: 40, width: 320, height: 760, right: 1280, bottom: 800 };
    wsHandlers.get("layout-change")?.();
    expect(portal.hidden).toBe(false);

    // User clicks hide button
    portal.findAll((el) => el.getAttribute("data-action") === "hide-floating-preview")[0]!.dispatchEvent({
      type: "click",
      stopPropagation: () => {},
    });
    expect(fp.isHidden).toBe(true);
    expect(portal.hidden).toBe(true);
    expect(onHide).toHaveBeenCalledTimes(1);

    // Error preserves frame and flips error banner
    fp.setError("line 3 — bad syntax");
    const errBanner = portal.findAll((el) => el.classList.contains("fastviz-draft-preview-error"))[0]!;
    expect(errBanner.hidden).toBe(false);

    // Dispose removes portal and cleans up all listeners/instances
    fp.dispose();
    expect(body.children.length).toBe(0);
    expect(wsHandlers.size).toBe(0);
    expect(servicesEnv.diagnostics.snapshot().instances).toBe(0);
    expect(servicesEnv.diagnostics.snapshot().listeners).toBe(0);
  });
});
