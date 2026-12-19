import { makeBoxTransform } from "../../core/math";
import type { Diagnostics } from "../../core/runtime/diagnostics";
import type { Plot3DModel } from "../../core/runtime/plotModel";
import type { Colormap, Plot3DFinish, PlotStyle, Range, SurfaceData, ThemeInfo, Vector3DData } from "../../core/types";
import { getPlotStylePreset, resolveSurfaceAppearance, type ResolvedSurfaceAppearance } from "../styles";
import { createAxes3D, type Axes3D } from "./axes3d";
import {
  createFloorProjectionMaterial, createSurfaceMaterial, isPhysicalTransmissiveFinish, type ManagedMaterial,
} from "./materials3d";
import { createStageBackdropTexture, createStudioEnvironment, type ManagedTexture } from "./studioEnv";
import {
  buildCurve3DGeometry, buildFloorProjectionGeometry, buildSurfaceBorderGeometry, buildSurfaceGeometry,
  buildSurfaceGridGeometry, buildVector3DGeometry, buildVector3DShaftGeometry, computeVector3DMetrics,
  disposeSurfaceGeometry, updateFloorProjectionGeometry, updateSurfaceGeometry,
  VECTOR3D_CONE_HEIGHT, type Vector3DMetrics,
} from "./surfaceGeometry";
import type {
  BufferGeometry, CanvasTexture, LineBasicMaterial, LineSegments, Mesh, MeshBasicMaterial,
  Scene, Sprite, SpriteMaterial, ThreeNamespace, WebGLRenderer,
} from "./threeSubset";

interface SurfaceRuntimeEntry {
  solidGeometry: BufferGeometry;
  gridGeometry: BufferGeometry;
  borderGeometry: BufferGeometry | null;
  floorGeometry: BufferGeometry | null;
  solidMaterialManaged: ManagedMaterial;
  gridMaterial: LineBasicMaterial;
  borderMaterial: LineBasicMaterial | null;
  floorMaterialManaged: ManagedMaterial | null;
  solidMesh: Mesh;
  gridLines: LineSegments;
  borderLines: LineSegments | null;
  floorMesh: Mesh | null;
}

interface CurveRuntimeEntry { geometry: BufferGeometry; material: LineBasicMaterial; lines: LineSegments; }
interface PointRuntimeEntry { texture: CanvasTexture; material: SpriteMaterial; sprite: Sprite; }
interface VectorRuntimeEntry {
  shaftGeometry: BufferGeometry;
  headGeometry: BufferGeometry;
  shaftMaterial: LineBasicMaterial;
  headMaterial: MeshBasicMaterial;
  shaftLines: LineSegments;
  headMesh: Mesh;
  labelTexture: CanvasTexture | null;
  labelMaterial: SpriteMaterial | null;
  labelSprite: Sprite | null;
}

export interface Plot3DSceneOptions {
  THREE: ThreeNamespace;
  renderer: WebGLRenderer;
  scene: Scene;
  doc: Document;
  model: Plot3DModel;
  diagnostics: Diagnostics;
  ranges: { x: Range; y: Range; z: Range };
  getTheme: () => ThemeInfo;
  getStyle: () => PlotStyle;
  getFinish: () => Plot3DFinish;
  getColormap: () => Colormap;
  getZRange: () => Range;
}

function shouldProjectSurfaceToFloor(
  surface: { kind?: "grid" | "mesh"; bounds: { z: Range } },
  index: number,
  useColormap: boolean,
  zRange: Range,
): boolean {
  if (surface.kind === "mesh") return false;
  return (surface.bounds.z.max - surface.bounds.z.min) > Math.max(1e-6, zRange.max - zRange.min) * 1e-3
    && (index === 0 || useColormap);
}

function solidMeshRenderOrder(index: number, finish: Plot3DFinish, opacity: number): number {
  const isSheer = finish === "holo";
  if (index === 0) return (isSheer || opacity < 0.995) ? 8 : 2;
  return opacity >= 0.72 && !isSheer ? 3 : 5;
}

function gridLineOpacity(effectiveWire: boolean, isMesh: boolean, contourOpacity: number, surfaceOpacity: number): number {
  return (effectiveWire ? (isMesh ? 0.20 : 0.36) : contourOpacity) * Math.min(1, surfaceOpacity + 0.15);
}

