import type { Diagnostics } from "../../core/runtime/diagnostics";
import type { Plot3DFinish, ThemeInfo } from "../../core/types";

type ThreeNamespace = typeof import("three");

export interface ManagedTexture {
  texture: import("three").Texture;
  dispose: (diagnostics?: Diagnostics) => void;
}

function makeHdrBasicMaterial(
  THREE: ThreeNamespace,
  r: number,
  g: number,
  b: number,
  intensity: number,
  side: import("three").Side = THREE.FrontSide,
): import("three").MeshBasicMaterial {
  const color = new THREE.Color().setRGB(r * intensity, g * intensity, b * intensity, THREE.LinearSRGBColorSpace);
  return new THREE.MeshBasicMaterial({
    color,
    side,
    toneMapped: false,
  });
}

/**
 * Builds a Z-up procedural HDR photography studio environment map via PMREMGenerator.
 * Combines high-dynamic-range softbox strips with dark-field negative-fill studio flags
 * so optical glass and dual-layer wet jelly catch crisp, high-contrast real reflections
 * in both light and dark Obsidian themes without external HDR assets.
 */
export function createStudioEnvironment(
  THREE: ThreeNamespace,
  renderer: import("three").WebGLRenderer,
  theme: ThemeInfo,
  diagnostics?: Diagnostics,
): ManagedTexture {
  const isDark = theme.mode === "dark";
  const envScene = new THREE.Scene();
  const tempGeometries: import("three").BufferGeometry[] = [];
  const tempMaterials: import("three").Material[] = [];

  const trackGeo = <T extends import("three").BufferGeometry>(geo: T): T => {
    tempGeometries.push(geo);
    return geo;
  };
  const trackMat = <T extends import("three").Material>(mat: T): T => {
    tempMaterials.push(mat);
    return mat;
  };

  const addPanel = (
    w: number,
    h: number,
    pos: [number, number, number],
    lookAt: [number, number, number],
    r: number,
    g: number,
    b: number,
    intensity: number,
  ): void => {
    const geo = trackGeo(new THREE.PlaneGeometry(w, h));
    const mat = trackMat(makeHdrBasicMaterial(THREE, r, g, b, intensity, THREE.DoubleSide));
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.lookAt(lookAt[0], lookAt[1], lookAt[2]);
    envScene.add(mesh);
  };

  try {
    // 1. Enclosing studio room (Z-up: +Z ceiling, -Z tabletop)
    const roomGeo = trackGeo(new THREE.BoxGeometry(28, 28, 28));
    const roomMat = trackMat(
      isDark
        ? makeHdrBasicMaterial(THREE, 0.04, 0.07, 0.12, 1.0, THREE.BackSide)
        : makeHdrBasicMaterial(THREE, 0.72, 0.78, 0.86, 1.0, THREE.BackSide),
    );
    envScene.add(new THREE.Mesh(roomGeo, roomMat));

    // 2. Overhead primary softbox (+Z ceiling, slightly tilted toward viewer front-left)
    addPanel(10.5, 6.5, [-2.2, -2.5, 12.2], [0, 0, 0], 1.0, 0.99, 0.97, isDark ? 15.0 : 10.5);

    // 3. Tall vertical left-front studio strip light (signature curved glass & wet clearcoat ribbon)
    addPanel(2.6, 15.0, [-12.0, -4.8, 2.2], [0, 0, 1.2], 0.90, 0.97, 1.0, isDark ? 19.0 : 13.5);

    // 4. Opposing warm-neutral rim strip light on right-rear
    addPanel(3.2, 13.5, [12.0, 4.2, 3.0], [0, 0, 0.8], 1.0, 0.96, 0.90, isDark ? 13.5 : 9.0);

    // 5. High-contrast accent kicker strip for crisp pinpoint wet catchlights
    addPanel(1.6, 8.0, [4.5, -12.0, 5.8], [0, 0, 0], 0.96, 0.99, 1.0, isDark ? 22.0 : 15.0);

    // 6. Gentle rear-top rim strip to illuminate curved back-walls and silhouettes
    addPanel(12.0, 2.4, [0.5, 11.8, 6.8], [0, 0, 0], 0.88, 0.95, 1.0, isDark ? 11.0 : 7.5);

    // 7. Dark-field negative-fill studio flags (black cards around equator)
    // Crucial on light theme: gives real optical glass razor-crisp dark refraction edges on white paper
    const flagIntensity = isDark ? 0.015 : 0.035;
    addPanel(9.5, 9.0, [-11.2, 6.4, 0.2], [0, 0, 0], 0.08, 0.14, 0.24, flagIntensity);
    addPanel(9.5, 9.0, [11.2, -6.2, -0.2], [0, 0, 0], 0.08, 0.14, 0.24, flagIntensity);
    addPanel(11.0, 6.5, [0.0, 11.4, -0.8], [0, 0, 0], 0.08, 0.14, 0.24, flagIntensity);
    addPanel(10.0, 5.5, [-2.0, -11.4, -1.6], [0, 0, 0], 0.08, 0.14, 0.24, flagIntensity);

    // 8. Soft studio tabletop bounce (-Z floor)
    addPanel(20.0, 20.0, [0, 0, -12.2], [0, 0, 0], 0.85, 0.90, 0.96, isDark ? 0.26 : 0.82);

    const pmrem = new THREE.PMREMGenerator(renderer);
    try {
      const renderTarget = pmrem.fromScene(envScene, 0.012);
      diagnostics?.inc("textures");
      return {
        texture: renderTarget.texture,
        dispose: (diag) => {
          renderTarget.dispose();
          diag?.dec("textures");
        },
      };
    } finally {
      pmrem.dispose();
    }
  } finally {
    for (const geo of tempGeometries) geo.dispose();
    for (const mat of tempMaterials) mat.dispose();
  }
}

