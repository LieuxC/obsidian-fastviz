import { describe, expect, it } from "vitest";
import { parsePlot2D } from "../../src/core/config/plot2dConfig";
import { plot2dToYamlObject } from "../../src/core/config/serialize";
import { compileExpression } from "../../src/core/expr";
import {
  buildPlot2DReadouts,
  resamplePlot2D,
  samplePlot2D,
  samplePlot2DFills,
  samplePlot2DRiemann,
  samplePlot2DVectorField,
  type Plot2DModel,
} from "../../src/core/runtime/plotModel";
import {
  sampleFill2D,
  sampleParametric2D,
  samplePolar2D,
  sampleRiemann2D,
} from "../../src/core/sampling/curve2d";
import { LIMITS } from "../../src/core/sampling/limits";
import { sampleImplicit2D } from "../../src/core/sampling/marchingSquares2d";
import { sampleVectorField2D } from "../../src/core/sampling/vectorField2d";

function splitBranches(points: Float64Array): Array<Array<[number, number]>> {
  const branches: Array<Array<[number, number]>> = [];
  let current: Array<[number, number]> = [];
  for (let i = 0; i + 1 < points.length; i += 2) {
    const x = points[i]!;
    const y = points[i + 1]!;
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      if (current.length > 0) {
        branches.push(current);
        current = [];
      }
      continue;
    }
    current.push([x, y]);
  }
  if (current.length > 0) branches.push(current);
  return branches;
}

describe("adaptive parametric & polar sampling", () => {
  it("keeps straight parametric lines minimal while subdividing curved Lissajous figures within sample cap", () => {
    const line = sampleParametric2D(
      compileExpression("t", ["t"]),
      compileExpression("2*t + 1", ["t"]),
      { min: -5, max: 5 },
      [],
      { x: { min: -5, max: 5 }, y: { min: -10, max: 12 } },
    );
    expect(line.points.length / 2).toBe(LIMITS.initialParametricSamples2D + 1);

    const lissajous = sampleParametric2D(
      compileExpression("sin(7*t)", ["t"]),
      compileExpression("sin(6*t)", ["t"]),
      { min: 0, max: 2 * Math.PI },
      [],
      { x: { min: -1.5, max: 1.5 }, y: { min: -1.5, max: 1.5 } },
    );
    const sampleCount = lissajous.points.length / 2;
    expect(sampleCount).toBeGreaterThan(LIMITS.initialParametricSamples2D * 4);
    expect(sampleCount).toBeLessThanOrEqual(LIMITS.maxSamples2D);
  });

  it("inserts breaks at parametric discontinuities like tan(t)", () => {
    const curve = sampleParametric2D(
      compileExpression("t", ["t"]),
      compileExpression("tan(t)", ["t"]),
      { min: -Math.PI, max: Math.PI },
      [],
      { x: { min: -Math.PI, max: Math.PI }, y: { min: -5, max: 5 } },
    );
    const branches = splitBranches(curve.points);
    expect(branches.length).toBeGreaterThanOrEqual(3);
  });

  it("samples polar cardioid r = 1 + cos(theta) accurately and supports both theta and t", () => {
    const cardioid = samplePolar2D(
      compileExpression("1 + cos(theta)", ["theta", "t"]),
      { min: 0, max: 2 * Math.PI },
      [],
      { x: { min: -1, max: 2.5 }, y: { min: -2, max: 2 } },
      2,
    );
    expect(cardioid.points[0]).toBeCloseTo(2, 4);
    expect(cardioid.points[1]).toBeCloseTo(0, 4);
    let minX = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    for (let i = 0; i + 1 < cardioid.points.length; i += 2) {
      const x = cardioid.points[i]!;
      const y = cardioid.points[i + 1]!;
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
    }
    expect(maxX).toBeCloseTo(2, 2);
    expect(minX).toBeCloseTo(-0.25, 2);
  });

  it("skips re-evaluating view-independent parametric/polar curves on view-only pan resampling", () => {
    const compiled = parsePlot2D("y: ...", () => ({
      y: "sin(a * x)",
      parametric: { x: "a * cos(t)", y: "sin(t)", t: [0, "2*pi"] },
      polar: "a + cos(theta)",
      implicit: "x^2 + y^2 = a^2",
      params: { a: [1, 3, 2] },
      x: [-4, 4],
      yRange: [-4, 4],
    }));

    const paramValues = [2];
    const xView = { min: -4, max: 4 };
    const yView = { min: -4, max: 4 };
    const model: Plot2DModel = {
      kind: "plot",
      key: "k",
      sourceHash: "h",
      compiled,
      paramValues,
      styleOverride: null,
      hiddenCurves: new Set(),
      xView,
      yView,
      initialView: { x: { ...xView }, y: { ...yView } },
      data: samplePlot2D(compiled, paramValues, xView, yView),
      vectorsData: [],
      pointsData: [],
      fillsData: [],
      riemannData: null,
      vectorFieldData: null,
      userSeeds: [],
    };

    const fnBefore = model.data[0];
    const paramBefore = model.data[1];
    const polarBefore = model.data[2];
    const implicitBefore = model.data[3];

    // View-only pan
    model.xView = { min: -2, max: 6 };
    resamplePlot2D(model, "view");
    expect(model.data[0]).not.toBe(fnBefore);
    expect(model.data[1]).toBe(paramBefore);
    expect(model.data[2]).toBe(polarBefore);
    expect(model.data[3]).not.toBe(implicitBefore);

    // Parameter update resamples everything
    model.paramValues = [1.5];
    resamplePlot2D(model, "params");
    expect(model.data[1]).not.toBe(paramBefore);
    expect(model.data[2]).not.toBe(polarBefore);
  });
});

