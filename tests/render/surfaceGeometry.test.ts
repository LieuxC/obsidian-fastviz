import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { Diagnostics } from "../../src/core/runtime/diagnostics";
import { makeBoxTransform } from "../../src/core/math";
import type { SurfaceData } from "../../src/core/types";
import { buildSurfaceGeometry, disposeSurfaceGeometry, updateSurfaceGeometry } from "../../src/render/three/surfaceGeometry";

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
});
