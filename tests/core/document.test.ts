import { describe, expect, it } from "vitest";
import { createRealYamlHelpers } from "../../fixtures/s0/yamlHelper";
import {
  FASTVIZ_SCHEMA_VERSION,
  fastVizDocumentToYamlObject,
  packFastVizDocument,
  parseFastVizDocument,
  serializeFastVizDocument,
  unpackFastVizDocument,
  type FastVizDocument,
} from "../../src/core/config/document";
import { parsePlot2D } from "../../src/core/config/plot2dConfig";
import { parsePlot3D } from "../../src/core/config/plot3dConfig";
import {
  FASTVIZ_DOCUMENT_TYPES,
  getFastVizTypeDescriptor,
  resolveFastVizTypeFromLanguage,
} from "../../src/core/config/templateCatalog";
import { FastVizError } from "../../src/core/errors";
import { parseSandboxConfig } from "../../src/sandbox/sandboxConfig";
import { parseTemplateSource } from "../../src/templates";
import { parseDsSpec } from "../../src/templates/ds/parser";
import { parseMatrixSpec } from "../../src/templates/matrix/schema";
import { parseMemSpec } from "../../src/templates/mem/parser";
import { validatePipelineParams } from "../../src/templates/pipeline";
import { parseTreeSpec } from "../../src/templates/tree/parser";
import { parseVennSource } from "../../src/templates/venn/parser";
import { createMockServices } from "../sandbox/domStub";

const ALL_NINE_DOCUMENTS: readonly FastVizDocument[] = [
  {
    schemaVersion: 1,
    type: "plot",
    title: "2D 正弦曲线",
    style: "fresh",
    height: 360,
    tags: ["math", "calculus"],
    spec: {
      x: [-3.14, 3.14],
      yRange: [-1.5, 1.5],
      y: [{ expr: "sin(a * x)", label: "sin(ax)" }],
      params: { a: [0.5, 4, 1.5] },
    },
  },
  {
    schemaVersion: 1,
    type: "plot3d",
    title: "3D 波包",
    style: "ocean",
    height: 440,
    tags: ["physics"],
    spec: {
      finish: "glass",
      contours: true,
      z: "exp(-0.2 * (x^2 + y^2)) * cos(x) * cos(y)",
      x: [-3, 3],
      y: [-3, 3],
    },
  },
  {
    schemaVersion: 1,
    type: "venn",
    title: "SQL JOIN",
    style: "sunset",
    height: 340,
    spec: {
      layout: "venn",
      sets: [
        { id: "A", label: "Orders", size: 120 },
        { id: "B", label: "Customers", size: 90 },
      ],
      intersections: { "A & B": 45 },
      highlight: "A & B",
    },
  },
  {
    schemaVersion: 1,
    type: "tree",
    title: "红黑树",
    style: "academic",
    height: 340,
    spec: {
      kind: "rbtree",
      nodes: ["13:B", "8:R", "17:R", "1:B", "11:B", "15:B", "25:B"],
    },
  },
  {
    schemaVersion: 1,
    type: "ds",
    title: "FSM 模拟器",
    style: "fresh",
    height: 300,
    spec: {
      type: "fsm",
      states: ["q0", "q1", "q2"],
      start: "q0",
      accept: ["q2"],
      transitions: [["q0", "q1", "a"], ["q1", "q2", "b"]],
      input: "ab",
    },
  },
  {
    schemaVersion: 1,
    type: "mem",
    title: "FP32 位域",
    style: "ocean",
    height: 280,
    spec: {
      mode: "bitfield",
      preset: "ieee754-fp32",
      floatValue: 3.14,
    },
  },
  {
    schemaVersion: 1,
    type: "matrix",
    title: "2D 变换",
    style: "fresh",
    height: 360,
    spec: {
      mode: "transform",
      matrix: [[2, 1], [1, 2]],
      vectors: [{ x: 1, y: 0.5, label: "v" }],
      initialT: 1,
    },
  },
  {
    schemaVersion: 1,
    type: "pipeline",
    height: 520,
    tags: ["systems"],
    spec: {
      data: "FastViz/pipeline-1f1b.json",
    },
  },
  {
    schemaVersion: 1,
    type: "html",
    title: "内联交互演示",
    style: "monochrome",
    height: "auto",
    spec: {
      network: "none",
      html: "<div>Hello FastViz</div>",
      ui: false,
    },
  },
];

