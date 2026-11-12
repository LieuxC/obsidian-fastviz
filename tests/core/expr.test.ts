import { describe, expect, it } from "vitest";
import { FastVizError } from "../../src/core/errors";
import { compileExpression, evaluateConstant } from "../../src/core/expr";

function evaluate(source: string, variables: string[] = [], values: number[] = []): number {
  return compileExpression(source, variables).evaluate(new Float64Array(values));
}

function expectError(source: string, variables: string[], code: FastVizError["code"]): FastVizError {
  try {
    compileExpression(source, variables);
  } catch (error) {
    expect(error).toBeInstanceOf(FastVizError);
    const fastVizError = error as FastVizError;
    expect(fastVizError.code).toBe(code);
    return fastVizError;
  }
  throw new Error(`Expected ${code} for ${source}`);
}

describe("expression compiler", () => {
  it.each([
    ["-x^2", ["x"], [2], -4],
    ["2^3^2", [], [], 512],
    ["2^-1", [], [], 0.5],
    ["2x", ["x"], [3], 6],
    ["2pi", [], [], 2 * Math.PI],
    ["(x+1)(x-1)", ["x"], [3], 8],
    ["3(x+1)", ["x"], [1], 6],
    ["sin(pi/2)", [], [], 1],
    ["atan2(1, 1)", [], [], Math.PI / 4],
    ["max(1, 5, 3)", [], [], 5],
    ["mod(-1, 3)", [], [], 2],
    ["1e-3*1000", [], [], 1],
    [".5 + .5", [], [], 1],
  ] as const)("evaluates %s", (source, variables, values, expected) => {
    expect(evaluate(source, [...variables], [...values])).toBeCloseTo(expected, 12);
  });

  it("reports syntax errors and a multiplication hint for adjacent identifiers", () => {
    expectError("x y", ["x", "y"], "EXPR_SYNTAX");
    expectError("a = 1", ["a"], "EXPR_SYNTAX");
    expect(expectError("a sin(x)", ["a", "x"], "EXPR_SYNTAX").detail?.hint).toContain("*");
  });

  it("validates symbols, functions, and arity", () => {
    expectError("foo(x)", ["x"], "EXPR_UNKNOWN_FUNCTION");
    expect(expectError("sin", [], "EXPR_UNKNOWN_SYMBOL").detail?.hint).toContain("括号");
    expectError("z + 1", ["x", "y"], "EXPR_UNKNOWN_SYMBOL");
    expectError("sin(1, 2)", [], "EXPR_ARITY");
    expectError("max()", [], "EXPR_ARITY");
  });

  it("enforces expression size and complexity limits", () => {
    expectError(`${"(".repeat(50)}1${")".repeat(50)}`, [], "EXPR_TOO_COMPLEX");
    expectError("1".repeat(501), [], "EXPR_TOO_LONG");
    const deep = `${"-".repeat(41)}x`;
    expectError(deep, ["x"], "EXPR_TOO_COMPLEX");
    const large = Array.from({ length: 151 }, () => "x").join("+");
    expectError(large, ["x"], "EXPR_TOO_COMPLEX");
  });

  it("does not treat inherited object properties as constants or functions", () => {
    for (const name of ["constructor", "__proto__", "toString"]) {
      expectError(name, [], "EXPR_UNKNOWN_SYMBOL");
      expectError(`${name}(1)`, [], "EXPR_UNKNOWN_FUNCTION");
    }
  });

  it("evaluates constant expressions and rejects non-finite values", () => {
    expect(evaluateConstant("-pi")).toBe(-Math.PI);
    expect(evaluateConstant("2*pi")).toBe(2 * Math.PI);
    expect(() => evaluateConstant("sqrt(-1)")).toThrowError(expect.objectContaining({ code: "CONFIG_INVALID" }));
  });

  it("evaluates 40,000 points without object-based variable lookup", () => {
    const expression = compileExpression("x^2 + y^2", ["x", "y"]);
    const values = new Float64Array(2);
    const started = performance.now();
    let checksum = 0;
    for (let i = 0; i < 40_000; i += 1) {
      values[0] = i / 1000;
      values[1] = -i / 2000;
      checksum += expression.evaluate(values);
    }
    const elapsed = performance.now() - started;
    expect(Number.isFinite(checksum)).toBe(true);
    console.info(`[FastViz] x^2 + y^2: 40000 次求值 ${elapsed.toFixed(2)} ms`);
  });
});
