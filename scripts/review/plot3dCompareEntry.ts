/**
 * S0.2b 3D dual-backend comparison entry (bundled by esbuild for scripts/review-plot3d.mjs).
 *
 * Against the SAME sampled Plot3D data:
 *   - Left column: Canvas 2D static backend (`paintSurfaces`)
 *   - Right column: WebGL backend (`Plot3DScene` + `THREE.WebGLRenderer`) using `plot3dView.ts` camera & lighting
 *
 * Never falls back to Canvas 2D in the WebGL column if WebGL fails or is disabled.
 * Also supports mounting a full host-shell 3D card (`mountPlot3DFullCard`) with HUD, toolbar, and colorbar.
 */
import yaml from "js-yaml";
import * as THREE from "three";
import { setActiveLocale } from "../../src/core/i18n";
import { parsePlot3D } from "../../src/core/config/plot3dConfig";
import { computePlot3DFraming, DEFAULT_FOV_3D } from "../../src/core/math";
import { ContextPool } from "../../src/core/runtime/contextPool";
import { Diagnostics } from "../../src/core/runtime/diagnostics";
import { FrameScheduler } from "../../src/core/runtime/frameScheduler";
import {
  computeStablePlot3DZRange,
  resolvePlot3DBounds,
  resolvePlot3DColormap,
  resolvePlot3DFinish,
  resolvePlot3DStyle,
  samplePlot3D,
  samplePlot3DExtras,
  type Plot3DModel,
} from "../../src/core/runtime/plotModel";
import { VisibilityManager } from "../../src/core/runtime/visibility";
import type { Plot3DFinish, PlotStyle, ThemeInfo, ThemeSource } from "../../src/core/types";
import type { Services } from "../../src/main";
import { paintSurfaces } from "../../src/render/software/surfacePainter";
import { readThemeInfo } from "../../src/render/theme";
import { Plot3DHud } from "../../src/render/three/plot3dHud";
import { Plot3DScene } from "../../src/render/three/plot3dScene";
import { ResourceBag } from "../../src/core/runtime/resourceBag";
import { createPlotContainer } from "../../src/render/ui/container";
import { createToolbar } from "../../src/render/ui/toolbar";
import type { FastVizSettings } from "../../src/settings";

const BOX_RADIUS = Math.sqrt(1 + 1 + 0.49);
const FINISH_ORDER: readonly Plot3DFinish[] = ["standard", "glass", "jelly", "clay", "editorial", "holo"];
const SVG_NS = "http://www.w3.org/2000/svg";

// ── Minimal Obsidian DOM helpers (matching host shell) ───────────────────────
type DomOpts = {
  cls?: string | string[];
  text?: string;
  attr?: Record<string, string | number | boolean | null | undefined>;
  title?: string;
  type?: string;
  value?: string;
  prepend?: boolean;
  parent?: Node;
};

function normalizeCls(cls?: string | string[]): string[] {
  if (!cls) return [];
  const parts = Array.isArray(cls) ? cls : cls.split(/\s+/);
  return parts.map((s) => s.trim()).filter(Boolean);
}

function applyDomOpts(el: Element, o?: DomOpts | string, isSvg = false): void {
  if (!o) return;
  if (typeof o === "string") {
    const classes = normalizeCls(o);
    if (classes.length > 0) {
      if (isSvg) el.setAttribute("class", classes.join(" "));
      else el.classList.add(...classes);
    }
    return;
  }
  if (o.cls !== undefined) {
    const classes = normalizeCls(o.cls);
    if (classes.length > 0) {
      if (isSvg) el.setAttribute("class", classes.join(" "));
      else el.classList.add(...classes);
    }
  }
  if (o.text !== undefined) el.textContent = o.text;
  if (o.title !== undefined && el instanceof HTMLElement) el.title = o.title;
  if (o.type !== undefined && "type" in el) (el as HTMLInputElement).type = o.type;
  if (o.value !== undefined && "value" in el) (el as HTMLInputElement).value = o.value;
  if (o.attr !== undefined) {
    for (const [k, v] of Object.entries(o.attr)) {
      if (v === null || v === undefined || v === false) continue;
      el.setAttribute(k, v === true ? "" : String(v));
    }
  }
}

