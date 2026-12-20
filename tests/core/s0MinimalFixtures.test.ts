import { describe, expect, it } from "vitest";
import { parsePlot2D } from "../../src/core/config/plot2dConfig";
import { parsePlot3D } from "../../src/core/config/plot3dConfig";
import { plot2dToYamlObject, plot3dToYamlObject } from "../../src/core/config/serialize";
import { samplePlot2D, samplePlot3D } from "../../src/core/runtime/plotModel";
import {
  IMPLICIT_SCALED_ROOT_2D_SOURCE,
  IMPLICIT_TRUE_ROOT_2D_SOURCE,
  MINIMAL_DEFECT_BY_ID,
  MINIMAL_DEFECT_FIXTURES,
} from "../../fixtures/s0/minimalDefects";
import { createRealYamlHelpers } from "../../fixtures/s0/yamlHelper";

function countImplicit2DPoints(curves: ReturnType<typeof samplePlot2D>): { count: number; meanX: number | null } {
  let count = 0;
  let sumX = 0;
  for (const curve of curves) {
    for (let i = 0; i < curve.points.length; i += 2) {
      const x = curve.points[i]!;
      const y = curve.points[i + 1]!;
      if (Number.isFinite(x) && Number.isFinite(y)) {
        count += 1;
        sumX += x;
      }
    }
  }
  return { count, meanX: count > 0 ? sumX / count : null };
}

function countImplicit3DTriangles(surfaces: ReturnType<typeof samplePlot3D>): { triangles: number; meanX: number | null } {
  let triangles = 0;
  let vertexCount = 0;
  let sumX = 0;
  for (const surface of surfaces) {
    if (surface.kind === "mesh" && surface.indices !== undefined) {
      triangles += Math.floor(surface.indices.length / 3);
      for (let i = 0; i < surface.positions.length; i += 3) {
        sumX += surface.positions[i]!;
        vertexCount += 1;
      }
    }
  }
  return { triangles, meanX: vertexCount > 0 ? sumX / vertexCount : null };
}

