import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TFile, type App, type EventRef, type MarkdownSectionInformation } from "obsidian";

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
  Notice: class {
    constructor(public message: string) {}
  },
  stringifyYaml: (obj: unknown) => {
    const rec = obj as Record<string, unknown>;
    return Object.entries(rec)
      .map(([key, value]) => `${key}: ${JSON.stringify(value)}`)
      .join("\n");
  },
}));

import { PlotChild } from "../../obsidian/plotChild";
import { Plot2DChild } from "../../obsidian/plot2dChild";
import { SandboxChild } from "../../obsidian/sandboxChild";
import { parsePlot2D } from "../../src/core/config/plot2dConfig";
import { parsePlot3D } from "../../src/core/config/plot3dConfig";
import { plot2dToYamlObject, plot3dToYamlObject } from "../../src/core/config/serialize";
import { FastVizError } from "../../src/core/errors";
import { evaluateReadouts } from "../../src/core/runtime/plotModel";
import type { ThemeInfo } from "../../src/core/types";
import { getSandboxStylePalette } from "../../src/render/styles";
import { buildSrcdoc } from "../../src/sandbox/buildSrcdoc";
import { parseSandboxConfig } from "../../src/sandbox/sandboxConfig";
import { SandboxView, type SandboxModel } from "../../src/sandbox/sandboxView";
import { SDK_SOURCE } from "../../src/sandbox/sdkSource";
import { SANDBOX_UI_CSS } from "../../src/sandbox/uiStyles";
import { createMockDom, createMockServices, type MockElement } from "../sandbox/domStub";

interface AcceptanceDomElement extends MockElement {
  clientWidth: number;
  clientHeight: number;
  tabIndex: number;
  selected: boolean;
  isPrintRoot: boolean;
  closest(selector: string): AcceptanceDomElement | null;
  getContext(type: string): CanvasRenderingContext2D | null;
  getBoundingClientRect(): DOMRect;
  querySelector(selector: string): AcceptanceDomElement | null;
  querySelectorAll(selector: string): AcceptanceDomElement[];
}

