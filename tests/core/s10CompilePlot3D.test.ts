import { describe, expect, it } from "vitest";
import { compilePlot3DSpec } from "../../src/core/config/compilePlot3D";
import { parsePlot3D } from "../../src/core/config/plot3dConfig";
import { samplePlot3D, samplePlot3DExtras } from "../../src/core/runtime/plotModel";
import { handleSamplingWorkerRequest } from "../../src/core/runtime/samplingWorkerEntry";
import { buildPlot3DCompileKey } from "../../src/core/runtime/samplingWorkerPool";
import { FastVizError } from "../../src/core/errors";

describe("S10.1 shared Plot3D spec compiler", () => {
  it("S10.1a: matches explicit single/multi-surface masks, indices, coordinates, and reordered params", () => {
    const compiled = parsePlot3D("z: a*sin(x) + b*cos(y)", () => ({
      z: [
        { expr: "a * sin(x) + b * cos(y)", resolution: 12 },
        { expr: "b * x - a * y", resolution: 10 },
      ],
      params: {
        b: [-2, 2, 0.5],
        a: [-2, 2, 0.5],
      },
      resolution: 16,
    }));

    const recompiled = compilePlot3DSpec(compiled.spec, { includeReadout: true });
    expect(recompiled.paramNames).toEqual(["b", "a"]);

    const mainData = samplePlot3D(compiled, [0.5, 1.5], 16, null);
    const sharedData = samplePlot3D(recompiled, [0.5, 1.5], 16, null);
    const workerOut = handleSamplingWorkerRequest({
      id: 101,
      compileKey: buildPlot3DCompileKey(compiled.spec),
      spec: compiled.spec,
      paramValues: [0.5, 1.5],
      resolution: 16,
      baseZRange: null,
    });

    expect(workerOut.response.ok).toBe(true);
    if (!workerOut.response.ok) return;
    expect(workerOut.response.data).toHaveLength(2);
    for (let i = 0; i < 2; i += 1) {
      expect(Array.from(sharedData[i]!.valid)).toEqual(Array.from(mainData[i]!.valid));
      expect(Array.from(workerOut.response.data[i]!.valid)).toEqual(Array.from(mainData[i]!.valid));
      expect(Array.from(workerOut.response.data[i]!.indices ?? [])).toEqual(Array.from(mainData[i]!.indices ?? []));
      expect(workerOut.response.data[i]!.positions.length).toBe(mainData[i]!.positions.length);
      for (let j = 0; j < mainData[i]!.positions.length; j += 1) {
        expect(Math.abs(workerOut.response.data[i]!.positions[j]! - mainData[i]!.positions[j]!)).toBeLessThanOrEqual(1e-12);
      }
    }
  });

  it("S10.1a/b: reports consistent field paths for bad variables, reserved names, and invalid implicit equations", () => {
    try {
      parsePlot3D("z: x + unknownVar", () => ({ z: "x + unknownVar" }));
      expect.unreachable("should throw");
    } catch (error) {
      expect(error).toBeInstanceOf(FastVizError);
      expect((error as FastVizError).detail?.field).toBe("z");
    }

    try {
      compilePlot3DSpec({
        kind: "plot3d",
        surfaces: [{ type: "explicit", z: "x" }, { type: "explicit", z: "badVar" }],
        x: { min: -1, max: 1 },
        y: { min: -1, max: 1 },
        z: null,
        params: [],
        resolution: 12,
        colormap: "fresh",
        wireframe: false,
        view: { yaw: -45, pitch: 30, distance: 2.6 },
        height: 420,
        title: null,
      });
      expect.unreachable("should throw");
    } catch (error) {
      expect(error).toBeInstanceOf(FastVizError);
      expect((error as FastVizError).detail?.field).toBe("z[1]");
    }

    try {
      compilePlot3DSpec({
        kind: "plot3d",
        surfaces: [{ type: "implicit", expr: "x^2 = y^2 = 1" }],
        x: { min: -1, max: 1 },
        y: { min: -1, max: 1 },
        z: { min: -1, max: 1 },
        params: [],
        resolution: 12,
        colormap: "fresh",
        wireframe: false,
        view: { yaw: -45, pitch: 30, distance: 2.6 },
        height: 420,
        title: null,
      });
      expect.unreachable("should throw");
    } catch (error) {
      expect(error).toBeInstanceOf(FastVizError);
      expect((error as FastVizError).detail?.field).toBe("implicit[0]");
    }
  });

  it("S10.1b: matches parametric, implicit nonzero iso, and mixed surfaces across sync and Worker", () => {
    const compiled = parsePlot3D("implicit: x^2 + y^2 + z^2", () => ({
      parametric: [{
        x: "a * cos(u) * sin(v)",
        y: "a * sin(u) * sin(v)",
        z: "cos(v)",
        u: [0, "2*pi"],
        v: [0, "pi"],
        resolution: 10,
      }],
      implicit: [{
        expr: "x^2 + y^2 + z^2",
        iso: 0.64,
        resolution: 16,
      }],
      x: [-1, 1],
      y: [-1, 1],
      zRange: [-1, 1],
      params: { a: [0.5, 2, 0.25] },
      resolution: 14,
    }));

    const baseZ = { min: -1, max: 1 };
    const mainData = samplePlot3D(compiled, [1.25], 14, baseZ);
    const workerOut = handleSamplingWorkerRequest({
      id: 102,
      compileKey: buildPlot3DCompileKey(compiled.spec),
      spec: compiled.spec,
      paramValues: [1.25],
      resolution: 14,
      baseZRange: baseZ,
    });
    expect(workerOut.response.ok).toBe(true);
    if (!workerOut.response.ok) return;
    expect(workerOut.response.data).toHaveLength(mainData.length);
    for (let i = 0; i < mainData.length; i += 1) {
      expect(Array.from(workerOut.response.data[i]!.valid)).toEqual(Array.from(mainData[i]!.valid));
      expect(Array.from(workerOut.response.data[i]!.indices ?? [])).toEqual(Array.from(mainData[i]!.indices ?? []));
      expect(Array.from(workerOut.response.data[i]!.positions)).toEqual(Array.from(mainData[i]!.positions));
      expect(workerOut.response.data[i]!.implicitMeta).toEqual(mainData[i]!.implicitMeta);
    }
  });

  it("S10.1c: compiles curves/points/vectors without surfaces and preserves readout separation", () => {
    const vectorsOnly = parsePlot3D("vectors: []", () => ({
      curves: [{ x: "cos(t)", y: "sin(t)", z: "k*t", t: [0, 2] }],
      points: [{ x: "k", y: 0, z: "2*k" }],
      vectors: [{ x: 0, y: 0, z: 0, dx: "k", dy: 1, dz: "-k" }],
      readout: [{ label: "scale", expr: "k * 2", precision: 3 }],
      params: { k: [0, 3, 0.5] },
      x: [-2, 2],
      y: [-2, 2],
      zRange: [-2, 2],
    }));

    expect(vectorsOnly.surfaces).toHaveLength(0);
    expect(vectorsOnly.readout).toHaveLength(1);

    const workerCompiled = compilePlot3DSpec(vectorsOnly.spec, { includeReadout: false });
    expect(workerCompiled.readout).toHaveLength(0);

    const syncExtras = samplePlot3DExtras(vectorsOnly, [1.5]);
    const workerOut = handleSamplingWorkerRequest({
      id: 103,
      compileKey: buildPlot3DCompileKey(vectorsOnly.spec),
      spec: vectorsOnly.spec,
      paramValues: [1.5],
      resolution: 12,
      baseZRange: { min: -2, max: 2 },
    });
    expect(workerOut.response.ok).toBe(true);
    if (!workerOut.response.ok) return;
    expect(workerOut.response.data).toHaveLength(0);
    expect(Array.from(workerOut.response.curvesData[0]!.positions)).toEqual(Array.from(syncExtras.curves[0]!.positions));
    expect(workerOut.response.pointsData).toEqual(syncExtras.points);
    expect(workerOut.response.vectorsData).toEqual(syncExtras.vectors);
  });
});