function runCleanup(cleanup: () => void, message: string): void {
  try { cleanup(); } catch (error) { console.error(`[FastViz] ${message}`, error); }
}

function createCanvasSprite(
  THREE: ThreeNamespace,
  canvas: HTMLCanvasElement,
  worldHeight: number,
  centerX: number,
  diagnostics: Diagnostics,
): PointRuntimeEntry {
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  diagnostics.inc("textures");
  const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false, depthWrite: false });
  const sprite = new THREE.Sprite(material);
  sprite.scale.set((canvas.width / canvas.height) * worldHeight, worldHeight, 1);
  sprite.center.set(centerX, 0.5);
  sprite.renderOrder = 12;
  return { texture, material, sprite };
}

/** Manages Three.js surfaces, axes, curves, points, vectors, studio environment, and GPU disposal. */
export class Plot3DScene {
  private ranges: { x: Range; y: Range; z: Range };
  private axes: Axes3D | null = null;
  private studioEnv: { mode: ThemeInfo["mode"]; managed: ManagedTexture } | null = null;
  private stageBackdrop: { mode: ThemeInfo["mode"]; bg: string; finish: Plot3DFinish; managed: ManagedTexture } | null = null;
  private surfaceEntries: SurfaceRuntimeEntry[] = [];
  private curveEntries: CurveRuntimeEntry[] = [];
  private pointEntries: PointRuntimeEntry[] = [];
  private vectorEntries: VectorRuntimeEntry[] = [];

  constructor(private readonly options: Plot3DSceneOptions) {
    this.ranges = options.ranges;
    this.axes = createAxes3D(options.THREE, this.ranges, options.getTheme(), options.doc, options.diagnostics);
    this.axes.object.renderOrder = 0;
    options.scene.add(this.axes.object);
    this.buildSceneObjects();
    this.syncRenderEnvironment();
  }

  updateAxesTheme(theme: ThemeInfo): void { this.axes?.updateTheme(theme); }

  syncSurfaceVisibility(): void {
    const { model } = this.options;
    const preset = getPlotStylePreset(this.options.getStyle(), this.options.getTheme());
    const finish = this.options.getFinish();
    const spec = model.compiled.spec;
    const hidden = model.hiddenSurfaces;

    this.surfaceEntries.forEach((entry, index) => {
      const visible = !hidden.has(index);
      const visual = resolveSurfaceAppearance(spec, index, preset);
      const effectiveWire = spec.surfaces[index]?.wireframe ?? model.wireframe;
      const ambientGrid = model.data[index]?.kind !== "mesh" && finish === "standard" && !model.contours && preset.contourOpacity > 0;
      entry.solidMesh.visible = visible;
      entry.gridLines.visible = visible && (effectiveWire || ambientGrid);
      if (entry.borderLines !== null) entry.borderLines.visible = visible && visual.emphasizeBorder;
      if (entry.floorMesh !== null) entry.floorMesh.visible = visible && model.floorProjection;
    });
  }

  syncMaterials(): void {
    const { model, diagnostics } = this.options;
    const theme = this.options.getTheme();
    const preset = getPlotStylePreset(this.options.getStyle(), theme);
    const finish = this.options.getFinish();
    const colormap = this.options.getColormap();
    const spec = model.compiled.spec;
    const box = makeBoxTransform(this.ranges);
    const zRange = this.options.getZRange();

    this.syncRenderEnvironment();

    this.surfaceEntries.forEach((entry, index) => {
      const visual = resolveSurfaceAppearance(spec, index, preset);
      const effectiveWire = spec.surfaces[index]?.wireframe ?? model.wireframe;
      const nextSolid = this.makeSolidMaterial(index, visual.opacity, finish, preset, theme);
      const prevSolid = entry.solidMaterialManaged;
      entry.solidMaterialManaged = nextSolid;
      entry.solidMesh.material = nextSolid.material;
      entry.solidMesh.renderOrder = solidMeshRenderOrder(index, finish, visual.opacity);
      runCleanup(() => prevSolid.dispose(diagnostics), "3D solid material disposal failed");

      entry.gridMaterial.color.set(effectiveWire ? theme.mutedColor : preset.contourColor);
      entry.gridMaterial.opacity = gridLineOpacity(effectiveWire, model.data[index]?.kind === "mesh", preset.contourOpacity, visual.opacity);
      entry.borderMaterial?.color.set(visual.solidHex);
      this.syncSurfaceFloor(entry, model.data[index], index, visual, box, zRange, colormap, preset, theme, finish);
    });

    const curvesSpec = spec.curves ?? [];
    this.curveEntries.forEach((entry, index) => {
      entry.material.color.set(curvesSpec[index]?.color ?? preset.curveColors[(index + 2) % preset.curveColors.length] ?? theme.accentColor);
    });
    const vectorsSpec = spec.vectors ?? [];
    this.vectorEntries.forEach((entry, index) => {
      const stroke = vectorsSpec[index]?.color ?? preset.curveColors[(index + 2) % preset.curveColors.length] ?? theme.accentColor;
      entry.shaftMaterial.color.set(stroke);
      entry.headMaterial.color.set(stroke);
    });
    this.syncSurfaceVisibility();
  }

