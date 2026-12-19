import { describe, expect, it, vi } from "vitest";
import { parsePlot2D } from "../../src/core/config/plot2dConfig";
import { parsePlot3D } from "../../src/core/config/plot3dConfig";
import {
  automaticPlot2DXRange,
  automaticPlot2DYRange,
  samplePlot2D,
  samplePlot2DExtras,
  samplePlot2DFills,
  samplePlot2DRiemann,
  samplePlot2DVectorField,
  samplePlot3D,
  type Plot2DModel,
} from "../../src/core/runtime/plotModel";
import { Plot2DView } from "../../src/render/svg/plot2dView";
import { parseSandboxConfig } from "../../src/sandbox/sandboxConfig";
import { loadTemplateFromContext, parseTemplateSource } from "../../src/templates";
import { createMockDom, createMockServices, type MockElement } from "../sandbox/domStub";

vi.mock("obsidian", () => ({
  FuzzySuggestModal: class {
    placeholder = "";
    constructor(public app: unknown) {}
    setPlaceholder(text: string): void {
      this.placeholder = text;
    }
    open(): void {}
  },
}));

import {
  FASTVIZ_TEMPLATE_GALLERY,
  formatSnippetCodeBlock,
  InsertFastVizTemplateModal,
  insertSnippetIntoEditor,
  type FastVizTemplateSnippet,
} from "../../obsidian/insertTemplateModal";

/**
 * Minimal, dependency-free YAML parser supporting all YAML 1.2 constructs used
 * in FastViz configs: nested mappings, block sequences, flow `[...]` / `{...}`,
 * block scalars (`|`), quotes, numbers, booleans, and null.
 */
