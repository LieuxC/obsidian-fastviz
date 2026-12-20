import { describe, expect, it, vi } from "vitest";
import { createRealYamlHelpers } from "../../fixtures/s0/yamlHelper";
import { FastVizError } from "../../src/core/errors";
import { replacePlotBlock } from "../../src/core/config/replacePlot3DBlock";
import { renderErrorCard } from "../../src/render/ui/errorCard";
import {
  extractDirective,
  loadTemplateFromContext,
  parseTemplateSource,
  registerTemplateFactory,
  type TemplateFactory,
} from "../../src/templates";
import { createStepPlayer } from "../../src/templates/shared/stepPlayer";
import { createTemplateFrame } from "../../src/templates/shared/templateFrame";
import { createMockDom, createMockServices, type MockElement } from "../sandbox/domStub";

vi.mock("obsidian", () => ({
  MarkdownRenderChild: class {
    constructor(public containerEl: HTMLElement) {}
    onload() {}
    onunload() {}
  },
  Notice: class {},
  TFile: class {},
  parseYaml: vi.fn((text: string) => {
    // Minimal YAML mock for tests
    if (text.trim().startsWith("[")) return JSON.parse(text);
    const out: Record<string, unknown> = {};
    for (const line of text.split("\n")) {
      const m = /^([a-zA-Z0-9_-]+):\s*(.+)$/.exec(line.trim());
      if (m) out[m[1]!] = m[2]!.trim();
    }
    return Object.keys(out).length > 0 ? out : null;
  }),
}));

import { registerProcessors, TEMPLATE_BLOCK_ALIASES } from "../../obsidian/processors";