  updateData(ranges: { x: Range; y: Range; z: Range }, rebuildAxes: boolean): void {
    this.ranges = ranges;
    const { THREE, scene, model, diagnostics, doc } = this.options;
    const box = makeBoxTransform(this.ranges);
    const zRange = this.options.getZRange();
    const colormap = this.options.getColormap();
    const theme = this.options.getTheme();
    const preset = getPlotStylePreset(this.options.getStyle(), theme);
    const spec = model.compiled.spec;

    for (let index = 0; index < model.data.length; index += 1) {
      const surface = model.data[index];
      const entry = this.surfaceEntries[index];
      if (surface === undefined || entry === undefined) continue;
      const visual = resolveSurfaceAppearance(spec, index, preset);
      const effectiveWire = spec.surfaces[index]?.wireframe ?? model.wireframe;
      const solidRgb = visual.useColormap ? null : visual.solidRgb;

      const updatedSolid = updateSurfaceGeometry(THREE, entry.solidGeometry, surface, box, zRange, colormap, diagnostics, solidRgb);
      if (updatedSolid !== entry.solidGeometry) {
        entry.solidGeometry = updatedSolid;
        entry.solidMesh.geometry = updatedSolid;
      }

      const nextGrid = buildSurfaceGridGeometry(THREE, surface, box, effectiveWire, diagnostics);
      disposeSurfaceGeometry(entry.gridGeometry, diagnostics);
      entry.gridGeometry = nextGrid;
      entry.gridLines.geometry = nextGrid;

      if (entry.borderLines !== null && entry.borderGeometry !== null) {
        const nextBorder = buildSurfaceBorderGeometry(THREE, surface, box, diagnostics);
        disposeSurfaceGeometry(entry.borderGeometry, diagnostics);
        entry.borderGeometry = nextBorder;
        entry.borderLines.geometry = nextBorder;
      }

      if (entry.floorMesh !== null && entry.floorGeometry !== null) {
        const updatedFloor = updateFloorProjectionGeometry(THREE, entry.floorGeometry, surface, box, zRange, colormap, diagnostics, solidRgb);
        if (updatedFloor !== entry.floorGeometry) {
          entry.floorGeometry = updatedFloor;
          entry.floorMesh.geometry = updatedFloor;
        }
      }
    }

    const curvesSpec = spec.curves ?? [];
    for (let index = 0; index < model.curvesData.length; index += 1) {
      const curve = model.curvesData[index];
      const entry = this.curveEntries[index];
      if (curve === undefined || entry === undefined) continue;
      const nextGeo = buildCurve3DGeometry(THREE, curve, box, curvesSpec[index]?.dashed === true, diagnostics);
      disposeSurfaceGeometry(entry.geometry, diagnostics);
      entry.geometry = nextGeo;
      entry.lines.geometry = nextGeo;
    }

    const posBuf = new Float32Array(3);
    for (let index = 0; index < model.pointsData.length; index += 1) {
      const pt = model.pointsData[index];
      const entry = this.pointEntries[index];
      if (pt === undefined || entry === undefined) continue;
      if (pt.valid) {
        box.apply(pt.x, pt.y, pt.z, posBuf, 0);
        entry.sprite.position.set(posBuf[0] ?? 0, posBuf[1] ?? 0, posBuf[2] ?? 0);
        entry.sprite.visible = true;
      } else {
        entry.sprite.visible = false;
      }
    }

    const vectorsSpec = spec.vectors ?? [];
    for (let index = 0; index < model.vectorsData.length; index += 1) {
      const vec = model.vectorsData[index];
      const entry = this.vectorEntries[index];
      if (vec === undefined || entry === undefined) continue;
      const metrics = computeVector3DMetrics(vec, box);
      const nextShaft = buildVector3DShaftGeometry(THREE, metrics, vectorsSpec[index]?.dashed === true, diagnostics);
      disposeSurfaceGeometry(entry.shaftGeometry, diagnostics);
      entry.shaftGeometry = nextShaft;
      entry.shaftLines.geometry = nextShaft;
      this.applyVectorPlacement(entry, vec, metrics);
    }

    this.syncMaterials();

    if (rebuildAxes && this.axes !== null) {
      scene.remove(this.axes.object);
      this.axes.dispose();
      this.axes = createAxes3D(THREE, this.ranges, theme, doc, diagnostics);
      this.axes.object.renderOrder = 0;
      scene.add(this.axes.object);
    }
  }

