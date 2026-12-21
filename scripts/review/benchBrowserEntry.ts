import { parsePlot3D } from "../../src/core/config/plot3dConfig";
import { parsePlot2D } from "../../src/core/config/plot2dConfig";
import { computeStablePlot3DZRange, resolvePlot3DBounds, samplePlot3D, samplePlot3DExtras } from "../../src/core/runtime/plotModel";
import { paintSurfaces } from "../../src/render/software/surfacePainter";
import { parseDsSpec } from "../../src/templates/ds/parser";
import { simulateFsm } from "../../src/templates/ds/fsmSimulator";
import type { Plot3DSpec, ThemeInfo } from "../../src/core/types";
import type { FsmDsSpec as DsFsmSpec } from "../../src/templates/ds/schema";
import { Diagnostics } from "../../src/core/runtime/diagnostics";
import { InstanceCache } from "../../obsidian/instanceCache";

const LIGHT_THEME: ThemeInfo = {
  mode: "light",
  backgroundColor: "#ffffff",
  surfaceColor: "#f8fafc",
  textColor: "#1e293b",
  mutedTextColor: "#64748b",
  accentColor: "#0284c7",
  borderColor: "#e2e8f0",
};

const DARK_THEME: ThemeInfo = {
  mode: "dark",
  backgroundColor: "#141923",
  surfaceColor: "#18202c",
  textColor: "#e2e8f0",
  mutedTextColor: "#94a3b8",
  accentColor: "#38bdf8",
  borderColor: "#334155",
};

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx]!;
}

interface Static3DCase {
  id: string;
  specObj: Record<string, unknown>;
  resolution: number;
}

const STATIC_3D_CASES: Static3DCase[] = [
  {
    id: "single-sin-cos-80",
    specObj: { z: "sin(x)*cos(y)", x: [-3, 3], y: [-3, 3], resolution: 80 },
    resolution: 80,
  },
  {
    id: "single-sin-cos-200",
    specObj: { z: "sin(x)*cos(y)", x: [-3, 3], y: [-3, 3], resolution: 200 },
    resolution: 200,
  },
  {
    id: "four-surfaces-80",
    specObj: {
      z: ["sin(x)*cos(y)", "cos(x)*sin(y)", "sin(x+y)", "cos(x-y)"],
      x: [-3, 3],
      y: [-3, 3],
      resolution: 80,
    },
    resolution: 80,
  },
  {
    id: "implicit-sphere-48",
    specObj: {
      implicit: { expr: "x^2+y^2+z^2=9", resolution: 48 },
      x: [-4, 4],
      y: [-4, 4],
      zRange: [-4, 4],
      resolution: 48,
    },
    resolution: 48,
  },
];

function runStatic3DWorkloads() {
  const width = 800;
  const height = 420;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  document.body.appendChild(canvas);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (ctx === null) throw new Error("Failed to acquire 2D context");

  const results: Record<string, unknown> = {};
  const warmup = 2;
  const runs = 11;

  for (const c of STATIC_3D_CASES) {
    const compiled = parsePlot3D("x: [-3, 3]\ny: [-3, 3]\n", () => c.specObj);
    const spec: Plot3DSpec = compiled.spec;
    const rangeSamples: number[] = [];
    const sampleSamples: number[] = [];
    const drawSamples: number[] = [];
    const readbackSamples: number[] = [];

    for (let iter = 0; iter < warmup + runs; iter += 1) {
      const t0 = performance.now();
      const baseZ = computeStablePlot3DZRange(compiled);
      const t1 = performance.now();
      const data = samplePlot3D(compiled, [], c.resolution, baseZ);
      const extras = samplePlot3DExtras(compiled, []);
      const t2 = performance.now();
      const zRange = resolvePlot3DBounds(spec, data, extras.curves, extras.points, extras.vectors, baseZ).z;
      paintSurfaces(
        ctx,
        width,
        height,
        data,
        zRange,
        spec.view,
        LIGHT_THEME,
        "viridis",
        spec.wireframe,
        "academic",
        {
          spec,
          hiddenSurfaces: new Set<number>(),
          curvesData: extras.curves,
          pointsData: extras.points,
          vectorsData: extras.vectors,
          finish: "standard",
          contours: false,
          floorProjection: false,
        },
      );
      const t3 = performance.now();
      const px = ctx.getImageData(Math.floor(width / 2), Math.floor(height / 2), 1, 1).data;
      const t4 = performance.now();
      void px[0];

      if (iter >= warmup) {
        rangeSamples.push(Number((t1 - t0).toFixed(3)));
        sampleSamples.push(Number((t2 - t1).toFixed(3)));
        drawSamples.push(Number((t3 - t2).toFixed(3)));
        readbackSamples.push(Number((t4 - t3).toFixed(3)));
      }
    }

    results[c.id] = {
      width,
      height,
      dpr: window.devicePixelRatio,
      warmup,
      runs,
      rangeMs: { median: Number(median(rangeSamples).toFixed(3)), raw: rangeSamples },
      sampleMs: { median: Number(median(sampleSamples).toFixed(3)), raw: sampleSamples },
      drawMs: { median: Number(median(drawSamples).toFixed(3)), raw: drawSamples },
      readback1pxMs: { median: Number(median(readbackSamples).toFixed(3)), raw: readbackSamples },
    };
  }

  canvas.remove();
  return results;
}