describe("Marching Squares 2D implicit contours", () => {
  it("extracts a circle x^2 + y^2 = 4 as a single stitched closed loop with high accuracy", () => {
    const expr = compileExpression("x^2 + y^2 - 4", ["x", "y"]);
    const curve = sampleImplicit2D(expr, { min: -3, max: 3 }, { min: -3, max: 3 }, 0, 96, []);
    const branches = splitBranches(curve.points);
    expect(branches).toHaveLength(1);
    const loop = branches[0]!;
    expect(loop.length).toBeGreaterThan(100);

    // Closed loop: first and last vertex coincide
    const first = loop[0]!;
    const last = loop[loop.length - 1]!;
    expect(Math.hypot(first[0] - last[0], first[1] - last[1])).toBeLessThan(1e-9);

    // Every contour vertex lies accurately on r = 2
    let maxRadiusErr = 0;
    for (const [x, y] of loop) {
      maxRadiusErr = Math.max(maxRadiusErr, Math.abs(Math.hypot(x, y) - 2));
    }
    expect(maxRadiusErr).toBeLessThan(0.01);
  });

  it("extracts a hyperbola x^2 - y^2 = 1 as two separate branches", () => {
    const expr = compileExpression("x^2 - y^2 - 1", ["x", "y"]);
    const curve = sampleImplicit2D(expr, { min: -3, max: 3 }, { min: -3, max: 3 }, 0, 64, []);
    const branches = splitBranches(curve.points);
    expect(branches).toHaveLength(2);
    const hasLeft = branches.some((b) => b.every(([x]) => x < 0));
    const hasRight = branches.some((b) => b.every(([x]) => x > 0));
    expect(hasLeft).toBe(true);
    expect(hasRight).toBe(true);
  });

  it("disambiguates Marching Squares saddle cells (Case 5 / 10) using cell-center evaluation", () => {
    // At odd resolution 25 on [-1, 1] x [-1, 1], the central cell straddles (0, 0) symmetrically:
    // corners are at (±1/25, ±1/25), so x*y has signs: (+, -, +, -) -> saddle case 5!
    const expr = compileExpression("x * y", ["x", "y"]);

    // For x*y - 0.0005 = 0 (iso = +0.0005): center value is -0.0005 < 0 -> separates Q1 & Q3 positive corners
    const posIso = sampleImplicit2D(expr, { min: -1, max: 1 }, { min: -1, max: 1 }, 0.0005, 25, []);
    const posBranches = splitBranches(posIso.points);
    expect(posBranches).toHaveLength(2);
    expect(posBranches.every((b) => b.every(([x, y]) => x * y > 0))).toBe(true);

    // For x*y - (-0.0005) = 0 (iso = -0.0005): center value is +0.0005 > 0 -> separates Q2 & Q4 negative corners
    const negIso = sampleImplicit2D(expr, { min: -1, max: 1 }, { min: -1, max: 1 }, -0.0005, 25, []);
    const negBranches = splitBranches(negIso.points);
    expect(negBranches).toHaveLength(2);
    expect(negBranches.every((b) => b.every(([x, y]) => x * y < 0))).toBe(true);
  });
});

