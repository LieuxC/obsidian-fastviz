import { describe, expect, it } from "vitest";
import { parsePlot3D } from "../../src/core/config/plot3dConfig";
import { parsePlot2D } from "../../src/core/config/plot2dConfig";
import {
  automaticPlot2DXRange,
  automaticPlot2DYRange,
  computeStablePlot3DZRange,
  evaluateReadouts,
  resolvePlot3DBounds,
  samplePlot2D,
  samplePlot2DExtras,
  samplePlot3D,
  samplePlot3DExtras,
} from "../../src/core/runtime/plotModel";

describe("3D model resampling", () => {
  it("samples the current parameter values at the requested resolution", () => {
    const compiled = parsePlot3D("z: a*x", () => ({
      z: "a*x",
      x: [-1, 1],
      y: [-1, 1],
      params: { a: [0, 2, 1] },
      resolution: 10,
    }));

    const preview = samplePlot3D(compiled, [1], 20);
    const committed = samplePlot3D(compiled, [2], 10);
    expect(preview[0]?.nu).toBe(21);
    expect(preview[0]?.nv).toBe(21);
    expect(committed[0]?.nu).toBe(11);
    expect(committed[0]?.positions[committed[0]!.positions.length - 1]).toBeCloseTo(2);
  });

  it("locks a stable parameter-envelope zRange and samples per-surface resolution, curves, and points", () => {
    const compiled = parsePlot3D("z: a*(x^2+y^2)", () => ({
      z: "a*(x^2+y^2)",
      x: [-1, 1],
      y: [-1, 1],
      parametric: [{ x: "x0+0.25*u", y: "0.25*v", z: 0, u: [0, 1], v: [0, 1], resolution: 4 }],
      curves: [{ x: "x0", y: 0, z: "t*a*x0^2", t: [0, 1], dashed: true }],
      points: [{ x: "x0", y: 0, z: "a*x0^2" }],
      params: {
        a: { min: 0, max: 1.5, value: 0.8, step: 0.05 },
        x0: { min: -0.5, max: 0.5, value: 0.5, step: 0.05 },
      },
      resolution: 40,
    }));

    const stableZ = computeStablePlot3DZRange(compiled);
    expect(stableZ).not.toBeNull();
    expect(stableZ!.max).toBeGreaterThan(2.5);

    const atSmallA = samplePlot3D(compiled, [0.1, 0.5], 40, stableZ);
    expect(atSmallA[0]?.nu).toBe(41);
    expect(atSmallA[1]?.nu).toBe(5); // per-surface resolution: 4 -> 5 vertices per side
    expect(atSmallA[0]?.zRange).toEqual(stableZ);

    const extras = samplePlot3DExtras(compiled, [0.8, 0.5]);
    expect(extras.curves).toHaveLength(1);
    expect(extras.points[0]).toEqual({ x: 0.5, y: 0, z: 0.2, valid: true });
  });
});

describe("2D model sampling", () => {
  it("resamples functions and computes the initial automatic y range", () => {
    const compiled = parsePlot2D("y: [sin(x), a*x]", () => ({
      y: ["sin(x)", "a*x"],
      x: [-2, 2],
      params: { a: [0, 2, 1] },
    }));
    const data = samplePlot2D(compiled, [1], compiled.spec.x, null);
    const yRange = automaticPlot2DYRange(data);
    const current = samplePlot2D(compiled, [2], { min: -1, max: 1 }, yRange);
    expect(data).toHaveLength(2);
    expect(yRange.min).toBeLessThan(yRange.max);
    expect(current[1]?.points[0]).toBeCloseTo(-1);
    expect(current[1]?.points[1]).toBeCloseTo(-2);
  });

  it("samples parametric curves using their declared t range", () => {
    const compiled = parsePlot2D("parametric: [{x: sin(t), y: cos(t), t: [-pi, pi]}]", () => ({
      parametric: [{ x: "sin(t)", y: "cos(t)", t: [-Math.PI, Math.PI] }],
    }));
    const [curve] = samplePlot2D(compiled, [], compiled.spec.x, { min: -2, max: 2 });
    expect(curve?.points.length).toBeGreaterThan(2000);
    expect(curve?.points[0]).toBeCloseTo(0);
    expect(curve?.points[1]).toBeCloseTo(-1);
    expect(curve?.points.at(-1)).toBeCloseTo(-1);

    const xAuto = automaticPlot2DXRange([curve!]);
    expect(xAuto.min).toBeCloseTo(-1.05, 1);
    expect(xAuto.max).toBeCloseTo(1.05, 1);
  });

  it("includes 3D vectors in stable zRange and resolvePlot3DBounds for surface-less scenes", () => {
    const compiled = parsePlot3D("vectors: ...", () => ({
      x: [-2, 2],
      y: [-2, 2],
      vectors: [
        { x: 0, y: 0, z: 1, dx: "a", dy: 0, dz: "2*a" },
      ],
      params: { a: [0, 5, 2] },
    }));

    const stableZ = computeStablePlot3DZRange(compiled);
    expect(stableZ).not.toBeNull();
    expect(stableZ!.min).toBeLessThanOrEqual(1);
    expect(stableZ!.max).toBeGreaterThanOrEqual(11);

    const extras = samplePlot3DExtras(compiled, [4]);
    expect(extras.vectors).toEqual([{ x: 0, y: 0, z: 1, dx: 4, dy: 0, dz: 8, valid: true }]);

    const bounds = resolvePlot3DBounds(
      compiled.spec,
      [],
      extras.curves,
      extras.points,
      extras.vectors,
      stableZ,
    );
    expect(bounds.x).toEqual({ min: -2, max: 4 });
    expect(bounds.y).toEqual({ min: -2, max: 2 });
    expect(bounds.z).toEqual(stableZ);
  });

  it("evaluates readouts and computes 2D auto-ranges covering vectors and points", () => {
    const compiled = parsePlot2D("vectors: ...", () => ({
      vectors: [{ x: -1, y: 0, dx: "a", dy: 4 }],
      points: [{ x: 6, y: -3 }],
      params: { a: [-2, 5, 3] },
      readout: [
        { label: "长度", expr: "sqrt(a^2+16)", precision: 2 },
        { label: "负零", expr: "-0.00001", precision: 2 },
        { label: "简洁", expr: "a/2" },
        { label: "奇异", expr: "1/(a-3)" },
      ],
    }));

    const extras = samplePlot2DExtras(compiled, [3]);
    expect(extras.vectors).toEqual([{ x: -1, y: 0, dx: 3, dy: 4, valid: true }]);
    expect(extras.points).toEqual([{ x: 6, y: -3, valid: true }]);

    const xAuto = automaticPlot2DXRange([], extras.vectors, extras.points);
    const yAuto = automaticPlot2DYRange([], extras.vectors, extras.points);
    expect(xAuto.min).toBeLessThan(-1);
    expect(xAuto.max).toBeGreaterThan(6);
    expect(yAuto.min).toBeLessThan(-3);
    expect(yAuto.max).toBeGreaterThan(4);

    const readouts = evaluateReadouts(compiled.readout, [3]);
    expect(readouts).toEqual([
      { label: "长度", value: 5, formatted: "5.00" },
      { label: "负零", value: -0.00001, formatted: "0.00" },
      { label: "简洁", value: 1.5, formatted: "1.5" },
      { label: "奇异", value: Number.POSITIVE_INFINITY, formatted: "—" },
    ]);
  });
});
