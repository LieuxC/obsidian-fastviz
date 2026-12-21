import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { parsePlot3D } from "../../src/core/config/plot3dConfig";
import { Diagnostics } from "../../src/core/runtime/diagnostics";
import { samplePlot3D } from "../../src/core/runtime/plotModel";
import { makeBoxTransform } from "../../src/core/math";
import type { Curve3DData, SurfaceData } from "../../src/core/types";
import {
  buildCurve3DGeometry,
  buildFloorProjectionGeometry,
  buildSurfaceBorderGeometry,
  buildSurfaceGeometry,
  buildSurfaceGridGeometry,
  buildVector3DGeometry,
  disposeSurfaceGeometry,
  updateFloorProjectionGeometry,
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
      3,
    );
    expect(solidVec.valid).toBe(true);
    expect(solidVec.boxLength).toBeGreaterThan(1);
    // Screen-space thick segment quad uses 4 vertices (6 indices) + aOther/aSide attributes
    expect(solidVec.shaftGeometry.getAttribute("position").count).toBe(4);
    expect(solidVec.shaftGeometry.getAttribute("aOther").count).toBe(4);
    expect(solidVec.shaftGeometry.getAttribute("aSide").count).toBe(4);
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

  it("S4.3a: omits any WebGL triangle touching or crossing column 41 on z=sqrt((x-0.125)^2-0.0025) and parametric gaps", () => {
    const compiled = parsePlot3D("z: sqrt((x-0.125)^2-0.0025)", () => ({
      z: "sqrt((x-0.125)^2-0.0025)",
      x: [-5, 5],
      y: [-5, 5],
      zRange: [0, 5.2],
      resolution: 80,
    }));
    const s = samplePlot3D(compiled, [], 80, { min: 0, max: 5.2 })[0]!;
    const box = makeBoxTransform({ x: { min: -5, max: 5 }, y: { min: -5, max: 5 }, z: { min: 0, max: 5.2 } });
    const geo = buildSurfaceGeometry(THREE, s, box, { min: 0, max: 5.2 }, "fresh");
    const idx = geo.getIndex()!.array;
    expect(idx.length).toBeGreaterThan(0);

    let leftSeen = false;
    let rightSeen = false;
    for (let t = 0; t + 2 < idx.length; t += 3) {
      const i0 = idx[t]!;
      const i1 = idx[t + 1]!;
      const i2 = idx[t + 2]!;
      expect(s.valid[i0]).toBe(1);
      expect(s.valid[i1]).toBe(1);
      expect(s.valid[i2]).toBe(1);
      const cols = [i0 % 81, i1 % 81, i2 % 81];
      expect(cols.includes(41)).toBe(false);
      expect(Math.min(...cols) < 41 && Math.max(...cols) > 41).toBe(false);
      if (Math.max(...cols) <= 40) leftSeen = true;
      if (Math.min(...cols) >= 42) rightSeen = true;
    }
    expect(leftSeen).toBe(true);
    expect(rightSeen).toBe(true);
    geo.dispose();
  });

  it("S4.3b: aligns wireframe, border, and floor projection layers to the valid triangle mask and updates cleanly when the hole moves", () => {
    const compiled = parsePlot3D("z: sqrt((x - a)^2 - 0.0025)", () => ({
      z: "sqrt((x - a)^2 - 0.0025)",
      params: { a: [-2, 2, 0.125] },
      x: [-5, 5],
      y: [-5, 5],
      zRange: [0, 6.5],
      resolution: 80,
    }));
    const box = makeBoxTransform({ x: { min: -5, max: 5 }, y: { min: -5, max: 5 }, z: { min: 0, max: 6.5 } });

    const assertNoSegmentCrossesNormX = (pos: ArrayLike<number>, gapNormX: number): { left: boolean; right: boolean } => {
      let left = false;
      let right = false;
      for (let i = 0; i + 5 < pos.length; i += 6) {
        const x0 = pos[i]!;
        const x1 = pos[i + 3]!;
        const lo = Math.min(x0, x1);
        const hi = Math.max(x0, x1);
        expect(lo < gapNormX - 1e-4 && hi > gapNormX + 1e-4).toBe(false);
        if (hi < gapNormX) left = true;
        if (lo > gapNormX) right = true;
      }
      return { left, right };
    };

    // Initial position a = 0.125 (col 41, normalized x = 0.125 / 5 = 0.025)
    const s1 = samplePlot3D(compiled, [0.125], 80, { min: 0, max: 6.5 })[0]!;
    const grid1 = buildSurfaceGridGeometry(THREE, s1, box, true);
    const border1 = buildSurfaceBorderGeometry(THREE, s1, box);
    const floor1 = buildFloorProjectionGeometry(THREE, s1, box, { min: 0, max: 6.5 }, "fresh");

    const g1Sides = assertNoSegmentCrossesNormX(grid1.getAttribute("position").array, 0.025);
    const b1Sides = assertNoSegmentCrossesNormX(border1.getAttribute("position").array, 0.025);
    expect(g1Sides).toEqual({ left: true, right: true });
    expect(b1Sides).toEqual({ left: true, right: true });
    for (let t = 0; t + 2 < floor1.getIndex()!.array.length; t += 3) {
      const cols = [
        floor1.getIndex()!.array[t]! % 81,
        floor1.getIndex()!.array[t + 1]! % 81,
        floor1.getIndex()!.array[t + 2]! % 81,
      ];
      expect(cols.includes(41)).toBe(false);
      expect(Math.min(...cols) < 41 && Math.max(...cols) > 41).toBe(false);
    }

    // Move hole via parameter a -> 1.125 (col 49, normalized x = 1.125 / 5 = 0.225): old gap closes, new gap opens with zero stale lines
    const s2 = samplePlot3D(compiled, [1.125], 80, { min: 0, max: 6.5 })[0]!;
    expect(s2.valid[40 * 81 + 41]).toBe(1);
    expect(s2.valid[40 * 81 + 49]).toBe(0);
    const grid2 = buildSurfaceGridGeometry(THREE, s2, box, true);
    const border2 = buildSurfaceBorderGeometry(THREE, s2, box);
    const floor2 = updateFloorProjectionGeometry(THREE, floor1, s2, box, { min: 0, max: 6.5 }, "fresh");

    const g2Sides = assertNoSegmentCrossesNormX(grid2.getAttribute("position").array, 0.225);
    const b2Sides = assertNoSegmentCrossesNormX(border2.getAttribute("position").array, 0.225);
    expect(g2Sides).toEqual({ left: true, right: true });
    expect(b2Sides).toEqual({ left: true, right: true });
    for (let t = 0; t + 2 < floor2.getIndex()!.array.length; t += 3) {
      const cols = [
        floor2.getIndex()!.array[t]! % 81,
        floor2.getIndex()!.array[t + 1]! % 81,
        floor2.getIndex()!.array[t + 2]! % 81,
      ];
      expect(cols.includes(49)).toBe(false);
      expect(Math.min(...cols) < 49 && Math.max(...cols) > 49).toBe(false);
    }

    // Detached 1-row valid strip with 0 surface triangles emits 0 floating grid/border segments
    const detached = surface([1, 1, 0, 0]);
    const detachedGrid = buildSurfaceGridGeometry(THREE, detached, box, true);
    const detachedBorder = buildSurfaceBorderGeometry(THREE, detached, box);
    expect(detachedGrid.getAttribute("position").count).toBe(0);
    expect(detachedBorder.getAttribute("position").count).toBe(0);

    grid1.dispose();
    border1.dispose();
    grid2.dispose();
    border2.dispose();
    floor2.dispose();
    detachedGrid.dispose();
    detachedBorder.dispose();
  });
});