describe("fill regions & definite integral Riemann sums", () => {
  it("clips shaded fill regions cleanly according to where condition and parameter domain", () => {
    const fillPos = sampleFill2D(
      compileExpression("sin(x)", ["x"]),
      compileExpression("0", ["x"]),
      { min: 0, max: 2 * Math.PI },
      [],
      { where: "y1>=y2" },
    );
    expect(fillPos.polygons).toHaveLength(1);
    const pts = fillPos.polygons[0]!.points;
    for (let i = 0; i + 1 < pts.length; i += 2) {
      expect(pts[i]!).toBeGreaterThanOrEqual(-1e-6);
      expect(pts[i]!).toBeLessThanOrEqual(Math.PI + 1e-2);
      expect(pts[i + 1]!).toBeGreaterThanOrEqual(-1e-6);
    }

    const fillNeg = sampleFill2D(
      compileExpression("sin(x)", ["x"]),
      compileExpression("0", ["x"]),
      { min: 0, max: 2 * Math.PI },
      [],
      { where: "y1<=y2" },
    );
    expect(fillNeg.polygons).toHaveLength(1);
  });

  it("computes Riemann sums (left/right/midpoint/trapezoid) and accurate 128-panel Simpson integral", () => {
    const sinExpr = compileExpression("sin(x)", ["x", "N"]);
    const domain: [ReturnType<typeof compileExpression>, ReturnType<typeof compileExpression>] = [
      compileExpression("0", ["N"]),
      compileExpression("pi", ["N"]),
    ];
    const nExpr = compileExpression("N", ["N"]);

    const left10 = sampleRiemann2D(sinExpr, domain, nExpr, "left", [10]);
    const right10 = sampleRiemann2D(sinExpr, domain, nExpr, "right", [10]);
    const mid10 = sampleRiemann2D(sinExpr, domain, nExpr, "midpoint", [10]);
    const trap10 = sampleRiemann2D(sinExpr, domain, nExpr, "trapezoid", [10]);
    const mid100 = sampleRiemann2D(sinExpr, domain, nExpr, "midpoint", [100]);

    // ∫_0^π sin(x) dx = 2
    expect(left10.referenceIntegral).toBeCloseTo(2, 8);
    expect(left10.cells).toHaveLength(10);
    expect(right10.sum).toBeCloseTo(left10.sum, 6); // symmetric integrand on [0, pi]
    expect(trap10.sum).toBeCloseTo(left10.sum, 6);
    expect(mid10.sum).toBeGreaterThan(2); // concave down -> midpoint overestimates
    expect(mid10.error).toBeCloseTo(Math.abs(mid10.sum - 2), 6);
    expect(mid100.error).toBeLessThan(mid10.error / 50);

    // Cubic polynomial x^3 on [0, 2] -> exact integral 4 via Simpson
    const cubic = sampleRiemann2D(
      compileExpression("x^3", ["x"]),
      [compileExpression("0", []), compileExpression("2", [])],
      compileExpression("16", []),
      "trapezoid",
      [],
    );
    expect(cubic.referenceIntegral).toBeCloseTo(4, 12);
    expect(cubic.sum).toBeGreaterThan(4); // convex -> trapezoid overestimates
  });

  it("exposes S_n, ∫f(x)dx, and |误差| via buildPlot2DReadouts", () => {
    const compiled = parsePlot2D("riemann: ...", () => ({
      riemann: { expr: "x^2", domain: [0, 3], n: 12, method: "midpoint" },
    }));
    const model: Plot2DModel = {
      kind: "plot",
      key: "r",
      sourceHash: "h",
      compiled,
      paramValues: [],
      styleOverride: null,
      hiddenCurves: new Set(),
      xView: { min: 0, max: 3 },
      yView: { min: 0, max: 9 },
      initialView: { x: { min: 0, max: 3 }, y: { min: 0, max: 9 } },
      data: [],
      vectorsData: [],
      pointsData: [],
      fillsData: samplePlot2DFills(compiled, [], { min: 0, max: 3 }),
      riemannData: samplePlot2DRiemann(compiled, []),
      vectorFieldData: null,
      userSeeds: [],
    };
    const readouts = buildPlot2DReadouts(model);
    expect(readouts.map((r) => r.label)).toEqual(["S_n", "∫f(x)dx", "|误差|"]);
    expect(readouts[1]?.value).toBeCloseTo(9, 10);
    expect(readouts[2]?.value).toBeLessThan(0.05);
  });
});

