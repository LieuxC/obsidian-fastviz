import { describe, expect, it } from "vitest";
import { FastVizError } from "../../src/core/errors";
import { detectForm } from "../../src/core/config/detect";
import { parsePlot3D } from "../../src/core/config/plot3dConfig";
import { parsePlot2D } from "../../src/core/config/plot2dConfig";
import { plot2dToYamlObject, plot3dToYamlObject } from "../../src/core/config/serialize";

function parseYamlStub(expected: unknown): (text: string) => unknown {
  return () => expected;
}

function expectConfigError(source: string, yaml: unknown, code: FastVizError["code"]): FastVizError {
  try {
    parsePlot3D(source, parseYamlStub(yaml));
  } catch (error) {
    expect(error).toBeInstanceOf(FastVizError);
    const fastVizError = error as FastVizError;
    expect(fastVizError.code).toBe(code);
    return fastVizError;
  }
  throw new Error(`Expected ${code}`);
}

describe("plot3d config", () => {
  it("detects L1 and L2 while ignoring blank and comment lines", () => {
    expect(detectForm("# comment\n\n sin(x) \n%% more comments\n")).toEqual({ form: "L1", lines: ["sin(x)"] });
    expect(detectForm("# title\nz: x+y\n")).toEqual({ form: "L2", text: "z: x+y" });
    expect(detectForm("z: x\nparams:\n  a:\n    min: 0")).toEqual({
      form: "L2",
      text: "z: x\nparams:\n  a:\n    min: 0",
    });
  });

  it("parses L1 expressions and applies defaults", () => {
    const result = parsePlot3D("sin(x)*cos(y)", parseYamlStub(null));
    expect(result.spec.surfaces).toEqual([{ type: "explicit", z: "sin(x)*cos(y)" }]);
    expect(result.spec.x).toEqual({ min: -5, max: 5 });
    expect(result.spec.y).toEqual({ min: -5, max: 5 });
    expect(result.surfaces).toHaveLength(1);
    expect(result.surfaces[0]?.type).toBe("explicit");
  });

  it("strips a z assignment and accepts multiple L1 expressions", () => {
    const assigned = parsePlot3D("z = x^2 + y^2", parseYamlStub(null));
    expect(assigned.spec.surfaces[0]).toEqual({ type: "explicit", z: "x^2 + y^2" });
    const multiple = parsePlot3D("x+y\nx-y", parseYamlStub(null));
    expect(multiple.spec.surfaces).toHaveLength(2);
  });

  it("parses L2 ranges and parameter shorthand", () => {
    const result = parsePlot3D("z: x*a\nx: [-pi, pi]\nparams: {}", parseYamlStub({
      z: "x*a",
      x: ["-pi", "pi"],
      params: { a: [0, 2, 1] },
    }));
    expect(result.spec.x.min).toBe(-Math.PI);
    expect(result.spec.params[0]).toEqual({ name: "a", min: 0, max: 2, value: 1, step: 0.02 });
    expect(result.paramNames).toEqual(["a"]);
  });

  it("compiles explicit and parametric surfaces immediately", () => {
    const result = parsePlot3D("z: [x, y]\nparametric:\n  x: u\n  y: v\n  z: u+v\n  u: [0, 1]\n  v: [0, 2]", parseYamlStub({
      z: ["x", "y"],
      parametric: { x: "u", y: "v", z: "u+v", u: [0, 1], v: [0, 2] },
    }));
    expect(result.surfaces).toHaveLength(3);
    expect(result.surfaces[2]?.type).toBe("parametric");
  });

  it("rejects unknown keys, reserved parameter names, invalid ranges, and limits", () => {
    expectConfigError("z: x", { z: "x", colour: "red" }, "CONFIG_UNKNOWN_KEY");
    expectConfigError("z: x", { z: "x", params: { x: [0, 1, 0] } }, "CONFIG_INVALID");
    expectConfigError("z: x", { z: "x", resolution: 1000 }, "CONFIG_LIMIT");
    expectConfigError("z: x", { z: "x", x: [3, 1] }, "CONFIG_INVALID");
  });

  it("adds the surface index to expression errors", () => {
    const error = expectConfigError("z: x*b", { z: "x*b" }, "EXPR_UNKNOWN_SYMBOL");
    expect(error.message).toContain("第 1 个曲面");
  });

  it("preserves raw ranges and serializes defaults as expressions only", () => {
    const result = parsePlot3D("z: x^2\nx: [-pi, pi]", parseYamlStub({ z: "x^2", x: ["-pi", "pi"] }));
    expect(Object.keys(result.spec)).not.toContain("rawRanges");
    expect(result.spec.colormap).toBe("fresh");
    expect(plot3dToYamlObject({
      ...parsePlot3D("x^2", parseYamlStub(null)).spec,
      rawRanges: undefined,
    })).toEqual({ z: "x^2" });
    expect(plot3dToYamlObject(result.spec)).toEqual({ z: "x^2", x: ["-pi", "pi"] });
  });

  it("supports style presets, extended colormaps, and case-insensitive Z = L1 prefix", () => {
    const l1Upper = parsePlot3D("Z = sin(x)", parseYamlStub(null));
    expect(l1Upper.spec.surfaces[0]).toEqual({ type: "explicit", z: "sin(x)" });

    const styled = parsePlot3D("z: x+y\nstyle: academic", parseYamlStub({ z: "x+y", style: "academic" }));
    expect(styled.spec.style).toBe("academic");
    expect(styled.spec.colormap).toBe("viridis");
    expect(plot3dToYamlObject(styled.spec)).toEqual({ z: "x+y", style: "academic" });
  });

  it("parses and round-trips multi-surface styling, 3D curves, and 3D points", () => {
    const yamlObj = {
      z: { expr: "a*(x^2+y^2)", opacity: 0.78, label: "抛物面" },
      x: [-1, 1],
      y: [-1, 1],
      zRange: [0, 2.2],
      parametric: [
        { x: "x0+0.3*u", y: "y0+0.3*v", z: 0, u: [0, 1], v: [0, 1], color: "sky", opacity: 0.45, resolution: 6, label: "微元" },
      ],
      curves: [
        { x: "x0", y: "y0", z: "t*a*(x0^2+y0^2)", t: [0, 1], color: "#f43f5e", dashed: true },
      ],
      points: [
        { x: "x0", y: "y0", z: "a*(x0^2+y0^2)", color: "rose", size: 5, label: "P" },
      ],
      params: {
        a: { min: 0.2, max: 1.4, value: 0.8, step: 0.05 },
        x0: [-0.6, 0.6, 0.4],
        y0: [-0.6, 0.6, 0.4],
      },
      style: "fresh",
    };
    const parsed = parsePlot3D("z: a*(x^2+y^2)", parseYamlStub(yamlObj));
    expect(parsed.spec.surfaces).toHaveLength(2);
    expect(parsed.spec.surfaces[0]).toMatchObject({ type: "explicit", z: "a*(x^2+y^2)", opacity: 0.78, label: "抛物面" });
    expect(parsed.spec.surfaces[1]).toMatchObject({
      type: "parametric",
      z: "0",
      color: "#0ea5e9",
      opacity: 0.45,
      resolution: 6,
      label: "微元",
    });
    expect(parsed.curves).toHaveLength(1);
    expect(parsed.points).toHaveLength(1);

    const serialized = plot3dToYamlObject(parsed.spec);
    expect(serialized).toMatchObject({
      z: { expr: "a*(x^2+y^2)", opacity: 0.78, label: "抛物面" },
      curves: { x: "x0", y: "y0", z: "t*a*(x0^2+y0^2)", t: [0, 1], color: "#f43f5e", dashed: true },
      points: { x: "x0", y: "y0", z: "a*(x0^2+y0^2)", color: "#f43f5e", size: 5, label: "P" },
    });
  });

  it("parses and round-trips plot3d vectors, params.presets, readout, and surface-less scenes", () => {
    const parsed = parsePlot3D("vectors: ...", parseYamlStub({
      vectors: [
        { dx: "a", dy: 1, dz: 0.5, color: "sky", width: 2.5, dashed: true, label: "v1" },
        { x: 1, y: 2, z: 3, dx: -1, dy: 0, dz: 1 },
      ],
      params: {
        a: { min: -2, max: 2, value: 1 },
        presets: [
          { label: "正向", values: { a: 2 } },
          { label: "反向", values: { a: -2 } },
        ],
      },
      readout: [
        { label: "模长", expr: "sqrt(a^2 + 1.25)", precision: 3 },
        { label: "a值", expr: "a" },
      ],
    }));

    expect(parsed.spec.surfaces).toHaveLength(0);
    expect(parsed.spec.vectors).toHaveLength(2);
    expect(parsed.spec.vectors?.[0]).toEqual({
      x: "0",
      y: "0",
      z: "0",
      dx: "a",
      dy: "1",
      dz: "0.5",
      color: "#0ea5e9",
      width: 2.5,
      dashed: true,
      label: "v1",
    });
    expect(parsed.spec.paramPresets).toEqual([
      { label: "正向", values: { a: 2 } },
      { label: "反向", values: { a: -2 } },
    ]);
    expect(parsed.spec.readout).toEqual([
      { label: "模长", expr: "sqrt(a^2 + 1.25)", precision: 3 },
      { label: "a值", expr: "a" },
    ]);
    expect(parsed.vectors).toHaveLength(2);
    expect(parsed.readout).toHaveLength(2);

    const roundTrip = plot3dToYamlObject(parsed.spec);
    expect(roundTrip).toEqual({
      vectors: [
        { dx: "a", dy: "1", dz: "0.5", color: "#0ea5e9", width: 2.5, dashed: true, label: "v1" },
        { x: "1", y: "2", z: "3", dx: "-1", dy: "0", dz: "1" },
      ],
      params: {
        a: { min: -2, max: 2, value: 1 },
        presets: [
          { label: "正向", values: { a: 2 } },
          { label: "反向", values: { a: -2 } },
        ],
      },
      readout: [
        { label: "模长", expr: "sqrt(a^2 + 1.25)", precision: 3 },
        { label: "a值", expr: "a" },
      ],
    });
  });

  it("supports readout single-object and shorthand-record forms plus record presets", () => {
    const singleObj = parsePlot3D("z: a*x", parseYamlStub({
      z: "a*x",
      params: {
        a: [0, 4, 1],
        presets: { 零: { a: -5 }, 最大: { a: 10 } },
      },
      readout: { label: "斜率", expr: "a", precision: 2 },
    }));
    expect(singleObj.spec.paramPresets).toEqual([
      { label: "零", values: { a: 0 } },
      { label: "最大", values: { a: 4 } },
    ]);
    expect(singleObj.spec.readout).toEqual([{ label: "斜率", expr: "a", precision: 2 }]);

    const shorthand = parsePlot3D("z: a*x", parseYamlStub({
      z: "a*x",
      params: { a: [0, 4, 1] },
      readout: { 斜率: "a", 平方: "a^2" },
    }));
    expect(shorthand.spec.readout).toEqual([
      { label: "斜率", expr: "a" },
      { label: "平方", expr: "a^2" },
    ]);
  });

  it("rejects invalid plot3d vectors, presets, readout, boolean params, and empty scenes", () => {
    expectConfigError("z: x", { z: "x", params: { flag: { type: "boolean", value: true } } }, "CONFIG_UNKNOWN_KEY");
    expectConfigError("title: empty", { title: "empty" }, "CONFIG_INVALID");
    expectConfigError("vectors: []", {
      vectors: Array.from({ length: 33 }, () => ({ dx: 1, dy: 0, dz: 0 })),
    }, "CONFIG_LIMIT");
    expectConfigError("vectors: {}", {
      vectors: { dx: 1, dy: 0, dz: 0, width: 10 },
    }, "CONFIG_LIMIT");
    expectConfigError("vectors: {}", {
      vectors: { dx: 1, dy: 0, dz: 0, color: "colormap" },
    }, "CONFIG_INVALID");
    expectConfigError("z: x", {
      z: "x",
      readout: { label: "v", expr: "1", unit: "m" },
    }, "CONFIG_UNKNOWN_KEY");
    expectConfigError("z: x", {
      z: "x",
      readout: { label: "v", expr: "1", precision: 9 },
    }, "CONFIG_LIMIT");
    expectConfigError("z: x", {
      z: "x",
      params: { a: [0, 1, 0], presets: { bad: { b: 1 } } },
    }, "CONFIG_INVALID");
    expectConfigError("z: x", {
      z: "x",
      params: { a: [0, 1, 0], presets: { bad: { a: true } } },
    }, "CONFIG_INVALID");
  });
});

