import { describe, expect, it } from "vitest";
import { loadThree } from "../../src/render/three/loadThree";

describe("deferred Three.js loader", () => {
  it("memoizes the first import and exposes Three.js and OrbitControls", async () => {
    const first = loadThree();
    expect(loadThree()).toBe(first);
    const modules = await first;
    expect(typeof modules.THREE.WebGLRenderer).toBe("function");
    expect(typeof modules.OrbitControls).toBe("function");
  });
});
