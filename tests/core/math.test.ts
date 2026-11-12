import { describe, expect, it } from "vitest";
import { FastVizError } from "../../src/core/errors";
import {
  cameraPosition,
  clamp,
  formatTick,
  lerp,
  makeBoxTransform,
  niceTicks,
  percentileSorted,
} from "../../src/core/math";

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
});
