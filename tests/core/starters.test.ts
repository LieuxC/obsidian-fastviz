import { beforeAll, describe, expect, it } from "vitest";
import { createRealYamlHelpers } from "../../fixtures/s0/yamlHelper";
import {
  packFastVizDocument,
  parseFastVizDocument,
  serializeFastVizDocument,
  unpackFastVizDocument,
  type FastVizDocument,
} from "../../src/core/config/document";
import { parsePlot2D } from "../../src/core/config/plot2dConfig";
import { parsePlot3D } from "../../src/core/config/plot3dConfig";
import {
  FASTVIZ_CATEGORY_STARTERS,
  HTML_CDN_STARTERS,
  getFastVizCategoryStarter,
  switchSubtypeSpec,
} from "../../src/core/config/starters";
import { FASTVIZ_DOCUMENT_TYPES, type FastVizDocumentType } from "../../src/core/config/templateCatalog";
import { parseSandboxConfig } from "../../src/sandbox/sandboxConfig";
import { parseTemplateSource } from "../../src/templates";
import { parseDsSpec } from "../../src/templates/ds/parser";
import { parseMatrixSpec } from "../../src/templates/matrix/schema";
import { parseMemSpec } from "../../src/templates/mem/parser";
import { validatePipelineParams } from "../../src/templates/pipeline";
import { parseTreeSpec } from "../../src/templates/tree/parser";
import { parseVennSource } from "../../src/templates/venn/parser";
import { createMockServices } from "../sandbox/domStub";

let parseYaml: (text: string) => unknown;
let stringifyYaml: (value: unknown) => string;

beforeAll(async () => {
  const helpers = await createRealYamlHelpers();
  parseYaml = helpers.parseYaml;
  stringifyYaml = helpers.stringifyYaml;
});

function assertDocumentParsesCleanly(doc: FastVizDocument): void {
  const yaml = serializeFastVizDocument(doc, stringifyYaml);
  const reparsed = parseFastVizDocument(yaml, parseYaml);
  expect(reparsed.type).toBe(doc.type);
  expect(reparsed.schemaVersion).toBe(1);

  const unpacked = unpackFastVizDocument(reparsed, stringifyYaml);
  const env = createMockServices();
  const io = { readText: async () => "", services: env.services };

  if (doc.type === "plot") {
    expect(unpacked.kind).toBe("plot");
    expect(parsePlot2D(unpacked.source, parseYaml).curves.length).toBeGreaterThan(0);
  } else if (doc.type === "plot3d") {
    expect(unpacked.kind).toBe("plot3d");
    expect(parsePlot3D(unpacked.source, parseYaml).spec.surfaces.length).toBeGreaterThan(0);
  } else if (doc.type === "html") {
    expect(unpacked.kind).toBe("html");
    const cfg = parseSandboxConfig(unpacked.source, parseYaml, "none");
    expect(cfg.html !== null || cfg.src !== null).toBe(true);
    expect(cfg.html !== null && cfg.src !== null).toBe(false);
  } else {
    expect(unpacked.kind).toBe("template");
    if (unpacked.kind !== "template") return;
    const parsedTpl = parseTemplateSource(unpacked.source, parseYaml, unpacked.templateId);
    const ctx = {
      rawSource: parsedTpl.rawSource,
      bodySource: parsedTpl.bodySource,
      directive: parsedTpl.directive,
      parsedYaml: parsedTpl.parsedYaml,
      defaultTemplateId: unpacked.templateId,
      io,
    };
    if (doc.type === "venn") expect(parseVennSource(ctx).sets.length).toBeGreaterThan(0);
    if (doc.type === "tree") expect(parseTreeSpec(ctx).root).toBeDefined();
    if (doc.type === "ds") expect(parseDsSpec(ctx).type).toBeTruthy();
    if (doc.type === "mem") expect(parseMemSpec(ctx).mode).toBeTruthy();
    if (doc.type === "matrix") expect(parseMatrixSpec(ctx).mode).toBeTruthy();
    if (doc.type === "pipeline") {
      const validated = validatePipelineParams(unpacked.yamlObject);
      expect(validated.height).toBeGreaterThanOrEqual(120);
    }
  }
}

describe("FASTVIZ_CATEGORY_STARTERS", () => {
  it("covers all 9 FastViz document types without duplicates", () => {
    const types = FASTVIZ_CATEGORY_STARTERS.map((s) => s.type);
    expect(types).toHaveLength(FASTVIZ_DOCUMENT_TYPES.length);
    expect(new Set(types)).toEqual(new Set(FASTVIZ_DOCUMENT_TYPES));
    for (const type of FASTVIZ_DOCUMENT_TYPES) {
      expect(getFastVizCategoryStarter(type).type).toBe(type);
    }
  });

  it("round-trips and parses cleanly through every real downstream parser in both zh and en", () => {
    for (const starter of FASTVIZ_CATEGORY_STARTERS) {
      for (const locale of ["zh", "en"] as const) {
        assertDocumentParsesCleanly(starter.createDocument(locale));
      }
    }
  });

  it("switches every supported subtype cleanly without schema errors", () => {
    const cases: ReadonlyArray<readonly [FastVizDocumentType, readonly string[]]> = [
      ["plot", ["function", "polar", "implicit", "parametric"]],
      ["plot3d", ["explicit", "implicit", "parametric"]],
      ["ds", ["array", "linked-list", "stack", "queue", "deque", "hash-table", "graph", "fsm"]],
      ["mem", ["bitfield", "struct", "memory"]],
      ["matrix", ["matrix", "transform"]],
      ["tree", ["bst", "avl", "rbtree", "heap", "trie", "segment", "btree", "bplustree"]],
      ["pipeline", ["inline", "file"]],
      ["html", ["inline", "file"]],
    ];

    for (const [docType, subtypes] of cases) {
      let current = getFastVizCategoryStarter(docType).createDocument("zh");
      for (const subtype of subtypes) {
        const nextSpec = switchSubtypeSpec(docType, subtype, current.spec, "zh");
        current = packFastVizDocument({
          type: docType,
          height: current.height,
          spec: nextSpec,
        });
        assertDocumentParsesCleanly(current);
      }
    }
  });

  it("provides valid HTML CDN starter templates", () => {
    expect(HTML_CDN_STARTERS.length).toBeGreaterThanOrEqual(5);
    for (const starter of HTML_CDN_STARTERS) {
      const doc = packFastVizDocument({
        type: "html",
        height: 300,
        spec: { html: starter.html("zh"), network: starter.network },
      });
      assertDocumentParsesCleanly(doc);
    }
  });
});
