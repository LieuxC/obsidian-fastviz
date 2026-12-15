import { describe, expect, it } from "vitest";
import { parsePlot3D } from "../../src/core/config/plot3dConfig";
import { samplePlot3DExtras } from "../../src/core/runtime/plotModel";
import type { ThemeInfo } from "../../src/core/types";
import { paintSurfaces } from "../../src/render/software/surfacePainter";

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
});