function createAcceptanceDom(options?: {
  printMode?: boolean;
  canvasTexts?: string[];
  canvasStrokes?: Array<{ style: string; width: number }>;
}) {
  const { doc, host } = createMockDom();
  const winListeners = new Map<string, Set<EventListener>>();

  // Upgrade defaultView so Plot2DView / SandboxView window listeners work cleanly
  const win = {
    addEventListener(type: string, listener: EventListener) {
      const set = winListeners.get(type) ?? new Set();
      set.add(listener);
      winListeners.set(type, set);
    },
    removeEventListener(type: string, listener: EventListener) {
      winListeners.get(type)?.delete(listener);
    },
    dispatchMessage(data: unknown, source: unknown) {
      for (const fn of [...(winListeners.get("message") ?? [])]) {
        fn({ data, source } as unknown as MessageEvent);
      }
    },
    devicePixelRatio: 1,
  };
  (doc as unknown as { defaultView: typeof win }).defaultView = win;

  const enhance = (base: MockElement): AcceptanceDomElement => {
    const el = base as unknown as AcceptanceDomElement;
    el.clientWidth = 640;
    el.clientHeight = 360;
    el.tabIndex = -1;
    el.selected = false;
    el.isPrintRoot = false;
    el.closest = (selector: string) => {
      if (selector === ".print" && (el.isPrintRoot || options?.printMode)) return el;
      return el.parentElement ? (el.parentElement as AcceptanceDomElement).closest(selector) : null;
    };
    el.getBoundingClientRect = () => ({
      left: 0,
      top: 0,
      right: el.clientWidth,
      bottom: el.clientHeight,
      width: el.clientWidth,
      height: el.clientHeight,
    }) as DOMRect;
    el.querySelector = (selector: string) => el.querySelectorAll(selector)[0] ?? null;
    el.querySelectorAll = (selector: string) => {
      const cls = selector.startsWith(".") ? selector.slice(1) : null;
      const aria = selector.match(/^\[aria-label="(.+)"\]$/)?.[1] ?? null;
      return el.findAll((node) => {
        if (node === el) return false;
        if (cls !== null) return node.classList.contains(cls);
        if (aria !== null) return node.getAttribute("aria-label") === aria;
        return node.tagName === selector.toLowerCase();
      }) as AcceptanceDomElement[];
    };
    const origSetAttribute = el.setAttribute.bind(el);
    el.setAttribute = (name: string, value: string) => {
      origSetAttribute(name, value);
      if (name === "class") el.className = value;
    };
    const origAppend = el.append.bind(el);
    el.append = (...nodes: MockElement[]) => {
      for (const node of nodes) {
        if (node.parentElement !== null) node.remove();
      }
      origAppend(...nodes);
    };
    if (el.tagName === "canvas") {
      el.getContext = (type: string) => {
        if (type !== "2d") return null;
        const state = { strokeStyle: "#000", fillStyle: "#000", lineWidth: 1, globalAlpha: 1 };
        return {
          canvas: el,
          get strokeStyle() { return state.strokeStyle; },
          set strokeStyle(v: string) { state.strokeStyle = v; },
          get fillStyle() { return state.fillStyle; },
          set fillStyle(v: string) { state.fillStyle = v; },
          get lineWidth() { return state.lineWidth; },
          set lineWidth(v: number) { state.lineWidth = v; },
          get globalAlpha() { return state.globalAlpha; },
          set globalAlpha(v: number) { state.globalAlpha = v; },
          lineCap: "butt",
          lineJoin: "miter",
          font: "",
          textAlign: "left",
          textBaseline: "alphabetic",
          setTransform: () => {},
          clearRect: () => {},
          save: () => {},
          restore: () => {},
          beginPath: () => {},
          closePath: () => {},
          moveTo: () => {},
          lineTo: () => {},
          arc: () => {},
          setLineDash: () => {},
          stroke: () => {
            options?.canvasStrokes?.push({ style: state.strokeStyle, width: state.lineWidth });
          },
          fill: () => {},
          fillText: (text: string) => {
            options?.canvasTexts?.push(text);
          },
          strokeText: () => {},
        } as unknown as CanvasRenderingContext2D;
      };
    } else {
      el.getContext = () => null;
    }
    return el;
  };

  const origCreate = doc.createElement.bind(doc);
  doc.createElement = (tagName: string) => enhance(origCreate(tagName));
  (doc as unknown as { createElementNS: (_ns: string, tagName: string) => MockElement }).createElementNS = (
    _ns: string,
    tagName: string,
  ) => enhance(origCreate(tagName));

  const enhancedHost = enhance(host as unknown as MockElement);
  enhancedHost.isPrintRoot = Boolean(options?.printMode);
  return { doc, win, host: enhancedHost as unknown as HTMLElement };
}

function makeTFile(path: string, size = 128): TFile {
  const file = Object.create(TFile.prototype) as TFile & { path: string; stat: { size: number; ctime: number; mtime: number } };
  file.path = path;
  file.stat = { size, ctime: 0, mtime: 0 };
  return file;
}

