import { describe, expect, it } from "vitest";
import { parsePlot2D } from "../../src/core/config/plot2dConfig";
import { parsePlot3D } from "../../src/core/config/plot3dConfig";
import {
  resolvePreviewImplicitResolution2D,
  resolvePreviewResolution3D,
  samplePlot2D,
  samplePlot2DFills,
  samplePlot2DInitial,
  samplePlot3D,
} from "../../src/core/runtime/plotModel";
import { handleSamplingWorkerRequest } from "../../src/core/runtime/samplingWorkerEntry";
import { buildPlot3DCompileKey } from "../../src/core/runtime/samplingWorkerPool";
import { ensurePlot2DLayers, updateAxes } from "../../src/render/svg/axes2d";
import { CurvePathPool } from "../../src/render/svg/plot2dPrimitives";
import { getPlotStylePreset } from "../../src/render/styles";
import type { Plot2DModel } from "../../src/core/runtime/plotModel";
import type { ThemeInfo } from "../../src/core/types";
import { createMockDom } from "../sandbox/domStub";

const LIGHT_THEME: ThemeInfo = {
  mode: "light",
  textColor: "#1e293b",
  mutedColor: "#64748b",
  gridColor: "#e2e8f0",
  accentColor: "#0284c7",
  backgroundColor: "#ffffff",
  fontFamily: "sans-serif",
};

const DARK_THEME: ThemeInfo = {
  mode: "dark",
  textColor: "#e2e8f0",
  mutedColor: "#94a3b8",
  gridColor: "#334155",
  accentColor: "#38bdf8",
  backgroundColor: "#141923",
  fontFamily: "sans-serif",
};

describe("S9.3a 2D auto-range deduplication", () => {
  it("skips second-pass curve and fill sampling on fixed-range plots", () => {
    const compiled = parsePlot2D("x: [-4, 4]\nyRange: [-2, 2]\n", () => ({
      y: "sin(x)",
      fill: { y1: "sin(x)", y2: 0 },
      x: [-4, 4],
      yRange: [-2, 2],
    }));
    const res = samplePlot2DInitial(compiled, []);
    expect(res.stats.curveSamples).toBe(1);
    expect(res.stats.reusedCurves).toBe(1);
    expect(res.stats.fillSamples).toBe(1);
    expect(res.stats.reusedFills).toBe(1);

    const directCurves = samplePlot2D(compiled, [], res.xView, res.yView);
    const directFills = samplePlot2DFills(compiled, [], res.xView);
    expect(Array.from(res.data[0]!.points)).toEqual(Array.from(directCurves[0]!.points));
    expect(res.fillsData[0]!.polygons.length).toBe(directFills[0]!.polygons.length);
  });

  it("reuses pass-1 fills on auto-y scenes while preserving second-pass curve accuracy and discontinuities", () => {
    const compiled = parsePlot2D("x: [-3, 3]\n", () => ({
      y: "1 / x",
      fill: { y1: "sin(x)", y2: 0 },
      x: [-3, 3],
    }));
    const res = samplePlot2DInitial(compiled, []);
    // Fills depend only on xView which did not change after firstFills -> reused!
    expect(res.stats.fillSamples).toBe(1);
    expect(res.stats.reusedFills).toBe(1);
    // Curve 1/x had auto-y -> resampled with final yView, preserving NaN discontinuity break
    expect(res.stats.curveSamples).toBe(2);
    expect(Array.from(res.data[0]!.points).some((v) => Number.isNaN(v))).toBe(true);
  });

  it("handles vector-field-only and implicit curves accurately", () => {
    const vf = parsePlot2D("x: [-2, 2]\n", () => ({
      vectorField: { dx: "-y", dy: "x", streamlines: true },
      x: [-2, 2],
    }));
    const vfRes = samplePlot2DInitial(vf, []);
    expect(vfRes.stats.curveSamples).toBe(0);
    expect(vfRes.stats.vectorFieldSamples).toBe(1);
    expect(vfRes.vectorFieldData).not.toBeNull();
    expect(vfRes.vectorFieldData!.arrows.length).toBeGreaterThan(0);

    const imp = parsePlot2D("x: [-3, 3]\nyRange: [-3, 3]\n", () => ({
      implicit: { expr: "x^2 + y^2 = 4", resolution: 40 },
      x: [-3, 3],
      yRange: [-3, 3],
    }));
    const impRes = samplePlot2DInitial(imp, []);
    expect(impRes.stats.curveSamples).toBe(1);
    expect(impRes.stats.reusedCurves).toBe(1);
    expect(impRes.data[0]!.points.length).toBeGreaterThan(20);
  });
});