function installObsidianDomHelpers(): void {
  const g = globalThis as unknown as Record<string, unknown>;
  const proto = Element.prototype as unknown as Record<string, unknown>;
  if (typeof proto.setCssProps !== "function") {
    proto.setCssProps = function (this: HTMLElement | SVGElement, props: Record<string, string>) {
      for (const [k, v] of Object.entries(props)) this.style.setProperty(k, v);
    };
  }
  if (typeof proto.empty !== "function") proto.empty = function (this: Element) { this.replaceChildren(); };
  if (typeof proto.addClass !== "function") {
    proto.addClass = function (this: Element, ...classes: string[]) {
      for (const c of classes) {
        const parts = normalizeCls(c);
        if (parts.length > 0) this.classList.add(...parts);
      }
    };
  }
  if (typeof proto.removeClass !== "function") {
    proto.removeClass = function (this: Element, ...classes: string[]) {
      for (const c of classes) {
        const parts = normalizeCls(c);
        if (parts.length > 0) this.classList.remove(...parts);
      }
    };
  }
  if (typeof proto.toggleClass !== "function") {
    proto.toggleClass = function (this: Element, cls: string, force?: boolean) { this.classList.toggle(cls, force); };
  }
  const createElFn = function (this: Element | null, tag: string, o?: DomOpts | string, cb?: (el: Element) => void) {
    const el = document.createElement(tag);
    applyDomOpts(el, o, false);
    const parent = (typeof o === "object" && o?.parent) ? o.parent : this;
    if (parent && parent instanceof Node) {
      if (typeof o === "object" && o?.prepend && "prepend" in parent) (parent as Element).prepend(el);
      else parent.appendChild(el);
    }
    cb?.(el);
    return el;
  };
  const createSvgFn = function (this: Element | null, tag: string, o?: DomOpts | string, cb?: (el: SVGElement) => void) {
    const el = document.createElementNS(SVG_NS, tag);
    applyDomOpts(el, o, true);
    const parent = (typeof o === "object" && o?.parent) ? o.parent : this;
    if (parent && parent instanceof Node) {
      if (typeof o === "object" && o?.prepend && "prepend" in parent) (parent as Element).prepend(el);
      else parent.appendChild(el);
    }
    cb?.(el);
    return el;
  };
  proto.createEl = createElFn;
  proto.createDiv = function (this: Element, o?: DomOpts | string, cb?: (el: Element) => void) { return createElFn.call(this, "div", o, cb); };
  proto.createSpan = function (this: Element, o?: DomOpts | string, cb?: (el: Element) => void) { return createElFn.call(this, "span", o, cb); };
  proto.createSvg = createSvgFn;
  g.createEl = (tag: string, o?: DomOpts | string, cb?: (el: Element) => void) => createElFn.call(null, tag, o, cb);
  g.createDiv = (o?: DomOpts | string, cb?: (el: Element) => void) => createElFn.call(null, "div", o, cb);
  g.createSpan = (o?: DomOpts | string, cb?: (el: Element) => void) => createElFn.call(null, "span", o, cb);
  g.createSvg = (tag: string, o?: DomOpts | string, cb?: (el: SVGElement) => void) => createSvgFn.call(null, tag, o, cb);
}

// ── Pixel metrics helpers ────────────────────────────────────────────────────
function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.trim().replace(/^#/, "");
  if (clean.length === 6) {
    return [
      Number.parseInt(clean.slice(0, 2), 16) || 0,
      Number.parseInt(clean.slice(2, 4), 16) || 0,
      Number.parseInt(clean.slice(4, 6), 16) || 0,
    ];
  }
  return [255, 255, 255];
}

