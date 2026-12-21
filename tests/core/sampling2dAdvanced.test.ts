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
import { resolveImplicitEdge } from "../../src/core/sampling/implicitEdge";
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

describe("S4.1a shared implicit edge resolver", () => {
  it("keeps linear root position identical across 1e-16, 1, and 1e16 scales", () => {
    // Edge straddling x = 0.03 on [-1, 1] with resolution 96 (dx = 2/96)
    const dx = 2 / 96;
    const x0 = -1 + 49 * dx; // ~0.0208333
    const x1 = -1 + 50 * dx; // ~0.0416667
    const expectedT = (0.03 - x0) / (x1 - x0);

    const results = [1e-16, 1, 1e16].map((scale) => {
      const f = (x: number) => scale * (x - 0.03);
      return resolveImplicitEdge(
        f(x0),
        f(x1),
        (t) => f(x0 + t * (x1 - x0)),
        LIMITS.implicitEdgeMaxIterations,
      );
    });

    for (const res of results) {
      expect(res.status).toBe("root");
      if (res.status === "root") {
        expect(Math.abs(res.t - expectedT)).toBeLessThan(1e-12);
        const rootX = x0 + res.t * (x1 - x0);
        expect(Math.abs(rootX - 0.03)).toBeLessThan(1e-12);
        expect(res.evaluations).toBe(1);
      }
    }
    if (results[0]?.status === "root" && results[1]?.status === "root" && results[2]?.status === "root") {
      expect(Math.abs(results[0].t - results[1].t)).toBeLessThan(1e-14);
      expect(Math.abs(results[2].t - results[1].t)).toBeLessThan(1e-14);
    }
  });

  it("rejects poles and jump discontinuities without mistaking narrow brackets for roots", () => {
    const dx = 2 / 96;
    const x0 = -1 + 49 * dx;
    const x1 = -1 + 50 * dx;

    // 1. Symmetric pole 1/(x - 0.03)
    const pole = resolveImplicitEdge(
      1 / (x0 - 0.03),
      1 / (x1 - 0.03),
      (t) => 1 / (x0 + t * (x1 - x0) - 0.03),
      64,
    );
    expect(pole.status).toBe("unresolved");
    if (pole.status === "unresolved") {
      expect(pole.reason).toBe("diverging");
      expect(pole.evaluations).toBeLessThanOrEqual(LIMITS.implicitEdgeMaxIterations);
    }

    // 2. Highly asymmetric pole near x0: 1/(x - 0.03) on [0.02999999, 1.0]
    const asymPole = resolveImplicitEdge(
      1 / (0.02999999 - 0.03),
      1 / (1.0 - 0.03),
      (t) => 1 / (0.02999999 + t * (1.0 - 0.02999999) - 0.03),
      64,
    );
    expect(asymPole.status).toBe("unresolved");
    if (asymPole.status === "unresolved") {
      expect(asymPole.reason).toBe("diverging");
    }

    // 3. Rational function (x - 0.2)/(x - 0.03): rejects pole edge near 0.03, confirms root edge near 0.2
    const rat = (x: number) => (x - 0.2) / (x - 0.03);
    const ratPole = resolveImplicitEdge(
      rat(x0),
      rat(x1),
      (t) => rat(x0 + t * (x1 - x0)),
      64,
    );
    expect(ratPole.status).toBe("unresolved");

    const rx0 = -1 + 57 * dx; // 0.1875
    const rx1 = -1 + 58 * dx; // 0.208333
    const ratRoot = resolveImplicitEdge(
      rat(rx0),
      rat(rx1),
      (t) => rat(rx0 + t * (rx1 - rx0)),
      64,
    );
    expect(ratRoot.status).toBe("root");
    if (ratRoot.status === "root") {
      const rootX = rx0 + ratRoot.t * (rx1 - rx0);
      expect(Math.abs(rootX - 0.2)).toBeLessThan(1e-7);
    }

    // 4. Symmetric and asymmetric jump discontinuities
    const step = resolveImplicitEdge(
      -1,
      1,
      (t) => (x0 + t * (x1 - x0) < 0.03 ? -1 : 1),
      64,
    );
    expect(step.status).toBe("unresolved");

    const asymStep = resolveImplicitEdge(
      -1e-8,
      1,
      (t) => (x0 + t * (x1 - x0) < 0.03 ? -1e-8 : 1),
      64,
    );
    expect(asymStep.status).toBe("unresolved");
  });

  it("handles reversed endpoints, exact hits, double zero, same sign, NaN, interior NaN, and exhausted budget deterministically", () => {
    // Reversed endpoints symmetry on nonlinear curve x^2 - 0.5 on [0.5, 1.0]
    const f = (x: number) => x * x - 0.5;
    const fwd = resolveImplicitEdge(f(0.5), f(1.0), (t) => f(0.5 + 0.5 * t), 32);
    const rev = resolveImplicitEdge(f(1.0), f(0.5), (t) => f(1.0 - 0.5 * t), 32);
    expect(fwd.status).toBe("root");
    expect(rev.status).toBe("root");
    if (fwd.status === "root" && rev.status === "root") {
      expect(Math.abs((1 - rev.t) - fwd.t)).toBeLessThan(1e-10);
      expect(Math.abs((0.5 + 0.5 * fwd.t) - Math.SQRT1_2)).toBeLessThan(1e-6);
    }

    // Exact endpoint hits & double zero
    expect(resolveImplicitEdge(0, 2, () => 999, 10)).toEqual({
      status: "root",
      t: 0,
      residual: 0,
      evaluations: 0,
      exactEndpoint: "start",
    });
    expect(resolveImplicitEdge(-3, 0, () => 999, 10)).toEqual({
      status: "root",
      t: 1,
      residual: 0,
      evaluations: 0,
      exactEndpoint: "end",
    });
    expect(resolveImplicitEdge(0, 0, () => 999, 10)).toEqual({
      status: "root",
      t: 0.5,
      residual: 0,
      evaluations: 0,
      exactEndpoint: "both",
    });

    // Same strict sign (including even-multiplicity (x-0.03)^2 straddling edge)
    expect(resolveImplicitEdge(1e-4, 2e-4, () => 0, 10)).toEqual({
      status: "none",
      evaluations: 0,
    });
    expect(resolveImplicitEdge(-5, -1, () => 0, 10)).toEqual({
      status: "none",
      evaluations: 0,
    });

    // Non-finite endpoints & interior NaN
    expect(resolveImplicitEdge(Number.NaN, 1, () => 0, 10)).toEqual({
      status: "unresolved",
      reason: "non-finite-endpoint",
      evaluations: 0,
    });
    expect(resolveImplicitEdge(-1, Number.POSITIVE_INFINITY, () => 0, 10)).toEqual({
      status: "unresolved",
      reason: "non-finite-endpoint",
      evaluations: 0,
    });
    expect(resolveImplicitEdge(-1, 1, () => Number.NaN, 10)).toEqual({
      status: "unresolved",
      reason: "non-finite-sample",
      evaluations: 1,
    });

    // Budget exhaustion: zero budget and tight budget on nonlinear curve
    expect(resolveImplicitEdge(-1, 1, () => 0, 0)).toEqual({
      status: "unresolved",
      reason: "budget-exhausted",
      evaluations: 0,
    });
    const tight = resolveImplicitEdge(f(0.0), f(2.0), (t) => f(2.0 * t), 1);
    expect(tight.status).toBe("unresolved");
    if (tight.status === "unresolved") {
      expect(tight.reason).toBe("budget-exhausted");
      expect(tight.evaluations).toBe(1);
    }

    // Steep continuous root tanh(200*(x - 0.03)) on [-1, 1] grid cell is still confirmed accurately
    const dx = 2 / 96;
    const x0 = -1 + 49 * dx;
    const x1 = -1 + 50 * dx;
    const steep = resolveImplicitEdge(
      Math.tanh(200 * (x0 - 0.03)),
      Math.tanh(200 * (x1 - 0.03)),
      (t) => Math.tanh(200 * (x0 + t * (x1 - x0) - 0.03)),
      LIMITS.implicitEdgeMaxIterations,
    );
    expect(steep.status).toBe("root");
    if (steep.status === "root") {
      expect(Math.abs(x0 + steep.t * (x1 - x0) - 0.03)).toBeLessThan(1e-7);
    }
  });
});

