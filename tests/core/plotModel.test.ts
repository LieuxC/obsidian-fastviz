import { describe, expect, it } from "vitest";
import { setActiveLocale } from "../../src/core/i18n";
import { parsePlot3D } from "../../src/core/config/plot3dConfig";
import { parsePlot2D } from "../../src/core/config/plot2dConfig";
import {
  automaticPlot2DXRange,
  automaticPlot2DYRange,
  buildPlot2DReadouts,
  buildPlot3DFrameCommit,
  buildPlot3DReadouts,
  commitPlot3DFrame,
  computeStablePlot3DZRange,
  createFrameCommitState,
  evaluateReadouts,
  isFrameUpdating,
  resamplePlot2D,
  resolvePlot3DBounds,
  samplePlot2D,
  samplePlot2DExtras,
  samplePlot2DRiemann,
  samplePlot3D,
  samplePlot3DExtras,
  type Plot2DModel,
  type Plot3DModel,
} from "../../src/core/runtime/plotModel";

describe("3D model resampling", () => {
  it("samples the current parameter values at the requested resolution", () => {
    const compiled = parsePlot3D("z: a*x", () => ({
      z: "a*x",
      x: [-1, 1],
      y: [-1, 1],
      params: { a: [0, 2, 1] },
      resolution: 10,
    }));

    const preview = samplePlot3D(compiled, [1], 20);
    const committed = samplePlot3D(compiled, [2], 10);
    expect(preview[0]?.nu).toBe(21);
    expect(preview[0]?.nv).toBe(21);
    expect(committed[0]?.nu).toBe(11);
    expect(committed[0]?.positions[committed[0]!.positions.length - 1]).toBeCloseTo(2);
  });

  it("locks a stable parameter-envelope zRange and samples per-surface resolution, curves, and points", () => {
    const compiled = parsePlot3D("z: a*(x^2+y^2)", () => ({
      z: "a*(x^2+y^2)",
      x: [-1, 1],
      y: [-1, 1],
      parametric: [{ x: "x0+0.25*u", y: "0.25*v", z: 0, u: [0, 1], v: [0, 1], resolution: 4 }],
      curves: [{ x: "x0", y: 0, z: "t*a*x0^2", t: [0, 1], dashed: true }],
      points: [{ x: "x0", y: 0, z: "a*x0^2" }],
      params: {
        a: { min: 0, max: 1.5, value: 0.8, step: 0.05 },
        x0: { min: -0.5, max: 0.5, value: 0.5, step: 0.05 },
      },
      resolution: 40,
    }));

    const stableZ = computeStablePlot3DZRange(compiled);
    expect(stableZ).not.toBeNull();
    expect(stableZ!.max).toBeGreaterThan(2.5);

    const atSmallA = samplePlot3D(compiled, [0.1, 0.5], 40, stableZ);
    expect(atSmallA[0]?.nu).toBe(41);
    expect(atSmallA[1]?.nu).toBe(5); // per-surface resolution: 4 -> 5 vertices per side
    expect(atSmallA[0]?.zRange).toEqual(stableZ);

    const extras = samplePlot3DExtras(compiled, [0.8, 0.5]);
    expect(extras.curves).toHaveLength(1);
    expect(extras.points[0]).toEqual({ x: 0.5, y: 0, z: 0.2, valid: true });
  });
});