  rebuildPointEntries(): void {
    const { THREE, scene, model, diagnostics } = this.options;
    this.disposePointEntries();
    const pointsSpec = model.compiled.spec.points ?? [];
    if (pointsSpec.length === 0) return;

    const theme = this.options.getTheme();
    const preset = getPlotStylePreset(this.options.getStyle(), theme);
    const box = makeBoxTransform(this.ranges);
    const posBuf = new Float32Array(3);

    model.pointsData.forEach((point, index) => {
      const ptSpec = pointsSpec[index];
      const color = ptSpec?.color ?? preset.curveColors[(index + 2) % preset.curveColors.length] ?? "#f43f5e";
      const radiusPx = Math.round((ptSpec?.size ?? 5) * 2.8);
      const labelText = ptSpec?.label;
      const canvas = createEl("canvas");
      const ctx = canvas.getContext("2d");
      if (ctx === null) return;

      const dotPad = 32;
      const fontSpec = `600 24px ${theme.fontFamily || "sans-serif"}`;
      let textWidth = 0;
      if (labelText !== undefined) {
        ctx.font = fontSpec;
        textWidth = Math.ceil(ctx.measureText(labelText).width);
      }
      canvas.height = 64;
      canvas.width = labelText !== undefined ? dotPad * 2 + textWidth + 24 : dotPad * 2;
      const drawCtx = canvas.getContext("2d");
      if (drawCtx === null) return;

      drawCtx.beginPath();
      drawCtx.arc(dotPad, 32, radiusPx + 7, 0, Math.PI * 2);
      drawCtx.fillStyle = color;
      drawCtx.globalAlpha = 0.26;
      drawCtx.fill();
      drawCtx.globalAlpha = 1;
      drawCtx.beginPath();
      drawCtx.arc(dotPad, 32, radiusPx, 0, Math.PI * 2);
      drawCtx.fillStyle = color;
      drawCtx.fill();
      drawCtx.lineWidth = 4;
      drawCtx.strokeStyle = theme.backgroundColor;
      drawCtx.stroke();

      if (labelText !== undefined) {
        drawCtx.font = fontSpec;
        drawCtx.textAlign = "left";
        drawCtx.textBaseline = "middle";
        drawCtx.lineWidth = 5;
        drawCtx.strokeStyle = theme.backgroundColor;
        drawCtx.strokeText(labelText, dotPad + radiusPx + 10, 32);
        drawCtx.fillStyle = theme.textColor;
        drawCtx.fillText(labelText, dotPad + radiusPx + 10, 32);
      }

      const built = createCanvasSprite(THREE, canvas, 0.115, dotPad / canvas.width, diagnostics);
      if (point.valid) {
        box.apply(point.x, point.y, point.z, posBuf, 0);
        built.sprite.position.set(posBuf[0] ?? 0, posBuf[1] ?? 0, posBuf[2] ?? 0);
        built.sprite.visible = true;
      } else {
        built.sprite.visible = false;
      }
      scene.add(built.sprite);
      this.pointEntries.push(built);
    });
  }

