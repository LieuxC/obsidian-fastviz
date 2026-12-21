import { describe, expect, it } from "vitest";
import { FastVizError } from "../../src/core/errors";
import { compileExpression } from "../../src/core/expr";
import { autoRange, finalizeSurfaces } from "../../src/core/sampling/autoRange";
import {
  computeAdaptiveReferenceIntegral,
  sampleFunction2D,
  samplePoint2D,
  sampleVector2D,
} from "../../src/core/sampling/curve2d";
import { sampleExplicit, sampleParametric, sampleVector3D } from "../../src/core/sampling/surface";

describe("3D surface sampling", () => {
  it("samples a finite explicit surface into a (resolution + 1) grid", () => {
    const expr = compileExpression("sin(x)*cos(y)", ["x", "y"]);
    const raw = sampleExplicit(expr, { min: -5, max: 5 }, { min: -5, max: 5 }, 10, []);
    expect(raw.nu).toBe(11);
    expect(raw.nv).toBe(11);
    expect(raw.positions.length).toBe(11 * 11 * 3);
    expect(raw.valid.every((value) => value === 1)).toBe(true);
  });

  it("clips spikes while retaining ordinary values", () => {
    const expr = compileExpression("1/(x^2+y^2)", ["x", "y"]);
    const raw = sampleExplicit(expr, { min: -1, max: 1 }, { min: -1, max: 1 }, 20, []);
    const [surface] = finalizeSurfaces([raw], null);
    expect(surface).toBeDefined();
    if (surface === undefined) throw new Error("Expected finalized surface");

    const center = 10 * raw.nu + 10;
    const nearCenter = 10 * raw.nu + 11;
    expect(surface.valid[center]).toBe(0);
    expect(surface.valid[nearCenter]).toBe(0);
    expect(surface.valid.some((value) => value === 1)).toBe(true);
    expect(surface.zRange.min).toBeLessThan(surface.zRange.max);
  });

  it("samples parametric surfaces and marks any non-finite coordinate invalid", () => {
    const x = compileExpression("u", ["u", "v"]);
    const y = compileExpression("v", ["u", "v"]);
    const z = compileExpression("1/(u^2+v^2)", ["u", "v"]);
    const raw = sampleParametric(
      x,
      y,
      z,
      { min: -1, max: 1 },
      { min: -1, max: 1 },
      10,
      [],
    );
    expect(raw.positions.length).toBe(11 * 11 * 3);
    expect(raw.valid[5 * 11 + 5]).toBe(0);
    expect(raw.valid.some((value) => value === 1)).toBe(true);
  });

  it("rejects resolution above the hard limit", () => {
    const expr = compileExpression("x+y", ["x", "y"]);
    expect(() => sampleExplicit(expr, { min: -1, max: 1 }, { min: -1, max: 1 }, 201, []))
      .toThrowError(expect.objectContaining({ code: "CONFIG_LIMIT" }));
  });

  it("uses a shared fixed z range and computes bounds from valid vertices", () => {
    const first = sampleExplicit(
      compileExpression("x+y", ["x", "y"]),
      { min: -1, max: 1 },
      { min: -1, max: 1 },
      10,
      [],
    );
    const second = sampleExplicit(
      compileExpression("x-y", ["x", "y"]),
      { min: -1, max: 1 },
      { min: -1, max: 1 },
      10,
      [],
    );
    const finalized = finalizeSurfaces([first, second], { min: -3, max: 3 });
    expect(finalized[0]?.zRange).toEqual({ min: -3, max: 3 });
    expect(finalized[1]?.zRange).toEqual({ min: -3, max: 3 });
    expect(finalized[0]?.bounds.x).toEqual({ min: -1, max: 1 });
    expect(finalized[0]?.bounds.y).toEqual({ min: -1, max: 1 });
    expect(first.valid.every((value) => value === 1)).toBe(true);
  });
});

describe("automatic value range", () => {
  it("expands a constant range by one on each side", () => {
    expect(autoRange([5, 5, 5], null)).toEqual({ min: 4, max: 6 });
  });

  it("falls back when there are no valid finite values", () => {
    expect(autoRange([], null)).toEqual({ min: -1, max: 1 });
    expect(autoRange([1, Number.NaN, 3], [0, 1, 0])).toEqual({ min: -1, max: 1 });
  });

  it("filters masks and non-finite values before percentile padding", () => {
    expect(autoRange([0, 10, 20, Number.POSITIVE_INFINITY], [1, 0, 1, 1], 0, 1))
      .toEqual({ min: -1, max: 21 });
  });

  it("rejects invalid percentile arguments", () => {
    expect(() => autoRange([1], null, 0.9, 0.1)).toThrowError(
      expect.objectContaining({ code: "CONFIG_INVALID" } satisfies Partial<FastVizError>),
    );
  });
});

