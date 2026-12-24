import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TFile, type App, type WorkspaceLeaf } from "obsidian";
import { createRealYamlHelpers } from "../../fixtures/s0/yamlHelper";
import { createMockDom, createMockServices, type MockElement } from "../sandbox/domStub";

vi.mock("obsidian", async () => {
  const { loadYaml, dumpYaml } = await import("../../fixtures/s0/yamlBridge.mjs");
  return {
    MarkdownRenderChild: class {
      constructor(public containerEl: HTMLElement) {}
      onload(): void {}
      onunload(): void {}
    },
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
    TextFileView: class {},
    PluginSettingTab: class {},
    Setting: class {},
    FuzzySuggestModal: class {},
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
    addIcon: vi.fn(),
    TFile: class { path = ""; name = ""; basename = ""; stat = { size: 0, ctime: 0, mtime: 0 }; },
    parseYaml: (text: string) => loadYaml(text),
    stringifyYaml: (value: unknown) => dumpYaml(value, { lineWidth: -1, noRefs: true }),
  };
});

import { FastVizEditSession } from "../../src/core/state/editSession";
import { setActiveLocale } from "../../src/core/i18n";
import {
  FastVizInspectorView,
  describePlot3DFloorAvailability,
  findReferencingNotes,
  type SaveConflictChoice,
  type UnsavedSwitchChoice,
} from "../../obsidian/fastvizInspectorView";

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

function makeTFile(path: string): TFile {
  const f = Object.create(TFile.prototype) as TFile & { path: string; name: string; basename: string };
  f.path = path;
  const idx = path.lastIndexOf("/");
  f.name = idx >= 0 ? path.slice(idx + 1) : path;
  f.basename = f.name.replace(/\.fastviz$/i, "");
  return f;
}

const PLOT3D_YAML = [
  "schemaVersion: 1",
  "type: plot3d",
  "title: Fermi Surface",
  "style: ocean",
  "height: 440",
  "tags:",
  "  - physics",
  "spec:",
  "  z: cos(x) + cos(y)",
  "  finish: glass",
  "  contours: false",
  "",
].join("\n");

const PLOT2D_YAML = [
  "schemaVersion: 1",
  "type: plot",
  "title: Sine Wave",
  "style: fresh",
  "height: 360",
  "spec:",
  "  y: sin(x)",
  "",
].join("\n");

function createVaultEnv(
  initialFiles: Record<string, string>,
  resolvedLinks: Record<string, Record<string, number>> = {},
) {
  const files = new Map<string, { file: TFile; content: string }>();
  for (const [path, content] of Object.entries(initialFiles)) {
    files.set(path, { file: makeTFile(path), content });
  }
  const modify = vi.fn(async (file: TFile, content: string) => {
    const entry = files.get(file.path);
    if (entry !== undefined) entry.content = content;
  });
  const renameFile = vi.fn(async (file: TFile, newPath: string) => {
    const entry = files.get(file.path);
    if (entry === undefined) return;
    files.delete(file.path);
    (file as unknown as { path: string; name: string; basename: string }).path = newPath;
    const idx = newPath.lastIndexOf("/");
    (file as unknown as { name: string }).name = idx >= 0 ? newPath.slice(idx + 1) : newPath;
    (file as unknown as { basename: string }).basename = file.name.replace(/\.fastviz$/i, "");
    files.set(newPath, entry);
  });

  const app = {
    vault: {
      read: vi.fn(async (file: TFile) => {
        const entry = files.get(file.path);
        if (entry === undefined) throw new Error("ENOENT");
        return entry.content;
      }),
      modify,
      getAbstractFileByPath: vi.fn((path: string) => files.get(path)?.file ?? null),
    },
    fileManager: { renameFile },
    metadataCache: { resolvedLinks },
    workspace: {
      openLinkText: vi.fn(async () => {}),
      getLeavesOfType: () => [],
    },
  } as unknown as App;

  const leaf = { app } as unknown as WorkspaceLeaf;
  return { app, leaf, files, modify, renameFile };
}