describe("S4.1b 2D implicit sampling with residual edge verification", () => {
  const unit = { min: -1, max: 1 };

  it("eliminates the 97-point fake line for 1/(x-0.03)=0 while preserving x-0.03=0, 1e-16*(x-0.03)=0, and (x-0.2)/(x-0.03)=0", () => {
    // 1. Pole: 1/(x - 0.03) = 0 -> 0 points, status = unresolved
    const pole = sampleImplicit2D(compileExpression("1/(x - 0.03)", ["x", "y"]), unit, unit, 0, 96, []);
    expect(pole.points.length).toBe(0);
    expect(pole.implicitMeta?.status).toBe("unresolved");
    expect(pole.implicitMeta?.unresolvedEdges).toBeGreaterThan(0);

    // 2. True root & 1e-16 / 1e16 scaled roots -> identical x = 0.03 within 1e-6
    const base = sampleImplicit2D(compileExpression("x - 0.03", ["x", "y"]), unit, unit, 0, 96, []);
    const tiny = sampleImplicit2D(compileExpression("1e-16*(x - 0.03)", ["x", "y"]), unit, unit, 0, 96, []);
    const huge = sampleImplicit2D(compileExpression("1e16*(x - 0.03)", ["x", "y"]), unit, unit, 0, 96, []);

    for (const c of [base, tiny, huge]) {
      const branches = splitBranches(c.points);
      expect(branches).toHaveLength(1);
      expect(branches[0]!.length).toBe(97);
      expect(c.implicitMeta?.status).toBe("detected");
      expect(c.implicitMeta?.unresolvedEdges).toBe(0);
      for (const [x] of branches[0]!) {
        expect(Math.abs(x - 0.03)).toBeLessThan(1e-6);
      }
    }
    expect(tiny.points.length).toBe(base.points.length);
    for (let i = 0; i < base.points.length; i += 1) {
      expect(Math.abs(tiny.points[i]! - base.points[i]!)).toBeLessThan(1e-12);
      expect(Math.abs(huge.points[i]! - base.points[i]!)).toBeLessThan(1e-12);
    }

    // 3. Rational: (x - 0.2)/(x - 0.03) = 0 -> keeps ONLY x = 0.2, excludes pole at 0.03
    const rational = sampleImplicit2D(
      compileExpression("(x - 0.2)/(x - 0.03)", ["x", "y"]),
      unit,
      unit,
      0,
      96,
      [],
    );
    const ratBranches = splitBranches(rational.points);
    expect(ratBranches).toHaveLength(1);
    expect(ratBranches[0]!.length).toBe(97);
    expect(rational.implicitMeta?.status).toBe("partial");
    expect(rational.implicitMeta?.unresolvedEdges).toBeGreaterThan(0);
    for (const [x] of ratBranches[0]!) {
      expect(Math.abs(x - 0.2)).toBeLessThan(1e-6);
    }

    // 4. Even-multiplicity same-sign root (x - 0.03)^2 = 0 -> empty (no false assertion)
    const evenRoot = sampleImplicit2D(
      compileExpression("(x - 0.03)^2", ["x", "y"]),
      unit,
      unit,
      0,
      96,
      [],
    );
    expect(evenRoot.points.length).toBe(0);
    expect(evenRoot.implicitMeta?.status).toBe("empty");
  });

  it("deduplicates exact grid vertices and preserves circles, shifted grids, and multiple resolutions", () => {
    // Diagonal y - x = 0 hits every grid vertex (i, i) exactly on [-1, 1] with res = 96 -> single stitched polyline
    const diag = sampleImplicit2D(compileExpression("y - x", ["x", "y"]), unit, unit, 0, 96, []);
    const diagBranches = splitBranches(diag.points);
    expect(diagBranches).toHaveLength(1);
    expect(diagBranches[0]!.length).toBe(97);
    for (const [x, y] of diagBranches[0]!) {
      expect(Math.abs(y - x)).toBeLessThan(1e-12);
    }

    // Shifted grid & multiple resolutions for circle x^2 + y^2 - 0.36 = 0
    for (const res of [24, 48, 96, 128]) {
      const shiftedX = { min: -1.013, max: 0.987 };
      const shiftedY = { min: -0.971, max: 1.029 };
      const circle = sampleImplicit2D(
        compileExpression("x^2 + y^2 - 0.36", ["x", "y"]),
        shiftedX,
        shiftedY,
        0,
        res,
        [],
      );
      const branches = splitBranches(circle.points);
      expect(branches).toHaveLength(1);
      const loop = branches[0]!;
      expect(Math.hypot(loop[0]![0] - loop[loop.length - 1]![0], loop[0]![1] - loop[loop.length - 1]![1])).toBeLessThan(1e-9);
      for (const [x, y] of loop) {
        expect(Math.abs(Math.hypot(x, y) - 0.6)).toBeLessThan(1e-5);
      }
      expect(circle.implicitMeta?.status).toBe("detected");
      expect(circle.implicitMeta?.edgeEvaluations).toBeLessThanOrEqual(LIMITS.maxImplicitEdgeEvals2D);
    }

    // Via real samplePlot2D entrypoint
    const compiled = parsePlot2D("implicit: (x-0.2)/(x-0.03)=0", () => ({
      implicit: "(x-0.2)/(x-0.03)=0",
      x: [-1, 1],
      yRange: [-1, 1],
    }));
    const sampled = samplePlot2D(compiled, [], compiled.spec.x, compiled.spec.y);
    expect(sampled[0]?.implicitMeta?.status).toBe("partial");
    expect(sampled[0]?.implicitMeta?.unresolvedEdges).toBeGreaterThan(0);
  });
});

