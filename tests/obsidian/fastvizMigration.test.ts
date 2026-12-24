import { beforeAll, describe, expect, it, vi } from "vitest";
import { TFile, type App } from "obsidian";
import { createRealYamlHelpers } from "../../fixtures/s0/yamlHelper";

interface FsModuleLike {
  existsSync(path: string): boolean;
  readdirSync(path: string): string[];
  readFileSync(path: string, encoding: "utf8"): string;
}

interface PathModuleLike {
  resolve(...paths: string[]): string;
}

async function loadNodeHelpers(): Promise<{ fs: FsModuleLike; path: PathModuleLike; cwd: string }> {
  const fsSpec = "node:fs";
  const pathSpec = "node:path";
  const fs = (await import(fsSpec)) as FsModuleLike;
  const path = (await import(pathSpec)) as PathModuleLike;
  const proc = (globalThis as unknown as { process: { cwd(): string } }).process;
  return { fs, path, cwd: proc.cwd() };
}

vi.mock("obsidian", async () => {
  const { loadYaml, dumpYaml } = await import("../../fixtures/s0/yamlBridge.mjs");
  return {
    Modal: class {
      contentEl: HTMLElement = {} as HTMLElement;
      constructor(public app: App) {}
      open(): void {}
      close(): void {}
    },
    FuzzySuggestModal: class {},
    Notice: class { constructor(public message: string) {} },
    PluginSettingTab: class {},
    Setting: class {},
    MarkdownRenderChild: class {},
    TextFileView: class {},
    TFile: class { path = ""; name = ""; basename = ""; stat = { size: 0, ctime: 0, mtime: 0 }; },
    parseYaml: (text: string) => loadYaml(text),
    stringifyYaml: (value: unknown) => dumpYaml(value, { lineWidth: -1, noRefs: true }),
  };
});

import { parseFastVizDocument, serializeFastVizDocument } from "../../src/core/config/document";
import {
  convertLegacyCodeBlockToFastViz,
  executeMigrationPlans,
  planNoteMigration,
  scanLegacyFastVizBlocks,
} from "../../obsidian/fastvizMigration";

let parseYaml: (text: string) => unknown;
let stringifyYaml: (value: unknown) => string;

beforeAll(async () => {
  const helpers = await createRealYamlHelpers();
  parseYaml = helpers.parseYaml;
  stringifyYaml = helpers.stringifyYaml;
});

function makeTFile(path: string, size = 128): TFile {
  const f = Object.create(TFile.prototype) as TFile & { path: string; name: string; basename: string; stat: { size: number; ctime: number; mtime: number } };
  f.path = path;
  const idx = path.lastIndexOf("/");
  f.name = idx >= 0 ? path.slice(idx + 1) : path;
  f.basename = f.name.replace(/\.[^.]+$/, "");
  f.stat = { size, ctime: 0, mtime: 0 };
  return f;
}

function createInMemoryVault(initial: Record<string, string>) {
  const files = new Map<string, { file: TFile; content: string }>();
  const folders = new Set<string>();
  for (const [path, content] of Object.entries(initial)) {
    files.set(path, { file: makeTFile(path, content.length), content });
    const parts = path.split("/");
    parts.pop();
    let cur = "";
    for (const p of parts) {
      cur = cur.length === 0 ? p : `${cur}/${p}`;
      folders.add(cur);
    }
  }
  const app = {
    vault: {
      getAbstractFileByPath: vi.fn((path: string) => {
        if (files.has(path)) return files.get(path)!.file;
        if (folders.has(path)) return { path };
        return null;
      }),
      getMarkdownFiles: vi.fn(() => (
        [...files.values()].filter((e) => e.file.path.endsWith(".md")).map((e) => e.file)
      )),
      read: vi.fn(async (file: TFile) => {
        const entry = files.get(file.path);
        if (entry === undefined) throw new Error(`ENOENT: ${file.path}`);
        return entry.content;
      }),
      cachedRead: vi.fn(async (file: TFile) => {
        const entry = files.get(file.path);
        if (entry === undefined) throw new Error(`ENOENT: ${file.path}`);
        return entry.content;
      }),
      createFolder: vi.fn(async (folderPath: string) => {
        folders.add(folderPath);
      }),
      create: vi.fn(async (path: string, content: string) => {
        const f = makeTFile(path, content.length);
        files.set(path, { file: f, content });
        return f;
      }),
      modify: vi.fn(async (file: TFile, content: string) => {
        const entry = files.get(file.path);
        if (entry !== undefined) entry.content = content;
      }),
    },
    fileManager: {
      getAvailablePathForAttachment: vi.fn(async (filename: string) => `attachments/${filename}`),
    },
  } as unknown as App;

  return { app, files };
}