/**
 * Generates a subtle radial-gradient backdrop matching the Obsidian card's theme background.
 * Assigning this to scene.background for transmissive finishes prevents Three.js's
 * renderTransmissionPass from clearing transparent canvases to hardcoded white (0xffffff).
 */
export function createStageBackdropTexture(
  THREE: ThreeNamespace,
  doc: Document,
  theme: ThemeInfo,
  finish: Plot3DFinish,
  diagnostics?: Diagnostics,
): ManagedTexture {
  const size = 256;
  const canvas = doc.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = typeof canvas.getContext === "function" ? canvas.getContext("2d") : null;

  if (ctx !== null) {
    ctx.fillStyle = theme.backgroundColor;
    ctx.fillRect(0, 0, size, size);

    const isDark = theme.mode === "dark";
    if (finish === "glass") {
      const g1 = ctx.createRadialGradient(size * 0.22, size * 0.16, 0, size * 0.22, size * 0.16, size * 0.65);
      g1.addColorStop(0, isDark ? "rgba(125, 211, 252, 0.09)" : "rgba(125, 211, 252, 0.10)");
      g1.addColorStop(1, "rgba(125, 211, 252, 0)");
      ctx.fillStyle = g1;
      ctx.fillRect(0, 0, size, size);

      const g2 = ctx.createRadialGradient(size * 0.82, size * 0.84, 0, size * 0.82, size * 0.84, size * 0.62);
      g2.addColorStop(0, isDark ? "rgba(196, 181, 253, 0.075)" : "rgba(196, 181, 253, 0.08)");
      g2.addColorStop(1, "rgba(196, 181, 253, 0)");
      ctx.fillStyle = g2;
      ctx.fillRect(0, 0, size, size);
    } else if (finish === "jelly") {
      const g1 = ctx.createRadialGradient(size * 0.28, size * 0.18, 0, size * 0.28, size * 0.18, size * 0.65);
      g1.addColorStop(0, isDark ? "rgba(251, 207, 232, 0.07)" : "rgba(251, 207, 232, 0.08)");
      g1.addColorStop(1, "rgba(251, 207, 232, 0)");
      ctx.fillStyle = g1;
      ctx.fillRect(0, 0, size, size);

      const g2 = ctx.createRadialGradient(size * 0.78, size * 0.82, 0, size * 0.78, size * 0.82, size * 0.62);
      g2.addColorStop(0, isDark ? "rgba(167, 243, 208, 0.065)" : "rgba(167, 243, 208, 0.08)");
      g2.addColorStop(1, "rgba(167, 243, 208, 0)");
      ctx.fillStyle = g2;
      ctx.fillRect(0, 0, size, size);
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.needsUpdate = true;
    diagnostics?.inc("textures");
    return {
      texture,
      dispose: (diag) => {
        texture.dispose();
        diag?.dec("textures");
      },
    };
  }

  // Headless fallback DataTexture when 2D canvas context is unavailable
  const bg = new THREE.Color(theme.backgroundColor);
  const rgb = { r: 0, g: 0, b: 0 };
  bg.getRGB(rgb, THREE.SRGBColorSpace);
  const r = Math.round(rgb.r * 255);
  const g = Math.round(rgb.g * 255);
  const b = Math.round(rgb.b * 255);
  const data = new Uint8Array([r, g, b, 255, r, g, b, 255, r, g, b, 255, r, g, b, 255]);
  const fallback = new THREE.DataTexture(data, 2, 2, THREE.RGBAFormat);
  fallback.colorSpace = THREE.SRGBColorSpace;
  fallback.needsUpdate = true;
  diagnostics?.inc("textures");
  return {
    texture: fallback,
    dispose: (diag) => {
      fallback.dispose();
      diag?.dec("textures");
    },
  };
}