interface PixelStats {
  totalPixels: number;
  nonBackgroundPixels: number;
  nonBackgroundRatio: number;
  bounds: { minX: number; minY: number; maxX: number; maxY: number; width: number; height: number } | null;
}

function analyzeRgbaPixels(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  bgHex: string,
  flipY = false,
): PixelStats {
  const [bgR, bgG, bgB] = parseHexRgb(bgHex);
  // Also sample top-left corner pixel as actual rendered backdrop (studio backdrop may have subtle gradient)
  const cornerIdx = flipY ? ((height - 1) * width) * 4 : 0;
  const cR = rgba[cornerIdx] ?? bgR;
  const cG = rgba[cornerIdx + 1] ?? bgG;
  const cB = rgba[cornerIdx + 2] ?? bgB;

  let nonBg = 0;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y += 1) {
    const srcY = flipY ? (height - 1 - y) : y;
    for (let x = 0; x < width; x += 1) {
      const idx = (srcY * width + x) * 4;
      const r = rgba[idx]!;
      const g = rgba[idx + 1]!;
      const b = rgba[idx + 2]!;
      const a = rgba[idx + 3]!;
      if (a < 8) continue;
      const distBg = Math.max(Math.abs(r - bgR), Math.abs(g - bgG), Math.abs(b - bgB));
      const distCorner = Math.max(Math.abs(r - cR), Math.abs(g - cG), Math.abs(b - cB));
      if (distBg > 12 && distCorner > 12) {
        nonBg += 1;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }

  const totalPixels = width * height;
  return {
    totalPixels,
    nonBackgroundPixels: nonBg,
    nonBackgroundRatio: totalPixels > 0 ? Number((nonBg / totalPixels).toFixed(4)) : 0,
    bounds: nonBg > 0
      ? { minX, minY, maxX, maxY, width: maxX - minX + 1, height: maxY - minY + 1 }
      : null,
  };
}

function makeBaselineSource(finish: Plot3DFinish, overrides?: { source?: string }): string {
  if (overrides?.source) return overrides.source;
  return [
    `finish: ${finish}`,
    `z: "sin(x)*cos(y)"`,
    `x: [-3, 3]`,
    `y: [-3, 3]`,
    `zRange: [-1.25, 1.25]`,
    `view: {yaw: -45, pitch: 30, distance: 2.6}`,
    `style: fresh`,
    `height: 270`,
    `resolution: 80`,
    `contours: false`,
    `wireframe: false`,
    `floorProjection: false`,
  ].join("\n");
}

function buildSampledModel(finish: Plot3DFinish, sourceOverride?: string): {
  model: Plot3DModel;
  ranges: { x: { min: number; max: number }; y: { min: number; max: number }; z: { min: number; max: number } };
} {
  const source = makeBaselineSource(finish, { source: sourceOverride });
  const compiled = parsePlot3D(source, (t) => yaml.load(t));
  const spec = compiled.spec;
  const paramValues = spec.params.map((p) => p.value);
  const baseZRange = computeStablePlot3DZRange(compiled, paramValues, spec.resolution);
  const data = samplePlot3D(compiled, paramValues, spec.resolution, baseZRange);
  const extras = samplePlot3DExtras(compiled, paramValues);

  const model: Plot3DModel = {
    kind: "plot3d",
    key: `s0-2b-${finish}`,
    sourceHash: `s0-2b-${finish}`,
    compiled,
    paramValues,
    view: { ...spec.view },
    wireframe: spec.wireframe,
    styleOverride: null,
    finishOverride: finish,
    contours: spec.contours,
    floorProjection: spec.floorProjection,
    hiddenSurfaces: new Set<number>(),
    baseZRange,
    data,
    curvesData: extras.curves,
    pointsData: extras.points,
    vectorsData: extras.vectors,
    dataResolution: spec.resolution,
    liveSnapshot: null,
  };
  const ranges = resolvePlot3DBounds(
    spec,
    model.data,
    model.curvesData,
    model.pointsData,
    model.vectorsData,
    model.baseZRange,
  );
  return { model, ranges };
}

export interface CellResult {
  finish: Plot3DFinish;
  theme: "light" | "dark";
  backend: "canvas2d" | "webgl";
  status: "ok" | "unavailable";
  rendererInfo: string;
  shaderErrors: string[];
  glError: number | null;
  camera: {
    yaw: number;
    pitch: number;
    distance: number;
    fov: number;
    position: [number, number, number];
    target: [number, number, number];
  };
  widthCss: number;
  heightCss: number;
  dpr: number;
  pixelStats: PixelStats | null;
  error?: string;
}

function renderCanvas2DCell(
  model: Plot3DModel,
  ranges: { x: { min: number; max: number }; y: { min: number; max: number }; z: { min: number; max: number } },
  theme: ThemeInfo,
  widthCss: number,
  heightCss: number,
  dpr: number,
): { result: CellResult; dataUrl: string } {
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(widthCss * dpr);
  canvas.height = Math.round(heightCss * dpr);
  canvas.style.width = `${widthCss}px`;
  canvas.style.height = `${heightCss}px`;

  const framing = computePlot3DFraming(model.view, widthCss, heightCss, {
    fovDeg: DEFAULT_FOV_3D,
    radius: BOX_RADIUS,
    autoFrame: model.autoFrame,
  });
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return {
      dataUrl: "",
      result: {
        finish: resolvePlot3DFinish(model, "standard"),
        theme: theme.mode,
        backend: "canvas2d",
        status: "unavailable",
        rendererInfo: "canvas2d-unavailable",
        shaderErrors: [],
        glError: null,
        camera: {
          yaw: framing.view.yaw,
          pitch: framing.view.pitch,
          distance: framing.view.distance,
          fov: DEFAULT_FOV_3D,
          position: framing.cameraPosition,
          target: framing.target,
        },
        widthCss,
        heightCss,
        dpr,
        pixelStats: null,
        error: "Canvas 2D context unavailable",
      },
    };
  }

  const activeStyle = resolvePlot3DStyle(model, "fresh");
  const activeFinish = resolvePlot3DFinish(model, "standard");
  const activeColormap = resolvePlot3DColormap(model, "fresh");

  // Paint with device scale factor handled cleanly
  paintSurfaces(
    ctx,
    widthCss,
    heightCss,
    model.data,
    ranges.z,
    model.view,
    theme,
    activeColormap,
    model.wireframe,
    activeStyle,
    {
      spec: model.compiled.spec,
      hiddenSurfaces: model.hiddenSurfaces,
      curvesData: model.curvesData,
      pointsData: model.pointsData,
      vectorsData: model.vectorsData,
      finish: activeFinish,
      contours: model.contours,
      floorProjection: model.floorProjection,
    },
  );

  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const pixelStats = analyzeRgbaPixels(imgData.data, canvas.width, canvas.height, theme.backgroundColor, false);
  const dataUrl = canvas.toDataURL("image/png");

  return {
    dataUrl,
    result: {
      finish: activeFinish,
      theme: theme.mode,
      backend: "canvas2d",
      status: "ok",
      rendererInfo: "HTMLCanvasElement 2D (paintSurfaces)",
      shaderErrors: [],
      glError: null,
      camera: {
        yaw: framing.view.yaw,
        pitch: framing.view.pitch,
        distance: framing.view.distance,
        fov: DEFAULT_FOV_3D,
        position: framing.cameraPosition.map((v) => Number(v.toFixed(6))) as [number, number, number],
        target: framing.target.map((v) => Number(v.toFixed(6))) as [number, number, number],
      },
      widthCss,
      heightCss,
      dpr,
      pixelStats,
    },
  };
}

