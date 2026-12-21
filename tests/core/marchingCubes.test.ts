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

  it("S4.1c: eliminates 6272 fake triangles on 1/(x-0.03)=0 while preserving scaled planes and rational roots", () => {
    const unit = { min: -1, max: 1 };

    // 1. Pole: 1/(x - 0.03) = 0 -> 0 triangles, status = unresolved
    const pole = sampleImplicit(compileExpression("1/(x - 0.03)", ["x", "y", "z"]), unit, unit, unit, 0, 28, []);
    expect(pole.indices?.length).toBe(0);
    expect(pole.positions.length).toBe(0);
    expect(pole.implicitMeta?.status).toBe("unresolved");
    expect(pole.implicitMeta?.unresolvedEdges).toBeGreaterThan(0);

    // 2. True plane x - 0.03 = 0 and 1e-16 / 1e16 scaled copies -> identical geometry, |x - 0.03| <= 1e-6
    const base = sampleImplicit(compileExpression("x - 0.03", ["x", "y", "z"]), unit, unit, unit, 0, 28, []);
    const tiny = sampleImplicit(compileExpression("1e-16*(x - 0.03)", ["x", "y", "z"]), unit, unit, unit, 0, 28, []);
    const huge = sampleImplicit(compileExpression("1e16*(x - 0.03)", ["x", "y", "z"]), unit, unit, unit, 0, 28, []);

    for (const mesh of [base, tiny, huge]) {
      const triCount = (mesh.indices?.length ?? 0) / 3;
      expect(triCount).toBeGreaterThan(1000);
      expect(mesh.implicitMeta?.status).toBe("detected");
      expect(mesh.implicitMeta?.unresolvedEdges).toBe(0);
      const vCount = mesh.valid.length;
      for (let v = 0; v < vCount; v += 1) {
        expect(Math.abs(mesh.positions[v * 3]! - 0.03)).toBeLessThan(1e-6);
        expect(mesh.normals![v * 3]!).toBeCloseTo(1, 3);
      }
    }
    expect(tiny.indices?.length).toBe(base.indices?.length);
    expect(huge.indices?.length).toBe(base.indices?.length);

    // 3. Rational (x - 0.2)/(x - 0.03) = 0 -> keeps ONLY x = 0.2, excludes pole at 0.03
    const rational = sampleImplicit(
      compileExpression("(x - 0.2)/(x - 0.03)", ["x", "y", "z"]),
      unit,
      unit,
      unit,
      0,
      28,
      [],
    );
    expect((rational.indices?.length ?? 0) / 3).toBeGreaterThan(1000);
    expect(rational.implicitMeta?.status).toBe("partial");
    expect(rational.implicitMeta?.unresolvedEdges).toBeGreaterThan(0);
    for (let v = 0; v < rational.valid.length; v += 1) {
      expect(Math.abs(rational.positions[v * 3]! - 0.2)).toBeLessThan(1e-6);
    }

    // 4. Even-multiplicity (x - 0.03)^2 = 0 -> empty, not falsely asserted
    const even = sampleImplicit(compileExpression("(x - 0.03)^2", ["x", "y", "z"]), unit, unit, unit, 0, 28, []);
    expect(even.indices?.length).toBe(0);
    expect(even.implicitMeta?.status).toBe("empty");
  });

  it("S4.1c: keeps sphere watertight with zero cracks and valid indices at resolutions 28 and 48", () => {
    const unit = { min: -1, max: 1 };
    const expr = compileExpression("x^2 + y^2 + z^2 - 0.5", ["x", "y", "z"]);

    for (const res of [28, 48]) {
      const mesh = sampleImplicit(expr, unit, unit, unit, 0, res, []);
      const vCount = mesh.valid.length;
      const indices = mesh.indices!;
      expect(indices.length % 3).toBe(0);
      expect(indices.length / 3).toBeGreaterThan(1000);
      expect(mesh.implicitMeta?.status).toBe("detected");
      expect(mesh.implicitMeta?.unresolvedEdges).toBe(0);

      // Verify all indices are in bounds, non-degenerate, and form a closed watertight 2-manifold
      const edgeCounts = new Map<number, number>();
      const addEdge = (a: number, b: number): void => {
        const lo = a < b ? a : b;
        const hi = a < b ? b : a;
        const key = lo * (vCount + 1) + hi;
        edgeCounts.set(key, (edgeCounts.get(key) ?? 0) + 1);
      };

      for (let t = 0; t < indices.length; t += 3) {
        const i0 = indices[t]!;
        const i1 = indices[t + 1]!;
        const i2 = indices[t + 2]!;
        expect(i0).toBeLessThan(vCount);
        expect(i1).toBeLessThan(vCount);
        expect(i2).toBeLessThan(vCount);
        expect(i0 !== i1 && i1 !== i2 && i0 !== i2).toBe(true);
        addEdge(i0, i1);
        addEdge(i1, i2);
        addEdge(i2, i0);
      }

      let boundaryEdges = 0;
      for (const count of edgeCounts.values()) {
        if (count !== 2) boundaryEdges += 1;
      }
      expect(boundaryEdges).toBe(0);

      for (let v = 0; v < vCount; v += 1) {
        const o = v * 3;
        const r = Math.hypot(mesh.positions[o]!, mesh.positions[o + 1]!, mesh.positions[o + 2]!);
        expect(Math.abs(r - Math.SQRT1_2)).toBeLessThan(1e-5);
      }
    }
  });

  it("S4.2b: isolated 3D same-sign experiment extracts single-layer squared planes/spheres and rejects positive offset, poles, and zero field", () => {
    const unit = { min: -1, max: 1 };
    const expOpts = { experimentalSameSignRoots: true } as const;

    // 1. Default stable path stays untouched (does not auto-enable experimental path)
    const defaultSq = sampleImplicit(compileExpression("(x - 0.03)^2", ["x", "y", "z"]), unit, unit, unit, 0, 28, []);
    expect(defaultSq.indices?.length).toBe(0);
    expect(defaultSq.implicitMeta?.status).toBe("empty");

    // 2. Squared plane (x - 0.03)^2 = 0 has EXACTLY one layer matching linear x - 0.03 = 0
    const linearPlane = sampleImplicit(compileExpression("x - 0.03", ["x", "y", "z"]), unit, unit, unit, 0, 28, []);
    const sqPlane = sampleImplicit(compileExpression("(x - 0.03)^2", ["x", "y", "z"]), unit, unit, unit, 0, 28, [], expOpts);
    expect(sqPlane.indices?.length).toBe(linearPlane.indices?.length);
    expect(sqPlane.valid.length).toBe(linearPlane.valid.length);
    for (let v = 0; v < sqPlane.valid.length; v += 1) {
      expect(Math.abs(sqPlane.positions[v * 3]! - 0.03)).toBeLessThan(1e-6);
    }

    // 3. Positive offset (x - 0.03)^2 + 1e-6 = 0 produces ZERO triangles
    const offsetPlane = sampleImplicit(
      compileExpression("(x - 0.03)^2 + 1e-6", ["x", "y", "z"]),
      unit,
      unit,
      unit,
      0,
      28,
      [],
      expOpts,
    );
    expect(offsetPlane.indices?.length).toBe(0);

    // 4. Oblique squared plane (x + 0.5*y - 0.3*z - 0.07)^2 = 0: single layer, accurate residual
    const oblique = sampleImplicit(
      compileExpression("(x + 0.5*y - 0.3*z - 0.07)^2", ["x", "y", "z"]),
      unit,
      unit,
      unit,
      0,
      28,
      [],
      expOpts,
    );
    expect((oblique.indices?.length ?? 0) / 3).toBeGreaterThan(2000);
    for (let v = 0; v < oblique.valid.length; v += 1) {
      const o = v * 3;
      const resid = Math.abs(oblique.positions[o]! + 0.5 * oblique.positions[o + 1]! - 0.3 * oblique.positions[o + 2]! - 0.07);
      expect(resid).toBeLessThan(1e-5);
    }

    // 5. Squared sphere (x^2 + y^2 + z^2 - 0.501)^2 = 0: single shell, no duplicate sheets, valid indices
    const sqSphere = sampleImplicit(
      compileExpression("(x^2 + y^2 + z^2 - 0.501)^2", ["x", "y", "z"]),
      unit,
      unit,
      unit,
      0,
      28,
      [],
      expOpts,
    );
    const triCount = (sqSphere.indices?.length ?? 0) / 3;
    expect(triCount).toBeGreaterThan(4000);
    expect(triCount).toBeLessThan(13000); // Single layer (NOT ~22k double sheet)
    const vCount = sqSphere.valid.length;
    for (let t = 0; t < (sqSphere.indices?.length ?? 0); t += 3) {
      const i0 = sqSphere.indices![t]!;
      const i1 = sqSphere.indices![t + 1]!;
      const i2 = sqSphere.indices![t + 2]!;
      expect(i0).toBeLessThan(vCount);
      expect(i1).toBeLessThan(vCount);
      expect(i2).toBeLessThan(vCount);
      expect(i0 !== i1 && i1 !== i2 && i0 !== i2).toBe(true);
    }
    for (let v = 0; v < vCount; v += 1) {
      const o = v * 3;
      const r = Math.hypot(sqSphere.positions[o]!, sqSphere.positions[o + 1]!, sqSphere.positions[o + 2]!);
      expect(Math.abs(r - Math.sqrt(0.501))).toBeLessThan(1e-4);
    }

    // 6. Near-pole 1/(x - 0.03)^2 = 0, opposite-sign pole 1/(x - 0.03) = 0, and constant zero 0 = 0 -> 0 triangles
    expect(sampleImplicit(compileExpression("1/(x - 0.03)^2", ["x", "y", "z"]), unit, unit, unit, 0, 28, [], expOpts).indices?.length).toBe(0);
    expect(sampleImplicit(compileExpression("1/(x - 0.03)", ["x", "y", "z"]), unit, unit, unit, 0, 28, [], expOpts).indices?.length).toBe(0);
    expect(sampleImplicit(compileExpression("0", ["x", "y", "z"]), unit, unit, unit, 0, 28, [], expOpts).indices?.length).toBe(0);
  });
});
