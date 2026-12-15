import { describe, expect, it } from "vitest";
import { parsePlot3D } from "../../src/core/config/plot3dConfig";
import { plot3dToYamlObject } from "../../src/core/config/serialize";
import { compileExpression } from "../../src/core/expr";
import { computeStablePlot3DZRange, samplePlot3D } from "../../src/core/runtime/plotModel";
import { sampleImplicit } from "../../src/core/sampling/marchingCubes";

describe("implicit 3D isosurface (Kuhn marching tetrahedra) & config", () => {
  it("extracts a watertight sphere mesh with unit outward gradient normals and accurate radius/area", () => {
    const expr = compileExpression("x^2 + y^2 + z^2 - 1", ["x", "y", "z"]);
    const mesh = sampleImplicit(
      expr,
      { min: -1.5, max: 1.5 },
      { min: -1.5, max: 1.5 },
      { min: -1.5, max: 1.5 },
      0,
      20,
      [],
    );

    expect(mesh.kind).toBe("mesh");
    expect(mesh.indices).toBeDefined();
    expect(mesh.normals).toBeDefined();
    const vertexCount = mesh.valid.length;
    const triCount = (mesh.indices?.length ?? 0) / 3;
    expect(vertexCount).toBeGreaterThan(200);
    expect(triCount).toBeGreaterThan(400);

    // Every vertex lies close to the unit sphere and has a unit outward normal aligned with position
    let maxRadiusErr = 0;
    for (let v = 0; v < vertexCount; v += 1) {
      const o = v * 3;
      const x = mesh.positions[o]!;
      const y = mesh.positions[o + 1]!;
      const z = mesh.positions[o + 2]!;
      const r = Math.hypot(x, y, z);
      maxRadiusErr = Math.max(maxRadiusErr, Math.abs(r - 1));

      const nx = mesh.normals![o]!;
      const ny = mesh.normals![o + 1]!;
      const nz = mesh.normals![o + 2]!;
      expect(Math.hypot(nx, ny, nz)).toBeCloseTo(1, 3);
      expect(nx * x + ny * y + nz * z).toBeGreaterThan(0.95);
    }
    expect(maxRadiusErr).toBeLessThan(0.03);

    // Total triangle surface area approximates 4 * pi (~12.566)
    let area = 0;
    for (let t = 0; t < triCount; t += 1) {
      const i0 = mesh.indices![t * 3]! * 3;
      const i1 = mesh.indices![t * 3 + 1]! * 3;
      const i2 = mesh.indices![t * 3 + 2]! * 3;
      const e1x = mesh.positions[i1]! - mesh.positions[i0]!;
      const e1y = mesh.positions[i1 + 1]! - mesh.positions[i0 + 1]!;
      const e1z = mesh.positions[i1 + 2]! - mesh.positions[i0 + 2]!;
      const e2x = mesh.positions[i2]! - mesh.positions[i0]!;
      const e2y = mesh.positions[i2 + 1]! - mesh.positions[i0 + 1]!;
      const e2z = mesh.positions[i2 + 2]! - mesh.positions[i0 + 2]!;
      area += 0.5 * Math.hypot(
        e1y * e2z - e1z * e2y,
        e1z * e2x - e1x * e2z,
        e1x * e2y - e1y * e2x,
      );
    }
    expect(area).toBeGreaterThan(11.6);
    expect(area).toBeLessThan(13.2);
  });

  it("handles empty isosurfaces cleanly without throwing or producing NaN", () => {
    const expr = compileExpression("x^2 + y^2 + z^2 + 5", ["x", "y", "z"]);
    const mesh = sampleImplicit(
      expr,
      { min: -2, max: 2 },
      { min: -2, max: 2 },
      { min: -2, max: 2 },
      0,
      12,
      [],
    );
    expect(mesh.kind).toBe("mesh");
    expect(mesh.valid.length).toBe(0);
    expect(mesh.indices?.length).toBe(0);
  });

  it("parses equation shorthand, object iso, defaults zRange from x, round-trips serialize, and enforces limits", () => {
    const compiled = parsePlot3D(
      "implicit: cos(x) + cos(y) + cos(z) = E\nx: [-3.14, 3.14]\ny: [-3.14, 3.14]\nparams:\n  E: [-2, 2, 0]\n",
      () => ({
        implicit: "cos(x) + cos(y) + cos(z) = E",
        x: [-3.14, 3.14],
        y: [-3.14, 3.14],
        params: { E: [-2, 2, 0] },
      }),
    );

    expect(compiled.spec.surfaces).toHaveLength(1);
    expect(compiled.spec.surfaces[0]?.type).toBe("implicit");
    const stableZ = computeStablePlot3DZRange(compiled);
    expect(stableZ).toEqual({ min: -3.14, max: 3.14 });

    // Full resolution and draft resolution sampling both work
    const fullData = samplePlot3D(compiled, [0], compiled.spec.resolution, stableZ);
    const draftData = samplePlot3D(compiled, [0], Math.floor(compiled.spec.resolution / 2), stableZ);
    expect(fullData[0]?.kind).toBe("mesh");
    expect((fullData[0]?.indices?.length ?? 0)).toBeGreaterThan((draftData[0]?.indices?.length ?? 0));

    // Serialize round-trip
    const yaml = plot3dToYamlObject(compiled.spec);
    expect(yaml.implicit).toBe("cos(x) + cos(y) + cos(z) = E");

    // Object form with iso & appearance
    const compiledObj = parsePlot3D(
      "implicit:\n  expr: x^2 + y^2 + z^2\n  iso: 4\n  color: sky\n  resolution: 24\n",
      () => ({
        implicit: { expr: "x^2 + y^2 + z^2", iso: 4, color: "sky", resolution: 24 },
      }),
    );
    const yamlObj = plot3dToYamlObject(compiledObj.spec);
    expect(yamlObj.implicit).toEqual({
      expr: "x^2 + y^2 + z^2",
      iso: 4,
      color: "#0ea5e9",
      resolution: 24,
    });

    // Rejects conflicting '=' equation + non-zero iso
    expect(() => parsePlot3D(
      "implicit:\n  expr: x^2 + y^2 + z^2 = 4\n  iso: 1",
      () => ({ implicit: { expr: "x^2 + y^2 + z^2 = 4", iso: 1 } }),
    )).toThrow(/iso/);

    // Rejects resolution > 48
    expect(() => parsePlot3D(
      "implicit:\n  expr: x^2 + y^2 + z^2 - 1\n  resolution: 64",
      () => ({ implicit: { expr: "x^2 + y^2 + z^2 - 1", resolution: 64 } }),
    )).toThrow(/48/);

    // Rejects param named 'z' when implicit is used
    expect(() => parsePlot3D(
      "implicit: x^2 + y^2 + z^2 - 1\nparams:\n  z: [0, 1, 0.5]",
      () => ({ implicit: "x^2 + y^2 + z^2 - 1", params: { z: [0, 1, 0.5] } }),
    )).toThrow(/冲突/);
  });
});
