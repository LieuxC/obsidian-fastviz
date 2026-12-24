import { makeBoxTransform } from "../../core/math";
import type { Diagnostics } from "../../core/runtime/diagnostics";
import type { Plot3DModel } from "../../core/runtime/plotModel";
import type { Colormap, Plot3DFinish, PlotStyle, Range, SurfaceData, ThemeInfo, Vector3DData } from "../../core/types";
import { computePoint3DSpriteMetrics, normalize } from "../software/softwareAxes";
import {
  evaluateSurfaceFloorEligibility,
  getPlotStylePreset,
  resolveSurfaceAidLayers,
  resolveSurfaceAppearance,
  type ResolvedSurfaceAppearance,
  type SurfaceAidDecision,
} from "../styles";
import { createAxes3D, type Axes3D } from "./axes3d";
import {
  colorToSrgbVec3, createFloorProjectionMaterial, createSurfaceMaterial, createThickLineMaterial,
  isPhysicalTransmissiveFinish, setThickLineResolution, type ManagedMaterial,
} from "./materials3d";
import { createStageBackdropTexture, createStudioEnvironment, type ManagedTexture } from "./studioEnv";
import {
  buildCurve3DGeometry, buildFloorProjectionGeometry, buildMeshFloorContourGeometry,
  buildSurfaceBorderGeometry, buildSurfaceGeometry,
  buildSurfaceGridGeometry, buildVector3DGeometry, buildVector3DShaftGeometry, computeVector3DMetrics,
  disposeSurfaceGeometry, updateFloorProjectionGeometry, updateMeshFloorContourGeometry, updateSurfaceGeometry,
  VECTOR3D_CONE_HEIGHT, vectorHeadScaleForWidth, type Vector3DMetrics,
} from "./surfaceGeometry";
import type {
  BufferGeometry, CanvasTexture, LineBasicMaterial, LineSegments, Mesh, MeshBasicMaterial,
  Scene, ShaderMaterial, Sprite, SpriteMaterial, ThreeNamespace, WebGLRenderer,
} from "./threeSubset";

interface SurfaceRuntimeEntry {
  solidGeometry: BufferGeometry;
  gridGeometry: BufferGeometry;
  borderGeometry: BufferGeometry | null;
  floorGeometry: BufferGeometry | null;
  floorLinesGeometry: BufferGeometry | null;
  solidMaterialManaged: ManagedMaterial;
  gridMaterial: LineBasicMaterial;
  borderMaterial: LineBasicMaterial | null;
  floorMaterialManaged: ManagedMaterial | null;
  floorLinesMaterial: LineBasicMaterial | null;
  solidMesh: Mesh;
  gridLines: LineSegments;
  borderLines: LineSegments | null;
  floorMesh: Mesh | null;
  floorLines: LineSegments | null;
}

interface CurveRuntimeEntry { geometry: BufferGeometry; material: ShaderMaterial; mesh: Mesh; }
interface PointRuntimeEntry { texture: CanvasTexture; material: SpriteMaterial; sprite: Sprite; cssWidth: number; cssHeight: number; }
interface VectorRuntimeEntry {
  shaftGeometry: BufferGeometry;
  headGeometry: BufferGeometry;
  shaftMaterial: ShaderMaterial;
  headMaterial: MeshBasicMaterial;
  shaftMesh: Mesh;
  headMesh: Mesh;
  width: number;
  labelTexture: CanvasTexture | null;
  labelMaterial: SpriteMaterial | null;
  labelSprite: Sprite | null;
  labelCssWidth: number;
  labelCssHeight: number;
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
  surface: { kind?: "grid" | "mesh"; bounds: { z: Range }; indices?: Uint32Array },
  index: number,
  useColormap: boolean,
  zRange: Range,
  hidden = false,
): boolean {
  return evaluateSurfaceFloorEligibility(surface, index, useColormap, zRange, hidden).eligible;
}

function solidMeshRenderOrder(index: number, finish: Plot3DFinish, opacity: number): number {
  const isSheer = finish === "holo";
  if (index === 0) return (isSheer || opacity < 0.995) ? 8 : 2;
  return opacity >= 0.72 && !isSheer ? 3 : 5;
}

function gridLineOpacity(effectiveWire: boolean, isMesh: boolean, contourOpacity: number, surfaceOpacity: number): number {
  return (effectiveWire ? (isMesh ? 0.20 : 0.36) : contourOpacity) * Math.min(1, surfaceOpacity + 0.15);
}

function runCleanup(cleanup: () => void, tag: string): void {
  try { cleanup(); } catch (error) { console.error(`[FastViz] 3D ${tag} disposal failed`, error); }
}

