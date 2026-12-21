import { describe, expect, it } from "vitest";
import { FastVizError } from "../../src/core/errors";
import { detectForm, detectSourceForm } from "../../src/core/config/detect";
import { parseImplicitEquation } from "../../src/core/config/implicitEquation";
import { renderErrorCard } from "../../src/render/ui/errorCard";
import { createMockDom, type MockElement } from "../sandbox/domStub";
import { parsePlot3D } from "../../src/core/config/plot3dConfig";
import { parsePlot2D } from "../../src/core/config/plot2dConfig";
import { plot2dToYamlObject, plot3dToYamlObject } from "../../src/core/config/serialize";
import { validatePlot2DCandidate, validatePlot3DCandidate } from "../../src/core/config/validateCandidate";
import { patchPlot2DYaml, patchPlot3DYaml, planPlot2DSave, planPlot3DSave } from "../../src/core/config/yamlPatch";
import { resolvePlot3DColormap, resolvePlot3DStyle, type Plot3DModel } from "../../src/core/runtime/plotModel";
import { createRealYamlHelpers } from "../../fixtures/s0/yamlHelper";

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

  it("S4.4b: parses, validates, and round-trips optional view.target while keeping legacy zero-target blocks unchanged", () => {
    // 1. Valid non-zero target
    const parsed = parsePlot3D("z: sin(x)*cos(y)\nview:\n  yaw: -45\n  pitch: 30\n  distance: 2.6\n  target: [0.45, -0.3, 0.2]", parseYamlStub({
      z: "sin(x)*cos(y)",
      view: { yaw: -45, pitch: 30, distance: 2.6, target: [0.45, -0.3, 0.2] },
    }));
    expect(parsed.spec.view.target).toEqual([0.45, -0.3, 0.2]);

    // 2. Round-trip serialize twice -> identical non-zero target
    const yamlObj1 = plot3dToYamlObject(parsed.spec);
    expect((yamlObj1.view as Record<string, unknown>).target).toEqual([0.45, -0.3, 0.2]);
    const reparsed1 = parsePlot3D("z: sin(x)*cos(y)", parseYamlStub(yamlObj1));
    expect(reparsed1.spec.view.target).toEqual([0.45, -0.3, 0.2]);
    const yamlObj2 = plot3dToYamlObject(reparsed1.spec);
    expect(yamlObj2).toEqual(yamlObj1);

    // 3. Legacy block without target or with [0, 0, 0] omits target completely
    const legacy = parsePlot3D("z: sin(x)*cos(y)", parseYamlStub({ z: "sin(x)*cos(y)" }));
    expect(legacy.spec.view.target).toBeUndefined();
    expect(plot3dToYamlObject(legacy.spec).view).toBeUndefined();

    const originTarget = parsePlot3D("z: sin(x)*cos(y)", parseYamlStub({
      z: "sin(x)*cos(y)",
      view: { yaw: -45, pitch: 30, distance: 2.6, target: [0, 0, 0] },
    }));
    expect(originTarget.spec.view.target).toBeUndefined();
    expect(plot3dToYamlObject(originTarget.spec).view).toBeUndefined();

    // 4. Rejects wrong length, non-array, and non-finite target values in both parse and serialize
    expectConfigError("z: x", { z: "x", view: { target: [0.1, 0.2] } }, "CONFIG_INVALID");
    expectConfigError("z: x", { z: "x", view: { target: [0.1, 0.2, 0.3, 0.4] } }, "CONFIG_INVALID");
    expectConfigError("z: x", { z: "x", view: { target: [Number.NaN, 0, 0] } }, "CONFIG_INVALID");
    expectConfigError("z: x", { z: "x", view: { target: [0, Number.POSITIVE_INFINITY, 0] } }, "CONFIG_INVALID");
    expectConfigError("z: x", { z: "x", view: { target: "0,0,0" } }, "CONFIG_INVALID");
    expect(() => plot3dToYamlObject(legacy.spec, {
      view: { yaw: -45, pitch: 30, distance: 2.6, target: [Number.NaN, 0, 0] },
    })).toThrow();
    expect(() => plot3dToYamlObject(legacy.spec, {
      view: { yaw: -45, pitch: 30, distance: 2.6, target: [0.1, 0.2] as unknown as [number, number, number] },
    })).toThrow();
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
      seeds: [[0, 1], [Math.PI / 2, 0]],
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

describe("S1.1 serialization precision and finite validation", () => {
  it("preserves small 2D range [0, 0.00001] across two real Child-style round-trips", async () => {
    const { parseYaml, stringifyYaml } = await createRealYamlHelpers();
    const source = "y: x\nx: [0, 0.00001]";
    let current = source;
    for (let round = 0; round < 2; round += 1) {
      const parsed = parsePlot2D(current, parseYaml);
      const paramValues: Record<string, number> = Object.create(null) as Record<string, number>;
      parsed.spec.params.forEach((p) => { paramValues[p.name] = p.value; });
      const yamlObj = plot2dToYamlObject(parsed.spec, {
        x: undefined,
        y: undefined,
        paramValues,
        style: parsed.spec.style ?? null,
      });
      current = stringifyYaml(yamlObj).trimEnd();
    }
    const finalParsed = parsePlot2D(current, parseYaml);
    expect(finalParsed.spec.x).toEqual({ min: 0, max: 0.00001 });
    expect(finalParsed.spec.curves).toEqual([{ type: "function", y: "x" }]);
  });

  it("preserves small 3D param step 0.00001 across two real Child-style round-trips", async () => {
    const { parseYaml, stringifyYaml } = await createRealYamlHelpers();
    const source = "z: a*x\nparams:\n  a: {min: 0, max: 1, step: 0.00001}";
    let current = source;
    for (let round = 0; round < 2; round += 1) {
      const parsed = parsePlot3D(current, parseYaml);
      const paramValues: Record<string, number> = Object.create(null) as Record<string, number>;
      parsed.spec.params.forEach((p) => { paramValues[p.name] = p.value; });
      const yamlObj = plot3dToYamlObject(parsed.spec, {
        view: parsed.spec.view,
        paramValues,
        wireframe: parsed.spec.wireframe,
        style: parsed.spec.style ?? null,
        finish: parsed.spec.finish ?? null,
        contours: parsed.spec.contours === true,
        floorProjection: parsed.spec.floorProjection === true,
      });
      current = stringifyYaml(yamlObj).trimEnd();
    }
    const finalParsed = parsePlot3D(current, parseYaml);
    expect(finalParsed.spec.params[0]).toMatchObject({
      name: "a",
      min: 0,
      max: 1,
      step: 0.00001,
    });
  });

  it("preserves tiny non-zero iso, negative ranges, pi expressions, presets, fill/riemann domains, and seeds across two round-trips", async () => {
    const { parseYaml, stringifyYaml } = await createRealYamlHelpers();
    const plot2dSource = [
      "y: a*sin(x)",
      "implicit:",
      "  expr: x^2 + y^2",
      "  iso: 1e-9",
      "polar:",
      "  r: 1 + cos(theta)",
      "  theta: [1e-10, 6.283185307179586]",
      "fill:",
      "  y1: x",
      "  y2: 0",
      "  domain: [-0.000005, pi]",
      "riemann:",
      "  expr: a*sin(x)",
      "  domain: [-pi, 0.000005]",
      "  n: 12",
      "vectorField:",
      "  dx: y",
      "  dy: -x",
      "  seeds: [[-1e-7, 2e-7]]",
      "x: [-pi, -0.000001]",
      "yRange: [-0.00002, -0.00001]",
      "params:",
      "  a:",
      "    min: -0.00005",
      "    max: 0.00005",
      "    value: -0.0000123",
      "    step: 0.0000005",
      "  presets:",
      "    - label: tiny",
      "      values: { a: -0.000025 }",
    ].join("\n");

    let cur2d = plot2dSource;
    for (let round = 0; round < 2; round += 1) {
      const parsed = parsePlot2D(cur2d, parseYaml);
      cur2d = stringifyYaml(plot2dToYamlObject(parsed.spec)).trimEnd();
    }
    const final2d = parsePlot2D(cur2d, parseYaml);
    expect(final2d.spec.x.min).toBe(-Math.PI);
    expect(final2d.spec.x.max).toBe(-0.000001);
    expect(final2d.spec.rawRanges?.x).toEqual(["-pi", -0.000001]);
    expect(final2d.spec.y).toEqual({ min: -0.00002, max: -0.00001 });
    expect(final2d.spec.params[0]).toEqual({
      name: "a",
      min: -0.00005,
      max: 0.00005,
      value: -0.0000123,
      step: 0.0000005,
    });
    expect(final2d.spec.paramPresets).toEqual([{ label: "tiny", values: { a: -0.000025 } }]);
    expect(final2d.spec.curves[1]).toMatchObject({ type: "polar", theta: { min: 1e-10, max: 2 * Math.PI } });
    expect(final2d.spec.curves[2]).toMatchObject({ type: "implicit", iso: 1e-9 });
    expect(final2d.spec.fills?.[0]?.domain).toEqual([-0.000005, "pi"]);
    expect(final2d.spec.riemann?.domain).toEqual(["-pi", 0.000005]);
    expect(final2d.spec.vectorField?.seeds).toEqual([[-1e-7, 2e-7]]);

    const plot3dSource = [
      "implicit:",
      "  expr: x^2 + y^2 + z^2",
      "  iso: -1e-8",
      "x: [-pi, 0.000001]",
      "y: [-0.000002, pi]",
      "zRange: [-0.000003, 0.000003]",
      "view:",
      "  yaw: -45.123456",
      "  pitch: 88.99999",
      "  distance: 1.200001",
    ].join("\n");
    let cur3d = plot3dSource;
    for (let round = 0; round < 2; round += 1) {
      const parsed = parsePlot3D(cur3d, parseYaml);
      cur3d = stringifyYaml(plot3dToYamlObject(parsed.spec)).trimEnd();
    }
    const final3d = parsePlot3D(cur3d, parseYaml);
    expect(final3d.spec.surfaces[0]).toMatchObject({ type: "implicit", iso: -1e-8 });
    expect(final3d.spec.rawRanges?.x).toEqual(["-pi", 0.000001]);
    expect(final3d.spec.rawRanges?.y).toEqual([-0.000002, "pi"]);
    expect(final3d.spec.z).toEqual({ min: -0.000003, max: 0.000003 });
    expect(final3d.spec.view).toEqual({ yaw: -45.123456, pitch: 88.99999, distance: 1.200001 });
  });

  it("rejects non-finite numbers with field paths and keeps view within parser bounds", async () => {
    const { parseYaml } = await createRealYamlHelpers();
    const parsed2d = parsePlot2D("y: a*x\nparams:\n  a: [0, 1, 0.5]", parseYaml);
    expect(() => plot2dToYamlObject(parsed2d.spec, { x: { min: 0, max: Number.NaN } }))
      .toThrowError(expect.objectContaining({ code: "CONFIG_INVALID", message: expect.stringContaining("x[1]") }));
    expect(() => plot2dToYamlObject(parsed2d.spec, { paramValues: { a: Number.POSITIVE_INFINITY } }))
      .toThrowError(expect.objectContaining({ code: "CONFIG_INVALID", message: expect.stringContaining("params.a.value") }));

    const parsed3d = parsePlot3D("z: a*x\nparams:\n  a: [0, 1, 0.5]", parseYaml);
    expect(() => plot3dToYamlObject(parsed3d.spec, { view: { yaw: Number.NaN, pitch: 30, distance: 2.6 } }))
      .toThrowError(expect.objectContaining({ code: "CONFIG_INVALID", message: expect.stringContaining("view.yaw") }));
    expect(() => plot3dToYamlObject(
      { ...parsed3d.spec, params: [{ name: "a", min: 0, max: 1, value: 0.5, step: Number.NaN }] },
    )).toThrowError(expect.objectContaining({ code: "CONFIG_INVALID", message: expect.stringContaining("params.a.step") }));

    // View values near or slightly outside float limits must remain valid for parsePlot3D
    const clampedViewObj = plot3dToYamlObject(parsed3d.spec, {
      view: { yaw: 12.34567, pitch: 89.0000001, distance: 1.1999999 },
    });
    expect(clampedViewObj.view).toEqual({ yaw: 12.34567, pitch: 89, distance: 1.2 });
  });
});

describe("S1.2 explicit colormap and style source preservation", () => {
  function makeModel(compiled: ReturnType<typeof parsePlot3D>): Plot3DModel {
    return {
      kind: "plot3d",
      key: "test",
      sourceHash: "hash",
      compiled,
      paramValues: compiled.spec.params.map((p) => p.value),
      view: { ...compiled.spec.view },
      wireframe: compiled.spec.wireframe,
      styleOverride: null,
      styleReset: false,
      finishOverride: null,
      finishReset: false,
      colormapReset: false,
      contours: compiled.spec.contours === true,
      floorProjection: compiled.spec.floorProjection === true,
      hiddenSurfaces: new Set<number>(),
      baseZRange: null,
      data: [],
      curvesData: [],
      pointsData: [],
      vectorsData: [],
      dataResolution: compiled.spec.resolution,
      liveSnapshot: null,
    };
  }

  it("preserves explicit colormap viridis without style across save and reload", async () => {
    const { parseYaml, stringifyYaml } = await createRealYamlHelpers();
    const compiled = parsePlot3D("z: x+y\ncolormap: viridis", parseYaml);
    expect(compiled.spec.colormapExplicit).toBe(true);
    const model = makeModel(compiled);
    expect(resolvePlot3DColormap(model, "fresh")).toBe("viridis");

    const serialized = plot3dToYamlObject(compiled.spec, { view: { yaw: 15, pitch: 25, distance: 3 } });
    expect(serialized.colormap).toBe("viridis");
    expect(serialized.style).toBeUndefined();

    const reloaded = parsePlot3D(stringifyYaml(serialized), parseYaml);
    expect(reloaded.spec.colormap).toBe("viridis");
    expect(reloaded.spec.colormapExplicit).toBe(true);
    expect(reloaded.spec.style).toBeUndefined();
  });

  it("preserves explicit colormap plasma alongside style sunset on camera-only save and style switch", async () => {
    const { parseYaml, stringifyYaml } = await createRealYamlHelpers();
    const compiled = parsePlot3D("z: x+y\nstyle: sunset\ncolormap: plasma", parseYaml);
    const model = makeModel(compiled);
    expect(resolvePlot3DColormap(model, "fresh")).toBe("plasma");

    // Camera-only save
    const cameraSaved = plot3dToYamlObject(compiled.spec, { view: { yaw: -20, pitch: 35, distance: 2.8 } });
    expect(cameraSaved.style).toBe("sunset");
    expect(cameraSaved.colormap).toBe("plasma");
    const reloadedCamera = parsePlot3D(stringifyYaml(cameraSaved), parseYaml);
    expect(reloadedCamera.spec.style).toBe("sunset");
    expect(reloadedCamera.spec.colormap).toBe("plasma");
    expect(reloadedCamera.spec.colormapExplicit).toBe(true);

    // Switching style keeps explicit colormap unless explicitly reset — preview matches reload
    model.styleOverride = "ocean";
    expect(resolvePlot3DStyle(model, "fresh")).toBe("ocean");
    expect(resolvePlot3DColormap(model, "fresh")).toBe("plasma");
    const styleSaved = plot3dToYamlObject(compiled.spec, { style: "ocean" });
    expect(styleSaved.style).toBe("ocean");
    expect(styleSaved.colormap).toBe("plasma");
    const reloadedStyle = parsePlot3D(stringifyYaml(styleSaved), parseYaml);
    expect(reloadedStyle.spec.style).toBe("ocean");
    expect(reloadedStyle.spec.colormap).toBe("plasma");
    expect(reloadedStyle.spec.colormapExplicit).toBe(true);
  });

  it("preserves explicit colormap even when it equals the default colormap for the active style", async () => {
    const { parseYaml, stringifyYaml } = await createRealYamlHelpers();
    const compiled = parsePlot3D("z: x+y\ncolormap: fresh", parseYaml);
    expect(compiled.spec.colormapExplicit).toBe(true);
    const serialized = plot3dToYamlObject(compiled.spec);
    expect(serialized.colormap).toBe("fresh");
    const reloaded = parsePlot3D(stringifyYaml(serialized), parseYaml);
    expect(reloaded.spec.colormap).toBe("fresh");
    expect(reloaded.spec.colormapExplicit).toBe(true);
  });

  it("lets automatic colormap follow style and drops explicit colormap only on explicit reset", async () => {
    const { parseYaml, stringifyYaml } = await createRealYamlHelpers();
    // Auto colormap follows style
    const autoCompiled = parsePlot3D("z: x+y", parseYaml);
    expect(autoCompiled.spec.colormapExplicit).toBe(false);
    const autoModel = makeModel(autoCompiled);
    autoModel.styleOverride = "sunset";
    expect(resolvePlot3DColormap(autoModel, "fresh")).toBe("sunset");
    const autoSaved = plot3dToYamlObject(autoCompiled.spec, { style: "sunset" });
    expect(autoSaved.style).toBe("sunset");
    expect(autoSaved.colormap).toBeUndefined();
    const autoReloaded = parsePlot3D(stringifyYaml(autoSaved), parseYaml);
    expect(autoReloaded.spec.colormap).toBe("sunset");
    expect(autoReloaded.spec.colormapExplicit).toBe(false);

    // Explicit colormap reset removes colormap so it follows style again
    const explicitCompiled = parsePlot3D("z: x+y\nstyle: sunset\ncolormap: plasma", parseYaml);
    const explicitModel = makeModel(explicitCompiled);
    explicitModel.colormapReset = true;
    expect(resolvePlot3DColormap(explicitModel, "fresh")).toBe("sunset");
    const resetSaved = plot3dToYamlObject(explicitCompiled.spec, { colormap: null });
    expect(resetSaved.style).toBe("sunset");
    expect(resetSaved.colormap).toBeUndefined();
    const resetReloaded = parsePlot3D(stringifyYaml(resetSaved), parseYaml);
    expect(resetReloaded.spec.colormap).toBe("sunset");
    expect(resetReloaded.spec.colormapExplicit).toBe(false);

    // Explicit style reset omits style while preserving explicit colormap
    const styleResetSaved = plot3dToYamlObject(explicitCompiled.spec, { style: null });
    expect(styleResetSaved.style).toBeUndefined();
    expect(styleResetSaved.colormap).toBe("plasma");

    // Shallow-copied spec (missing non-enumerable colormapExplicit) still preserves non-default colormap
    const shallowCopy = { ...explicitCompiled.spec };
    expect(shallowCopy.colormapExplicit).toBeUndefined();
    expect(plot3dToYamlObject(shallowCopy, { style: "ocean" }).colormap).toBe("plasma");
  });
});

describe("S1.3a candidate pre-save validation", () => {
  it("reports exact field paths for unauthorized changes including non-enumerable rawRanges and colormapExplicit", async () => {
    const { parseYaml } = await createRealYamlHelpers();

    // Loss of string rawRanges expression [-pi, pi] -> numeric [-3.1416, 3.1416]
    const orig2d = "y: a*sin(x)\nx: [-pi, pi]\nparams:\n  a: [0, 2, 1]\n  b: [0, 2, 0.5]";
    const badRawRange = "y: a*sin(x)\nx: [-3.141592653589793, 3.141592653589793]\nparams:\n  a: [0, 2, 1]\n  b: [0, 2, 0.5]";
    const rawRes = validatePlot2DCandidate(orig2d, badRawRange, parseYaml, {});
    expect(rawRes.ok).toBe(false);
    expect(rawRes.issues.some((i) => i.path.startsWith("rawRanges.x"))).toBe(true);

    // Changing unauthorized param b when only a was allowed
    const badParamB = "y: a*sin(x)\nx: [-pi, pi]\nparams:\n  a: [0, 2, 1.5]\n  b: [0, 2, 0.8]";
    const paramRes = validatePlot2DCandidate(orig2d, badParamB, parseYaml, { paramValues: { a: 1.5 } });
    expect(paramRes.ok).toBe(false);
    expect(paramRes.issues.some((i) => i.path === "params.b.value")).toBe(true);

    // Losing explicit colormapExplicit (when colormap equals default fresh)
    const origExplicitDefault = "z: x+y\ncolormap: fresh";
    const droppedExplicit = "z: x+y";
    const cmRes = validatePlot3DCandidate(origExplicitDefault, droppedExplicit, parseYaml, {});
    expect(cmRes.ok).toBe(false);
    expect(cmRes.issues.some((i) => i.path === "colormapExplicit")).toBe(true);
  });
});

describe("S1.4a safe offset-based YAML partial editing", () => {
  it("preserves every untouched byte (Chinese/English comments, blank lines, CRLF, quoted #) across two consecutive saves", async () => {
    const { parseYaml, stringifyYaml } = await createRealYamlHelpers();
    const raw = [
      "# 中文头部注释 / English header",
      "",
      "title: \"Wave #1\"  # trailing title comment",
      "z: a * sin(x) * cos(y)  # 主曲面公式",
      "style: sunset  # 风格注释",
      "colormap: plasma  # keep explicit colormap",
      "",
      "params:",
      "  a:",
      "    min: 0",
      "    max: 1",
      "    value: 0.25  # 初始振幅",
      "    step: 0.00001",
      "view:",
      "  yaw: -45  # 方位角",
      "  pitch: 30",
    ].join("\r\n");

    const allowed1 = {
      style: "ocean" as const,
      paramValues: { a: 0.75 },
      view: { yaw: 12.5, pitch: 35, distance: 3.2 },
    };
    const fallback1 = stringifyYaml(plot3dToYamlObject(parsePlot3D(raw, parseYaml).spec, allowed1)).trimEnd();
    const plan1 = planPlot3DSave(raw, allowed1, fallback1, parseYaml);
    expect(plan1.mode).toBe("in-place");
    expect(plan1.edits).toBeDefined();

    // Verify EVERY untouched segment outside edit ranges is byte-identical
    const edits = plan1.edits!;
    let cursorOrig = 0;
    let cursorNew = 0;
    for (const edit of edits) {
      const untouchedOrig = raw.slice(cursorOrig, edit.start);
      const untouchedNew = plan1.candidateBody.slice(cursorNew, cursorNew + untouchedOrig.length);
      expect(untouchedNew).toBe(untouchedOrig);
      cursorOrig = edit.end;
      cursorNew += untouchedOrig.length + edit.text.length;
    }
    expect(plan1.candidateBody.slice(cursorNew)).toBe(raw.slice(cursorOrig));

    // Comments, blank lines, CRLF, quoted '#', and field order all preserved
    expect(plan1.candidateBody).toContain("# 中文头部注释 / English header\r\n\r\n");
    expect(plan1.candidateBody).toContain("title: \"Wave #1\"  # trailing title comment\r\n");
    expect(plan1.candidateBody).toContain("style: ocean  # 风格注释\r\n");
    expect(plan1.candidateBody).toContain("colormap: plasma  # keep explicit colormap\r\n");
    expect(plan1.candidateBody).toContain("    value: 0.75  # 初始振幅\r\n");
    expect(plan1.candidateBody).toContain("  yaw: 12.5  # 方位角\r\n");
    expect(plan1.candidateBody).toContain("  distance: 3.2");

    // Second consecutive save on patched text stays stable and preserves everything
    const allowed2 = {
      paramValues: { a: 0.5 },
      view: { yaw: -10, pitch: 35, distance: 3.2 },
    };
    const fallback2 = stringifyYaml(plot3dToYamlObject(parsePlot3D(plan1.candidateBody, parseYaml).spec, allowed2)).trimEnd();
    const plan2 = planPlot3DSave(plan1.candidateBody, allowed2, fallback2, parseYaml);
    expect(plan2.mode).toBe("in-place");
    expect(plan2.candidateBody).toContain("# 中文头部注释 / English header\r\n\r\n");
    expect(plan2.candidateBody).toContain("    value: 0.5  # 初始振幅\r\n");
    expect(plan2.candidateBody).toContain("  yaw: -10  # 方位角\r\n");
    expect(plan2.candidateBody).toContain("  distance: 3.2");
  });

  it("supports safe in-place patching of 2D ranges and inline param objects/arrays while preserving comments", async () => {
    const { parseYaml, stringifyYaml } = await createRealYamlHelpers();
    const raw = [
      "# 2D plot comment",
      "y: a*x",
      "x: [0, 0.00001]  # tiny range",
      "params:",
      "  a: {min: 0, max: 1, step: 0.00001}  # inline param",
      "  b: [0, 2, 1]  # array param",
    ].join("\n");

    const allowed = { paramValues: { a: 0.4, b: 1.5 }, style: "academic" as const };
    const fallback = stringifyYaml(plot2dToYamlObject(parsePlot2D(raw, parseYaml).spec, allowed)).trimEnd();
    const plan = planPlot2DSave(raw, allowed, fallback, parseYaml);
    expect(plan.mode).toBe("in-place");
    expect(plan.candidateBody).toContain("x: [0, 0.00001]  # tiny range");
    expect(plan.candidateBody).toContain("a: {min: 0, max: 1, step: 0.00001, value: 0.4}  # inline param");
    expect(plan.candidateBody).toContain("b: [0, 2, 1.5]  # array param");
    expect(plan.candidateBody).toContain("style: academic");
  });

  it("routes L1 shorthand, anchors/aliases, duplicate keys, block scalars, and inline view to needs-preview without silent overwrite", async () => {
    const { parseYaml, stringifyYaml } = await createRealYamlHelpers();

    // 1. L1 shorthand -> l1-to-l2
    const l1 = "sin(x)";
    const l1Plan = planPlot2DSave(
      l1,
      { style: "ocean" },
      stringifyYaml(plot2dToYamlObject(parsePlot2D(l1, parseYaml).spec, { style: "ocean" })).trimEnd(),
      parseYaml,
    );
    expect(l1Plan.mode).toBe("needs-preview");
    expect(l1Plan.reason).toBe("l1-to-l2");

    // 2. Anchors / aliases -> complex-yaml
    const anchored = "x: &r [-2, 2]\ny: *r\nz: x+y";
    expect(patchPlot3DYaml(anchored, { style: "ocean" })).toMatchObject({
      status: "needs-preview",
      reason: "complex-yaml",
    });

    // 3. Duplicate key -> duplicate-key
    const dup = "z: x+y\nstyle: fresh\nstyle: sunset";
    expect(patchPlot3DYaml(dup, { style: "ocean" })).toMatchObject({
      status: "needs-preview",
      reason: "duplicate-key",
    });

    // 4. Block scalar on target field -> block-scalar
    const blockScalar = "z: x+y\nstyle: |\n  sunset";
    expect(patchPlot3DYaml(blockScalar, { style: "ocean" })).toMatchObject({
      status: "needs-preview",
      reason: "block-scalar",
    });

    // 5. Inline view structure -> inline-structure
    const inlineView = "z: x+y\nview: {yaw: 10, pitch: 20}";
    expect(patchPlot3DYaml(inlineView, { view: { yaw: 15, pitch: 20, distance: 2.6 } })).toMatchObject({
      status: "needs-preview",
      reason: "inline-structure",
    });

    // 6. Inline params map -> inline-structure
    const inlineParams = "y: a*x\nparams: {a: [0, 1, 0.5]}";
    expect(patchPlot2DYaml(inlineParams, { paramValues: { a: 0.8 } })).toMatchObject({
      status: "needs-preview",
      reason: "inline-structure",
    });
  });
});

describe("S2.1b: preserve source positions, block scalars, and real error categories", () => {
  it("preserves block scalar content (#, %%, colons, blank lines) in plot2d and plot3d", async () => {
    const { parseYaml } = await createRealYamlHelpers();

    const src2d = [
      "# outer comment",
      "%% obsidian comment",
      "",
      "title: |",
      "  # not a comment",
      "",
      "  %% keep me: yes",
      "y: sin(x)",
    ].join("\r\n");

    const parsed2d = parsePlot2D(src2d, parseYaml);
    expect(parsed2d.spec.title).toBe("# not a comment\n\n%% keep me: yes\n");
    expect(parsed2d.spec.curves).toHaveLength(1);

    const src3d = [
      "# header",
      "title: \"f(x, y): wave\"",
      "z: sin(x) * cos(y)",
    ].join("\r\n");
    const parsed3d = parsePlot3D(src3d, parseYaml);
    expect(parsed3d.spec.title).toBe("f(x, y): wave");
    expect(parsed3d.spec.surfaces).toHaveLength(1);

    // detectForm also retains block scalar lines
    const form = detectForm(src2d);
    expect(form.form).toBe("L2");
    if (form.form === "L2") {
      expect(form.text).toContain("# not a comment");
      expect(form.text).toContain("%% keep me: yes");
    }
    const detected = detectSourceForm(src2d);
    expect(detected.form).toBe("L2");
  });

  it("maps YAML syntax error and L1/L2 expression errors back to original 1-based line and column", async () => {
    const { parseYaml } = await createRealYamlHelpers();

    // 1. YAML EOF error after blanks, comments, and CRLF points to original line 5
    const brokenPlot2d = [
      "# line 1 comment",
      "%% line 2 obsidian comment",
      "",
      "title: ok",
      "y: [sin(x)",
    ].join("\r\n");

    let yamlErr: FastVizError | null = null;
    try {
      parsePlot2D(brokenPlot2d, parseYaml);
    } catch (e) {
      yamlErr = e as FastVizError;
    }
    expect(yamlErr).toBeInstanceOf(FastVizError);
    expect(yamlErr?.code).toBe("CONFIG_INVALID");
    expect(yamlErr?.detail?.line).toBe(5);
    expect(yamlErr?.detail?.column).toBeUndefined();

    // 2. Non-EOF YAML indentation error preserves exact line and column
    const badIndent = [
      "# comment",
      "z: x + y",
      "  bad: 1",
    ].join("\r\n");
    let indentErr: FastVizError | null = null;
    try {
      parsePlot3D(badIndent, parseYaml);
    } catch (e) {
      indentErr = e as FastVizError;
    }
    expect(indentErr).toBeInstanceOf(FastVizError);
    expect(indentErr?.code).toBe("CONFIG_INVALID");
    expect(indentErr?.detail?.line).toBe(3);
    expect(indentErr?.detail?.column).toBeGreaterThanOrEqual(1);

    // 3. L1 expression error maps token offset back to original line & column + field
    const l1Bad = [
      "# comment",
      "",
      "  y = sin(x) + badvar",
    ].join("\r\n");
    let l1Err: FastVizError | null = null;
    try {
      parsePlot2D(l1Bad, parseYaml);
    } catch (e) {
      l1Err = e as FastVizError;
    }
    expect(l1Err).toBeInstanceOf(FastVizError);
    expect(l1Err?.code).toBe("EXPR_UNKNOWN_SYMBOL");
    expect(l1Err?.detail?.line).toBe(3);
    expect(l1Err?.detail?.column).toBe(16);
    expect(l1Err?.detail?.field).toBe("y");

    // 4. L2 expression error maps token offset back to original line & column + field
    const l2Bad = [
      "# comment",
      "",
      "z: x + badsym",
    ].join("\r\n");
    let l2Err: FastVizError | null = null;
    try {
      parsePlot3D(l2Bad, parseYaml);
    } catch (e) {
      l2Err = e as FastVizError;
    }
    expect(l2Err).toBeInstanceOf(FastVizError);
    expect(l2Err?.code).toBe("EXPR_UNKNOWN_SYMBOL");
    expect(l2Err?.detail?.line).toBe(3);
    expect(l2Err?.detail?.column).toBe(8);
    expect(l2Err?.detail?.field).toBe("z");

    // 5. renderErrorCard shows field + location and preserves untouched raw source
    const { host } = createMockDom();
    renderErrorCard(host, l2Err!, l2Bad);
    const mockHost = host as unknown as MockElement;
    const locEl = mockHost.findAll((el) => el.classList.contains("fastviz-error-location"))[0];
    expect(locEl?.textContent).toContain("z");
    expect(locEl?.textContent).toContain("3");
    expect(locEl?.textContent).toContain("8");
    const preEl = mockHost.findAll((el) => el.tagName === "pre")[0];
    expect(preEl?.textContent).toBe(l2Bad);
  });
});

describe("S2.2a: freeze legacy fill bound semantics and report ambiguity", () => {
  it("preserves legacy curve reference for y: x with fill {y1: x^2, y2: 0}, warns once, and treats y2: '0' as x-axis", async () => {
    const { parseYaml } = await createRealYamlHelpers();

    const legacy = parsePlot2D("y: x\nfill:\n  y1: x^2\n  y2: 0", parseYaml);
    expect(legacy.fills).toHaveLength(1);
    expect(legacy.fills[0]?.y1Bound).toMatchObject({ kind: "expression", expr: "x^2" });
    expect(legacy.fills[0]?.y2Bound).toMatchObject({
      kind: "reference",
      curveIndex: 0,
      expr: "x",
      source: "legacy-number-ref",
    });
    expect(legacy.fills[0]?.y2.evaluate(Float64Array.of(3))).toBe(3);
    expect(legacy.warnings).toHaveLength(1);
    expect(legacy.warnings?.[0]).toMatchObject({
      code: "FILL_BOUND_AMBIGUOUS",
      field: "fill[0].y2",
      value: 0,
      interpretedAs: "reference",
      curveIndex: 0,
      curveExpr: "x",
    });

    const explicitZero = parsePlot2D("y: x\nfill:\n  y1: x^2\n  y2: \"0\"", parseYaml);
    expect(explicitZero.fills[0]?.y2Bound).toMatchObject({
      kind: "constant",
      value: 0,
      expr: "0",
      source: "string-expression",
    });
    expect(explicitZero.fills[0]?.y2.evaluate(Float64Array.of(3))).toBe(0);
    expect(explicitZero.warnings).toBeUndefined();
  });

  it("handles y1 matching first function, out-of-range, negative, decimal, multi-curve, and omitted y2", async () => {
    const { parseYaml } = await createRealYamlHelpers();

    // y1 exactly equals first function -> legacy zero fallback
    const sameAsFirst = parsePlot2D("y: x\nfill:\n  y1: x\n  y2: 0", parseYaml);
    expect(sameAsFirst.fills[0]?.y2Bound).toMatchObject({
      kind: "constant",
      value: 0,
      source: "legacy-zero-fallback",
    });
    expect(sameAsFirst.fills[0]?.y2.evaluate(Float64Array.of(4))).toBe(0);
    expect(sameAsFirst.warnings?.[0]?.interpretedAs).toBe("constant");

    // Out-of-range positive integer -> constant, no warning
    const outOfRange = parsePlot2D("y: x\nfill:\n  y1: x^2\n  y2: 3", parseYaml);
    expect(outOfRange.fills[0]?.y2Bound).toMatchObject({ kind: "constant", value: 3, source: "number-constant" });
    expect(outOfRange.fills[0]?.y2.evaluate(Float64Array.of(2))).toBe(3);
    expect(outOfRange.warnings).toBeUndefined();

    // Negative number -> constant, no warning
    const negative = parsePlot2D("y: x\nfill:\n  y1: x^2\n  y2: -2", parseYaml);
    expect(negative.fills[0]?.y2Bound).toMatchObject({ kind: "constant", value: -2, source: "number-constant" });
    expect(negative.fills[0]?.y2.evaluate(Float64Array.of(2))).toBe(-2);
    expect(negative.warnings).toBeUndefined();

    // Multi-curve bare indices 0 and 1 -> legacy references with warnings
    const multi = parsePlot2D("y: [x, x^2]\nfill:\n  y1: 0\n  y2: 1", parseYaml);
    expect(multi.fills[0]?.y1Bound).toMatchObject({ kind: "reference", curveIndex: 0, expr: "x" });
    expect(multi.fills[0]?.y2Bound).toMatchObject({ kind: "reference", curveIndex: 1, expr: "x^2" });
    expect(multi.fills[0]?.y1.evaluate(Float64Array.of(3))).toBe(3);
    expect(multi.fills[0]?.y2.evaluate(Float64Array.of(3))).toBe(9);
    expect(multi.warnings).toHaveLength(2);

    // Omitted y2 -> default zero, no warning
    const omitted = parsePlot2D("y: x\nfill:\n  y1: x^2", parseYaml);
    expect(omitted.fills[0]?.y2Bound).toMatchObject({ kind: "constant", value: 0, source: "default-zero" });
    expect(omitted.fills[0]?.y2.evaluate(Float64Array.of(3))).toBe(0);
    expect(omitted.warnings).toBeUndefined();
  });
});

describe("S2.2b: explicit {curve: i} fill references, validation, and roundtrip", () => {
  it("resolves {curve: i} strictly against explicit y functions without ambiguity warnings", async () => {
    const { parseYaml, stringifyYaml } = await createRealYamlHelpers();

    const src = [
      "y:",
      "  - x^2",
      "  - x + 1",
      "parametric:",
      "  x: cos(t)",
      "  y: sin(t)",
      "  t: [0, 6.28]",
      "fill:",
      "  y1: { curve: 0 }",
      "  y2: { curve: 1 }",
    ].join("\n");

    const compiled = parsePlot2D(src, parseYaml);
    expect(compiled.warnings).toBeUndefined();
    expect(compiled.fills[0]?.y1Bound).toEqual({
      kind: "reference",
      curveIndex: 0,
      expr: "x^2",
      source: "explicit-curve-ref",
    });
    expect(compiled.fills[0]?.y2Bound).toEqual({
      kind: "reference",
      curveIndex: 1,
      expr: "x + 1",
      source: "explicit-curve-ref",
    });
    expect(compiled.fills[0]?.y1.evaluate(Float64Array.of(3))).toBe(9);
    expect(compiled.fills[0]?.y2.evaluate(Float64Array.of(3))).toBe(4);

    // Roundtrip serialization & S1.3a candidate validation preserve both explicit refs
    const yamlObj = plot2dToYamlObject(compiled.spec);
    const dumped = stringifyYaml(yamlObj);
    const recompiled = parsePlot2D(dumped, parseYaml);
    expect(recompiled.spec.fills?.[0]?.y1).toEqual({ curve: 0 });
    expect(recompiled.spec.fills?.[0]?.y2).toEqual({ curve: 1 });
    const validation = validatePlot2DCandidate(src, dumped, parseYaml);
    expect(validation.ok).toBe(true);

    // Reordering explicit y curves updates target according to 0-based explicit index rule
    const reordered = parsePlot2D(
      "y: [x + 1, x^2]\nfill:\n  y1: { curve: 0 }\n  y2: \"0\"",
      parseYaml,
    );
    expect(reordered.fills[0]?.y1Bound).toMatchObject({ kind: "reference", curveIndex: 0, expr: "x + 1" });
    expect(reordered.fills[0]?.y2Bound).toMatchObject({ kind: "constant", value: 0 });
    expect(reordered.fills[0]?.y1.evaluate(Float64Array.of(3))).toBe(4);
    expect(reordered.fills[0]?.y2.evaluate(Float64Array.of(3))).toBe(0);
    expect(reordered.warnings).toBeUndefined();
  });

  it("rejects out-of-range, decimal, negative, extra-key, and parametric-only {curve} refs with field paths", async () => {
    const { parseYaml } = await createRealYamlHelpers();

    const expectFillErr = (src: string, code: FastVizError["code"], field: string): void => {
      try {
        parsePlot2D(src, parseYaml);
      } catch (e) {
        expect(e).toBeInstanceOf(FastVizError);
        const err = e as FastVizError;
        expect(err.code).toBe(code);
        expect(err.detail?.field).toBe(field);
        return;
      }
      throw new Error(`Expected ${code} at ${field}`);
    };

    // Out-of-range explicit index (parametric curve does NOT count as explicit function #1)
    expectFillErr(
      "y: x\nparametric:\n  x: t\n  y: t\n  t: [0, 1]\nfill:\n  y1: { curve: 1 }",
      "CONFIG_INVALID",
      "fill[0].y1.curve",
    );
    // Out-of-range with 0 explicit functions (implicit only)
    expectFillErr(
      "implicit: x^2 + y^2 = 1\nfill:\n  y1: { curve: 0 }",
      "CONFIG_INVALID",
      "fill[0].y1.curve",
    );
    // Decimal index
    expectFillErr("y: x\nfill:\n  y1: { curve: 0.5 }", "CONFIG_INVALID", "fill[0].y1.curve");
    // Negative index
    expectFillErr("y: x\nfill:\n  y1: x\n  y2: { curve: -1 }", "CONFIG_INVALID", "fill[0].y2.curve");
    // Extra field
    expectFillErr("y: x\nfill:\n  y1: x\n  y2: { curve: 0, extra: true }", "CONFIG_UNKNOWN_KEY", "fill[0].y2.extra");
    // Missing curve field
    expectFillErr("y: x\nfill:\n  y1: {}", "CONFIG_INVALID", "fill[0].y1.curve");
  });
});

describe("S2.3a: verify documented 3D resolution, opacity, and params.presets bounds", () => {
  it("enforces exact global (10..200), explicit/parametric (2..200), implicit (8..48), and opacity (0.05..1) bounds", async () => {
    const { parseYaml } = await createRealYamlHelpers();

    // Global 3D resolution: 10 and 200 valid; 9 and 201 rejected
    expect(parsePlot3D("z: x+y\nresolution: 10", parseYaml).spec.resolution).toBe(10);
    expect(parsePlot3D("z: x+y\nresolution: 200", parseYaml).spec.resolution).toBe(200);
    expect(() => parsePlot3D("z: x+y\nresolution: 9", parseYaml)).toThrow(FastVizError);
    expect(() => parsePlot3D("z: x+y\nresolution: 201", parseYaml)).toThrow(FastVizError);

    // Per-surface explicit & parametric resolution: 2..200 valid; 1 and 201 rejected
    expect(parsePlot3D("z:\n  expr: x+y\n  resolution: 2", parseYaml).spec.surfaces[0]?.resolution).toBe(2);
    expect(parsePlot3D("z:\n  expr: x+y\n  resolution: 200", parseYaml).spec.surfaces[0]?.resolution).toBe(200);
    expect(() => parsePlot3D("z:\n  expr: x+y\n  resolution: 1", parseYaml)).toThrow(FastVizError);
    expect(() => parsePlot3D("z:\n  expr: x+y\n  resolution: 201", parseYaml)).toThrow(FastVizError);

    // 3D implicit resolution: 8..48 valid; 7 and 49 rejected
    expect(parsePlot3D("implicit:\n  expr: x^2+y^2+z^2=1\n  resolution: 8", parseYaml).spec.surfaces[0]?.resolution).toBe(8);
    expect(parsePlot3D("implicit:\n  expr: x^2+y^2+z^2=1\n  resolution: 48", parseYaml).spec.surfaces[0]?.resolution).toBe(48);
    expect(() => parsePlot3D("implicit:\n  expr: x^2+y^2+z^2=1\n  resolution: 7", parseYaml)).toThrow(FastVizError);
    expect(() => parsePlot3D("implicit:\n  expr: x^2+y^2+z^2=1\n  resolution: 49", parseYaml)).toThrow(FastVizError);

    // Opacity: 0.05..1 valid; 0.04 and 1.01 rejected
    expect(parsePlot3D("z: x+y\nopacity: 0.05", parseYaml).spec.opacity).toBe(0.05);
    expect(parsePlot3D("z: x+y\nopacity: 1", parseYaml).spec.opacity).toBe(1);
    expect(() => parsePlot3D("z: x+y\nopacity: 0.04", parseYaml)).toThrow(FastVizError);
    expect(() => parsePlot3D("z: x+y\nopacity: 1.01", parseYaml)).toThrow(FastVizError);

    // params.presets nested under params (top-level presets is unknown key)
    const withPresets = parsePlot3D(
      "z: a*x\nparams:\n  a: [0, 2, 1]\n  presets:\n    - label: Half\n      values: { a: 0.5 }",
      parseYaml,
    );
    expect(withPresets.spec.paramPresets).toHaveLength(1);
    expect(() => parsePlot3D("z: x\npresets: []", parseYaml)).toThrow(/未知配置键/);
  });

  it("S2.3b: preserves original Unicode math expression text across 2D and 3D roundtrips", async () => {
    const { parseYaml, stringifyYaml } = await createRealYamlHelpers();

    const p2d = parsePlot2D("y: \"2×x − π\"\nx: [\"−π\", \"π\"]", parseYaml);
    expect(p2d.spec.x.min).toBeCloseTo(-Math.PI, 12);
    expect(p2d.spec.x.max).toBeCloseTo(Math.PI, 12);
    expect(p2d.spec.curves[0]?.type === "function" ? p2d.spec.curves[0].y : "").toBe("2×x − π");
    const dumped2d = stringifyYaml(plot2dToYamlObject(p2d.spec));
    expect(dumped2d).toContain("2×x − π");
    expect(dumped2d).toContain("−π");
    expect(validatePlot2DCandidate("y: \"2×x − π\"\nx: [\"−π\", \"π\"]", dumped2d, parseYaml).ok).toBe(true);

    const p3d = parsePlot3D("z: \"cos(π×x) − sin(π×y)\"\nx: [\"−π\", \"π\"]", parseYaml);
    expect(p3d.spec.surfaces[0]?.type === "explicit" ? p3d.spec.surfaces[0].z : "").toBe("cos(π×x) − sin(π×y)");
    const dumped3d = stringifyYaml(plot3dToYamlObject(p3d.spec));
    expect(dumped3d).toContain("cos(π×x) − sin(π×y)");
    expect(validatePlot3DCandidate("z: \"cos(π×x) − sin(π×y)\"\nx: [\"−π\", \"π\"]", dumped3d, parseYaml).ok).toBe(true);
  });

  it("S2.3c: supports declared variable/param implicit multiplication in 2D and 3D configs while rejecting reserved function names as params", async () => {
    const { parseYaml } = await createRealYamlHelpers();

    const p2d = parsePlot2D("y: a(x(x+1))\nparams:\n  a: [0, 5, 2]", parseYaml);
    expect(p2d.curves[0]?.type).toBe("function");
    if (p2d.curves[0]?.type === "function") {
      expect(p2d.curves[0].y.evaluate(Float64Array.of(2, 2))).toBe(12);
    }

    const p3d = parsePlot3D(
      "parametric:\n  x: u(v+1)\n  y: v(u-1)\n  z: u+v\n  u: [0, 2]\n  v: [0, 2]",
      parseYaml,
    );
    expect(p3d.surfaces[0]?.type).toBe("parametric");
    if (p3d.surfaces[0]?.type === "parametric") {
      expect(p3d.surfaces[0].x.evaluate(Float64Array.of(2, 3))).toBe(8);
      expect(p3d.surfaces[0].y.evaluate(Float64Array.of(2, 3))).toBe(3);
    }

    // Reserved function name as param is still rejected
    expect(() => parsePlot2D("y: sin(x)\nparams:\n  sin: [0, 1, 0.5]", parseYaml)).toThrow(FastVizError);
  });

  it("S2.3d: shared implicit equation scanner handles F=c, iso, and rejects ==, multi-=, empty sides, and bad parens consistently", async () => {
    const { parseYaml } = await createRealYamlHelpers();

    // Valid F=c and F + iso
    const eq = parseImplicitEquation("x^2 + y^2 = 1", undefined, "implicit[0]");
    expect(eq.compileExpr).toBe("(x^2 + y^2) - (1)");
    expect(eq.displayExpr).toBe("x^2 + y^2 = 1");
    expect(eq.iso).toBeUndefined();
    expect(eq.eqOffset).toBe(10);

    const withIso = parseImplicitEquation("x^2 + y^2", 4, "implicit[0]");
    expect(withIso.compileExpr).toBe("x^2 + y^2");
    expect(withIso.iso).toBe(4);

    // Rejections across shared scanner, 2D config, and 3D config
    for (const bad of ["x^2 + y^2 == 1", "x = y = 1", "= 1", "x^2 =", "(x + y = 1)", "(x + y = 1", "x + y) = 1"]) {
      expect(() => parseImplicitEquation(bad, undefined, "implicit[0]")).toThrow(FastVizError);
      expect(() => parsePlot2D(`implicit: "${bad}"`, parseYaml)).toThrow(FastVizError);
      expect(() => parsePlot3D(`implicit: "${bad}"`, parseYaml)).toThrow(FastVizError);
    }

    // Equation + non-zero iso rejected consistently
    expect(() => parseImplicitEquation("x^2 + y^2 = 1", 2, "implicit[0]")).toThrow(/iso/);
    expect(() => parsePlot2D("implicit:\n  expr: x^2 + y^2 = 1\n  iso: 2", parseYaml)).toThrow(/iso/);
    expect(() => parsePlot3D("implicit:\n  expr: x^2 + y^2 + z^2 = 1\n  iso: 2", parseYaml)).toThrow(/iso/);
  });

  it("S2.3e: distinguishes nested comparisons from top-level implicit equation separator consistently", async () => {
    const { parseYaml } = await createRealYamlHelpers();

    const parsed = parseImplicitEquation("if(x>0,x,0)=y", undefined, "implicit[0]");
    expect(parsed.compileExpr).toBe("(if(x>0,x,0)) - (y)");
    expect(parsed.iso).toBeUndefined();

    const p2d = parsePlot2D("implicit: \"if(x>0,x,0)=y\"", parseYaml);
    expect(p2d.curves[0]?.type).toBe("implicit");
    if (p2d.curves[0]?.type === "implicit") {
      expect(p2d.curves[0].expr.evaluate(Float64Array.of(2, 2))).toBe(0);
      expect(p2d.curves[0].expr.evaluate(Float64Array.of(-1, 0))).toBe(0);
    }

    const p3d = parsePlot3D("implicit: \"if(x>0,x,0)+z=y\"", parseYaml);
    expect(p3d.surfaces[0]?.type).toBe("implicit");
    if (p3d.surfaces[0]?.type === "implicit") {
      expect(p3d.surfaces[0].expr.evaluate(Float64Array.of(2, 5, 3))).toBe(0);
    }

    // Multiple top-level `=` still rejected
    expect(() => parsePlot2D("implicit: \"a = b = c\"", parseYaml)).toThrow(FastVizError);
  });
});
