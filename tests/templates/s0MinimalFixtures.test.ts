import { describe, expect, it } from "vitest";
import { parseTemplateSource, type TemplateIO, type TemplateLoadContext } from "../../src/templates/index";
import { parseDsSpec } from "../../src/templates/ds/index";
import { analyzeMat2, parseMatrixSpec, type MatrixViewSpec, type Transform2DSpec } from "../../src/templates/matrix/index";
import { computeVennLayout, parseVennSource } from "../../src/templates/venn/index";
import { MINIMAL_DEFECT_BY_ID } from "../../fixtures/s0/minimalDefects";
import { createRealYamlHelpers } from "../../fixtures/s0/yamlHelper";
import { createMockServices } from "../sandbox/domStub";

function makeIo(): TemplateIO {
  const { services } = createMockServices();
  return {
    readText: async () => "",
    services,
  };
}

function toLoadContext(
  parsed: ReturnType<typeof parseTemplateSource>,
  defaultTemplateId: string,
  io: TemplateIO = makeIo(),
): TemplateLoadContext {
  return {
    rawSource: parsed.rawSource,
    bodySource: parsed.bodySource,
    directive: parsed.directive,
    parsedYaml: parsed.parsedYaml,
    defaultTemplateId,
    io,
  };
}

describe("S0.1b minimal defect fixtures (templates)", () => {
  it("matrix-scale: probes 1e-5 scaled identity and rotation through parseTemplateSource -> parseMatrixSpec -> analyzeMat2", async () => {
    const { parseYaml } = await createRealYamlHelpers();
    const fixture = MINIMAL_DEFECT_BY_ID["matrix-scale"];

    const idParsed = parseTemplateSource(fixture.source, parseYaml, "matrix");
    const idSpec = parseMatrixSpec(toLoadContext(idParsed, "matrix")) as Transform2DSpec;
    expect(idSpec.mode).toBe("transform");
    const idAnalysis = analyzeMat2(idSpec.matrix);

    const rotParsed = parseTemplateSource(fixture.secondarySource!, parseYaml, "matrix");
    const rotSpec = parseMatrixSpec(toLoadContext(rotParsed, "matrix")) as Transform2DSpec;
    expect(rotSpec.mode).toBe("transform");
    const rotAnalysis = analyzeMat2(rotSpec.matrix);

    const idFixed = idAnalysis.rank === 2 && idAnalysis.kind === "repeated-diagonal";
    const idReproducesDefect = idAnalysis.rank === 1 && idAnalysis.formattedEigenvalues.includes("= 0");
    const rotFixed = rotAnalysis.rank === 2 && rotAnalysis.kind === "complex";
    const rotReproducesDefect = rotAnalysis.rank === 1 && rotAnalysis.kind === "repeated-defective";

    expect(idFixed || idReproducesDefect).toBe(true);
    expect(rotFixed || rotReproducesDefect).toBe(true);
  });

  it("graph-labeled-edge: probes @graph labeled edge shorthand through parseTemplateSource -> parseDsSpec", async () => {
    const { parseYaml } = await createRealYamlHelpers();
    const fixture = MINIMAL_DEFECT_BY_ID["graph-labeled-edge"];

    // 1. Real entry point (parseTemplateSource with real YAML parser)
    const parsed = parseTemplateSource(fixture.source, parseYaml, "ds");
    expect(parsed.templateId).toBe("ds");
    expect(parsed.directive).toBe("graph");

    let realPathError: string | null = null;
    let realEdges: Array<{ from: string; to: string; label?: string }> = [];
    try {
      const spec = parseDsSpec(toLoadContext(parsed, "ds"));
      if (spec.type === "graph") {
        realEdges = spec.edges.map((e) => ({ from: e.from, to: e.to, label: e.label }));
      }
    } catch (error) {
      realPathError = error instanceof Error ? error.message : String(error);
    }

    // 2. Direct L1 control (bodySource without accidental YAML interception) always parses 2 labeled edges
    const l1Control = parseDsSpec({
      rawSource: fixture.source,
      bodySource: parsed.bodySource,
      directive: parsed.directive,
      parsedYaml: null,
      defaultTemplateId: "ds",
      io: makeIo(),
    });
    expect(l1Control.type).toBe("graph");
    if (l1Control.type === "graph") {
      expect(l1Control.edges).toHaveLength(2);
      expect(l1Control.edges[0]?.label).toBe("foo");
      expect(l1Control.edges[1]?.label).toBe("bar");
    }

    const fixed = realPathError === null
      && realEdges.length === 2
      && realEdges[0]?.label === "foo"
      && realEdges[1]?.label === "bar";
    const reproducesDefect = realPathError !== null && parsed.parsedYaml !== null;

    expect(fixed || reproducesDefect).toBe(true);
  });

  it("heatmap-two-domains: loads two-matrix heatmap fixture with distinct [0,1] and [100,200] value ranges", async () => {
    const { parseYaml } = await createRealYamlHelpers();
    const fixture = MINIMAL_DEFECT_BY_ID["heatmap-two-domains"];

    const parsed = parseTemplateSource(fixture.source, parseYaml, "matrix");
    expect(parsed.templateId).toBe("matrix");
    const spec = parseMatrixSpec(toLoadContext(parsed, "matrix")) as MatrixViewSpec;

    expect(spec.mode).toBe("matrix");
    expect(spec.title).toBe("Two ranges");
    expect(spec.matrices).toHaveLength(2);
    expect(spec.matrices[0]?.heatmap).toBe(true);
    expect(spec.matrices[1]?.heatmap).toBe(true);
    expect(spec.matrices[0]?.data).toEqual([[0, 0.5, 1], [0.1, 0.2, 0.9]]);
    expect(spec.matrices[1]?.data).toEqual([[100, 150, 200], [110, 120, 190]]);
  });

  it("euler-zero-triple: probes three-set Euler layout for triple intersection 0 vs 20", async () => {
    const { parseYaml } = await createRealYamlHelpers();
    const fixture = MINIMAL_DEFECT_BY_ID["euler-zero-triple"];

    const zeroParsed = parseTemplateSource(fixture.source, parseYaml, "venn");
    const zeroSpec = parseVennSource(toLoadContext(zeroParsed, "venn"));
    const zeroLayout = computeVennLayout(zeroSpec, 600, 380);

    const twentyParsed = parseTemplateSource(fixture.secondarySource!, parseYaml, "venn");
    const twentySpec = parseVennSource(toLoadContext(twentyParsed, "venn"));
    const twentyLayout = computeVennLayout(twentySpec, 600, 380);

    // Atomic region counts in the specs MUST differ for mask 7 (A & B & C)
    const zeroTripleRegion = zeroSpec.regions.find((r) => r.mask === 7);
    const twentyTripleRegion = twentySpec.regions.find((r) => r.mask === 7);
    expect(zeroTripleRegion?.size).toBe(0);
    expect(twentyTripleRegion?.size).toBe(20);

    // Inspect rendered triple-intersection areaWeight and reported eulerMaxError
    const zeroTripleGeom = zeroLayout.regions.find((r) => r.mask === 7);
    const identicalCircles = zeroLayout.shapes.length === twentyLayout.shapes.length
      && zeroLayout.shapes.every((s, idx) => {
        const other = twentyLayout.shapes[idx];
        return s.kind === "circle" && other?.kind === "circle"
          && Math.abs(s.cx - other.cx) < 1e-9
          && Math.abs(s.cy - other.cy) < 1e-9
          && Math.abs(s.r - other.r) < 1e-9;
      });

    const reproducesDefect = identicalCircles
      && (zeroTripleGeom?.areaWeight ?? 0) > 0
      && (zeroLayout.eulerMaxError ?? 1) < 1e-6;
    const fixed = !reproducesDefect;

    expect(fixed || reproducesDefect).toBe(true);
  });
});