function createCanvasSprite(
  THREE: ThreeNamespace,
  canvas: HTMLCanvasElement,
  cssWidth: number,
  cssHeight: number,
  centerX: number,
  diagnostics: Diagnostics,
  depthTest = true,
): PointRuntimeEntry {
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  diagnostics.inc("textures");
  const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest, depthWrite: false });
  const sprite = new THREE.Sprite(material);
  const worldHeight = Math.max(0.06, cssHeight * 0.0045);
  sprite.scale.set((cssWidth / cssHeight) * worldHeight, worldHeight, 1);
  sprite.center.set(centerX, 0.5);
  sprite.renderOrder = depthTest ? 6 : 12;
  return { texture, material, sprite, cssWidth, cssHeight };
}

/** Manages Three.js surfaces, axes, curves, points, vectors, studio environment, and GPU disposal. */
export class Plot3DScene {
  private _a: { x: Range; y: Range; z: Range };
  private _b: Axes3D | null = null;
  private _c: { mode: ThemeInfo["mode"]; managed: ManagedTexture } | null = null;
  private _d: { mode: ThemeInfo["mode"]; bg: string; finish: Plot3DFinish; managed: ManagedTexture } | null = null;
  private _e: SurfaceRuntimeEntry[] = [];
  private _f: CurveRuntimeEntry[] = [];
  private _g: PointRuntimeEntry[] = [];
  private _h: VectorRuntimeEntry[] = [];

  private _i(clamp = false): number {
    const raw = typeof this._0.renderer.getPixelRatio === "function" ? this._0.renderer.getPixelRatio() : 1;
    return clamp ? Math.min(2, Math.max(1, raw)) : raw;
  }

  private readonly _0: Plot3DSceneOptions;
  constructor(options: Plot3DSceneOptions) {
    this._0 = options;
    this._a = options.ranges;
    this._b = createAxes3D(options.THREE, this._a, options.getTheme(), options.doc, options.diagnostics, this._i());
    this._b.object.renderOrder = 0;
    options.scene.add(this._b.object);
    this._p();
    this._t();
  }

  updateAxesTheme(theme: ThemeInfo): void {
    this._b?.updateTheme(theme, this._i());
  }

  syncAxesLayout(
    cameraPos: [number, number, number],
    target: [number, number, number],
    widthCss: number,
    heightCss: number,
    fovDeg = 35,
  ): void {
    this._b?.syncLayout(cameraPos, target, widthCss, heightCss, fovDeg, this._i());
    for (const entry of this._f) setThickLineResolution(entry.material, widthCss, heightCss);
    for (const entry of this._h) setThickLineResolution(entry.shaftMaterial, widthCss, heightCss);

    if (widthCss > 0 && heightCss > 0) {
      const dir = normalize([target[0] - cameraPos[0], target[1] - cameraPos[1], target[2] - cameraPos[2]]);
      const tanHalfFov = Math.tan((fovDeg * Math.PI / 180) / 2);
      const scaleSprite = (sprite: Sprite, cssW: number, cssH: number): void => {
        if (!sprite.visible) return;
        const p = sprite.position;
        const depth = Math.max(0.1, (p.x - cameraPos[0]) * dir[0] + (p.y - cameraPos[1]) * dir[1] + (p.z - cameraPos[2]) * dir[2]);
        const worldPerPx = (2 * depth * tanHalfFov) / heightCss;
        sprite.scale.set(cssW * worldPerPx, cssH * worldPerPx, 1);
      };
      for (const entry of this._g) scaleSprite(entry.sprite, entry.cssWidth, entry.cssHeight);
      for (const entry of this._h) {
        if (entry.labelSprite !== null) scaleSprite(entry.labelSprite, entry.labelCssWidth, entry.labelCssHeight);
      }
    }
  }

  private _j(index: number, finish: Plot3DFinish, preset: ReturnType<typeof getPlotStylePreset>): SurfaceAidDecision {
    const { model } = this._0;
    const spec = model.compiled.spec;
    return resolveSurfaceAidLayers({
      finish,
      isMesh: model.data[index]?.kind === "mesh",
      contourOpacity: preset.contourOpacity,
      contours: model.contours,
      contoursExplicit: model.contoursExplicit ?? (spec.contoursExplicit === true),
      wireframe: model.wireframe,
      wireframeExplicit: model.wireframeExplicit ?? (spec.wireframeExplicit === true),
      surfaceWireframe: spec.surfaces[index]?.wireframe,
      floorProjection: model.floorProjection,
    });
  }

