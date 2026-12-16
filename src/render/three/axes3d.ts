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

function blendOpaqueLineColor(
  THREE: ThreeNamespace,
  fgColor: string,
  bgColor: string,
  alpha: number,
): import("three").Color {
  const fg = new THREE.Color(fgColor);
  const bg = new THREE.Color(bgColor);
  return bg.lerp(fg, alpha);
}

export function createAxes3D(
  THREE: ThreeNamespace,
  bounds: Bounds3D,
  theme: ThemeInfo,
  doc: Document,
  diagnostics: Diagnostics,
): Axes3D {
  const object = new THREE.Group();
  const xTicks = niceTicks(bounds.x.min, bounds.x.max, 5);
  const yTicks = niceTicks(bounds.y.min, bounds.y.max, 5);
  const zTicks = niceTicks(bounds.z.min, bounds.z.max, 5);

  const primaryEdges: import("three").Vector3[] = [
    // Base perimeter on z = -0.7
    new THREE.Vector3(-1, -1, -0.7), new THREE.Vector3(1, -1, -0.7),
    new THREE.Vector3(1, -1, -0.7), new THREE.Vector3(1, 1, -0.7),
    new THREE.Vector3(1, 1, -0.7), new THREE.Vector3(-1, 1, -0.7),
    new THREE.Vector3(-1, 1, -0.7), new THREE.Vector3(-1, -1, -0.7),
    // Primary Z vertical axis with small ticks
    new THREE.Vector3(-1, -1, -0.7), new THREE.Vector3(-1, -1, 0.72),
  ];
  for (const tick of xTicks.ticks) {
    const x = fraction(tick, bounds.x) * 2 - 1;
    primaryEdges.push(new THREE.Vector3(x, -1, -0.7), new THREE.Vector3(x, -1.035, -0.7));
  }
  for (const tick of yTicks.ticks) {
    const y = fraction(tick, bounds.y) * 2 - 1;
    primaryEdges.push(new THREE.Vector3(1, y, -0.7), new THREE.Vector3(1.035, y, -0.7));
  }
  for (const tick of zTicks.ticks) {
    const z = fraction(tick, bounds.z) * 1.4 - 0.7;
    primaryEdges.push(new THREE.Vector3(-1, -1, z), new THREE.Vector3(-1.03, -1.03, z));
  }

  const secondaryEdges: import("three").Vector3[] = [
    // Subtle rear pillars and top rear frame (leaves front view unobstructed)
    new THREE.Vector3(-1, 1, -0.7), new THREE.Vector3(-1, 1, 0.7),
    new THREE.Vector3(1, 1, -0.7), new THREE.Vector3(1, 1, 0.7),
    new THREE.Vector3(-1, -1, 0.7), new THREE.Vector3(-1, 1, 0.7),
    new THREE.Vector3(-1, 1, 0.7), new THREE.Vector3(1, 1, 0.7),
  ];
  for (const tick of xTicks.ticks) {
    const x = fraction(tick, bounds.x) * 2 - 1;
    if (Math.abs(x) < 0.995) {
      secondaryEdges.push(new THREE.Vector3(x, -1, -0.7), new THREE.Vector3(x, 1, -0.7));
    }
  }
  for (const tick of yTicks.ticks) {
    const y = fraction(tick, bounds.y) * 2 - 1;
    if (Math.abs(y) < 0.995) {
      secondaryEdges.push(new THREE.Vector3(-1, y, -0.7), new THREE.Vector3(1, y, -0.7));
    }
  }

  const primaryGeometry = new THREE.BufferGeometry().setFromPoints(primaryEdges);
  const primaryMaterial = new THREE.LineBasicMaterial({
    color: blendOpaqueLineColor(THREE, theme.mutedColor, theme.backgroundColor, theme.mode === "dark" ? 0.72 : 0.68),
    transparent: false,
  });
  const primaryLines = new THREE.LineSegments(primaryGeometry, primaryMaterial);
  primaryLines.renderOrder = 1;
  object.add(primaryLines);
  diagnostics.inc("geometries");

  const secondaryGeometry = new THREE.BufferGeometry().setFromPoints(secondaryEdges);
  const secondaryMaterial = new THREE.LineBasicMaterial({
    color: blendOpaqueLineColor(THREE, theme.gridColor, theme.backgroundColor, theme.mode === "dark" ? 0.48 : 0.64),
    transparent: false,
  });
  const secondaryLines = new THREE.LineSegments(secondaryGeometry, secondaryMaterial);
  secondaryLines.renderOrder = 1;
  object.add(secondaryLines);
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

  const addText = (
    text: string,
    position: [number, number, number],
    textTheme: ThemeInfo,
    isAxisTitle = false,
  ): void => {
    const canvas = doc.createElement("canvas");
    const context = canvas.getContext("2d");
    if (context === null) throw new FastVizError("INTERNAL", "无法创建坐标刻度的 Canvas 2D 上下文。");
    canvas.height = 64;
    const fontSpec = `${isAxisTitle ? "600 32px" : "28px"} ${textTheme.fontFamily || "sans-serif"}`;
    context.font = fontSpec;
    const textWidth = Math.ceil(context.measureText(text).width);
    canvas.width = Math.max(24, textWidth + 20);
    const resizedContext = canvas.getContext("2d");
    if (resizedContext === null) throw new FastVizError("INTERNAL", "无法创建坐标刻度的 Canvas 2D 上下文。");
    resizedContext.font = fontSpec;
    resizedContext.fillStyle = isAxisTitle ? textTheme.textColor : textTheme.mutedColor;
    resizedContext.textAlign = "center";
    resizedContext.textBaseline = "middle";
    resizedContext.fillText(text, canvas.width / 2, canvas.height / 2);

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.needsUpdate = true;
    const material = new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      opacity: isAxisTitle ? 0.95 : 0.86,
      depthTest: false,
      depthWrite: false,
    });
    const sprite = new THREE.Sprite(material);
    const height = isAxisTitle ? 0.082 : 0.068;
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
    primaryMaterial.color.copy(
      blendOpaqueLineColor(THREE, nextTheme.mutedColor, nextTheme.backgroundColor, nextTheme.mode === "dark" ? 0.72 : 0.68),
    );
    secondaryMaterial.color.copy(
      blendOpaqueLineColor(THREE, nextTheme.gridColor, nextTheme.backgroundColor, nextTheme.mode === "dark" ? 0.48 : 0.64),
    );
    try {
      for (const tick of xTicks.ticks) {
        const label = formatTick(tick, xTicks.step);
        const x = fraction(tick, bounds.x) * 2 - 1;
        addText(label, [x, -1.11, -0.72], nextTheme);
      }
      for (const tick of yTicks.ticks) {
        const label = formatTick(tick, yTicks.step);
        const y = fraction(tick, bounds.y) * 2 - 1;
        addText(label, [1.11, y, -0.72], nextTheme);
      }
      for (const tick of zTicks.ticks) {
        const label = formatTick(tick, zTicks.step);
        const z = fraction(tick, bounds.z) * 1.4 - 0.7;
        addText(label, [-1.11, -1.11, z], nextTheme);
      }
      addText("x", [0, -1.24, -0.74], nextTheme, true);
      addText("y", [1.24, 0, -0.74], nextTheme, true);
      addText("z", [-1.06, -1.06, 0.82], nextTheme, true);
    } catch (error) {
      clearLabels();
      throw error;
    }
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    clearLabels();
    object.remove(primaryLines);
    object.remove(secondaryLines);
    try {
      primaryGeometry.dispose();
    } finally {
      primaryMaterial.dispose();
      diagnostics.dec("geometries");
    }
    try {
      secondaryGeometry.dispose();
    } finally {
      secondaryMaterial.dispose();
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
