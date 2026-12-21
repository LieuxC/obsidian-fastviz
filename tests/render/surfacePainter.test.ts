import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { parsePlot3D } from "../../src/core/config/plot3dConfig";
import { computePlot3DFraming, DEFAULT_VIEW_3D } from "../../src/core/math";
import { Diagnostics } from "../../src/core/runtime/diagnostics";
import { samplePlot3D, samplePlot3DExtras } from "../../src/core/runtime/plotModel";
import {
  adaptivePrimitivesToTriangleIndices,
  collectAdaptiveGridPrimitives,
  collectValidGridTriangles,
} from "../../src/core/sampling/surface";
import type { ThemeInfo } from "../../src/core/types";
import {
  AXIS3D_TICK_FONT_PX,
  AXIS3D_TITLE_FONT_PX,
  buildAxis3DLabelSpecs,
  layoutAxisLabels3D,
  makeProjector,
} from "../../src/render/software/softwareAxes";
import { paintSurfaces } from "../../src/render/software/surfacePainter";
import { createAxes3D } from "../../src/render/three/axes3d";
import { createMockDom } from "../sandbox/domStub";

interface RecordedDraw {
  lineDashCalls: number[][];
  strokes: Array<{ style: string; lineWidth: number }>;
  fills: Array<{ style: string }>;
  texts: Array<{ text: string; kind: "fill" | "stroke" }>;
  moves: Array<[number, number]>;
  lines: Array<[number, number]>;
}

function createMockCtx(): { ctx: CanvasRenderingContext2D; recorded: RecordedDraw } {
  const recorded: RecordedDraw = {
    lineDashCalls: [],
    strokes: [],
    fills: [],
    texts: [],
    moves: [],
    lines: [],
  };
  const canvas = {
    width: 0,
    height: 0,
    ownerDocument: { defaultView: { devicePixelRatio: 1 } },
  };
  const state = {
    strokeStyle: "#000000",
    fillStyle: "#000000",
    lineWidth: 1,
    globalAlpha: 1,
  };
  const ctx = {
    canvas,
    get strokeStyle() {
      return state.strokeStyle;
    },
    set strokeStyle(v: string) {
      state.strokeStyle = v;
    },
    get fillStyle() {
      return state.fillStyle;
    },
    set fillStyle(v: string) {
      state.fillStyle = v;
    },
    get lineWidth() {
      return state.lineWidth;
    },
    set lineWidth(v: number) {
      state.lineWidth = v;
    },
    get globalAlpha() {
      return state.globalAlpha;
    },
    set globalAlpha(v: number) {
      state.globalAlpha = v;
    },
    lineCap: "butt",
    lineJoin: "miter",
    font: "",
    textAlign: "left",
    textBaseline: "alphabetic",
    setTransform: () => {},
    clearRect: () => {},
    save: () => {},
    restore: () => {},
    beginPath: () => {},
    closePath: () => {},
    moveTo: (x: number, y: number) => {
      recorded.moves.push([x, y]);
    },
    lineTo: (x: number, y: number) => {
      recorded.lines.push([x, y]);
    },
    arc: () => {},
    setLineDash: (segments: number[]) => {
      recorded.lineDashCalls.push([...segments]);
    },
    stroke: () => {
      recorded.strokes.push({ style: state.strokeStyle, lineWidth: state.lineWidth });
    },
    fill: () => {
      recorded.fills.push({ style: state.fillStyle });
    },
    fillText: (text: string) => {
      recorded.texts.push({ text, kind: "fill" });
    },
    strokeText: (text: string) => {
      recorded.texts.push({ text, kind: "stroke" });
    },
  } as unknown as CanvasRenderingContext2D;

  return { ctx, recorded };
}

const LIGHT_THEME: ThemeInfo = {
  mode: "light",
  textColor: "#1e293b",
  mutedColor: "#64748b",
  gridColor: "#e2e8f0",
  accentColor: "#0ea5e9",
  backgroundColor: "#ffffff",
  fontFamily: "sans-serif",
};