  syncSurfaceVisibility(): void {
    const { model } = this._0;
    const preset = getPlotStylePreset(this._0.getStyle(), this._0.getTheme());
    const finish = this._0.getFinish();
    const spec = model.compiled.spec;
    const hidden = model.hiddenSurfaces;

    this._e.forEach((entry, index) => {
      const visible = !hidden.has(index);
      const visual = resolveSurfaceAppearance(spec, index, preset);
      const aids = this._j(index, finish, preset);
      entry.solidMesh.visible = visible;
      entry.gridLines.visible = visible && (aids.showWireframe || aids.showAmbientGrid);
      if (entry.borderLines !== null) entry.borderLines.visible = visible && visual.emphasizeBorder;
      if (entry.floorMesh !== null) entry.floorMesh.visible = visible && aids.showFloorProjection;
      if (entry.floorLines !== null) entry.floorLines.visible = visible && aids.showFloorProjection;
    });
  }

  syncMaterials(): void {
    const { model, diagnostics } = this._0;
    const theme = this._0.getTheme();
    const preset = getPlotStylePreset(this._0.getStyle(), theme);
    const finish = this._0.getFinish();
    const colormap = this._0.getColormap();
    const spec = model.compiled.spec;
    const box = makeBoxTransform(this._a);
    const zRange = this._0.getZRange();

    this._t();

    this._e.forEach((entry, index) => {
      const visual = resolveSurfaceAppearance(spec, index, preset);
      const effectiveWire = spec.surfaces[index]?.wireframe ?? model.wireframe;
      const nextSolid = this._m(index, visual.opacity, finish, preset, theme);
      const prevSolid = entry.solidMaterialManaged;
      entry.solidMaterialManaged = nextSolid;
      entry.solidMesh.material = nextSolid.material;
      entry.solidMesh.renderOrder = solidMeshRenderOrder(index, finish, visual.opacity);
      runCleanup(() => prevSolid.dispose(diagnostics), "solid mat");

      entry.gridMaterial.color.set(effectiveWire ? theme.mutedColor : preset.contourColor);
      entry.gridMaterial.opacity = gridLineOpacity(effectiveWire, model.data[index]?.kind === "mesh", preset.contourOpacity, visual.opacity);
      entry.borderMaterial?.color.set(visual.solidHex);
      this._n(entry, model.data[index], index, visual, box, zRange, colormap, preset, theme, finish);
    });

    const curvesSpec = spec.curves ?? [];
    this._f.forEach((entry, index) => {
      const col = curvesSpec[index]?.color ?? preset.curveColors[(index + 2) % preset.curveColors.length] ?? theme.accentColor;
      if (entry.material.uniforms.uColor !== undefined) {
        entry.material.uniforms.uColor.value = colorToSrgbVec3(this._0.THREE, col);
      }
    });
    const vectorsSpec = spec.vectors ?? [];
    this._h.forEach((entry, index) => {
      const stroke = vectorsSpec[index]?.color ?? preset.curveColors[(index + 2) % preset.curveColors.length] ?? theme.accentColor;
      if (entry.shaftMaterial.uniforms.uColor !== undefined) {
        entry.shaftMaterial.uniforms.uColor.value = colorToSrgbVec3(this._0.THREE, stroke);
      }
      entry.headMaterial.color.set(stroke);
    });
    this.syncSurfaceVisibility();
  }