describe("S9.3b incremental axes and curve path updates", () => {
  it("preserves axis/grid DOM node identity across fixed-range param updates and invalidates on value mutation or theme change", () => {
    const { doc } = createMockDom();
    const svg = doc.createElement("svg") as unknown as SVGSVGElement;
    const layers = ensurePlot2DLayers(svg, "clip-s93b");
    const xRange = { min: -5, max: 5 };
    const yRange = { min: -2, max: 2 };

    const g1 = updateAxes(svg, layers, {
      width: 600,
      height: 360,
      x: xRange,
      y: yRange,
      clipId: "clip-s93b",
      gridColor: LIGHT_THEME.gridColor,
      fontFamily: LIGHT_THEME.fontFamily,
      themeMode: LIGHT_THEME.mode,
      locale: "zh",
    });
    const firstGridNode = layers.gridLayer.children[0];
    const firstLabelNode = layers.labelsLayer.children[0];
    expect(firstGridNode).toBeDefined();
    expect(firstLabelNode).toBeDefined();

    // 100 consecutive frames with same viewport -> exact same DOM node identity (zero rebuild)
    for (let i = 0; i < 100; i += 1) {
      const gi = updateAxes(svg, layers, {
        width: 600,
        height: 360,
        x: xRange,
        y: yRange,
        clipId: "clip-s93b",
        gridColor: LIGHT_THEME.gridColor,
        fontFamily: LIGHT_THEME.fontFamily,
        themeMode: LIGHT_THEME.mode,
        locale: "zh",
      });
      expect(gi).toBe(g1);
      expect(layers.gridLayer.children[0]).toBe(firstGridNode);
      expect(layers.labelsLayer.children[0]).toBe(firstLabelNode);
    }

    // Mutate numeric values on the SAME xRange object -> must invalidate and rebuild!
    xRange.min = -10;
    xRange.max = 10;
    const g2 = updateAxes(svg, layers, {
      width: 600,
      height: 360,
      x: xRange,
      y: yRange,
      clipId: "clip-s93b",
      gridColor: LIGHT_THEME.gridColor,
      fontFamily: LIGHT_THEME.fontFamily,
      themeMode: LIGHT_THEME.mode,
      locale: "zh",
    });
    expect(g2).not.toBe(g1);
    expect(layers.gridLayer.children[0]).not.toBe(firstGridNode);

    // Theme change -> must invalidate and rebuild!
    const gridAfterRange = layers.gridLayer.children[0];
    const g3 = updateAxes(svg, layers, {
      width: 600,
      height: 360,
      x: xRange,
      y: yRange,
      clipId: "clip-s93b",
      gridColor: DARK_THEME.gridColor,
      fontFamily: DARK_THEME.fontFamily,
      themeMode: DARK_THEME.mode,
      locale: "zh",
    });
    expect(g3).not.toBe(g2);
    expect(layers.gridLayer.children[0]).not.toBe(gridAfterRange);
  });

  it("reuses curve paths across 100 updates, cleans excess segments and stale attributes", () => {
    const { doc } = createMockDom();
    const svg = doc.createElement("svg") as unknown as SVGSVGElement;
    const layers = ensurePlot2DLayers(svg, "clip-pool");
    const geom = updateAxes(svg, layers, {
      width: 500,
      height: 300,
      x: { min: -2, max: 2 },
      y: { min: -2, max: 2 },
      clipId: "clip-pool",
    });
    const compiled = parsePlot2D("x: [-2, 2]\nyRange: [-2, 2]\n", () => ({
      y: ["sin(x)", "cos(x)"],
      x: [-2, 2],
      yRange: [-2, 2],
    }));
    const model: Plot2DModel = {
      kind: "plot",
      key: "pool",
      sourceHash: "h",
      compiled,
      paramValues: [],
      styleOverride: null,
      hiddenCurves: new Set<number>(),
      xView: { min: -2, max: 2 },
      yView: { min: -2, max: 2 },
      initialView: { x: { min: -2, max: 2 }, y: { min: -2, max: 2 } },
      data: samplePlot2D(compiled, [], { min: -2, max: 2 }, { min: -2, max: 2 }),
      vectorsData: [],
      pointsData: [],
      fillsData: [],
      riemannData: null,
      vectorFieldData: null,
      userSeeds: [],
    };
    const pool = new CurvePathPool();
    const preset = getPlotStylePreset("academic", LIGHT_THEME);

    pool.render(layers.curveLayer, doc as unknown as Document, model, geom, preset, LIGHT_THEME);
    const initialCount = layers.curveLayer.children.length;
    const firstPath = layers.curveLayer.children[0];
    expect(initialCount).toBeGreaterThan(0);

    // 100 repeated updates with varying breaks -> node count stays bounded & stable
    for (let i = 0; i < 100; i += 1) {
      model.data = [
        { points: new Float64Array([-1, i * 0.01, Number.NaN, Number.NaN, 1, -i * 0.01]), yFinite: { min: -1, max: 1 } },
        i % 3 === 0
          ? { points: new Float64Array([]), yFinite: null }
          : { points: new Float64Array([-1, 0.5, 1, 0.5]), yFinite: { min: 0.5, max: 0.5 } },
      ];
      pool.render(layers.curveLayer, doc as unknown as Document, model, geom, preset, LIGHT_THEME);
    }
    expect(layers.curveLayer.children.length).toBeLessThanOrEqual(initialCount);
    expect(layers.curveLayer.children[0]).toBe(firstPath);

    // Hide all curves -> excess paths cleaned out completely
    model.hiddenCurves.add(0);
    model.hiddenCurves.add(1);
    pool.render(layers.curveLayer, doc as unknown as Document, model, geom, preset, LIGHT_THEME);
    expect(layers.curveLayer.children.length).toBe(0);
  });
});