describe("2D model sampling", () => {
  it("resamples functions and computes the initial automatic y range", () => {
    const compiled = parsePlot2D("y: [sin(x), a*x]", () => ({
      y: ["sin(x)", "a*x"],
      x: [-2, 2],
      params: { a: [0, 2, 1] },
    }));
    const data = samplePlot2D(compiled, [1], compiled.spec.x, null);
    const yRange = automaticPlot2DYRange(data);
    const current = samplePlot2D(compiled, [2], { min: -1, max: 1 }, yRange);
    expect(data).toHaveLength(2);
    expect(yRange.min).toBeLessThan(yRange.max);
    expect(current[1]?.points[0]).toBeCloseTo(-1);
    expect(current[1]?.points[1]).toBeCloseTo(-2);
  });

  it("samples parametric curves using their declared t range", () => {
    const compiled = parsePlot2D("parametric: [{x: sin(t), y: cos(t), t: [-pi, pi]}]", () => ({
      parametric: [{ x: "sin(t)", y: "cos(t)", t: [-Math.PI, Math.PI] }],
    }));
    const [curve] = samplePlot2D(compiled, [], compiled.spec.x, { min: -2, max: 2 });
    expect(curve?.points.length).toBeGreaterThan(2000);
    expect(curve?.points[0]).toBeCloseTo(0);
    expect(curve?.points[1]).toBeCloseTo(-1);
    expect(curve?.points.at(-1)).toBeCloseTo(-1);

    const xAuto = automaticPlot2DXRange([curve!]);
    expect(xAuto.min).toBeCloseTo(-1.05, 1);
    expect(xAuto.max).toBeCloseTo(1.05, 1);
  });

  it("includes 3D vectors in stable zRange and resolvePlot3DBounds for surface-less scenes", () => {
    const compiled = parsePlot3D("vectors: ...", () => ({
      x: [-2, 2],
      y: [-2, 2],
      vectors: [
        { x: 0, y: 0, z: 1, dx: "a", dy: 0, dz: "2*a" },
      ],
      params: { a: [0, 5, 2] },
    }));

    const stableZ = computeStablePlot3DZRange(compiled);
    expect(stableZ).not.toBeNull();
    expect(stableZ!.min).toBeLessThanOrEqual(1);
    expect(stableZ!.max).toBeGreaterThanOrEqual(11);

    const extras = samplePlot3DExtras(compiled, [4]);
    expect(extras.vectors).toEqual([{ x: 0, y: 0, z: 1, dx: 4, dy: 0, dz: 8, valid: true }]);

    const bounds = resolvePlot3DBounds(
      compiled.spec,
      [],
      extras.curves,
      extras.points,
      extras.vectors,
      stableZ,
    );
    expect(bounds.x).toEqual({ min: -2, max: 4 });
    expect(bounds.y).toEqual({ min: -2, max: 2 });
    expect(bounds.z).toEqual(stableZ);
  });

  it("evaluates readouts and computes 2D auto-ranges covering vectors and points", () => {
    const compiled = parsePlot2D("vectors: ...", () => ({
      vectors: [{ x: -1, y: 0, dx: "a", dy: 4 }],
      points: [{ x: 6, y: -3 }],
      params: { a: [-2, 5, 3] },
      readout: [
        { label: "长度", expr: "sqrt(a^2+16)", precision: 2 },
        { label: "负零", expr: "-0.00001", precision: 2 },
        { label: "简洁", expr: "a/2" },
        { label: "奇异", expr: "1/(a-3)" },
      ],
    }));

    const extras = samplePlot2DExtras(compiled, [3]);
    expect(extras.vectors).toEqual([{ x: -1, y: 0, dx: 3, dy: 4, valid: true }]);
    expect(extras.points).toEqual([{ x: 6, y: -3, valid: true }]);

    const xAuto = automaticPlot2DXRange([], extras.vectors, extras.points);
    const yAuto = automaticPlot2DYRange([], extras.vectors, extras.points);
    expect(xAuto.min).toBeLessThan(-1);
    expect(xAuto.max).toBeGreaterThan(6);
    expect(yAuto.min).toBeLessThan(-3);
    expect(yAuto.max).toBeGreaterThan(4);

    const readouts = evaluateReadouts(compiled.readout, [3]);
    expect(readouts).toEqual([
      { label: "长度", value: 5, formatted: "5.00" },
      { label: "负零", value: -0.00001, formatted: "0.00" },
      { label: "简洁", value: 1.5, formatted: "1.5" },
      { label: "奇异", value: Number.POSITIVE_INFINITY, formatted: "—" },
    ]);
  });

  it("S3.2a: clears stale error readouts when domain transitions from valid to invalid", () => {
    const compiled = parsePlot2D("riemann: ...", () => ({
      riemann: { expr: "x", domain: [0, "b"], n: 2, method: "left" },
      params: { b: [-1, 2, 1] },
    }));
    const model: Plot2DModel = {
      kind: "plot",
      key: "r-domain",
      sourceHash: "h",
      compiled,
      paramValues: [1],
      styleOverride: null,
      hiddenCurves: new Set(),
      xView: { min: -1, max: 2 },
      yView: { min: -1, max: 2 },
      initialView: { x: { min: -1, max: 2 }, y: { min: -1, max: 2 } },
      data: [],
      vectorsData: [],
      pointsData: [],
      fillsData: [],
      riemannData: samplePlot2DRiemann(compiled, [1]),
      vectorFieldData: null,
      userSeeds: [],
    };

    const validReadouts = buildPlot2DReadouts(model);
    expect(validReadouts[0]?.value).toBeCloseTo(0.25, 10);
    expect(validReadouts[1]?.value).toBeCloseTo(0.5, 10);
    expect(validReadouts[2]?.value).toBeCloseTo(0.25, 10);

    // Transition to invalid domain b = -0.5 -> old values must not linger
    model.paramValues = [-0.5];
    resamplePlot2D(model, "params");
    expect(model.riemannData?.sumStatus).toBe("invalid-domain");
    expect(model.riemannData?.reference.status).toBe("invalid-input");
    const invalidReadouts = buildPlot2DReadouts(model);
    expect(invalidReadouts.every((r) => !Number.isFinite(r.value))).toBe(true);
    expect(invalidReadouts.some((r) => r.label === "|误差|" || r.label === "|error|")).toBe(false);
    expect(invalidReadouts.every((r) => !/NaN|Infinity|已证明发散|proven divergent/i.test(r.formatted))).toBe(true);
  });

  it("S3.2c: formats zh/en status reasons for suspected discontinuity and budget exhaustion without NaN or bogus error", () => {
    const compiled = parsePlot2D("riemann: ...", () => ({
      riemann: { expr: "1/(x - a)", domain: [-1, 1], n: 10, method: "left" },
      params: { a: [-2, 2, 0.03] },
    }));
    const model: Plot2DModel = {
      kind: "plot",
      key: "r-status",
      sourceHash: "h",
      compiled,
      paramValues: [0.03],
      styleOverride: null,
      hiddenCurves: new Set(),
      xView: { min: -1, max: 1 },
      yView: { min: -10, max: 10 },
      initialView: { x: { min: -1, max: 1 }, y: { min: -10, max: 10 } },
      data: [],
      vectorsData: [],
      pointsData: [],
      fillsData: [],
      riemannData: samplePlot2DRiemann(compiled, [0.03]),
      vectorFieldData: null,
      userSeeds: [],
    };

    try {
      setActiveLocale("zh");
      const zhReadouts = buildPlot2DReadouts(model);
      expect(zhReadouts[0]?.label).toBe("S_n");
      expect(zhReadouts[0]?.formatted).toBe("-6.4263");
      expect(zhReadouts[1]?.formatted).toContain("未收敛");
      expect(zhReadouts[1]?.formatted).not.toContain("已证明发散");
      expect(zhReadouts[2]?.label).toBe("分块");
      expect(zhReadouts[2]?.formatted).toContain("10/10");
      expect(zhReadouts.some((r) => r.label === "|误差|")).toBe(false);

      setActiveLocale("en");
      const enReadouts = buildPlot2DReadouts(model);
      expect(enReadouts[0]?.formatted).toBe("-6.4263");
      expect(enReadouts[1]?.formatted).toContain("Not converged");
      expect(enReadouts[2]?.label).toBe("Cells");
      expect(enReadouts.some((r) => r.label === "|error|")).toBe(false);
    } finally {
      setActiveLocale("zh");
    }
  });

  it("S4.1d: reports 2D and 3D implicit sampling status from metadata without asserting no-solution", () => {
    const build2d = (obj: Record<string, unknown>): Plot2DModel => {
      const compiled = parsePlot2D("implicit: ...", () => obj);
      const xView = { ...compiled.spec.x };
      const yView = compiled.spec.y ?? { ...xView };
      return {
        kind: "plot",
        key: "imp2d",
        sourceHash: "h",
        compiled,
        paramValues: [],
        styleOverride: null,
        hiddenCurves: new Set(),
        xView,
        yView,
        initialView: { x: { ...xView }, y: { ...yView } },
        data: samplePlot2D(compiled, [], xView, yView),
        vectorsData: [],
        pointsData: [],
        fillsData: [],
        riemannData: null,
        vectorFieldData: null,
        userSeeds: [],
      };
    };

    expect(buildPlot2DReadouts(build2d({ implicit: "x^2 + y^2 - 0.5 = 0", x: [-1, 1], yRange: [-1, 1] }))).toEqual([]);

    const pole2d = buildPlot2DReadouts(build2d({ implicit: "1/(x - 0.03) = 0", x: [-1, 1], yRange: [-1, 1] }));
    expect(pole2d).toHaveLength(1);
    expect(pole2d[0]?.status).toBe("warning");
    expect(pole2d[0]?.formatted).toContain("极点或间断");
    expect(pole2d[0]?.formatted).not.toMatch(/无解|no solution/i);

    const even2d = buildPlot2DReadouts(build2d({ implicit: "(x - 0.03)^2 = 0", x: [-1, 1], yRange: [-1, 1] }));
    expect(even2d).toHaveLength(1);
    expect(even2d[0]?.status).toBe("warning");
    expect(even2d[0]?.formatted).toContain("未检测到等值线");
    expect(even2d[0]?.formatted).not.toMatch(/无解|no solution/i);

    const partial2d = buildPlot2DReadouts(build2d({ implicit: "(x - 0.2)/(x - 0.03) = 0", x: [-1, 1], yRange: [-1, 1] }));
    expect(partial2d).toHaveLength(1);
    expect(partial2d[0]?.formatted).toContain("部分区域未确认");

    const multi2dModel = build2d({
      y: "x",
      implicit: { expr: "1/(x - 0.03) = 0", label: "PoleCurve" },
      x: [-1, 1],
      yRange: [-1, 1],
    });
    expect(multi2dModel.data[0]?.points.length).toBeGreaterThan(10);
    const multi2dReadouts = buildPlot2DReadouts(multi2dModel);
    expect(multi2dReadouts).toHaveLength(1);
    expect(multi2dReadouts[0]?.label).toBe("PoleCurve");

    const budgetModel = build2d({ implicit: "x - 0.03 = 0", x: [-1, 1], yRange: [-1, 1] });
    budgetModel.data[0] = {
      ...budgetModel.data[0]!,
      implicitMeta: {
        status: "budget-exhausted",
        confirmedEdges: 10,
        unresolvedEdges: 5,
        budgetExhaustedEdges: 5,
        nonFiniteCells: 0,
        edgeEvaluations: 65536,
        resolution: 96,
      },
    };
    const budgetReadouts = buildPlot2DReadouts(budgetModel);
    expect(budgetReadouts).toHaveLength(1);
    expect(budgetReadouts[0]?.formatted).toContain("求值预算上限");

    const build3d = (obj: Record<string, unknown>): Plot3DModel => {
      const compiled = parsePlot3D("implicit: ...", () => obj);
      const baseZ = computeStablePlot3DZRange(compiled);
      return {
        kind: "plot3d",
        key: "imp3d",
        sourceHash: "h",
        compiled,
        view: { ...compiled.spec.view },
        paramValues: [],
        wireframe: false,
        contours: false,
        floorProjection: false,
        styleOverride: null,
        finishOverride: null,
        hiddenSurfaces: new Set(),
        baseZRange: baseZ,
        data: samplePlot3D(compiled, [], compiled.spec.resolution, baseZ),
        curvesData: [],
        pointsData: [],
        vectorsData: [],
        dataResolution: compiled.spec.resolution,
        liveSnapshot: null,
      };
    };

    expect(buildPlot3DReadouts(build3d({ implicit: "x^2 + y^2 + z^2 = 0.5", x: [-1, 1], y: [-1, 1], zRange: [-1, 1] }))).toEqual([]);
    const pole3d = buildPlot3DReadouts(build3d({ implicit: "1/(x - 0.03) = 0", x: [-1, 1], y: [-1, 1], zRange: [-1, 1] }));
    expect(pole3d).toHaveLength(1);
    expect(pole3d[0]?.formatted).toContain("未确认有效等值面");
    const even3d = buildPlot3DReadouts(build3d({ implicit: "(x - 0.03)^2 = 0", x: [-1, 1], y: [-1, 1], zRange: [-1, 1] }));
    expect(even3d).toHaveLength(1);
    expect(even3d[0]?.formatted).toContain("未检测到等值面");
    const partial3d = buildPlot3DReadouts(build3d({ implicit: "(x - 0.2)/(x - 0.03) = 0", x: [-1, 1], y: [-1, 1], zRange: [-1, 1] }));
    expect(partial3d).toHaveLength(1);
    expect(partial3d[0]?.formatted).toContain("部分区域未确认");
  });

  it("S5.2a: commits 3D params, geometry, ranges, and readouts atomically, blocks late preview/older revisions, and protects camera", () => {
    const compiled = parsePlot3D("z: a * sin(x) * cos(y)", () => ({
      z: "a * sin(x) * cos(y)",
      params: { a: [0, 2, 1] },
      readout: [{ label: "amp", expr: "a * 10", precision: 1 }],
      resolution: 16,
    }));
    const baseZRange = computeStablePlot3DZRange(compiled);
    const initParams = [1];
    const initData = samplePlot3D(compiled, initParams, 16, baseZRange);
    const initExtras = samplePlot3DExtras(compiled, initParams);

    const model: Plot3DModel = {
      kind: "plot3d",
      key: "s52a",
      sourceHash: "h",
      compiled,
      paramValues: [...initParams],
      targetParamValues: [...initParams],
      mountGeneration: 1,
      targetRevision: 0,
      frameRevision: 0,
      presentedQuality: "final",
      view: { yaw: 112, pitch: 38, distance: 2.6, target: [0.2, -0.1, 0.15] },
      wireframe: false,
      contours: false,
      floorProjection: false,
      styleOverride: null,
      finishOverride: null,
      hiddenSurfaces: new Set(),
      baseZRange,
      data: initData,
      curvesData: initExtras.curves,
      pointsData: initExtras.points,
      vectorsData: initExtras.vectors,
      dataResolution: 16,
      liveSnapshot: null,
    };

    const state = createFrameCommitState("inst-A", "final", 1);
    expect(isFrameUpdating(state)).toBe(false);

    // Queue A1=0.2 (rev=1, preview) and A2=0.8 (rev=2, final)
    state.targetRevision = 2;
    model.targetParamValues = [0.8];
    expect(isFrameUpdating(state)).toBe(true);
    // While waiting: presented frame and readouts stay paired at a=1
    expect(model.paramValues).toEqual([1]);
    expect(buildPlot3DReadouts(model)[0]?.formatted).toBe("10.0");

    // A2 final arrives FIRST -> accepted, camera untouched!
    const a2Data = samplePlot3D(compiled, [0.8], 16, baseZRange);
    const a2Extras = samplePlot3DExtras(compiled, [0.8]);
    const a2Final = buildPlot3DFrameCommit(
      model,
      { instanceId: "inst-A", generation: 1, revision: 2, quality: "final" },
      [0.8],
      a2Data,
      a2Extras.curves,
      a2Extras.points,
      a2Extras.vectors,
      16,
    );
    expect(commitPlot3DFrame(model, state, a2Final)).toBe(true);
    expect(model.paramValues).toEqual([0.8]);
    expect(model.dataResolution).toBe(16);
    expect(model.presentedQuality).toBe("final");
    expect(buildPlot3DReadouts(model)[0]?.formatted).toBe("8.0");
    expect(model.view).toEqual({ yaw: 112, pitch: 38, distance: 2.6, target: [0.2, -0.1, 0.15] });
    expect(isFrameUpdating(state)).toBe(false);

    // Late A1 (rev=1, preview) MUST be rejected
    const a1Data = samplePlot3D(compiled, [0.2], 10, baseZRange);
    const a1Extras = samplePlot3DExtras(compiled, [0.2]);
    const a1Preview = buildPlot3DFrameCommit(
      model,
      { instanceId: "inst-A", generation: 1, revision: 1, quality: "preview" },
      [0.2],
      a1Data,
      a1Extras.curves,
      a1Extras.points,
      a1Extras.vectors,
      10,
    );
    expect(commitPlot3DFrame(model, state, a1Preview)).toBe(false);

    // Late same-revision A2 preview (rev=2, preview) MUST NOT downgrade final frame
    const a2Preview = buildPlot3DFrameCommit(
      model,
      { instanceId: "inst-A", generation: 1, revision: 2, quality: "preview" },
      [0.8],
      samplePlot3D(compiled, [0.8], 10, baseZRange),
      a2Extras.curves,
      a2Extras.points,
      a2Extras.vectors,
      10,
    );
    expect(commitPlot3DFrame(model, state, a2Preview)).toBe(false);
    expect(model.paramValues).toEqual([0.8]);
    expect(model.dataResolution).toBe(16);
    expect(model.presentedQuality).toBe("final");

    // Continuous input anti-starvation + same-revision preview -> final upgrade
    state.targetRevision = 4;
    const rev3Preview = buildPlot3DFrameCommit(
      model,
      { instanceId: "inst-A", generation: 1, revision: 3, quality: "preview" },
      [1.3],
      samplePlot3D(compiled, [1.3], 10, baseZRange),
      samplePlot3DExtras(compiled, [1.3]).curves,
      samplePlot3DExtras(compiled, [1.3]).points,
      samplePlot3DExtras(compiled, [1.3]).vectors,
      10,
    );
    expect(commitPlot3DFrame(model, state, rev3Preview)).toBe(true);
    expect(model.paramValues).toEqual([1.3]);
    expect(buildPlot3DReadouts(model)[0]?.formatted).toBe("13.0");
    expect(isFrameUpdating(state)).toBe(true);

    const rev4Preview = buildPlot3DFrameCommit(
      model,
      { instanceId: "inst-A", generation: 1, revision: 4, quality: "preview" },
      [1.6],
      samplePlot3D(compiled, [1.6], 10, baseZRange),
      samplePlot3DExtras(compiled, [1.6]).curves,
      samplePlot3DExtras(compiled, [1.6]).points,
      samplePlot3DExtras(compiled, [1.6]).vectors,
      10,
    );
    expect(commitPlot3DFrame(model, state, rev4Preview)).toBe(true);
    expect(model.presentedQuality).toBe("preview");
    expect(isFrameUpdating(state)).toBe(true);

    const rev4Final = buildPlot3DFrameCommit(
      model,
      { instanceId: "inst-A", generation: 1, revision: 4, quality: "final" },
      [1.6],
      samplePlot3D(compiled, [1.6], 16, baseZRange),
      samplePlot3DExtras(compiled, [1.6]).curves,
      samplePlot3DExtras(compiled, [1.6]).points,
      samplePlot3DExtras(compiled, [1.6]).vectors,
      16,
    );
    expect(commitPlot3DFrame(model, state, rev4Final)).toBe(true);
    expect(model.presentedQuality).toBe("final");
    expect(model.dataResolution).toBe(16);
    expect(isFrameUpdating(state)).toBe(false);

    // Wrong instance, stale generation, and disposed state are all rejected
    state.targetRevision = 5;
    const wrongInst = buildPlot3DFrameCommit(
      model,
      { instanceId: "inst-B", generation: 1, revision: 5, quality: "final" },
      [1.9],
      a2Data,
      a2Extras.curves,
      a2Extras.points,
      a2Extras.vectors,
      16,
    );
    expect(commitPlot3DFrame(model, state, wrongInst)).toBe(false);

    const staleGen = buildPlot3DFrameCommit(
      model,
      { instanceId: "inst-A", generation: 0, revision: 5, quality: "final" },
      [1.9],
      a2Data,
      a2Extras.curves,
      a2Extras.points,
      a2Extras.vectors,
      16,
    );
    expect(commitPlot3DFrame(model, state, staleGen)).toBe(false);

    state.disposed = true;
    const afterDispose = buildPlot3DFrameCommit(
      model,
      { instanceId: "inst-A", generation: 1, revision: 5, quality: "final" },
      [1.9],
      a2Data,
      a2Extras.curves,
      a2Extras.points,
      a2Extras.vectors,
      16,
    );
    expect(commitPlot3DFrame(model, state, afterDispose)).toBe(false);
    expect(model.paramValues).toEqual([1.6]);
  });
});
