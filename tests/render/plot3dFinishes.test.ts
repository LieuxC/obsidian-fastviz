import * as THREE from "three";
import { describe, expect, it, vi } from "vitest";
import { parsePlot3D } from "../../src/core/config/plot3dConfig";
import { plot3dToYamlObject } from "../../src/core/config/serialize";
import { makeBoxTransform } from "../../src/core/math";
import { Diagnostics } from "../../src/core/runtime/diagnostics";
import { samplePlot3D } from "../../src/core/runtime/plotModel";
import { COLORMAPS, PLOT3D_FINISHES, type Plot3DFinish, type PlotStyle, type ThemeInfo } from "../../src/core/types";
import { linearChannelToSrgb, normalizeZToT, sampleColormap, srgbChannelToLinear } from "../../src/render/colormap";
import { computePoint3DSpriteMetrics } from "../../src/render/software/softwareAxes";
import { paintSurfaces } from "../../src/render/software/surfacePainter";
import {
  computeDataContourLevels,
  DATA_CONTOUR_DIVISIONS,
  evaluatePlot3DFloorProjectionState,
  getPlot3DLegendDescriptors,
  getPlotStylePreset,
  resolvePlot3DColorbarState,
  resolveSurfaceAidLayers,
  resolveSurfaceAppearance,
} from "../../src/render/styles";
import {
  colorToSrgbVec3,
  createFloorProjectionMaterial,
  createSurfaceMaterial,
  createThickLineMaterial,
  isPhysicalTransmissiveFinish,
  setThickLineResolution,
} from "../../src/render/three/materials3d";
import { createStageBackdropTexture } from "../../src/render/three/studioEnv";
import {
  buildFloorProjectionGeometry,
  buildMeshFloorContourGeometry,
  buildSurfaceBorderGeometry,
  buildSurfaceGeometry,
  buildSurfaceGridGeometry,
  disposeSurfaceGeometry,
} from "../../src/render/three/surfaceGeometry";
import { extractMeshFloorContourSegments } from "../../src/render/floorContour";
import { createToolbar } from "../../src/render/ui/toolbar";
import { createMockDom, type MockElement } from "../sandbox/domStub";

const LIGHT_THEME: ThemeInfo = {
  mode: "light",
  textColor: "#1e293b",
  mutedColor: "#64748b",
  gridColor: "#e2e8f0",
  accentColor: "#0ea5e9",
  backgroundColor: "#ffffff",
  fontFamily: "sans-serif",
};

const DARK_THEME: ThemeInfo = {
  mode: "dark",
  textColor: "#f1f5f9",
  mutedColor: "#94a3b8",
  gridColor: "#334155",
  accentColor: "#38bdf8",
  backgroundColor: "#0f172a",
  fontFamily: "sans-serif",
};

function makeFakeCanvasCtx(): { ctx: CanvasRenderingContext2D; strokeCalls: number; fillCalls: number } {
  let strokeCalls = 0;
  let fillCalls = 0;
  const ctx = {
    canvas: {
      width: 640,
      height: 400,
      ownerDocument: { defaultView: { devicePixelRatio: 1 } },
    },
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(() => { fillCalls += 1; }),
    stroke: vi.fn(() => { strokeCalls += 1; }),
    fillText: vi.fn(),
    strokeText: vi.fn(),
    setLineDash: vi.fn(),
    fillStyle: "",
    strokeStyle: "",
    globalAlpha: 1,
    lineWidth: 1,
    lineCap: "butt",
    lineJoin: "miter",
    font: "",
    textAlign: "left",
    textBaseline: "alphabetic",
  } as unknown as CanvasRenderingContext2D;
  return {
    ctx,
    get strokeCalls() { return strokeCalls; },
    get fillCalls() { return fillCalls; },
  };
}

