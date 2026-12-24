import { describe, expect, it } from "vitest";
import {
  buildPlot2DFormulaModel,
  buildPlot3DFormulaModel,
  equationToLatex,
  exprToLatex,
  formatRangeBoundLatex,
  formatRangeBoundText,
} from "../../src/core/expr/toLatex";
import type { Plot2DSpec, Plot3DSpec } from "../../src/core/types";

describe("exprToLatex & equationToLatex", () => {
  it("converts arithmetic, fractions, powers, and roots", () => {
    expect(exprToLatex("sin(x)/x")).toBe("\\frac{\\sin(x)}{x}");
    expect(exprToLatex("(x + 1)^2")).toBe("(x + 1)^{2}");
    expect(exprToLatex("x^(1/2)")).toBe("x^{\\frac{1}{2}}");
    expect(exprToLatex("sqrt(x^2 + y^2)")).toBe("\\sqrt{x^{2} + y^{2}}");
    expect(exprToLatex("cbrt(x)")).toBe("\\sqrt[3]{x}");
  });

  it("handles implicit and explicit multiplication cleanly", () => {
    expect(exprToLatex("2 * x")).toBe("2x");
    expect(exprToLatex("c * y")).toBe("c\\,y");
    expect(exprToLatex("2 * 3")).toBe("2 \\cdot 3");
    expect(exprToLatex("2x + 1")).toBe("2x + 1");
  });

  it("formats functions, absolute values, floors, ceilings, and Greek symbols", () => {
    expect(exprToLatex("abs(x)")).toBe("\\left|x\\right|");
    expect(exprToLatex("floor(x)")).toBe("\\left\\lfloor x\\right\\rfloor");
    expect(exprToLatex("ceil(x)")).toBe("\\left\\lceil x\\right\\rceil");
    expect(exprToLatex("asin(x) + acos(x) + atan(x)")).toBe("\\arcsin(x) + \\arccos(x) + \\arctan(x)");
    expect(exprToLatex("log10(x) + log2(x)")).toBe("\\log_{10}(x) + \\log_{2}(x)");
    expect(exprToLatex("exp(-x^2)")).toBe("e^{-x^{2}}");
    expect(exprToLatex("sin(omega_0 * theta + pi)")).toBe("\\sin(\\omega_{0}\\,\\theta + \\pi)");
  });

  it("converts piecewise if() to cases environment", () => {
    expect(exprToLatex("if(x > 0, x, -x)")).toBe("\\begin{cases} x, & x > 0 \\\\ -x, & \\text{otherwise} \\end{cases}");
  });

  it("converts top-level implicit equations", () => {
    expect(equationToLatex("cos(x) + cos(y) + cos(z) = E")).toBe("\\cos(x) + \\cos(y) + \\cos(z) = E");
    expect(equationToLatex("x^2 + y^2 = 1")).toBe("x^{2} + y^{2} = 1");
  });

  it("falls back safely on malformed input without throwing", () => {
    expect(() => exprToLatex("sin( + )")).not.toThrow();
    expect(exprToLatex("sin( + )")).toContain("\\mathrm{");
    expect(exprToLatex("   ")).toBe("");
  });
});

describe("range bound formatting", () => {
  it("formats common pi multiples and fractions cleanly", () => {
    expect(formatRangeBoundLatex(-Math.PI)).toBe("-\\pi");
    expect(formatRangeBoundLatex(Math.PI)).toBe("\\pi");
    expect(formatRangeBoundLatex(Math.PI / 2)).toBe("\\frac{\\pi}{2}");
    expect(formatRangeBoundLatex((-3 * Math.PI) / 2)).toBe("-\\frac{3\\pi}{2}");
    expect(formatRangeBoundLatex(2 * Math.PI)).toBe("2\\pi");

    expect(formatRangeBoundText(-Math.PI)).toBe("-π");
    expect(formatRangeBoundText(Math.PI / 2)).toBe("π/2");
    expect(formatRangeBoundText((-3 * Math.PI) / 2)).toBe("-3π/2");
    expect(formatRangeBoundText(2 * Math.PI)).toBe("2π");
  });

  it("formats plain finite numbers without floating-point noise", () => {
    expect(formatRangeBoundLatex(0)).toBe("0");
    expect(formatRangeBoundLatex(-3)).toBe("-3");
    expect(formatRangeBoundLatex(1.25)).toBe("1.25");
    expect(formatRangeBoundText(-0)).toBe("0");
    expect(formatRangeBoundText(0.1 + 0.2)).toBe("0.3");
  });
});