  updateData(ranges: { x: Range; y: Range; z: Range }, rebuildAxes: boolean): void {
    this._a = ranges;
    const { THREE, scene, model, diagnostics, doc } = this._0;
    const box = makeBoxTransform(this._a);
    const zRange = this._0.getZRange();
    const colormap = this._0.getColormap();
    const theme = this._0.getTheme();
    const preset = getPlotStylePreset(this._0.getStyle(), theme);
    const spec = model.compiled.spec;

    // If scene was initially created while deferred sampling was still empty,
    // rebuild all mesh/curve/point/vector entries once real data arrives.
    const countsMismatch = this._e.length !== model.data.length
      || this._f.length !== model.curvesData.length
      || this._g.length !== model.pointsData.length
      || this._h.length !== model.vectorsData.length;
    if (countsMismatch) {
      this._clearDataObjects();
      this._p();
      this.syncMaterials();
      if (rebuildAxes && this._b !== null) {
        scene.remove(this._b.object);
        this._b.dispose();
        this._b = createAxes3D(THREE, this._a, theme, doc, diagnostics, this._i());
        this._b.object.renderOrder = 0;
        scene.add(this._b.object);
      }
      return;
    }

    for (let index = 0; index < model.data.length; index += 1) {
      const surface = model.data[index];
      const entry = this._e[index];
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
      if (entry.floorLines !== null && entry.floorLinesGeometry !== null && surface.kind === "mesh") {
        const updatedFloorLines = updateMeshFloorContourGeometry(THREE, entry.floorLinesGeometry, surface, box, zRange, colormap, diagnostics, solidRgb);
        entry.floorLinesGeometry = updatedFloorLines;
        entry.floorLines.geometry = updatedFloorLines;
      }
    }

    const curvesSpec = spec.curves ?? [];
    for (let index = 0; index < model.curvesData.length; index += 1) {
      const curve = model.curvesData[index];
      const entry = this._f[index];
      if (curve === undefined || entry === undefined) continue;
      const nextGeo = buildCurve3DGeometry(THREE, curve, box, curvesSpec[index]?.dashed === true, diagnostics);
      disposeSurfaceGeometry(entry.geometry, diagnostics);
      entry.geometry = nextGeo;
      entry.mesh.geometry = nextGeo;
    }

    const posBuf = new Float32Array(3);
    for (let index = 0; index < model.pointsData.length; index += 1) {
      const pt = model.pointsData[index];
      const entry = this._g[index];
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
      const entry = this._h[index];
      if (vec === undefined || entry === undefined) continue;
      const metrics = computeVector3DMetrics(vec, box);
      const headScale = vectorHeadScaleForWidth(entry.width, metrics.boxLength);
      const nextShaft = buildVector3DShaftGeometry(THREE, metrics, vectorsSpec[index]?.dashed === true, diagnostics, VECTOR3D_CONE_HEIGHT * headScale);
      disposeSurfaceGeometry(entry.shaftGeometry, diagnostics);
      entry.shaftGeometry = nextShaft;
      entry.shaftMesh.geometry = nextShaft;
      this._r(entry, vec, metrics);
    }

    this.syncMaterials();

    if (rebuildAxes && this._b !== null) {
      scene.remove(this._b.object);
      this._b.dispose();
      this._b = createAxes3D(THREE, this._a, theme, doc, diagnostics, this._i());
      this._b.object.renderOrder = 0;
      scene.add(this._b.object);
    }
  }

  rebuildPointEntries(): void {
    const { THREE, scene, model, diagnostics } = this._0;
    this._v();
    const pointsSpec = model.compiled.spec.points ?? [];
    if (pointsSpec.length === 0) return;

    const theme = this._0.getTheme();
    const preset = getPlotStylePreset(this._0.getStyle(), theme);
    const box = makeBoxTransform(this._a);
    const posBuf = new Float32Array(3);
    const dpr = this._i(true);

    model.pointsData.forEach((point, index) => {
      const ptSpec = pointsSpec[index];
      const color = ptSpec?.color ?? preset.curveColors[(index + 2) % preset.curveColors.length] ?? "#f43f5e";
      const labelText = ptSpec?.label;
      const canvas = createEl("canvas");
      const ctx = canvas.getContext("2d");
      if (ctx === null) return;

      const fontPx = 12;
      const fontSpec = `600 ${fontPx}px ${theme.fontFamily || "sans-serif"}`;
      let labelW = 0;
      if (labelText !== undefined && labelText.length > 0) {
        ctx.font = fontSpec;
        labelW = typeof ctx.measureText === "function" ? Math.ceil(ctx.measureText(labelText).width) : labelText.length * 8;
      }
      const m = computePoint3DSpriteMetrics(ptSpec?.size ?? 5, labelW, labelW > 0 ? fontPx + 6 : 0);
      canvas.width = Math.max(8, Math.ceil(m.cssWidth * dpr));
      canvas.height = Math.max(8, Math.ceil(m.cssHeight * dpr));
      const drawCtx = canvas.getContext("2d");
      if (drawCtx === null) return;
      drawCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

      drawCtx.beginPath();
      drawCtx.arc(m.centerX, m.centerY, m.radiusCss + m.haloCss, 0, Math.PI * 2);
      drawCtx.fillStyle = color;
      drawCtx.globalAlpha = 0.26;
      drawCtx.fill();
      drawCtx.globalAlpha = 1;
      drawCtx.beginPath();
      drawCtx.arc(m.centerX, m.centerY, m.radiusCss, 0, Math.PI * 2);
      drawCtx.fillStyle = color;
      drawCtx.fill();
      drawCtx.lineWidth = m.strokeCss;
      drawCtx.strokeStyle = theme.backgroundColor;
      drawCtx.stroke();

      if (labelText !== undefined && labelText.length > 0) {
        drawCtx.font = fontSpec;
        drawCtx.textAlign = "left";
        drawCtx.textBaseline = "middle";
        drawCtx.lineWidth = 3;
        drawCtx.strokeStyle = theme.backgroundColor;
        drawCtx.strokeText(labelText, m.labelX, m.centerY);
        drawCtx.fillStyle = theme.textColor;
        drawCtx.fillText(labelText, m.labelX, m.centerY);
      }

      const built = createCanvasSprite(THREE, canvas, m.cssWidth, m.cssHeight, m.anchorX, diagnostics, true);
      if (point.valid) {
        box.apply(point.x, point.y, point.z, posBuf, 0);
        built.sprite.position.set(posBuf[0] ?? 0, posBuf[1] ?? 0, posBuf[2] ?? 0);
        built.sprite.visible = true;
      } else {
        built.sprite.visible = false;
      }
      scene.add(built.sprite);
      this._g.push(built);
    });
  }