function parseTestYaml(source: string): unknown {
  const rawLines = source.replace(/\r\n?/g, "\n").split("\n");

  interface LineEntry {
    indent: number;
    text: string;
    raw: string;
  }

  const lines: LineEntry[] = [];
  for (const raw of rawLines) {
    const trimmed = raw.trim();
    if (trimmed.length === 0 || trimmed.startsWith("#")) continue;
    const indent = raw.length - raw.trimStart().length;
    lines.push({ indent, text: trimmed, raw });
  }
  if (lines.length === 0) return null;

  function splitFlow(inner: string, sep: string): string[] {
    const parts: string[] = [];
    let depth = 0;
    let quote: string | null = null;
    let start = 0;
    for (let i = 0; i < inner.length; i += 1) {
      const ch = inner[i]!;
      if (quote !== null) {
        if (ch === "\\" && i + 1 < inner.length) {
          i += 1;
          continue;
        }
        if (ch === quote) quote = null;
        continue;
      }
      if (ch === "\"" || ch === "'") {
        quote = ch;
      } else if (ch === "[" || ch === "{") {
        depth += 1;
      } else if (ch === "]" || ch === "}") {
        depth -= 1;
      } else if (ch === sep && depth === 0) {
        parts.push(inner.slice(start, i));
        start = i + 1;
      }
    }
    parts.push(inner.slice(start));
    return parts;
  }

  function findKeyColon(text: string): number {
    let quote: string | null = null;
    let depth = 0;
    for (let i = 0; i < text.length; i += 1) {
      const ch = text[i]!;
      if (quote !== null) {
        if (ch === "\\" && i + 1 < text.length) {
          i += 1;
          continue;
        }
        if (ch === quote) quote = null;
        continue;
      }
      if (ch === "\"" || ch === "'") {
        quote = ch;
      } else if (ch === "[" || ch === "{") {
        depth += 1;
      } else if (ch === "]" || ch === "}") {
        depth -= 1;
      } else if (ch === ":" && depth === 0 && (i + 1 === text.length || text[i + 1] === " ")) {
        return i;
      }
    }
    return -1;
  }

  function parseScalar(raw: string): unknown {
    const s = raw.trim();
    if (s.length === 0 || s === "null" || s === "~") return null;
    if (s === "true") return true;
    if (s === "false") return false;
    if ((s.startsWith("\"") && s.endsWith("\"")) || (s.startsWith("'") && s.endsWith("'"))) {
      return s.slice(1, -1).replace(/\\"/g, "\"").replace(/\\\\/g, "\\");
    }
    if (s.startsWith("[") && s.endsWith("]")) {
      const inner = s.slice(1, -1).trim();
      if (inner.length === 0) return [];
      return splitFlow(inner, ",").map((item) => parseScalar(item));
    }
    if (s.startsWith("{") && s.endsWith("}")) {
      const inner = s.slice(1, -1).trim();
      const obj: Record<string, unknown> = {};
      if (inner.length === 0) return obj;
      for (const pair of splitFlow(inner, ",")) {
        const colon = findKeyColon(pair.trim());
        if (colon === -1) throw new Error(`Invalid flow pair: ${pair}`);
        const k = String(parseScalar(pair.trim().slice(0, colon)));
        const v = parseScalar(pair.trim().slice(colon + 1));
        obj[k] = v;
      }
      return obj;
    }
    if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(s)) {
      const n = Number(s);
      if (Number.isFinite(n)) return n;
    }
    return s;
  }

  function parseBlock(startIdx: number, minIndent: number): { value: unknown; next: number } {
    const first = lines[startIdx]!;
    if (first.text.startsWith("- ") || first.text === "-") {
      return parseSequence(startIdx, first.indent);
    }
    if (findKeyColon(first.text) !== -1) {
      return parseMapping(startIdx, first.indent);
    }
    if (first.text.startsWith("[") || first.text.startsWith("{")) {
      return { value: parseScalar(first.text), next: startIdx + 1 };
    }
    throw new Error(`Not a YAML block at line: ${first.text} (minIndent=${minIndent})`);
  }

  function parseSequence(startIdx: number, seqIndent: number): { value: unknown[]; next: number } {
    const out: unknown[] = [];
    let i = startIdx;
    while (i < lines.length) {
      const entry = lines[i]!;
      if (entry.indent < seqIndent) break;
      if (entry.indent > seqIndent || !(entry.text.startsWith("- ") || entry.text === "-")) break;
      const rest = entry.text.slice(1).trim();
      if (rest.length === 0) {
        i += 1;
        if (i < lines.length && lines[i]!.indent > seqIndent) {
          const child = parseBlock(i, lines[i]!.indent);
          out.push(child.value);
          i = child.next;
        } else {
          out.push(null);
        }
        continue;
      }
      const colon = findKeyColon(rest);
      if (colon !== -1 && !rest.startsWith("{") && !rest.startsWith("[")) {
        // Inline mapping start inside sequence item: `- id: foo`
        const itemIndent = entry.indent + 2;
        const obj: Record<string, unknown> = {};
        const k = String(parseScalar(rest.slice(0, colon)));
        const valText = rest.slice(colon + 1).trim();
        i += 1;
        if (valText.length > 0) {
          obj[k] = parseScalar(valText);
        } else if (i < lines.length && lines[i]!.indent > itemIndent) {
          const child = parseBlock(i, lines[i]!.indent);
          obj[k] = child.value;
          i = child.next;
        } else {
          obj[k] = null;
        }
        while (i < lines.length && lines[i]!.indent >= itemIndent) {
          const sub = lines[i]!;
          if (sub.indent > itemIndent) break;
          const c2 = findKeyColon(sub.text);
          if (c2 === -1) break;
          const k2 = String(parseScalar(sub.text.slice(0, c2)));
          const v2 = sub.text.slice(c2 + 1).trim();
          i += 1;
          if (v2 === "|") {
            const blockLines: string[] = [];
            const base = i < lines.length ? lines[i]!.indent : itemIndent + 2;
            while (i < lines.length && lines[i]!.indent >= base) {
              blockLines.push(lines[i]!.raw.slice(base));
              i += 1;
            }
            obj[k2] = blockLines.join("\n");
          } else if (v2.length > 0) {
            obj[k2] = parseScalar(v2);
          } else if (i < lines.length && lines[i]!.indent > itemIndent) {
            const child = parseBlock(i, lines[i]!.indent);
            obj[k2] = child.value;
            i = child.next;
          } else {
            obj[k2] = null;
          }
        }
        out.push(obj);
      } else {
        out.push(parseScalar(rest));
        i += 1;
      }
    }
    return { value: out, next: i };
  }

  function parseMapping(startIdx: number, mapIndent: number): { value: Record<string, unknown>; next: number } {
    const obj: Record<string, unknown> = {};
    let i = startIdx;
    while (i < lines.length) {
      const entry = lines[i]!;
      if (entry.indent < mapIndent) break;
      if (entry.indent > mapIndent) break;
      const colon = findKeyColon(entry.text);
      if (colon === -1) throw new Error(`Expected mapping key at: ${entry.text}`);
      const key = String(parseScalar(entry.text.slice(0, colon)));
      const valText = entry.text.slice(colon + 1).trim();
      i += 1;
      if (valText === "|") {
        const blockLines: string[] = [];
        const base = i < lines.length ? lines[i]!.indent : mapIndent + 2;
        while (i < lines.length && lines[i]!.indent >= base) {
          blockLines.push(lines[i]!.raw.slice(base));
          i += 1;
        }
        obj[key] = blockLines.join("\n");
      } else if (valText.length > 0) {
        obj[key] = parseScalar(valText);
      } else if (i < lines.length && lines[i]!.indent > mapIndent) {
        const child = parseBlock(i, lines[i]!.indent);
        obj[key] = child.value;
        i = child.next;
      } else {
        obj[key] = null;
      }
    }
    return { value: obj, next: i };
  }

  const res = parseBlock(0, lines[0]!.indent);
  if (res.next < lines.length) {
    throw new Error(`Trailing non-YAML line: ${lines[res.next]!.text}`);
  }
  return res.value;
}

