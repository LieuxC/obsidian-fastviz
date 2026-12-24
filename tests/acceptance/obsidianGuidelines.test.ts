import { ESLint } from "eslint";
import stylelint from "stylelint";
import { describe, expect, it } from "vitest";

interface DirentLike {
  name: string;
  isDirectory(): boolean;
  isFile(): boolean;
}

interface FsModuleLike {
  existsSync(path: string): boolean;
  readdirSync(path: string, options: { withFileTypes: true }): DirentLike[];
  readFileSync(path: string, encoding: "utf8"): string;
}

interface PathModuleLike {
  join(...paths: string[]): string;
  relative(from: string, to: string): string;
}

interface ProcessLike {
  cwd(): string;
}

async function loadNodeHelpers(): Promise<{ fs: FsModuleLike; path: PathModuleLike; root: string }> {
  const fsSpec = "node:fs";
  const pathSpec = "node:path";
  const fs = (await import(fsSpec)) as FsModuleLike;
  const path = (await import(pathSpec)) as PathModuleLike;
  const proc = (globalThis as unknown as { process: ProcessLike }).process;
  return { fs, path, root: proc.cwd() };
}

function collectTsFiles(fs: FsModuleLike, path: PathModuleLike, dir: string): string[] {
  const out: string[] = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectTsFiles(fs, path, full));
    } else if (entry.isFile() && entry.name.endsWith(".ts")) {
      out.push(full);
    }
  }
  return out;
}

