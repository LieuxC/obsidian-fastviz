import { describe, expect, it, vi } from "vitest";
import type { App, Editor, TFile } from "obsidian";
import { createRealYamlHelpers } from "../../fixtures/s0/yamlHelper";
import { parseFastVizDocument } from "../../src/core/config/document";

vi.mock("obsidian", async () => {
  const { loadYaml, dumpYaml } = await import("../../fixtures/s0/yamlBridge.mjs");
  return {
    FuzzySuggestModal: class {
      constructor(public app: unknown) {}
      setPlaceholder(): void {}
      open(): void {}
    },
    Modal: class {
      contentEl = {} as HTMLElement;
      constructor(public app: unknown) {}
      open(): void {}
      close(): void {}
    },
    Notice: class { constructor(public message: string) {} },
    MarkdownRenderChild: class {
      constructor(public containerEl: HTMLElement) {}
      onload(): void {}
      onunload(): void {}
    },
    TextFileView: class {},
    getLanguage: () => "zh-CN",
    moment: { locale: () => "zh-cn" },
    PluginSettingTab: class {},
    parseYaml: (text: string) => loadYaml(text),
    stringifyYaml: (value: unknown) => dumpYaml(value, { lineWidth: -1, noRefs: true }),
  };
});

import {
  createFastVizAssetFile,
  ensureFolderExists,
  formatFastVizEmbedLink,
  insertFastVizEmbedIntoEditor,
} from "../../obsidian/createFastVizModal";
import { FASTVIZ_TEMPLATE_GALLERY } from "../../obsidian/insertTemplateModal";

function createFakeVaultApp() {
  const folders = new Set<string>();
  const files = new Map<string, { file: TFile; content: string }>();
  const openFile = vi.fn(async () => undefined);
  const getLeaf = vi.fn(() => ({ openFile }));
  const getAvailablePathForAttachment = vi.fn(async (filename: string, sourcePath: string) => {
    const dir = sourcePath.split("/").slice(0, -1).join("/");
    return dir.length > 0 ? `${dir}/assets/${filename}` : `assets/${filename}`;
  });
  const createFolder = vi.fn(async (path: string) => {
    folders.add(path);
  });
  const create = vi.fn(async (path: string, content: string) => {
    const file = { path, basename: path.split("/").pop()?.replace(/\.fastviz$/, "") ?? path } as TFile;
    files.set(path, { file, content });
    return file;
  });

  const app = {
    vault: {
      getAbstractFileByPath: vi.fn((path: string) => {
        if (files.has(path)) return files.get(path)!.file;
        if (folders.has(path)) return { path };
        return null;
      }),
      createFolder,
      create,
    },
    fileManager: { getAvailablePathForAttachment },
    workspace: {
      getLeavesOfType: () => [],
      setActiveLeaf: vi.fn(),
      getLeaf,
    },
  } as unknown as App;

  return { app, folders, files, createFolder, create, getLeaf, openFile };
}

describe("createFastVizModal helpers", () => {
  it("creates nested folders safely and formats embed links", async () => {
    const env = createFakeVaultApp();
    await ensureFolderExists(env.app, "/Assets/FastViz/Sub/");
    expect([...env.folders]).toEqual(["Assets", "Assets/FastViz", "Assets/FastViz/Sub"]);

    // Second call is idempotent
    await ensureFolderExists(env.app, "Assets/FastViz/Sub");
    expect(env.createFolder).toHaveBeenCalledTimes(3);

    expect(formatFastVizEmbedLink("FastViz/plot.fastviz")).toBe("![[FastViz/plot.fastviz]]");
    expect(formatFastVizEmbedLink("FastViz/plot.fastviz", 600)).toBe("![[FastViz/plot.fastviz|600]]");
  });

  it("creates a valid .fastviz file in folder mode, inserts embed at cursor, and opens split view", async () => {
    const { parseYaml, stringifyYaml } = await createRealYamlHelpers();
    const env = createFakeVaultApp();
    const inserted: string[] = [];
    const editor = {
      getCursor: () => ({ line: 0, ch: 5 }),
      getLine: () => "Intro",
      replaceSelection: (text: string) => inserted.push(text),
    } as unknown as Editor;

    const snippet = FASTVIZ_TEMPLATE_GALLERY.find((s) => s.id === "plot3d-jelly-floor")!;
    const result = await createFastVizAssetFile(env.app, snippet, {
      fileName: "my-wave",
      sourceNotePath: "notes/ch1.md",
      settings: { assetStorageMode: "folder", assetsFolder: "FastViz" },
      locale: "zh",
      editor,
      parseYaml,
      stringifyYaml,
    });

    expect(result.path).toBe("FastViz/my-wave.fastviz");
    expect(env.folders.has("FastViz")).toBe(true);
    const savedContent = env.files.get(result.path)!.content;
    const parsedDoc = parseFastVizDocument(savedContent, parseYaml);
    expect(parsedDoc.type).toBe("plot3d");
    expect(inserted).toEqual(["\n\n![[FastViz/my-wave.fastviz]]\n"]);
    expect(env.getLeaf).toHaveBeenCalledWith("split");
    expect(env.openFile).toHaveBeenCalledWith(result.file);
  });

  it("supports attachments mode without an active editor", async () => {
    const { parseYaml, stringifyYaml } = await createRealYamlHelpers();
    const env = createFakeVaultApp();
    const snippet = FASTVIZ_TEMPLATE_GALLERY.find((s) => s.id === "venn-sql-join")!;
    const result = await createFastVizAssetFile(env.app, snippet, {
      sourceNotePath: "notes/db.md",
      settings: { assetStorageMode: "attachments", assetsFolder: "FastViz" },
      locale: "en",
      editor: null,
      parseYaml,
      stringifyYaml,
    });

    expect(result.path).toBe("notes/assets/venn-sql-join.fastviz");
    expect(env.folders.has("notes/assets")).toBe(true);
    const parsedDoc = parseFastVizDocument(env.files.get(result.path)!.content, parseYaml);
    expect(parsedDoc.type).toBe("venn");
    expect(env.getLeaf).toHaveBeenCalledWith("tab");

    const plainInsert: string[] = [];
    insertFastVizEmbedIntoEditor({
      getCursor: () => ({ line: 0, ch: 0 }),
      getLine: () => "",
      replaceSelection: (t: string) => plainInsert.push(t),
    } as unknown as Editor, result.path);
    expect(plainInsert).toEqual(["![[notes/assets/venn-sql-join.fastviz]]\n"]);
  });
});
