import { describe, expect, it, vi } from "vitest";
import type { App } from "obsidian";

vi.mock("obsidian", () => ({
  getLanguage: () => "zh-CN",
  moment: { locale: () => "zh-cn" },
  PluginSettingTab: class {},
}));

import { resolveNewFastVizPath, sanitizeFastVizFileName } from "../../obsidian/fastvizPath";

function createPathMockApp(existingPaths: readonly string[]) {
  const existing = new Set(existingPaths);
  const getAvailablePathForAttachment = vi.fn(async (filename: string, sourcePath: string) => {
    const dir = sourcePath.split("/").slice(0, -1).join("/");
    return dir.length > 0 ? `${dir}/attachments/${filename}` : `attachments/${filename}`;
  });
  const app = {
    vault: {
      getAbstractFileByPath: vi.fn((path: string) => (existing.has(path) ? { path } : null)),
    },
    fileManager: {
      getAvailablePathForAttachment,
    },
  } as unknown as App;
  return { app, getAvailablePathForAttachment };
}

describe("fastvizPath", () => {
  it("sanitizes filenames, strips duplicate .fastviz extension, and falls back when empty", () => {
    expect(sanitizeFastVizFileName("fermi-surface.fastviz")).toBe("fermi-surface");
    expect(sanitizeFastVizFileName("  My: Plot / Wave? *v2*  ")).toBe("My-Plot-Wave-v2");
    expect(sanitizeFastVizFileName("///...")).toBe("fastviz");
  });

  it("resolves unique paths with numeric suffixes in folder mode", async () => {
    const { app } = createPathMockApp([
      "FastViz/wave.fastviz",
      "FastViz/wave-2.fastviz",
      "Assets/Viz/sub.fastviz",
    ]);

    expect(await resolveNewFastVizPath(app, "notes/a.md", "wave", {
      assetStorageMode: "folder",
      assetsFolder: "FastViz",
    })).toBe("FastViz/wave-3.fastviz");

    expect(await resolveNewFastVizPath(app, "notes/a.md", "new-plot", {
      assetStorageMode: "folder",
      assetsFolder: "FastViz",
    })).toBe("FastViz/new-plot.fastviz");

    expect(await resolveNewFastVizPath(app, "notes/a.md", "sub.fastviz", {
      assetStorageMode: "folder",
      assetsFolder: "/Assets/Viz/",
    })).toBe("Assets/Viz/sub-2.fastviz");
  });

  it("delegates to Obsidian attachment path helper in attachments mode", async () => {
    const { app, getAvailablePathForAttachment } = createPathMockApp([]);
    const resolved = await resolveNewFastVizPath(app, "notes/physics.md", "Fermi Surface", {
      assetStorageMode: "attachments",
      assetsFolder: "FastViz",
    });

    expect(getAvailablePathForAttachment).toHaveBeenCalledWith("Fermi-Surface.fastviz", "notes/physics.md");
    expect(resolved).toBe("notes/attachments/Fermi-Surface.fastviz");
  });
});
