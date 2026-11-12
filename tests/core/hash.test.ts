import { describe, expect, it } from "vitest";
import { hashString } from "../../src/core/hash";

describe("hashString", () => {
  it("对相同输入和种子返回稳定结果", () => {
    expect(hashString("sin(x) + cos(y)")).toBe(hashString("sin(x) + cos(y)"));
  });

  it("对不同输入返回不同结果", () => {
    expect(hashString("sin(x)")).not.toBe(hashString("cos(x)"));
  });

  it("返回 14 位十六进制字符串", () => {
    expect(hashString("FastViz")).toMatch(/^[0-9a-f]{14}$/);
  });
});