  rebuildVectorLabels(): void {
    const { scene, model } = this.options;
    if (this.vectorEntries.length === 0) return;
    const theme = this.options.getTheme();
    const vectorsSpec = model.compiled.spec.vectors ?? [];
    const box = makeBoxTransform(this.ranges);

    this.vectorEntries.forEach((entry, index) => {
      this.disposeVectorLabel(entry);
      const labelText = vectorsSpec[index]?.label;
      const vec = model.vectorsData[index];
      if (labelText === undefined || vec === undefined) return;
      const built = this.createVectorLabelSprite(labelText, theme);
      if (built === null) return;
      entry.labelTexture = built.texture;
      entry.labelMaterial = built.material;
      entry.labelSprite = built.sprite;
      scene.add(built.sprite);
      this.applyVectorPlacement(entry, vec, computeVector3DMetrics(vec, box));
    });
  }

  dispose(): void {
    const { diagnostics } = this.options;
    if (this.axes !== null) runCleanup(() => this.axes?.dispose(), "3D axes disposal failed");
    this.axes = null;
    this.disposeRenderEnvironment();

    for (const entry of this.surfaceEntries) {
      this.disposeGeo(entry.solidGeometry, "3D solid geometry disposal failed");
      this.disposeGeo(entry.gridGeometry, "3D grid geometry disposal failed");
      if (entry.borderGeometry !== null) this.disposeGeo(entry.borderGeometry, "3D border geometry disposal failed");
      this.disposeSurfaceFloor(entry);
      runCleanup(() => entry.solidMaterialManaged.dispose(diagnostics), "3D solid material disposal failed");
      runCleanup(() => entry.gridMaterial.dispose(), "3D grid material disposal failed");
      if (entry.borderMaterial !== null) runCleanup(() => entry.borderMaterial?.dispose(), "3D border material disposal failed");
    }
    this.surfaceEntries = [];

    for (const entry of this.curveEntries) {
      this.disposeGeo(entry.geometry, "3D curve geometry disposal failed");
      runCleanup(() => entry.material.dispose(), "3D curve material disposal failed");
    }
    this.curveEntries = [];
    this.disposePointEntries();
    this.disposeVectorEntries();
  }

  private disposeGeo(geometry: BufferGeometry, message: string): void {
    runCleanup(() => disposeSurfaceGeometry(geometry, this.options.diagnostics), message);
  }

  private disposeTex(texture: CanvasTexture, message: string): void {
    runCleanup(() => { texture.dispose(); this.options.diagnostics.dec("textures"); }, message);
  }

  private makeSolidMaterial(
    index: number, opacity: number, finish: Plot3DFinish,
    preset: ReturnType<typeof getPlotStylePreset>, theme: ThemeInfo,
  ): ManagedMaterial {
    return createSurfaceMaterial(this.options.THREE, {
      finish, contours: this.options.model.contours, opacity, isPrimary: index === 0,
      surfaceIndex: index, preset, theme, doc: this.options.doc, diagnostics: this.options.diagnostics,
    });
  }

  private syncSurfaceFloor(
    entry: SurfaceRuntimeEntry, surface: SurfaceData | undefined, index: number,
    visual: ResolvedSurfaceAppearance, box: ReturnType<typeof makeBoxTransform>,
    zRange: Range, colormap: Colormap, preset: ReturnType<typeof getPlotStylePreset>,
    theme: ThemeInfo, finish: Plot3DFinish,
  ): void {
    const { THREE, scene, model, diagnostics } = this.options;
    const wantsFloor = model.floorProjection && surface !== undefined
      && shouldProjectSurfaceToFloor(surface, index, visual.useColormap, zRange);

    if (wantsFloor && surface !== undefined) {
      const solidRgb = visual.useColormap ? null : visual.solidRgb;
      if (entry.floorMesh === null) {
        entry.floorGeometry = buildFloorProjectionGeometry(THREE, surface, box, zRange, colormap, diagnostics, solidRgb);
        entry.floorMaterialManaged = createFloorProjectionMaterial(THREE, preset, theme, finish);
        entry.floorMesh = new THREE.Mesh(entry.floorGeometry, entry.floorMaterialManaged.material);
        entry.floorMesh.renderOrder = isPhysicalTransmissiveFinish(finish) ? 0 : 1;
        scene.add(entry.floorMesh);
      } else {
        const nextMat = createFloorProjectionMaterial(THREE, preset, theme, finish);
        const prevMat = entry.floorMaterialManaged;
        entry.floorMaterialManaged = nextMat;
        entry.floorMesh.material = nextMat.material;
        entry.floorMesh.renderOrder = isPhysicalTransmissiveFinish(finish) ? 0 : 1;
        if (prevMat !== null) runCleanup(() => prevMat.dispose(diagnostics), "3D floor material disposal failed");
      }
    } else if (entry.floorMesh !== null) {
      this.disposeSurfaceFloor(entry);
    }
  }