function getContentRoot(view: FastVizInspectorView): MockElement {
  return view.contentEl as unknown as MockElement;
}

describe("FastVizInspectorView", () => {
  it("finds sorted referencing notes from resolvedLinks", () => {
    const env = createVaultEnv({}, {
      "notes/b.md": { "FastViz/a.fastviz": 2 },
      "notes/a.md": { "FastViz/a.fastviz": 1, "notes/c.md": 1 },
      "notes/c.md": { "FastViz/other.fastviz": 3 },
    });
    expect(findReferencingNotes(env.app, "FastViz/a.fastviz")).toEqual([
      { sourcePath: "notes/a.md", count: 1 },
      { sourcePath: "notes/b.md", count: 2 },
    ]);
  });

  it("renders empty state, binds file, edits form & source across 3 tabs, and cleans up on close", async () => {
    const env = createVaultEnv(
      { "FastViz/fermi.fastviz": PLOT3D_YAML },
      { "notes/solid-state.md": { "FastViz/fermi.fastviz": 2 } },
    );
    const servicesEnv = createMockServices();
    const session = new FastVizEditSession({ parseYaml, stringifyYaml });
    const onCreateNew = vi.fn();
    const onOpenNote = vi.fn();

    const view = new FastVizInspectorView(env.leaf, servicesEnv.services, {
      editSession: session,
      onCreateNew,
      onOpenNote,
    });
    await view.onOpen();

    // Empty state CTA
    const createBtn = getContentRoot(view).findAll((el) => el.classList.contains("mod-cta"))[0];
    expect(createBtn).toBeDefined();
    createBtn?.dispatchEvent({ type: "click" });
    expect(onCreateNew).toHaveBeenCalledTimes(1);

    // Bind 3D file
    await view.bindFile(env.files.get("FastViz/fermi.fastviz")!.file);
    expect(view.activeTab).toBe("form");

    // Verify palette swatch cards & 3D finish grid rendered
    const sunsetSwatch = getContentRoot(view).findAll((el) => el.getAttribute("data-style") === "sunset")[0];
    expect(sunsetSwatch).toBeDefined();
    sunsetSwatch?.dispatchEvent({ type: "click" });
    expect(session.state.draftDoc?.style).toBe("sunset");
    expect(session.state.dirty).toBe(true);

    const clayFinish = getContentRoot(view).findAll((el) => el.getAttribute("data-finish") === "clay")[0];
    expect(clayFinish).toBeDefined();
    clayFinish?.dispatchEvent({ type: "click" });
    expect(session.state.draftDoc?.spec.finish).toBe("clay");

    const contourToggle = getContentRoot(view).findAll((el) => el.getAttribute("data-aid") === "contours")[0];
    contourToggle?.dispatchEvent({ type: "click" });
    expect(session.state.draftDoc?.spec.contours).toBe(true);

    // Switch to Source tab and inject invalid YAML -> shows error banner and preserves lastValidDoc
    view.setTab("source");
    const textarea = getContentRoot(view).findAll((el) => el.classList.contains("fastviz-inspector-source"))[0] as unknown as HTMLTextAreaElement & MockElement;
    expect(textarea).toBeDefined();
    textarea.value = "schemaVersion: 1\ntype: plot3d\nheight: 99999\nspec:\n  z: x\n";
    textarea.dispatchEvent({ type: "input" });
    const status = getContentRoot(view).findAll((el) => el.classList.contains("fastviz-source-status"))
      .find((el) => el.classList.contains("is-error"));
    expect(status?.textContent).toContain("height");
    expect(session.state.lastValidDoc?.style).toBe("sunset");

    // Switch to Info tab and click backlink
    view.setTab("info");
    const backlinkBtn = getContentRoot(view).findAll((el) => el.classList.contains("fastviz-backlink-item"))[0];
    expect(backlinkBtn).toBeDefined();
    backlinkBtn?.dispatchEvent({ type: "click" });
    expect(onOpenNote).toHaveBeenCalledWith("notes/solid-state.md");

    // Close cleans up listeners
    await view.onClose();
    expect(servicesEnv.diagnostics.snapshot().listeners).toBe(0);
    const before = session.state.revision;
    session.revert();
    expect(session.state.revision).toBe(before + 1);
  });

  it("guards unsaved switches and external save conflicts and only modifies .fastviz", async () => {
    const env = createVaultEnv({
      "FastViz/fermi.fastviz": PLOT3D_YAML,
      "FastViz/sine.fastviz": PLOT2D_YAML,
    });
    const servicesEnv = createMockServices();
    const session = new FastVizEditSession({ parseYaml, stringifyYaml });
    const askUnsavedSwitch = vi.fn<() => Promise<UnsavedSwitchChoice>>(async () => "cancel");
    const askSaveConflict = vi.fn<() => Promise<SaveConflictChoice>>(async () => "cancel");

    const view = new FastVizInspectorView(env.leaf, servicesEnv.services, {
      editSession: session,
      askUnsavedSwitch,
      askSaveConflict,
    });
    await view.onOpen();
    const f1 = env.files.get("FastViz/fermi.fastviz")!.file;
    const f2 = env.files.get("FastViz/sine.fastviz")!.file;
    await view.bindFile(f1);

    session.patchDocument((doc) => {
      doc.title = "Edited Fermi";
    });

    // Cancel switch keeps f1
    expect(await view.bindFile(f2)).toBe(false);
    expect(askUnsavedSwitch).toHaveBeenCalledWith("fermi.fastviz");
    expect(view.currentFile?.path).toBe("FastViz/fermi.fastviz");

    // Simulate external disk edit before save -> cancel aborts write
    env.files.get("FastViz/fermi.fastviz")!.content = PLOT3D_YAML.replace("Fermi Surface", "External Fermi");
    expect(await view.saveCurrent()).toBe(false);
    expect(askSaveConflict).toHaveBeenCalledWith("fermi.fastviz");
    expect(env.modify).not.toHaveBeenCalled();

    // Reload pulls disk content and clears dirty
    askSaveConflict.mockResolvedValueOnce("reload");
    expect(await view.saveCurrent()).toBe(false);
    expect(session.state.dirty).toBe(false);
    expect(session.state.draftDoc?.title).toBe("External Fermi");

    // Edit again and overwrite saves only the .fastviz file
    session.patchDocument((doc) => {
      doc.title = "Saved Fermi";
    });
    env.files.get("FastViz/fermi.fastviz")!.content = PLOT3D_YAML.replace("Fermi Surface", "External 2");
    askSaveConflict.mockResolvedValueOnce("overwrite");
    expect(await view.saveCurrent()).toBe(true);
    expect(env.modify).toHaveBeenCalledTimes(1);
    expect(env.modify.mock.calls[0]?.[0].path).toBe("FastViz/fermi.fastviz");
    expect(session.state.dirty).toBe(false);

    // Discard switch switches cleanly to f2
    session.patchDocument((doc) => {
      doc.title = "Temp Unsaved";
    });
    askUnsavedSwitch.mockResolvedValueOnce("discard");
    expect(await view.bindFile(f2)).toBe(true);
    expect(view.currentFile?.path).toBe("FastViz/sine.fastviz");

    await view.onClose();
  });

  it("syncs floorProjection disabled state and hint for non-projectable 3D specs", async () => {
    const curvesOnly = [
      "schemaVersion: 1",
      "type: plot3d",
      "title: Curve Only",
      "spec:",
      "  curves:",
      "    - x: cos(t)",
      "      y: sin(t)",
      "      z: t",
      "",
    ].join("\n");
    const env = createVaultEnv({ "FastViz/curve.fastviz": curvesOnly, "FastViz/fermi.fastviz": PLOT3D_YAML });
    const servicesEnv = createMockServices();
    const session = new FastVizEditSession({ parseYaml, stringifyYaml });
    const view = new FastVizInspectorView(env.leaf, servicesEnv.services, { editSession: session });
    await view.onOpen();

    await view.bindFile(env.files.get("FastViz/curve.fastviz")!.file);
    const root = getContentRoot(view);
    const floorBtnDisabled = root.findAll((el) => el.getAttribute("data-aid") === "floorProjection")[0]!;
    expect((floorBtnDisabled as unknown as HTMLButtonElement).disabled).toBe(true);
    expect(floorBtnDisabled.getAttribute("aria-disabled")).toBe("true");
    const hint = root.findAll((el) => el.classList.contains("fastviz-floor-hint"))[0]!;
    expect(hint.hidden).toBe(false);

    await view.bindFile(env.files.get("FastViz/fermi.fastviz")!.file);
    const floorBtnEnabled = getContentRoot(view).findAll((el) => el.getAttribute("data-aid") === "floorProjection")[0]!;
    expect((floorBtnEnabled as unknown as HTMLButtonElement).disabled).toBe(false);
    expect(floorBtnEnabled.getAttribute("aria-disabled")).toBe("false");

    const ui = (await import("../../src/core/i18n")).getUiStrings();
    expect(describePlot3DFloorAvailability({ z: "2" }, ui).available).toBe(false);
    expect(describePlot3DFloorAvailability({ implicit: "x^2+y^2+z^2=1" }, ui).available).toBe(true);
    await view.onClose();
  });

  it("supports right-sidebar draft creation with category switching, preset selection, live preview, and create & insert", async () => {
    const env = createVaultEnv({});
    const createMock = vi.fn(async (path: string, content: string) => {
      const file = makeTFile(path);
      env.files.set(path, { file, content });
      return file;
    });
    (env.app.vault as unknown as { create: typeof createMock }).create = createMock;
    (env.app.vault as unknown as { createFolder: (p: string) => Promise<void> }).createFolder = vi.fn(async () => {});

    const editor = {
      getCursor: () => ({ line: 0, ch: 0 }),
      getLine: () => "",
      replaceSelection: vi.fn(),
    };

    const servicesEnv = createMockServices();
    const session = new FastVizEditSession({ parseYaml, stringifyYaml });
    const view = new FastVizInspectorView(env.leaf, servicesEnv.services, {
      editSession: session,
      parseYaml,
      stringifyYaml,
      getSettings: () => ({ assetStorageMode: "folder", assetsFolder: "FastViz" }),
    });
    await view.onOpen();

    expect(await view.startDraft({
      initialType: "plot3d",
      sourceNotePath: "notes/demo.md",
      editor: editor as unknown as import("obsidian").Editor,
      locale: "zh",
    })).toBe(true);
    expect(view.isDraftMode).toBe(true);
    expect(session.state.isDraft).toBe(true);

    const root = getContentRoot(view);
    expect(root.findAll((el) => el.classList.contains("fastviz-draft-preview")).length).toBe(1);
    expect(root.findAll((el) => el.getAttribute("data-starter-type") !== null).length).toBe(9);

    // Switch category starter to 2D plot
    const plotStarterBtn = root.findAll((el) => el.getAttribute("data-starter-type") === "plot")[0]!;
    plotStarterBtn.dispatchEvent({ type: "click" });
    expect(session.state.draftDoc?.type).toBe("plot");

    // Collapse preview
    const collapseBtn = getContentRoot(view).findAll((el) => el.getAttribute("data-action") === "toggle-preview-collapse")[0]!;
    collapseBtn.dispatchEvent({ type: "click" });
    expect(getContentRoot(view).findAll((el) => el.classList.contains("fastviz-draft-preview-stage")).length).toBe(0);

    // Commit draft -> creates file, inserts embed link, exits draft mode into edit mode
    expect(await view.commitDraft()).toBe(true);
    expect(createMock).toHaveBeenCalledTimes(1);
    expect(createMock.mock.calls[0]?.[0]).toBe("FastViz/plot-2d.fastviz");
    expect(editor.replaceSelection).toHaveBeenCalledWith("![[FastViz/plot-2d.fastviz]]\n");
    expect(view.isDraftMode).toBe(false);
    expect(view.currentFile?.path).toBe("FastViz/plot-2d.fastviz");

    await view.onClose();
  });

  it("supports safe subtype switching, guided 2D/3D editing, HTML mutual exclusivity, dual create buttons, and custom icon registration", async () => {
    const obsidian = await import("obsidian");
    const { registerFastVizIcons, FASTVIZ_ICONS, ICON_FASTVIZ_INSPECTOR } = await import("../../obsidian/fastvizIcons");
    registerFastVizIcons();
    expect(obsidian.addIcon).toHaveBeenCalledTimes(FASTVIZ_ICONS.length);

    const env = createVaultEnv({});
    const createMock = vi.fn(async (path: string, content: string) => {
      const file = makeTFile(path);
      env.files.set(path, { file, content });
      return file;
    });
    (env.app.vault as unknown as { create: typeof createMock }).create = createMock;
    (env.app.vault as unknown as { createFolder: (p: string) => Promise<void> }).createFolder = vi.fn(async () => {});
    (env.app.vault as unknown as { getFiles: () => TFile[] }).getFiles = () => [makeTFile("FastViz/demo.html")];

    const editor = {
      getCursor: () => ({ line: 0, ch: 0 }),
      getLine: () => "",
      replaceSelection: vi.fn(),
    };

    const servicesEnv = createMockServices();
    const session = new FastVizEditSession({ parseYaml, stringifyYaml });
    const view = new FastVizInspectorView(env.leaf, servicesEnv.services, {
      editSession: session,
      parseYaml,
      stringifyYaml,
      getSettings: () => ({ assetStorageMode: "folder", assetsFolder: "FastViz" }),
    });
    expect(view.getIcon()).toBe(ICON_FASTVIZ_INSPECTOR);
    await view.onOpen();

    await view.startDraft({
      initialType: "plot3d",
      sourceNotePath: "notes/demo.md",
      targetNoteName: "demo.md",
      editor: editor as unknown as import("obsidian").Editor,
      locale: "zh",
    });
    // Preview override must NOT mutate draftDoc.height
    expect(session.state.draftDoc?.height).toBe(400);

    // Dual buttons exist when target note is present
    const root = getContentRoot(view);
    expect(root.findAll((el) => el.getAttribute("data-action") === "create-and-insert").length).toBe(1);
    expect(root.findAll((el) => el.getAttribute("data-action") === "create-only").length).toBe(1);

    // Add interactive slider param via guided form
    root.findAll((el) => el.getAttribute("data-action") === "add-param")[0]!.dispatchEvent({ type: "click" });
    expect(session.state.draftDoc?.spec.params).toBeDefined();
    expect(session.state.error).toBeNull();

    // Switch to DS -> graph -> fsm safely with zero errors
    getContentRoot(view).findAll((el) => el.getAttribute("data-starter-type") === "ds")[0]!.dispatchEvent({ type: "click" });
    const dsSelect = getContentRoot(view).findAll((el) => el.getAttribute("data-spec-key") === "type")[0]!;
    (dsSelect as unknown as HTMLSelectElement).value = "graph";
    dsSelect.dispatchEvent({ type: "change" });
    expect(session.state.draftDoc?.spec.type).toBe("graph");
    expect(session.state.draftDoc?.spec.nodes).toBeDefined();
    expect(session.state.error).toBeNull();

    // Switch to HTML and toggle file <-> inline (mutually exclusive)
    getContentRoot(view).findAll((el) => el.getAttribute("data-starter-type") === "html")[0]!.dispatchEvent({ type: "click" });
    getContentRoot(view).findAll((el) => el.getAttribute("data-spec-key") === "htmlSourceMode" && el.getAttribute("data-value") === "file")[0]!.dispatchEvent({ type: "click" });
    expect(session.state.draftDoc?.spec.src).toBe("FastViz/demo.html");
    expect(session.state.draftDoc?.spec.html).toBeUndefined();
    expect(session.state.error).toBeNull();

    // Create only must NOT insert into editor
    getContentRoot(view).findAll((el) => el.getAttribute("data-action") === "create-only")[0]!.dispatchEvent({ type: "click" });
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(createMock).toHaveBeenCalledTimes(1);
    expect(editor.replaceSelection).not.toHaveBeenCalled();

    await view.onClose();
  });
});
