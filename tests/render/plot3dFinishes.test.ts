import * as THREE from "three";
import { describe, expect, it, vi } from "vitest";
import { parsePlot3D } from "../../src/core/config/plot3dConfig";
import { plot3dToYamlObject } from "../../src/core/config/serialize";
import { makeBoxTransform } from "../../src/core/math";
import { Diagnostics } from "../../src/core/runtime/diagnostics";
import { samplePlot3D } from "../../src/core/runtime/plotModel";
import { PLOT3D_FINISHES, type Plot3DFinish, type PlotStyle, type ThemeInfo } from "../../src/core/types";
import { paintSurfaces } from "../../src/render/software/surfacePainter";
import { getPlotStylePreset } from "../../src/render/styles";
import {
  colorToSrgbVec3,
  createFloorProjectionMaterial,
  createSurfaceMaterial,
  isPhysicalTransmissiveFinish,
} from "../../src/render/three/materials3d";
import { createStageBackdropTexture } from "../../src/render/three/studioEnv";
import {
  buildFloorProjectionGeometry,
  buildSurfaceBorderGeometry,
  buildSurfaceGeometry,
  buildSurfaceGridGeometry,
  disposeSurfaceGeometry,
} from "../../src/render/three/surfaceGeometry";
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
    expect(glassMat.roughness).toBeLessThan(0.06);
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
    expect(jellyMat.transmission).toBeGreaterThan(0.85);
    expect(jellyMat.ior).toBeCloseTo(1.36, 2);
    expect(jellyMat.roughness).toBeGreaterThan(0.18);
    expect(jellyMat.clearcoat).toBe(1);
    expect(jellyMat.clearcoatRoughness).toBeLessThan(0.06);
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
    expect(mockShader.fragmentShader).toContain("fvLinearColor = pow(clamp(vColor.rgb");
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
});
