export interface ThreeModules {
  THREE: typeof import("three");
  OrbitControls: typeof import("three/examples/jsm/controls/OrbitControls.js").OrbitControls;
}

let promise: Promise<ThreeModules> | null = null;

export function loadThree(): Promise<ThreeModules> {
  promise ??= (async () => {
    const THREE = await import("three");
    const { OrbitControls } = await import("three/examples/jsm/controls/OrbitControls.js");
    return { THREE, OrbitControls };
  })();
  return promise;
}