  rebuildVectorLabels(): void {
    const { scene, model } = this._0;
    if (this._h.length === 0) return;
    const theme = this._0.getTheme();
    const vectorsSpec = model.compiled.spec.vectors ?? [];
    const box = makeBoxTransform(this._a);

    this._h.forEach((entry, index) => {
      this._w(entry);
      const labelText = vectorsSpec[index]?.label;
      const vec = model.vectorsData[index];
      if (labelText === undefined || vec === undefined) return;
      const built = this._q(labelText, theme);
      if (built === null) return;
      entry.labelTexture = built.texture;
      entry.labelMaterial = built.material;
      entry.labelSprite = built.sprite;
      entry.labelCssWidth = built.cssWidth;
      entry.labelCssHeight = built.cssHeight;
      scene.add(built.sprite);
      this._r(entry, vec, computeVector3DMetrics(vec, box));
    });
  }

  dispose(): void {
    if (this._b !== null) runCleanup(() => this._b?.dispose(), "axes");
    this._b = null;
    this._u();
    this._clearDataObjects();
  }

  private _clearDataObjects(): void {
    const { scene, diagnostics } = this._0;
    for (const entry of this._e) {
      scene.remove(entry.solidMesh);
      scene.remove(entry.gridLines);
      if (entry.borderLines !== null) scene.remove(entry.borderLines);
      if (entry.floorMesh !== null) scene.remove(entry.floorMesh);
      this._k(entry.solidGeometry, "solid geo");
      this._k(entry.gridGeometry, "grid geo");
      if (entry.borderGeometry !== null) this._k(entry.borderGeometry, "border geo");
      this._o(entry);
      runCleanup(() => entry.solidMaterialManaged.dispose(diagnostics), "solid mat");
      runCleanup(() => entry.gridMaterial.dispose(), "grid mat");
      if (entry.borderMaterial !== null) runCleanup(() => entry.borderMaterial?.dispose(), "border mat");
    }
    this._e = [];

    for (const entry of this._f) {
      scene.remove(entry.mesh);
      this._k(entry.geometry, "curve geo");
      runCleanup(() => entry.material.dispose(), "curve mat");
    }
    this._f = [];
    this._v();
    this._x();
  }

  private _k(geometry: BufferGeometry, tag: string): void {
    runCleanup(() => disposeSurfaceGeometry(geometry, this._0.diagnostics), tag);
  }

  private _l(texture: CanvasTexture, tag: string): void {
    runCleanup(() => { texture.dispose(); this._0.diagnostics.dec("textures"); }, tag);
  }

  private _m(
    index: number, opacity: number, finish: Plot3DFinish,
    preset: ReturnType<typeof getPlotStylePreset>, theme: ThemeInfo,
  ): ManagedMaterial {
    const aids = this._j(index, finish, preset);
    return createSurfaceMaterial(this._0.THREE, {
      finish, contours: aids.showContours, holoDecorRings: aids.showHoloDecorRings,
      opacity, isPrimary: index === 0,
      surfaceIndex: index, preset, theme, doc: this._0.doc, diagnostics: this._0.diagnostics,
    });
  }