function createVaultApp(initialFiles: Record<string, { content: string; size?: number }>) {
  const files = new Map<string, { file: TFile; content: string }>();
  for (const [path, entry] of Object.entries(initialFiles)) {
    files.set(path, { file: makeTFile(path, entry.size ?? entry.content.length), content: entry.content });
  }
  const modifyListeners = new Set<(file: TFile) => void>();

  const app = {
    vault: {
      getAbstractFileByPath: vi.fn((path: string) => files.get(path)?.file ?? null),
      cachedRead: vi.fn(async (file: TFile) => {
        const entry = files.get(file.path);
        if (entry === undefined) throw new Error("ENOENT");
        return entry.content;
      }),
      process: vi.fn(async (file: TFile, fn: (data: string) => string) => {
        const entry = files.get(file.path);
        if (entry === undefined) throw new Error("ENOENT");
        entry.content = fn(entry.content);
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
    files,
    emitModify(path: string, nextContent?: string) {
      if (nextContent !== undefined) {
        files.set(path, { file: makeTFile(path, nextContent.length), content: nextContent });
      }
      const target = files.get(path)?.file ?? makeTFile(path, 0);
      for (const cb of [...modifyListeners]) cb(target);
    },
    listenerCount: () => modifyListeners.size,
  };
}

function connectGuestSdk(srcdoc: string, hostDispatch: (data: unknown, source: unknown) => void, iframeWin: { postMessage: ReturnType<typeof vi.fn> }) {
  const start = srcdoc.indexOf("<script>");
  const end = srcdoc.lastIndexOf("</script>");
  if (start < 0 || end < 0) throw new Error("Missing <script> in srcdoc");
  const script = srcdoc.slice(start + "<script>".length, end);

  const attrs = new Map<string, string>();
  const cssVars = new Map<string, string>();
  const winListeners = new Map<string, Array<(ev: unknown) => void>>();

  const parentWin = {
    postMessage: (msg: unknown) => hostDispatch(msg, iframeWin),
  };

  iframeWin.postMessage.mockImplementation((msg: unknown) => {
    for (const fn of winListeners.get("message") ?? []) {
      fn({ data: msg, source: parentWin });
    }
  });

  const docEl = {
    scrollHeight: 400,
    setAttribute: (name: string, value: string) => attrs.set(name, value),
    getAttribute: (name: string) => attrs.get(name) ?? null,
    style: {
      setProperty: (name: string, value: string) => cssVars.set(name, value),
      getPropertyValue: (name: string) => cssVars.get(name) ?? "",
    },
  };

  class MockCustomEvent {
    readonly type: string;
    readonly detail: unknown;
    constructor(type: string, init?: { detail?: unknown }) {
      this.type = type;
      this.detail = init?.detail;
    }
  }

  const fakeWin: Record<string, unknown> = {
    parent: parentWin,
    requestAnimationFrame: (cb: (t: number) => void) => setTimeout(() => cb(0), 0),
    cancelAnimationFrame: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
    addEventListener: (type: string, fn: (ev: unknown) => void) => {
      const list = winListeners.get(type) ?? [];
      list.push(fn);
      winListeners.set(type, list);
    },
    dispatchEvent: () => true,
    CustomEvent: MockCustomEvent,
  };
  fakeWin.window = fakeWin;

  const fakeDoc = {
    readyState: "complete",
    documentElement: docEl,
    body: { scrollHeight: 400 },
    addEventListener: () => {},
    querySelectorAll: () => [],
  };

  function FakeCanvasElement() {}
  FakeCanvasElement.prototype.getContext = () => null;

  const runSdk = new Function("window", "document", "HTMLCanvasElement", "CustomEvent", script) as (
    w: unknown,
    d: unknown,
    c: unknown,
    e: unknown,
  ) => void;
  runSdk(fakeWin, fakeDoc, FakeCanvasElement, MockCustomEvent);

  return {
    attrs,
    cssVars,
    fastviz: fakeWin.fastviz as {
      props: Record<string, unknown>;
      params: Record<string, number | boolean>;
      style: string;
      theme: ThemeInfo | null;
      suspended: boolean;
      onParams(cb: (p: Record<string, number | boolean>) => void): void;
      onTheme(cb: (t: ThemeInfo) => void): void;
      onVisibility(cb: (v: boolean) => void): void;
      setHeight(px: number): void;
    },
  };
}

function toTestYaml(obj: Record<string, unknown>): string {
  return Object.entries(obj)
    .map(([key, value]) => `${key}: ${JSON.stringify(value)}`)
    .join("\n");
}

function parseTestYaml(text: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const line of text.split(/\r?\n/)) {
    const idx = line.indexOf(":");
    if (idx < 0) continue;
    const key = line.slice(0, idx).trim();
    const raw = line.slice(idx + 1).trim();
    out[key] = JSON.parse(raw);
  }
  return out;
}

describe("Acceptance R1: plot & plot3d round-trips, exclusions, and Obsidian child integration", () => {
  beforeEach(() => {
    vi.stubGlobal("__FASTVIZ_DEV__", false);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("round-trips plot3d and plot configs through YAML parse -> serialize -> re-parse", () => {
    const plot3dYaml = toTestYaml({
      z: "a*(x^2+y^2)",
      vectors: [
        { dx: "a", dy: 1, dz: "2*a", color: "sky", width: 2.5, dashed: true, label: "grad" },
        { x: 1, y: 2, z: 3, dx: -1, dy: 0, dz: 1 },
      ],
      params: {
        a: { min: -2, max: 4, value: 1.5, step: 0.25 },
        presets: [
          { label: "单位", values: { a: 1 } },
          { label: "加倍", values: { a: 2 } },
        ],
      },
      readout: [
        { label: "模长", expr: "sqrt(a^2+1+(2*a)^2)", precision: 3 },
        { label: "系数", expr: "a" },
      ],
      style: "ocean",
    });

    const parsed3d = parsePlot3D(plot3dYaml, parseTestYaml);
    const serialized3d = plot3dToYamlObject(parsed3d.spec, { paramValues: { a: 2 } });
    const reparsed3d = parsePlot3D(toTestYaml(serialized3d), parseTestYaml);

    expect(reparsed3d.spec.vectors).toEqual(parsed3d.spec.vectors);
    expect(reparsed3d.spec.paramPresets).toEqual(parsed3d.spec.paramPresets);
    expect(reparsed3d.spec.readout).toEqual(parsed3d.spec.readout);
    expect(reparsed3d.spec.params[0]?.value).toBe(2);
    expect(evaluateReadouts(reparsed3d.readout, [2])).toEqual(evaluateReadouts(parsed3d.readout, [2]));

    const plot2dYaml = toTestYaml({
      vectors: { dx: "k", dy: "2*k", color: "rose", width: 2.5, dashed: true, label: "v" },
      points: [{ x: "k", y: "2*k", color: "#0ea5e9", size: 7, label: "P" }],
      params: {
        k: { min: 0, max: 5, value: 1 },
        presets: { 零: { k: 0 }, 三: { k: 3 } },
      },
      readout: { label: "距离", expr: "sqrt(5)*k", precision: 2 },
      style: "sunset",
    });

    const parsed2d = parsePlot2D(plot2dYaml, parseTestYaml);
    const serialized2d = plot2dToYamlObject(parsed2d.spec, { paramValues: { k: 3 } });
    const reparsed2d = parsePlot2D(toTestYaml(serialized2d), parseTestYaml);

    expect(reparsed2d.spec.curves).toHaveLength(0);
    expect(reparsed2d.spec.vectors).toEqual(parsed2d.spec.vectors);
    expect(reparsed2d.spec.points).toEqual(parsed2d.spec.points);
    expect(reparsed2d.spec.paramPresets).toEqual(parsed2d.spec.paramPresets);
    expect(reparsed2d.spec.readout).toEqual(parsed2d.spec.readout);
    expect(reparsed2d.spec.params[0]?.value).toBe(3);
    expect(evaluateReadouts(reparsed2d.readout, [3])).toEqual(evaluateReadouts(parsed2d.readout, [3]));
  });

  it("enforces explicit scope exclusions and R1 limit boundaries across plot & plot3d", () => {
    const tooManyPresets = Array.from({ length: 13 }, (_, i) => ({ label: `p${i}`, values: { a: 1 } }));
    const tooManyReadouts = Array.from({ length: 9 }, (_, i) => ({ label: `r${i}`, expr: "a" }));
    const tooManyPoints = Array.from({ length: 33 }, (_, i) => ({ x: i, y: i }));

    const bad2dCases: Array<{ raw: Record<string, unknown>; code: FastVizError["code"] }> = [
      { raw: { y: "x", polygons: [{ points: [[0, 0], [1, 0], [0, 1]] }] }, code: "CONFIG_UNKNOWN_KEY" },
      { raw: { y: "x", params: { flag: { type: "boolean", value: true } } }, code: "CONFIG_UNKNOWN_KEY" },
      { raw: { y: "a*x", params: { a: [0, 2, 1], presets: tooManyPresets } }, code: "CONFIG_LIMIT" },
      { raw: { y: "a*x", params: { a: [0, 2, 1] }, readout: tooManyReadouts }, code: "CONFIG_LIMIT" },
      { raw: { points: tooManyPoints }, code: "CONFIG_LIMIT" },
    ];

    for (const c of bad2dCases) {
      expect(() => parsePlot2D("y: x", () => c.raw)).toThrowError(
        expect.objectContaining({ code: c.code }),
      );
    }

    const bad3dCases: Array<{ raw: Record<string, unknown>; code: FastVizError["code"] }> = [
      { raw: { z: "x", params: { flag: { type: "boolean", value: false } } }, code: "CONFIG_UNKNOWN_KEY" },
      { raw: { z: "a*x", params: { a: [0, 2, 1], presets: tooManyPresets } }, code: "CONFIG_LIMIT" },
      { raw: { z: "a*x", params: { a: [0, 2, 1] }, readout: tooManyReadouts }, code: "CONFIG_LIMIT" },
      { raw: { vectors: { dx: 1, dy: 0 } }, code: "CONFIG_INVALID" },
    ];

    for (const c of bad3dCases) {
      expect(() => parsePlot3D("z: x", () => c.raw)).toThrowError(
        expect.objectContaining({ code: c.code }),
      );
    }
  });

  it("mounts Plot2DChild end-to-end with readoutBar, presets, SVG updates, and saveView write-back", async () => {
    const { host } = createAcceptanceDom();
    const env = createMockServices();
    const blockBody = toTestYaml({
      vectors: [{ x: 0, y: 0, dx: "a", dy: 2, label: "v", color: "sky" }],
      points: [{ x: "a", y: 2, label: "P", color: "rose" }],
      params: {
        a: { min: 0, max: 5, value: 1 },
        presets: [
          { label: "放大", values: { a: 4 } },
        ],
      },
      readout: [{ label: "a值", expr: "a", precision: 2 }],
    });
    const lineCount = blockBody.split("\n").length;
    const noteContent = `# Demo\n\n\`\`\`plot\n${blockBody}\n\`\`\`\n`;
    const vaultEnv = createVaultApp({ "notes/demo2d.md": { content: noteContent } });
    const sectionInfo: MarkdownSectionInformation = { text: noteContent, lineStart: 2, lineEnd: 3 + lineCount };

    const child = new Plot2DChild(host, {
      source: blockBody,
      sourcePath: "notes/demo2d.md",
      app: vaultEnv.app,
      getSectionInfo: () => sectionInfo,
      parseYaml: parseTestYaml,
      services: env.services,
    });

    child.onload();

    const hostEl = host as unknown as AcceptanceDomElement;
    expect(hostEl.querySelector(".fastviz-error-message")?.textContent).toBeUndefined();
    const readoutBar = hostEl.querySelector(".fastviz-readout-bar")!;
    expect(readoutBar.hidden).toBe(false);
    expect(readoutBar.querySelectorAll(".fastviz-readout-value").map((n) => n.textContent)).toEqual(["1.00"]);

    expect(hostEl.querySelectorAll(".fastviz-vector-shaft")).toHaveLength(1);
    expect(hostEl.querySelectorAll(".fastviz-vector-head")).toHaveLength(1);
    const initialDotX = Number(hostEl.querySelector(".fastviz-point-dot")?.getAttribute("cx"));

    // Click preset button -> S5.2b keeps readoutBar synced with visible SVG before RAF, then commits both atomically on flush
    const presetBtn = hostEl.querySelector(".fastviz-param-preset-btn")!;
    expect(presetBtn.textContent).toBe("放大");
    presetBtn.dispatchEvent({ type: "click" });
    expect(readoutBar.querySelectorAll(".fastviz-readout-value").map((n) => n.textContent)).toEqual(["1.00"]);

    env.flushRaf();
    expect(readoutBar.querySelectorAll(".fastviz-readout-value").map((n) => n.textContent)).toEqual(["4.00"]);
    const updatedDotX = Number(hostEl.querySelector(".fastviz-point-dot")?.getAttribute("cx"));
    expect(updatedDotX).toBeGreaterThan(initialDotX);

    // Click save button -> writes updated param + vectors/points/presets/readout back to note
    const saveBtn = hostEl.querySelector('[aria-label="将当前视图和参数写回代码块"]')!;
    saveBtn.dispatchEvent({ type: "click" });
    await vi.waitFor(() => {
      expect(vaultEnv.app.vault.process).toHaveBeenCalledTimes(1);
    });

    const savedNote = vaultEnv.files.get("notes/demo2d.md")!.content;
    const savedBody = savedNote.split("```plot\n")[1]!.split("\n```")[0]!;
    const reparsed = parsePlot2D(savedBody, parseTestYaml);
    expect(reparsed.spec.params[0]?.value).toBe(4);
    expect(reparsed.spec.vectors).toHaveLength(1);
    expect(reparsed.spec.points).toHaveLength(1);
    expect(reparsed.spec.paramPresets).toEqual([{ label: "放大", values: { a: 4 } }]);
    expect(reparsed.spec.readout).toEqual([{ label: "a值", expr: "a", precision: 2 }]);

    child.onunload();
    env.services.plot2dCache.clear();
    expect(env.diagnostics.snapshot()).toMatchObject({
      instances: 0,
      listeners: 0,
      timers: 0,
      observers: 0,
    });
  });

  it("mounts PlotChild in static Canvas 2D fallback with 3D vectors, readoutBar, presets, and saveView", async () => {
    const canvasTexts: string[] = [];
    const canvasStrokes: Array<{ style: string; width: number }> = [];
    const { host } = createAcceptanceDom({ printMode: true, canvasTexts, canvasStrokes });
    const env = createMockServices();
    const blockBody = toTestYaml({
      x: [0, 6],
      y: [0, 6],
      zRange: [0, 6],
      vectors: [{ x: 1, y: 1, z: 1, dx: "k", dy: 2, dz: 3, color: "rose", width: 3, label: "vecF" }],
      params: {
        k: { min: 0, max: 4, value: 1 },
        presets: [{ label: "三倍", values: { k: 3 } }],
      },
      readout: [{ label: "dx", expr: "k", precision: 1 }],
    });
    const lineCount = blockBody.split("\n").length;
    const noteContent = `# 3D\n\n\`\`\`plot3d\n${blockBody}\n\`\`\`\n`;
    const vaultEnv = createVaultApp({ "notes/demo3d.md": { content: noteContent } });
    const sectionInfo: MarkdownSectionInformation = { text: noteContent, lineStart: 2, lineEnd: 3 + lineCount };

    const child = new PlotChild(host, {
      source: blockBody,
      sourcePath: "notes/demo3d.md",
      app: vaultEnv.app,
      getSectionInfo: () => sectionInfo,
      parseYaml: parseTestYaml,
      services: env.services,
    });

    child.onload();

    const hostEl = host as unknown as AcceptanceDomElement;
    expect(hostEl.querySelector(".fastviz-error-message")?.textContent).toBeUndefined();
    const readoutBar = hostEl.querySelector(".fastviz-readout-bar")!;
    expect(readoutBar.hidden).toBe(false);
    expect(readoutBar.querySelectorAll(".fastviz-readout-value").map((n) => n.textContent)).toEqual(["1.0"]);
    expect(canvasTexts).toContain("vecF");
    expect(canvasStrokes.some((s) => s.style === "#f43f5e" && s.width === 3)).toBe(true);

    // Click preset -> updates readoutBar and re-draws static Canvas 2D vectors synchronously
    canvasTexts.length = 0;
    const presetBtn = hostEl.querySelector(".fastviz-param-preset-btn")!;
    presetBtn.dispatchEvent({ type: "click" });
    expect(readoutBar.querySelectorAll(".fastviz-readout-value").map((n) => n.textContent)).toEqual(["3.0"]);
    expect(canvasTexts).toContain("vecF");

    // Save back to markdown block
    const saveBtn = hostEl.querySelector('[aria-label="将当前视图和参数写回代码块"]')!;
    saveBtn.dispatchEvent({ type: "click" });
    await vi.waitFor(() => {
      expect(vaultEnv.app.vault.process).toHaveBeenCalledTimes(1);
    });

    const savedNote = vaultEnv.files.get("notes/demo3d.md")!.content;
    const savedBody = savedNote.split("```plot3d\n")[1]!.split("\n```")[0]!;
    const reparsed = parsePlot3D(savedBody, parseTestYaml);
    expect(reparsed.spec.params[0]?.value).toBe(3);
    expect(reparsed.spec.vectors).toHaveLength(1);
    expect(reparsed.spec.paramPresets).toEqual([{ label: "三倍", values: { k: 3 } }]);
    expect(reparsed.spec.readout).toEqual([{ label: "dx", expr: "k", precision: 1 }]);

    child.onunload();
    env.services.plotCache.clear();
    expect(env.diagnostics.snapshot()).toMatchObject({
      instances: 0,
      listeners: 0,
      timers: 0,
      observers: 0,
    });
  });
});

describe("Acceptance R2: fastviz-html parameterized micro-component runtime & hot-reload", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("enforces the 64 KB props boundary and bridges SandboxView <-> live SDK_SOURCE bidirectionally", async () => {
    // 1. Props 64 KB boundary check (exact 65,536 bytes succeeds; 65,537 bytes throws CONFIG_LIMIT)
    const maxBytes = 65_536;
    const exactPayload = "x".repeat(maxBytes - '{"p":""}'.length);
    const exactCfg = parseSandboxConfig("ignored", () => ({ src: "demo.html", props: { p: exactPayload } }), "none");
    expect((exactCfg.props?.p as string).length).toBe(exactPayload.length);
    expect(() => parseSandboxConfig("ignored", () => ({ src: "demo.html", props: { p: `${exactPayload}x` } }), "none"))
      .toThrowError(expect.objectContaining({ code: "CONFIG_LIMIT" }));

    // 2. Parse full YAML config with props, mixed params, presets, style, ui: true
    const cfg = parseSandboxConfig(
      "ignored",
      () => ({
        src: "demos/pendulum.html",
        title: "Pendulum",
        style: "sunset",
        ui: true,
        props: { label: "Harmonic", modes: [1, 2] },
        params: {
          freq: [0.5, 5, 1.5],
          showTrail: { type: "boolean", value: true },
          presets: [{ label: "Fast", values: { freq: 4.0, showTrail: false } }],
        },
      }),
      "none",
    );

    const { win, host } = createAcceptanceDom();
    const env = createMockServices();
    const initialTheme = env.services.theme.current;
    const initialPalette = getSandboxStylePalette("sunset", initialTheme, false);
    const initialParams: Record<string, number | boolean> = { freq: 1.5, showTrail: true };

    const srcdocWithUi = buildSrcdoc("<body><button class='fv-btn fv-btn-primary'>Go</button></body>", {
      network: cfg.network,
      sdk: SDK_SOURCE,
      props: cfg.props,
      initialParams,
      style: "sunset",
      ui: cfg.ui,
      initialTheme,
      initialPalette,
    });
    const srcdocNoUi = buildSrcdoc("<body>plain</body>", {
      network: cfg.network,
      sdk: SDK_SOURCE,
      ui: false,
    });
    expect(srcdocWithUi).toContain(SANDBOX_UI_CSS);
    expect(srcdocNoUi).not.toContain("<style>");

    const model: SandboxModel = {
      key: "note.md::pendulum",
      srcdoc: srcdocWithUi,
      htmlHash: "h1",
      snapshotUrl: null,
      height: cfg.height,
      paramValues: { ...initialParams },
    };

    const view = new SandboxView({
      host,
      model,
      title: cfg.title,
      autoHeight: cfg.autoHeight,
      params: cfg.params,
      paramPresets: cfg.paramPresets,
      style: cfg.style,
      ui: cfg.ui,
      services: env.services,
    });

    // Activate view and wire live SDK to host message channel
    env.setVisible(view.stage, true);
    expect(view.currentState).toBe("LOADED");

    const iframe = (view.stage as unknown as AcceptanceDomElement).querySelector("iframe")!;
    const guest = connectGuestSdk(iframe.srcdoc, win.dispatchMessage, iframe.contentWindow!);

    expect(guest.fastviz.props).toEqual({ label: "Harmonic", modes: [1, 2] });
    expect(guest.fastviz.params).toEqual({ freq: 1.5, showTrail: true });
    expect(guest.fastviz.style).toBe("sunset");
    expect(guest.attrs.get("data-fastviz-theme")).toBe("light");
    expect(guest.attrs.get("data-theme")).toBe("light");
    expect(guest.cssVars.get("--fv-c1")).toBe(initialPalette.c1);
    expect(guest.cssVars.get("--fv-panel")).toBe(initialPalette.panel);
    expect(guest.cssVars.get("--fv-border")).toBe(initialPalette.border);
    expect(guest.cssVars.get("--bg")).toBe(initialTheme.backgroundColor);
    expect(guest.cssVars.get("--fg")).toBe(initialTheme.textColor);

    const paramEvents: Array<Record<string, number | boolean>> = [];
    const themeEvents: ThemeInfo[] = [];
    const visEvents: boolean[] = [];
    guest.fastviz.onParams((p) => paramEvents.push(p));
    guest.fastviz.onTheme((t) => themeEvents.push(t));
    guest.fastviz.onVisibility((v) => visEvents.push(v));

    // Host slider + boolean toggle + preset click push through postMessage to guest onParams
    const paramsBar = view.paramsBar as unknown as AcceptanceDomElement;
    const range = paramsBar.querySelector('input[type="range"]') ?? paramsBar.querySelectorAll("input").find((i) => i.type === "range")!;
    const toggle = paramsBar.querySelectorAll("input").find((i) => i.type === "checkbox")!;
    const presetBtn = paramsBar.querySelector(".fastviz-param-preset-btn")!;

    range.value = "2.5";
    range.dispatchEvent({ type: "input" });
    toggle.checked = false;
    toggle.dispatchEvent({ type: "change" });
    presetBtn.dispatchEvent({ type: "click" });

    expect(paramEvents.at(-1)).toEqual({ freq: 4.0, showTrail: false });

    // Host theme push -> guest onTheme & dark palette CSS vars
    const darkTheme: ThemeInfo = {
      mode: "dark",
      textColor: "#f8fafc",
      mutedColor: "#94a3b8",
      gridColor: "#334155",
      accentColor: "#38bdf8",
      backgroundColor: "#0f172a",
      fontFamily: "monospace",
    };
    env.pushTheme(darkTheme);
    expect(themeEvents.at(-1)).toEqual(darkTheme);
    expect(guest.attrs.get("data-theme")).toBe("dark");
    expect(guest.attrs.get("data-fastviz-theme")).toBe("dark");

    // Guest setHeight updates host stage height on next rAF
    guest.fastviz.setHeight(510);
    env.flushRaf();
    expect(view.stage.style.height).toBe("510px");

    // Start autoplay, then hide -> stops autoplay immediately & notifies guest onVisibility(false)
    const playBtn = paramsBar.querySelector(".fastviz-param-play")!;
    playBtn.dispatchEvent({ type: "click" });
    expect(playBtn.classList.contains("is-playing")).toBe(true);
    expect(env.pendingRafCount()).toBe(1);

    env.setVisible(view.stage, false);
    expect(playBtn.classList.contains("is-playing")).toBe(false);
    expect(env.pendingRafCount()).toBe(0);
    expect(visEvents.at(-1)).toBe(false);

    // Wait past hidden unload timeout -> view unloads cleanly to STATIC
    await vi.advanceTimersByTimeAsync(env.services.settings().sandboxHiddenUnloadMs + 10);
    expect(view.currentState).toBe("STATIC");

    view.dispose();
    expect(env.diagnostics.snapshot()).toMatchObject({
      listeners: 0,
      timers: 0,
      observers: 0,
      liveSandboxes: 0,
    });
  });

  it("debounces external src hot-reload in SandboxChild while preserving props, ui, style, and paramValues", async () => {
    const { host } = createAcceptanceDom();
    const env = createMockServices();
    const htmlPath = "components/sim.html";
    const vaultEnv = createVaultApp({
      [htmlPath]: { content: "<body><div class='fv-card'>v1</div></body>" },
    });

    const source = JSON.stringify({
      src: htmlPath,
      props: { title: "Wave" },
      style: "ocean",
      ui: true,
      params: {
        amp: [0, 5, 1],
        grid: { type: "boolean", value: false },
      },
    });

    const child = new SandboxChild(host, {
      source,
      sourcePath: "notes/wave.md",
      app: vaultEnv.app,
      parseYaml: (s) => JSON.parse(s),
      services: env.services,
    });

    child.onload();
    await vi.waitFor(() => {
      expect((host as unknown as AcceptanceDomElement).querySelector(".fastviz-sandbox-stage")).not.toBeNull();
    });

    const hostEl = host as unknown as AcceptanceDomElement;
    env.setVisible(hostEl.querySelector(".fastviz-sandbox-stage") as unknown as HTMLElement, true);

    const range = hostEl.querySelectorAll("input").find((i) => i.type === "range")!;
    range.value = "3.5";
    range.dispatchEvent({ type: "input" });

    vaultEnv.emitModify(htmlPath, "<body><div class='fv-card'>v2</div></body>");
    await vi.advanceTimersByTimeAsync(299);
    expect(vaultEnv.app.vault.cachedRead).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1);
    await vi.waitFor(() => {
      expect(vaultEnv.app.vault.cachedRead).toHaveBeenCalledTimes(2);
    });

    const iframe = hostEl.querySelector("iframe")!;
    expect(iframe.srcdoc).toContain(SANDBOX_UI_CSS);
    expect(iframe.srcdoc).toContain("3.5");
    expect(iframe.srcdoc.endsWith("<body><div class='fv-card'>v2</div></body>")).toBe(true);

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
});