  private disposeSurfaceFloor(entry: SurfaceRuntimeEntry): void {
    const { scene, diagnostics } = this.options;
    if (entry.floorMesh !== null) scene.remove(entry.floorMesh);
    if (entry.floorGeometry !== null) this.disposeGeo(entry.floorGeometry, "3D floor geometry disposal failed");
    if (entry.floorMaterialManaged !== null) {
      const mat = entry.floorMaterialManaged;
      runCleanup(() => mat.dispose(diagnostics), "3D floor material disposal failed");
    }
    entry.floorGeometry = null;
    entry.floorMaterialManaged = null;
    entry.floorMesh = null;
  }

  private buildSceneObjects(): void {
    const { THREE, scene, model, diagnostics } = this.options;
    const theme = this.options.getTheme();
    const finish = this.options.getFinish();
    const colormap = this.options.getColormap();
    const preset = getPlotStylePreset(this.options.getStyle(), theme);
    const spec = model.compiled.spec;
    const box = makeBoxTransform(this.ranges);
    const zRange = this.options.getZRange();

    model.data.forEach((surface, index) => {
      const visual = resolveSurfaceAppearance(spec, index, preset);
      const effectiveWire = spec.surfaces[index]?.wireframe ?? model.wireframe;
      const solidRgb = visual.useColormap ? null : visual.solidRgb;

      const solidGeometry = buildSurfaceGeometry(THREE, surface, box, zRange, colormap, diagnostics, solidRgb);
      const gridGeometry = buildSurfaceGridGeometry(THREE, surface, box, effectiveWire, diagnostics);
      const borderGeometry = visual.emphasizeBorder ? buildSurfaceBorderGeometry(THREE, surface, box, diagnostics) : null;
      const solidMaterialManaged = this.makeSolidMaterial(index, visual.opacity, finish, preset, theme);
      const gridMaterial = new THREE.LineBasicMaterial({
        color: effectiveWire ? theme.mutedColor : preset.contourColor,
        transparent: true,
        opacity: gridLineOpacity(effectiveWire, surface.kind === "mesh", preset.contourOpacity, visual.opacity),
        depthWrite: false,
      });
      const borderMaterial = borderGeometry !== null
        ? new THREE.LineBasicMaterial({ color: visual.solidHex, transparent: true, opacity: 0.95, depthWrite: false })
        : null;

      const solidMesh = new THREE.Mesh(solidGeometry, solidMaterialManaged.material);
      solidMesh.renderOrder = solidMeshRenderOrder(index, finish, visual.opacity);
      const gridLines = new THREE.LineSegments(gridGeometry, gridMaterial);
      gridLines.renderOrder = 9;
      const borderLines = borderGeometry !== null && borderMaterial !== null
        ? new THREE.LineSegments(borderGeometry, borderMaterial)
        : null;
      if (borderLines !== null) borderLines.renderOrder = 10;

      const entry: SurfaceRuntimeEntry = {
        solidGeometry, gridGeometry, borderGeometry, floorGeometry: null,
        solidMaterialManaged, gridMaterial, borderMaterial, floorMaterialManaged: null,
        solidMesh, gridLines, borderLines, floorMesh: null,
      };
      this.syncSurfaceFloor(entry, surface, index, visual, box, zRange, colormap, preset, theme, finish);
      scene.add(solidMesh);
      scene.add(gridLines);
      if (borderLines !== null) scene.add(borderLines);
      this.surfaceEntries.push(entry);
    });

    this.syncSurfaceVisibility();

    const curvesSpec = spec.curves ?? [];
    model.curvesData.forEach((curve, index) => {
      const curveSpec = curvesSpec[index];
      const stroke = curveSpec?.color ?? preset.curveColors[(index + 2) % preset.curveColors.length] ?? theme.accentColor;
      const geometry = buildCurve3DGeometry(THREE, curve, box, curveSpec?.dashed === true, diagnostics);
      const material = new THREE.LineBasicMaterial({ color: stroke, transparent: true, opacity: 0.95, depthWrite: false });
      const lines = new THREE.LineSegments(geometry, material);
      lines.renderOrder = 3;
      scene.add(lines);
      this.curveEntries.push({ geometry, material, lines });
    });

    this.rebuildPointEntries();
    this.buildVectorEntries();
  }