describe("3D finishes, contours, floorProjection, and appearance popover", () => {
  it("parses and round-trips finish, contours, and floorProjection in plot3d config", () => {
    const compiled = parsePlot3D(
      "z: sin(x) * cos(y)\nstyle: ocean\nfinish: glass\ncontours: true\nfloorProjection: true\n",
      () => ({
        z: "sin(x) * cos(y)",
        style: "ocean",
        finish: "glass",
        contours: true,
        floorProjection: true,
      }),
    );

    expect(compiled.spec.finish).toBe("glass");
    expect(compiled.spec.contours).toBe(true);
    expect(compiled.spec.floorProjection).toBe(true);

    const yaml = plot3dToYamlObject(compiled.spec);
    expect(yaml.finish).toBe("glass");
    expect(yaml.contours).toBe(true);
    expect(yaml.floorProjection).toBe(true);

    const overridden = plot3dToYamlObject(compiled.spec, {
      finish: "clay",
      contours: false,
      floorProjection: false,
    });
    expect(overridden.finish).toBe("clay");
    expect(overridden.contours).toBeUndefined();
    expect(overridden.floorProjection).toBeUndefined();

    expect(() => parsePlot3D("z: x\nfinish: neon", () => ({ z: "x", finish: "neon" }))).toThrow(/finish/);
    expect(() => parsePlot3D("z: x\ncontours: yes", () => ({ z: "x", contours: "yes" }))).toThrow(/contours/);
    expect(() => parsePlot3D("z: x\nfloorProjection: 1", () => ({ z: "x", floorProjection: 1 }))).toThrow(/floorProjection/);
    expect(() => parsePlot3D("z: x", () => ({ z: "x", params: { constructor: [0, 1, 0.5] } }))).toThrow(/合法标识符/);
    expect(() => parsePlot3D("z: x", () => ({ z: "x", params: { prototype: [0, 1, 0.5] } }))).toThrow(/合法标识符/);
  });

  it("builds surface & floor projection geometries with aHeight and disposes all finish materials cleanly", () => {
    const diagnostics = new Diagnostics();
    const compiled = parsePlot3D("z: sin(x) * cos(y)", () => ({ z: "sin(x) * cos(y)" }));
    const data = samplePlot3D(compiled, [], 16, null);
    const surface = data[0]!;
    const box = makeBoxTransform({ x: surface.bounds.x, y: surface.bounds.y, z: surface.zRange });

    const solidGeo = buildSurfaceGeometry(THREE, surface, box, surface.zRange, "fresh", diagnostics);
    expect(solidGeo.getAttribute("aHeight")).toBeDefined();
    expect(solidGeo.getAttribute("aHeight").count).toBe(surface.valid.length);

    const floorGeo = buildFloorProjectionGeometry(THREE, surface, box, surface.zRange, "fresh", diagnostics);
    expect(floorGeo.getAttribute("aHeight")).toBeDefined();
    const floorPos = floorGeo.getAttribute("position");
    expect(floorPos.getZ(0)).toBeCloseTo(-0.694, 3);

    const { doc } = createMockDom();
    const preset = getPlotStylePreset("fresh", LIGHT_THEME);

    for (const finish of PLOT3D_FINISHES) {
      for (const contours of [false, true]) {
        const managed = createSurfaceMaterial(THREE, {
          finish,
          contours,
          opacity: 0.9,
          isPrimary: true,
          surfaceIndex: 0,
          preset,
          theme: DARK_THEME,
          doc: doc as unknown as Document,
          diagnostics,
        });
        expect(managed.material).toBeDefined();
        managed.dispose(diagnostics);
      }
    }

    const floorMat = createFloorProjectionMaterial(THREE, preset, DARK_THEME);
    expect((floorMat.material as THREE.ShaderMaterial).uniforms.uCaustic?.value).toBe(0);
    expect(floorMat.material.transparent).toBe(true);
    floorMat.dispose(diagnostics);

    const jellyFloorMat = createFloorProjectionMaterial(THREE, preset, DARK_THEME, "jelly");
    expect((jellyFloorMat.material as THREE.ShaderMaterial).uniforms.uCaustic?.value).toBe(1);
    expect((jellyFloorMat.material as THREE.ShaderMaterial).uniforms.uBgColor?.value).toBeDefined();
    expect(jellyFloorMat.material.transparent).toBe(false);
    expect(jellyFloorMat.material.depthWrite).toBe(false);
    jellyFloorMat.dispose(diagnostics);

    const backdrop = createStageBackdropTexture(THREE, doc as unknown as Document, DARK_THEME, "jelly", diagnostics);
    expect(backdrop.texture).toBeDefined();
    backdrop.dispose(diagnostics);

    disposeSurfaceGeometry(solidGeo, diagnostics);
    disposeSurfaceGeometry(floorGeo, diagnostics);

    expect(diagnostics.snapshot().geometries).toBe(0);
    expect(diagnostics.snapshot().textures).toBe(0);
  });

  it("uses MeshPhysicalMaterial with real transmission, dispersion, and dual-layer clearcoat for glass and jelly", () => {
    const diagnostics = new Diagnostics();
    const { doc } = createMockDom();
    const preset = getPlotStylePreset("sunset", DARK_THEME);

    expect(isPhysicalTransmissiveFinish("glass")).toBe(true);
    expect(isPhysicalTransmissiveFinish("jelly")).toBe(true);
    expect(isPhysicalTransmissiveFinish("clay")).toBe(false);

    const glassManaged = createSurfaceMaterial(THREE, {
      finish: "glass",
      contours: true,
      opacity: 1,
      isPrimary: true,
      surfaceIndex: 0,
      preset,
      theme: LIGHT_THEME,
      doc: doc as unknown as Document,
      diagnostics,
    });
    const glassMat = glassManaged.material as THREE.MeshPhysicalMaterial;
    expect(glassMat).toBeInstanceOf(THREE.MeshPhysicalMaterial);
    expect(glassMat.transmission).toBeGreaterThan(0.9);
    expect(glassMat.ior).toBeCloseTo(1.52, 2);
    expect(glassMat.roughness).toBeLessThan(0.08);
    expect(glassMat.dispersion).toBeGreaterThan(1.5);
    expect(glassMat.transparent).toBe(false);
    expect(glassMat.depthWrite).toBe(true);
    expect(glassMat.customProgramCacheKey()).toBe("fastviz-pbr-glass-1-l");

    const jellyManaged = createSurfaceMaterial(THREE, {
      finish: "jelly",
      contours: false,
      opacity: 1,
      isPrimary: true,
      surfaceIndex: 0,
      preset,
      theme: DARK_THEME,
      doc: doc as unknown as Document,
      diagnostics,
    });
    const jellyMat = jellyManaged.material as THREE.MeshPhysicalMaterial;
    expect(jellyMat).toBeInstanceOf(THREE.MeshPhysicalMaterial);
    expect(jellyMat.transmission).toBeGreaterThan(0.55);
    expect(jellyMat.transmission).toBeLessThan(glassMat.transmission);
    expect(jellyMat.ior).toBeCloseTo(1.36, 2);
    expect(jellyMat.roughness).toBeGreaterThan(0.25);
    expect(jellyMat.clearcoat).toBeGreaterThan(0.35);
    expect(jellyMat.clearcoatRoughness).toBeLessThan(0.28);
    expect(jellyMat.customProgramCacheKey()).toBe("fastviz-pbr-jelly-0-d");

    // Verify onBeforeCompile shader hook transforms all expected Three.js include chunks cleanly
    const mockShader = {
      uniforms: {} as Record<string, { value: unknown }>,
      vertexShader: "#include <common>\nvoid main() {\n#include <begin_vertex>\n}",
      fragmentShader: "#include <common>\nvoid main() {\n#include <color_fragment>\n#include <transmission_fragment>\n#include <opaque_fragment>\n}",
    };
    jellyMat.onBeforeCompile(mockShader as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
    expect(mockShader.uniforms.uFvContours?.value).toBe(0);
    expect(mockShader.uniforms.uFvIsDark?.value).toBe(1);
    expect(mockShader.vertexShader).toContain("vFvHeight = aHeight;");
    expect(mockShader.fragmentShader).toContain("fvLinearColor = fvSrgbToLinear(vColor.rgb);");
    expect(mockShader.fragmentShader).toContain("getIBLVolumeRefraction");
    expect(mockShader.fragmentShader).toContain("fvBackSSS");

    glassManaged.dispose(diagnostics);
    jellyManaged.dispose(diagnostics);
    expect(diagnostics.snapshot().textures).toBe(0);
  });

  it("ensures sRGB shader uniforms, NoColorSpace clay MatCap, and implicit mesh WebGL/Canvas2D parity", () => {
    const diagnostics = new Diagnostics();
    const { doc } = createMockDom();
    const preset = getPlotStylePreset("fresh", LIGHT_THEME);

    // F1: sRGB uniform conversion preserves exact sRGB channel values (no linear gamma darkening)
    const accentVec = colorToSrgbVec3(THREE, "#64748b");
    expect(accentVec.x).toBeCloseTo(0x64 / 255, 2);
    expect(accentVec.y).toBeCloseTo(0x74 / 255, 2);
    expect(accentVec.z).toBeCloseTo(0x8b / 255, 2);

    // F2: clay MatCap texture stays in NoColorSpace to match raw sRGB shader output
    const clayMat = createSurfaceMaterial(THREE, {
      finish: "clay",
      contours: true,
      opacity: 1,
      isPrimary: true,
      surfaceIndex: 0,
      preset,
      theme: LIGHT_THEME,
      doc: doc as unknown as Document,
      diagnostics,
    });
    const matcapTex = (clayMat.material as THREE.ShaderMaterial).uniforms.uMatcap?.value as THREE.Texture;
    expect(matcapTex.colorSpace).toBe(THREE.NoColorSpace);
    clayMat.dispose(diagnostics);

    // Implicit mesh builds WebGL geometry with smooth normals + wireframe + empty border, and paints on Canvas 2D
    const compiled = parsePlot3D(
      "implicit: x^2 + y^2 + z^2 = 1\nx: [-1.5, 1.5]\ny: [-1.5, 1.5]\nzRange: [-1.5, 1.5]\nfinish: glass\ncontours: true\nfloorProjection: true\n",
      () => ({
        implicit: "x^2 + y^2 + z^2 = 1",
        x: [-1.5, 1.5],
        y: [-1.5, 1.5],
        zRange: [-1.5, 1.5],
        finish: "glass",
        contours: true,
        floorProjection: true,
      }),
    );
    const data = samplePlot3D(compiled, [], 20, compiled.spec.z);
    const mesh = data[0]!;
    expect(mesh.kind).toBe("mesh");
    const box = makeBoxTransform({ x: compiled.spec.x, y: compiled.spec.y, z: mesh.zRange });

    const meshGeo = buildSurfaceGeometry(THREE, mesh, box, mesh.zRange, "fresh", diagnostics);
    expect(meshGeo.getAttribute("normal")).toBeDefined();
    expect(meshGeo.getAttribute("aHeight")).toBeDefined();
    const wireGeo = buildSurfaceGridGeometry(THREE, mesh, box, true, diagnostics);
    expect(wireGeo.getAttribute("position").count).toBeGreaterThan(0);
    const noWireGeo = buildSurfaceGridGeometry(THREE, mesh, box, false, diagnostics);
    expect(noWireGeo.getAttribute("position").count).toBe(0);
    const borderGeo = buildSurfaceBorderGeometry(THREE, mesh, box, diagnostics);
    expect(borderGeo.getAttribute("position").count).toBe(0);

    disposeSurfaceGeometry(meshGeo, diagnostics);
    disposeSurfaceGeometry(wireGeo, diagnostics);
    disposeSurfaceGeometry(noWireGeo, diagnostics);
    disposeSurfaceGeometry(borderGeo, diagnostics);
    expect(diagnostics.snapshot().geometries).toBe(0);
    expect(diagnostics.snapshot().textures).toBe(0);

    for (const finish of PLOT3D_FINISHES) {
      const fake = makeFakeCanvasCtx();
      paintSurfaces(
        fake.ctx,
        640,
        400,
        data,
        mesh.zRange,
        { yaw: -45, pitch: 30, distance: 2.6 },
        LIGHT_THEME,
        "fresh",
        true,
        "fresh",
        {
          spec: compiled.spec,
          finish,
          contours: true,
          floorProjection: true,
        },
      );
      expect(fake.fillCalls).toBeGreaterThan(50);
    }
  });

  it("paints all finishes with contours and floorProjection in Canvas 2D static fallback", () => {
    const compiled = parsePlot3D("z: sin(x) * cos(y)", () => ({ z: "sin(x) * cos(y)" }));
    const data = samplePlot3D(compiled, [], 14, null);
    const zRange = data[0]!.zRange;

    for (const finish of PLOT3D_FINISHES) {
      for (const theme of [LIGHT_THEME, DARK_THEME]) {
        const fake = makeFakeCanvasCtx();
        paintSurfaces(
          fake.ctx,
          640,
          400,
          data,
          zRange,
          { yaw: -45, pitch: 30, distance: 2.6 },
          theme,
          "fresh",
          false,
          "fresh",
          {
            spec: compiled.spec,
            finish,
            contours: true,
            floorProjection: true,
          },
        );
        expect(fake.fillCalls).toBeGreaterThan(20);
        expect(fake.strokeCalls).toBeGreaterThan(20);
      }
    }
  });

  it("controls style, finish, contours, floorProjection, and wireframe via the Appearance popover", () => {
    const diagnostics = new Diagnostics();
    const { doc, host } = createMockDom();
    const docListeners = new Map<string, Set<EventListener>>();
    const extDoc = doc as unknown as Record<string, unknown> & {
      dispatchDocEvent: (event: { type: string; key?: string; target?: unknown }) => void;
    };
    extDoc.createElementNS = (_ns: string, tag: string) => doc.createElement(tag);
    extDoc.addEventListener = (type: string, fn: EventListener) => {
      const set = docListeners.get(type) ?? new Set();
      set.add(fn);
      docListeners.set(type, set);
    };
    extDoc.removeEventListener = (type: string, fn: EventListener) => {
      docListeners.get(type)?.delete(fn);
    };
    extDoc.dispatchDocEvent = (event) => {
      for (const fn of [...(docListeners.get(event.type) ?? [])]) {
        fn(event as unknown as Event);
      }
    };
    const toolbarEl = doc.createElement("div");
    const hostMock = host as unknown as MockElement;
    hostMock.append(toolbarEl);

    const changes: {
      styles: PlotStyle[];
      finishes: Plot3DFinish[];
      contours: boolean[];
      floorProjections: boolean[];
      wireframes: boolean[];
    } = {
      styles: [],
      finishes: [],
      contours: [],
      floorProjections: [],
      wireframes: [],
    };

    const handle = createToolbar(toolbarEl as unknown as HTMLDivElement, {
      kind: "plot3d",
      diagnostics,
      style: "fresh",
      finish: "standard",
      contours: false,
      floorProjection: false,
      wireframe: false,
      onStyleChange: (s) => changes.styles.push(s),
      onFinishChange: (f) => changes.finishes.push(f),
      onToggleContours: (v) => changes.contours.push(v),
      onToggleFloorProjection: (v) => changes.floorProjections.push(v),
      onToggleWireframe: (v) => changes.wireframes.push(v),
      onResetView: vi.fn(),
      onExportPng: vi.fn(),
      onSaveView: vi.fn(),
    });

    const trigger = hostMock.findAll((el: MockElement) => el.classList.contains("fastviz-appearance-trigger"))[0]!;
    const popover = hostMock.findAll((el: MockElement) => el.classList.contains("fastviz-appearance-popover"))[0]!;
    expect(popover.hidden).toBe(true);

    // Open popover
    trigger.dispatchEvent({ type: "click", stopPropagation: vi.fn() } as unknown as Event);
    expect(popover.hidden).toBe(false);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");

    // Select style & finish & toggles (popover stays open for live multi-click previewing)
    const oceanChip = popover.findAll((el: MockElement) => el.getAttribute("aria-label") === "配色：蔚蓝深海")[0]!;
    oceanChip.dispatchEvent({ type: "click" } as unknown as Event);
    expect(changes.styles).toEqual(["ocean"]);
    expect(popover.hidden).toBe(false);

    const glassChip = popover.findAll((el: MockElement) => el.getAttribute("aria-label") === "3D 质感：液态玻璃")[0]!;
    glassChip.dispatchEvent({ type: "click" } as unknown as Event);
    const jellyChip = popover.findAll((el: MockElement) => el.getAttribute("aria-label") === "3D 质感：凝脂果冻")[0]!;
    jellyChip.dispatchEvent({ type: "click" } as unknown as Event);
    expect(changes.finishes).toEqual(["glass", "jelly"]);

    const contoursChip = popover.findAll((el: MockElement) => el.getAttribute("aria-label") === "切换曲面等高线显示")[0]!;
    contoursChip.dispatchEvent({ type: "click" } as unknown as Event);
    expect(changes.contours).toEqual([true]);

    const floorChip = popover.findAll((el: MockElement) => el.getAttribute("aria-label") === "切换底部等高线投影显示")[0]!;
    floorChip.dispatchEvent({ type: "click" } as unknown as Event);
    expect(changes.floorProjections).toEqual([true]);

    const wireChip = popover.findAll((el: MockElement) => el.getAttribute("aria-label") === "切换曲面参数网格线显示")[0]!;
    wireChip.dispatchEvent({ type: "click" } as unknown as Event);
    expect(changes.wireframes).toEqual([true]);

    // Escape closes popover
    extDoc.dispatchDocEvent({ type: "keydown", key: "Escape" });
    expect(popover.hidden).toBe(true);
    expect(trigger.getAttribute("aria-expanded")).toBe("false");

    // Reopen and verify outside pointerdown closes popover
    trigger.dispatchEvent({ type: "click", stopPropagation: vi.fn() } as unknown as Event);
    expect(popover.hidden).toBe(false);
    extDoc.dispatchDocEvent({ type: "pointerdown", target: host });
    expect(popover.hidden).toBe(true);

    // Programmatic setters keep UI in sync
    handle.setFinish("clay");
    const clayChip = popover.findAll((el: MockElement) => el.getAttribute("aria-label") === "3D 质感：雕塑陶瓷")[0]!;
    expect(clayChip.getAttribute("aria-pressed")).toBe("true");

    handle();
    expect(diagnostics.snapshot().listeners).toBe(0);
  });

  it("S7.2a: calibrates sRGB/linear round-trip (<= 1/255) across all 7 colormaps, solid colors, and constant z-domains", () => {
    const stops = [0, 0.25, 0.5, 0.75, 1];
    const buf = new Float32Array(3);
    for (const cmap of COLORMAPS) {
      for (const t of stops) {
        sampleColormap(cmap, t, buf, 0);
        for (let ch = 0; ch < 3; ch += 1) {
          const srgb = buf[ch]!;
          expect(Number.isFinite(srgb)).toBe(true);
          const roundTrip = linearChannelToSrgb(srgbChannelToLinear(srgb));
          expect(Math.abs(roundTrip - srgb)).toBeLessThanOrEqual(1 / 255);
        }
      }
    }

    // Constant z-domain & NaN safety
    expect(normalizeZToT(2, { min: 2, max: 2 })).toBe(0.5);
    expect(normalizeZToT(Number.NaN, { min: -1, max: 1 })).toBe(0.5);
    expect(normalizeZToT(0, { min: -2, max: 2 })).toBeCloseTo(0.5, 6);
    expect(normalizeZToT(-2, { min: -2, max: 2 })).toBe(0);
    expect(normalizeZToT(2, { min: -2, max: 2 })).toBe(1);

    // Constant z surface builds geometry with valid aHeight=0.5 and zero NaNs
    const diag = new Diagnostics();
    const compiledConst = parsePlot3D("z: 2", () => ({ z: "2", resolution: 10 }));
    const constSurface = samplePlot3D(compiledConst, [], 10, null)[0]!;
    const box = makeBoxTransform({ x: constSurface.bounds.x, y: constSurface.bounds.y, z: { min: 2, max: 2 } });
    const geo = buildSurfaceGeometry(THREE, constSurface, box, { min: 2, max: 2 }, "viridis", diag);
    const heights = geo.getAttribute("aHeight").array as Float32Array;
    const colors = geo.getAttribute("color").array as Float32Array;
    sampleColormap("viridis", 0.5, buf, 0);
    for (let i = 0; i < heights.length; i += 1) {
      expect(heights[i]).toBe(0.5);
      expect(Math.abs(colors[i * 3]! - buf[0]!)).toBeLessThanOrEqual(1 / 255);
      expect(Math.abs(colors[i * 3 + 1]! - buf[1]!)).toBeLessThanOrEqual(1 / 255);
      expect(Math.abs(colors[i * 3 + 2]! - buf[2]!)).toBeLessThanOrEqual(1 / 255);
    }
    disposeSurfaceGeometry(geo, diag);
    expect(diag.snapshot().geometries).toBe(0);
  });

  it("S7.2b: shows 3D colorbar only when visible colormap surfaces exist, marks 0 accurately, and distinguishes gradient vs solid legend swatches", () => {
    const preset = getPlotStylePreset("fresh", LIGHT_THEME);

    // 1. Vector-only (no surfaces) -> colorbar hidden
    const vecOnly = parsePlot3D("vectors: ...", () => ({
      x: [-2, 2],
      y: [-2, 2],
      zRange: [-2, 2],
      vectors: [{ dx: 1, dy: 1, dz: 1 }],
    }));
    const vecState = resolvePlot3DColorbarState(vecOnly.spec, new Set(), { min: -2, max: 2 }, preset, "fresh", "en");
    expect(vecState.visible).toBe(false);

    // 2. All solid-colored surfaces -> colorbar hidden
    const allSolid = parsePlot3D("z: ...", () => ({
      z: [{ expr: "x", color: "#0284c7" }, { expr: "y", color: "#e11d48" }],
    }));
    const solidState = resolvePlot3DColorbarState(allSolid.spec, new Set(), { min: -5, max: 5 }, preset, "fresh", "en");
    expect(solidState.visible).toBe(false);
    const solidLegend = getPlot3DLegendDescriptors(allSolid.spec, new Set(), preset, "fresh");
    expect(solidLegend.map((d) => d.swatchKind)).toEqual(["solid", "solid"]);

    // 3. Mixed (surface 0 colormap, surface 1 solid): visible initially, disappears when surface 0 hidden, reappears on restore
    const mixed = parsePlot3D("z: [sin(x), y]", () => ({
      z: ["sin(x)", "y"],
    }));
    const mixedVisible = resolvePlot3DColorbarState(mixed.spec, new Set(), { min: -1, max: 3 }, preset, "fresh", "en");
    expect(mixedVisible.visible).toBe(true);
    expect(mixedVisible.zeroFraction).toBeCloseTo(0.25, 6); // 0 in [-1, 3] is at 25%
    expect(mixedVisible.ariaLabel).toContain("-1");
    expect(mixedVisible.ariaLabel).toContain("3");
    const mixedLegend = getPlot3DLegendDescriptors(mixed.spec, new Set(), preset, "fresh");
    expect(mixedLegend.map((d) => d.swatchKind)).toEqual(["gradient", "solid"]);
    expect(mixedLegend[0]!.swatchCss).toContain("linear-gradient(");

    // Hide surface 0 -> colorbar disappears
    const mixedHidden = resolvePlot3DColorbarState(mixed.spec, new Set([0]), { min: -1, max: 3 }, preset, "fresh", "en");
    expect(mixedHidden.visible).toBe(false);

    // Negative-only range -> zeroFraction is null
    const negOnly = resolvePlot3DColorbarState(mixed.spec, new Set(), { min: -5, max: -1 }, preset, "fresh", "zh");
    expect(negOnly.visible).toBe(true);
    expect(negOnly.zeroFraction).toBeNull();
    expect(negOnly.ariaLabel).toContain("Z 高度色标");
  });

  it("S7.3a: unifies surface aid layer decisions across all 6 finishes × 8 toggle combos and preserves explicit-off semantics across save/reload", () => {
    const preset = getPlotStylePreset("fresh", LIGHT_THEME);

    // Omitted fields preserve legacy decorative aids
    const legacyStandard = resolveSurfaceAidLayers({
      finish: "standard", isMesh: false, contourOpacity: preset.contourOpacity,
      contours: false, contoursExplicit: false, wireframe: false, wireframeExplicit: false, floorProjection: false,
    });
    expect(legacyStandard.showAmbientGrid).toBe(true);
    expect(legacyStandard.showWireframe).toBe(false);

    const legacyHolo = resolveSurfaceAidLayers({
      finish: "holo", isMesh: false, contourOpacity: preset.contourOpacity,
      contours: false, contoursExplicit: false, wireframe: false, wireframeExplicit: false, floorProjection: false,
    });
    expect(legacyHolo.showHoloDecorRings).toBe(true);
    expect(legacyHolo.showContours).toBe(false);

    // Explicit false disables decorative aids on standard & holo
    const explicitOffStandard = resolveSurfaceAidLayers({
      finish: "standard", isMesh: false, contourOpacity: preset.contourOpacity,
      contours: false, contoursExplicit: true, wireframe: false, wireframeExplicit: true, floorProjection: false,
    });
    expect(explicitOffStandard.showAmbientGrid).toBe(false);
    expect(explicitOffStandard.showWireframe).toBe(false);

    const explicitOffHolo = resolveSurfaceAidLayers({
      finish: "holo", isMesh: false, contourOpacity: preset.contourOpacity,
      contours: false, contoursExplicit: true, wireframe: false, wireframeExplicit: true, floorProjection: false,
    });
    expect(explicitOffHolo.showHoloDecorRings).toBe(false);
    expect(explicitOffHolo.showContours).toBe(false);

    // Exhaustive 6 finishes × 8 boolean toggle combinations when explicit
    for (const finish of PLOT3D_FINISHES) {
      for (const contours of [false, true]) {
        for (const wireframe of [false, true]) {
          for (const floorProjection of [false, true]) {
            const dec = resolveSurfaceAidLayers({
              finish, isMesh: false, contourOpacity: preset.contourOpacity,
              contours, contoursExplicit: true, wireframe, wireframeExplicit: true, floorProjection,
            });
            expect(dec.showContours).toBe(contours);
            expect(dec.showWireframe).toBe(wireframe);
            expect(dec.showFloorProjection).toBe(floorProjection);
            expect(dec.showAmbientGrid).toBe(false);
            expect(dec.showHoloDecorRings).toBe(false);
          }
        }
      }
    }

    // Per-surface wireframe: false overrides global wireframe: true and suppresses ambient grid
    const surfaceOverride = resolveSurfaceAidLayers({
      finish: "standard", isMesh: false, contourOpacity: preset.contourOpacity,
      contours: false, contoursExplicit: false, wireframe: true, wireframeExplicit: true,
      surfaceWireframe: false, floorProjection: false,
    });
    expect(surfaceOverride.showWireframe).toBe(false);
    expect(surfaceOverride.showAmbientGrid).toBe(false);

    // Round-trip save twice preserves explicit contours: false & wireframe: false
    const parsed1 = parsePlot3D("z: sin(x)\ncontours: false\nwireframe: false\nfinish: holo", () => ({
      z: "sin(x)", contours: false, wireframe: false, finish: "holo",
    }));
    expect(parsed1.spec.contoursExplicit).toBe(true);
    expect(parsed1.spec.wireframeExplicit).toBe(true);
    const saved1 = plot3dToYamlObject(parsed1.spec);
    expect(saved1.contours).toBe(false);
    expect(saved1.wireframe).toBe(false);
    const parsed2 = parsePlot3D("z: sin(x)\ncontours: false\nwireframe: false\nfinish: holo", () => saved1);
    const saved2 = plot3dToYamlObject(parsed2.spec);
    expect(saved2.contours).toBe(false);
    expect(saved2.wireframe).toBe(false);

    // Holo material receives uDecorRings = 0 when explicit false
    const { doc } = createMockDom();
    const diag = new Diagnostics();
    const holoMat = createSurfaceMaterial(THREE, {
      finish: "holo", contours: false, holoDecorRings: false,
      opacity: 1, isPrimary: true, surfaceIndex: 0, preset, theme: DARK_THEME,
      doc: doc as unknown as Document, diagnostics: diag,
    });
    expect((holoMat.material as THREE.ShaderMaterial).uniforms.uDecorRings?.value).toBe(0);
    holoMat.dispose(diag);
  });

  it("S7.3b: standard finish uses one unified shader & identical lighting across contours off/on toggles without leaking resources", () => {
    const { doc } = createMockDom();
    const diag = new Diagnostics();
    const preset = getPlotStylePreset("fresh", LIGHT_THEME);

    const offManaged = createSurfaceMaterial(THREE, {
      finish: "standard", contours: false, opacity: 1, isPrimary: true, surfaceIndex: 0,
      preset, theme: LIGHT_THEME, doc: doc as unknown as Document, diagnostics: diag,
    });
    const onManaged = createSurfaceMaterial(THREE, {
      finish: "standard", contours: true, opacity: 1, isPrimary: true, surfaceIndex: 0,
      preset, theme: LIGHT_THEME, doc: doc as unknown as Document, diagnostics: diag,
    });
    const offMat = offManaged.material as THREE.ShaderMaterial;
    const onMat = onManaged.material as THREE.ShaderMaterial;
    expect(offMat).toBeInstanceOf(THREE.ShaderMaterial);
    expect(onMat).toBeInstanceOf(THREE.ShaderMaterial);
    expect(offMat.fragmentShader).toBe(onMat.fragmentShader);
    expect(offMat.vertexShader).toBe(onMat.vertexShader);
    expect(offMat.uniforms.uContours?.value).toBe(0);
    expect(onMat.uniforms.uContours?.value).toBe(1);
    expect(offMat.uniforms.uShininess?.value).toBe(onMat.uniforms.uShininess?.value);

    // Repeated toggle cycle disposes cleanly with zero leaked textures
    for (let i = 0; i < 6; i += 1) {
      const m = createSurfaceMaterial(THREE, {
        finish: "standard", contours: i % 2 === 0, opacity: 1, isPrimary: true, surfaceIndex: 0,
        preset, theme: DARK_THEME, doc: doc as unknown as Document, diagnostics: diag,
      });
      m.dispose(diag);
    }
    offManaged.dispose(diag);
    onManaged.dispose(diag);
    expect(diag.snapshot().textures).toBe(0);
  });

  it("S7.3c: shares 12-division interior contour levels (major k=3,6,9 at x=-3,0,3 on z=x in [-6,6]) across surface and floor, with zero ink on flat planes", () => {
    expect(DATA_CONTOUR_DIVISIONS).toBe(12);
    const levels = computeDataContourLevels({ min: -6, max: 6 });
    expect(levels).toHaveLength(11);
    expect(levels.map((l) => l.k)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    const majors = levels.filter((l) => l.major);
    expect(majors.map((l) => l.k)).toEqual([3, 6, 9]);
    expect(majors.map((l) => l.z)).toEqual([-3, 0, 3]);
    // Constant plane produces zero contour levels (no ink blotches)
    expect(computeDataContourLevels({ min: 2, max: 2 })).toEqual([]);

    // Floor projection shaders use the same 12-division contour mask (not legacy 10)
    const preset = getPlotStylePreset("fresh", LIGHT_THEME);
    const floorMat = createFloorProjectionMaterial(THREE, preset, LIGHT_THEME, "standard");
    const floorFrag = (floorMat.material as THREE.ShaderMaterial).fragmentShader;
    expect(floorFrag).toMatch(/computeContourMask\(vHeight,\s*12\.0\)/);
    expect(floorFrag).not.toMatch(/computeContourMask\(vHeight,\s*10\.0\)/);
    floorMat.dispose();
  });

  it("S7.3d: unifies floor projection eligibility across flat, mesh, secondary-solid, all-hidden, and restored surfaces + toolbar disabled reason", () => {
    const preset = getPlotStylePreset("fresh", LIGHT_THEME);

    // 1. Flat constant plane -> flat-surface
    const flatCompiled = parsePlot3D("z: 2", () => ({ z: "2", resolution: 10 }));
    const flatData = samplePlot3D(flatCompiled, [], 10, null);
    const flatState = evaluatePlot3DFloorProjectionState(flatCompiled.spec, flatData, new Set(), { min: 1, max: 3 }, preset);
    expect(flatState.available).toBe(false);
    expect(flatState.reason).toBe("flat-surface");

    // 2. Implicit mesh with triangles -> now eligible! Empty/degenerate mesh -> mesh-only
    const meshCompiled = parsePlot3D("implicit: x^2+y^2+z^2=1", () => ({
      implicit: "x^2+y^2+z^2=1", x: [-1.5, 1.5], y: [-1.5, 1.5], zRange: [-1.5, 1.5], resolution: 14,
    }));
    const meshData = samplePlot3D(meshCompiled, [], 14, meshCompiled.spec.z);
    const meshState = evaluatePlot3DFloorProjectionState(meshCompiled.spec, meshData, new Set(), { min: -1.5, max: 1.5 }, preset);
    expect(meshState.available).toBe(true);
    expect(meshState.reason).toBe("ok");
    expect(meshState.eligibleIndices).toEqual([0]);

    const emptyMeshState = evaluatePlot3DFloorProjectionState(
      meshCompiled.spec,
      [{ kind: "mesh", bounds: { z: { min: -1, max: 1 } }, indices: new Uint32Array(0) }],
      new Set(),
      { min: -1.5, max: 1.5 },
      preset,
    );
    expect(emptyMeshState.available).toBe(false);
    expect(emptyMeshState.reason).toBe("mesh-only");

    // 2b. Verify contour slicing & WebGL contour geometry + clean diagnostics disposal
    const sphereSurface = meshData[0]!;
    const sphereBox = makeBoxTransform({
      x: { min: -1.5, max: 1.5 },
      y: { min: -1.5, max: 1.5 },
      z: { min: -1.5, max: 1.5 },
    });
    const normPos = new Float32Array(sphereSurface.valid.length * 3);
    for (let v = 0; v < sphereSurface.valid.length; v += 1) {
      if (sphereSurface.valid[v] !== 1) continue;
      const o = v * 3;
      sphereBox.apply(sphereSurface.positions[o]!, sphereSurface.positions[o + 1]!, sphereSurface.positions[o + 2]!, normPos, o);
    }
    const segs = extractMeshFloorContourSegments(
      normPos,
      sphereSurface.valid,
      sphereSurface.indices!,
      sphereSurface.positions,
      { min: -1.5, max: 1.5 },
    );
    expect(segs.length).toBeGreaterThan(0);

    const flatSegs = extractMeshFloorContourSegments(
      normPos,
      sphereSurface.valid,
      sphereSurface.indices!,
      sphereSurface.positions,
      { min: 1, max: 1 },
    );
    expect(flatSegs).toHaveLength(0);

    const contourDiag = new Diagnostics();
    const contourGeo = buildMeshFloorContourGeometry(THREE, sphereSurface, sphereBox, { min: -1.5, max: 1.5 }, "viridis", contourDiag);
    expect(contourGeo.getAttribute("position")?.count).toBe(segs.length * 2);
    expect(contourDiag.snapshot().geometries).toBe(1);
    disposeSurfaceGeometry(contourGeo, contourDiag);
    expect(contourDiag.snapshot().geometries).toBe(0);

    // 2c. Mesh floor projection material omits noisy shader contours
    const meshFloorMat = createFloorProjectionMaterial(THREE, preset, LIGHT_THEME, "glass", true);
    expect((meshFloorMat.material as THREE.ShaderMaterial).fragmentShader).not.toMatch(/computeContourMask/);
    meshFloorMat.dispose();

    // 3. Mixed surfaces: hiding surface 0 leaves only secondary solid surface -> secondary-solid-only; hiding both -> all-hidden; restoring 0 -> ok
    const mixedCompiled = parsePlot3D("z: [sin(x)*cos(y), x*0.2]", () => ({
      z: ["sin(x)*cos(y)", "x*0.2"], resolution: 12,
    }));
    const mixedData = samplePlot3D(mixedCompiled, [], 12, null);
    const mixedZ = { min: -1.25, max: 1.25 };
    expect(evaluatePlot3DFloorProjectionState(mixedCompiled.spec, mixedData, new Set([0]), mixedZ, preset)).toEqual({
      available: false, reason: "secondary-solid-only", eligibleIndices: [],
    });
    expect(evaluatePlot3DFloorProjectionState(mixedCompiled.spec, mixedData, new Set([0, 1]), mixedZ, preset)).toEqual({
      available: false, reason: "all-hidden", eligibleIndices: [],
    });
    const restored = evaluatePlot3DFloorProjectionState(mixedCompiled.spec, mixedData, new Set(), mixedZ, preset);
    expect(restored.available).toBe(true);
    expect(restored.reason).toBe("ok");
    expect(restored.eligibleIndices).toEqual([0]);

    // 4. Toolbar disables floorProjection toggle with explanation without losing user preference
    const { doc, host } = createMockDom();
    const diag = new Diagnostics();
    const toolbarEl = doc.createElement("div");
    (host as unknown as MockElement).append(toolbarEl);
    const handle = createToolbar(toolbarEl as unknown as HTMLDivElement, {
      kind: "plot3d",
      diagnostics: diag,
      floorProjection: true,
      onToggleFloorProjection: vi.fn(),
    });
    handle.setFloorProjectionAvailability?.(false, "Surface height is nearly constant");
    const floorBtn = (host as unknown as MockElement).findAll(
      (el: MockElement) => el.getAttribute("aria-label") === "切换底部等高线投影显示",
    )[0]!;
    expect(floorBtn.getAttribute("aria-disabled")).toBe("true");
    expect(floorBtn.getAttribute("aria-pressed")).toBe("true");
    expect(floorBtn.title).toContain("Surface height is nearly constant");
    handle.setFloorProjectionAvailability?.(true);
    expect(floorBtn.getAttribute("aria-disabled")).toBe("false");
    expect(floorBtn.getAttribute("aria-pressed")).toBe("true");
    handle();
  });

  it("S7.3e (optional, not enabled): preserves legacy multi-surface opacity [0.25, 0.9] and per-surface override precedence", () => {
    const preset = getPlotStylePreset("fresh", LIGHT_THEME);
    const compiled = parsePlot3D("z: [x, y]\nopacity: 0.25", () => ({ z: ["x", "y"], opacity: 0.25 }));
    expect(resolveSurfaceAppearance(compiled.spec, 0, preset).opacity).toBeCloseTo(0.25, 6);
    expect(resolveSurfaceAppearance(compiled.spec, 1, preset).opacity).toBeCloseTo(0.9, 6);
    const explicitSecond = parsePlot3D("z: [x, {z: y, opacity: 0.4}]\nopacity: 0.25", () => ({
      z: ["x", { z: "y", opacity: 0.4 }], opacity: 0.25,
    }));
    expect(resolveSurfaceAppearance(explicitSecond.spec, 1, preset).opacity).toBeCloseTo(0.4, 6);
  });

  it("S7.4a/b/c: sizes point sprites without clipping (2/5/12/18) with label-invariant center, thick line widths (0.5/2/6), and proper depth occlusion", () => {
    // S7.4a: sizes 2, 5, 12, 18 never clip halo or stroke, and circle center stays anchored regardless of label length
    for (const size of [2, 5, 12, 18]) {
      const bare = computePoint3DSpriteMetrics(size, 0, 0);
      const shortEn = computePoint3DSpriteMetrics(size, 16, 18);
      const longZh = computePoint3DSpriteMetrics(size, 140, 18);
      for (const m of [bare, shortEn, longZh]) {
        expect(m.centerX).toBeGreaterThanOrEqual(m.radiusCss + m.haloCss + m.strokeCss);
        expect(m.centerY).toBeGreaterThanOrEqual(m.radiusCss + m.haloCss + m.strokeCss);
        expect(m.cssHeight).toBeGreaterThanOrEqual(2 * (m.radiusCss + m.haloCss + m.strokeCss));
        // Anchor maps directly to exact circle center regardless of label width
        expect(m.anchorX * m.cssWidth).toBeCloseTo(m.centerX, 6);
      }
      expect(bare.centerX).toBe(shortEn.centerX);
      expect(shortEn.centerX).toBe(longZh.centerX);
      expect(longZh.cssWidth).toBeGreaterThan(shortEn.cssWidth);
    }

    // S7.4b: thick line materials store monotonic CSS line widths (0.5, 2, 6), update resolution, and enable depthTest/depthWrite
    const widths = [0.5, 2, 6];
    const mats = widths.map((w) => createThickLineMaterial(THREE, "#e11d48", w));
    expect(mats.map((m) => m.uniforms.uLineWidth?.value)).toEqual([0.5, 2, 6]);
    for (const m of mats) {
      expect(m.depthTest).toBe(true);
      expect(m.depthWrite).toBe(true);
      setThickLineResolution(m, 800, 420);
      const res = m.uniforms.uResolution?.value as THREE.Vector2;
      expect(res.x).toBe(800);
      expect(res.y).toBe(420);
      m.dispose();
    }

    // S7.4c: opaque vs translucent surface depthWrite policy
    const { doc } = createMockDom();
    const diag = new Diagnostics();
    const preset = getPlotStylePreset("fresh", LIGHT_THEME);
    const opaqueStd = createSurfaceMaterial(THREE, {
      finish: "standard", contours: false, opacity: 1, isPrimary: true, surfaceIndex: 0,
      preset, theme: LIGHT_THEME, doc: doc as unknown as Document, diagnostics: diag,
    });
    const translucentStd = createSurfaceMaterial(THREE, {
      finish: "standard", contours: false, opacity: 0.55, isPrimary: true, surfaceIndex: 0,
      preset, theme: LIGHT_THEME, doc: doc as unknown as Document, diagnostics: diag,
    });
    expect(opaqueStd.material.depthWrite).toBe(true);
    expect(translucentStd.material.depthWrite).toBe(false);
    expect(translucentStd.material.transparent).toBe(true);
    opaqueStd.dispose(diag);
    translucentStd.dispose(diag);
  });
});