describe("buildPlot2DFormulaModel & buildPlot3DFormulaModel", () => {
  it("extracts 2D curves, vector field, domains, and overflow count", () => {
    const spec: Plot2DSpec = {
      kind: "plot",
      curves: [
        { type: "function", y: "sin(x)", label: "Sine" },
        { type: "polar", r: "1 + cos(theta)", theta: { min: 0, max: 2 * Math.PI } },
        { type: "implicit", expr: "x^2 + y^2 = 1" },
        { type: "parametric", x: "cos(t)", y: "sin(t)", t: { min: 0, max: 2 * Math.PI } },
      ],
      vectorField: { dx: "y", dy: "-x - c * y" },
      x: { min: -Math.PI, max: Math.PI },
      y: { min: -3, max: 3 },
      params: [],
      height: 360,
      title: null,
    };

    const model = buildPlot2DFormulaModel(spec, 3);
    expect(model.formulas).toHaveLength(3);
    expect(model.overflowCount).toBe(2);
    expect(model.formulas[0]).toEqual({
      latex: "y = \\sin(x)",
      plainText: "y = sin(x)",
      label: "Sine",
    });
    expect(model.formulas[1]?.latex).toBe("r = 1 + \\cos(\\theta)");
    expect(model.formulas[2]?.latex).toBe("x^{2} + y^{2} = 1");
    expect(model.domainsLatex).toBe("x \\in [-\\pi,\\, \\pi],\\quad y \\in [-3,\\, 3]");
    expect(model.domainsText).toBe("x ∈ [-π, π]；y ∈ [-3, 3]");

    const full = buildPlot2DFormulaModel(spec, 10);
    expect(full.overflowCount).toBe(0);
    expect(full.formulas[4]?.latex).toBe("\\mathbf{F}(x, y) = \\bigl(y,\\; -x - c\\,y\\bigr)");
  });

  it("extracts 3D explicit, implicit, and parametric surfaces", () => {
    const spec: Plot3DSpec = {
      kind: "plot3d",
      surfaces: [
        { type: "implicit", expr: "cos(x) + cos(y) + cos(z) = E" },
        { type: "explicit", z: "sin(x) * cos(y)" },
        { type: "parametric", x: "cos(u)", y: "sin(u)", z: "v", u: { min: 0, max: 2 * Math.PI }, v: { min: -1, max: 1 } },
      ],
      x: { min: -Math.PI, max: Math.PI },
      y: { min: -Math.PI, max: Math.PI },
      z: { min: -Math.PI, max: Math.PI },
      params: [],
      resolution: 32,
      colormap: "ocean",
      wireframe: false,
      view: { yaw: 45, pitch: 25, distance: 3 },
      height: 440,
      title: null,
    };

    const model = buildPlot3DFormulaModel(spec);
    expect(model.formulas).toHaveLength(3);
    expect(model.overflowCount).toBe(0);
    expect(model.formulas[0]?.latex).toBe("\\cos(x) + \\cos(y) + \\cos(z) = E");
    expect(model.formulas[1]?.latex).toBe("z = \\sin(x)\\,\\cos(y)");
    expect(model.formulas[2]?.latex).toBe("\\mathbf{r}(u, v) = \\bigl(\\cos(u),\\; \\sin(u),\\; v\\bigr)");
    expect(model.domainsLatex).toBe("x \\in [-\\pi,\\, \\pi],\\quad y \\in [-\\pi,\\, \\pi],\\quad z \\in [-\\pi,\\, \\pi]");
    expect(model.domainsText).toBe("x ∈ [-π, π]；y ∈ [-π, π]；z ∈ [-π, π]");
  });
});
