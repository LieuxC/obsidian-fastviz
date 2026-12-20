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

  it("S2.3a: locks existing precedence, implicit multiply, if(>0) semantics, sinc, and unknown-function rejection", () => {
    expect(evaluateConstant("2pi")).toBeCloseTo(2 * Math.PI, 12);
    expect(compileExpression("3(x+1)", ["x"]).evaluate(Float64Array.of(2))).toBe(9);
    expect(evaluateConstant("2^3^2")).toBe(512);
    expect(evaluateConstant("-2^2")).toBe(-4);
    expect(evaluateConstant("2^-2")).toBeCloseTo(0.25, 12);

    const ifExpr = compileExpression("if(x, sin(x)/x, 1)", ["x"]);
    expect(ifExpr.evaluate(Float64Array.of(-2))).toBe(1);
    expect(ifExpr.evaluate(Float64Array.of(0))).toBe(1);
    expect(ifExpr.evaluate(Float64Array.of(2))).toBeCloseTo(Math.sin(2) / 2, 12);

    const sincExpr = compileExpression("sinc(x)", ["x"]);
    expect(sincExpr.evaluate(Float64Array.of(0))).toBe(1);
    expect(sincExpr.evaluate(Float64Array.of(-2))).toBeCloseTo(0.45464871341284085, 12);

    expectError("sni(x)", ["x"], "EXPR_UNKNOWN_FUNCTION");
  });

  it("S2.3b: maps controlled Unicode math symbols (π, ×, −) while preserving offsets and rejecting lookalikes", () => {
    expect(evaluateConstant("π")).toBeCloseTo(Math.PI, 12);
    expect(evaluateConstant("2×π")).toBeCloseTo(2 * Math.PI, 12);
    expect(evaluateConstant("2π")).toBeCloseTo(2 * Math.PI, 12);
    expect(evaluateConstant("−2")).toBe(-2);
    expect(evaluateConstant("−2^2")).toBe(-4);
    expect(compileExpression("2×x − π", ["x"]).evaluate(Float64Array.of(3))).toBeCloseTo(6 - Math.PI, 12);

    // Adjacent lookalikes must fail at their exact original 1-based column
    const divErr = expectError("2×π ÷ 2", [], "EXPR_SYNTAX");
    expect(divErr.detail?.column).toBe(5);
    const enDashErr = expectError("−2 – 1", [], "EXPR_SYNTAX");
    expect(enDashErr.detail?.column).toBe(4);
    const dotErr = expectError("2·π", [], "EXPR_SYNTAX");
    expect(dotErr.detail?.column).toBe(2);

    // π stays a standalone constant, not merged into an identifier
    expectError("xπ", ["x"], "EXPR_SYNTAX");
    // Error column after Unicode symbols remains exact
    const symErr = expectError("2×π + badvar", [], "EXPR_UNKNOWN_SYMBOL");
    expect(symErr.detail?.column).toBe(7);
  });

  it("S2.3c: supports implicit multiplication only for declared variables/params before parentheses", () => {
    expect(compileExpression("x(x+1)", ["x"]).evaluate(Float64Array.of(2))).toBe(6);
    expect(compileExpression("x(x+1)^2", ["x"]).evaluate(Float64Array.of(2))).toBe(18);
    expect(compileExpression("-x(x+1)", ["x"]).evaluate(Float64Array.of(2))).toBe(-6);
    expect(compileExpression("a(b(x+1))", ["x", "a", "b"]).evaluate(Float64Array.of(2, 3, 4))).toBe(36);
    expect(compileExpression("max(x(x+1), y(y-1))", ["x", "y"]).evaluate(Float64Array.of(2, 4))).toBe(12);
    expect(compileExpression("u(v+1)", ["u", "v"]).evaluate(Float64Array.of(3, 5))).toBe(18);

    // Known functions still parse as calls, unknown functions still fail with EXPR_UNKNOWN_FUNCTION
    expect(compileExpression("sin(x)", ["x"]).evaluate(Float64Array.of(Math.PI / 2))).toBeCloseTo(1, 12);
    const misspelled = expectError("sni(x)", ["x"], "EXPR_UNKNOWN_FUNCTION");
    expect(misspelled.detail?.column).toBe(1);

    // Comma or empty parens after declared variable must fail with syntax error at original column
    const commaErr = expectError("x(1, 2)", ["x"], "EXPR_SYNTAX");
    expect(commaErr.detail?.column).toBe(4);
    const emptyErr = expectError("x()", ["x"], "EXPR_SYNTAX");
    expect(emptyErr.detail?.column).toBe(3);

    // Existing precedence & implicit multiply stay stable
    expect(evaluateConstant("2pi")).toBeCloseTo(2 * Math.PI, 12);
    expect(compileExpression("3(x+1)", ["x"]).evaluate(Float64Array.of(2))).toBe(9);
    expect(evaluateConstant("2^3^2")).toBe(512);
  });

  it("S2.3e: evaluates comparison operators (<, <=, >, >=, ==, !=) with arithmetic precedence, 1/0 mapping, NaN handling, and no chaining", () => {
    const relu = compileExpression("if(x>0,x,0)", ["x"]);
    expect(relu.evaluate(Float64Array.of(-1))).toBe(0);
    expect(relu.evaluate(Float64Array.of(0))).toBe(0);
    expect(relu.evaluate(Float64Array.of(2))).toBe(2);

    expect(evaluateConstant("1+2>2*1")).toBe(1);
    expect(evaluateConstant("2+2==4")).toBe(1);
    expect(evaluateConstant("2+2!=4")).toBe(0);
    expect(evaluateConstant("2<=2")).toBe(1);
    expect(evaluateConstant("2>=3")).toBe(0);
    expect(evaluateConstant("1<2")).toBe(1);

    // Non-finite inputs return NaN (and if(NaN, a, b) takes else branch b)
    const cmp = compileExpression("x == y", ["x", "y"]);
    expect(Number.isNaN(cmp.evaluate(Float64Array.of(Number.NaN, Number.NaN)))).toBe(true);
    expect(Number.isNaN(cmp.evaluate(Float64Array.of(Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY)))).toBe(true);
    expect(relu.evaluate(Float64Array.of(Number.NaN))).toBe(0);

    // Chained comparisons and single `=` in expression are rejected
    expectError("1 < x < 2", ["x"], "EXPR_SYNTAX");
    expectError("x == y == 1", ["x", "y"], "EXPR_SYNTAX");
    expectError("x = 1", ["x"], "EXPR_SYNTAX");

    // Parenthesized comparison works cleanly
    expect(compileExpression("(x > 0) == 1", ["x"]).evaluate(Float64Array.of(3))).toBe(1);
    // Legacy numeric if(cond, a, b) unchanged
    expect(compileExpression("if(x, 10, 20)", ["x"]).evaluate(Float64Array.of(-2))).toBe(20);
    expect(compileExpression("if(x, 10, 20)", ["x"]).evaluate(Float64Array.of(2))).toBe(10);
  });
});
