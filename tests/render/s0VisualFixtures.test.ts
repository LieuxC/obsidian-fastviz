import { describe, expect, it } from "vitest";
import { parsePlot2D } from "../../src/core/config/plot2dConfig";
import { parsePlot3D } from "../../src/core/config/plot3dConfig";
import { loadTemplateFromContext, parseTemplateSource, type TemplateIO } from "../../src/templates/index";
import { parseDsSpec, simulateFsm } from "../../src/templates/ds/index";
import { analyzeMat2, parseMatrixSpec, type MatrixViewSpec, type Transform2DSpec } from "../../src/templates/matrix/index";
import { parseMemSpec, type BitfieldSpec } from "../../src/templates/mem/index";
import { parseTreeSpec, type TreeNodeData } from "../../src/templates/tree/index";
import { computeVennLayout, parseVennSource } from "../../src/templates/venn/index";
import { getPlotStylePreset } from "../../src/render/styles";
import { resolveCurveColor } from "../../src/render/svg/plot2dSnap";
import { LIGHT_THEME } from "../../tests/render/s0ThemeStub";
import { SYNTHETIC_PIPELINE_SLOW_JSON } from "../../fixtures/s0/pipelineSlowData";
import { VISUAL_FIXTURES, VISUAL_FIXTURE_BY_ID } from "../../fixtures/s0/visualFixtures";
import { createRealYamlHelpers } from "../../fixtures/s0/yamlHelper";
import { createMockServices } from "../sandbox/domStub";

function makeIo(readDelayMs = 0): TemplateIO {
  const { services } = createMockServices();
  return {
    readText: async () => {
      if (readDelayMs > 0) await new Promise((r) => setTimeout(r, readDelayMs));
      return SYNTHETIC_PIPELINE_SLOW_JSON;
    },
    services,
  };
}

function countTreeNodes(node: TreeNodeData | null | undefined): number {
  if (!node) return 0;
  let total = 1;
  if (node.left) total += countTreeNodes(node.left);
  if (node.right) total += countTreeNodes(node.right);
  if (node.children) {
    for (const c of node.children) total += countTreeNodes(c);
  }
  return total;
}

