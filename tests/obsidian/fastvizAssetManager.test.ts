import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TFile, type App, type EventRef, type WorkspaceLeaf } from "obsidian";
import { createRealYamlHelpers } from "../../fixtures/s0/yamlHelper";
import { createMockDom, createMockServices, type MockElement } from "../sandbox/domStub";

vi.mock("obsidian", async () => {
  const { loadYaml, dumpYaml } = await import("../../fixtures/s0/yamlBridge.mjs");
  return {
    MarkdownRenderChild: class {},
    TextFileView: class {},
    PluginSettingTab: class {},
    Setting: class {},
    FuzzySuggestModal: class {},
    ItemView: class {
      contentEl: HTMLElement;
      app: App;
      constructor(public leaf: WorkspaceLeaf) {
        this.app = (leaf as unknown as { app: App }).app;
        const { doc } = createMockDom();
        this.contentEl = doc.createElement("div") as unknown as HTMLElement;
      }
      getViewType(): string { return ""; }
      getDisplayText(): string { return ""; }
      getIcon(): string { return ""; }
      async onOpen(): Promise<void> {}
      async onClose(): Promise<void> {}
    },
    Modal: class {
      contentEl: HTMLElement;
      constructor(public app: App) {
        const { doc } = createMockDom();
        this.contentEl = doc.createElement("div") as unknown as HTMLElement;
      }
      open(): void {}
      close(): void {}
    },
    Notice: class { constructor(public message: string) {} },
    TFile: class { path = ""; name = ""; basename = ""; stat = { size: 0, ctime: 0, mtime: 0 }; },
    parseYaml: (text: string) => loadYaml(text),
    stringifyYaml: (value: unknown) => dumpYaml(value, { lineWidth: -1, noRefs: true }),
  };
});

import { setActiveLocale } from "../../src/core/i18n";
import {
  FastVizAssetManagerView,
  filterFastVizAssets,
  groupFastVizAssets,
  scanVaultFastVizAssets,
  sortFastVizAssets,
} from "../../obsidian/fastvizAssetManager";

let parseYaml: (text: string) => unknown;

beforeAll(async () => {
  const helpers = await createRealYamlHelpers();
  parseYaml = helpers.parseYaml;
});