function createFullSvgMockDom() {
  const { doc, host } = createMockDom();
  const winListeners = new Map<string, Set<EventListener>>();
  const win = {
    addEventListener(type: string, listener: EventListener) {
      const set = winListeners.get(type) ?? new Set();
      set.add(listener);
      winListeners.set(type, set);
    },
    removeEventListener(type: string, listener: EventListener) {
      winListeners.get(type)?.delete(listener);
    },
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
    ext.querySelector = (selector: string) => {
      if (selector.startsWith(".")) {
        const cls = selector.slice(1);
        return el.findAll((node) => node.classList.contains(cls))[0] ?? null;
      }
      return null;
    };
    ext.getBoundingClientRect = () => ({
      left: 0,
      top: 0,
      width: 640,
      height: 360,
      right: 640,
      bottom: 360,
    });
    return el;
  };
  const origCreate = doc.createElement.bind(doc);
  const docAny = doc as unknown as {
    createElement(tag: string): MockElement;
    createElementNS(ns: string, tag: string): MockElement;
  };
  docAny.createElement = (tag: string) => enhance(origCreate(tag));
  docAny.createElementNS = (_ns: string, tag: string) => enhance(origCreate(tag));
  return { doc, host };
}

describe("Command Palette Template Picker (InsertFastVizTemplateModal & FASTVIZ_TEMPLATE_GALLERY)", () => {
  it("contains 24+ curated bilingual snippets covering all 8 block languages", () => {
    expect(FASTVIZ_TEMPLATE_GALLERY.length).toBeGreaterThanOrEqual(24);
    const ids = new Set<string>();
    const langs = new Set<string>();

    for (const item of FASTVIZ_TEMPLATE_GALLERY) {
      expect(ids.has(item.id), `duplicate id ${item.id}`).toBe(false);
      ids.add(item.id);
      langs.add(item.language);
      expect(item.category.zh.length).toBeGreaterThan(0);
      expect(item.category.en.length).toBeGreaterThan(0);
      expect(item.title.zh.length).toBeGreaterThan(0);
      expect(item.title.en.length).toBeGreaterThan(0);
      expect(item.description.zh.length).toBeGreaterThan(0);
      expect(item.description.en.length).toBeGreaterThan(0);
      expect(item.body.trim().length).toBeGreaterThan(0);
    }

    for (const lang of ["plot", "plot3d", "fv-venn", "fv-tree", "fv-ds", "fv-mem", "fv-matrix", "fastviz-html"]) {
      expect(langs.has(lang), `missing gallery language ${lang}`).toBe(true);
    }
  });

  it("renders suggestions cleanly and inserts fenced code blocks at cursor", () => {
    const inserted: string[] = [];
    const fakeEditor = {
      getCursor: () => ({ line: 0, ch: 0 }),
      getLine: () => "",
      replaceSelection: (text: string) => inserted.push(text),
    } as unknown as import("obsidian").Editor;

    const modal = new InsertFastVizTemplateModal({} as import("obsidian").App, fakeEditor, "zh");
    expect(modal.getItems().length).toBe(FASTVIZ_TEMPLATE_GALLERY.length);

    const sample = FASTVIZ_TEMPLATE_GALLERY[0]!;
    expect(modal.getItemText(sample)).toContain(sample.title.zh);
    expect(modal.getItemText(sample)).toContain(sample.title.en);

    const { host } = createFullSvgMockDom();
    modal.renderSuggestion({ item: sample, match: { score: 0, matches: [] } }, host);
    const mockHost = host as unknown as MockElement;
    expect(mockHost.classList.contains("fastviz-modal-item")).toBe(true);
    expect(mockHost.findAll((el) => el.classList.contains("fastviz-modal-title"))[0]?.textContent).toBe(sample.title.zh);

    modal.onChooseItem(sample);
    expect(inserted).toEqual([`${formatSnippetCodeBlock(sample)}\n`]);

    // Non-empty line mid-cursor prepends blank line separator
    const insertedMid: string[] = [];
    const midEditor = {
      getCursor: () => ({ line: 0, ch: 5 }),
      getLine: () => "hello",
      replaceSelection: (text: string) => insertedMid.push(text),
    } as unknown as import("obsidian").Editor;
    insertSnippetIntoEditor(midEditor, sample);
    expect(insertedMid[0]?.startsWith("\n\n```plot\n")).toBe(true);
  });

  it("parses, compiles, and mounts every single non-sandbox gallery snippet without throwing", async () => {
    const templateLangMap: Record<string, string> = {
      "fv-venn": "venn",
      "fv-tree": "tree",
      "fv-ds": "ds",
      "fv-mem": "mem",
      "fv-matrix": "matrix",
    };

    for (const snippet of FASTVIZ_TEMPLATE_GALLERY) {
      await verifySnippet(snippet, templateLangMap);
    }
  });
});