describe("Canvas 2D surfacePainter vector rendering", () => {
  it("projects and draws 3D vector shafts, arrowheads, dashed styles, and labels on surface-less scenes", () => {
    const compiled = parsePlot3D("vectors: ...", () => ({
      x: [0, 10],
      y: [0, 10],
      zRange: [0, 10],
      vectors: [
        { x: 1, y: 1, z: 1, dx: 5, dy: 4, dz: 6, color: "rose", width: 3, dashed: true, label: "F" },
        { x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 0, label: "zero" },
      ],
    }));

    const extras = samplePlot3DExtras(compiled, []);
    const { ctx, recorded } = createMockCtx();

    paintSurfaces(
      ctx,
      640,
      420,
      [],
      { min: 0, max: 10 },
      { yaw: -45, pitch: 30, distance: 2.6 },
      LIGHT_THEME,
      "fresh",
      false,
      "fresh",
      {
        spec: compiled.spec,
        curvesData: extras.curves,
        pointsData: extras.points,
        vectorsData: extras.vectors,
      },
    );

    // Axis ticks should cover [0, 10] from spec.x / spec.y, not fallback [-1, 1]
    const tickTexts = recorded.texts.filter((t) => t.kind === "fill").map((t) => t.text);
    expect(tickTexts).toContain("10");
    expect(tickTexts).toContain("F");
    expect(tickTexts).not.toContain("zero");

    // Dashed line style & custom vector stroke color/width
    expect(recorded.lineDashCalls.some((dash) => dash.length === 2 && dash[0] === 5)).toBe(true);
    expect(recorded.strokes.some((s) => s.style === "#f43f5e" && s.lineWidth === 3)).toBe(true);
    expect(recorded.fills.some((f) => f.style === "#f43f5e")).toBe(true);
    expect(recorded.texts.some((t) => t.text === "F" && t.kind === "stroke")).toBe(true);
  });

  it("S3.1: 3D 静态投影轴在 [0, 1e-6] 范围输出共享指数且无重复假零刻度", () => {
    const compiled = parsePlot3D("z: x", () => ({
      z: "x",
      x: [0, 1e-6],
      y: [0, 1e-6],
      zRange: [0, 1e-6],
    }));
    const { ctx, recorded } = createMockCtx();

    paintSurfaces(
      ctx,
      640,
      420,
      [],
      { min: 0, max: 1e-6 },
      { yaw: -45, pitch: 30, distance: 2.6 },
      LIGHT_THEME,
      "fresh",
      false,
      "fresh",
      { spec: compiled.spec },
    );

    const texts = recorded.texts.filter((t) => t.kind === "fill").map((t) => t.text);
    expect(texts).toContain("x (×1e-6)");
    expect(texts).toContain("y (×1e-6)");
    expect(texts).toContain("z (×1e-6)");
    expect(texts).not.toContain("0.000001");
  });

  it("S4.3a: preserves real column-41 gap on z=sqrt((x-0.125)^2-0.0025) and handles interior/boundary/all-valid/all-invalid/remainder masks", () => {
    const compiled = parsePlot3D("z: sqrt((x-0.125)^2-0.0025)", () => ({
      z: "sqrt((x-0.125)^2-0.0025)",
      x: [-5, 5],
      y: [-5, 5],
      zRange: [0, 5.2],
      resolution: 80,
    }));
    const surface = samplePlot3D(compiled, [], 80, { min: 0, max: 5.2 })[0]!;
    expect(surface.nu).toBe(81);
    expect(surface.nv).toBe(81);

    // Verify 81x81 grid columns 40, 41, 42 validity = 1, 0, 1 on every row
    for (let j = 0; j < surface.nv; j += 1) {
      expect(surface.valid[j * surface.nu + 40]).toBe(1);
      expect(surface.valid[j * surface.nu + 41]).toBe(0);
      expect(surface.valid[j * surface.nu + 42]).toBe(1);
    }

    // Check adaptive static primitives for both stride=2 (main painter) and stride=3 (floor/non-divisible)
    for (const stride of [2, 3]) {
      const prims = collectAdaptiveGridPrimitives(surface.valid, surface.nu, surface.nv, stride);
      const triIndices = adaptivePrimitivesToTriangleIndices(prims);
      expect(triIndices.length).toBeGreaterThan(0);

      let hasLeftSide = false;
      let hasRightSide = false;
      for (let t = 0; t + 2 < triIndices.length; t += 3) {
        const i0 = triIndices[t]!;
        const i1 = triIndices[t + 1]!;
        const i2 = triIndices[t + 2]!;
        expect(surface.valid[i0]).toBe(1);
        expect(surface.valid[i1]).toBe(1);
        expect(surface.valid[i2]).toBe(1);
        const cols = [i0 % surface.nu, i1 % surface.nu, i2 % surface.nu];
        const minC = Math.min(...cols);
        const maxC = Math.max(...cols);
        // Zero triangles may touch or bridge across column 41
        expect(cols.includes(41)).toBe(false);
        expect(minC < 41 && maxC > 41).toBe(false);
        if (maxC <= 40) hasLeftSide = true;
        if (minC >= 42) hasRightSide = true;
      }
      expect(hasLeftSide).toBe(true);
      expect(hasRightSide).toBe(true);
    }

    // 1. All-valid grid simplifies cleanly (including non-divisible remainder)
    const allValid = new Uint8Array(7 * 8).fill(1);
    const av = collectAdaptiveGridPrimitives(allValid, 7, 8, 3); // cols: 0-3, 3-6 (2); rows: 0-3, 3-6, 6-7 (3)
    expect(av.quads).toHaveLength(6);
    expect(av.triangles).toHaveLength(0);
    // Verify last remainder row & col are covered
    expect(av.quads.some((q) => q.d === 7 * 7 + 6)).toBe(true);

    // 2. All-invalid grid emits zero primitives
    const allInvalid = new Uint8Array(7 * 8);
    const ai = collectAdaptiveGridPrimitives(allInvalid, 7, 8, 2);
    expect(ai.quads).toHaveLength(0);
    expect(ai.triangles).toHaveLength(0);

    // 3. Interior hole at (2, 2) on 7x7 grid with stride 2: zero primitives touch vertex (2, 2)
    const interior = new Uint8Array(7 * 7).fill(1);
    const holeIdx = 2 * 7 + 2;
    interior[holeIdx] = 0;
    const ih = collectAdaptiveGridPrimitives(interior, 7, 7, 2);
    const ihTris = adaptivePrimitivesToTriangleIndices(ih);
    expect(ihTris.length).toBeGreaterThan(0);
    for (let k = 0; k < ihTris.length; k += 1) {
      expect(ihTris[k]).not.toBe(holeIdx);
      expect(interior[ihTris[k]!]).toBe(1);
    }

    // 4. Boundary hole at top-right corner (6, 6) on 7x7 grid with non-divisible stride 3
    const boundary = new Uint8Array(7 * 7).fill(1);
    const cornerIdx = 6 * 7 + 6;
    boundary[cornerIdx] = 0;
    const bh = collectAdaptiveGridPrimitives(boundary, 7, 7, 3);
    const bhTris = adaptivePrimitivesToTriangleIndices(bh);
    expect(bhTris.length).toBeGreaterThan(0);
    for (let k = 0; k < bhTris.length; k += 1) {
      expect(bhTris[k]).not.toBe(cornerIdx);
      expect(boundary[bhTris[k]!]).toBe(1);
    }

    // 5. Fine-grid helper agrees with WebGL triangle mask
    const fine = collectValidGridTriangles(surface.valid, surface.nu, surface.nv);
    expect(fine.length).toBeGreaterThan(0);
    for (let t = 0; t + 2 < fine.length; t += 3) {
      const cols = [fine[t]! % 81, fine[t + 1]! % 81, fine[t + 2]! % 81];
      expect(cols.includes(41)).toBe(false);
      expect(Math.min(...cols) < 41 && Math.max(...cols) > 41).toBe(false);
    }
  });

  it("S7.1b: lays out 12–13.5px screen-sized 3D axis labels without clipping, with priority avoidance & hysteresis across pitches/rotations", () => {
    expect(AXIS3D_TICK_FONT_PX).toBeGreaterThanOrEqual(12);
    expect(AXIS3D_TICK_FONT_PX).toBeLessThanOrEqual(13);
    expect(AXIS3D_TITLE_FONT_PX).toBeGreaterThanOrEqual(13);
    expect(AXIS3D_TITLE_FONT_PX).toBeLessThanOrEqual(14);

    const bounds = {
      x: { min: -3, max: 3 },
      y: { min: -3, max: 3 },
      z: { min: -1.25, max: 1.25 },
    };
    const { labels } = buildAxis3DLabelSpecs(bounds);

    // Default 448x270 viewport: all titles visible and inside bounds without edge clipping
    const framing = computePlot3DFraming(DEFAULT_VIEW_3D, 448, 270);
    const proj = makeProjector(framing.cameraPosition, 448, 270, framing.target);
    const placedDefault = layoutAxisLabels3D(labels, proj, 448, 270);
    const titles = placedDefault.filter((l) => l.isTitle);
    expect(titles).toHaveLength(3);
    for (const t of titles) {
      expect(t.visible).toBe(true);
      expect(t.x - t.width / 2).toBeGreaterThanOrEqual(2);
      expect(t.x + t.width / 2).toBeLessThanOrEqual(446);
      expect(t.y - t.height / 2).toBeGreaterThanOrEqual(2);
      expect(t.y + t.height / 2).toBeLessThanOrEqual(268);
    }

    // Check pitches 0, ±45, ±89 and a full 360° yaw sweep for stable side hysteresis (no rapid chatter)
    const prevSides = new Map<string, 1 | -1>();
    for (const pitch of [-89, -45, 0, 45, 89]) {
      const f = computePlot3DFraming({ yaw: -45, pitch, distance: 3.4 }, 448, 270, { autoFrame: false });
      const p = makeProjector(f.cameraPosition, 448, 270, f.target);
      const res = layoutAxisLabels3D(labels, p, 448, 270, { prevSides });
      expect(res.filter((l) => l.isTitle && l.visible)).toHaveLength(3);
    }

    const flipsByLabel = new Map<string, number>();
    const sweepPrev = new Map<string, 1 | -1>();
    const lastSides = new Map<string, 1 | -1>();
    const prevFlippedStep = new Map<string, number>();
    let chatterFlips = 0;
    for (let step = 0; step < 24; step += 1) {
      const deg = step * 15;
      const f = computePlot3DFraming({ yaw: deg, pitch: 28, distance: 3.4 }, 448, 270, { autoFrame: false });
      const p = makeProjector(f.cameraPosition, 448, 270, f.target);
      const res = layoutAxisLabels3D(labels, p, 448, 270, { prevSides: sweepPrev });
      for (const item of res) {
        if (!item.visible) continue;
        const prev = lastSides.get(item.id);
        if (prev !== undefined && prev !== item.side) {
          flipsByLabel.set(item.id, (flipsByLabel.get(item.id) ?? 0) + 1);
          if (prevFlippedStep.get(item.id) === step - 1) chatterFlips += 1;
          prevFlippedStep.set(item.id, step);
        }
        lastSides.set(item.id, item.side);
      }
    }
    const maxFlipsPerLabel = Math.max(0, ...flipsByLabel.values());
    expect(maxFlipsPerLabel).toBeLessThanOrEqual(4);
    expect(chatterFlips).toBeLessThanOrEqual(1);

    // Verify WebGL Axes3D creates screen-sized DPR-aware sprites and disposes cleanly
    const { doc } = createMockDom();
    const diag = new Diagnostics();
    const origCreateEl = (globalThis as Record<string, unknown>).createEl;
    (globalThis as Record<string, unknown>).createEl = (tag: string) => {
      const el = doc.createElement(tag) as unknown as Record<string, unknown>;
      if (tag === "canvas") {
        el.getContext = () => ({
          font: "",
          fillStyle: "",
          textAlign: "",
          textBaseline: "",
          setTransform: () => {},
          measureText: (txt: string) => ({ width: txt.length * 7 }),
          fillText: () => {},
        });
      }
      return el;
    };
    try {
      const axes = createAxes3D(THREE, bounds, LIGHT_THEME, doc as unknown as Document, diag, 2);
      axes.syncLayout(framing.cameraPosition, framing.target, 448, 270, 35, 2);
      expect(diag.snapshot().textures).toBeGreaterThan(0);
      axes.dispose();
      expect(diag.snapshot().textures).toBe(0);
      expect(diag.snapshot().geometries).toBe(0);
    } finally {
      (globalThis as Record<string, unknown>).createEl = origCreateEl;
    }
  });
});