describe("unified template host, @directives, fv-* aliases, templateFrame & stepPlayer", () => {
  const simpleYaml = (text: string): unknown => {
    const trimmed = text.trim();
    if (trimmed.startsWith("[")) return JSON.parse(trimmed);
    const out: Record<string, unknown> = {};
    for (const line of trimmed.split("\n")) {
      const m = /^([a-zA-Z0-9_-]+):\s*(.+)$/.exec(line.trim());
      if (m) out[m[1]!] = m[2]!.trim();
    }
    if (Object.keys(out).length === 0) throw new Error("not yaml");
    return out;
  };

  it("extracts @directive lines and resolves L1/L2 template sources cleanly", () => {
    expect(extractDirective("@tree\n[10, 5, 15]")).toEqual({
      directive: "tree",
      bodySource: "[10, 5, 15]",
    });

    const l1Tree = parseTemplateSource("@tree\n[10, 5, 15]", simpleYaml);
    expect(l1Tree.templateId).toBe("tree");
    expect(l1Tree.directive).toBe("tree");
    expect(l1Tree.parsedYaml).toBeNull();
    expect(l1Tree.bodySource).toBe("[10, 5, 15]");

    const l1FsmAlias = parseTemplateSource("@fsm\n-> q0\nq0 -> q1: a", simpleYaml, "ds");
    expect(l1FsmAlias.templateId).toBe("ds");
    expect(l1FsmAlias.directive).toBe("fsm");
    expect(l1FsmAlias.parsedYaml).toBeNull();

    const defaultVenn = parseTemplateSource("A: [1, 2]\nB: [2, 3]", simpleYaml, "venn");
    expect(defaultVenn.templateId).toBe("venn");
    expect(defaultVenn.directive).toBeNull();
    expect(defaultVenn.parsedYaml).toEqual({ A: "[1, 2]", B: "[2, 3]" });

    const yamlBitfield = parseTemplateSource("template: bitfield\nbits: 32", simpleYaml);
    expect(yamlBitfield.templateId).toBe("mem");
    expect(yamlBitfield.directive).toBe("bitfield");
    expect(yamlBitfield.parsedYaml).toEqual({ template: "bitfield", bits: "32" });

    const legacyPipeline = parseTemplateSource("template: pipeline-schedule\ndata: demo.json", simpleYaml);
    expect(legacyPipeline.templateId).toBe("pipeline-schedule");
    expect(legacyPipeline.parsedYaml).toEqual({ template: "pipeline-schedule", data: "demo.json" });

    expect(() => parseTemplateSource("[1, 2, 3]", simpleYaml)).toThrow(/fastviz/);
  });

  it("registers all 5 fv-* block aliases alongside core processors", () => {
    const registered: string[] = [];
    const fakePlugin = {
      app: {},
      registerMarkdownCodeBlockProcessor: (lang: string) => {
        registered.push(lang);
      },
    } as unknown as import("obsidian").Plugin;
    const env = createMockServices();
    registerProcessors(fakePlugin, env.services);

    expect(registered).toContain("plot");
    expect(registered).toContain("plot3d");
    expect(registered).toContain("fastviz-html");
    expect(registered).toContain("fastviz");
    for (const alias of TEMPLATE_BLOCK_ALIASES) {
      expect(registered).toContain(alias.language);
    }
  });

  it("supports replacePlotBlock for fastviz and all fv-* languages", () => {
    for (const lang of ["fastviz", "fv-venn", "fv-tree", "fv-ds", "fv-mem", "fv-matrix"] as const) {
      const doc = [`\`\`\`${lang}`, "old: 1", "```"].join("\n");
      const res = replacePlotBlock(doc, { lineStart: 0, lineEnd: 2 }, "old: 1", "new: 2", lang);
      expect(res.matched).toBe(true);
      expect(res.content).toBe([`\`\`\`${lang}`, "new: 2", "```"].join("\n"));
    }
  });

  it("loads unified context TemplateFactory and rejects unregistered template cleanly", async () => {
    const env = createMockServices();
    const factory: TemplateFactory = {
      id: "unit-test-tpl",
      async loadContext(ctx) {
        return {
          mount(host) {
            host.createDiv({ text: `${ctx.directive ?? "none"}:${ctx.bodySource}` });
          },
          dispose() {},
        };
      },
    };
    const unregister = registerTemplateFactory(factory);
    try {
      const inst = await loadTemplateFromContext("unit-test-tpl", {
        rawSource: "@unit-test-tpl\nhello",
        bodySource: "hello",
        directive: "unit-test-tpl",
        parsedYaml: null,
        io: { readText: async () => "", services: env.services },
      });
      const { host } = createMockDom();
      inst.mount(host);
      expect((host as unknown as MockElement).children[0]?.textContent).toBe("unit-test-tpl:hello");
      inst.dispose();
    } finally {
      unregister();
    }

    await expect(loadTemplateFromContext("nonexistent-tpl", {
      rawSource: "",
      bodySource: "",
      directive: null,
      parsedYaml: null,
      io: { readText: async () => "", services: env.services },
    })).rejects.toThrow(/未知模板/);
  });

  it("builds templateFrame with toolbar (style, copy, export, reset) and cleans up listeners", () => {
    const env = createMockServices();
    const { host, doc } = createMockDom();
    const extDoc = doc as unknown as Record<string, unknown>;
    extDoc.createElementNS = (_ns: string, tag: string) => doc.createElement(tag);

    const onStyleChange = vi.fn();
    const onCopyPng = vi.fn();
    const onExportPng = vi.fn();
    const onReset = vi.fn();

    const frame = createTemplateFrame(host, {
      kind: "venn",
      title: "Venn Demo",
      ariaLabel: "Venn Diagram",
      height: 300,
      style: "fresh",
      onStyleChange,
      onCopyPng,
      onExportPng,
      onReset,
      diagnostics: env.diagnostics,
    });

    expect(frame.root.dataset.plotStyle).toBe("fresh");
    frame.setStyle("ocean");
    expect(frame.root.dataset.plotStyle).toBe("ocean");
    frame.setReadouts([{ label: "|A ∩ B|", value: 3, formatted: "3" }]);
    expect(frame.readoutBar.hidden).toBe(false);

    const hostMock = host as unknown as MockElement;
    const copyBtn = hostMock.findAll((el) => el.getAttribute("aria-label")?.includes("剪贴板") ?? false)[0];
    expect(copyBtn).toBeDefined();
    copyBtn?.dispatchEvent({ type: "click" } as unknown as Event);
    expect(onCopyPng).toHaveBeenCalledTimes(1);

    frame.dispose();
    expect(env.diagnostics.snapshot().listeners).toBe(0);
  });

  it("drives stepPlayer playback, speed, keyboard navigation, and off-screen auto-pause", () => {
    vi.useFakeTimers();
    try {
      const env = createMockServices();
      const { host } = createMockDom();
      const visited: number[] = [];

      const player = createStepPlayer(host, {
        steps: [
          { title: "Step A", caption: "First" },
          { title: "Step B", caption: "Second" },
          { title: "Step C", caption: "Third" },
        ],
        stepIntervalMs: 400,
        observeElement: host,
        visibility: env.services.visibility,
        diagnostics: env.diagnostics,
        onStepChange: (idx) => visited.push(idx),
      });

      expect(player.getIndex()).toBe(0);
      player.next();
      expect(player.getIndex()).toBe(1);
      expect(visited).toEqual([1]);

      player.play();
      expect(player.isPlaying()).toBe(true);
      // Scrolling off-screen auto-pauses
      env.setVisible(host, false);
      expect(player.isPlaying()).toBe(false);

      // Resume at 2x speed (200ms) -> advances from 1 to 2 and auto-pauses at end
      player.setSpeed(2);
      player.play();
      vi.advanceTimersByTime(210);
      expect(player.getIndex()).toBe(2);
      expect(player.isPlaying()).toBe(false);

      player.dispose();
      expect(env.diagnostics.snapshot().listeners).toBe(0);
      expect(env.diagnostics.snapshot().timers).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("mounts all 5 built-in fv-* template aliases and @directives / template: YAML end-to-end", async () => {
    const createSvgDom = () => {
      const { doc, host } = createMockDom();
      const enhance = (el: MockElement): MockElement => {
        const origSetAttr = el.setAttribute.bind(el);
        el.setAttribute = (name: string, value: string) => {
          origSetAttr(name, value);
          if (name === "class") el.className = value;
        };
        (el as unknown as Record<string, unknown>).getBoundingClientRect = () => ({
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
      return { host };
    };

    const parseCaseYaml = (text: string): unknown => {
      const trimmed = text.trim();
      if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
        return JSON.parse(trimmed);
      }
      const out: Record<string, unknown> = {};
      for (const line of trimmed.split("\n")) {
        const m = /^([a-zA-Z0-9_-]+):\s*(.+)$/.exec(line.trim());
        if (!m) continue;
        const rawVal = m[2]!.trim();
        if (rawVal.startsWith("[") || rawVal.startsWith("{")) {
          try {
            out[m[1]!] = JSON.parse(rawVal);
            continue;
          } catch {
            // fall through to raw string
          }
        }
        if (/^-?\d+(\.\d+)?$/.test(rawVal)) {
          out[m[1]!] = Number(rawVal);
        } else if (rawVal === "true" || rawVal === "false") {
          out[m[1]!] = rawVal === "true";
        } else {
          out[m[1]!] = rawVal.replace(/^["']|["']$/g, "");
        }
      }
      if (Object.keys(out).length === 0) throw new Error("not yaml");
      return out;
    };

    const cases: Array<{
      name: string;
      source: string;
      defaultTemplateId?: string;
      expectedTemplateId: string;
      expectedSvgClass: string;
    }> = [
      {
        name: "fv-venn L1",
        source: "A: [1, 2, 3]\nB: [2, 3, 4]",
        defaultTemplateId: "venn",
        expectedTemplateId: "venn",
        expectedSvgClass: "fastviz-venn-svg",
      },
      {
        name: "fv-tree L1",
        source: "[10, 5, 15, 3, 7]",
        defaultTemplateId: "tree",
        expectedTemplateId: "tree",
        expectedSvgClass: "fv-tree-svg",
      },
      {
        name: "fv-ds L1",
        source: "1 -> 2 -> 3 -> null",
        defaultTemplateId: "ds",
        expectedTemplateId: "ds",
        expectedSvgClass: "fv-ds-svg",
      },
      {
        name: "fv-mem L1",
        source: "sign: 1\nexp: 8\nmantissa: 23",
        defaultTemplateId: "mem",
        expectedTemplateId: "mem",
        expectedSvgClass: "fv-mem-svg",
      },
      {
        name: "fv-matrix L1",
        source: "1 2\n3 4",
        defaultTemplateId: "matrix",
        expectedTemplateId: "matrix",
        expectedSvgClass: "fv-matrix-svg",
      },
      {
        name: "fastviz @euler",
        source: "@euler\nA: [1, 2, 3, 4]\nB: [3, 4]",
        expectedTemplateId: "venn",
        expectedSvgClass: "fastviz-venn-svg",
      },
      {
        name: "fastviz @rbtree",
        source: "@rbtree\n[10:B, 5:R, 15:R, 3:B, 7:B]",
        expectedTemplateId: "tree",
        expectedSvgClass: "fv-tree-svg",
      },
      {
        name: "fastviz @fsm",
        source: "@fsm\n-> q0\n((q1))\nq0 -> q1: a",
        expectedTemplateId: "ds",
        expectedSvgClass: "fv-ds-svg",
      },
      {
        name: "fastviz @bitfield",
        source: "@bitfield\npreset: ieee754-fp32\nfloatValue: 3.14",
        expectedTemplateId: "mem",
        expectedSvgClass: "fv-mem-svg",
      },
      {
        name: "fastviz @transform",
        source: "@transform\nmatrix: [[2, 1], [1, 2]]",
        expectedTemplateId: "matrix",
        expectedSvgClass: "fv-transform-svg",
      },
      {
        name: "fastviz template: struct",
        source: "template: struct\narch: x64\nfields: [\"char a\", \"int b\", \"double c\"]",
        expectedTemplateId: "mem",
        expectedSvgClass: "fv-mem-svg",
      },
      {
        name: "fastviz template: venn",
        source: "template: venn\nsets: [{\"id\":\"A\",\"size\":10},{\"id\":\"B\",\"size\":12}]",
        expectedTemplateId: "venn",
        expectedSvgClass: "fastviz-venn-svg",
      },
    ];

    for (const tc of cases) {
      const env = createMockServices();
      const parsed = parseTemplateSource(tc.source, parseCaseYaml, tc.defaultTemplateId);
      expect(parsed.templateId, tc.name).toBe(tc.expectedTemplateId);

      const inst = await loadTemplateFromContext(parsed.templateId, {
        rawSource: parsed.rawSource,
        bodySource: parsed.bodySource,
        directive: parsed.directive,
        parsedYaml: parsed.parsedYaml,
        defaultTemplateId: tc.defaultTemplateId,
        io: { readText: async () => "", services: env.services },
      });

      const { host } = createSvgDom();
      inst.mount(host);
      const mockHost = host as unknown as MockElement;
      const svgs = mockHost.findAll((el) => el.tagName === "svg" && el.classList.contains(tc.expectedSvgClass));
      expect(svgs.length, tc.name).toBe(1);

      inst.dispose();
      expect(env.diagnostics.snapshot().listeners, tc.name).toBe(0);
      expect(env.diagnostics.snapshot().timers, tc.name).toBe(0);
    }
  });

  it("S2.1a: normalizes synonym aliases and reports conflicts between @directive and template field", async () => {
    const { parseYaml } = await createRealYamlHelpers();

    // Synonym aliases should normalize without error
    const hashAlias = parseTemplateSource("@hash\ntemplate: hash-table\nsize: 4\nbuckets: [[1]]", parseYaml);
    expect(hashAlias.templateId).toBe("ds");
    expect(hashAlias.directive).toBe("hash");

    const listAlias = parseTemplateSource("@list\ntemplate: linked-list\nvalues: [1, 2]", parseYaml);
    expect(listAlias.templateId).toBe("ds");

    const parentAlias = parseTemplateSource("@graph\ntemplate: ds\nedges: [[A, B, foo]]", parseYaml);
    expect(parentAlias.templateId).toBe("ds");
    expect(parentAlias.directive).toBe("graph");

    const pipelineAlias = parseTemplateSource("@pipeline\ntemplate: pipeline-schedule\ndata: demo.json", parseYaml);
    expect(pipelineAlias.templateId).toBe("pipeline-schedule");

    // Different top-level templates must throw mentioning both sources
    expect(() => parseTemplateSource("@graph\ntemplate: venn\nA: [1, 2]", parseYaml))
      .toThrow(/@graph.*template:\s*venn/);

    // Different ds subtypes must throw mentioning both sources
    expect(() => parseTemplateSource("@graph\ntemplate: fsm\nstates: [q0]", parseYaml))
      .toThrow(/@graph.*template:\s*fsm/);
  });

  it("S2.1b: maps template YAML errors after comments, blanks, @directive, and CRLF to exact original line", async () => {
    const { parseYaml } = await createRealYamlHelpers();

    const brokenGraphYaml = [
      "",
      "# leading comment",
      "%% obsidian note",
      "@graph",
      "",
      "edges: [",
    ].join("\r\n");

    let caught: FastVizError | null = null;
    try {
      parseTemplateSource(brokenGraphYaml, parseYaml, "ds");
    } catch (e) {
      caught = e as FastVizError;
    }
    expect(caught).toBeInstanceOf(FastVizError);
    expect(caught?.code).toBe("CONFIG_INVALID");
    expect(caught?.detail?.line).toBe(6);
    expect(caught?.detail?.column).toBeUndefined();

    const { host } = createMockDom();
    renderErrorCard(host, caught!, brokenGraphYaml);
    const mockHost = host as unknown as MockElement;
    const loc = mockHost.findAll((el) => el.classList.contains("fastviz-error-location"))[0];
    expect(loc?.textContent).toContain("6");
    const pre = mockHost.findAll((el) => el.tagName === "pre")[0];
    expect(pre?.textContent).toBe(brokenGraphYaml);

    // Valid shorthand preceded by comments and CRLF still parses cleanly
    const validAfterComments = [
      "# header",
      "",
      "@graph",
      "A -> B: foo",
      "B -> C: bar",
    ].join("\r\n");
    const parsedValid = parseTemplateSource(validAfterComments, parseYaml, "ds");
    expect(parsedValid.templateId).toBe("ds");
    expect(parsedValid.directive).toBe("graph");
    expect(parsedValid.parsedYaml).toBeNull();
  });
});