describe("2D function sampling", () => {
  it("approaches the square-root domain boundary without sampling negative x values", () => {
    const curve = sampleFunction2D(
      compileExpression("sqrt(x)", ["x"]),
      { min: -1, max: 1 },
      [],
      null,
    );
    const finiteX = Array.from({ length: curve.points.length / 2 }, (_, index) => ({
      x: curve.points[index * 2],
      y: curve.points[index * 2 + 1],
    })).filter((point) => Number.isFinite(point.y)).map((point) => point.x ?? Number.NaN);
    expect(finiteX.every((value) => value >= -1e-3)).toBe(true);
    expect(finiteX.some((value) => value < 0.01)).toBe(true);
  });

  it("inserts separate breaks at tangent asymptotes", () => {
    const curve = sampleFunction2D(
      compileExpression("tan(x)", ["x"]),
      { min: -Math.PI, max: Math.PI },
      [],
      null,
    );
    const breakXs: number[] = [];
    for (let index = 0; index < curve.points.length; index += 2) {
      if (Number.isNaN(curve.points[index + 1])) {
        const value = curve.points[index];
        if (value !== undefined) breakXs.push(value);
      }
    }
    expect(breakXs.some((value) => Math.abs(value - Math.PI / 2) < 0.05)).toBe(true);
    expect(breakXs.some((value) => Math.abs(value + Math.PI / 2) < 0.05)).toBe(true);
  });

  it("breaks the reciprocal curve at zero instead of connecting opposite infinities", () => {
    const curve = sampleFunction2D(
      compileExpression("1/x", ["x"]),
      { min: -1, max: 1 },
      [],
      null,
    );
    let hasBreakNearZero = false;
    let connectsOppositeBranches = false;
    let previous: { x: number; y: number } | null = null;
    for (let index = 0; index < curve.points.length; index += 2) {
      const x = curve.points[index];
      const y = curve.points[index + 1];
      if (x === undefined || y === undefined) continue;
      if (Number.isNaN(y)) {
        if (Math.abs(x) < 0.05) hasBreakNearZero = true;
        previous = null;
        continue;
      }
      if (previous !== null && Math.abs(x) < 0.05 && Math.abs(previous.x) < 0.05
        && Math.abs(y) > 10 && Math.abs(previous.y) > 10 && Math.sign(y) !== Math.sign(previous.y)) {
        connectsOppositeBranches = true;
      }
      previous = { x, y };
    }
    expect(hasBreakNearZero).toBe(true);
    expect(connectsOppositeBranches).toBe(false);
  });

  it("does not emit Infinity or overwrite the final valid point when the right endpoint is singular", () => {
    const curve = sampleFunction2D(
      compileExpression("1/(x - 1)", ["x"]),
      { min: 0, max: 1 },
      [],
      null,
    );
    for (let index = 0; index + 1 < curve.points.length; index += 2) {
      const y = curve.points[index + 1] ?? 0;
      expect(y === Number.POSITIVE_INFINITY || y === Number.NEGATIVE_INFINITY).toBe(false);
    }
    const finitePoints = Array.from({ length: curve.points.length / 2 }, (_, i) => curve.points[i * 2 + 1] ?? Number.NaN)
      .filter((v) => Number.isFinite(v));
    expect(finitePoints.length).toBeGreaterThan(10);
  });
});

describe("vector and point sampling", () => {
  it("samples 3D vectors and marks non-finite evaluations invalid", () => {
    const valid = sampleVector3D(
      compileExpression("1", ["a"]),
      compileExpression("a", ["a"]),
      compileExpression("0", ["a"]),
      compileExpression("2*a", ["a"]),
      compileExpression("-1", ["a"]),
      compileExpression("3", ["a"]),
      [1.5],
    );
    expect(valid).toEqual({ x: 1, y: 1.5, z: 0, dx: 3, dy: -1, dz: 3, valid: true });

    const invalid = sampleVector3D(
      compileExpression("0", ["a"]),
      compileExpression("0", ["a"]),
      compileExpression("0", ["a"]),
      compileExpression("1/a", ["a"]),
      compileExpression("1", ["a"]),
      compileExpression("1", ["a"]),
      [0],
    );
    expect(invalid.valid).toBe(false);
  });

  it("samples 2D vectors and points with finite validation", () => {
    const vecOk = sampleVector2D(
      compileExpression("a", ["a"]),
      compileExpression("1", ["a"]),
      compileExpression("2", ["a"]),
      compileExpression("a^2", ["a"]),
      [2],
    );
    expect(vecOk).toEqual({ x: 2, y: 1, dx: 2, dy: 4, valid: true });

    const vecBad = sampleVector2D(
      compileExpression("0", ["a"]),
      compileExpression("0", ["a"]),
      compileExpression("sqrt(a)", ["a"]),
      compileExpression("1", ["a"]),
      [-1],
    );
    expect(vecBad.valid).toBe(false);

    const ptOk = samplePoint2D(
      compileExpression("a", ["a"]),
      compileExpression("a+1", ["a"]),
      [3],
    );
    expect(ptOk).toEqual({ x: 3, y: 4, valid: true });

    const ptBad = samplePoint2D(
      compileExpression("log(a)", ["a"]),
      compileExpression("1", ["a"]),
      [0],
    );
    expect(ptBad.valid).toBe(false);
  });

  it("S3.2b: adaptive reference integral respects tight evaluation budgets and detects off-grid poles", () => {
    const smooth = computeAdaptiveReferenceIntegral((x) => Math.exp(-x * x), 0, 1);
    expect(smooth.status).toBe("estimated");
    expect(Math.abs((smooth.estimate ?? 0) - 0.746824132812427)).toBeLessThan(1e-6);
    expect(smooth.estimatedError).not.toBeNull();
    expect(smooth.estimatedError!).toBeLessThan(1e-6);

    const offGridPole = computeAdaptiveReferenceIntegral((x) => 1 / (x - 0.137), -1, 1);
    expect(offGridPole.status).toBe("suspected-discontinuity");
    expect(offGridPole.estimate).toBeNull();

    const tightBudget = computeAdaptiveReferenceIntegral((x) => Math.sin(300 * x), 0, 10, {
      maxEvaluations: 64,
    });
    expect(tightBudget.status).toBe("budget-exhausted");
    expect(tightBudget.evaluations).toBeLessThanOrEqual(64);
  });
});
