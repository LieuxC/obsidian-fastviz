import { beforeEach, describe, expect, it, vi } from "vitest";
import { TFile, type App, type MarkdownSectionInformation } from "obsidian";

const mockNotices = vi.hoisted(() => [] as string[]);

vi.mock("obsidian", () => ({
  Notice: class {
    constructor(message: string) {
      mockNotices.push(message);
    }
  },
  TFile: class {},
}));

import { saveViewToBlock } from "../../obsidian/saveView";

describe("saveViewToBlock", () => {
  beforeEach(() => {
    mockNotices.length = 0;
  });

  it("preserves a concurrently edited block and reports the conflict", async () => {
    const file = Object.create(TFile.prototype) as TFile;
    const editedSource = ["```plot3d", "z: cos(x)", "```"].join("\n");
    let currentContent = editedSource;
    const app = {
      vault: {
        getAbstractFileByPath: vi.fn(() => file),
        process: vi.fn(async (_target: TFile, transform: (content: string) => string) => {
          currentContent = transform(currentContent);
        }),
      },
    } as unknown as App;
    const sectionInfo = (): MarkdownSectionInformation => ({
      text: "",
      lineStart: 0,
      lineEnd: 2,
    });

    const saved = await saveViewToBlock(
      app,
      "note.md",
      sectionInfo,
      "z: sin(x)",
      "z: sin(x)\nview:\n  yaw: 5",
    );

    expect(saved).toBe(false);
    expect(currentContent).toBe(editedSource);
    expect(mockNotices).toContain("代码块已被修改，未保存，请重试");
  });
});