describe("Obsidian Community Plugin Compliance & Mobile Readiness", () => {
  it("declares isDesktopOnly: false in manifest.json and aligns metadata", async () => {
    const { fs, path, root } = await loadNodeHelpers();
    const manifest = JSON.parse(
      fs.readFileSync(path.join(root, "manifest.json"), "utf8"),
    ) as Record<string, unknown>;
    const pkg = JSON.parse(
      fs.readFileSync(path.join(root, "package.json"), "utf8"),
    ) as Record<string, unknown>;

    expect(manifest.id).toBe("fastviz");
    expect(manifest.isDesktopOnly).toBe(false);
    expect(manifest.version).toBe(pkg.version);
    expect(typeof manifest.minAppVersion).toBe("string");
  });

  it("has zero createElement, createElementNS, or direct .style. usages across src/ and obsidian/", async () => {
    const { fs, path, root } = await loadNodeHelpers();
    const files = [
      ...collectTsFiles(fs, path, path.join(root, "src")),
      ...collectTsFiles(fs, path, path.join(root, "obsidian")),
    ];
    expect(files.length).toBeGreaterThan(20);

    const createElementHits: string[] = [];
    const dotStyleHits: string[] = [];

    for (const file of files) {
      const rel = path.relative(root, file);
      const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
      lines.forEach((line, idx) => {
        if (/\bcreateElement(?:NS)?\b/.test(line)) {
          createElementHits.push(`${rel}:${idx + 1}: ${line.trim()}`);
        }
        if (/\.style\./.test(line)) {
          dotStyleHits.push(`${rel}:${idx + 1}: ${line.trim()}`);
        }
      });
    }

    expect(createElementHits).toEqual([]);
    expect(dotStyleHits).toEqual([]);
  });

  it("enforces permanent ESLint no-restricted-syntax gates for Obsidian review rules", async () => {
    const { path, root } = await loadNodeHelpers();
    const eslint = new ESLint({ cwd: root });
    const virtualPath = path.join(root, "src/render/ui/__compliance_probe__.ts");

    const cases: Array<{ name: string; code: string; expectedSubstring: string }> = [
      {
        name: "document.createElement",
        code: 'export const el = document.createElement("div");\n',
        expectedSubstring: "createEl",
      },
      {
        name: "bare createElement",
        code: 'declare function createElement(tag: string): HTMLElement;\nexport const el = createElement("div");\n',
        expectedSubstring: "createEl",
      },
      {
        name: "document.createElementNS",
        code: 'export const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");\n',
        expectedSubstring: "createSvg",
      },
      {
        name: "bare createElementNS",
        code: 'declare function createElementNS(ns: string, tag: string): SVGElement;\nexport const svg = createElementNS("http://www.w3.org/2000/svg", "svg");\n',
        expectedSubstring: "createSvg",
      },
      {
        name: "direct .style property assignment",
        code: 'export function f(el: HTMLElement): void { el.style.width = "100px"; }\n',
        expectedSubstring: "applyCssProps",
      },
      {
        name: "direct .style.setProperty call",
        code: 'export function f(el: HTMLElement): void { el.style.setProperty("--fv-x", "1px"); }\n',
        expectedSubstring: "setProperty",
      },
    ];

    for (const tc of cases) {
      const [result] = await eslint.lintText(tc.code, { filePath: virtualPath });
      const restricted = result?.messages.filter((m) => m.ruleId === "no-restricted-syntax") ?? [];
      expect(restricted.length, `ESLint should reject ${tc.name}`).toBeGreaterThan(0);
      expect(restricted[0]?.message).toContain(tc.expectedSubstring);
    }

    const [cleanResult] = await eslint.lintText(
      'interface ObsidianEl { createDiv(opts: { cls: string }): ObsidianEl; setCssProps(props: Record<string, string>): void; }\nexport function ok(host: ObsidianEl): ObsidianEl { const el = host.createDiv({ cls: "fastviz-ok" }); el.setCssProps({ "--fv-x": "1px" }); return el; }\n',
      { filePath: virtualPath },
    );
    expect(cleanResult?.errorCount ?? 0).toBe(0);
    expect(cleanResult?.warningCount ?? 0).toBe(0);
  }, 30_000);

  it("enforces type-checked Obsidian ESLint rules (no-unsafe-assignment, no-unnecessary-type-assertion, no-useless-escape)", async () => {
    const { path, root } = await loadNodeHelpers();
    const eslint = new ESLint({ cwd: root });
    const virtualPath = path.join(root, "src/render/ui/__compliance_probe__.ts");

    const cases: Array<{ name: string; code: string; expectedRule: string }> = [
      {
        name: "unsafe any assignment via Array.isArray(unknown)",
        code: "export function probeUnsafe(x: unknown): unknown { if (Array.isArray(x)) { const first = x[0]; return first; } return null; }\n",
        expectedRule: "@typescript-eslint/no-unsafe-assignment",
      },
      {
        name: "unnecessary non-null / type assertion",
        code: "export const redundant = (1 as number)!;\n",
        expectedRule: "@typescript-eslint/no-unnecessary-type-assertion",
      },
      {
        name: "useless regex character class escape",
        code: "export const uselessEscape = /\\[([^\\[\\]]+)\\]$/;\n",
        expectedRule: "no-useless-escape",
      },
    ];

    for (const tc of cases) {
      const [result] = await eslint.lintText(tc.code, { filePath: virtualPath });
      const hits = result?.messages.filter((m) => m.ruleId === tc.expectedRule) ?? [];
      expect(hits.length, `ESLint should reject ${tc.name} with ${tc.expectedRule}`).toBeGreaterThan(0);
    }
  }, 30_000);

  it("passes official Obsidian Stylelint with zero warnings, zero !important, and zero break-inside in styles.css", async () => {
    const { fs, path, root } = await loadNodeHelpers();
    const cssPath = path.join(root, "styles.css");
    const cssText = fs.readFileSync(cssPath, "utf8");

    expect(cssText).not.toMatch(/!important\b/i);
    expect(cssText).not.toMatch(/(?:^|[^\w-])break-inside\s*:/i);
    expect(cssText).toMatch(/\.fastviz-sandbox-loading\[hidden\]/);
    expect(cssText).toMatch(/\.fastviz-param-play\[hidden\]/);
    expect(cssText).toMatch(/\.fastviz-tool-button\[hidden\]/);

    const lintResult = await stylelint.lint({
      files: cssPath,
      cwd: root,
    });

    expect(lintResult.errored).toBe(false);
    const warnings = lintResult.results.flatMap((r) => r.warnings);
    expect(warnings).toEqual([]);
  }, 30_000);
});
