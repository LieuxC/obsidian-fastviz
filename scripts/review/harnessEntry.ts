/**
 * Unstyled-override browser review harness entry (bundled by esbuild for scripts/review-fastviz.mjs).
 *
 * Mounts real FastViz views directly against the unmodified repository `styles.css`
 * with simulated Obsidian light/dark theme tokens and DOM helpers.
 * No promotional CSS overrides, no hidden titles/hints/toolbars, no PNG stand-ins.
 */
import yaml from "js-yaml";
import { setActiveLocale } from "../../src/core/i18n";
import { parsePlot2D } from "../../src/core/config/plot2dConfig";
import { parsePlot3D } from "../../src/core/config/plot3dConfig";
import { Diagnostics } from "../../src/core/runtime/diagnostics";
import { FrameScheduler } from "../../src/core/runtime/frameScheduler";
import {
  automaticPlot2DXRange,
  automaticPlot2DYRange,
  buildPlot2DReadouts,
  computeStablePlot3DZRange,
  resolvePlot2DStyle,
  resolvePlot3DBounds,
  resolvePlot3DColormap,
  resolvePlot3DFinish,
  resolvePlot3DStyle,
  samplePlot2D,
  samplePlot2DExtras,
  samplePlot2DFills,
  samplePlot2DRiemann,
  samplePlot2DVectorField,
  samplePlot3D,
  samplePlot3DExtras,
  type Plot2DModel,
  type Plot3DModel,
} from "../../src/core/runtime/plotModel";
import { VisibilityManager } from "../../src/core/runtime/visibility";
import type { PlotStyle, ThemeInfo, ThemeSource } from "../../src/core/types";
import { paintSurfaces } from "../../src/render/software/surfacePainter";
import { Plot2DView } from "../../src/render/svg/plot2dView";
import { readThemeInfo } from "../../src/render/theme";
import { createPlotContainer, updateReadoutBar } from "../../src/render/ui/container";
import { createParamControls } from "../../src/render/ui/paramControls";
import { createToolbar } from "../../src/render/ui/toolbar";
import { loadTemplateFromContext, parseTemplateSource, type TemplateIO } from "../../src/templates/index";
import type { Services } from "../../src/main";
import type { FastVizSettings } from "../../src/settings";
import { SYNTHETIC_PIPELINE_SLOW_JSON } from "../../fixtures/s0/pipelineSlowData";
import { VISUAL_FIXTURES, type VisualFixture } from "../../fixtures/s0/visualFixtures";

// ── 1. Obsidian DOM prototype helpers (same contract as host Obsidian) ───────
const SVG_NS = "http://www.w3.org/2000/svg";

