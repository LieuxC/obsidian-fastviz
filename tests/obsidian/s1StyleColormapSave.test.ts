import { describe, expect, it, vi } from "vitest";
import { parsePlot3D } from "../../src/core/config/plot3dConfig";
import { parsePlot2D } from "../../src/core/config/plot2dConfig";
import { plot2dToYamlObject, plot3dToYamlObject } from "../../src/core/config/serialize";
import { resolvePlot2DStyle, resolvePlot3DColormap, resolvePlot3DStyle, type Plot2DModel, type Plot3DModel } from "../../src/core/runtime/plotModel";
import { createRealYamlHelpers } from "../../fixtures/s0/yamlHelper";

vi.mock("obsidian", () => ({
  MarkdownRenderChild: class {
    containerEl: HTMLElement;
    constructor(el: HTMLElement) { this.containerEl = el; }
  },
  Notice: class {},
  TFile: class {},
  stringifyYaml: (obj: unknown) => JSON.stringify(obj),
}));

import { buildPlot3DSaveOverrides } from "../../obsidian/plotChild";
import { buildPlot2DSaveOverrides } from "../../obsidian/plot2dChild";

function makePlot3DModel(compiled: ReturnType<typeof parsePlot3D>): Plot3DModel {
  return {
    kind: "plot3d",
    key: "note.md::3d",
    sourceHash: "h3d",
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

function makePlot2DModel(compiled: ReturnType<typeof parsePlot2D>): Plot2DModel {
  const xView = { ...compiled.spec.x };
  const yView = compiled.spec.y !== null ? { ...compiled.spec.y } : { min: -1, max: 1 };
  return {
    kind: "plot",
    key: "note.md::2d",
    sourceHash: "h2d",
    compiled,
    paramValues: compiled.spec.params.map((p) => p.value),
    styleOverride: null,
    styleReset: false,
    hiddenCurves: new Set<number>(),
    xView,
    yView,
    initialView: { x: { ...xView }, y: { ...yView } },
    data: [],
    vectorsData: [],
    pointsData: [],
    fillsData: [],
    riemannData: null,
    vectorFieldData: null,
    userSeeds: [],
  };
}

describe("S1.2 real Child save overrides for style & colormap", () => {
  it("omits style/finish/colormap overrides when untouched or camera-only, and distinguishes select vs reset", async () => {
    const { parseYaml, stringifyYaml } = await createRealYamlHelpers();

    // Case A: z: x+y + colormap: viridis (no style)
    const viridisCompiled = parsePlot3D("z: x+y\ncolormap: viridis", parseYaml);
    const viridisModel = makePlot3DModel(viridisCompiled);
    const untouchedOverrides = buildPlot3DSaveOverrides(viridisModel);
    expect(Object.hasOwn(untouchedOverrides, "style")).toBe(false);
    expect(Object.hasOwn(untouchedOverrides, "finish")).toBe(false);
    expect(Object.hasOwn(untouchedOverrides, "colormap")).toBe(false);
    const savedViridis = plot3dToYamlObject(viridisCompiled.spec, untouchedOverrides);
    expect(savedViridis).toEqual({ z: "x+y", colormap: "viridis" });

    // Case B: style: sunset + colormap: plasma -> camera-only rotation
    const plasmaCompiled = parsePlot3D("z: x+y\nstyle: sunset\ncolormap: plasma", parseYaml);
    const plasmaModel = makePlot3DModel(plasmaCompiled);
    plasmaModel.view = { yaw: 12, pitch: 28, distance: 3.1 };
    const cameraOverrides = buildPlot3DSaveOverrides(plasmaModel);
    expect(Object.hasOwn(cameraOverrides, "style")).toBe(false);
    expect(Object.hasOwn(cameraOverrides, "colormap")).toBe(false);
    const savedCamera = plot3dToYamlObject(plasmaCompiled.spec, cameraOverrides);
    expect(savedCamera.style).toBe("sunset");
    expect(savedCamera.colormap).toBe("plasma");
    const reloadedCamera = parsePlot3D(stringifyYaml(savedCamera), parseYaml);
    expect(reloadedCamera.spec.colormap).toBe("plasma");
    expect(reloadedCamera.spec.style).toBe("sunset");

    // Case C: user selects style then reverts back to original style
    plasmaModel.styleOverride = "ocean";
    expect(buildPlot3DSaveOverrides(plasmaModel).style).toBe("ocean");
    expect(resolvePlot3DColormap(plasmaModel, "fresh")).toBe("plasma");
    plasmaModel.styleOverride = null;
    expect(Object.hasOwn(buildPlot3DSaveOverrides(plasmaModel), "style")).toBe(false);
    expect(resolvePlot3DStyle(plasmaModel, "fresh")).toBe("sunset");

    // Case D: explicit reset of style and colormap
    plasmaModel.styleReset = true;
    plasmaModel.colormapReset = true;
    const resetOverrides = buildPlot3DSaveOverrides(plasmaModel);
    expect(resetOverrides.style).toBeNull();
    expect(resetOverrides.colormap).toBeNull();
    expect(resolvePlot3DStyle(plasmaModel, "fresh")).toBe("fresh");
    expect(resolvePlot3DColormap(plasmaModel, "fresh")).toBe("fresh");
    const savedReset = plot3dToYamlObject(plasmaCompiled.spec, resetOverrides);
    expect(savedReset.style).toBeUndefined();
    expect(savedReset.colormap).toBeUndefined();
  });

  it("distinguishes untouched, selected, and reset style in Plot2DChild save overrides", async () => {
    const { parseYaml } = await createRealYamlHelpers();
    const compiled = parsePlot2D("y: sin(x)\nstyle: sunset", parseYaml);
    const model = makePlot2DModel(compiled);

    // Untouched: style omitted in overrides, preserved from spec
    const untouched = buildPlot2DSaveOverrides(model);
    expect(Object.hasOwn(untouched, "style")).toBe(false);
    expect(plot2dToYamlObject(compiled.spec, untouched).style).toBe("sunset");

    // Selected style
    model.styleOverride = "ocean";
    expect(buildPlot2DSaveOverrides(model).style).toBe("ocean");
    expect(resolvePlot2DStyle(model, "fresh")).toBe("ocean");
    expect(plot2dToYamlObject(compiled.spec, buildPlot2DSaveOverrides(model)).style).toBe("ocean");

    // Explicit reset to default
    model.styleOverride = null;
    model.styleReset = true;
    expect(buildPlot2DSaveOverrides(model).style).toBeNull();
    expect(resolvePlot2DStyle(model, "fresh")).toBe("fresh");
    expect(plot2dToYamlObject(compiled.spec, buildPlot2DSaveOverrides(model)).style).toBeUndefined();
  });
});