  private _n(
    entry: SurfaceRuntimeEntry, surface: SurfaceData | undefined, index: number,
    visual: ResolvedSurfaceAppearance, box: ReturnType<typeof makeBoxTransform>,
    zRange: Range, colormap: Colormap, preset: ReturnType<typeof getPlotStylePreset>,
    theme: ThemeInfo, finish: Plot3DFinish,
  ): void {
    const { THREE, scene, model, diagnostics } = this._0;
    const wantsFloor = model.floorProjection && surface !== undefined
      && shouldProjectSurfaceToFloor(surface, index, visual.useColormap, zRange, model.hiddenSurfaces.has(index));

    if (wantsFloor && surface !== undefined) {
      const solidRgb = visual.useColormap ? null : visual.solidRgb;
      const isMesh = surface.kind === "mesh";
      const floorOrder = isPhysicalTransmissiveFinish(finish) ? 0 : 1;
      if (entry.floorMesh === null) {
        entry.floorGeometry = buildFloorProjectionGeometry(THREE, surface, box, zRange, colormap, diagnostics, solidRgb);
        entry.floorMaterialManaged = createFloorProjectionMaterial(THREE, preset, theme, finish, isMesh);
        entry.floorMesh = new THREE.Mesh(entry.floorGeometry, entry.floorMaterialManaged.material);
        entry.floorMesh.renderOrder = floorOrder;
        scene.add(entry.floorMesh);
      } else {
        const nextMat = createFloorProjectionMaterial(THREE, preset, theme, finish, isMesh);
        const prevMat = entry.floorMaterialManaged;
        entry.floorMaterialManaged = nextMat;
        entry.floorMesh.material = nextMat.material;
        entry.floorMesh.renderOrder = floorOrder;
        if (prevMat !== null) runCleanup(() => prevMat.dispose(diagnostics), "floor mat");
      }
      if (isMesh) {
        const lineOpacity = theme.mode === "dark" ? 0.78 : 0.72;
        if (entry.floorLines === null) {
          entry.floorLinesGeometry = buildMeshFloorContourGeometry(THREE, surface, box, zRange, colormap, diagnostics, solidRgb);
          entry.floorLinesMaterial = new THREE.LineBasicMaterial({
            vertexColors: true,
            transparent: true,
            opacity: lineOpacity,
            depthWrite: false,
          });
          entry.floorLines = new THREE.LineSegments(entry.floorLinesGeometry, entry.floorLinesMaterial);
          entry.floorLines.renderOrder = floorOrder + 1;
          scene.add(entry.floorLines);
        } else {
          if (entry.floorLinesMaterial !== null) {
            entry.floorLinesMaterial.opacity = lineOpacity;
          }
          entry.floorLines.renderOrder = floorOrder + 1;
        }
      } else if (entry.floorLines !== null) {
        scene.remove(entry.floorLines);
        if (entry.floorLinesGeometry !== null) this._k(entry.floorLinesGeometry, "floor lines geo");
        if (entry.floorLinesMaterial !== null) {
          const mat = entry.floorLinesMaterial;
          runCleanup(() => mat.dispose(), "floor lines mat");
        }
        entry.floorLinesGeometry = null;
        entry.floorLinesMaterial = null;
        entry.floorLines = null;
      }
    } else if (entry.floorMesh !== null || entry.floorLines !== null) {
      this._o(entry);
    }
  }

  private _o(entry: SurfaceRuntimeEntry): void {
    const { scene, diagnostics } = this._0;
    if (entry.floorMesh !== null) scene.remove(entry.floorMesh);
    if (entry.floorGeometry !== null) this._k(entry.floorGeometry, "floor geo");
    if (entry.floorMaterialManaged !== null) {
      const mat = entry.floorMaterialManaged;
      runCleanup(() => mat.dispose(diagnostics), "floor mat");
    }
    if (entry.floorLines !== null) scene.remove(entry.floorLines);
    if (entry.floorLinesGeometry !== null) this._k(entry.floorLinesGeometry, "floor lines geo");
    if (entry.floorLinesMaterial !== null) {
      const mat = entry.floorLinesMaterial;
      runCleanup(() => mat.dispose(), "floor lines mat");
    }
    entry.floorGeometry = null;
    entry.floorMaterialManaged = null;
    entry.floorMesh = null;
    entry.floorLinesGeometry = null;
    entry.floorLinesMaterial = null;
    entry.floorLines = null;
  }