  private createVectorLabelSprite(labelText: string, theme: ThemeInfo): PointRuntimeEntry | null {
    const canvas = createEl("canvas");
    const measureCtx = canvas.getContext("2d");
    if (measureCtx === null) return null;
    const fontSpec = `600 24px ${theme.fontFamily || "sans-serif"}`;
    measureCtx.font = fontSpec;
    canvas.height = 48;
    canvas.width = Math.max(48, Math.ceil(measureCtx.measureText(labelText).width) + 24);
    const drawCtx = canvas.getContext("2d");
    if (drawCtx === null) return null;
    drawCtx.font = fontSpec;
    drawCtx.textAlign = "center";
    drawCtx.textBaseline = "middle";
    drawCtx.lineWidth = 5;
    drawCtx.strokeStyle = theme.backgroundColor;
    drawCtx.strokeText(labelText, canvas.width / 2, canvas.height / 2);
    drawCtx.fillStyle = theme.textColor;
    drawCtx.fillText(labelText, canvas.width / 2, canvas.height / 2);
    return createCanvasSprite(this.options.THREE, canvas, 0.095, 0.5, this.options.diagnostics);
  }

  private applyVectorPlacement(entry: VectorRuntimeEntry, vec: Vector3DData, metrics: Vector3DMetrics): void {
    const visible = vec.valid && metrics.boxLength >= 1e-6;
    entry.shaftLines.visible = visible;
    entry.headMesh.visible = visible;
    if (entry.labelSprite !== null) entry.labelSprite.visible = visible;
    if (!visible) return;

    const [dx, dy, dz] = metrics.direction;
    const [ex, ey, ez] = metrics.endBox;
    const coneScale = Math.min(1, metrics.boxLength / VECTOR3D_CONE_HEIGHT);
    const halfCone = (VECTOR3D_CONE_HEIGHT * coneScale) * 0.5;
    entry.headMesh.scale.set(coneScale, coneScale, coneScale);
    entry.headMesh.position.set(ex - dx * halfCone, ey - dy * halfCone, ez - dz * halfCone);
    entry.headMesh.quaternion.setFromUnitVectors(new this.options.THREE.Vector3(0, 1, 0), new this.options.THREE.Vector3(dx, dy, dz));
    if (entry.labelSprite !== null) entry.labelSprite.position.set(ex + dx * 0.04, ey + dy * 0.04, ez + dz * 0.04);
  }