describe("S9.3c preview sampling cap and final quality parity", () => {
  it("never lifts low resolution (10) and caps high resolution (200) per-surface during preview", () => {
    expect(resolvePreviewResolution3D(10, 1)).toBe(10);
    expect(resolvePreviewResolution3D(20, 1)).toBe(10);
    expect(resolvePreviewResolution3D(80, 1)).toBe(40);
    expect(resolvePreviewResolution3D(200, 1)).toBe(48);
    expect(resolvePreviewResolution3D(200, 4)).toBe(24);
    expect(resolvePreviewImplicitResolution2D(24, 1)).toBe(24);
    expect(resolvePreviewImplicitResolution2D(180, 1)).toBe(72);
    expect(resolvePreviewImplicitResolution2D(180, 6)).toBe(29);

    for (const res of [10, 20, 80, 200]) {
      const compiled = parsePlot3D("x: [-2, 2]\ny: [-2, 2]\n", () => ({
        z: "sin(x)*cos(y)",
        x: [-2, 2],
        y: [-2, 2],
        resolution: res,
      }));
      const previewRes = resolvePreviewResolution3D(res, 1);
      expect(previewRes).toBeLessThanOrEqual(res);
      const previewData = samplePlot3D(compiled, [], previewRes, null, { quality: "preview" });
      expect(previewData[0]!.nu - 1).toBeLessThanOrEqual(res);
      expect(previewData[0]!.nu - 1).toBe(previewRes);

      const finalData = samplePlot3D(compiled, [], res, null, { quality: "final" });
      expect(finalData[0]!.nu - 1).toBe(res);

      // Worker parity at preview and final
      const workerPreview = handleSamplingWorkerRequest({
        id: 1,
        compileKey: buildPlot3DCompileKey(compiled.spec),
        spec: compiled.spec,
        paramValues: [],
        resolution: previewRes,
        baseZRange: null,
        quality: "preview",
      });
      expect(workerPreview.response.ok).toBe(true);
      if (workerPreview.response.ok) {
        expect(Array.from(workerPreview.response.data[0]!.positions)).toEqual(Array.from(previewData[0]!.positions));
      }
    }
  });

  it("caps 2D implicit preview resolution while final release matches direct full sampling", () => {
    const compiled = parsePlot2D("x: [-5, 5]\nyRange: [-5, 5]\n", () => ({
      implicit: [
        { expr: "sin(3*x)+cos(3*y)=0", resolution: 120 },
        { expr: "sin(3*x)+cos(3*y)=0.2", resolution: 120 },
      ],
      x: [-5, 5],
      yRange: [-5, 5],
    }));
    const preview = samplePlot2D(compiled, [], compiled.spec.x, compiled.spec.y, { quality: "preview" });
    const final1 = samplePlot2D(compiled, [], compiled.spec.x, compiled.spec.y, { quality: "final" });
    const direct = samplePlot2D(compiled, [], compiled.spec.x, compiled.spec.y);
    expect(preview[0]!.points.length).toBeLessThan(final1[0]!.points.length);
    expect(Array.from(final1[0]!.points)).toEqual(Array.from(direct[0]!.points));
    expect(Array.from(final1[1]!.points)).toEqual(Array.from(direct[1]!.points));
  });
});
