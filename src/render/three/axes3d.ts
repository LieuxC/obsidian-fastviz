import { FastVizError } from "../../core/errors";
import { DEFAULT_FOV_3D, makeCameraBasis } from "../../core/math";
import type { Diagnostics } from "../../core/runtime/diagnostics";
import type { Range, ThemeInfo } from "../../core/types";
import {
  AXIS3D_TICK_FONT_PX,
  AXIS3D_TITLE_FONT_PX,
  buildAxis3DLabelSpecs,
  fraction,
  layoutAxisLabels3D,
  makeProjector,
  type Axis3DLabelSpec,
  type Vec3,
} from "../software/softwareAxes";

import type {
  CanvasTexture,
  Color,
  Group,
  Sprite,
  ThreeNamespace,
  Vector3,
} from "./threeSubset";

export interface Axes3D {
  object: Group;
  updateTheme(theme: ThemeInfo, dpr?: number): void;
  syncLayout(
    cameraPos: Vec3,
    target: Vec3,
    widthCss: number,
    heightCss: number,
    fovDeg?: number,
    dpr?: number,
  ): void;
  dispose(): void;
}

interface Bounds3D {
  x: Range;
  y: Range;
  z: Range;
}

interface LabelSpriteEntry {
  spec: Axis3DLabelSpec;
  sprite: Sprite;
  texture: CanvasTexture;
  cssWidth: number;
  cssHeight: number;
}

function blendOpaqueLineColor(
  THREE: ThreeNamespace,
  fgColor: string,
  bgColor: string,
  alpha: number,
): Color {
  const fg = new THREE.Color(fgColor);
  const bg = new THREE.Color(bgColor);
  return bg.lerp(fg, alpha);
}