describe("2D vector field & RK4 streamlines", () => {
  it("samples arrows and traces accurate closed RK4 circular orbits for (-y, x)", () => {
    const dx = compileExpression("-y", ["x", "y"]);
    const dy = compileExpression("x", ["x", "y"]);
    const vf = sampleVectorField2D(dx, dy, { min: -3, max: 3 }, { min: -3, max: 3 }, [], {
      density: 12,
      streamlines: true,
      seeds: [[2, 0]],
      userSeeds: [[1, 0]],
    });

    expect(vf.arrows.length).toBe(12 * 12);
    expect(vf.streamlines).toHaveLength(2);
    expect(vf.streamlines[0]?.isUserSeed).toBe(false);
    expect(vf.streamlines[1]?.isUserSeed).toBe(true);

    // Every point on the RK4 orbit starting at (2, 0) preserves radius r = 2 accurately
    const orbit = vf.streamlines[0]!.points;
    expect(orbit.length / 2).toBeGreaterThan(30);
    for (let i = 0; i + 1 < orbit.length; i += 2) {
      const r = Math.hypot(orbit[i]!, orbit[i + 1]!);
      expect(Math.abs(r - 2)).toBeLessThan(0.01);
    }
  });

  it("terminates auto streamlines cleanly at sinks and viewport boundaries", () => {
    const dx = compileExpression("-x", ["x", "y"]);
    const dy = compileExpression("-y", ["x", "y"]);
    const vf = sampleVectorField2D(dx, dy, { min: -2, max: 2 }, { min: -2, max: 2 }, [], {
      density: 10,
      streamlines: true,
    });
    expect(vf.streamlines.length).toBeGreaterThan(0);
    for (const s of vf.streamlines) {
      expect(s.points.length / 2).toBeLessThanOrEqual(500);
      for (let i = 0; i < s.points.length; i += 1) {
        expect(Number.isFinite(s.points[i]!)).toBe(true);
      }
    }
  });

  it("round-trips vectorField config through parsePlot2D, samplePlot2DVectorField, and serialize", () => {
    const parsed = parsePlot2D("vectorField: ...", () => ({
      vectorField: { dx: "y", dy: "-a * x", density: 10, streamlines: true },
      params: { a: [0.5, 4, 1] },
      x: [-2, 2],
      yRange: [-2, 2],
    }));
    const sampled = samplePlot2DVectorField(parsed, [2], { min: -2, max: 2 }, { min: -2, max: 2 }, [[1, 0]]);
    expect(sampled).not.toBeNull();
    expect(sampled!.streamlines.some((s) => s.isUserSeed)).toBe(true);
    const yaml = plot2dToYamlObject(parsed.spec);
    expect(yaml.vectorField).toEqual({ dx: "y", dy: "-a * x", density: 10, streamlines: true });
  });
});
