import type { ThreeNamespace } from "./threeSubset";

export interface ThreeModules {
  THREE: ThreeNamespace;
  OrbitControls: typeof import("three/examples/jsm/controls/OrbitControls.js").OrbitControls;
}

let promise: Promise<ThreeModules> | null = null;

export function loadThree(): Promise<ThreeModules> {
  promise ??= (async () => {
    const THREE = await import("./threeSubset");
    const { OrbitControls } = await import("three/examples/jsm/controls/OrbitControls.js");
    return { THREE, OrbitControls };
  })();
  return promise;
}
