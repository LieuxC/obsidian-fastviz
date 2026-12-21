import { describe, expect, it } from "vitest";
import { parsePlot2D } from "../../src/core/config/plot2dConfig";
import { parsePlot3D } from "../../src/core/config/plot3dConfig";
import { computeStablePlot3DZRange, samplePlot2D, samplePlot3D } from "../../src/core/runtime/plotModel";
import { simulateFsm } from "../../src/templates/ds/fsmSimulator";
import type { FsmDsSpec } from "../../src/templates/ds/schema";

describe("S9.1b fixed microbenchmark workloads", () => {
  it("validates 2D implicit sin(3*x)+cos(3*y)=i/6 for 1 and 6 curves at res 180", () => {
    for (const count of [1, 6]) {
      const implicit = Array.from({ length: count }, (_, i) => ({
        expr: `sin(3*x)+cos(3*y)=${i}/6`,
        resolution: 180,
      }));
      const compiled = parsePlot2D("x: [-10, 10]\nyRange: [-10, 10]\n", () => ({
        implicit,
        x: [-10, 10],
        yRange: [-10, 10],
      }));
      const data = samplePlot2D(compiled, [], compiled.spec.x, compiled.spec.y);
      expect(data).toHaveLength(count);
      for (const curve of data) {
        expect(curve.points.length).toBeGreaterThan(200);
        expect(curve.points.length % 2).toBe(0);
      }
    }
  });

  it("validates FSM single-state self-loop at 128, 512, 1024, and 2048 steps", () => {
    const spec: FsmDsSpec = {
      type: "fsm",
      title: "self-loop",
      subtitle: null,
      nodes: [{ id: "a", label: "a" }],
      edges: [{ id: "e0", from: "a", to: "a", label: "a", directed: true }],
      startState: "a",
      acceptStates: ["a"],
      input: "",
      layout: "auto",
      steps: [],
    };
    for (const len of [128, 512, 1024, 2048]) {
      const res = simulateFsm(spec, "a".repeat(len), "zh");
      expect(res.accepted).toBe(true);
      expect(res.finalStates).toEqual(["a"]);
      expect(res.steps).toHaveLength(len + 1);
      expect(res.steps[0]?.activeStates).toEqual(["a"]);
      expect(res.steps[0]?.traversedEdges).toEqual([]);
      expect(res.steps[len]?.activeStates).toEqual(["a"]);
      expect(res.steps[len]?.traversedEdges).toEqual([["a", "a"]]);
      expect(res.steps[len]?.verdict).toBe("accepted");
    }
  });

  it("validates 3D single surface, 4-surface, and implicit sphere workloads", () => {
    const single = parsePlot3D("x: [-3, 3]\ny: [-3, 3]\n", () => ({
      z: "sin(x)*cos(y)",
      x: [-3, 3],
      y: [-3, 3],
      resolution: 40,
    }));
    const singleData = samplePlot3D(single, [], 40, computeStablePlot3DZRange(single));
    expect(singleData).toHaveLength(1);
    expect(singleData[0]!.positions.length).toBe(41 * 41 * 3);

    const four = parsePlot3D("x: [-3, 3]\ny: [-3, 3]\n", () => ({
      z: ["sin(x)*cos(y)", "cos(x)*sin(y)", "sin(x+y)", "cos(x-y)"],
      x: [-3, 3],
      y: [-3, 3],
      resolution: 24,
    }));
    const fourData = samplePlot3D(four, [], 24, computeStablePlot3DZRange(four));
    expect(fourData).toHaveLength(4);

    const sphere = parsePlot3D("x: [-4, 4]\ny: [-4, 4]\n", () => ({
      implicit: { expr: "x^2+y^2+z^2=9", resolution: 24 },
      x: [-4, 4],
      y: [-4, 4],
      zRange: [-4, 4],
      resolution: 24,
    }));
    const sphereData = samplePlot3D(sphere, [], 24, computeStablePlot3DZRange(sphere));
    expect(sphereData).toHaveLength(1);
    expect(sphereData[0]!.positions.length).toBeGreaterThan(0);
  });
});