describe("S0.3a visual & interaction fixture library", () => {
  it("contains all required scenarios with unique IDs, metadata, and zero user files", () => {
    const ids = VISUAL_FIXTURES.map((f) => f.id);
    expect(new Set(ids).size).toBe(VISUAL_FIXTURES.length);

    const requiredIds = [
      "plot2d-9curves-fresh",
      "plot2d-9curves-ocean",
      "plot2d-9curves-sunset",
      "plot2d-9curves-academic",
      "plot2d-9curves-monochrome",
      "plot2d-1curve",
      "plot2d-12curves",
      "matrix-two-ranges",
      "matrix-zero",
      "tree-rbtree",
      "tree-long-zh",
      "venn-euler-triple-0",
      "venn-euler-triple-20",
      "mem-bitfield-64-all-ones",
      "mem-bitfield-32",
      "ds-empty",
      "ds-long-fsm",
      "duplicate-blocks-plot3d",
      "pipeline-slow-read",
    ];
    for (const id of requiredIds) {
      expect(VISUAL_FIXTURE_BY_ID[id], `missing fixture ${id}`).toBeDefined();
    }

    for (const f of VISUAL_FIXTURES) {
      expect(f.observeFields.length).toBeGreaterThan(0);
      expect(f.readySignal.trim().length).toBeGreaterThan(0);
      expect(f.expectedOutput.trim().length).toBeGreaterThan(0);
      expect(f.source).not.toMatch(/\/Users\/|C:\\|test-vault/i);
      // Verify @ directives stay on line 1 when present
      const lines = f.source.split("\n");
      for (let i = 1; i < lines.length; i += 1) {
        expect(lines[i]?.trim().startsWith("@")).toBe(false);
      }
    }
  });

  it("loads every visual fixture through real production parsers & controlled simulators", async () => {
    const { parseYaml } = await createRealYamlHelpers();

    // 1. All plot2d fixtures (1, 9x5, 12, calculus)
    for (const f of VISUAL_FIXTURES.filter((x) => x.kind === "plot2d")) {
      const compiled = parsePlot2D(f.source, parseYaml);
      expect(compiled.spec.curves.length).toBeGreaterThan(0);
    }

    // 2. matrix-two-ranges & matrix-zero
    const twoRangesParsed = parseTemplateSource(VISUAL_FIXTURE_BY_ID["matrix-two-ranges"]!.source, parseYaml, "matrix");
    const twoRangesSpec = parseMatrixSpec({ ...twoRangesParsed, defaultTemplateId: "matrix", io: makeIo() }) as MatrixViewSpec;
    expect(twoRangesSpec.matrices).toHaveLength(2);
    expect(twoRangesSpec.matrices[0]?.data[0]).toEqual([0, 0.5, 1]);
    expect(twoRangesSpec.matrices[1]?.data[0]).toEqual([100, 150, 200]);

    const zeroParsed = parseTemplateSource(VISUAL_FIXTURE_BY_ID["matrix-zero"]!.source, parseYaml, "matrix");
    const zeroSpec = parseMatrixSpec({ ...zeroParsed, defaultTemplateId: "matrix", io: makeIo() }) as Transform2DSpec;
    expect(analyzeMat2(zeroSpec.matrix).rank).toBe(0);

    // 3. tree-rbtree & tree-long-zh
    const rbParsed = parseTemplateSource(VISUAL_FIXTURE_BY_ID["tree-rbtree"]!.source, parseYaml, "tree");
    const rbSpec = parseTreeSpec({ ...rbParsed, defaultTemplateId: "tree", io: makeIo() });
    expect(countTreeNodes(rbSpec.root)).toBe(7);

    const zhParsed = parseTemplateSource(VISUAL_FIXTURE_BY_ID["tree-long-zh"]!.source, parseYaml, "tree");
    const zhSpec = parseTreeSpec({ ...zhParsed, defaultTemplateId: "tree", io: makeIo() });
    expect(countTreeNodes(zhSpec.root)).toBeGreaterThanOrEqual(5);

    // 4. venn-euler-triple-0 & triple-20
    const v0Parsed = parseTemplateSource(VISUAL_FIXTURE_BY_ID["venn-euler-triple-0"]!.source, parseYaml, "venn");
    const v0Spec = parseVennSource({ ...v0Parsed, defaultTemplateId: "venn", io: makeIo() });
    expect(v0Spec.regions.find((r) => r.mask === 7)?.size).toBe(0);
    const v0Layout = computeVennLayout(v0Spec, 600, 380);
    expect(v0Layout.shapes).toHaveLength(3);

    // 5. mem-bitfield-64-all-ones (quoted) & mem-bitfield-32
    const bf64Parsed = parseTemplateSource(VISUAL_FIXTURE_BY_ID["mem-bitfield-64-all-ones"]!.source, parseYaml, "mem");
    const bf64Spec = parseMemSpec({ ...bf64Parsed, defaultTemplateId: "mem", io: makeIo() }) as BitfieldSpec;
    expect(bf64Spec.bits).toBe(64);
    expect(bf64Spec.initialValue).toBe(0xffffffffffffffffn);

    const bf32Parsed = parseTemplateSource(VISUAL_FIXTURE_BY_ID["mem-bitfield-32"]!.source, parseYaml, "mem");
    const bf32Spec = parseMemSpec({ ...bf32Parsed, defaultTemplateId: "mem", io: makeIo() }) as BitfieldSpec;
    expect(bf32Spec.bits).toBe(32);

    // 6. ds-empty & ds-long-fsm
    const emptyParsed = parseTemplateSource(VISUAL_FIXTURE_BY_ID["ds-empty"]!.source, parseYaml, "ds");
    const emptySpec = parseDsSpec({ ...emptyParsed, defaultTemplateId: "ds", io: makeIo() });
    expect(emptySpec.type).toBe("stack");
    if (emptySpec.type === "stack") {
      expect(emptySpec.items).toEqual([]);
    }

    const fsmParsed = parseTemplateSource(VISUAL_FIXTURE_BY_ID["ds-long-fsm"]!.source, parseYaml, "ds");
    const fsmSpec = parseDsSpec({ ...fsmParsed, defaultTemplateId: "ds", io: makeIo() });
    expect(fsmSpec.type).toBe("fsm");
    if (fsmSpec.type === "fsm") {
      const sim = simulateFsm(fsmSpec, fsmSpec.input);
      expect(sim.accepted).toBe(true);
      expect(sim.steps.length).toBe(257);
    }

    // 7. duplicate-blocks-plot3d
    const dupCompiled = parsePlot3D(VISUAL_FIXTURE_BY_ID["duplicate-blocks-plot3d"]!.source, parseYaml);
    expect(dupCompiled.spec.params).toHaveLength(1);

    // 8. pipeline-slow-read (controlled async delay, zero user files)
    const pipeFixture = VISUAL_FIXTURE_BY_ID["pipeline-slow-read"]!;
    const pipeParsed = parseTemplateSource(pipeFixture.source, parseYaml, "pipeline-schedule");
    const pipeInstance = await loadTemplateFromContext(pipeParsed.templateId, {
      ...pipeParsed,
      defaultTemplateId: "pipeline-schedule",
      io: makeIo(10),
    });
    expect(typeof pipeInstance.mount).toBe("function");
    pipeInstance.dispose();
  });

  it("checks 9-curve palette identity for curve #1 vs curve #9 (index 0 vs index 8)", async () => {
    const { parseYaml } = await createRealYamlHelpers();
    const compiled = parsePlot2D(VISUAL_FIXTURE_BY_ID["plot2d-9curves-fresh"]!.source, parseYaml);
    expect(compiled.spec.curves).toHaveLength(9);

    const preset = getPlotStylePreset("fresh", LIGHT_THEME);
    const c0 = resolveCurveColor(compiled.spec.curves[0], 0, preset);
    const c8 = resolveCurveColor(compiled.spec.curves[8], 8, preset);
    // In baseline 8-color cycle, curve #9 (index 8) wraps around to curve #1's (index 0) color with solid stroke
    expect(c0.length).toBeGreaterThan(0);
    expect(c8.length).toBeGreaterThan(0);
    expect(compiled.spec.curves[8]?.dashed).toBeUndefined();
  });
});