type DomOpts = {
  cls?: string | string[];
  text?: string;
  attr?: Record<string, string | number | boolean | null | undefined>;
  title?: string;
  type?: string;
  value?: string;
  placeholder?: string;
  href?: string;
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
    if (isSvg) {
      if (classes.length > 0) el.setAttribute("class", classes.join(" "));
    } else if (classes.length > 0) {
      el.classList.add(...classes);
    }
    return;
  }
  if (o.cls !== undefined) {
    const classes = normalizeCls(o.cls);
    if (isSvg) {
      if (classes.length > 0) el.setAttribute("class", classes.join(" "));
    } else if (classes.length > 0) {
      el.classList.add(...classes);
    }
  }
  if (o.text !== undefined) el.textContent = o.text;
  if (o.title !== undefined && el instanceof HTMLElement) el.title = o.title;
  if (o.type !== undefined && "type" in el) (el as HTMLInputElement).type = o.type;
  if (o.value !== undefined && "value" in el) (el as HTMLInputElement).value = o.value;
  if (o.placeholder !== undefined && "placeholder" in el) (el as HTMLInputElement).placeholder = o.placeholder;
  if (o.href !== undefined && "href" in el) (el as HTMLAnchorElement).href = o.href;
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
      for (const [k, v] of Object.entries(props)) {
        this.style.setProperty(k, v);
      }
    };
  }
  if (typeof proto.empty !== "function") {
    proto.empty = function (this: Element) {
      this.replaceChildren();
    };
  }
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
    proto.toggleClass = function (this: Element, cls: string, force?: boolean) {
      this.classList.toggle(cls, force);
    };
  }

  const createElFn = function (this: Element | null, tag: string, o?: DomOpts | string, cb?: (el: Element) => void) {
    const el = document.createElement(tag);
    applyDomOpts(el, o, false);
    const parent = (typeof o === "object" && o?.parent) ? o.parent : this;
    if (parent && parent instanceof Node) {
      if (typeof o === "object" && o?.prepend && "prepend" in parent) {
        (parent as Element).prepend(el);
      } else {
        parent.appendChild(el);
      }
    }
    cb?.(el);
    return el;
  };

  const createSvgFn = function (this: Element | null, tag: string, o?: DomOpts | string, cb?: (el: SVGElement) => void) {
    const el = document.createElementNS(SVG_NS, tag);
    applyDomOpts(el, o, true);
    const parent = (typeof o === "object" && o?.parent) ? o.parent : this;
    if (parent && parent instanceof Node) {
      if (typeof o === "object" && o?.prepend && "prepend" in parent) {
        (parent as Element).prepend(el);
      } else {
        parent.appendChild(el);
      }
    }
    cb?.(el);
    return el;
  };

  proto.createEl = createElFn;
  proto.createDiv = function (this: Element, o?: DomOpts | string, cb?: (el: Element) => void) {
    return createElFn.call(this, "div", o, cb);
  };
  proto.createSpan = function (this: Element, o?: DomOpts | string, cb?: (el: Element) => void) {
    return createElFn.call(this, "span", o, cb);
  };
  proto.createSvg = createSvgFn;

  g.createEl = (tag: string, o?: DomOpts | string, cb?: (el: Element) => void) => createElFn.call(null, tag, o, cb);
  g.createDiv = (o?: DomOpts | string, cb?: (el: Element) => void) => createElFn.call(null, "div", o, cb);
  g.createSpan = (o?: DomOpts | string, cb?: (el: Element) => void) => createElFn.call(null, "span", o, cb);
  g.createSvg = (tag: string, o?: DomOpts | string, cb?: (el: SVGElement) => void) => createSvgFn.call(null, tag, o, cb);
}

const parseYaml = (text: string): unknown => yaml.load(text);
const SCENE_MAP = new Map<string, VisualFixture>(VISUAL_FIXTURES.map((s) => [s.id, s]));

// ── 2. Services & Mounting ───────────────────────────────────────────────────
const activeDisposers: Array<() => void> = [];

function disposeAll(): void {
  while (activeDisposers.length > 0) {
    const fn = activeDisposers.pop();
    try {
      fn?.();
    } catch {
      // ignore
    }
  }
}

function createReviewServices(): Services {
  const diagnostics = new Diagnostics();
  const scheduler = new FrameScheduler();
  const visibility = new VisibilityManager(undefined, diagnostics);
  const currentTheme: ThemeInfo = readThemeInfo(document);
  const theme: ThemeSource = {
    current: currentTheme,
    subscribe: () => () => undefined,
  };
  const settings: FastVizSettings = {
    defaultPlotStyle: "fresh",
    defaultPlot3DFinish: "standard",
    defaultResolution: 48,
    maxLiveContexts: 4,
    maxLiveSandboxes: 4,
    idleReleaseMs: 25_000,
    cacheTtlMs: 30_000,
    defaultSandboxNetwork: "none",
    showDiagnosticsBadge: false,
  };
  return {
    isMobile: false,
    settings: () => settings,
    scheduler,
    visibility,
    contextPool: null as unknown as Services["contextPool"],
    sandboxPool: null as unknown as Services["sandboxPool"],
    diagnostics,
    theme: theme as unknown as Services["theme"],
    plotCache: null as unknown as Services["plotCache"],
    plot2dCache: null as unknown as Services["plot2dCache"],
    sandboxCache: null as unknown as Services["sandboxCache"],
    templateCache: null as unknown as Services["templateCache"],
  };
}

