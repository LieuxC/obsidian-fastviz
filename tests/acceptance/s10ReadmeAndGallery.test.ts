import { describe, expect, it, vi } from "vitest";
import { createRealYamlHelpers } from "../../fixtures/s0/yamlHelper";

interface FsModuleLike {
  readFileSync(filePath: string, encoding: "utf8"): string;
}

interface PathModuleLike {
  join(...paths: string[]): string;
  resolve(...paths: string[]): string;
}

async function loadNodeHelpers(): Promise<{ fs: FsModuleLike; path: PathModuleLike; repoRoot: string }> {
  const fsSpec = "node:fs";
  const pathSpec = "node:path";
  const fs = (await import(fsSpec)) as FsModuleLike;
  const path = (await import(pathSpec)) as PathModuleLike;
  const proc = (globalThis as unknown as { process: { cwd(): string } }).process;
  return { fs, path, repoRoot: path.resolve(proc.cwd()) };
}
import { parsePlot2D } from "../../src/core/config/plot2dConfig";
import { parsePlot3D } from "../../src/core/config/plot3dConfig";
import { parseSandboxConfig } from "../../src/sandbox/sandboxConfig";
import { parseTemplateSource } from "../../src/templates";
import { validatePipelineParams } from "../../src/templates/pipeline";
import { TEMPLATE_BLOCK_ALIASES } from "../../src/core/config/templateCatalog";

vi.mock("obsidian", () => ({
  FuzzySuggestModal: class {},
  parseYaml: undefined,
}));

import { FASTVIZ_TEMPLATE_GALLERY, validateGallerySnippets } from "../../obsidian/insertTemplateModal";

const SUPPORTED_FENCES = new Set([
  "plot",
  "plot3d",
  "fastviz",
  "fastviz-html",
  "fv-venn",
  "fv-tree",
  "fv-ds",
  "fv-mem",
  "fv-matrix",
]);

const FENCE_TO_DEFAULT_TEMPLATE = new Map<string, string>(
  TEMPLATE_BLOCK_ALIASES.map((entry) => [entry.language, entry.defaultTemplateId]),
);

interface ExtractedBlock {
  file: string;
  line: number;
  language: string;
  body: string;
}