  private _p(): void {
    const { THREE, scene, model, diagnostics } = this._0;
    const theme = this._0.getTheme();
    const finish = this._0.getFinish();
    const colormap = this._0.getColormap();
    const preset = getPlotStylePreset(this._0.getStyle(), theme);
    const spec = model.compiled.spec;
    const box = makeBoxTransform(this._a);
    const zRange = this._0.getZRange();

    model.data.forEach((surface, index) => {
      const visual = resolveSurfaceAppearance(spec, index, preset);
      const effectiveWire = spec.surfaces[index]?.wireframe ?? model.wireframe;
      const solidRgb = visual.useColormap ? null : visual.solidRgb;

      const solidGeometry = buildSurfaceGeometry(THREE, surface, box, zRange, colormap, diagnostics, solidRgb);
      const gridGeometry = buildSurfaceGridGeometry(THREE, surface, box, effectiveWire, diagnostics);
      const borderGeometry = visual.emphasizeBorder ? buildSurfaceBorderGeometry(THREE, surface, box, diagnostics) : null;
      const solidMaterialManaged = this._m(index, visual.opacity, finish, preset, theme);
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
        solidGeometry, gridGeometry, borderGeometry, floorGeometry: null, floorLinesGeometry: null,
        solidMaterialManaged, gridMaterial, borderMaterial, floorMaterialManaged: null, floorLinesMaterial: null,
        solidMesh, gridLines, borderLines, floorMesh: null, floorLines: null,
      };
      this._n(entry, surface, index, visual, box, zRange, colormap, preset, theme, finish);
      scene.add(solidMesh);
      scene.add(gridLines);
      if (borderLines !== null) scene.add(borderLines);
      this._e.push(entry);
    });

    this.syncSurfaceVisibility();

    const curvesSpec = spec.curves ?? [];
    model.curvesData.forEach((curve, index) => {
      const curveSpec = curvesSpec[index];
      const stroke = curveSpec?.color ?? preset.curveColors[(index + 2) % preset.curveColors.length] ?? theme.accentColor;
      const geometry = buildCurve3DGeometry(THREE, curve, box, curveSpec?.dashed === true, diagnostics);
      const material = createThickLineMaterial(THREE, stroke, curveSpec?.width ?? 2.1, 0.96);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.renderOrder = 3;
      scene.add(mesh);
      this._f.push({ geometry, material, mesh });
    });

