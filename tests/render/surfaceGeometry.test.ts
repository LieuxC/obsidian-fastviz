import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { Diagnostics } from "../../src/core/runtime/diagnostics";
import { makeBoxTransform } from "../../src/core/math";
import type { Curve3DData, SurfaceData } from "../../src/core/types";
import {
  buildCurve3DGeometry,
  buildSurfaceBorderGeometry,
  buildSurfaceGeometry,
  buildSurfaceGridGeometry,
  buildVector3DGeometry,
  disposeSurfaceGeometry,
  updateSurfaceGeometry,
} from "../../src/render/three/surfaceGeometry";

function surface(valid = [1, 1, 1, 1]): SurfaceData {
  return {
    nu: 2,
    nv: 2,
    positions: new Float32Array([
      -1, -1, 0,
      1, -1, 1,
      -1, 1, 2,
      1, 1, 3,
    ]),
    valid: new Uint8Array(valid),
    zRange: { min: 0, max: 3 },
    bounds: {
      x: { min: -1, max: 1 },
      y: { min: -1, max: 1 },
      z: { min: 0, max: 3 },
    },
  };
}

describe("3D surface geometry", () => {
  it("normalizes vertices, colors by z, and creates two indexed triangles per cell", () => {
    const geometry = buildSurfaceGeometry(
      THREE,
      surface(),
      makeBoxTransform({ x: { min: -1, max: 1 }, y: { min: -1, max: 1 }, z: { min: 0, max: 3 } }),
      { min: 0, max: 3 },
      "viridis",
    );

    const positions = Array.from(geometry.getAttribute("position").array);
    expect(positions).toHaveLength(12);
    expect(positions[0]).toBeCloseTo(-1);
    expect(positions[1]).toBeCloseTo(-1);
    expect(positions[2]).toBeCloseTo(-0.7);
    expect(positions[5]).toBeCloseTo(-0.2333333333);
    expect(positions[8]).toBeCloseTo(0.2333333333);
    expect(positions[11]).toBeCloseTo(0.7);
    expect(Array.from(geometry.getIndex()?.array ?? [])).toEqual([0, 1, 3, 0, 3, 2]);
    expect(geometry.getAttribute("color").count).toBe(4);
    geometry.dispose();
  });

  it("omits triangles that use invalid vertices and updates an existing geometry", () => {
    const diagnostics = new Diagnostics();
    const box = makeBoxTransform({ x: { min: -1, max: 1 }, y: { min: -1, max: 1 }, z: { min: 0, max: 3 } });
    const geometry = buildSurfaceGeometry(THREE, surface(), box, { min: 0, max: 3 }, "coolwarm", diagnostics);
    const updated = updateSurfaceGeometry(
      THREE,
      geometry,
      surface([1, 0, 1, 0]),
      box,
      { min: 0, max: 3 },
      "coolwarm",
      diagnostics,
    );

    expect(updated).toBe(geometry);
    expect(Array.from(updated.getIndex()?.array ?? [])).toEqual([]);
    expect(diagnostics.snapshot().geometries).toBe(1);
    disposeSurfaceGeometry(updated, diagnostics);
    expect(diagnostics.snapshot().geometries).toBe(0);
  });

  it("replaces and disposes geometry when the vertex count changes", () => {
    const diagnostics = new Diagnostics();
    const box = makeBoxTransform({ x: { min: -1, max: 1 }, y: { min: -1, max: 1 }, z: { min: 0, max: 3 } });
    const geometry = buildSurfaceGeometry(THREE, surface(), box, { min: 0, max: 3 }, "viridis", diagnostics);
    const larger: SurfaceData = {
      ...surface(),
      nu: 3,
      nv: 2,
      positions: new Float32Array([
        -1, -1, 0,
        0, -1, 1,
        1, -1, 2,
        -1, 1, 0,
        0, 1, 1,
        1, 1, 2,
      ]),
      valid: new Uint8Array([1, 1, 1, 1, 1, 1]),
    };
    const replacement = updateSurfaceGeometry(THREE, geometry, larger, box, { min: 0, max: 3 }, "viridis", diagnostics);

    expect(replacement).not.toBe(geometry);
    expect(replacement.getAttribute("position").count).toBe(6);
    expect(diagnostics.snapshot().geometries).toBe(1);
    disposeSurfaceGeometry(replacement, diagnostics);
    expect(diagnostics.snapshot().geometries).toBe(0);
  });

  it("supports solid RGB coloring, clean quad isolines, borders, and dashed 3D curves with zero geometry leaks", () => {
    const diagnostics = new Diagnostics();
    const box = makeBoxTransform({ x: { min: -1, max: 1 }, y: { min: -1, max: 1 }, z: { min: 0, max: 3 } });

    const solidGeo = buildSurfaceGeometry(THREE, surface(), box, { min: 0, max: 3 }, "fresh", diagnostics, [0.1, 0.5, 0.9]);
    const colors = Array.from(solidGeo.getAttribute("color").array);
    expect(colors[0]).toBeCloseTo(0.1);
    expect(colors[1]).toBeCloseTo(0.5);
    expect(colors[2]).toBeCloseTo(0.9);

    const gridGeo = buildSurfaceGridGeometry(THREE, surface(), box, false, diagnostics);
    const borderGeo = buildSurfaceBorderGeometry(THREE, surface(), box, diagnostics);
    // A 2x2 quad has 4 perimeter segments = 8 endpoints (no diagonal slash!)
    expect(gridGeo.getAttribute("position").count).toBe(8);
    expect(borderGeo.getAttribute("position").count).toBe(8);

    const curveData: Curve3DData = {
      positions: new Float32Array([0, 0, 0, 0, 0, 1.5, 0, 0, 3]),
      valid: new Uint8Array([1, 1, 1]),
      bounds: { x: { min: 0, max: 0 }, y: { min: 0, max: 0 }, z: { min: 0, max: 3 } },
    };
    const dashedCurve = buildCurve3DGeometry(THREE, curveData, box, true, diagnostics);
    expect(dashedCurve.getAttribute("position").count).toBeGreaterThan(4);
    expect(diagnostics.snapshot().geometries).toBe(4);

    disposeSurfaceGeometry(solidGeo, diagnostics);
    disposeSurfaceGeometry(gridGeo, diagnostics);
    disposeSurfaceGeometry(borderGeo, diagnostics);
    disposeSurfaceGeometry(dashedCurve, diagnostics);
    expect(diagnostics.snapshot().geometries).toBe(0);
  });

  it("builds solid and dashed 3D vector shaft + cone geometries and disposes without leaks", () => {
    const diagnostics = new Diagnostics();
    const box = makeBoxTransform({ x: { min: -2, max: 2 }, y: { min: -2, max: 2 }, z: { min: 0, max: 4 } });

    const solidVec = buildVector3DGeometry(
      THREE,
      { x: 0, y: 0, z: 0, dx: 2, dy: 0, dz: 4, valid: true },
      box,
      false,
      diagnostics,
    );
    expect(solidVec.valid).toBe(true);
    expect(solidVec.boxLength).toBeGreaterThan(1);
    expect(solidVec.shaftGeometry.getAttribute("position").count).toBe(2);
    expect(solidVec.headGeometry.getAttribute("position").count).toBeGreaterThan(0);

    const dashedVec = buildVector3DGeometry(
      THREE,
      { x: 0, y: 0, z: 0, dx: 2, dy: 2, dz: 2, valid: true },
      box,
      true,
      diagnostics,
    );
    expect(dashedVec.valid).toBe(true);
    expect(dashedVec.shaftGeometry.getAttribute("position").count).toBeGreaterThan(4);

    const degenerateVec = buildVector3DGeometry(
      THREE,
      { x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 0, valid: true },
      box,
      false,
      diagnostics,
    );
    expect(degenerateVec.valid).toBe(false);
    expect(degenerateVec.shaftGeometry.getAttribute("position").count).toBe(0);

    const invalidVec = buildVector3DGeometry(
      THREE,
      { x: 0, y: 0, z: 0, dx: 1, dy: 0, dz: 0, valid: false },
      box,
      false,
      diagnostics,
    );
    expect(invalidVec.valid).toBe(false);

    expect(diagnostics.snapshot().geometries).toBe(8);

    disposeSurfaceGeometry(solidVec.shaftGeometry, diagnostics);
    disposeSurfaceGeometry(solidVec.headGeometry, diagnostics);
    disposeSurfaceGeometry(dashedVec.shaftGeometry, diagnostics);
    disposeSurfaceGeometry(dashedVec.headGeometry, diagnostics);
    disposeSurfaceGeometry(degenerateVec.shaftGeometry, diagnostics);
    disposeSurfaceGeometry(degenerateVec.headGeometry, diagnostics);
    disposeSurfaceGeometry(invalidVec.shaftGeometry, diagnostics);
    disposeSurfaceGeometry(invalidVec.headGeometry, diagnostics);
    expect(diagnostics.snapshot().geometries).toBe(0);
  });
});