describe(".fastviz document protocol (src/core/config/document.ts)", () => {
  it("covers all 9 document types with lossless YAML round-trip and real parser unpacking", async () => {
    const { parseYaml, stringifyYaml } = await createRealYamlHelpers();
    const env = createMockServices();
    const io = { readText: async () => "", services: env.services };

    expect(ALL_NINE_DOCUMENTS.map((d) => d.type)).toEqual([...FASTVIZ_DOCUMENT_TYPES]);

    for (const doc of ALL_NINE_DOCUMENTS) {
      const yamlText = serializeFastVizDocument(doc, stringifyYaml);
      const parsed = parseFastVizDocument(yamlText, parseYaml);
      expect(parsed, doc.type).toEqual(doc);

      const reSerialized = serializeFastVizDocument(parsed, stringifyYaml);
      expect(reSerialized, doc.type).toBe(yamlText);

      // Verify deterministic top-level key order
      const yamlObj = fastVizDocumentToYamlObject(parsed);
      expect(Object.keys(yamlObj)[0]).toBe("schemaVersion");
      expect(Object.keys(yamlObj)[1]).toBe("type");
      expect(Object.keys(yamlObj).at(-1)).toBe("spec");

      // Unpack and validate against the real parser for each of the 9 types
      const unpacked = unpackFastVizDocument(parsed, stringifyYaml);
      if (doc.type === "plot") {
        expect(unpacked.kind).toBe("plot");
        const compiled = parsePlot2D(unpacked.source, parseYaml);
        expect(compiled.spec.title).toBe(doc.title);
        expect(compiled.spec.style).toBe(doc.style);
        expect(compiled.spec.height).toBe(doc.height);
      } else if (doc.type === "plot3d") {
        expect(unpacked.kind).toBe("plot3d");
        const compiled = parsePlot3D(unpacked.source, parseYaml);
        expect(compiled.spec.title).toBe(doc.title);
        expect(compiled.spec.style).toBe(doc.style);
        expect(compiled.spec.height).toBe(doc.height);
      } else if (doc.type === "html") {
        expect(unpacked.kind).toBe("html");
        const cfg = parseSandboxConfig(unpacked.source, parseYaml, "none");
        expect(cfg.title).toBe(doc.title);
        expect(cfg.style).toBe(doc.style);
        expect(cfg.autoHeight).toBe(true);
        expect(cfg.html).toContain("Hello FastViz");
      } else {
        expect(unpacked.kind).toBe("template");
        if (unpacked.kind !== "template") continue;
        const parsedTpl = parseTemplateSource(unpacked.source, parseYaml, unpacked.templateId);
        const ctx = {
          rawSource: parsedTpl.rawSource,
          bodySource: parsedTpl.bodySource,
          directive: parsedTpl.directive,
          parsedYaml: parsedTpl.parsedYaml,
          defaultTemplateId: unpacked.templateId,
          io,
        };
        if (doc.type === "venn") expect(parseVennSource(ctx).title).toBe(doc.title);
        if (doc.type === "tree") expect(parseTreeSpec(ctx).title).toBe(doc.title);
        if (doc.type === "ds") expect(parseDsSpec(ctx).title).toBe(doc.title);
        if (doc.type === "mem") expect(parseMemSpec(ctx).title).toBe(doc.title);
        if (doc.type === "matrix") expect(parseMatrixSpec(ctx).title).toBe(doc.title);
        if (doc.type === "pipeline") {
          expect(unpacked.yamlObject).not.toHaveProperty("title");
          expect(unpacked.yamlObject).not.toHaveProperty("style");
          expect(unpacked.yamlObject.template).toBe("pipeline-schedule");
          expect(validatePipelineParams(unpacked.yamlObject).height).toBe(520);
        }
      }
    }
  });

  it("hoists title/style/height with top-level precedence and strips template key on pack", async () => {
    const { parseYaml, stringifyYaml } = await createRealYamlHelpers();

    const raw = [
      "%% Obsidian comment ignored without breaking line numbers",
      "schemaVersion: 1",
      "type: plot",
      "title: Top Title",
      "spec:",
      "  title: Nested Title",
      "  style: ocean",
      "  height: 360",
      "  y: sin(x)",
    ].join("\n");

    const parsed = parseFastVizDocument(raw, parseYaml);
    expect(parsed.title).toBe("Top Title");
    expect(parsed.style).toBe("ocean");
    expect(parsed.height).toBe(360);
    expect(parsed.spec).toEqual({ y: "sin(x)" });

    const packed = packFastVizDocument({
      type: "pipeline",
      title: "Ignored on unpack",
      style: "sunset",
      spec: {
        template: "pipeline-schedule",
        data: "FastViz/demo.json",
        height: 480,
      },
    });
    expect(packed.schemaVersion).toBe(FASTVIZ_SCHEMA_VERSION);
    expect(packed.height).toBe(480);
    expect(packed.spec).toEqual({ data: "FastViz/demo.json" });

    const unpacked = unpackFastVizDocument(packed, stringifyYaml);
    expect(unpacked.kind).toBe("template");
    expect(unpacked.yamlObject).toEqual({
      template: "pipeline-schedule",
      data: "FastViz/demo.json",
      height: 480,
    });
  });

  it("normalizes tags and rejects invalid envelopes, auto height on non-html, and prototype pollution", async () => {
    const { parseYaml } = await createRealYamlHelpers();

    const tagged = parseFastVizDocument([
      "schemaVersion: 1",
      "type: plot",
      "tags: [\" math \", \"physics\", \"math\", \"\"]",
      "spec:",
      "  y: x",
    ].join("\n"), parseYaml);
    expect(tagged.tags).toEqual(["math", "physics"]);

    const expectCode = (raw: string, code: string) => {
      try {
        parseFastVizDocument(raw, parseYaml);
        expect.fail(`Expected FastVizError(${code}) for:\n${raw}`);
      } catch (err) {
        expect(err).toBeInstanceOf(FastVizError);
        expect((err as FastVizError).code).toBe(code);
      }
    };

    expectCode("schemaVersion: 1\ntype: plot\nextraKey: 1\nspec:\n  y: x", "CONFIG_UNKNOWN_KEY");
    expectCode("schemaVersion: 2\ntype: plot\nspec:\n  y: x", "CONFIG_INVALID");
    expectCode("schemaVersion: 1\ntype: unknown\nspec:\n  y: x", "CONFIG_INVALID");
    expectCode("schemaVersion: 1\ntype: plot\nspec: sin(x)", "CONFIG_INVALID");
    expectCode("schemaVersion: 1\ntype: plot\nspec: [sin(x)]", "CONFIG_INVALID");
    expectCode("schemaVersion: 1\ntype: plot\nheight: auto\nspec:\n  y: x", "CONFIG_INVALID");
    expectCode("schemaVersion: 1\ntype: plot\nheight: 50\nspec:\n  y: x", "CONFIG_LIMIT");
    expectCode("schemaVersion: 1\ntype: plot\nspec:\n  \"__proto__\":\n    polluted: true", "CONFIG_INVALID");

    // Verify helper resolution functions
    expect(getFastVizTypeDescriptor("html").envelopeCapabilities.supportsAutoHeight).toBe(true);
    expect(getFastVizTypeDescriptor("pipeline").envelopeCapabilities.supportsTitle).toBe(false);
    expect(resolveFastVizTypeFromLanguage("plot")).toBe("plot");
    expect(resolveFastVizTypeFromLanguage("fv-tree")).toBe("tree");
    expect(resolveFastVizTypeFromLanguage("fastviz", "@pipeline")).toBe("pipeline");
    expect(resolveFastVizTypeFromLanguage("fastviz-html")).toBe("html");
  });
});