    this.rebuildPointEntries();
    this._s();
  }

  private _q(labelText: string, theme: ThemeInfo): PointRuntimeEntry | null {
    const canvas = createEl("canvas");
    const measureCtx = canvas.getContext("2d");
    if (measureCtx === null) return null;
    const dpr = this._i(true);
    const fontSpec = `600 12px ${theme.fontFamily || "sans-serif"}`;
    measureCtx.font = fontSpec;
    const textW = typeof measureCtx.measureText === "function" ? Math.ceil(measureCtx.measureText(labelText).width) : labelText.length * 8;
    const cssWidth = Math.max(20, textW + 10);
    const cssHeight = 20;
    canvas.width = Math.ceil(cssWidth * dpr);
    canvas.height = Math.ceil(cssHeight * dpr);
    const drawCtx = canvas.getContext("2d");
    if (drawCtx === null) return null;
    drawCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawCtx.font = fontSpec;
    drawCtx.textAlign = "center";
    drawCtx.textBaseline = "middle";
    drawCtx.lineWidth = 3;
    drawCtx.strokeStyle = theme.backgroundColor;
    drawCtx.strokeText(labelText, cssWidth / 2, cssHeight / 2);
    drawCtx.fillStyle = theme.textColor;
    drawCtx.fillText(labelText, cssWidth / 2, cssHeight / 2);
    return createCanvasSprite(this._0.THREE, canvas, cssWidth, cssHeight, 0.5, this._0.diagnostics, true);
  }

  private _r(entry: VectorRuntimeEntry, vec: Vector3DData, metrics: Vector3DMetrics): void {
    const visible = vec.valid && metrics.boxLength >= 1e-6;
    entry.shaftMesh.visible = visible;
    entry.headMesh.visible = visible;
    if (entry.labelSprite !== null) entry.labelSprite.visible = visible;
    if (!visible) return;

    const [dx, dy, dz] = metrics.direction;
    const [ex, ey, ez] = metrics.endBox;
    const coneScale = vectorHeadScaleForWidth(entry.width, metrics.boxLength);
    const halfCone = (VECTOR3D_CONE_HEIGHT * coneScale) * 0.5;
    entry.headMesh.scale.set(coneScale, coneScale, coneScale);
    entry.headMesh.position.set(ex - dx * halfCone, ey - dy * halfCone, ez - dz * halfCone);
    entry.headMesh.quaternion.setFromUnitVectors(new this._0.THREE.Vector3(0, 1, 0), new this._0.THREE.Vector3(dx, dy, dz));
    if (entry.labelSprite !== null) entry.labelSprite.position.set(ex + dx * 0.045, ey + dy * 0.045, ez + dz * 0.045);
  }

  private _s(): void {
    const { THREE, scene, model, diagnostics } = this._0;
    const theme = this._0.getTheme();
    const preset = getPlotStylePreset(this._0.getStyle(), theme);
    const vectorsSpec = model.compiled.spec.vectors ?? [];
    if (vectorsSpec.length === 0) return;

    const box = makeBoxTransform(this._a);
    model.vectorsData.forEach((vec, index) => {
      const vecSpec = vectorsSpec[index];
      const color = vecSpec?.color ?? preset.curveColors[(index + 2) % preset.curveColors.length] ?? theme.accentColor;
      const width = vecSpec?.width ?? 2.1;
      const built = buildVector3DGeometry(THREE, vec, box, vecSpec?.dashed === true, diagnostics, width);
      const shaftMaterial = createThickLineMaterial(THREE, color, width, 0.96);
      const headMaterial = new THREE.MeshBasicMaterial({ color, transparent: false, depthTest: true, depthWrite: true });
      const shaftMesh = new THREE.Mesh(built.shaftGeometry, shaftMaterial);
      shaftMesh.renderOrder = 4;
      const headMesh = new THREE.Mesh(built.headGeometry, headMaterial);
      headMesh.renderOrder = 4;
      scene.add(shaftMesh);
      scene.add(headMesh);

      const labelBuilt = vecSpec?.label !== undefined ? this._q(vecSpec.label, theme) : null;
      if (labelBuilt !== null) scene.add(labelBuilt.sprite);

      const entry: VectorRuntimeEntry = {
        shaftGeometry: built.shaftGeometry, headGeometry: built.headGeometry,
        shaftMaterial, headMaterial, shaftMesh, headMesh, width,
        labelTexture: labelBuilt?.texture ?? null,
        labelMaterial: labelBuilt?.material ?? null,
        labelSprite: labelBuilt?.sprite ?? null,
        labelCssWidth: labelBuilt?.cssWidth ?? 0,
        labelCssHeight: labelBuilt?.cssHeight ?? 0,
      };
      this._r(entry, vec, built);
      this._h.push(entry);
    });
  }

  private _t(): void {
    const { THREE, renderer, scene, diagnostics, doc } = this._0;
    const finish = this._0.getFinish();
    const theme = this._0.getTheme();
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

    if (this._c === null || this._c.mode !== theme.mode) {
      if (this._c !== null) {
        const prevEnv = this._c.managed;
        runCleanup(() => prevEnv.dispose(diagnostics), "env");
      }
      this._c = { mode: theme.mode, managed: createStudioEnvironment(THREE, renderer, theme, diagnostics) };
    }
    if (
      this._d === null || this._d.mode !== theme.mode
      || this._d.bg !== theme.backgroundColor || this._d.finish !== finish
    ) {
      if (this._d !== null) {
        const prevBg = this._d.managed;
        runCleanup(() => prevBg.dispose(diagnostics), "backdrop");
      }
      this._d = {
        mode: theme.mode, bg: theme.backgroundColor, finish,
        managed: createStageBackdropTexture(THREE, doc, theme, finish, diagnostics),
      };
    }
    scene.environment = this._c.managed.texture;
    scene.background = this._d.managed.texture;
  }

  private _u(): void {
    const { scene, diagnostics } = this._0;
    scene.environment = null;
    scene.background = null;
    if (this._c !== null) {
      const prevEnv = this._c.managed;
      runCleanup(() => prevEnv.dispose(diagnostics), "env");
      this._c = null;
    }
    if (this._d !== null) {
      const prevBg = this._d.managed;
      runCleanup(() => prevBg.dispose(diagnostics), "backdrop");
      this._d = null;
    }
  }

  private _v(): void {
    for (const entry of this._g) {
      this._0.scene.remove(entry.sprite);
      runCleanup(() => entry.material.dispose(), "pt mat");
      this._l(entry.texture, "pt tex");
    }
    this._g = [];
  }

  private _w(entry: VectorRuntimeEntry): void {
    if (entry.labelSprite !== null) this._0.scene.remove(entry.labelSprite);
    if (entry.labelMaterial !== null) runCleanup(() => entry.labelMaterial?.dispose(), "vec label mat");
    if (entry.labelTexture !== null) this._l(entry.labelTexture, "vec label tex");
    entry.labelTexture = null;
    entry.labelMaterial = null;
    entry.labelSprite = null;
  }

  private _x(): void {
    for (const entry of this._h) {
      this._0.scene.remove(entry.shaftMesh);
      this._0.scene.remove(entry.headMesh);
      this._k(entry.shaftGeometry, "vec shaft");
      this._k(entry.headGeometry, "vec head");
      runCleanup(() => entry.shaftMaterial.dispose(), "vec shaft mat");
      runCleanup(() => entry.headMaterial.dispose(), "vec head mat");
      this._w(entry);
    }
    this._h = [];
  }
}