function renderWebGLCell(
  model: Plot3DModel,
  ranges: { x: { min: number; max: number }; y: { min: number; max: number }; z: { min: number; max: number } },
  theme: ThemeInfo,
  widthCss: number,
  heightCss: number,
  dpr: number,
  forceDisableWebGL: boolean,
): { result: CellResult; dataUrl: string | null } {
  const activeStyle = resolvePlot3DStyle(model, "fresh");
  const activeFinish = resolvePlot3DFinish(model, "standard");
  const activeColormap = resolvePlot3DColormap(model, "fresh");
  const framing = computePlot3DFraming(model.view, widthCss, heightCss, {
    fovDeg: DEFAULT_FOV_3D,
    radius: BOX_RADIUS,
    autoFrame: model.autoFrame,
  });
  const camPos = framing.cameraPosition;
  const baseCamera = {
    yaw: framing.view.yaw,
    pitch: framing.view.pitch,
    distance: framing.view.distance,
    fov: DEFAULT_FOV_3D,
    position: camPos.map((v) => Number(v.toFixed(6))) as [number, number, number],
    target: framing.target.map((v) => Number(v.toFixed(6))) as [number, number, number],
  };

  if (forceDisableWebGL) {
    return {
      dataUrl: null,
      result: {
        finish: activeFinish,
        theme: theme.mode,
        backend: "webgl",
        status: "unavailable",
        rendererInfo: "disabled-by-flag",
        shaderErrors: [],
        glError: null,
        camera: baseCamera,
        widthCss,
        heightCss,
        dpr,
        pixelStats: null,
        error: "WebGL intentionally disabled via --disable-webgl (honest unavailable, no Canvas fallback)",
      },
    };
  }

  const canvas = document.createElement("canvas");
  const diagnostics = new Diagnostics();
  const shaderErrors: string[] = [];
  let renderer: THREE.WebGLRenderer | null = null;
  let sceneManager: Plot3DScene | null = null;
  let gl: WebGLRenderingContext | WebGL2RenderingContext | null = null;

  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
    });
    gl = renderer.getContext();
    if (!gl) {
      throw new Error("WebGLRenderingContext returned null");
    }

    // Intercept shader compilation & program linking errors
    const origCompile = gl.compileShader.bind(gl);
    gl.compileShader = (shader: WebGLShader) => {
      origCompile(shader);
      if (!gl!.getShaderParameter(shader, gl!.COMPILE_STATUS)) {
        shaderErrors.push(gl!.getShaderInfoLog(shader) || "Unknown shader compile error");
      }
    };
    const origLink = gl.linkProgram.bind(gl);
    gl.linkProgram = (program: WebGLProgram) => {
      origLink(program);
      if (!gl!.getProgramParameter(program, gl!.LINK_STATUS)) {
        shaderErrors.push(gl!.getProgramInfoLog(program) || "Unknown program link error");
      }
    };

    const debugExt = gl.getExtension("WEBGL_debug_renderer_info");
    const rendererInfo = debugExt
      ? `${gl.getParameter(debugExt.UNMASKED_RENDERER_WEBGL)} (${gl.getParameter(gl.VERSION)})`
      : `${gl.getParameter(gl.RENDERER)} (${gl.getParameter(gl.VERSION)})`;

    // Exact setup from src/render/three/plot3dView.ts:386-411
    renderer.setPixelRatio(dpr);
    renderer.setSize(widthCss, heightCss, false);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(DEFAULT_FOV_3D, widthCss / heightCss, 0.01, 100);
    camera.up.set(0, 0, 1);
    camera.position.fromArray(camPos);
    camera.lookAt(framing.target[0], framing.target[1], framing.target[2]);

    scene.add(new THREE.HemisphereLight(0xffffff, 0x334155, 0.94));
    const keyLight = new THREE.DirectionalLight(0xffffff, 0.64);
    keyLight.position.set(0.55, 0.95, 1.15);
    const fillLight = new THREE.DirectionalLight(0xe0f2fe, 0.24);
    fillLight.position.set(-0.8, -0.6, 0.4);
    camera.add(keyLight);
    camera.add(fillLight);
    scene.add(camera);

    sceneManager = new Plot3DScene({
      THREE: THREE as unknown as ConstructorParameters<typeof Plot3DScene>[0]["THREE"],
      renderer: renderer as unknown as ConstructorParameters<typeof Plot3DScene>[0]["renderer"],
      scene: scene as unknown as ConstructorParameters<typeof Plot3DScene>[0]["scene"],
      doc: document,
      model,
      diagnostics,
      ranges,
      getTheme: () => theme,
      getStyle: () => activeStyle,
      getFinish: () => activeFinish,
      getColormap: () => activeColormap,
      getZRange: () => ranges.z,
    });

    sceneManager.syncAxesLayout(
      [camera.position.x, camera.position.y, camera.position.z],
      [framing.target[0], framing.target[1], framing.target[2]],
      widthCss,
      heightCss,
      camera.fov,
    );
    renderer.render(scene, camera);

    const glError = gl.getError();
    const w = canvas.width;
    const h = canvas.height;
    const pixels = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    const pixelStats = analyzeRgbaPixels(pixels, w, h, theme.backgroundColor, true);
    const dataUrl = canvas.toDataURL("image/png");

    return {
      dataUrl,
      result: {
        finish: activeFinish,
        theme: theme.mode,
        backend: "webgl",
        status: "ok",
        rendererInfo,
        shaderErrors,
        glError,
        camera: {
          yaw: framing.view.yaw,
          pitch: framing.view.pitch,
          distance: framing.view.distance,
          fov: DEFAULT_FOV_3D,
          position: [
            Number(camera.position.x.toFixed(6)),
            Number(camera.position.y.toFixed(6)),
            Number(camera.position.z.toFixed(6)),
          ],
          target: framing.target.map((v) => Number(v.toFixed(6))) as [number, number, number],
        },
        widthCss,
        heightCss,
        dpr,
        pixelStats,
      },
    };
  } catch (err) {
    return {
      dataUrl: null,
      result: {
        finish: activeFinish,
        theme: theme.mode,
        backend: "webgl",
        status: "unavailable",
        rendererInfo: "webgl-failed",
        shaderErrors,
        glError: gl ? gl.getError() : null,
        camera: baseCamera,
        widthCss,
        heightCss,
        dpr,
        pixelStats: null,
        error: err instanceof Error ? err.message : String(err),
      },
    };
  } finally {
    try {
      sceneManager?.dispose();
    } catch {
      // ignore
    }
    try {
      renderer?.dispose();
    } catch {
      // ignore
    }
    try {
      gl?.getExtension("WEBGL_lose_context")?.loseContext();
    } catch {
      // ignore
    }
  }
}