beforeEach(() => {
  setActiveLocale("zh");
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

function makeTFile(path: string): TFile {
  const f = Object.create(TFile.prototype) as TFile & { path: string; name: string; basename: string };
  f.path = path;
  const idx = path.lastIndexOf("/");
  f.name = idx >= 0 ? path.slice(idx + 1) : path;
  f.basename = f.name.replace(/\.fastviz$/i, "");
  return f;
}

function createVaultEnv(
  initial: Record<string, string>,
  resolvedLinks: Record<string, Record<string, number>>,
) {
  const files = new Map<string, { file: TFile; content: string }>();
  for (const [path, content] of Object.entries(initial)) {
    files.set(path, { file: makeTFile(path), content });
  }
  const vaultListeners = new Map<string, Set<(...args: unknown[]) => void>>();
  const metaListeners = new Map<string, Set<(...args: unknown[]) => void>>();
  const trashFile = vi.fn(async (file: TFile) => {
    files.delete(file.path);
  });
  const renameFile = vi.fn(async (file: TFile, nextPath: string) => {
    const entry = files.get(file.path);
    if (entry === undefined) return;
    files.delete(file.path);
    (file as unknown as { path: string; name: string; basename: string }).path = nextPath;
    const idx = nextPath.lastIndexOf("/");
    (file as unknown as { name: string }).name = idx >= 0 ? nextPath.slice(idx + 1) : nextPath;
    (file as unknown as { basename: string }).basename = file.name.replace(/\.fastviz$/i, "");
    files.set(nextPath, entry);
  });

  const makeOn = (map: Map<string, Set<(...args: unknown[]) => void>>) => (
    vi.fn((event: string, cb: (...args: unknown[]) => void) => {
      const set = map.get(event) ?? new Set();
      set.add(cb);
      map.set(event, set);
      return { map, event, cb } as unknown as EventRef;
    })
  );
  const makeOff = (ref: EventRef) => {
    const { map, event, cb } = ref as unknown as {
      map: Map<string, Set<(...args: unknown[]) => void>>;
      event: string;
      cb: (...args: unknown[]) => void;
    };
    map.get(event)?.delete(cb);
  };

  const app = {
    vault: {
      getFiles: vi.fn(() => [...files.values()].map((e) => e.file)),
      cachedRead: vi.fn(async (file: TFile) => files.get(file.path)?.content ?? ""),
      on: makeOn(vaultListeners),
      offref: vi.fn(makeOff),
    },
    fileManager: { renameFile, trashFile },
    metadataCache: {
      resolvedLinks,
      on: makeOn(metaListeners),
      offref: vi.fn(makeOff),
    },
    workspace: {
      openLinkText: vi.fn(async () => {}),
    },
  } as unknown as App;

  const leaf = { app } as unknown as WorkspaceLeaf;
  return {
    app,
    leaf,
    files,
    trashFile,
    renameFile,
    totalListeners() {
      let n = 0;
      for (const s of vaultListeners.values()) n += s.size;
      for (const s of metaListeners.values()) n += s.size;
      return n;
    },
  };
}

describe("FastVizAssetManagerView", () => {
  const SAMPLE_FILES = {
    "FastViz/wave.fastviz": "schemaVersion: 1\ntype: plot3d\ntitle: Fermi Wave\ntags: [physics]\nspec:\n  z: sin(x)\n",
    "FastViz/orphan.fastviz": "schemaVersion: 1\ntype: plot\ntitle: Unused Plot\nspec:\n  y: x\n",
    "FastViz/broken.fastviz": "schemaVersion: 1\ntype: [broken\n",
    "notes/main.md": "# Main\n![[FastViz/wave.fastviz]]\n",
  };
  const SAMPLE_LINKS = {
    "notes/main.md": { "FastViz/wave.fastviz": 2 },
  };

  it("scans valid/invalid assets, computes backlink counts, and filters by query/type/status", async () => {
    const env = createVaultEnv(SAMPLE_FILES, SAMPLE_LINKS);
    const entries = await scanVaultFastVizAssets(env.app, parseYaml);

    expect(entries).toHaveLength(3);
    const wave = entries.find((e) => e.path === "FastViz/wave.fastviz")!;
    const orphan = entries.find((e) => e.path === "FastViz/orphan.fastviz")!;
    const broken = entries.find((e) => e.path === "FastViz/broken.fastviz")!;

    expect(wave.valid).toBe(true);
    expect(wave.refCount).toBe(2);
    expect(orphan.valid).toBe(true);
    expect(orphan.refCount).toBe(0);
    expect(broken.valid).toBe(false);

    expect(filterFastVizAssets(entries, { query: "physics", type: "all", status: "all" }).map((e) => e.path))
      .toEqual(["FastViz/wave.fastviz"]);
    expect(filterFastVizAssets(entries, { query: "", type: "plot", status: "all" }).map((e) => e.path))
      .toEqual(["FastViz/orphan.fastviz"]);
    expect(filterFastVizAssets(entries, { query: "", type: "all", status: "orphans" }).map((e) => e.path))
      .toEqual(["FastViz/broken.fastviz", "FastViz/orphan.fastviz"]);
    expect(filterFastVizAssets(entries, { query: "", type: "all", status: "invalid" }).map((e) => e.path))
      .toEqual(["FastViz/broken.fastviz"]);
  });

  it("supports Edit/Canvas/Refs actions, rename, trash delete, safe orphan cleanup, and zero listener leaks on close", async () => {
    const env = createVaultEnv(SAMPLE_FILES, SAMPLE_LINKS);
    const servicesEnv = createMockServices();
    const onOpenInspector = vi.fn();
    const onOpenCanvas = vi.fn();
    const onOpenNote = vi.fn();

    const view = new FastVizAssetManagerView(env.leaf, servicesEnv.services, {
      parseYaml,
      onOpenInspector,
      onOpenCanvas,
      onOpenNote,
      promptRename: async () => "fermi-renamed",
      confirmDelete: async () => true,
      confirmCleanOrphans: async (orphans) => orphans.filter((o) => o.path === "FastViz/orphan.fastviz").map((o) => o.file),
    });

    await view.onOpen();
    expect(env.totalListeners()).toBe(5);
    expect(servicesEnv.diagnostics.snapshot().listeners).toBe(5);

    const root = view.contentEl as unknown as MockElement;
    const waveRow = root.findAll((el) => el.getAttribute("data-path") === "FastViz/wave.fastviz")[0]!;
    waveRow.findAll((el) => el.getAttribute("data-action") === "edit")[0]?.dispatchEvent({ type: "click" });
    expect(onOpenInspector).toHaveBeenCalledWith(env.files.get("FastViz/wave.fastviz")!.file);

    // Open overflow ⋯ menu to access Canvas action
    waveRow.findAll((el) => el.getAttribute("data-action") === "more")[0]?.dispatchEvent({ type: "click" });
    const waveRowMenu = root.findAll((el) => el.getAttribute("data-path") === "FastViz/wave.fastviz")[0]!;
    waveRowMenu.findAll((el) => el.getAttribute("data-action") === "canvas")[0]?.dispatchEvent({ type: "click" });
    expect(onOpenCanvas).toHaveBeenCalledWith(env.files.get("FastViz/wave.fastviz")!.file);

    // Expand backlinks and click note
    const waveRowRefs = root.findAll((el) => el.getAttribute("data-path") === "FastViz/wave.fastviz")[0]!;
    waveRowRefs.findAll((el) => el.getAttribute("data-action") === "refs")[0]?.dispatchEvent({ type: "click" });
    const backlink = root.findAll((el) => el.classList.contains("fastviz-backlink-item"))[0];
    expect(backlink).toBeDefined();
    backlink?.dispatchEvent({ type: "click" });
    expect(onOpenNote).toHaveBeenCalledWith("notes/main.md");

    // Rename wave.fastviz via overflow ⋯ menu
    const waveRowMore = root.findAll((el) => el.getAttribute("data-path") === "FastViz/wave.fastviz")[0]!;
    waveRowMore.findAll((el) => el.getAttribute("data-action") === "more")[0]?.dispatchEvent({ type: "click" });
    const waveRowRename = root.findAll((el) => el.getAttribute("data-path") === "FastViz/wave.fastviz")[0]!;
    waveRowRename.findAll((el) => el.getAttribute("data-action") === "rename")[0]?.dispatchEvent({ type: "click" });
    await vi.waitFor(() => {
      expect(env.renameFile).toHaveBeenCalledTimes(1);
      expect(env.files.has("FastViz/fermi-renamed.fastviz")).toBe(true);
    });

    // Clean orphans trashes only selected orphan (never referenced wave!)
    const trashedCount = await view.cleanOrphans();
    expect(trashedCount).toBe(1);
    expect(env.trashFile).toHaveBeenCalledTimes(1);
    expect(env.trashFile.mock.calls[0]?.[0].path).toBe("FastViz/orphan.fastviz");

    // Close frees all vault & metadata listeners
    await view.onClose();
    expect(env.totalListeners()).toBe(0);
    expect(servicesEnv.diagnostics.snapshot().listeners).toBe(0);
  });

  it("filters by current note, sorts, collapses groups, and paginates large vaults (> 40 items)", async () => {
    const manyFiles: Record<string, string> = {};
    for (let i = 0; i < 45; i += 1) {
      const folder = i < 20 ? "FastViz/A" : "FastViz/B";
      manyFiles[`${folder}/chart-${String(i).padStart(2, "0")}.fastviz`] = `schemaVersion: 1\ntype: ${i % 2 === 0 ? "plot" : "plot3d"}\ntitle: Chart ${i}\nspec:\n  ${i % 2 === 0 ? "y: sin(x)" : "z: sin(x)"}\n`;
    }
    const env = createVaultEnv(manyFiles, {
      "notes/active.md": { "FastViz/A/chart-00.fastviz": 3, "FastViz/B/chart-21.fastviz": 1 },
    });
    const servicesEnv = createMockServices();
    const entries = await scanVaultFastVizAssets(env.app, parseYaml);

    // Current note filter
    const inActive = filterFastVizAssets(entries, {
      query: "",
      type: "all",
      status: "currentNote",
      activeNotePath: "notes/active.md",
    });
    expect(inActive.map((e) => e.path)).toEqual(["FastViz/A/chart-00.fastviz", "FastViz/B/chart-21.fastviz"]);

    // Sorting by refs descending
    const byRefs = sortFastVizAssets(entries, "refs");
    expect(byRefs[0]?.path).toBe("FastViz/A/chart-00.fastviz");
    expect(byRefs[1]?.path).toBe("FastViz/B/chart-21.fastviz");

    // Grouping by folder and type
    const folderGroups = groupFastVizAssets(entries, "folder", { root: "Root", invalid: "Invalid" });
    expect(folderGroups.map((g) => g.key)).toEqual(["FastViz/A", "FastViz/B"]);
    const typeGroups = groupFastVizAssets(entries, "type", { root: "Root", invalid: "Invalid" });
    expect(typeGroups.map((g) => g.key)).toEqual(["plot", "plot3d"]);

    // View pagination & group collapse
    const view = new FastVizAssetManagerView(env.leaf, servicesEnv.services, { parseYaml });
    await view.onOpen();
    const root = view.contentEl as unknown as MockElement;
    expect(root.findAll((el) => el.classList.contains("fastviz-asset-row")).length).toBe(40);
    const loadMoreBtn = root.findAll((el) => el.getAttribute("data-action") === "load-more")[0]!;
    expect(loadMoreBtn).toBeDefined();
    loadMoreBtn.dispatchEvent({ type: "click" });
    expect(root.findAll((el) => el.classList.contains("fastviz-asset-row")).length).toBe(45);

    // Collapse group FastViz/A hides its 20 items
    const toggleA = root.findAll((el) => el.getAttribute("data-group-toggle") === "FastViz/A")[0]!;
    toggleA.dispatchEvent({ type: "click" });
    expect(root.findAll((el) => el.classList.contains("fastviz-asset-row")).length).toBe(25);

    await view.onClose();
  });
});