export function createAxes3D(
  THREE: ThreeNamespace,
  bounds: Bounds3D,
  theme: ThemeInfo,
  _doc: Document,
  diagnostics: Diagnostics,
  initialDpr = 1,
): Axes3D {
  const object = new THREE.Group();
  const { xTicks, yTicks, zTicks, labels: labelSpecs } = buildAxis3DLabelSpecs(bounds);

  const pushSeg = (arr: Vector3[], x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): void => {
    arr.push(new THREE.Vector3(x0, y0, z0), new THREE.Vector3(x1, y1, z1));
  };
  const primaryEdges: Vector3[] = [];
  for (const [x0, y0, z0, x1, y1, z1] of [
    [-1, -1, -0.7, 1, -1, -0.7], [1, -1, -0.7, 1, 1, -0.7], [1, 1, -0.7, -1, 1, -0.7],
    [-1, 1, -0.7, -1, -1, -0.7], [-1, -1, -0.7, -1, -1, 0.72],
  ]) pushSeg(primaryEdges, x0, y0, z0, x1, y1, z1);
  for (const tick of xTicks.ticks) {
    const x = fraction(tick, bounds.x) * 2 - 1;
    pushSeg(primaryEdges, x, -1, -0.7, x, -1.035, -0.7);
  }
  for (const tick of yTicks.ticks) {
    const y = fraction(tick, bounds.y) * 2 - 1;
    pushSeg(primaryEdges, 1, y, -0.7, 1.035, y, -0.7);
  }
  for (const tick of zTicks.ticks) {
    const z = fraction(tick, bounds.z) * 1.4 - 0.7;
    pushSeg(primaryEdges, -1, -1, z, -1.03, -1.03, z);
  }

  const secondaryEdges: Vector3[] = [];
  for (const [x0, y0, z0, x1, y1, z1] of [
    [-1, 1, -0.7, -1, 1, 0.7], [1, 1, -0.7, 1, 1, 0.7],
    [-1, -1, 0.7, -1, 1, 0.7], [-1, 1, 0.7, 1, 1, 0.7],
  ]) pushSeg(secondaryEdges, x0, y0, z0, x1, y1, z1);
  for (const tick of xTicks.ticks) {
    const x = fraction(tick, bounds.x) * 2 - 1;
    if (Math.abs(x) < 0.995) pushSeg(secondaryEdges, x, -1, -0.7, x, 1, -0.7);
  }
  for (const tick of yTicks.ticks) {
    const y = fraction(tick, bounds.y) * 2 - 1;
    if (Math.abs(y) < 0.995) pushSeg(secondaryEdges, -1, y, -0.7, 1, y, -0.7);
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

  const labelEntries = new Map<string, LabelSpriteEntry>();
  const prevSides = new Map<string, 1 | -1>();
  let currentTheme = theme;
  let currentDpr = Math.min(2, Math.max(1, initialDpr));
  let disposed = false;

  const clearLabels = (): void => {
    for (const entry of labelEntries.values()) {
      object.remove(entry.sprite);
      entry.sprite.material.dispose();
      entry.texture.dispose();
      diagnostics.dec("textures");
    }
    labelEntries.clear();
  };

  const buildLabelSprite = (spec: Axis3DLabelSpec, textTheme: ThemeInfo, dpr: number): LabelSpriteEntry => {
    const canvas = createEl("canvas");
    const context = canvas.getContext("2d");
    if (context === null) throw new FastVizError("INTERNAL", "无法创建坐标刻度的 Canvas 2D 上下文。");
    const fontPx = spec.isTitle ? AXIS3D_TITLE_FONT_PX : AXIS3D_TICK_FONT_PX;
    const fontSpec = `${spec.isTitle ? "600 " : ""}${fontPx}px ${textTheme.fontFamily || "sans-serif"}`;
    context.font = fontSpec;
    const measured = typeof context.measureText === "function"
      ? context.measureText(spec.text).width
      : spec.text.length * (spec.isTitle ? 8.2 : 7.0);
    const cssWidth = Math.max(14, Math.ceil(measured) + 8);
    const cssHeight = Math.ceil(fontPx + 6);
    const scale = Math.min(2, Math.max(1, dpr));
    canvas.width = Math.max(16, Math.ceil(cssWidth * scale));
    canvas.height = Math.max(16, Math.ceil(cssHeight * scale));
    const drawCtx = canvas.getContext("2d");
    if (drawCtx === null) throw new FastVizError("INTERNAL", "无法创建坐标刻度的 Canvas 2D 上下文。");
    drawCtx.setTransform(scale, 0, 0, scale, 0, 0);
    drawCtx.font = fontSpec;
    drawCtx.fillStyle = spec.isTitle ? textTheme.textColor : textTheme.mutedColor;
    drawCtx.textAlign = "center";
    drawCtx.textBaseline = "middle";
    drawCtx.fillText(spec.text, cssWidth / 2, cssHeight / 2);

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.needsUpdate = true;
    const material = new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      opacity: spec.isTitle ? 0.96 : 0.88,
      depthTest: false,
      depthWrite: false,
    });
    const sprite = new THREE.Sprite(material);
    sprite.renderOrder = 14;
    const worldH = spec.isTitle ? 0.13 : 0.11;
    sprite.scale.set((cssWidth / cssHeight) * worldH, worldH, 1);
    sprite.position.set(
      spec.anchor[0] + spec.baseOffset[0],
      spec.anchor[1] + spec.baseOffset[1],
      spec.anchor[2] + spec.baseOffset[2],
    );
    object.add(sprite);
    diagnostics.inc("textures");
    return { spec, sprite, texture, cssWidth, cssHeight };
  };

  const updateTheme = (nextTheme: ThemeInfo, dpr?: number): void => {
    if (disposed) return;
    currentTheme = nextTheme;
    if (dpr !== undefined) currentDpr = Math.min(2, Math.max(1, dpr));
    clearLabels();
    primaryMaterial.color.copy(
      blendOpaqueLineColor(THREE, nextTheme.mutedColor, nextTheme.backgroundColor, nextTheme.mode === "dark" ? 0.72 : 0.68),
    );
    secondaryMaterial.color.copy(
      blendOpaqueLineColor(THREE, nextTheme.gridColor, nextTheme.backgroundColor, nextTheme.mode === "dark" ? 0.48 : 0.64),
    );
    try {
      for (const spec of labelSpecs) {
        labelEntries.set(spec.id, buildLabelSprite(spec, nextTheme, currentDpr));
      }
    } catch (error) {
      clearLabels();
      throw error;
    }
  };

  const syncLayout = (
    cameraPos: Vec3,
    target: Vec3,
    widthCss: number,
    heightCss: number,
    fovDeg = DEFAULT_FOV_3D,
    dpr?: number,
  ): void => {
    if (disposed || !(widthCss > 0) || !(heightCss > 0)) return;
    const nextDpr = dpr !== undefined ? Math.min(2, Math.max(1, dpr)) : currentDpr;
    if (Math.abs(nextDpr - currentDpr) > 0.05) {
      updateTheme(currentTheme, nextDpr);
    }
    const project = makeProjector(cameraPos, widthCss, heightCss, target);
    const { dir, right, up } = makeCameraBasis(cameraPos, target);
    const tanHalfFov = Math.tan((fovDeg * Math.PI / 180) / 2);
    const focalLength = (heightCss / 2) / tanHalfFov;
    const halfW = widthCss / 2;
    const halfH = heightCss / 2;

    const placed = layoutAxisLabels3D(labelSpecs, project, widthCss, heightCss, {
      prevSides,
      measureText: (text, isTitle) => {
        for (const entry of labelEntries.values()) {
          if (entry.spec.text === text && entry.spec.isTitle === isTitle) return entry.cssWidth - 4;
        }
        return text.length * (isTitle ? 8.2 : 7.0) + 4;
      },
    });

    for (const item of placed) {
      const entry = labelEntries.get(item.id);
      if (entry === undefined) continue;
      entry.sprite.visible = item.visible;
      if (!item.visible) continue;
      const depth = Math.max(0.1, item.depth);
      const worldPerPx = (2 * depth * tanHalfFov) / heightCss;
      const dxWorld = ((item.x - halfW) * depth) / focalLength;
      const dyWorld = ((halfH - item.y) * depth) / focalLength;
      entry.sprite.position.set(
        cameraPos[0] + dir[0] * depth + right[0] * dxWorld + up[0] * dyWorld,
        cameraPos[1] + dir[1] * depth + right[1] * dxWorld + up[1] * dyWorld,
        cameraPos[2] + dir[2] * depth + right[2] * dxWorld + up[2] * dyWorld,
      );
      entry.sprite.scale.set(entry.cssWidth * worldPerPx, entry.cssHeight * worldPerPx, 1);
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
    updateTheme(theme, currentDpr);
  } catch (error) {
    dispose();
    throw error;
  }

  return { object, updateTheme, syncLayout, dispose };
}