async function runPlot3DCompare(opts: {
  theme: "light" | "dark";
  finishes: Plot3DFinish[];
  widthCss: number;
  heightCss: number;
  dpr: number;
  disableWebGL: boolean;
  sourceOverride?: string;
}) {
  document.body.classList.remove("theme-light", "theme-dark");
  document.body.classList.add(opts.theme === "dark" ? "theme-dark" : "theme-light");
  setActiveLocale("en");
  const theme = readThemeInfo(document);

  const root = document.getElementById("compare-root");
  if (!root) throw new Error("Missing #compare-root");
  root.replaceChildren();

  const grid = document.createElement("div");
  grid.className = "fv-compare-grid";
  grid.style.display = "grid";
  grid.style.gridTemplateColumns = `88px ${opts.widthCss}px ${opts.widthCss}px`;
  grid.style.gap = "8px";
  grid.style.alignItems = "center";
  grid.style.padding = "12px";
  grid.style.background = theme.backgroundColor;
  grid.style.color = theme.textColor;

  // Column header row
  const h0 = document.createElement("div");
  h0.textContent = `Theme: ${opts.theme}`;
  h0.style.fontSize = "12px";
  h0.style.fontWeight = "600";
  const h1 = document.createElement("div");
  h1.textContent = `Canvas 2D Static (paintSurfaces) ${opts.widthCss}×${opts.heightCss}`;
  h1.style.fontSize = "12px";
  h1.style.fontWeight = "600";
  const h2 = document.createElement("div");
  h2.textContent = `WebGL (Plot3DScene) ${opts.widthCss}×${opts.heightCss}`;
  h2.style.fontSize = "12px";
  h2.style.fontWeight = "600";
  grid.append(h0, h1, h2);

  const cells: CellResult[] = [];

  for (const finish of opts.finishes) {
    const { model, ranges } = buildSampledModel(finish, opts.sourceOverride);
    const label = document.createElement("div");
    label.textContent = finish;
    label.style.fontSize = "13px";
    label.style.fontWeight = "600";

    const c2d = renderCanvas2DCell(model, ranges, theme, opts.widthCss, opts.heightCss, opts.dpr);
    const wgl = renderWebGLCell(model, ranges, theme, opts.widthCss, opts.heightCss, opts.dpr, opts.disableWebGL);
    cells.push(c2d.result, wgl.result);

    const makeCellEl = (dataUrl: string | null, res: CellResult) => {
      const box = document.createElement("div");
      box.style.width = `${opts.widthCss}px`;
      box.style.height = `${opts.heightCss}px`;
      box.style.border = `1px solid ${theme.gridColor}`;
      box.style.background = theme.backgroundColor;
      box.style.display = "flex";
      box.style.alignItems = "center";
      box.style.justifyContent = "center";
      box.style.overflow = "hidden";
      if (res.status === "ok" && dataUrl) {
        const img = document.createElement("img");
        img.src = dataUrl;
        img.style.width = `${opts.widthCss}px`;
        img.style.height = `${opts.heightCss}px`;
        img.style.display = "block";
        box.appendChild(img);
      } else {
        const msg = document.createElement("div");
        msg.style.padding = "12px";
        msg.style.color = "#dc2626";
        msg.style.fontSize = "12px";
        msg.textContent = `${res.backend.toUpperCase()} UNAVAILABLE: ${res.error ?? "unknown"}`;
        box.appendChild(msg);
      }
      return box;
    };

    grid.append(label, makeCellEl(c2d.dataUrl, c2d.result), makeCellEl(wgl.dataUrl, wgl.result));
  }

  root.appendChild(grid);
  if (document.fonts && typeof document.fonts.ready?.then === "function") {
    await document.fonts.ready;
  }
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

  const rect = grid.getBoundingClientRect();
  return {
    mode: "canvas-compare",
    theme: theme.mode,
    bounds: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
    cells,
  };
}

