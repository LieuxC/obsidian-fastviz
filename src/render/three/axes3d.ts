import { FastVizError } from "../../core/errors";
import type { Diagnostics } from "../../core/runtime/diagnostics";
import type { Range, ThemeInfo } from "../../core/types";
import { formatTick, niceTicks } from "../../core/math";

type ThreeNamespace = typeof import("three");

export interface Axes3D {
  object: import("three").Group;
  updateTheme(theme: ThemeInfo): void;
  dispose(): void;
}

interface Bounds3D {
  x: Range;
  y: Range;
  z: Range;
}

function fraction(value: number, range: Range): number {
  const span = range.max - range.min;
  return span > 0 ? (value - range.min) / span : 0.5;
}

export function createAxes3D(
  THREE: ThreeNamespace,
  bounds: Bounds3D,
  theme: ThemeInfo,
  doc: Document,
  diagnostics: Diagnostics,
): Axes3D {
  const object = new THREE.Group();
  const edges: import("three").Vector3[] = [];
  for (const y of [-1, 1]) {
    for (const z of [-0.7, 0.7]) edges.push(new THREE.Vector3(-1, y, z), new THREE.Vector3(1, y, z));
  }
  for (const x of [-1, 1]) {
    for (const z of [-0.7, 0.7]) edges.push(new THREE.Vector3(x, -1, z), new THREE.Vector3(x, 1, z));
  }
  for (const x of [-1, 1]) {
    for (const y of [-1, 1]) edges.push(new THREE.Vector3(x, y, -0.7), new THREE.Vector3(x, y, 0.7));
  }

  const lineGeometry = new THREE.BufferGeometry().setFromPoints(edges);
  const lineMaterial = new THREE.LineBasicMaterial({ color: theme.gridColor });
  const lines = new THREE.LineSegments(lineGeometry, lineMaterial);
  object.add(lines);
  diagnostics.inc("geometries");

  const sprites = new Set<import("three").Sprite>();
  const textures = new Set<import("three").CanvasTexture>();
  let disposed = false;

  const clearLabels = (): void => {
    for (const sprite of sprites) {
      object.remove(sprite);
      sprite.material.dispose();
    }
    sprites.clear();
    for (const texture of textures) {
      texture.dispose();
      diagnostics.dec("textures");
    }
    textures.clear();
  };

  const addText = (text: string, position: [number, number, number], textTheme: ThemeInfo): void => {
    const canvas = doc.createElement("canvas");
    const context = canvas.getContext("2d");
    if (context === null) throw new FastVizError("INTERNAL", "无法创建坐标刻度的 Canvas 2D 上下文。");
    canvas.height = 32;
    context.font = `20px ${textTheme.fontFamily || "sans-serif"}`;
    const textWidth = Math.ceil(context.measureText(text).width);
    canvas.width = Math.max(8, textWidth + 8);
    const resizedContext = canvas.getContext("2d");
    if (resizedContext === null) throw new FastVizError("INTERNAL", "无法创建坐标刻度的 Canvas 2D 上下文。");
    resizedContext.font = `20px ${textTheme.fontFamily || "sans-serif"}`;
    resizedContext.fillStyle = textTheme.textColor;
    resizedContext.textAlign = "center";
    resizedContext.textBaseline = "middle";
    resizedContext.fillText(text, canvas.width / 2, canvas.height / 2);

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.needsUpdate = true;
    const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false, depthWrite: false });
    const sprite = new THREE.Sprite(material);
    const height = 0.07;
    sprite.scale.set((canvas.width / canvas.height) * height, height, 1);
    sprite.position.set(position[0], position[1], position[2]);
    object.add(sprite);
    sprites.add(sprite);
    textures.add(texture);
    diagnostics.inc("textures");
  };

  const updateTheme = (nextTheme: ThemeInfo): void => {
    if (disposed) return;
    clearLabels();
    lineMaterial.color.set(nextTheme.gridColor);
    try {
      const xTicks = niceTicks(bounds.x.min, bounds.x.max, 5);
      for (const tick of xTicks.ticks) {
        const label = formatTick(tick, xTicks.step);
        const x = fraction(tick, bounds.x) * 2 - 1;
        addText(label, [x, -1.08, -0.7], nextTheme);
      }
      const yTicks = niceTicks(bounds.y.min, bounds.y.max, 5);
      for (const tick of yTicks.ticks) {
        const label = formatTick(tick, yTicks.step);
        const y = fraction(tick, bounds.y) * 2 - 1;
        addText(label, [1.08, y, -0.7], nextTheme);
      }
      const zTicks = niceTicks(bounds.z.min, bounds.z.max, 5);
      for (const tick of zTicks.ticks) {
        const label = formatTick(tick, zTicks.step);
        const z = fraction(tick, bounds.z) * 1.4 - 0.7;
        addText(label, [-1.08, -1.08, z], nextTheme);
      }
      addText("x", [1.08, -1, -0.7], nextTheme);
      addText("y", [1, 1.08, -0.7], nextTheme);
      addText("z", [-1, -1, 0.78], nextTheme);
    } catch (error) {
      clearLabels();
      throw error;
    }
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    clearLabels();
    object.remove(lines);
    try {
      lineGeometry.dispose();
    } finally {
      lineMaterial.dispose();
      diagnostics.dec("geometries");
    }
  };

  try {
    updateTheme(theme);
  } catch (error) {
    dispose();
    throw error;
  }

  return { object, updateTheme, dispose };
}