describe("fastvizMigration", () => {
  it("scans legacy fenced blocks accurately while ignoring nested example fences and preserving blockquote prefix", () => {
    const md = [
      "# Title",
      "````md",
      "```plot",
      "sin(x)",
      "```",
      "````",
      "> ```plot",
      "> cos(x)",
      "> ```",
      "~~~fv-matrix",
      "1 0 | 2",
      "0 1 | 3",
      "~~~",
    ].join("\n");

    const found = scanLegacyFastVizBlocks(md);
    expect(found).toHaveLength(2);
    expect(found[0]?.language).toBe("plot");
    expect(found[0]?.indent).toBe("> ");
    expect(found[0]?.body).toBe("cos(x)");
    expect(found[0]?.line).toBe(7);
    expect(found[1]?.language).toBe("fv-matrix");
    expect(found[1]?.indent).toBe("");
    expect(found[1]?.line).toBe(10);
  });

  it("converts L1 and L2 blocks across all 9 types with strict round-trip validity", () => {
    const cases: Array<[string, string, string]> = [
      ["plot", "sin(x)\ncos(x)", "plot"],
      ["plot", "title: Sine\nx: [-3, 3]\ny: sin(x)", "plot"],
      ["plot3d", "sin(x)*cos(y)", "plot3d"],
      ["plot3d", "title: Wave\nz: sin(x)\nfinish: glass", "plot3d"],
      ["fv-venn", "A: [1, 2]\nB: [2, 3]", "venn"],
      ["fv-tree", "@rbtree\n[13:B, 8:R, 17:R]", "tree"],
      ["fv-ds", "@fsm\n-> q0\n((q1))\nq0 -> q1: a\ninput: \"a\"", "ds"],
      ["fv-mem", "@struct\nstruct P {\n  char a;\n  int b;\n}", "mem"],
      ["fv-matrix", "1 0 | 2\n0 1 | 3\n---\n0 0 | 1", "matrix"],
      ["fastviz", "@pipeline\ndata: visualizations/pipeline-demo.json\nheight: 500", "pipeline"],
      ["fastviz-html", "<div>Hello</div>", "html"],
      ["fastviz-html", "src: visualizations/demo.html\nnetwork: none\ntitle: Demo", "html"],
    ];

    for (const [lang, body, expectedType] of cases) {
      const doc = convertLegacyCodeBlockToFastViz(lang, body, parseYaml, stringifyYaml);
      expect(doc.type).toBe(expectedType);
      const serialized = serializeFastVizDocument(doc, stringifyYaml);
      const reparsed = parseFastVizDocument(serialized, parseYaml);
      expect(reparsed.type).toBe(expectedType);
    }
  });

  it("plans and executes in-memory note migrations while skipping invalid blocks and preserving external file links", async () => {
    const initial: Record<string, string> = {
      "notes/demo.md": [
        "# Demo",
        "```plot",
        "sin(x)",
        "```",
        "```fastviz-html",
        "src: visualizations/demo.html",
        "network: none",
        "```",
        "```fastviz",
        "@pipeline",
        "data: visualizations/pipeline-demo.json",
        "```",
        "```plot",
        "title: Broken",
        "x: [not-a-range]",
        "```",
      ].join("\n"),
      "visualizations/demo.html": "<div>Demo</div>",
      "visualizations/pipeline-demo.json": JSON.stringify({ topology: { stages: 1 }, schedule: [] }),
    };

    const vaultEnv = createInMemoryVault(initial);
    const noteFile = vaultEnv.files.get("notes/demo.md")!.file;
    const settings = { assetStorageMode: "folder" as const, assetsFolder: "FastViz" };
    const plans = await planNoteMigration(vaultEnv.app, noteFile, settings, {
      parseYaml,
      stringifyYaml,
      reservedPaths: new Set<string>(),
    });

    const ready = plans.filter((p) => p.status === "ready");
    const errors = plans.filter((p) => p.status === "error");
    expect(ready).toHaveLength(3);
    expect(errors).toHaveLength(1);

    const result = await executeMigrationPlans(vaultEnv.app, ready);
    expect(result.errors).toEqual([]);
    expect(result.migratedCount).toBe(3);

    for (const createdPath of result.createdPaths) {
      const raw = vaultEnv.files.get(createdPath)!.content;
      const doc = parseFastVizDocument(raw, parseYaml);
      if (doc.type === "html" && typeof doc.spec.src === "string") {
        expect(vaultEnv.files.has(doc.spec.src)).toBe(true);
      }
      if (doc.type === "pipeline" && typeof doc.spec.data === "string") {
        expect(vaultEnv.files.has(doc.spec.data)).toBe(true);
      }
    }

    const migratedMd = vaultEnv.files.get("notes/demo.md")!.content;
    expect(migratedMd).toContain("![[FastViz/");
    expect(scanLegacyFastVizBlocks(migratedMd)).toHaveLength(1);
  });

  it("migrates real test-vault example notes cleanly while skipping 03 错误输入.md errors and preserving external file links", async () => {
    const { fs, path, cwd } = await loadNodeHelpers();
    const vaultRoot = path.resolve(cwd, "test-vault");
    if (!fs.existsSync(vaultRoot)) return;
    const mdEntries = fs.readdirSync(vaultRoot).filter((name) => name.endsWith(".md")).sort();
    expect(mdEntries.length).toBeGreaterThanOrEqual(10);

    const initial: Record<string, string> = {};
    for (const name of mdEntries) {
      initial[name] = fs.readFileSync(path.resolve(vaultRoot, name), "utf8");
    }
    const vizDir = path.resolve(vaultRoot, "visualizations");
    for (const vizName of fs.readdirSync(vizDir)) {
      initial[`visualizations/${vizName}`] = fs.readFileSync(path.resolve(vizDir, vizName), "utf8");
    }

    const vaultEnv = createInMemoryVault(initial);
    const settings = { assetStorageMode: "folder" as const, assetsFolder: "FastViz" };
    const reserved = new Set<string>();

    const unexpectedErrors: string[] = [];
    let errorNoteSkipped = 0;
    let totalMigrated = 0;

    for (const name of mdEntries) {
      const noteFile = vaultEnv.files.get(name)!.file;
      const plans = await planNoteMigration(vaultEnv.app, noteFile, settings, {
        parseYaml,
        stringifyYaml,
        reservedPaths: reserved,
      });

      if (name.startsWith("03 错误输入")) {
        errorNoteSkipped = plans.filter((p) => p.status === "error").length;
        expect(errorNoteSkipped).toBeGreaterThan(0);
        continue;
      }

      for (const plan of plans) {
        if (plan.status === "error") {
          unexpectedErrors.push(`${name}:${plan.block.line} (${plan.block.language}): ${plan.error}`);
        }
      }

      const ready = plans.filter((p) => p.status === "ready");
      if (ready.length > 0) {
        const result = await executeMigrationPlans(vaultEnv.app, ready);
        expect(result.errors).toEqual([]);
        totalMigrated += result.migratedCount;

        // Every created .fastviz file must parse cleanly and keep external refs pointing to existing files
        for (const createdPath of result.createdPaths) {
          const raw = vaultEnv.files.get(createdPath)!.content;
          const doc = parseFastVizDocument(raw, parseYaml);
          if (doc.type === "html" && typeof doc.spec.src === "string") {
            expect(vaultEnv.files.has(doc.spec.src)).toBe(true);
          }
          if (doc.type === "pipeline" && typeof doc.spec.data === "string") {
            expect(vaultEnv.files.has(doc.spec.data)).toBe(true);
          }
        }

        // Migrated note must contain embed links and zero remaining legacy fences
        const migratedMd = vaultEnv.files.get(name)!.content;
        expect(migratedMd).toContain("![[FastViz/");
        expect(scanLegacyFastVizBlocks(migratedMd)).toHaveLength(0);
      }
    }

    expect(unexpectedErrors).toEqual([]);
    expect(totalMigrated).toBeGreaterThan(30);
    expect(errorNoteSkipped).toBeGreaterThan(0);
  });
});
