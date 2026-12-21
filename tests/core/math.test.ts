import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { FastVizError } from "../../src/core/errors";
import {
  CAMERA_MAX_DISTANCE,
  CAMERA_MAX_PITCH,
  CAMERA_MIN_DISTANCE,
  CAMERA_MIN_PITCH,
  cameraOffset,
  cameraPosition,
  clamp,
  clampView3D,
  computePlot3DFraming,
  DEFAULT_CAMERA_RADIUS,
  DEFAULT_FOV_3D,
  DEFAULT_VIEW_3D,
  formatAxisTicks,
  formatTick,
  isDefaultView3D,
  lerp,
  makeBoxTransform,
  niceTicks,
  percentileSorted,
  projectPoint3D,
  resolveViewTarget,
} from "../../src/core/math";
import { makeProjector } from "../../src/render/software/softwareAxes";

describe("基础数学工具", () => {
  it("支持 clamp、lerp 和已排序数组的分位数插值", () => {
    expect(clamp(12, 0, 10)).toBe(10);
    expect(lerp(2, 6, 0.25)).toBe(3);
    expect(percentileSorted([0, 10], 0.25)).toBe(2.5);
  });

  it("为常见范围生成 nice ticks", () => {
    expect(niceTicks(0, 10, 5)).toEqual({
      step: 2,
      ticks: [0, 2, 4, 6, 8, 10],
    });
    expect(niceTicks(-3.14, 3.14, 5)).toEqual({
      step: 1,
      ticks: [-3, -2, -1, 0, 1, 2, 3],
    });
    expect(niceTicks(2, 2)).toEqual({ step: 1, ticks: [2] });
  });

  it("格式化小于半个最小刻度的负零为 0", () => {
    expect(formatTick(-0.0000001, 0.5)).toBe("0");
  });

  it("将包围盒坐标映射到归一化范围", () => {
    const transform = makeBoxTransform({
      x: { min: -2, max: 2 },
      y: { min: -4, max: 4 },
      z: { min: -10, max: 10 },
    });
    const out = new Float32Array(3);

    transform.apply(2, 0, 10, out, 0);

    expect(out[0]).toBe(1);
    expect(out[1]).toBe(0);
    expect(out[2]).toBeCloseTo(0.7, 6);
  });

  it("按 Z 轴朝上的约定计算相机位置", () => {
    expect(cameraPosition({ yaw: 0, pitch: 0, distance: 2 }, 3)).toEqual([6, 0, 0]);
  });

  it("无效数值通过 FastVizError 报告", () => {
    expect(() => lerp(0, Number.NaN, 0.5)).toThrow(FastVizError);
    expect(() => niceTicks(0, 10, 0)).toThrow(FastVizError);
    expect(() => percentileSorted([], 0.5)).toThrow(FastVizError);
  });

  it("S3.1: niceTicks(0, 1e-6, 6) 六个刻度在整轴与单值格式化下均无重复或假零", () => {
    const { step, ticks } = niceTicks(0, 1e-6, 6);
    expect(ticks).toHaveLength(6);
    expect(new Set(ticks).size).toBe(6);

    const axisFmt = formatAxisTicks(ticks, step);
    expect(axisFmt.labels).toHaveLength(6);
    expect(new Set(axisFmt.labels).size).toBe(6);
    expect(axisFmt.factorLabel).toBe("×1e-6");
    expect(axisFmt.mode).toBe("scaled");

    const narrowFmt = formatAxisTicks(ticks, step, { availablePx: 120, minSpacingPx: 42 });
    expect(narrowFmt.visible.length).toBeGreaterThanOrEqual(2);
    expect(narrowFmt.visible.length).toBeLessThan(ticks.length);
    expect(new Set(narrowFmt.visible.map((v) => v.label)).size).toBe(narrowFmt.visible.length);
    expect(narrowFmt.factorLabel).toBe("×1e-6");

    const inlineLabels = ticks.map((t) => formatTick(t, step));
    expect(new Set(inlineLabels).size).toBe(6);
    expect(inlineLabels[0]).toBe("0");
    expect(inlineLabels.slice(1)).not.toContain("0");
  });

  it("S3.1: 跨零极小区间、1e9 附近小跨度与 1e-14 极小跨度无假零且保留指数/偏移", () => {
    // 跨零极小区间
    const crossZero = niceTicks(-1e-6, 1e-6, 5);
    const czFmt = formatAxisTicks(crossZero.ticks, crossZero.step);
    expect(new Set(czFmt.labels).size).toBe(crossZero.ticks.length);
    expect(czFmt.factorLabel).toContain("1e-");
    const zeroIdx = crossZero.ticks.indexOf(0);
    expect(zeroIdx).toBeGreaterThan(-1);
    expect(czFmt.labels[zeroIdx]).toBe("0");
    for (let i = 0; i < crossZero.ticks.length; i += 1) {
      if (crossZero.ticks[i]! < 0) {
        expect(czFmt.labels[i]!.startsWith("-")).toBe(true);
        expect(czFmt.labels[i]).not.toBe("0");
      }
    }

    // 1e9 附近的小跨度（带偏移轴与色条双端点模式）
    const bigBase = niceTicks(1e9, 1e9 + 1e-3, 5);
    expect(bigBase.ticks.length).toBeGreaterThanOrEqual(5);
    const bigAxisFmt = formatAxisTicks(bigBase.ticks, bigBase.step);
    expect(new Set(bigAxisFmt.labels).size).toBe(bigBase.ticks.length);
    expect(bigAxisFmt.offset).toBe(1e9);
    expect(bigAxisFmt.factorLabel).toContain("+1e9");

    const colorbarFmt = formatAxisTicks([1e9, 1e9 + 1e-3], 2.5e-4, { allowAxisFactor: false });
    expect(colorbarFmt.factorLabel).toBeNull();
    expect(colorbarFmt.labels[0]).not.toBe(colorbarFmt.labels[1]);

    // 极小 1e-14 跨度不折叠为 0
    const tiny = niceTicks(0, 1e-14, 5);
    expect(new Set(tiny.ticks).size).toBe(tiny.ticks.length);
    const tinyFmt = formatAxisTicks(tiny.ticks, tiny.step);
    expect(new Set(tinyFmt.labels).size).toBe(tiny.ticks.length);
    expect(tinyFmt.factorLabel).toBe("×1e-14");

    // 色条极小范围两端保留指数
    const tinyBar = formatAxisTicks([0, 1e-8], 2.5e-9, { allowAxisFactor: false });
    expect(tinyBar.labels).toEqual(["0", "1e-8"]);
  });

  it("S4.4a: preserves target offset in cameraPosition/makeProjector and clamps pitch/distance uniformly", () => {
    const baseView = { yaw: -45, pitch: 30, distance: 2.6 };
    expect(resolveViewTarget(baseView)).toEqual([0, 0, 0]);
    expect(cameraPosition(baseView)).toEqual(cameraOffset(baseView));

    const pannedView = { yaw: -45, pitch: 30, distance: 2.6, target: [0.45, -0.3, 0.2] as [number, number, number] };
    const offset = cameraOffset(pannedView, DEFAULT_CAMERA_RADIUS);
    const pos = cameraPosition(pannedView, DEFAULT_CAMERA_RADIUS);
    expect(pos[0]).toBeCloseTo(offset[0] + 0.45, 10);
    expect(pos[1]).toBeCloseTo(offset[1] - 0.3, 10);
    expect(pos[2]).toBeCloseTo(offset[2] + 0.2, 10);

    // Software projector with target must project target itself to exact viewport center (w/2, h/2)
    const proj = makeProjector(pos, 448, 270, resolveViewTarget(pannedView));
    const centerScreen = proj([0.45, -0.3, 0.2]);
    expect(centerScreen).not.toBeNull();
    expect(centerScreen!.x).toBeCloseTo(224, 6);
    expect(centerScreen!.y).toBeCloseTo(135, 6);

    // Unified clamping: pitch ∈ [-89, 89], distance ∈ [1.2, 10], target preserved
    const clampedHigh = clampView3D({ yaw: 15, pitch: 95, distance: 20, target: [0.2, 0.1, -0.3] });
    expect(clampedHigh.pitch).toBe(CAMERA_MAX_PITCH);
    expect(clampedHigh.distance).toBe(CAMERA_MAX_DISTANCE);
    expect(clampedHigh.target).toEqual([0.2, 0.1, -0.3]);

    const clampedLow = clampView3D({ yaw: 15, pitch: -95, distance: 0.2, target: [0, 0, 0] });
    expect(clampedLow.pitch).toBe(CAMERA_MIN_PITCH);
    expect(clampedLow.distance).toBe(CAMERA_MIN_DISTANCE);
    expect(clampedLow.target).toBeUndefined();
  });

  it("S7.1a: unifies safe-area auto-framing across viewports and matches Three.js PerspectiveCamera within <= 2 CSS px", () => {
    const viewports: Array<[number, number]> = [
      [448, 270],
      [320, 240],
      [800, 420],
      [240, 420],
    ];
    for (const [w, h] of viewports) {
      const framing = computePlot3DFraming(DEFAULT_VIEW_3D, w, h);
      expect(framing.autoFramed).toBe(true);
      expect(framing.corners).toHaveLength(8);
      expect(framing.origin).not.toBeNull();
      expect(framing.axisEnds.x).not.toBeNull();
      expect(framing.axisEnds.y).not.toBeNull();
      expect(framing.axisEnds.z).not.toBeNull();

      for (const pt of [...framing.corners, framing.axisEnds.x!, framing.axisEnds.y!, framing.axisEnds.z!]) {
        expect(pt.x).toBeGreaterThanOrEqual(4);
        expect(pt.x).toBeLessThanOrEqual(w - 4);
        expect(pt.y).toBeGreaterThanOrEqual(4);
        expect(pt.y).toBeLessThanOrEqual(h - 4);
      }

      const cam = new THREE.PerspectiveCamera(DEFAULT_FOV_3D, w / h, 0.01, 100);
      cam.up.set(0, 0, 1);
      cam.position.fromArray(framing.cameraPosition);
      cam.lookAt(framing.target[0], framing.target[1], framing.target[2]);
      cam.updateMatrixWorld(true);
      cam.updateProjectionMatrix();

      const canvasProj = makeProjector(framing.cameraPosition, w, h, framing.target);
      const testAnchors: Array<[number, number, number]> = [
        [0, 0, 0],
        [-1, -1, -0.7],
        [1, -1, -0.7],
        [1, 1, 0.7],
        [0, -1.24, -0.74],
        [1.24, 0, -0.74],
        [-1.06, -1.06, 0.82],
      ];
      for (const anchor of testAnchors) {
        const pCanvas = canvasProj(anchor)!;
        const pMath = projectPoint3D(anchor, framing.cameraPosition, framing.target, w, h, DEFAULT_FOV_3D)!;
        const v = new THREE.Vector3(anchor[0], anchor[1], anchor[2]).project(cam);
        const wglX = (v.x * 0.5 + 0.5) * w;
        const wglY = (1 - (v.y * 0.5 + 0.5)) * h;
        expect(Math.hypot(pCanvas.x - wglX, pCanvas.y - wglY)).toBeLessThanOrEqual(0.05);
        expect(Math.hypot(pMath.x - wglX, pMath.y - wglY)).toBeLessThanOrEqual(0.05);
      }
    }

    const zoomed = { yaw: -45, pitch: 30, distance: 1.5 };
    expect(isDefaultView3D(zoomed)).toBe(false);
    const zoomedFraming = computePlot3DFraming(zoomed, 448, 270);
    expect(zoomedFraming.autoFramed).toBe(false);
    expect(zoomedFraming.view.distance).toBeCloseTo(1.5, 6);
    expect(zoomedFraming.target).toEqual([0, 0, 0]);

    const panned = { yaw: -45, pitch: 30, distance: 2.6, target: [0.3, -0.2, 0.1] as [number, number, number] };
    expect(isDefaultView3D(panned)).toBe(false);
    const pannedFraming = computePlot3DFraming(panned, 448, 270);
    expect(pannedFraming.autoFramed).toBe(false);
    expect(pannedFraming.target).toEqual([0.3, -0.2, 0.1]);
  });
});