function runLongNoteBrowserBenchmark(blockCounts: number[] = [1, 10, 30], rounds = 3) {
  const out: Record<string, unknown> = {};

  for (const count of blockCounts) {
    const coldFirstMs: number[] = [];
    const warmFirstMs: number[] = [];
    const scrollRoundTripMs: number[] = [];
    const themeToggleMs: number[] = [];
    const interactionSamples: number[] = [];
    let longTasksOver50ms = 0;

    for (let r = 0; r < rounds; r += 1) {
      const diag = new Diagnostics({ enabled: true });
      const cache = new InstanceCache<{ kind: string; data: unknown }>({
        ttlMs: 100,
        maxEntries: 50,
        onEvict: () => undefined,
        diagnostics: diag,
      });

      const host = document.createElement("div");
      host.style.width = "760px";
      host.style.height = "600px";
      host.style.overflowY = "auto";
      document.body.appendChild(host);

      const specs = Array.from({ length: count }, (_, idx) => {
        const mod = idx % 5;
        if (mod === 0) return { kind: "plot3d", key: "dup-3d", obj: { z: "a * sin(x) * cos(y)", params: { a: [0.5, 2, 1] }, resolution: 36 } };
        if (mod === 1) return { kind: "plot3d", key: `imp-3d-${idx}`, obj: { implicit: { expr: "x^2+y^2+z^2=4", resolution: 20 }, x: [-3, 3], y: [-3, 3], zRange: [-3, 3] } };
        if (mod === 2) return { kind: "plot2d", key: `imp-2d-${idx}`, obj: { implicit: { expr: "sin(3*x)+cos(3*y)=0", resolution: 60 }, x: [-5, 5], yRange: [-5, 5] } };
        if (mod === 3) return { kind: "fsm", key: `fsm-${idx}`, input: "a".repeat(128) };
        return { kind: "plot3d", key: `slow-3d-${idx}`, obj: { z: "sin(x+y)*cos(x-y)", resolution: 40 } };
      });

      const mountPass = (isWarm: boolean): number => {
        const tStart = performance.now();
        host.replaceChildren();
        const canvas = document.createElement("canvas");
        canvas.width = 440;
        canvas.height = 240;
        const ctx = canvas.getContext("2d");

        for (let i = 0; i < specs.length; i += 1) {
          const item = specs[i]!;
          const card = document.createElement("div");
          card.style.height = "340px";
          host.appendChild(card);

          const cached = isWarm ? cache.take(`${item.key}::${i}`) : null;
          if (cached !== null) {
            diag.inc("cacheHits");
            continue;
          }
          if (item.kind === "plot3d") {
            const compiled = parsePlot3D("x: [-3, 3]\ny: [-3, 3]\n", () => item.obj as Record<string, unknown>);
            const baseZ = computeStablePlot3DZRange(compiled);
            const data = samplePlot3D(compiled, compiled.spec.params.map((p) => p.value), compiled.spec.resolution, baseZ);
            if (i < 2 && ctx !== null) {
              paintSurfaces(ctx, 440, 240, data, baseZ ?? { min: -1, max: 1 }, compiled.spec.view, LIGHT_THEME, "viridis", false, "academic", { spec: compiled.spec });
            }
            cache.put(`${item.key}::${i}`, { kind: "plot3d", data });
          } else if (item.kind === "plot2d") {
            const compiled = parsePlot2D("x: [-5, 5]\ny: [-5, 5]\n", () => item.obj as Record<string, unknown>);
            cache.put(`${item.key}::${i}`, { kind: "plot2d", data: compiled });
          } else {
            const parsed = parseDsSpec({
              directive: "fsm",
              rawSource: "start: a\naccept: a\na -> a : a",
              bodySource: "start: a\naccept: a\na -> a : a",
              parsedYaml: null,
              io: {} as never,
            });
            const sim = simulateFsm(parsed as DsFsmSpec, item.input ?? "a".repeat(64));
            cache.put(`${item.key}::${i}`, { kind: "fsm", data: sim });
          }
        }
        const elapsed = performance.now() - tStart;
        if (elapsed > 50) longTasksOver50ms += 1;
        return Number(elapsed.toFixed(3));
      };

      coldFirstMs.push(mountPass(false));
      // Warm cache pass
      warmFirstMs.push(mountPass(true));

      // Scroll to bottom and back
      const tScroll0 = performance.now();
      host.scrollTop = host.scrollHeight;
      void host.getBoundingClientRect();
      host.scrollTop = 0;
      void host.getBoundingClientRect();
      scrollRoundTripMs.push(Number((performance.now() - tScroll0).toFixed(3)));

      // Interactive drag samples (>= 40 per round × 3 rounds = 120 samples >= 100)
      const interactiveCompiled = parsePlot3D("x: [-3, 3]\ny: [-3, 3]\n", () => ({ z: "a * sin(x) * cos(y)", params: { a: [0.5, 2, 1] }, resolution: 36 }));
      const interactiveBaseZ = computeStablePlot3DZRange(interactiveCompiled);
      const dragCanvas = document.createElement("canvas");
      dragCanvas.width = 440;
      dragCanvas.height = 240;
      const dragCtx = dragCanvas.getContext("2d");
      for (let s = 0; s < 40; s += 1) {
        const aVal = 0.5 + (s / 39) * 1.5;
        const ts0 = performance.now();
        const data = samplePlot3D(interactiveCompiled, [aVal], 24, interactiveBaseZ);
        if (dragCtx !== null) {
          paintSurfaces(dragCtx, 440, 240, data, interactiveBaseZ ?? { min: -2, max: 2 }, interactiveCompiled.spec.view, LIGHT_THEME, "viridis", false, "academic", { spec: interactiveCompiled.spec });
        }
        const dt = performance.now() - ts0;
        if (dt > 50) longTasksOver50ms += 1;
        interactionSamples.push(Number(dt.toFixed(3)));
      }

      // Theme toggle
      const tTheme0 = performance.now();
      const baseData = samplePlot3D(interactiveCompiled, [1], 36, interactiveBaseZ);
      if (dragCtx !== null) {
        paintSurfaces(dragCtx, 440, 240, baseData, interactiveBaseZ ?? { min: -2, max: 2 }, interactiveCompiled.spec.view, DARK_THEME, "viridis", false, "academic", { spec: interactiveCompiled.spec });
      }
      themeToggleMs.push(Number((performance.now() - tTheme0).toFixed(3)));

      cache.dispose();
      host.remove();
      if (r === rounds - 1) {
        out[`blocks_${count}`] = {
          blockCount: count,
          rounds,
          coldMountMs: { median: Number(median(coldFirstMs).toFixed(3)), raw: coldFirstMs },
          warmCacheMountMs: { median: Number(median(warmFirstMs).toFixed(3)), raw: warmFirstMs },
          scrollRoundTripMs: { median: Number(median(scrollRoundTripMs).toFixed(3)), raw: scrollRoundTripMs },
          themeToggleMs: { median: Number(median(themeToggleMs).toFixed(3)), raw: themeToggleMs },
          interactionSamplesCount: interactionSamples.length,
          interactionLatencyMs: {
            p50: Number(percentile(interactionSamples, 50).toFixed(3)),
            p95: Number(percentile(interactionSamples, 95).toFixed(3)),
          },
          longTasksOver50ms,
          afterDisposeCounters: diag.snapshot(),
          peaks: diag.peaksSnapshot(),
        };
      }
    }
  }
  return out;
}

(window as unknown as Record<string, unknown>).__fastvizBench = {
  runStatic3DWorkloads,
  runLongNoteBrowserBenchmark,
};
