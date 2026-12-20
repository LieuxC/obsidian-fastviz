import { describe, expect, it } from "vitest";
import { compileExpression, evaluateConstant, foldConstants } from "../../src/core/expr";
import { tokenize } from "../../src/core/expr/lexer";
import { Parser } from "../../src/core/expr/parser";

function parseAst(source: string) {
  return new Parser(tokenize(source)).parse();
}

function evalExpr(source: string, vars: string[] = [], vals: number[] = []): number {
  return compileExpression(source, vars).evaluate(new Float64Array(vals));
}

describe("expression constant folding & piecewise/engineering math functions", () => {
  it("folds constant subtrees into single num AST nodes", () => {
    const folded1 = foldConstants(parseAst("2 * pi + sin(pi / 2)"), []);
    expect(folded1.type).toBe("num");
    expect((folded1 as { type: "num"; value: number }).value).toBeCloseTo(2 * Math.PI + 1, 12);

    const folded2 = foldConstants(parseAst("x * (sqrt(4) + rad(180))"), ["x"]);
    expect(folded2.type).toBe("binary");
    if (folded2.type === "binary") {
      expect(folded2.left).toEqual({ type: "var", name: "x", pos: 0 });
      expect(folded2.right.type).toBe("num");
      expect((folded2.right as { type: "num"; value: number }).value).toBeCloseTo(2 + Math.PI, 12);
    }

    // Variable shadowing a constant is not folded
    const shadowed = foldConstants(parseAst("e + 1"), ["e"]);
    expect(shadowed.type).toBe("binary");
    if (shadowed.type === "binary") {
      expect(shadowed.left.type).toBe("var");
    }
  });

  it("folds constant condition in if/select directly to the selected branch even with variables in the other branch", () => {
    const thenFolded = foldConstants(parseAst("if(2 - 1, x^2, sqrt(-1) + y)"), ["x", "y"]);
    expect(thenFolded.type).toBe("binary");
    if (thenFolded.type === "binary") {
      expect(thenFolded.op).toBe("^");
      expect(thenFolded.left.type).toBe("var");
    }

    const elseFolded = foldConstants(parseAst("select(-3, x^2, 2 * y)"), ["x", "y"]);
    expect(elseFolded.type).toBe("binary");
    if (elseFolded.type === "binary") {
      expect(elseFolded.op).toBe("*");
    }

    // Constant condition 0 takes else branch (cond > 0 is false)
    const zeroCond = foldConstants(parseAst("if(0, x, 42)"), ["x"]);
    expect(zeroCond).toEqual({ type: "num", value: 42 });
  });

  it("evaluates if/select with runtime short-circuit semantics", () => {
    const fn = compileExpression("if(x, sqrt(x), -x)", ["x"]);
    expect(fn.evaluate(new Float64Array([9]))).toBeCloseTo(3, 12);
    expect(fn.evaluate(new Float64Array([0]))).toBeCloseTo(0, 12);
    expect(fn.evaluate(new Float64Array([-4]))).toBeCloseTo(4, 12);

    const sel = compileExpression("select(x - 1, 10, 20)", ["x"]);
    expect(sel.evaluate(new Float64Array([2]))).toBe(10);
    expect(sel.evaluate(new Float64Array([1]))).toBe(20);
    expect(sel.evaluate(new Float64Array([Number.NaN]))).toBe(20);
  });

  it("evaluates trunc, clamp, step, lerp, fract, sinc, deg, rad accurately including boundary and NaN cases", () => {
    expect(evalExpr("trunc(3.9)")).toBe(3);
    expect(evalExpr("trunc(-3.9)")).toBe(-3);
    expect(Number.isNaN(evalExpr("trunc(x)", ["x"], [Number.NaN]))).toBe(true);

    expect(evalExpr("clamp(5, 0, 3)")).toBe(3);
    expect(evalExpr("clamp(-2, 0, 3)")).toBe(0);
    expect(evalExpr("clamp(1.5, 0, 3)")).toBe(1.5);
    expect(evalExpr("clamp(x, -1, 1)", ["x"], [0.4])).toBeCloseTo(0.4, 12);
    expect(Number.isNaN(evalExpr("clamp(x, 0, 1)", ["x"], [Number.NaN]))).toBe(true);

    expect(evalExpr("step(-0.001)")).toBe(0);
    expect(evalExpr("step(0)")).toBe(1);
    expect(evalExpr("step(2.5)")).toBe(1);
    expect(Number.isNaN(evalExpr("step(x)", ["x"], [Number.NaN]))).toBe(true);

    expect(evalExpr("lerp(10, 20, 0.25)")).toBeCloseTo(12.5, 12);
    expect(evalExpr("lerp(a, b, 0.5)", ["a", "b"], [2, 8])).toBeCloseTo(5, 12);

    expect(evalExpr("fract(2.75)")).toBeCloseTo(0.75, 12);
    expect(evalExpr("fract(-0.25)")).toBeCloseTo(0.75, 12);
    expect(evalExpr("fract(3)")).toBe(0);

    expect(evalExpr("sinc(0)")).toBe(1);
    expect(evalExpr("sinc(x)", ["x"], [0])).toBe(1);
    expect(evalExpr("sinc(pi / 2)")).toBeCloseTo(2 / Math.PI, 12);
    expect(Number.isNaN(evalExpr("sinc(x)", ["x"], [Number.NaN]))).toBe(true);

    expect(evalExpr("deg(pi)")).toBeCloseTo(180, 12);
    expect(evalExpr("rad(90)")).toBeCloseTo(Math.PI / 2, 12);
    expect(evaluateConstant("sin(rad(30))")).toBeCloseTo(0.5, 12);
  });

  it("validates arity of new 1-arg and 3-arg functions", () => {
    expect(() => compileExpression("clamp(1, 2)", [])).toThrow(/3 个/);
    expect(() => compileExpression("if(1, 2)", [])).toThrow(/3 个/);
    expect(() => compileExpression("lerp(1, 2, 3, 4)", [])).toThrow(/3 个/);
    expect(() => compileExpression("step()", [])).toThrow(/1 个/);
  });

  it("S2.3e: folds constant comparison subtrees and if() branches with comparison conditions", () => {
    const foldedCmp = foldConstants(parseAst("1 + 2 > 2 * 1"), []);
    expect(foldedCmp).toEqual({ type: "num", value: 1 });

    const foldedIf = foldConstants(parseAst("if(1 + 2 > 2 * 1, x^2, y)"), ["x", "y"]);
    expect(foldedIf.type).toBe("binary");
    if (foldedIf.type === "binary") {
      expect(foldedIf.op).toBe("^");
    }
  });
});