  private buildVectorEntries(): void {
    const { THREE, scene, model, diagnostics } = this.options;
    const theme = this.options.getTheme();
    const preset = getPlotStylePreset(this.options.getStyle(), theme);
    const vectorsSpec = model.compiled.spec.vectors ?? [];
    if (vectorsSpec.length === 0) return;

    const box = makeBoxTransform(this.ranges);
    model.vectorsData.forEach((vec, index) => {
      const vecSpec = vectorsSpec[index];
      const color = vecSpec?.color ?? preset.curveColors[(index + 2) % preset.curveColors.length] ?? theme.accentColor;
      const built = buildVector3DGeometry(THREE, vec, box, vecSpec?.dashed === true, diagnostics);
      const shaftMaterial = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.96, depthWrite: false });
      const headMaterial = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.96 });
      const shaftLines = new THREE.LineSegments(built.shaftGeometry, shaftMaterial);
      shaftLines.renderOrder = 4;
      const headMesh = new THREE.Mesh(built.headGeometry, headMaterial);
      headMesh.renderOrder = 4;
      scene.add(shaftLines);
      scene.add(headMesh);

      const labelBuilt = vecSpec?.label !== undefined ? this.createVectorLabelSprite(vecSpec.label, theme) : null;
      if (labelBuilt !== null) scene.add(labelBuilt.sprite);

      const entry: VectorRuntimeEntry = {
        shaftGeometry: built.shaftGeometry, headGeometry: built.headGeometry,
        shaftMaterial, headMaterial, shaftLines, headMesh,
        labelTexture: labelBuilt?.texture ?? null,
        labelMaterial: labelBuilt?.material ?? null,
        labelSprite: labelBuilt?.sprite ?? null,
      };
      this.applyVectorPlacement(entry, vec, built);
      this.vectorEntries.push(entry);
    });
  }

  private syncRenderEnvironment(): void {
    const { THREE, renderer, scene, diagnostics, doc } = this.options;
    const finish = this.options.getFinish();
    const theme = this.options.getTheme();
    if (!isPhysicalTransmissiveFinish(finish)) {
      renderer.toneMapping = THREE.NoToneMapping;
      renderer.toneMappingExposure = 1.0;
      scene.environment = null;
      scene.background = null;
      return;
    }

    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = theme.mode === "dark" ? 1.16 : 1.04;
    renderer.transmissionResolutionScale = renderer.getPixelRatio() > 1.5 ? 0.75 : 1.0;

    if (this.studioEnv === null || this.studioEnv.mode !== theme.mode) {
      if (this.studioEnv !== null) {
        const prevEnv = this.studioEnv.managed;
        runCleanup(() => prevEnv.dispose(diagnostics), "3D studio env disposal failed");
      }
      this.studioEnv = { mode: theme.mode, managed: createStudioEnvironment(THREE, renderer, theme, diagnostics) };
    }
    if (
      this.stageBackdrop === null || this.stageBackdrop.mode !== theme.mode
      || this.stageBackdrop.bg !== theme.backgroundColor || this.stageBackdrop.finish !== finish
    ) {
      if (this.stageBackdrop !== null) {
        const prevBg = this.stageBackdrop.managed;
        runCleanup(() => prevBg.dispose(diagnostics), "3D stage backdrop disposal failed");
      }
      this.stageBackdrop = {
        mode: theme.mode, bg: theme.backgroundColor, finish,
        managed: createStageBackdropTexture(THREE, doc, theme, finish, diagnostics),
      };
    }
    scene.environment = this.studioEnv.managed.texture;
    scene.background = this.stageBackdrop.managed.texture;
  }

  private disposeRenderEnvironment(): void {
    const { scene, diagnostics } = this.options;
    scene.environment = null;
    scene.background = null;
    if (this.studioEnv !== null) {
      const prevEnv = this.studioEnv.managed;
      runCleanup(() => prevEnv.dispose(diagnostics), "3D studio env disposal failed");
      this.studioEnv = null;
    }
    if (this.stageBackdrop !== null) {
      const prevBg = this.stageBackdrop.managed;
      runCleanup(() => prevBg.dispose(diagnostics), "3D stage backdrop disposal failed");
      this.stageBackdrop = null;
    }
  }

  private disposePointEntries(): void {
    for (const entry of this.pointEntries) {
      this.options.scene.remove(entry.sprite);
      runCleanup(() => entry.material.dispose(), "3D point material disposal failed");
      this.disposeTex(entry.texture, "3D point texture disposal failed");
    }
    this.pointEntries = [];
  }

  private disposeVectorLabel(entry: VectorRuntimeEntry): void {
    if (entry.labelSprite !== null) this.options.scene.remove(entry.labelSprite);
    if (entry.labelMaterial !== null) runCleanup(() => entry.labelMaterial?.dispose(), "3D vector label material disposal failed");
    if (entry.labelTexture !== null) this.disposeTex(entry.labelTexture, "3D vector label texture disposal failed");
    entry.labelTexture = null;
    entry.labelMaterial = null;
    entry.labelSprite = null;
  }

  private disposeVectorEntries(): void {
    for (const entry of this.vectorEntries) {
      this.options.scene.remove(entry.shaftLines);
      this.options.scene.remove(entry.headMesh);
      this.disposeGeo(entry.shaftGeometry, "3D vector shaft geometry disposal failed");
      this.disposeGeo(entry.headGeometry, "3D vector head geometry disposal failed");
      runCleanup(() => entry.shaftMaterial.dispose(), "3D vector shaft material disposal failed");
      runCleanup(() => entry.headMaterial.dispose(), "3D vector head material disposal failed");
      this.disposeVectorLabel(entry);
    }
    this.vectorEntries = [];
  }
}