/** Full host-shell card mount (explicitly distinct from canvas-only comparison) to inspect HUD, toolbar, and colorbar. */
async function mountPlot3DFullCard(opts: {
  finish: Plot3DFinish;
  theme: "light" | "dark";
  cardWidth: number;
  dpr: number;
}) {
  document.body.classList.remove("theme-light", "theme-dark");
  document.body.classList.add(opts.theme === "dark" ? "theme-dark" : "theme-light");
  setActiveLocale("en");
  const theme = readThemeInfo(document);

  const root = document.getElementById("compare-root");
  if (!root) throw new Error("Missing #compare-root");
  root.replaceChildren();

  const slot = document.createElement("div");
  slot.style.width = `${opts.cardWidth}px`;
  slot.style.padding = "8px";
  root.appendChild(slot);

  const { model, ranges } = buildSampledModel(opts.finish);
  const diagnostics = new Diagnostics();
  const resources = new ResourceBag(diagnostics);
  const elements = createPlotContainer(slot, {
    kind: "plot3d",
    height: model.compiled.spec.height,
    title: `3D Full Card (${opts.finish})`,
    subtitle: "z = sin(x)*cos(y)",
    ariaLabel: `3D Full Card (${opts.finish})`,
  });

  const activeStyle = resolvePlot3DStyle(model, "fresh");
  const activeFinish = resolvePlot3DFinish(model, "standard");
  const activeColormap = resolvePlot3DColormap(model, "fresh");
  elements.root.dataset.plotStyle = activeStyle;
  elements.root.dataset.plotFinish = activeFinish;

  const toolbar = createToolbar(elements.toolbar, {
    kind: "plot3d",
    diagnostics,
    style: activeStyle,
    finish: activeFinish,
    contours: model.contours,
    floorProjection: model.floorProjection,
    wireframe: model.wireframe,
    onStyleChange: () => undefined,
    onFinishChange: () => undefined,
    onToggleContours: () => undefined,
    onToggleFloorProjection: () => undefined,
    onToggleWireframe: () => undefined,
    onResetView: () => undefined,
    onCopyPng: () => undefined,
    onExportPng: () => undefined,
    onSaveView: () => undefined,
  });

  const hud = new Plot3DHud({
    root: elements.root,
    stage: elements.stage,
    hint: elements.hint,
    badge: elements.badge,
    model,
    resources,
    getStyle: () => activeStyle,
    getFinish: () => activeFinish,
    getColormap: () => activeColormap,
    getTheme: () => theme,
    onApplyView: () => undefined,
    onResetView: () => undefined,
    onZoomBy: () => undefined,
    onSurfaceVisibilityChange: () => undefined,
  });
  hud.updateHud(model.view, ranges.z);
  hud.showHint("Drag to rotate · Shift+drag to pan · Click then scroll to zoom");

  const stageWidth = Math.round(elements.stage.clientWidth) || opts.cardWidth;
  const canvas = document.createElement("canvas");
  canvas.className = "fastviz-canvas";
  canvas.width = Math.round(stageWidth * opts.dpr);
  canvas.height = Math.round(model.compiled.spec.height * opts.dpr);
  elements.staticLayer.replaceChildren(canvas);
  const ctx = canvas.getContext("2d")!;
  paintSurfaces(
    ctx,
    stageWidth,
    model.compiled.spec.height,
    model.data,
    ranges.z,
    model.view,
    theme,
    activeColormap,
    model.wireframe,
    activeStyle,
    {
      spec: model.compiled.spec,
      hiddenSurfaces: model.hiddenSurfaces,
      curvesData: model.curvesData,
      pointsData: model.pointsData,
      vectorsData: model.vectorsData,
      finish: activeFinish,
      contours: model.contours,
      floorProjection: model.floorProjection,
    },
  );

  if (document.fonts && typeof document.fonts.ready?.then === "function") {
    await document.fonts.ready;
  }
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

  const rect = slot.getBoundingClientRect();
  const hudElements = {
    hasHeader: slot.querySelector(".fastviz-header") !== null,
    hasToolbar: slot.querySelector(".fastviz-toolbar") !== null,
    hasColorbar: slot.querySelector(".fastviz-colorbar") !== null,
    hasGizmo: slot.querySelector(".fastviz-gizmo") !== null,
    hasHint: slot.querySelector(".fastviz-hint") !== null,
    toolbarButtonCount: slot.querySelectorAll(".fastviz-toolbar button").length,
  };

  // Expose cleanup for caller
  (window as unknown as Record<string, unknown>).__disposeFullCard = () => {
    toolbar.dispose();
    hud.dispose();
    resources.dispose();
  };

  return {
    mode: "full-card",
    finish: activeFinish,
    theme: theme.mode,
    bounds: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
    hudElements,
  };
}

// Keep unused imports referenced if needed
void ContextPool;
void FrameScheduler;
void VisibilityManager;
void (null as unknown as Services);
void (null as unknown as FastVizSettings);
void (null as unknown as ThemeSource);
void (null as unknown as PlotStyle);

installObsidianDomHelpers();
const w = window as unknown as Record<string, unknown>;
w.__finishOrder = FINISH_ORDER;
w.__runPlot3DCompare = runPlot3DCompare;
w.__mountPlot3DFullCard = mountPlot3DFullCard;