describe("plot2d config", () => {
  it("parses L1 functions and the default view", () => {
    const result = parsePlot2D("y = sin(x)\ncos(x)", parseYamlStub(null));
    expect(result.spec.curves).toEqual([
      { type: "function", y: "sin(x)" },
      { type: "function", y: "cos(x)" },
    ]);
    expect(result.spec.x).toEqual({ min: -10, max: 10 });
    expect(result.spec.y).toBeNull();
    expect(result.spec.height).toBe(320);
    expect(result.curves).toHaveLength(2);
  });

  it("parses L2 ranges, parameter values, and a parametric curve", () => {
    const result = parsePlot2D(
      "y: [a*sin(x), cos(x)]\nparametric:\n  x: sin(3*t)\n  y: sin(2*t)\n  t: [-pi, pi]",
      parseYamlStub({
        y: ["a*sin(x)", "cos(x)"],
        parametric: { x: "sin(3*t)", y: "sin(2*t)", t: ["-pi", "pi"] },
        x: ["-pi", "pi"],
        yRange: [-2, 2],
        params: { a: [0, 2, 1] },
        height: 400,
        title: "示例",
      }),
    );
    expect(result.spec.x.min).toBe(-Math.PI);
    expect(result.spec.y).toEqual({ min: -2, max: 2 });
    expect(result.spec.params[0]).toEqual({ name: "a", min: 0, max: 2, value: 1, step: 0.02 });
    expect(result.spec.curves).toHaveLength(3);
    expect(result.curves[0]?.type).toBe("function");
    expect(result.curves[2]).toMatchObject({ type: "parametric", t: { min: -Math.PI, max: Math.PI } });
    expect(result.spec.height).toBe(400);
    expect(result.spec.title).toBe("示例");
  });

  it("rejects unknown keys, invalid parameters, and undeclared symbols", () => {
    expect(() => parsePlot2D("y: x", parseYamlStub({ y: "x", colour: "red" })))
      .toThrowError(expect.objectContaining({ code: "CONFIG_UNKNOWN_KEY" }));
    expect(() => parsePlot2D("y: x", parseYamlStub({ y: "x", params: { x: [0, 1, 0] } })))
      .toThrowError(expect.objectContaining({ code: "CONFIG_INVALID" }));
    expect(() => parsePlot2D("y: a*x", parseYamlStub({ y: "a*x" })))
      .toThrowError(expect.objectContaining({ code: "EXPR_UNKNOWN_SYMBOL", message: expect.stringContaining("第 1 条曲线") }));
  });

  it("serializes 2D plot specs and view/style overrides cleanly", () => {
    const parsed = parsePlot2D("y: a*sin(x)\nx: [-pi, pi]\nparams:\n  a: [0, 2, 1]", parseYamlStub({
      y: "a*sin(x)",
      x: ["-pi", "pi"],
      params: { a: [0, 2, 1] },
      style: "sunset",
    }));
    expect(plot2dToYamlObject(parsed.spec, { paramValues: { a: 1.5 } })).toEqual({
      y: "a*sin(x)",
      x: ["-pi", "pi"],
      params: { a: { min: 0, max: 2, value: 1.5 } },
      style: "sunset",
    });
  });

  it("parses and round-trips plot2d vectors, points, presets, readout, and curve-less scenes", () => {
    const parsed = parsePlot2D("vectors: ...", parseYamlStub({
      vectors: { dx: "a", dy: "2", color: "#abc", width: 3, dashed: true, label: "u" },
      points: [
        { x: "a", y: 2, color: "rose", size: 6, label: "tip" },
      ],
      params: {
        a: [0, 5, 1],
        presets: [{ label: "三", values: { a: 3 } }],
      },
      readout: { 长度: "sqrt(a^2+4)" },
    }));

    expect(parsed.spec.curves).toHaveLength(0);
    expect(parsed.spec.vectors).toEqual([
      { x: "0", y: "0", dx: "a", dy: "2", color: "#aabbcc", width: 3, dashed: true, label: "u" },
    ]);
    expect(parsed.spec.points).toEqual([
      { x: "a", y: "2", color: "#f43f5e", size: 6, label: "tip" },
    ]);
    expect(parsed.spec.readout).toEqual([{ label: "长度", expr: "sqrt(a^2+4)" }]);
    expect(parsed.vectors).toHaveLength(1);
    expect(parsed.points).toHaveLength(1);
    expect(parsed.readout).toHaveLength(1);

    expect(plot2dToYamlObject(parsed.spec)).toEqual({
      vectors: { dx: "a", dy: "2", color: "#aabbcc", width: 3, dashed: true, label: "u" },
      points: { x: "a", y: "2", color: "#f43f5e", size: 6, label: "tip" },
      params: {
        a: { min: 0, max: 5, value: 1 },
        presets: [{ label: "三", values: { a: 3 } }],
      },
      readout: [{ label: "长度", expr: "sqrt(a^2+4)" }],
    });
  });

  it("rejects polygons, boolean params, and out-of-range vector/point limits on plot", () => {
    expect(() => parsePlot2D("y: x", parseYamlStub({ y: "x", polygons: [] })))
      .toThrowError(expect.objectContaining({ code: "CONFIG_UNKNOWN_KEY" }));
    expect(() => parsePlot2D("y: x", parseYamlStub({ y: "x", params: { b: { type: "boolean", value: false } } })))
      .toThrowError(expect.objectContaining({ code: "CONFIG_UNKNOWN_KEY" }));
    expect(() => parsePlot2D("points: {}", parseYamlStub({ points: { x: 1, y: 2, size: 30 } })))
      .toThrowError(expect.objectContaining({ code: "CONFIG_LIMIT" }));
    expect(() => parsePlot2D("vectors: []", parseYamlStub({
      vectors: Array.from({ length: 33 }, () => ({ dx: 1, dy: 1 })),
    }))).toThrowError(expect.objectContaining({ code: "CONFIG_LIMIT" }));
  });

  it("parses and round-trips per-curve appearance, polar, implicit, fill, riemann, and vectorField", () => {
    const parsed = parsePlot2D("y: ...", parseYamlStub({
      y: [
        "sin(x)",
        { expr: "cos(x)", color: "rose", dashed: true, width: 3, opacity: 0.8, label: "余弦" },
      ],
      parametric: { x: "cos(t)", y: "sin(t)", t: [0, "2*pi"], color: "sky", dashed: true, label: "圆" },
      polar: [
        "1 + cos(theta)",
        { r: "sin(2*theta)", theta: [0, "pi"], color: "emerald", width: 2.5, label: "花瓣" },
      ],
      polarGrid: true,
      implicit: [
        "x^2 + y^2 = 4",
        { expr: "y^2 - x^3 + x", iso: 0.5, resolution: 72, color: "violet", dashed: true, label: "椭圆曲线" },
      ],
      fill: { y1: 0, y2: 1, domain: [0, "pi"], color: "amber", opacity: 0.25, where: "y1>=y2" },
      riemann: { expr: "sin(x)", domain: [0, "pi"], n: "N", method: "trapezoid", color: "teal", opacity: 0.3 },
      vectorField: {
        dx: "y",
        dy: "-sin(x) - c * y",
        density: 16,
        scale: 1.2,
        colorByMagnitude: true,
        streamlines: true,
        seeds: [[0, 1], ["pi/2", 0]],
      },
      params: {
        N: [4, 64, 12],
        c: [0, 1, 0.2],
      },
    }));

    expect(parsed.spec.curves).toHaveLength(7);
    expect(parsed.spec.curves[0]).toEqual({ type: "function", y: "sin(x)" });
    expect(parsed.spec.curves[1]).toEqual({
      type: "function",
      y: "cos(x)",
      color: "#f43f5e",
      dashed: true,
      width: 3,
      opacity: 0.8,
      label: "余弦",
    });
    expect(parsed.spec.curves[3]).toMatchObject({ type: "polar", r: "1 + cos(theta)" });
    expect(parsed.spec.curves[5]).toMatchObject({ type: "implicit", expr: "x^2 + y^2 = 4" });
    expect(parsed.spec.curves[6]).toMatchObject({ type: "implicit", expr: "y^2 - x^3 + x", iso: 0.5, resolution: 72 });
    expect(parsed.spec.polarGrid).toBe(true);
    expect(parsed.fills).toHaveLength(1);
    expect(parsed.riemann).not.toBeNull();
    expect(parsed.vectorField).not.toBeNull();

    const roundTrip = plot2dToYamlObject(parsed.spec);
    expect(roundTrip.y).toEqual([
      "sin(x)",
      { expr: "cos(x)", color: "#f43f5e", dashed: true, width: 3, opacity: 0.8, label: "余弦" },
    ]);
    expect(roundTrip.parametric).toEqual({
      x: "cos(t)",
      y: "sin(t)",
      t: [0, "2*pi"],
      color: "#0ea5e9",
      dashed: true,
      label: "圆",
    });
    expect(roundTrip.polar).toEqual([
      "1 + cos(theta)",
      { r: "sin(2*theta)", theta: [0, "pi"], color: "#10b981", width: 2.5, label: "花瓣" },
    ]);
    expect(roundTrip.polarGrid).toBe(true);
    expect(roundTrip.implicit).toEqual([
      "x^2 + y^2 = 4",
      { expr: "y^2 - x^3 + x", iso: 0.5, resolution: 72, color: "#8b5cf6", dashed: true, label: "椭圆曲线" },
    ]);
    expect(roundTrip.fill).toEqual({
      y1: 0,
      y2: 1,
      domain: [0, "pi"],
      color: "#f59e0b",
      opacity: 0.25,
      where: "y1>=y2",
    });
    expect(roundTrip.riemann).toEqual({
      expr: "sin(x)",
      domain: [0, "pi"],
      n: "N",
      method: "trapezoid",
      color: "#0d9488",
      opacity: 0.3,
    });
    expect(roundTrip.vectorField).toEqual({
      dx: "y",
      dy: "-sin(x) - c * y",
      density: 16,
      scale: 1.2,
      colorByMagnitude: true,
      streamlines: true,
      seeds: [[0, 1], [1.5708, 0]],
    });
  });

  it("allows theta as a user param when not conflicting with polar angle binding", () => {
    const fnWithTheta = parsePlot2D("y: sin(x + theta)", parseYamlStub({
      y: "sin(x + theta)",
      params: { theta: [0, 6.28, 1] },
    }));
    expect(fnWithTheta.paramNames).toEqual(["theta"]);

    const polarWithThetaParam = parsePlot2D("polar: ...", parseYamlStub({
      polar: "1 + cos(t + theta)",
      params: { theta: [0, 6.28, 0.5] },
    }));
    expect(polarWithThetaParam.curves[0]).toMatchObject({ type: "polar", angleVarCount: 1 });
  });
});