function mountPlot2D(host: HTMLElement, source: string, keyId: string): void {
  const services = createReviewServices();
  const compiled = parsePlot2D(source, parseYaml);
  const paramValues = compiled.spec.params.map((p) => p.value);
  const extras = samplePlot2DExtras(compiled, paramValues);
  const riemannData = samplePlot2DRiemann(compiled, paramValues);
  const hasFunctions = compiled.spec.curves.some((c) => c.type === "function");
  const hasVectorField = compiled.vectorField !== null;
  const autoFitX = compiled.spec.xExplicit !== true && !hasFunctions && !hasVectorField;

  let xView = { ...compiled.spec.x };
  const firstData = samplePlot2D(compiled, paramValues, xView, compiled.spec.y);
  if (autoFitX) {
    xView = automaticPlot2DXRange(firstData, extras.vectors, extras.points, riemannData);
  }
  const firstFills = samplePlot2DFills(compiled, paramValues, xView);
  const yView = compiled.spec.y !== null
    ? { ...compiled.spec.y }
    : (hasVectorField && compiled.spec.curves.length === 0)
      ? { ...xView }
      : automaticPlot2DYRange(firstData, extras.vectors, extras.points, firstFills, riemannData);

  const data = samplePlot2D(compiled, paramValues, xView, yView);
  const fillsData = samplePlot2DFills(compiled, paramValues, xView);
  const vectorFieldData = samplePlot2DVectorField(compiled, paramValues, xView, yView, []);

  const model: Plot2DModel = {
    kind: "plot",
    key: keyId,
    sourceHash: keyId,
    compiled,
    paramValues,
    styleOverride: null,
    hiddenCurves: new Set<number>(),
    xView,
    yView,
    initialView: { x: { ...xView }, y: { ...yView } },
    data,
    vectorsData: extras.vectors,
    pointsData: extras.points,
    fillsData,
    riemannData,
    vectorFieldData,
    userSeeds: [],
  };

  const elements = createPlotContainer(host, {
    kind: "plot",
    height: compiled.spec.height,
    title: compiled.spec.title,
    subtitle: "2D Plot",
    ariaLabel: compiled.spec.title ?? "2D Plot",
  });

  const defaultStyle = (): PlotStyle => services.settings().defaultPlotStyle;
  const view = new Plot2DView({
    model,
    root: elements.root,
    stage: elements.stage,
    staticLayer: elements.staticLayer,
    badge: elements.badge,
    readoutBar: elements.readoutBar,
    scheduler: services.scheduler,
    clipId: "clip-" + keyId,
    diagnostics: services.diagnostics,
    theme: services.theme,
    defaultStyle,
    showDiagnosticsBadge: () => false,
    isMobile: false,
    visibility: services.visibility,
  });

  const toolbar = createToolbar(elements.toolbar, {
    kind: "plot",
    diagnostics: services.diagnostics,
    style: resolvePlot2DStyle(model, defaultStyle()),
    onStyleChange: (s) => view.setStyleOverride(s),
    onEqualizeAspect: () => view.equalizeAspect(),
    onResetView: () => view.resetView(),
    onCopyPng: () => undefined,
    onExportPng: () => undefined,
    onSaveView: () => undefined,
  });

  let paramDisposable: (() => void) | null = null;
  if (compiled.spec.params.length > 0 || (compiled.spec.paramPresets?.length ?? 0) > 0) {
    const applyParams = (values: number[]) => {
      view.setParamValues(values);
      updateReadoutBar(elements.readoutBar, buildPlot2DReadouts(model));
    };
    const handle = createParamControls(elements.params, {
      params: compiled.spec.params,
      presets: compiled.spec.paramPresets,
      values: model.paramValues,
      diagnostics: services.diagnostics,
      scheduler: services.scheduler,
      onInput: applyParams,
      onChange: applyParams,
    });
    paramDisposable = () => handle.dispose();
  }

  updateReadoutBar(elements.readoutBar, buildPlot2DReadouts(model));

  activeDisposers.push(() => {
    paramDisposable?.();
    toolbar.dispose();
    view.dispose();
  });
}

