import { EditorState, RangeSet, RangeSetBuilder, StateField } from "@codemirror/state";
import { Decoration, EditorView, type DecorationSet } from "@codemirror/view";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TFile, type App, type EventRef } from "obsidian";
import { createRealYamlHelpers } from "../../fixtures/s0/yamlHelper";
import { createMockDom, createMockServices, type MockElement } from "../sandbox/domStub";

vi.mock("obsidian", async () => {
  const { StateField: CmStateField } = await import("@codemirror/state");
  const { loadYaml, dumpYaml } = await import("../../fixtures/s0/yamlBridge.mjs");
  const fakeLivePreviewField = CmStateField.define<boolean>({
    create: () => true,
    update: (v) => v,
  });
  const fakeInfoField = CmStateField.define<{ file: { path: string } | null }>({
    create: () => ({ file: { path: "notes/test.md" } }),
    update: (v) => v,
  });
  return {
    MarkdownRenderChild: class {
      constructor(public containerEl: HTMLElement) {}
      onload(): void {}
      onunload(): void {}
    },
    TextFileView: class {},
    Notice: class { constructor(public message: string) {} },
    TFile: class { path = ""; basename = ""; stat = { size: 0 }; },
    editorLivePreviewField: fakeLivePreviewField,
    editorInfoField: fakeInfoField,
    parseYaml: (text: string) => loadYaml(text),
    stringifyYaml: (value: unknown) => dumpYaml(value, { lineWidth: -1, noRefs: true }),
  };
});

import { editorLivePreviewField } from "obsidian";
import { FastVizEditSession } from "../../src/core/state/editSession";
import {
  createFastVizLivePreviewExtension,
  createFastVizReadingPostProcessor,
  findFastVizEmbedsInMarkdown,
  parseFastVizEmbedLink,
} from "../../obsidian/fastvizEmbed";

function makeTFile(path: string, size = 128): TFile {
  const f = Object.create(TFile.prototype) as TFile & { path: string; stat: { size: number; ctime: number; mtime: number } };
  f.path = path;
  f.stat = { size, ctime: 0, mtime: 0 };
  return f;
}