describe("S0.1b minimal defect fixtures (core)", () => {
  it("keeps all 7 fixture entries self-contained with zero user paths", () => {
    expect(MINIMAL_DEFECT_FIXTURES).toHaveLength(7);
    const ids = new Set(MINIMAL_DEFECT_FIXTURES.map((f) => f.id));
    expect(ids.size).toBe(7);
    for (const fixture of MINIMAL_DEFECT_FIXTURES) {
      expect(fixture.source.trim().length).toBeGreaterThan(0);
      expect(fixture.expected.trim().length).toBeGreaterThan(0);
      expect(fixture.source).not.toMatch(/\/Users\/|C:\\|test-vault/i);
    }
  });

  it("save-small-range: probes plot and plot3d serialize + re-parse through real save parameters", async () => {
    const { parseYaml, stringifyYaml } = await createRealYamlHelpers();
    const fixture = MINIMAL_DEFECT_BY_ID["save-small-range"];

    // 1. 2D plot: y: x, x: [0, 0.00001]
    const compiled2d = parsePlot2D(fixture.source, parseYaml);
    expect(compiled2d.spec.x).toEqual({ min: 0, max: 0.00001 });

    // Match obsidian/plot2dChild.ts:313-318 call shape
    const serialized2dObj = plot2dToYamlObject(compiled2d.spec, {
      x: undefined,
      y: undefined,
      paramValues: {},
      style: compiled2d.spec.style ?? null,
    });
    const serialized2dYaml = stringifyYaml(serialized2dObj).trimEnd();
    let reparse2dError: string | null = null;
    let reparsed2dMax: number | null = null;
    try {
      const reparsed = parsePlot2D(serialized2dYaml, parseYaml);
      reparsed2dMax = reparsed.spec.x.max;
    } catch (error) {
      reparse2dError = error instanceof Error ? error.message : String(error);
    }

    // 2. 3D plot: z: a*x, step: 0.00001
    const compiled3d = parsePlot3D(fixture.secondarySource!, parseYaml);
    expect(compiled3d.spec.params[0]?.step).toBe(0.00001);

    // Match obsidian/plotChild.ts:440-448 call shape
    const serialized3dObj = plot3dToYamlObject(compiled3d.spec, {
      view: compiled3d.spec.view,
      paramValues: { a: compiled3d.spec.params[0]!.value },
      wireframe: compiled3d.spec.wireframe,
      style: compiled3d.spec.style ?? null,
      finish: compiled3d.spec.finish ?? null,
      contours: compiled3d.spec.contours,
      floorProjection: compiled3d.spec.floorProjection,
    });
    const serialized3dYaml = stringifyYaml(serialized3dObj).trimEnd();
    let reparse3dError: string | null = null;
    let reparsed3dStep: number | null = null;
    try {
      const reparsed = parsePlot3D(serialized3dYaml, parseYaml);
      reparsed3dStep = reparsed.spec.params[0]?.step ?? null;
    } catch (error) {
      reparse3dError = error instanceof Error ? error.message : String(error);
    }

    const plot2dMatchesExpected = reparse2dError === null && reparsed2dMax === 0.00001;
    const plot2dReproducesDefect = reparse2dError !== null && JSON.stringify(serialized2dObj.x) === "[0,0]";
    const plot3dMatchesExpected = reparse3dError === null && reparsed3dStep === 0.00001;
    const plot3dReproducesDefect = reparse3dError !== null && serialized3dYaml.includes("step: 0");

    // Must cleanly report either the known baseline defect (pre-S1.1) or the expected fixed behavior (post-S1.1).
    expect(plot2dMatchesExpected || plot2dReproducesDefect).toBe(true);
    expect(plot3dMatchesExpected || plot3dReproducesDefect).toBe(true);
  });

  it("implicit-pole: probes 2D and 3D sampling on 1/(x-0.03)=0 and scaled controls", async () => {
    const { parseYaml } = await createRealYamlHelpers();
    const fixture = MINIMAL_DEFECT_BY_ID["implicit-pole"];

    const pole2dCompiled = parsePlot2D(fixture.source, parseYaml);
    const pole2dCurves = samplePlot2D(pole2dCompiled, [], pole2dCompiled.spec.x, pole2dCompiled.spec.y ?? { min: -1, max: 1 });
    const pole2dStats = countImplicit2DPoints(pole2dCurves);

    const pole3dCompiled = parsePlot3D(fixture.secondarySource!, parseYaml);
    const pole3dSurfaces = samplePlot3D(pole3dCompiled, [], pole3dCompiled.spec.resolution, pole3dCompiled.spec.z);
    const pole3dStats = countImplicit3DTriangles(pole3dSurfaces);

    // Control: true linear root x - 0.03 = 0 must always find x ≈ 0.03
    const trueRootCompiled = parsePlot2D(IMPLICIT_TRUE_ROOT_2D_SOURCE, parseYaml);
    const trueRootStats = countImplicit2DPoints(
      samplePlot2D(trueRootCompiled, [], trueRootCompiled.spec.x, trueRootCompiled.spec.y ?? { min: -1, max: 1 }),
    );
    expect(trueRootStats.count).toBeGreaterThan(0);
    expect(Math.abs((trueRootStats.meanX ?? 0) - 0.03)).toBeLessThan(1e-4);

    // Control: scaled linear root 1e-16*(x - 0.03) = 0
    const scaledCompiled = parsePlot2D(IMPLICIT_SCALED_ROOT_2D_SOURCE, parseYaml);
    const scaledStats = countImplicit2DPoints(
      samplePlot2D(scaledCompiled, [], scaledCompiled.spec.x, scaledCompiled.spec.y ?? { min: -1, max: 1 }),
    );
    expect(scaledStats.count).toBeGreaterThan(0);

    const pole2dFixed = pole2dStats.count === 0;
    const pole2dReproducesDefect = pole2dStats.count > 0 && pole2dStats.meanX !== null && Math.abs(pole2dStats.meanX - 0.03) < 0.02;
    const pole3dFixed = pole3dStats.triangles === 0;
    const pole3dReproducesDefect = pole3dStats.triangles > 0 && pole3dStats.meanX !== null && Math.abs(pole3dStats.meanX - 0.03) < 0.03;

    expect(pole2dFixed || pole2dReproducesDefect).toBe(true);
    expect(pole3dFixed || pole3dReproducesDefect).toBe(true);
  });
});