function extractFastVizFences(filePath: string, content: string): ExtractedBlock[] {
  const lines = content.replace(/\r\n?/g, "\n").split("\n");
  const blocks: ExtractedBlock[] = [];
  let inOuterMarkdown = false;
  let outerChar = "";
  let outerLen = 0;
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;
  let language = "";
  let startLine = 0;
  let bodyLines: string[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = (lines[i] ?? "").trim();
    if (!inFence) {
      if (inOuterMarkdown) {
        const closeOuter = new RegExp(`^${outerChar}{${outerLen},}[ \\t]*$`);
        if (closeOuter.test(trimmed)) {
          inOuterMarkdown = false;
          continue;
        }
      }
      const open = /^([`~]{3,})[ \t]*([a-zA-Z0-9_-]+)/.exec(trimmed);
      if (open?.[1] !== undefined && open[2] !== undefined) {
        const lang = open[2].toLowerCase();
        if (!inOuterMarkdown && (lang === "markdown" || lang === "md") && open[1].length >= 4) {
          inOuterMarkdown = true;
          outerChar = open[1][0]!;
          outerLen = open[1].length;
          continue;
        }
        inFence = true;
        fenceChar = open[1][0]!;
        fenceLen = open[1].length;
        language = lang;
        startLine = i + 1;
        bodyLines = [];
      }
      continue;
    }
    const closeRe = new RegExp(`^${fenceChar}{${fenceLen},}[ \\t]*$`);
    if (closeRe.test(trimmed)) {
      if (SUPPORTED_FENCES.has(language)) {
        blocks.push({
          file: filePath,
          line: startLine,
          language,
          body: bodyLines.join("\n"),
        });
      }
      inFence = false;
      continue;
    }
    bodyLines.push(lines[i] ?? "");
  }
  return blocks;
}

function validateBlock(
  block: ExtractedBlock,
  parseYaml: (text: string) => unknown,
): { status: "ok" | "fragment" | "error"; reason?: string } {
  const loc = `${block.file}:${block.line} (${block.language})`;
  if (block.body.includes("<...>") || block.body.trim().length === 0) {
    return { status: "fragment", reason: `${loc}: placeholder fragment` };
  }
  try {
    if (block.language === "plot") {
      parsePlot2D(block.body, parseYaml);
      return { status: "ok" };
    }
    if (block.language === "plot3d") {
      parsePlot3D(block.body, parseYaml);
      return { status: "ok" };
    }
    if (block.language === "fastviz-html") {
      parseSandboxConfig(block.body, parseYaml, "none");
      return { status: "ok" };
    }
    const defaultTemplate = FENCE_TO_DEFAULT_TEMPLATE.get(block.language);
    const parsed = parseTemplateSource(block.body, parseYaml, defaultTemplate);
    if (parsed.templateId === "pipeline-schedule" && parsed.parsedYaml !== null) {
      validatePipelineParams(parsed.parsedYaml);
    }
    return { status: "ok" };
  } catch (error) {
    return {
      status: "error",
      reason: `${loc}: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

describe("S10.8b bilingual README & gallery continuous verification", () => {
  it("parses every FastViz code block in README.md and README.zh-CN.md without errors", async () => {
    const { parseYaml } = await createRealYamlHelpers();
    const { fs, path, repoRoot } = await loadNodeHelpers();

    for (const docName of ["README.md", "README.zh-CN.md"]) {
      const content = fs.readFileSync(path.join(repoRoot, docName), "utf8");
      const blocks = extractFastVizFences(docName, content);
      expect(blocks.length, `${docName} should contain FastViz examples`).toBeGreaterThan(0);

      const errors: string[] = [];
      let okCount = 0;
      let fragmentCount = 0;
      for (const block of blocks) {
        const res = validateBlock(block, parseYaml);
        if (res.status === "ok") okCount += 1;
        else if (res.status === "fragment") fragmentCount += 1;
        else if (res.reason !== undefined) errors.push(res.reason);
      }

      console.log(`[S10.8b] ${docName}: total=${blocks.length}, ok=${okCount}, fragments=${fragmentCount}, errors=${errors.length}`);
      expect(errors, `${docName} invalid blocks:\n${errors.join("\n")}`).toEqual([]);
    }
  });

  it("parses all 30+ gallery snippets and reports exact file:line on deliberately broken fixtures", async () => {
    const { parseYaml } = await createRealYamlHelpers();
    expect(FASTVIZ_TEMPLATE_GALLERY.length).toBeGreaterThanOrEqual(30);
    expect(validateGallerySnippets(FASTVIZ_TEMPLATE_GALLERY, parseYaml)).toEqual([]);

    const galleryErrors: string[] = [];
    for (const snippet of FASTVIZ_TEMPLATE_GALLERY) {
      for (const locale of ["zh", "en"] as const) {
        const res = validateBlock(
          { file: `gallery:${snippet.id}:${locale}`, line: 1, language: snippet.language, body: snippet.body[locale] },
          parseYaml,
        );
        if (res.status === "error" && res.reason !== undefined) {
          galleryErrors.push(res.reason);
        }
      }
    }
    expect(galleryErrors, galleryErrors.join("\n")).toEqual([]);

    // Negative assertion: broken block fails with exact file and line location
    const brokenSample = "# intro\n\n```plot\nunknownOption: 123\ny: x\n```\n";
    const extracted = extractFastVizFences("fixture-broken.md", brokenSample);
    expect(extracted).toHaveLength(1);
    const brokenRes = validateBlock(extracted[0]!, parseYaml);
    expect(brokenRes.status).toBe("error");
    expect(brokenRes.reason).toContain("fixture-broken.md:3");
  });
});