describe("S4.2a isolated experimental 2D same-sign even-multiplicity root detection", () => {
  const unit = { min: -1, max: 1 };
  const expOpts = { experimentalSameSignRoots: true } as const;

  it("extracts a single line for (x-0.03)^2=0 and rejects positive offset (x-0.03)^2+1e-6=0", () => {
    // Baseline default path stays conservative (0 points, empty status)
    const baseline = sampleImplicit2D(compileExpression("(x - 0.03)^2", ["x", "y"]), unit, unit, 0, 96, []);
    expect(baseline.points.length).toBe(0);
    expect(baseline.implicitMeta?.status).toBe("empty");

    // Experimental path: single line at x = 0.03, no double lines
    const sq = sampleImplicit2D(compileExpression("(x - 0.03)^2", ["x", "y"]), unit, unit, 0, 96, [], expOpts);
    const sqBranches = splitBranches(sq.points);
    expect(sqBranches).toHaveLength(1);
    expect(sqBranches[0]!.length).toBe(97);
    for (const [x] of sqBranches[0]!) {
      expect(Math.abs(x - 0.03)).toBeLessThan(1e-6);
    }

    // Positive offset +1e-6: MUST NOT produce any fake line
    const posOffset = sampleImplicit2D(
      compileExpression("(x - 0.03)^2 + 1e-6", ["x", "y"]),
      unit,
      unit,
      0,
      96,
      [],
      expOpts,
    );
    expect(posOffset.points.length).toBe(0);

    // Negative sign -(x - 0.03)^2 = 0 and scaled 1e-16*(x - 0.03)^2 = 0 both work symmetrically
    const negSq = sampleImplicit2D(compileExpression("-(x - 0.03)^2", ["x", "y"]), unit, unit, 0, 96, [], expOpts);
    const negBranches = splitBranches(negSq.points);
    expect(negBranches).toHaveLength(1);
    for (const [x] of negBranches[0]!) {
      expect(Math.abs(x - 0.03)).toBeLessThan(1e-6);
    }

    const scaledSq = sampleImplicit2D(
      compileExpression("1e-16*(x - 0.03)^2", ["x", "y"]),
      unit,
      unit,
      0,
      96,
      [],
      expOpts,
    );
    expect(splitBranches(scaledSq.points)).toHaveLength(1);
  });

  it("handles shifted grids, oblique squared lines, squared circles, and preserves pole/constant-zero regressions", () => {
    // 1. Shifted grid on (x - 0.03)^2 = 0
    const shifted = sampleImplicit2D(
      compileExpression("(x - 0.03)^2", ["x", "y"]),
      { min: -1.013, max: 0.987 },
      { min: -0.971, max: 1.029 },
      0,
      96,
      [],
      expOpts,
    );
    const shiftedBranches = splitBranches(shifted.points);
    expect(shiftedBranches).toHaveLength(1);
    for (const [x] of shiftedBranches[0]!) {
      expect(Math.abs(x - 0.03)).toBeLessThan(1e-6);
    }

    // 2. Oblique line squared: (x + 0.7*y - 0.13)^2 = 0 vs +1e-6
    const oblique = sampleImplicit2D(
      compileExpression("(x + 0.7*y - 0.13)^2", ["x", "y"]),
      unit,
      unit,
      0,
      96,
      [],
      expOpts,
    );
    const obliqueBranches = splitBranches(oblique.points);
    expect(obliqueBranches).toHaveLength(1);
    expect(obliqueBranches[0]!.length).toBeGreaterThan(80);
    for (const [x, y] of obliqueBranches[0]!) {
      expect(Math.abs(x + 0.7 * y - 0.13)).toBeLessThan(1e-5);
    }
    const obliqueOffset = sampleImplicit2D(
      compileExpression("(x + 0.7*y - 0.13)^2 + 1e-6", ["x", "y"]),
      unit,
      unit,
      0,
      96,
      [],
      expOpts,
    );
    expect(obliqueOffset.points.length).toBe(0);

    // 3. Squared circle: (x^2 + y^2 - 0.25)^2 = 0 vs +1e-6
    const circleSq = sampleImplicit2D(
      compileExpression("(x^2 + y^2 - 0.25)^2", ["x", "y"]),
      unit,
      unit,
      0,
      96,
      [],
      expOpts,
    );
    const circleBranches = splitBranches(circleSq.points);
    expect(circleBranches).toHaveLength(1);
    const loop = circleBranches[0]!;
    expect(loop.length).toBeGreaterThan(100);
    expect(Math.hypot(loop[0]![0] - loop[loop.length - 1]![0], loop[0]![1] - loop[loop.length - 1]![1])).toBeLessThan(1e-9);
    for (const [x, y] of loop) {
      expect(Math.abs(Math.hypot(x, y) - 0.5)).toBeLessThan(1e-4);
    }
    const circleOffset = sampleImplicit2D(
      compileExpression("(x^2 + y^2 - 0.25)^2 + 1e-6", ["x", "y"]),
      unit,
      unit,
      0,
      96,
      [],
      expOpts,
    );
    expect(circleOffset.points.length).toBe(0);

    // 4. Regressions: constant zero, even-order pole, opposite-sign pole, and rational
    expect(sampleImplicit2D(compileExpression("0", ["x", "y"]), unit, unit, 0, 96, [], expOpts).points.length).toBe(0);
    expect(sampleImplicit2D(compileExpression("1/(x - 0.03)^2", ["x", "y"]), unit, unit, 0, 96, [], expOpts).points.length).toBe(0);
    expect(sampleImplicit2D(compileExpression("1/(x - 0.03)", ["x", "y"]), unit, unit, 0, 96, [], expOpts).points.length).toBe(0);
    const rat = sampleImplicit2D(compileExpression("(x - 0.2)/(x - 0.03)", ["x", "y"]), unit, unit, 0, 96, [], expOpts);
    const ratBranches = splitBranches(rat.points);
    expect(ratBranches).toHaveLength(1);
    for (const [x] of ratBranches[0]!) {
      expect(Math.abs(x - 0.2)).toBeLessThan(1e-6);
    }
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

  it("S3.2a: verifies exact left/right/midpoint/trapezoid geometry for x on [0,1] with n=2 and separates sum from reference status", () => {
    const xExpr = compileExpression("x", ["x"]);
    const dom: [ReturnType<typeof compileExpression>, ReturnType<typeof compileExpression>] = [
      compileExpression("0", []),
      compileExpression("1", []),
    ];
    const n2 = compileExpression("2", []);

    const left = sampleRiemann2D(xExpr, dom, n2, "left", []);
    const right = sampleRiemann2D(xExpr, dom, n2, "right", []);
    const midpoint = sampleRiemann2D(xExpr, dom, n2, "midpoint", []);
    const trapezoid = sampleRiemann2D(xExpr, dom, n2, "trapezoid", []);

    expect(left.sum).toBeCloseTo(0.25, 12);
    expect(right.sum).toBeCloseTo(0.75, 12);
    expect(midpoint.sum).toBeCloseTo(0.5, 12);
    expect(trapezoid.sum).toBeCloseTo(0.5, 12);
    for (const r of [left, right, midpoint, trapezoid]) {
      expect(r.sumStatus).toBe("valid");
      expect(r.validCellCount).toBe(2);
      expect(r.invalidCellCount).toBe(0);
      expect(r.reference.status).toBe("estimated");
      expect(r.reference.estimate).toBeCloseTo(0.5, 10);
      expect(r.reference.evaluations).toBeGreaterThan(0);
    }

    // Invalid domain: reversed bounds
    const reversed = sampleRiemann2D(
      xExpr,
      [compileExpression("1", []), compileExpression("0", [])],
      n2,
      "left",
      [],
    );
    expect(reversed.sumStatus).toBe("invalid-domain");
    expect(Number.isNaN(reversed.sum)).toBe(true);
    expect(reversed.reference.status).toBe("invalid-input");
    expect(reversed.reference.reason).toBe("invalid-domain");
    expect(reversed.reference.estimate).toBeNull();
    expect(Number.isNaN(reversed.error)).toBe(true);

    // Invalid single cell (1/x at x=0 with left rule): does NOT forge partial sum
    const invAtZero = sampleRiemann2D(
      compileExpression("1/x", ["x"]),
      dom,
      compileExpression("4", []),
      "left",
      [],
    );
    expect(invAtZero.cells[0]?.valid).toBe(false);
    expect(invAtZero.validCellCount).toBe(3);
    expect(invAtZero.invalidCellCount).toBe(1);
    expect(invAtZero.sumStatus).toBe("invalid-cell");
    expect(Number.isNaN(invAtZero.sum)).toBe(true);
    expect(Number.isNaN(invAtZero.error)).toBe(true);

    // Reference fails on interior pole x=0.5 while n=3 left cells (0, 1/3, 2/3) are all finite -> sum stays valid!
    const poleHalf = sampleRiemann2D(
      compileExpression("1/(x - 0.5)", ["x"]),
      dom,
      compileExpression("3", []),
      "left",
      [],
    );
    expect(poleHalf.sumStatus).toBe("valid");
    expect(poleHalf.validCellCount).toBe(3);
    expect(Number.isFinite(poleHalf.sum)).toBe(true);
    expect(poleHalf.reference.status).toBe("suspected-discontinuity");
    expect(poleHalf.reference.estimate).toBeNull();
    expect(Number.isNaN(poleHalf.referenceIntegral)).toBe(true);
    expect(Number.isNaN(poleHalf.error)).toBe(true);
  });

  it("S3.2b: rejects bogus 3.4808 for 1/(x-0.03) on [-1,1] while preserving valid discrete sum and accurate smooth integrals", () => {
    // 1. Key S3.2b defect: 1/(x - 0.03) on [-1, 1], left, n=10
    const pole = sampleRiemann2D(
      compileExpression("1/(x - 0.03)", ["x"]),
      [compileExpression("-1", []), compileExpression("1", [])],
      compileExpression("10", []),
      "left",
      [],
    );
    expect(pole.sumStatus).toBe("valid");
    expect(Number.isFinite(pole.sum)).toBe(true);
    expect(pole.sum).toBeCloseTo(-6.4263, 3);
    expect(pole.reference.status).toBe("suspected-discontinuity");
    expect(pole.reference.estimate).toBeNull();
    expect(Number.isNaN(pole.referenceIntegral)).toBe(true);
    expect(Number.isNaN(pole.error)).toBe(true);
    expect(pole.reference.evaluations).toBeLessThanOrEqual(LIMITS.maxReferenceIntegralEvals);

    // 2. Smooth controls: x^2 on [0,1] -> 1/3, sin(x) on [0,pi] -> 2
    const quad = sampleRiemann2D(
      compileExpression("x^2", ["x"]),
      [compileExpression("0", []), compileExpression("1", [])],
      compileExpression("10", []),
      "midpoint",
      [],
    );
    expect(quad.reference.status).toBe("estimated");
    expect(Math.abs((quad.reference.estimate ?? 0) - 1 / 3)).toBeLessThan(1e-6);
    expect(quad.reference.evaluations).toBeLessThanOrEqual(LIMITS.maxReferenceIntegralEvals);

    const sine = sampleRiemann2D(
      compileExpression("sin(x)", ["x"]),
      [compileExpression("0", []), compileExpression("pi", [])],
      compileExpression("10", []),
      "midpoint",
      [],
    );
    expect(sine.reference.status).toBe("estimated");
    expect(Math.abs((sine.reference.estimate ?? 0) - 2)).toBeLessThan(1e-6);
    expect(sine.reference.evaluations).toBeLessThanOrEqual(LIMITS.maxReferenceIntegralEvals);

    // 3. True zero integral (smooth odd function) vs symmetric pole (no principal value!)
    const oddSmooth = sampleRiemann2D(
      compileExpression("sin(x)", ["x"]),
      [compileExpression("-pi", []), compileExpression("pi", [])],
      compileExpression("8", []),
      "midpoint",
      [],
    );
    expect(oddSmooth.reference.status).toBe("estimated");
    expect(Math.abs(oddSmooth.reference.estimate ?? 1)).toBeLessThan(1e-8);

    const symmetricPole = sampleRiemann2D(
      compileExpression("1/x", ["x"]),
      [compileExpression("-1", []), compileExpression("1", [])],
      compileExpression("5", []),
      "left",
      [],
    );
    expect(symmetricPole.reference.status).toBe("suspected-discontinuity");
    expect(symmetricPole.reference.estimate).toBeNull();

    // 4. Endpoint singularity 1/sqrt(x) on [0, 1]
    const endpointSing = sampleRiemann2D(
      compileExpression("1/sqrt(x)", ["x"]),
      [compileExpression("0", []), compileExpression("1", [])],
      compileExpression("10", []),
      "right",
      [],
    );
    expect(endpointSing.sumStatus).toBe("valid");
    expect(endpointSing.reference.status).toBe("suspected-discontinuity");

    // 5. High-frequency smooth integral converges accurately; extreme oscillation hits budget cleanly
    const highFreq = sampleRiemann2D(
      compileExpression("sin(40*x)", ["x"]),
      [compileExpression("0", []), compileExpression("pi", [])],
      compileExpression("10", []),
      "midpoint",
      [],
    );
    expect(highFreq.reference.status).toBe("estimated");
    expect(Math.abs(highFreq.reference.estimate ?? 1)).toBeLessThan(1e-6);

    const budgetHit = sampleRiemann2D(
      compileExpression("sin(5000*x)", ["x"]),
      [compileExpression("0", []), compileExpression("10", [])],
      compileExpression("10", []),
      "midpoint",
      [],
    );
    expect(budgetHit.reference.status).toBe("budget-exhausted");
    expect(budgetHit.reference.estimate).toBeNull();
    expect(budgetHit.reference.evaluations).toBeLessThanOrEqual(LIMITS.maxReferenceIntegralEvals);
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

  it("S6.5b: refines where-condition crossing at exact origin for x vs -x, clips sqrt(x) strictly to x >= 0, and does not bridge 1/x jump discontinuity", () => {
    // 1. x vs -x with where: y1 >= y2 -> fills ONLY x >= 0 and starts right at origin (0, 0)
    const fPosX = compileExpression("x", ["x"]);
    const fNegX = compileExpression("-x", ["x"]);
    const halfFill = sampleFill2D(fPosX, fNegX, { min: -2, max: 2 }, [], { where: "y1>=y2" });
    expect(halfFill.polygons).toHaveLength(1);
    const pts = halfFill.polygons[0]!.points;
    let minX = Number.POSITIVE_INFINITY;
    for (let i = 0; i < pts.length; i += 2) {
      if (pts[i]! < minX) minX = pts[i]!;
    }
    expect(minX).toBeGreaterThanOrEqual(-1e-6);
    expect(Math.abs(minX)).toBeLessThan(1e-4);

    // 2. sqrt(x) vs 0 on [-2, 2] -> zero fill on negative half-axis and snaps cleanly to x = 0 edge
    const fSqrt = compileExpression("sqrt(x)", ["x"]);
    const fZero = compileExpression("0", ["x"]);
    const sqrtFill = sampleFill2D(fSqrt, fZero, { min: -2, max: 2 }, []);
    expect(sqrtFill.polygons).toHaveLength(1);
    const sPts = sqrtFill.polygons[0]!.points;
    let sqrtMinX = Number.POSITIVE_INFINITY;
    for (let i = 0; i < sPts.length; i += 2) {
      expect(Number.isFinite(sPts[i]!)).toBe(true);
      expect(Number.isFinite(sPts[i + 1]!)).toBe(true);
      expect(sPts[i]!).toBeGreaterThanOrEqual(-1e-9);
      if (sPts[i]! < sqrtMinX) sqrtMinX = sPts[i]!;
    }
    expect(sqrtMinX).toBeLessThan(0.01);

    // 3. Discontinuous step/pole: 1/x vs 0 with y1 >= y2 must NOT synthesize a fake crossing point at y=0
    const fInv = compileExpression("1 / (x - 0.003)", ["x"]);
    const invFill = sampleFill2D(fInv, fZero, { min: -1, max: 1 }, [], { where: "y1>=y2" });
    for (const poly of invFill.polygons) {
      for (let i = 0; i < poly.points.length; i += 2) {
        expect(poly.points[i]!).toBeGreaterThan(0.003);
      }
    }
  });

  it("S6.5c: verifies f(x)=x on [-1,1] n=4 across all four Riemann methods (left=-0.5, right=0.5, midpoint=0, trapezoid=0) plus n=1 and n=256", () => {
    const fx = compileExpression("x", ["x"]);
    const dom: [ReturnType<typeof compileExpression>, ReturnType<typeof compileExpression>] = [
      compileExpression("-1", []),
      compileExpression("1", []),
    ];
    const n4 = compileExpression("4", []);
    const left = sampleRiemann2D(fx, dom, n4, "left", []);
    const right = sampleRiemann2D(fx, dom, n4, "right", []);
    const mid = sampleRiemann2D(fx, dom, n4, "midpoint", []);
    const trap = sampleRiemann2D(fx, dom, n4, "trapezoid", []);

    expect(left.sum).toBeCloseTo(-0.5, 9);
    expect(right.sum).toBeCloseTo(0.5, 9);
    expect(mid.sum).toBeCloseTo(0, 9);
    expect(trap.sum).toBeCloseTo(0, 9);
    expect(left.cells.map((c) => c.yLeft)).toEqual([-1, -0.5, 0, 0.5]);
    expect(right.cells.map((c) => c.yRight)).toEqual([-0.5, 0, 0.5, 1]);

    // n=1 trapezoid crosses zero (yLeft=-1, yRight=+1), sum=0; n=256 converges cleanly
    const trap1 = sampleRiemann2D(fx, dom, compileExpression("1", []), "trapezoid", []);
    expect(trap1.sum).toBeCloseTo(0, 9);
    expect(trap1.cells[0]?.yLeft).toBe(-1);
    expect(trap1.cells[0]?.yRight).toBe(1);

    const trap256 = sampleRiemann2D(fx, dom, compileExpression("256", []), "trapezoid", []);
    expect(trap256.cells.filter((c) => c.valid)).toHaveLength(256);
    expect(trap256.sum).toBeCloseTo(0, 9);
  });

  it("S6.5d: skips zero vector field (0,0) with zero arrows and preserves exact direction components", () => {
    const z = compileExpression("0", ["x", "y"]);
    const zeroVf = sampleVectorField2D(z, z, { min: -2, max: 2 }, { min: -2, max: 2 }, [], { density: 8 });
    expect(zeroVf.arrows).toHaveLength(0);
    expect(zeroVf.maxMagnitude).toBe(0);

    const rotDx = compileExpression("-y", ["x", "y"]);
    const rotDy = compileExpression("x", ["x", "y"]);
    const rotVf = sampleVectorField2D(rotDx, rotDy, { min: -4, max: 4 }, { min: -1, max: 1 }, [], { density: 9 });
    // Arrows on positive x-axis (x > 0, y ≈ 0) must have dx ≈ 0, dy > 0
    const onPosX = rotVf.arrows.filter((a) => a.x > 0 && Math.abs(a.y) < 0.05);
    expect(onPosX.length).toBeGreaterThan(0);
    for (const a of onPosX) {
      expect(Math.abs(a.dx)).toBeLessThan(0.05);
      expect(a.dy).toBeGreaterThan(0);
    }
  });
});