function mountStaticPlot3DCard(host: HTMLElement, source: string, keyId: string, paramOverride?: number[]): void {
  const services = createReviewServices();
  const compiled = parsePlot3D(source, parseYaml);
  const spec = compiled.spec;
  const paramValues = paramOverride ?? spec.params.map((p) => p.value);
  const baseZRange = computeStablePlot3DZRange(compiled, paramValues, spec.resolution);
  const data = samplePlot3D(compiled, paramValues, spec.resolution, baseZRange);
  const extras = samplePlot3DExtras(compiled, paramValues);

  const model: Plot3DModel = {
    kind: "plot3d",
    key: keyId,
    sourceHash: keyId,
    compiled,
    paramValues,
    view: { ...spec.view },
    wireframe: spec.wireframe,
    styleOverride: null,
    finishOverride: null,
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

  const elements = createPlotContainer(host, {
    kind: "plot3d",
    height: spec.height,
    title: spec.title ?? keyId,
    subtitle: `a=${paramValues[0] ?? 0}`,
    ariaLabel: spec.title ?? keyId,
  });

  const theme = services.theme.current;
  const activeStyle = resolvePlot3DStyle(model, "fresh");
  const activeFinish = resolvePlot3DFinish(model, "standard");
  const activeColormap = resolvePlot3DColormap(model, "fresh");
  const ranges = resolvePlot3DBounds(spec, model.data, model.curvesData, model.pointsData, model.vectorsData, model.baseZRange);

  const stageW = Math.round(elements.stage.clientWidth) || Math.round(host.clientWidth) || 395;
  const canvas = document.createElement("canvas");
  canvas.className = "fastviz-canvas";
  canvas.width = stageW;
  canvas.height = spec.height;
  elements.staticLayer.replaceChildren(canvas);
  const ctx = canvas.getContext("2d")!;
  paintSurfaces(ctx, stageW, spec.height, model.data, ranges.z, model.view, theme, activeColormap, model.wireframe, activeStyle, {
    spec,
    hiddenSurfaces: model.hiddenSurfaces,
    curvesData: model.curvesData,
    pointsData: model.pointsData,
    vectorsData: model.vectorsData,
    finish: activeFinish,
    contours: model.contours,
    floorProjection: model.floorProjection,
  });
}

async function mountTemplate(host: HTMLElement, fixture: VisualFixture): Promise<void> {
  const services = createReviewServices();
  const templateId = fixture.templateId ?? "matrix";
  const parsed = parseTemplateSource(fixture.source, parseYaml, templateId);
  const delayMs = fixture.simulatedReadDelayMs ?? 0;
  const io: TemplateIO = {
    readText: async () => {
      if (delayMs > 0) {
        await new Promise((r) => setTimeout(r, delayMs));
      }
      return SYNTHETIC_PIPELINE_SLOW_JSON;
    },
    services,
    onCopyPng: async () => undefined,
    onExportPng: async () => undefined,
    onSaveSource: async () => true,
  };
  const inst = await loadTemplateFromContext(parsed.templateId, {
    rawSource: parsed.rawSource,
    bodySource: parsed.bodySource,
    directive: parsed.directive,
    parsedYaml: parsed.parsedYaml,
    defaultTemplateId: templateId,
    io,
  });
  inst.mount(host);
  activeDisposers.push(() => inst.dispose());
}

// ── 3. Bounding Box, SVG CTM & Label Inspection ──────────────────────────────
interface RectBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

function roundRect(r: DOMRect | RectBox): RectBox {
  return {
    x: Number(r.x.toFixed(2)),
    y: Number(r.y.toFixed(2)),
    width: Number(r.width.toFixed(2)),
    height: Number(r.height.toFixed(2)),
  };
}

function getSvgScreenRect(el: SVGGraphicsElement): { rect: RectBox; scaleX: number; scaleY: number } {
  const domRect = el.getBoundingClientRect();
  let scaleX = 1;
  let scaleY = 1;
  try {
    const ctm = el.getScreenCTM();
    if (ctm) {
      scaleX = Number(Math.hypot(ctm.a, ctm.b).toFixed(4));
      scaleY = Number(Math.hypot(ctm.c, ctm.d).toFixed(4));
    }
  } catch {
    // fallback to 1
  }
  return { rect: roundRect(domRect), scaleX, scaleY };
}

function inspectDom(rootEl: HTMLElement) {
  const cards = Array.from(rootEl.querySelectorAll<HTMLElement>(".fastviz"));
  const card = cards[0] ?? null;
  const header = rootEl.querySelector<HTMLElement>(".fastviz-header");
  const titleEl = rootEl.querySelector<HTMLElement>(".fastviz-title");
  const subtitleEl = rootEl.querySelector<HTMLElement>(".fastviz-subtitle");
  const toolbarEl = rootEl.querySelector<HTMLElement>(".fastviz-toolbar");
  const stageEl = rootEl.querySelector<HTMLElement>(".fastviz-stage");
  const hintEl = rootEl.querySelector<HTMLElement>(".fastviz-hint");
  const readoutEl = rootEl.querySelector<HTMLElement>(".fastviz-readout-bar");
  const legendEl = rootEl.querySelector<HTMLElement>(".fastviz-legend");

  const toolbarButtons = Array.from(rootEl.querySelectorAll<HTMLElement>(".fastviz-toolbar button, .fastviz-toolbar select"))
    .map((el) => ({
      tag: el.tagName.toLowerCase(),
      text: (el.textContent ?? "").trim(),
      ariaLabel: el.getAttribute("aria-label") ?? "",
      rect: roundRect(el.getBoundingClientRect()),
    }));
  const toolbarRowYs = new Set(toolbarButtons.map((b) => Math.round(b.rect.y / 8) * 8));

  const legendItems = Array.from(rootEl.querySelectorAll<HTMLElement>(".fastviz-legend-chip, .fastviz-legend-item, [data-legend-index]"))
    .map((el, index) => {
      const dot = el.querySelector<HTMLElement>(".fastviz-legend-dot");
      return {
        index,
        text: (el.textContent ?? "").trim(),
        muted: el.classList.contains("is-muted"),
        dotColor: dot ? window.getComputedStyle(dot).backgroundColor : null,
        rect: roundRect(el.getBoundingClientRect()),
      };
    });

  const curves = Array.from(rootEl.querySelectorAll<SVGPathElement>("path.fastviz-curve"))
    .map((el, index) => ({
      index,
      stroke: el.getAttribute("stroke") ?? window.getComputedStyle(el).stroke,
      strokeDasharray: el.getAttribute("stroke-dasharray") ?? "",
      strokeWidth: el.getAttribute("stroke-width") ?? "",
      rect: roundRect(el.getBoundingClientRect()),
    }));

  const zoomControls = Array.from(rootEl.querySelectorAll<HTMLElement>(".fastviz-zoom-controls, .fastviz-svg-zoom, .fastviz-stage-controls"))
    .map((el) => ({
      cls: el.className,
      rect: roundRect(el.getBoundingClientRect()),
    }));

  const svgTexts = Array.from(rootEl.querySelectorAll<SVGTextElement>("svg text"))
    .map((el) => {
      const style = window.getComputedStyle(el);
      const { rect, scaleX, scaleY } = getSvgScreenRect(el);
      const cssFontSize = Number.parseFloat(style.fontSize) || 0;
      const effectiveFontPx = Number((cssFontSize * Math.min(scaleX, scaleY)).toFixed(2));
      return {
        text: (el.textContent ?? "").trim(),
        cls: el.getAttribute("class") ?? "",
        fontSizePx: cssFontSize,
        effectiveFontPx,
        svgScale: Number(Math.min(scaleX, scaleY).toFixed(4)),
        renderedHeightPx: rect.height,
        rect,
      };
    })
    .filter((t) => t.text.length > 0 && (t.rect.width > 0 || t.rect.height > 0));

  const readoutTexts = Array.from(rootEl.querySelectorAll<HTMLElement>(".fastviz-readout-item, .fastviz-readout-bar"))
    .map((el) => (el.textContent ?? "").trim())
    .filter((t) => t.length > 0);

  const hintStyle = hintEl ? window.getComputedStyle(hintEl) : null;
  const hintRect = hintEl ? roundRect(hintEl.getBoundingClientRect()) : null;
  const hintVisible = Boolean(
    hintEl
    && hintStyle
    && hintStyle.display !== "none"
    && hintStyle.visibility !== "hidden"
    && Number.parseFloat(hintStyle.opacity || "1") > 0.05
    && (hintRect?.width ?? 0) > 0
    && (hintRect?.height ?? 0) > 0,
  );

  const minSvgFontPx = svgTexts.length > 0
    ? Math.min(...svgTexts.map((t) => t.effectiveFontPx))
    : null;

  const canvasRects = Array.from(rootEl.querySelectorAll<HTMLCanvasElement>("canvas")).map((c) => {
    const r = roundRect(c.getBoundingClientRect());
    let nonEmpty = false;
    try {
      const ctx = c.getContext("2d");
      if (ctx && c.width > 0 && c.height > 0) {
        const d = ctx.getImageData(0, 0, c.width, c.height).data;
        const r0 = d[0], g0 = d[1], b0 = d[2];
        for (let i = 0; i < d.length; i += 16) {
          if (Math.abs(d[i]! - r0!) > 8 || Math.abs(d[i + 1]! - g0!) > 8 || Math.abs(d[i + 2]! - b0!) > 8) {
            nonEmpty = true;
            break;
          }
        }
      }
    } catch {
      nonEmpty = c.width > 0 && c.height > 0;
    }
    return { rect: r, pixelWidth: c.width, pixelHeight: c.height, nonEmpty };
  });

  return {
    cardCount: cards.length,
    cardRect: card ? roundRect(card.getBoundingClientRect()) : null,
    headerRect: header ? roundRect(header.getBoundingClientRect()) : null,
    title: titleEl ? { text: (titleEl.textContent ?? "").trim(), rect: roundRect(titleEl.getBoundingClientRect()) } : null,
    subtitle: subtitleEl ? { text: (subtitleEl.textContent ?? "").trim(), rect: roundRect(subtitleEl.getBoundingClientRect()) } : null,
    toolbarRect: toolbarEl ? roundRect(toolbarEl.getBoundingClientRect()) : null,
    toolbarRowCount: toolbarRowYs.size,
    toolbarButtons,
    stageRect: stageEl ? roundRect(stageEl.getBoundingClientRect()) : null,
    readoutRect: readoutEl ? roundRect(readoutEl.getBoundingClientRect()) : null,
    readoutTexts,
    legendRect: legendEl && !legendEl.hidden ? roundRect(legendEl.getBoundingClientRect()) : null,
    legendCount: legendItems.length,
    legendItems,
    curveCount: curves.length,
    curves,
    zoomControls,
    hint: {
      present: hintEl !== null,
      visible: hintVisible,
      text: hintEl ? (hintEl.textContent ?? "").trim() : "",
      opacity: hintStyle ? Number.parseFloat(hintStyle.opacity || "1") : 0,
      rect: hintRect,
    },
    svgTextCount: svgTexts.length,
    minSvgFontPx,
    svgTexts,
    canvasRects,
    horizontalOverflowPx: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
  };
}

// ── 4. Public Harness API exposed on window ──────────────────────────────────
export interface MountOptions {
  sceneId: string;
  theme: "light" | "dark";
  cardWidth: number;
  locale: "en" | "zh";
  fontScale: number;
}

async function waitFrames(count = 3): Promise<void> {
  for (let i = 0; i < count; i += 1) {
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }
}

async function mountReviewScene(opts: MountOptions) {
  disposeAll();

  const scene = SCENE_MAP.get(opts.sceneId);
  if (!scene) {
    throw new Error(`Unknown review scene: ${opts.sceneId}`);
  }

  document.body.classList.remove("theme-light", "theme-dark");
  document.body.classList.add(opts.theme === "dark" ? "theme-dark" : "theme-light");
  document.documentElement.style.fontSize = `${Math.round(16 * opts.fontScale)}px`;
  setActiveLocale(opts.locale);

  const root = document.getElementById("review-root");
  if (!root) throw new Error("Missing #review-root");
  root.replaceChildren();

  const slot = document.createElement("div");
  slot.className = "fv-review-slot";
  slot.style.width = `${opts.cardWidth}px`;
  root.appendChild(slot);

  if (scene.kind === "plot2d") {
    mountPlot2D(slot, scene.source, `review-${scene.id}`);
  } else if (scene.kind === "duplicate-plot3d") {
    const seq = scene.fixedParamSequence ?? [0.2, 0.9];
    const cardA = document.createElement("div");
    cardA.style.marginBottom = "12px";
    const cardB = document.createElement("div");
    slot.append(cardA, cardB);
    mountStaticPlot3DCard(cardA, scene.source, `${scene.id}-A`, [seq[seq.length - 1] ?? 0.2]);
    mountStaticPlot3DCard(cardB, scene.source, `${scene.id}-B`, [seq[1] ?? 0.9]);
  } else if (scene.kind === "plot3d") {
    mountStaticPlot3DCard(slot, scene.source, `review-${scene.id}`);
  } else {
    await mountTemplate(slot, scene);
  }

  if (document.fonts && typeof document.fonts.ready?.then === "function") {
    await document.fonts.ready;
  }
  await waitFrames(3);

  const slotRect = roundRect(slot.getBoundingClientRect());
  return {
    sceneId: scene.id,
    backend: scene.backend,
    theme: readThemeInfo(document),
    slotRect,
    metrics: inspectDom(slot),
  };
}

async function runReviewAction(actionId: string) {
  const slot = document.querySelector<HTMLElement>(".fv-review-slot");
  if (!slot) throw new Error("No mounted .fv-review-slot");
  if (actionId === "hide-curve-0") {
    const chip0 = slot.querySelector<HTMLButtonElement>(".fastviz-legend-chip");
    if (!chip0) throw new Error("No .fastviz-legend-chip found to click");
    chip0.click();
    await waitFrames(3);
  } else {
    throw new Error(`Unknown review action: ${actionId}`);
  }
  return {
    actionId,
    slotRect: roundRect(slot.getBoundingClientRect()),
    metrics: inspectDom(slot),
  };
}

async function inspectCurrentScene() {
  const slot = document.querySelector<HTMLElement>(".fv-review-slot");
  if (!slot) throw new Error("No mounted .fv-review-slot");
  await waitFrames(2);
  return {
    slotRect: roundRect(slot.getBoundingClientRect()),
    metrics: inspectDom(slot),
  };
}

installObsidianDomHelpers();
const w = window as unknown as Record<string, unknown>;
w.__reviewScenes = VISUAL_FIXTURES.map(({ id, description, kind, backend }) => ({ id, description, kind, backend }));
w.__mountReviewScene = mountReviewScene;
w.__runReviewAction = runReviewAction;
w.__inspectReviewScene = inspectCurrentScene;
w.__disposeReviewScene = disposeAll;