function createSvgCapableDom() {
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
    ext.matches = (sel: string) => {
      if (sel === ".internal-embed[src]") {
        return el.classList.contains("internal-embed") && el.getAttribute("src") !== null;
      }
      return false;
    };
    ext.querySelector = (selector: string) => {
      if (selector.startsWith(".")) {
        const cls = selector.slice(1);
        return el.findAll((node) => node.classList.contains(cls))[0] ?? null;
      }
      return null;
    };
    const origFindAll = el.findAll.bind(el);
    ext.findAll = (arg: string | ((node: MockElement) => boolean)) => {
      if (typeof arg === "string") {
        if (arg.startsWith(".internal-embed[src]")) {
          const excludeHost = arg.includes(":not(.fastviz-embed-host)");
          return origFindAll((node) => (
            node.classList.contains("internal-embed")
            && node.getAttribute("src") !== null
            && (!excludeHost || !node.classList.contains("fastviz-embed-host"))
          ));
        }
        return [];
      }
      return origFindAll(arg);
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
  return { doc, host: enhance(host as unknown as MockElement) as unknown as HTMLElement };
}

function createMockVaultApp(files: Map<string, { file: TFile; content: string }>) {
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
  const app = {
    vault: {
      getAbstractFileByPath: vi.fn((path: string) => files.get(path)?.file ?? null),
      cachedRead: vi.fn(async (file: TFile) => {
        const entry = files.get(file.path);
        if (entry === undefined) throw new Error("ENOENT");
        return entry.content;
      }),
      on: vi.fn((event: string, cb: (...args: unknown[]) => void) => {
        const set = listeners.get(event) ?? new Set();
        set.add(cb);
        listeners.set(event, set);
        return { event, cb } as unknown as EventRef;
      }),
      offref: vi.fn((ref: EventRef) => {
        const { event, cb } = ref as unknown as { event: string; cb: (...args: unknown[]) => void };
        listeners.get(event)?.delete(cb);
      }),
    },
    metadataCache: {
      getFirstLinkpathDest: vi.fn((linkpath: string) => files.get(linkpath)?.file ?? null),
    },
    workspace: {
      getLeavesOfType: () => [],
      getLeaf: () => ({ openFile: async () => undefined }),
    },
  } as unknown as App;

  return {
    app,
    emit(event: string, ...args: unknown[]) {
      for (const cb of [...(listeners.get(event) ?? [])]) cb(...args);
    },
    totalListeners() {
      let count = 0;
      for (const set of listeners.values()) count += set.size;
      return count;
    },
  };
}

describe("fastvizEmbed", () => {
  beforeEach(() => {
    vi.stubGlobal("__FASTVIZ_DEV__", false);
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("parses .fastviz embed links and ignores non-.fastviz links and code spans/blocks", () => {
    expect(parseFastVizEmbedLink("FastViz/wave.fastviz")).toEqual({
      linkpath: "FastViz/wave.fastviz",
      widthPx: null,
      rawAlt: null,
    });
    expect(parseFastVizEmbedLink("FastViz/wave.fastviz|600")).toEqual({
      linkpath: "FastViz/wave.fastviz",
      widthPx: 600,
      rawAlt: "600",
    });
    expect(parseFastVizEmbedLink("wave.fastviz|640px")).toEqual({
      linkpath: "wave.fastviz",
      widthPx: 640,
      rawAlt: "640px",
    });
    expect(parseFastVizEmbedLink("wave.fastviz|500x320")?.widthPx).toBe(500);
    expect(parseFastVizEmbedLink("wave.fastviz|100")?.widthPx).toBe(180);
    expect(parseFastVizEmbedLink("wave.fastviz|Caption")?.widthPx).toBeNull();
    expect(parseFastVizEmbedLink("diagram.png|600")).toBeNull();

    const md = [
      "Intro `![[ignored-inline.fastviz]]` text",
      "![[FastViz/one.fastviz|600]]",
      "```md",
      "![[ignored-fence.fastviz]]",
      "```",
      "![[FastViz/two.fastviz]]",
    ].join("\n");
    const found = findFastVizEmbedsInMarkdown(md);
    expect(found.map((m) => m.parsed.linkpath)).toEqual(["FastViz/one.fastviz", "FastViz/two.fastviz"]);
    expect(found[0]?.parsed.widthPx).toBe(600);
    expect(md.slice(found[0]!.from, found[0]!.to)).toBe("![[FastViz/one.fastviz|600]]");
  });

  it("mounts Reading View embed, applies width, hot-reloads on modify, opens on edit, and cleans up on unload", async () => {
    const { parseYaml, stringifyYaml } = await createRealYamlHelpers();
    const filePath = "FastViz/wave.fastviz";
    const files = new Map([
      [filePath, { file: makeTFile(filePath), content: "schemaVersion: 1\ntype: plot\ntitle: V1\nspec:\n  y: sin(x)\n" }],
    ]);
    const vaultEnv = createMockVaultApp(files);
    const env = createMockServices();
    const onOpenFile = vi.fn();
    const { host } = createSvgCapableDom();
    const embedEl = host.createDiv({
      cls: "internal-embed file-embed mod-generic",
      attr: { src: filePath, alt: "600" },
    });

    const children: Array<{ onload(): void; onunload(): void }> = [];
    const postProcess = createFastVizReadingPostProcessor(vaultEnv.app, env.services, {
      parseYaml,
      stringifyYaml,
      onOpenFile,
    });
    await postProcess(host, {
      sourcePath: "notes/a.md",
      addChild: (child) => {
        children.push(child);
        child.onload();
      },
    });

    expect(embedEl.classList.contains("is-loaded")).toBe(true);
    expect(embedEl.classList.contains("fastviz-embed-host")).toBe(true);
    expect(embedEl.classList.contains("file-embed")).toBe(false);
    expect(embedEl.classList.contains("mod-generic")).toBe(false);

    await vi.waitFor(() => {
      const container = (embedEl as unknown as MockElement).findAll((el) => el.classList.contains("fastviz-embed-container"))[0];
      expect(container).toBeDefined();
      expect(container?.styleVars.get("--fv-embed-width")).toBe("600px");
    });
    expect(env.diagnostics.snapshot().instances).toBe(1);
    expect(vaultEnv.totalListeners()).toBe(3);

    // Edit overlay button opens file
    const editBtn = (embedEl as unknown as MockElement).findAll((el) => el.classList.contains("fastviz-embed-edit-btn"))[0];
    editBtn?.dispatchEvent({ type: "click", stopPropagation: () => {} });
    expect(onOpenFile).toHaveBeenCalledWith(files.get(filePath)!.file);

    // Modify file -> 300ms debounce reloads
    files.get(filePath)!.content = "schemaVersion: 1\ntype: plot\ntitle: V2\nspec:\n  y: cos(x)\n";
    vaultEnv.emit("modify", files.get(filePath)!.file);
    await vi.advanceTimersByTimeAsync(350);
    await vi.waitFor(() => {
      const title = (embedEl as unknown as MockElement).findAll((el) => el.classList.contains("fastviz-title"))[0];
      expect(title?.textContent).toBe("V2");
    });

    // Unload disposes everything
    for (const c of children) c.onunload();
    expect(env.diagnostics.snapshot().instances).toBe(0);
    expect(env.diagnostics.snapshot().listeners).toBe(0);
    expect(vaultEnv.totalListeners()).toBe(0);
  });

  it("renders missing card for unresolved embed and skips watchers in print mode", async () => {
    const { parseYaml, stringifyYaml } = await createRealYamlHelpers();
    const filePath = "FastViz/print.fastviz";
    const files = new Map([
      [filePath, { file: makeTFile(filePath), content: "schemaVersion: 1\ntype: plot\ntitle: Print\nspec:\n  y: x\n" }],
    ]);
    const vaultEnv = createMockVaultApp(files);
    const env = createMockServices();
    const { host } = createSvgCapableDom();
    const hostMock = host as unknown as MockElement;
    hostMock.classList.add("print");
    const origClosest = (el: MockElement) => (sel: string): MockElement | null => {
      let cur: MockElement | null = el;
      while (cur !== null) {
        if (sel === ".print" && cur.classList.contains("print")) return cur;
        cur = cur.parentElement;
      }
      return null;
    };

    const e1 = host.createDiv({ cls: "internal-embed", attr: { src: filePath } });
    const e2 = host.createDiv({ cls: "internal-embed", attr: { src: "FastViz/missing.fastviz" } });
    (hostMock as unknown as Record<string, unknown>).closest = origClosest(hostMock);
    (e1 as unknown as Record<string, unknown>).closest = origClosest(e1 as unknown as MockElement);
    (e2 as unknown as Record<string, unknown>).closest = origClosest(e2 as unknown as MockElement);

    const children: Array<{ onload(): void; onunload(): void }> = [];
    const postProcess = createFastVizReadingPostProcessor(vaultEnv.app, env.services, { parseYaml, stringifyYaml });
    await postProcess(host, {
      sourcePath: "notes/print.md",
      addChild: (child) => {
        children.push(child);
        child.onload();
      },
    });

    // Print context must NOT attach vault watchers
    expect(vaultEnv.totalListeners()).toBe(0);
    const missing = (host as unknown as MockElement).findAll((el) => el.classList.contains("fastviz-embed-missing"));
    expect(missing).toHaveLength(1);

    for (const c of children) c.onunload();
    expect(env.diagnostics.snapshot().instances).toBe(0);
  });

  it("creates Live Preview CM6 replacement decorations and reveals raw link when cursor enters or LP is off", async () => {
    const { parseYaml, stringifyYaml } = await createRealYamlHelpers();
    const filePath = "FastViz/live.fastviz";
    const files = new Map([
      [filePath, { file: makeTFile(filePath), content: "schemaVersion: 1\ntype: plot\ntitle: Live\nspec:\n  y: x\n" }],
    ]);
    const vaultEnv = createMockVaultApp(files);
    const env = createMockServices();
    const ext = createFastVizLivePreviewExtension(vaultEnv.app, env.services, {
      parseYaml,
      stringifyYaml,
      createContainer: () => createSvgCapableDom().host,
    });
    const decoField = ext as StateField<DecorationSet>;
    const countDecos = (state: EditorState): Array<{ from: number; to: number; spec: { widget?: unknown } }> => {
      const decos = state.facet(EditorView.decorations);
      const set = typeof decos[0] === "function" ? decos[0]({} as EditorView) : decos[0];
      const out: Array<{ from: number; to: number; spec: { widget?: unknown } }> = [];
      set?.between(0, state.doc.length, (from, to, value) => {
        out.push({ from, to, spec: (value as Decoration).spec as { widget?: unknown } });
      });
      return out;
    };

    const doc = "Header\n\n![[FastViz/live.fastviz|500]]\n\nFooter";
    const embedStart = doc.indexOf("![[");
    const embedEnd = embedStart + "![[FastViz/live.fastviz|500]]".length;

    // Simulate Obsidian's built-in default-precedence embed replacement at the exact same range
    const builtinField = StateField.define<DecorationSet>({
      create() {
        const b = new RangeSetBuilder<Decoration>();
        b.add(embedStart, embedEnd, Decoration.replace({
          widget: new (class extends (Object as unknown as { new(): object }) {
            eq() { return false; }
            toDOM() { return {}; }
          })() as never,
          block: true,
        }));
        return b.finish();
      },
      update(v) { return v; },
      provide(f) { return EditorView.decorations.from(f); },
    });

    // Cursor on line 1 (away from embed) -> our Prec.highest decoration wins over built-in
    const lpState = EditorState.create({
      doc,
      selection: { anchor: 0 },
      extensions: [editorLivePreviewField.init(() => true), builtinField, decoField],
    });
    const decoProviders = lpState.facet(EditorView.decorations).map((d) => (
      typeof d === "function" ? d({} as EditorView) : d
    ));
    expect(decoProviders.length).toBeGreaterThanOrEqual(2);
    const winners: unknown[] = [];
    RangeSet.spans(decoProviders, embedStart, embedEnd, {
      span() {},
      point(_from, _to, value) {
        winners.push((value as Decoration).spec.widget);
      },
    });
    const activeDecos = countDecos(lpState);
    expect(activeDecos).toHaveLength(1);
    expect(winners[0]).toBe(activeDecos[0]!.spec.widget);

    // Verify widget lifecycle (toDOM + destroy) leaves zero leaks
    const widget = activeDecos[0]!.spec.widget as { toDOM(): HTMLElement; destroy(dom: HTMLElement): void };
    const dom = widget.toDOM();
    await vi.waitFor(() => {
      expect(env.diagnostics.snapshot().instances).toBe(1);
    });
    widget.destroy(dom);
    expect(env.diagnostics.snapshot().instances).toBe(0);
    expect(env.diagnostics.snapshot().listeners).toBe(0);

    // Cursor moved inside embed -> raw text revealed (0 decorations)
    const cursorInEmbed = lpState.update({ selection: { anchor: embedStart + 5 } }).state;
    expect(countDecos(cursorInEmbed)).toHaveLength(0);

    // Live Preview off (Source Mode) -> 0 decorations
    const sourceState = EditorState.create({
      doc,
      selection: { anchor: 0 },
      extensions: [editorLivePreviewField.init(() => false), decoField],
    });
    expect(countDecos(sourceState)).toHaveLength(0);
  });

  it("applies 150ms debounced live in-memory draft preview without disk writes, keeps last valid frame on error, and restores on discard", async () => {
    const { parseYaml, stringifyYaml } = await createRealYamlHelpers();
    const filePath = "FastViz/live-draft.fastviz";
    const diskText = "schemaVersion: 1\ntype: plot\ntitle: Disk Title\nspec:\n  y: sin(x)\n";
    const files = new Map([[filePath, { file: makeTFile(filePath), content: diskText }]]);
    const vaultEnv = createMockVaultApp(files);
    const modifySpy = vi.fn(async () => {});
    (vaultEnv.app.vault as unknown as { modify: typeof modifySpy }).modify = modifySpy;

    const editSession = new FastVizEditSession({ parseYaml, stringifyYaml });
    const env = createMockServices();
    env.services.editSession = editSession;

    const { host } = createSvgCapableDom();
    const embedEl = host.createDiv({ cls: "internal-embed", attr: { src: filePath } });
    const children: Array<{ onload(): void; onunload(): void }> = [];
    const postProcess = createFastVizReadingPostProcessor(vaultEnv.app, env.services, { parseYaml, stringifyYaml });
    await postProcess(host, {
      sourcePath: "notes/live.md",
      addChild: (child) => {
        children.push(child);
        child.onload();
      },
    });

    await vi.waitFor(() => {
      const title = (embedEl as unknown as MockElement).findAll((el) => el.classList.contains("fastviz-title"))[0];
      expect(title?.textContent).toBe("Disk Title");
    });

    // Open in editSession and edit title -> updates after 150ms with zero disk writes
    editSession.open(filePath, diskText);
    editSession.patchDocument((doc) => {
      doc.title = "Draft Title";
    });
    await vi.advanceTimersByTimeAsync(160);
    await vi.waitFor(() => {
      const title = (embedEl as unknown as MockElement).findAll((el) => el.classList.contains("fastviz-title"))[0];
      expect(title?.textContent).toBe("Draft Title");
    });
    expect(modifySpy).not.toHaveBeenCalled();

    // Invalid YAML keeps previous valid frame
    editSession.updateSourceText("schemaVersion: 1\ntype: [broken\n");
    await vi.advanceTimersByTimeAsync(160);
    const titleAfterErr = (embedEl as unknown as MockElement).findAll((el) => el.classList.contains("fastviz-title"))[0];
    expect(titleAfterErr?.textContent).toBe("Draft Title");

    // Discard restores disk title
    editSession.revert();
    await vi.waitFor(() => {
      const title = (embedEl as unknown as MockElement).findAll((el) => el.classList.contains("fastviz-title"))[0];
      expect(title?.textContent).toBe("Disk Title");
    });

    for (const c of children) c.onunload();
    expect(env.diagnostics.snapshot().instances).toBe(0);
    expect(env.diagnostics.snapshot().listeners).toBe(0);
    expect(vaultEnv.totalListeners()).toBe(0);
  });
});