async function verifySnippet(
  snippet: FastVizTemplateSnippet,
  templateLangMap: Record<string, string>,
): Promise<void> {
  const env = createMockServices();

  if (snippet.language === "fastviz-html") {
    const cfg = parseSandboxConfig(snippet.body, parseTestYaml, "none");
    expect(cfg.html, snippet.id).toBeTruthy();
    return;
  }

  if (snippet.language === "plot") {
    const compiled = parsePlot2D(snippet.body, parseTestYaml);
    const paramValues = compiled.spec.params.map((p) => p.value);
    const provisionalX = compiled.spec.x;
    const provisionalY = compiled.spec.y ?? { min: -10, max: 10 };
    const extras = samplePlot2DExtras(compiled, paramValues);
    const riemannData = samplePlot2DRiemann(compiled, paramValues);
    const initialCurves = samplePlot2D(compiled, paramValues, provisionalX, provisionalY);
    const xView = compiled.spec.xExplicit
      ? compiled.spec.x
      : automaticPlot2DXRange(initialCurves, extras.vectors, extras.points, riemannData);
    const curves = samplePlot2D(compiled, paramValues, xView, provisionalY);
    const fillsData = samplePlot2DFills(compiled, paramValues, xView);
    const yView = compiled.spec.y ?? automaticPlot2DYRange(curves, extras.vectors, extras.points, fillsData, riemannData);
    const model: Plot2DModel = {
      kind: "plot",
      key: `key-${snippet.id}`,
      sourceHash: snippet.id,
      compiled,
      paramValues,
      styleOverride: null,
      hiddenCurves: new Set(),
      xView,
      yView,
      initialView: { x: { ...xView }, y: { ...yView } },
      data: curves,
      vectorsData: extras.vectors,
      pointsData: extras.points,
      fillsData,
      riemannData,
      vectorFieldData: samplePlot2DVectorField(compiled, paramValues, xView, yView),
      userSeeds: [],
    };
    const { host } = createFullSvgMockDom();
    const stage = host.createDiv({ cls: "fastviz-stage" });
    const staticLayer = stage.createDiv({ cls: "fastviz-static" });
    const readoutBar = host.createDiv({ cls: "fastviz-readout-bar" });
    const view = new Plot2DView({
      model,
      stage,
      staticLayer,
      readoutBar,
      scheduler: env.services.scheduler,
      clipId: `clip-${snippet.id}`,
      diagnostics: env.diagnostics,
      theme: env.services.theme,
      defaultStyle: () => env.services.settings().defaultPlotStyle,
    });
    const svgs = (host as unknown as MockElement).findAll((el) => el.tagName === "svg");
    expect(svgs.length, snippet.id).toBeGreaterThan(0);
    view.dispose();
    expect(env.diagnostics.snapshot().listeners, snippet.id).toBe(0);
    return;
  }

  if (snippet.language === "plot3d") {
    const compiled = parsePlot3D(snippet.body, parseTestYaml);
    const paramValues = compiled.spec.params.map((p) => p.value);
    const surfaces = samplePlot3D(compiled, paramValues, compiled.spec.resolution);
    expect(surfaces.length, snippet.id).toBeGreaterThan(0);
    return;
  }

  const defaultTemplateId = templateLangMap[snippet.language];
  expect(defaultTemplateId, snippet.id).toBeDefined();
  const parsed = parseTemplateSource(snippet.body, parseTestYaml, defaultTemplateId);
  const inst = await loadTemplateFromContext(parsed.templateId, {
    rawSource: parsed.rawSource,
    bodySource: parsed.bodySource,
    directive: parsed.directive,
    parsedYaml: parsed.parsedYaml,
    defaultTemplateId,
    io: { readText: async () => "", services: env.services },
  });

  const { host } = createFullSvgMockDom();
  inst.mount(host);
  const svgs = (host as unknown as MockElement).findAll((el) => el.tagName === "svg");
  expect(svgs.length, snippet.id).toBeGreaterThan(0);
  inst.dispose();
  expect(env.diagnostics.snapshot().listeners, snippet.id).toBe(0);
  expect(env.diagnostics.snapshot().timers, snippet.id).toBe(0);
}
