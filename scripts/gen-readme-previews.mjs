#!/usr/bin/env node
/**
 * Reproducible @2x Retina README preview generator for FastViz.
 *
 * Uses esbuild (already a devDependency) + local Headless Google Chrome via
 * Chrome DevTools Protocol over Node's built-in WebSocket (zero extra npm deps)
 * to mount the real FastViz TypeScript renderers and `styles.css` inside an
 * Obsidian-themed host shell, then captures crisp @2x PNGs into `docs/assets/`.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import zlib from "node:zlib";
import * as esbuild from "esbuild";

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, "docs", "assets");

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
].filter(Boolean);

function findChromeBinary() {
  for (const candidate of CHROME_CANDIDATES) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(
    `Could not locate Chrome/Chromium binary. Checked:\n${CHROME_CANDIDATES.map((p) => `  - ${p}`).join("\n")}\nSet CHROME_PATH env var to specify one.`,
  );
}

/**
 * Losslessly re-encode an opaque 8-bit RGBA PNG buffer from Chrome into a
 * smaller 24-bit RGB PNG with zlib level 9 compression (zero external deps).
 */
function optimizeOpaquePng(buf) {
  const sig = buf.subarray(0, 8);
  if (!sig.equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return buf;

  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idatChunks = [];

  let offset = 8;
  while (offset + 8 <= buf.length) {
    const len = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString("ascii");
    const data = buf.subarray(offset + 8, offset + 8 + len);
    offset += 12 + len;
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === "IDAT") {
      idatChunks.push(data);
    } else if (type === "IEND") {
      break;
    }
  }

  // Only re-encode standard 8-bit RGB (2) or RGBA (6) PNGs
  if (bitDepth !== 8 || (colorType !== 6 && colorType !== 2) || width <= 0 || height <= 0) {
    return buf;
  }

  const bpp = colorType === 6 ? 4 : 3;
  const raw = zlib.inflateSync(Buffer.concat(idatChunks));
  const strideIn = width * bpp;
  const pixels = Buffer.allocUnsafe(width * height * bpp);

  const paeth = (a, b, c) => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : (pb <= pc ? b : c);
  };

  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (strideIn + 1)];
    const rowIn = y * (strideIn + 1) + 1;
    const rowOut = y * strideIn;
    for (let x = 0; x < strideIn; x += 1) {
      const v = raw[rowIn + x];
      const a = x >= bpp ? pixels[rowOut + x - bpp] : 0;
      const b = y > 0 ? pixels[rowOut - strideIn + x] : 0;
      const c = x >= bpp && y > 0 ? pixels[rowOut - strideIn + x - bpp] : 0;
      let recon = v;
      if (filter === 1) recon = (v + a) & 0xff;
      else if (filter === 2) recon = (v + b) & 0xff;
      else if (filter === 3) recon = (v + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) recon = (v + paeth(a, b, c)) & 0xff;
      pixels[rowOut + x] = recon;
    }
  }

  // Strip constant 255 alpha into 24-bit RGB and pick per-row adaptive Paeth/Sub/Up filter
  const rgbStride = width * 3;
  const rgb = Buffer.allocUnsafe(width * height * 3);
  if (bpp === 4) {
    for (let i = 0, j = 0; i < pixels.length; i += 4, j += 3) {
      rgb[j] = pixels[i];
      rgb[j + 1] = pixels[i + 1];
      rgb[j + 2] = pixels[i + 2];
    }
  } else {
    pixels.copy(rgb);
  }

  const filtered = Buffer.allocUnsafe(height * (rgbStride + 1));
  const candBuf = [
    Buffer.allocUnsafe(rgbStride),
    Buffer.allocUnsafe(rgbStride),
    Buffer.allocUnsafe(rgbStride),
    Buffer.allocUnsafe(rgbStride),
    Buffer.allocUnsafe(rgbStride),
  ];

  for (let y = 0; y < height; y += 1) {
    const row = y * rgbStride;
    const prev = (y - 1) * rgbStride;
    let bestF = 0;
    let bestScore = Infinity;

    for (let f = 0; f <= 4; f += 1) {
      let score = 0;
      const out = candBuf[f];
      for (let x = 0; x < rgbStride; x += 1) {
        const cur = rgb[row + x];
        const a = x >= 3 ? rgb[row + x - 3] : 0;
        const b = y > 0 ? rgb[prev + x] : 0;
        const c = x >= 3 && y > 0 ? rgb[prev + x - 3] : 0;
        let diff = cur;
        if (f === 1) diff = (cur - a) & 0xff;
        else if (f === 2) diff = (cur - b) & 0xff;
        else if (f === 3) diff = (cur - ((a + b) >> 1)) & 0xff;
        else if (f === 4) diff = (cur - paeth(a, b, c)) & 0xff;
        out[x] = diff;
        score += diff < 128 ? diff : 256 - diff;
      }
      if (score < bestScore) {
        bestScore = score;
        bestF = f;
      }
    }
    const dst = y * (rgbStride + 1);
    filtered[dst] = bestF;
    candBuf[bestF].copy(filtered, dst + 1);
  }

  const compressed = zlib.deflateSync(filtered, { level: 9 });

  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    crcTable[n] = c >>> 0;
  }
  const crc32 = (chunkBuf) => {
    let c = 0xffffffff;
    for (let i = 0; i < chunkBuf.length; i += 1) {
      c = crcTable[(c ^ chunkBuf[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const makeChunk = (type, data) => {
    const out = Buffer.allocUnsafe(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, 4, "ascii");
    data.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };

  const ihdr = Buffer.allocUnsafe(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // 24-bit RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const optimized = Buffer.concat([
    sig,
    makeChunk("IHDR", ihdr),
    makeChunk("IDAT", compressed),
    makeChunk("IEND", Buffer.alloc(0)),
  ]);
  return optimized.length < buf.length ? optimized : buf;
}

/**
 * Virtual TypeScript browser harness bundled by esbuild with zero Obsidian imports.
 */
const HARNESS_TS = /* ts */ `
import { setActiveLocale } from "./src/core/i18n";
import { parsePlot2D } from "./src/core/config/plot2dConfig";
import { Diagnostics } from "./src/core/runtime/diagnostics";
import { FrameScheduler } from "./src/core/runtime/frameScheduler";
import {
  automaticPlot2DXRange,
  automaticPlot2DYRange,
  buildPlot2DReadouts,
  resolvePlot2DStyle,
  samplePlot2D,
  samplePlot2DExtras,
  samplePlot2DFills,
  samplePlot2DRiemann,
  samplePlot2DVectorField,
  type Plot2DModel,
} from "./src/core/runtime/plotModel";
import { VisibilityManager } from "./src/core/runtime/visibility";
import type { PlotStyle, ThemeInfo, ThemeSource } from "./src/core/types";
import { Plot2DView } from "./src/render/svg/plot2dView";
import { createPlotContainer, updateReadoutBar } from "./src/render/ui/container";
import { createParamControls } from "./src/render/ui/paramControls";
import { createToolbar } from "./src/render/ui/toolbar";
import { loadTemplateFromContext, parseTemplateSource, type TemplateInstance, type TemplateIO } from "./src/templates/index";
import type { Services } from "./src/main";
import type { FastVizSettings } from "./src/settings";

// ── 1. Obsidian DOM Prototype Helpers ────────────────────────────────────────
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
  const parts = Array.isArray(cls) ? cls : cls.split(/\\s+/);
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

// ── 2. Minimal YAML 1.2 Parser (Matches Obsidian parseYaml) ──────────────────
function parseYaml(source: string): unknown {
  const rawLines = source.replace(/\\r\\n?/g, "\\n").split("\\n");
  interface LineEntry { indent: number; text: string; raw: string; }
  const lines: LineEntry[] = [];
  for (const raw of rawLines) {
    const trimmed = raw.trim();
    if (trimmed.length === 0 || trimmed.startsWith("#")) continue;
    lines.push({ indent: raw.length - raw.trimStart().length, text: trimmed, raw });
  }
  if (lines.length === 0) return null;

  function splitFlow(inner: string, sep: string): string[] {
    const parts: string[] = [];
    let depth = 0;
    let quote: string | null = null;
    let start = 0;
    for (let i = 0; i < inner.length; i += 1) {
      const ch = inner[i];
      if (quote !== null) {
        if (ch === "\\\\" && i + 1 < inner.length) { i += 1; continue; }
        if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'") quote = ch;
      else if (ch === "[" || ch === "{") depth += 1;
      else if (ch === "]" || ch === "}") depth -= 1;
      else if (ch === sep && depth === 0) {
        parts.push(inner.slice(start, i));
        start = i + 1;
      }
    }
    parts.push(inner.slice(start));
    return parts;
  }

  function findKeyColon(text: string): number {
    let quote: string | null = null;
    let depth = 0;
    for (let i = 0; i < text.length; i += 1) {
      const ch = text[i];
      if (quote !== null) {
        if (ch === "\\\\" && i + 1 < text.length) { i += 1; continue; }
        if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'") quote = ch;
      else if (ch === "[" || ch === "{") depth += 1;
      else if (ch === "]" || ch === "}") depth -= 1;
      else if (ch === ":" && depth === 0 && (i + 1 === text.length || text[i + 1] === " ")) return i;
    }
    return -1;
  }

  function parseScalar(raw: string): unknown {
    const s = raw.trim();
    if (s.length === 0 || s === "null" || s === "~") return null;
    if (s === "true") return true;
    if (s === "false") return false;
    if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
      return s.slice(1, -1).replace(/\\\\"/g, '"').replace(/\\\\\\\\/g, "\\\\");
    }
    if (s.startsWith("[") && s.endsWith("]")) {
      const inner = s.slice(1, -1).trim();
      if (inner.length === 0) return [];
      return splitFlow(inner, ",").map((item) => parseScalar(item));
    }
    if (s.startsWith("{") && s.endsWith("}")) {
      const inner = s.slice(1, -1).trim();
      const obj: Record<string, unknown> = {};
      if (inner.length === 0) return obj;
      for (const pair of splitFlow(inner, ",")) {
        const colon = findKeyColon(pair.trim());
        if (colon === -1) throw new Error("Invalid flow pair: " + pair);
        const k = String(parseScalar(pair.trim().slice(0, colon)));
        const v = parseScalar(pair.trim().slice(colon + 1));
        obj[k] = v;
      }
      return obj;
    }
    if (/^[+-]?(?:\\d+\\.?\\d*|\\.\\d+)(?:e[+-]?\\d+)?$/i.test(s)) {
      const n = Number(s);
      if (Number.isFinite(n)) return n;
    }
    return s;
  }

  function parseBlock(startIdx: number): { value: unknown; next: number } {
    const first = lines[startIdx];
    if (first.text.startsWith("- ") || first.text === "-") return parseSequence(startIdx, first.indent);
    if (findKeyColon(first.text) !== -1) return parseMapping(startIdx, first.indent);
    if (first.text.startsWith("[") || first.text.startsWith("{")) {
      return { value: parseScalar(first.text), next: startIdx + 1 };
    }
    throw new Error("Not a YAML block: " + first.text);
  }

  function parseSequence(startIdx: number, seqIndent: number): { value: unknown[]; next: number } {
    const out: unknown[] = [];
    let i = startIdx;
    while (i < lines.length) {
      const entry = lines[i];
      if (entry.indent < seqIndent) break;
      if (entry.indent > seqIndent || !(entry.text.startsWith("- ") || entry.text === "-")) break;
      const rest = entry.text.slice(1).trim();
      if (rest.length === 0) {
        i += 1;
        if (i < lines.length && lines[i].indent > seqIndent) {
          const child = parseBlock(i);
          out.push(child.value);
          i = child.next;
        } else {
          out.push(null);
        }
        continue;
      }
      const colon = findKeyColon(rest);
      if (colon !== -1 && !rest.startsWith("{") && !rest.startsWith("[")) {
        const itemIndent = entry.indent + 2;
        const obj: Record<string, unknown> = {};
        const k = String(parseScalar(rest.slice(0, colon)));
        const valText = rest.slice(colon + 1).trim();
        i += 1;
        if (valText.length > 0) obj[k] = parseScalar(valText);
        else if (i < lines.length && lines[i].indent > itemIndent) {
          const child = parseBlock(i);
          obj[k] = child.value;
          i = child.next;
        } else obj[k] = null;
        while (i < lines.length && lines[i].indent >= itemIndent) {
          const sub = lines[i];
          if (sub.indent > itemIndent) break;
          const c2 = findKeyColon(sub.text);
          if (c2 === -1) break;
          const k2 = String(parseScalar(sub.text.slice(0, c2)));
          const v2 = sub.text.slice(c2 + 1).trim();
          i += 1;
          if (v2 === "|") {
            const blockLines: string[] = [];
            const base = i < lines.length ? lines[i].indent : itemIndent + 2;
            while (i < lines.length && lines[i].indent >= base) {
              blockLines.push(lines[i].raw.slice(base));
              i += 1;
            }
            obj[k2] = blockLines.join("\\n");
          } else if (v2.length > 0) obj[k2] = parseScalar(v2);
          else if (i < lines.length && lines[i].indent > itemIndent) {
            const child = parseBlock(i);
            obj[k2] = child.value;
            i = child.next;
          } else obj[k2] = null;
        }
        out.push(obj);
      } else {
        out.push(parseScalar(rest));
        i += 1;
      }
    }
    return { value: out, next: i };
  }

  function parseMapping(startIdx: number, mapIndent: number): { value: Record<string, unknown>; next: number } {
    const obj: Record<string, unknown> = {};
    let i = startIdx;
    while (i < lines.length) {
      const entry = lines[i];
      if (entry.indent < mapIndent || entry.indent > mapIndent) break;
      const colon = findKeyColon(entry.text);
      if (colon === -1) throw new Error("Expected mapping key: " + entry.text);
      const key = String(parseScalar(entry.text.slice(0, colon)));
      const valText = entry.text.slice(colon + 1).trim();
      i += 1;
      if (valText === "|") {
        const blockLines: string[] = [];
        const base = i < lines.length ? lines[i].indent : mapIndent + 2;
        while (i < lines.length && lines[i].indent >= base) {
          blockLines.push(lines[i].raw.slice(base));
          i += 1;
        }
        obj[key] = blockLines.join("\\n");
      } else if (valText.length > 0) obj[key] = parseScalar(valText);
      else if (i < lines.length && lines[i].indent > mapIndent) {
        const child = parseBlock(i);
        obj[key] = child.value;
        i = child.next;
      } else obj[key] = null;
    }
    return { value: obj, next: i };
  }

  const res = parseBlock(0);
  if (res.next < lines.length) throw new Error("Trailing YAML: " + lines[res.next].text);
  return res.value;
}

// ── 3. Services & Theme Factory ──────────────────────────────────────────────
const LIGHT_THEME: ThemeInfo = {
  mode: "light",
  textColor: "#1e293b",
  mutedColor: "#64748b",
  gridColor: "#e2e8f0",
  accentColor: "#0284c7",
  backgroundColor: "#ffffff",
  fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", "Segoe UI", sans-serif',
};

function createPreviewServices(): Services {
  const diagnostics = new Diagnostics();
  const scheduler = new FrameScheduler();
  const visibility = new VisibilityManager(undefined, diagnostics);
  const theme: ThemeSource = {
    current: LIGHT_THEME,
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

// ── 4. Card Mounters (Real Plot2DView & Template Instances) ──────────────────
const activeDisposers: Array<() => void> = [];

function disposeAll(): void {
  while (activeDisposers.length > 0) {
    const fn = activeDisposers.pop();
    try { fn?.(); } catch { /* ignore */ }
  }
}

function mountPlot2DCard(host: HTMLElement, source: string, keyId: string, hideParams = false): void {
  const services = createPreviewServices();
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
  if (!hideParams && (compiled.spec.params.length > 0 || (compiled.spec.paramPresets?.length ?? 0) > 0)) {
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

async function mountTemplateCard(
  host: HTMLElement,
  defaultTemplateId: string,
  source: string,
): Promise<TemplateInstance> {
  const services = createPreviewServices();
  const parsed = parseTemplateSource(source, parseYaml, defaultTemplateId);
  const io: TemplateIO = {
    readText: async () => "",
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
    defaultTemplateId,
    io,
  });
  inst.mount(host);
  activeDisposers.push(() => inst.dispose());
  return inst;
}

async function mount3DGlassHeroCard(host: HTMLElement): Promise<void> {
  const card = host.createDiv({ cls: "fastviz fastviz-plot3d fv-hero-3d-card" });
  const header = card.createDiv({ cls: "fastviz-header fv-hero-3d-header" });
  const meta = header.createDiv({ cls: "fastviz-header-meta" });
  meta.createSpan({ cls: "fastviz-title", text: "Liquid Glass 3D (plot3d)" });
  const tb = header.createDiv({ cls: "fastviz-toolbar" });
  const styleBtn = tb.createEl("button", { cls: "fastviz-tool-button", attr: { type: "button" } });
  const dot = styleBtn.createSpan({ cls: "fastviz-swatch-dot" });
  dot.setCssProps({ "--fv-swatch-color": "#0284c7" });
  styleBtn.createSpan({ text: "Style" });
  const resetBtn = tb.createEl("button", { cls: "fastviz-tool-button", attr: { type: "button" } });
  resetBtn.createSpan({ text: "Reset" });

  const stage = card.createDiv({ cls: "fv-hero-3d-stage" });
  const canvas = stage.createEl("canvas", { cls: "fv-hero-3d-canvas" }) as HTMLCanvasElement;

  const img = new Image();
  img.src = "/assets/preview-3d-finishes.png";
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error("Failed to load preview-3d-finishes.png"));
  });

  // Top-left 3D stage inside preview-3d-finishes.png (790x554): excludes the top header bar (y < 52)
  const sx = 15;
  const sy = 50;
  const sw = 372;
  const sh = 219;
  canvas.width = sw * 2;
  canvas.height = sh * 2;
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);

  const footer = card.createDiv({ cls: "fv-hero-3d-footer" });
  footer.createSpan({ cls: "fv-hero-3d-chip", text: "Finish: Liquid Glass (PBR)" });
  footer.createSpan({ cls: "fv-hero-3d-chip", text: "Contours + Floor Projection" });
}

// ── 5. Scene Definitions ─────────────────────────────────────────────────────
async function waitSettled(): Promise<void> {
  if (document.fonts && document.fonts.ready) {
    await document.fonts.ready;
  }
  for (let i = 0; i < 6; i += 1) {
    await new Promise<void>((r) => requestAnimationFrame(() => r()));
  }
  await new Promise<void>((r) => setTimeout(r, 120));
  for (let i = 0; i < 3; i += 1) {
    await new Promise<void>((r) => requestAnimationFrame(() => r()));
  }
}

async function renderScene(sceneId: string): Promise<{ x: number; y: number; width: number; height: number }> {
  disposeAll();
  setActiveLocale("en");

  const root = document.getElementById("capture-root")!;
  root.replaceChildren();
  root.className = "fv-capture-frame";

  if (sceneId === "preview-hero-overview") {
    root.classList.add("fv-layout-hero");
    const grid = root.createDiv({ cls: "fv-hero-grid" });

    const c1 = grid.createDiv({ cls: "fv-slot" });
    mountPlot2DCard(c1, [
      "title: Midpoint Riemann Sum ∫ sin(x) dx",
      "style: fresh",
      "x: [-0.35, 3.55]",
      "yRange: [-0.22, 1.32]",
      "y:",
      "  - { expr: sin(x), color: sky, width: 2.5, label: sin(x) }",
      "riemann:",
      "  expr: sin(x)",
      "  domain: [0, pi]",
      "  n: N",
      "  method: midpoint",
      "params:",
      "  N: { min: 4, max: 64, value: 14, step: 1 }",
      "height: 230",
    ].join("\\n"), "hero-riemann", true);

    const c2 = grid.createDiv({ cls: "fv-slot fv-slot-3d" });
    await mount3DGlassHeroCard(c2);

    const c3 = grid.createDiv({ cls: "fv-slot" });
    await mountTemplateCard(c3, "venn", [
      "title: SQL JOIN Semantics",
      "style: fresh",
      "universe: { label: \\"U (All Rows)\\", size: 200 }",
      "sets:",
      "  - { id: A, label: \\"Orders\\", size: 120 }",
      "  - { id: B, label: \\"Customers\\", size: 90 }",
      "intersections:",
      "  \\"A & B\\": { size: 45, label: \\"Matched\\" }",
      "highlight: \\"A & B\\"",
      "presets: sql-join",
      "height: 215",
    ].join("\\n"));

    const c4 = grid.createDiv({ cls: "fv-slot" });
    await mountTemplateCard(c4, "tree", [
      "@heap",
      "title: Max-Heap Dual View",
      "style: ocean",
      "nodes: [50, 35, 42, 18, 26, 30, 15]",
      "height: 250",
    ].join("\\n"));

    const c5 = grid.createDiv({ cls: "fv-slot" });
    await mountTemplateCard(c5, "mem", [
      "@bitfield",
      "title: IEEE 754 fp32 Bitfield",
      "style: fresh",
      "preset: ieee754-fp32",
      "floatValue: 3.1415927",
      "height: 200",
    ].join("\\n"));

    const c6 = grid.createDiv({ cls: "fv-slot" });
    await mountTemplateCard(c6, "matrix", [
      "@transform",
      "title: 2D Linear Transform",
      "style: fresh",
      "matrix: [[2, -1], [-1, 2]]",
      "vectors: [{ x: 1, y: 0.5, label: v }]",
      "initialT: 1",
      "range: 4.8",
      "height: 250",
    ].join("\\n"));
  } else if (sceneId === "preview-2d-calculus-field") {
    root.classList.add("fv-layout-dual");
    const grid = root.createDiv({ cls: "fv-dual-grid" });

    const left = grid.createDiv({ cls: "fv-slot" });
    mountPlot2DCard(left, [
      "title: Riemann Sum ∫ sin(x) dx",
      "style: fresh",
      "x: [-0.4, 3.6]",
      "yRange: [-0.25, 1.35]",
      "y:",
      "  - { expr: sin(x), color: sky, width: 2.5, label: sin(x) }",
      "riemann:",
      "  expr: sin(x)",
      "  domain: [0, pi]",
      "  n: N",
      "  method: midpoint",
      "params:",
      "  N: { min: 4, max: 64, value: 14, step: 1 }",
      "height: 300",
    ].join("\\n"), "dual-riemann");

    const right = grid.createDiv({ cls: "fv-slot" });
    mountPlot2DCard(right, [
      "title: Damped Oscillator Phase",
      "style: sunset",
      "x: [-3, 3]",
      "yRange: [-3, 3]",
      "vectorField:",
      "  dx: y",
      "  dy: -x - c * y",
      "  density: 13",
      "  streamlines: true",
      "  seeds:",
      "    - [2.3, 0]",
      "    - [-2.3, 0]",
      "    - [0, 2.3]",
      "params:",
      "  c: { min: 0, max: 1.5, value: 0.25, step: 0.05 }",
      "height: 300",
    ].join("\\n"), "dual-phase");
  } else if (sceneId === "preview-venn-euler") {
    root.classList.add("fv-layout-dual");
    const grid = root.createDiv({ cls: "fv-dual-grid" });

    const left = grid.createDiv({ cls: "fv-slot" });
    await mountTemplateCard(left, "venn", [
      "title: SQL JOIN Semantics",
      "style: fresh",
      "universe: { label: \\"U (All Rows)\\", size: 200 }",
      "sets:",
      "  - { id: A, label: \\"Orders (A)\\", size: 120 }",
      "  - { id: B, label: \\"Customers (B)\\", size: 90 }",
      "intersections:",
      "  \\"A & B\\": { size: 45, label: \\"Matched\\" }",
      "highlight: \\"A & B\\"",
      "presets: sql-join",
      "height: 295",
    ].join("\\n"));

    const right = grid.createDiv({ cls: "fv-slot" });
    await mountTemplateCard(right, "venn", [
      "@euler",
      "title: Area-Proportional Euler (@euler)",
      "style: sunset",
      "sets:",
      "  - { id: ML, label: \\"Machine Learning\\", size: 120 }",
      "  - { id: DL, label: \\"Deep Learning\\", size: 48 }",
      "  - { id: Sys, label: \\"Systems Eng\\", size: 64 }",
      "intersections:",
      "  \\"ML & DL\\": 48",
      "  \\"ML & Sys\\": 26",
      "  \\"DL & Sys\\": 14",
      "  \\"ML & DL & Sys\\": 14",
      "height: 325",
    ].join("\\n"));
  } else if (sceneId === "preview-tree-structures") {
    root.classList.add("fv-layout-dual");
    const grid = root.createDiv({ cls: "fv-dual-grid" });

    const left = grid.createDiv({ cls: "fv-slot" });
    await mountTemplateCard(left, "tree", [
      "@rbtree",
      "title: Red-Black Tree (@rbtree)",
      "style: fresh",
      "nodes: [\\"13:B\\", \\"8:R\\", \\"17:R\\", \\"1:B\\", \\"11:B\\", \\"15:B\\", \\"25:B\\", null, \\"6:R*\\", null, null, null, null, \\"22:R\\", \\"27:R\\"]",
      "height: 300",
    ].join("\\n"));

    const right = grid.createDiv({ cls: "fv-slot" });
    await mountTemplateCard(right, "tree", [
      "@heap",
      "title: Max-Heap Dual View (@heap)",
      "style: ocean",
      "nodes: [50, 35, 42, 18, 26, 30, 15]",
      "height: 300",
    ].join("\\n"));
  } else if (sceneId === "preview-ds-automata") {
    root.classList.add("fv-layout-dual");
    const grid = root.createDiv({ cls: "fv-dual-grid" });

    const left = grid.createDiv({ cls: "fv-slot" });
    await mountTemplateCard(left, "ds", [
      "@fsm",
      "title: DFA String Simulator (@fsm)",
      "-> q0",
      "((q2))",
      "q0 -> q1: a",
      "q1 -> q1: b",
      "q1 -> q2: a",
      "input: \\"abba\\"",
    ].join("\\n"));

    // Advance FSM step player to the final accepted state (Step 5 / 5 -> q2 highlighted!)
    const nextBtn = Array.from(left.querySelectorAll("button")).find((btn) =>
      (btn.textContent ?? "").includes("Next"),
    );
    if (nextBtn) {
      for (let i = 0; i < 4; i += 1) {
        nextBtn.click();
      }
    }

    const right = grid.createDiv({ cls: "fv-slot" });
    await mountTemplateCard(right, "ds", [
      "type: hash-table",
      "title: Chaining Hash Table (mod 5)",
      "style: ocean",
      "mode: chaining",
      "size: 5",
      "buckets:",
      "  0: [\\"k0:10\\", \\"k5:55\\"]",
      "  1: [\\"k1:21\\"]",
      "  3: [\\"k3:33\\", \\"k8:88\\", \\"k13:13\\"]",
      "  4: [\\"k4:42\\"]",
      "height: 295",
    ].join("\\n"));
  } else if (sceneId === "preview-mem-systems") {
    root.classList.add("fv-layout-dual-wide");
    const grid = root.createDiv({ cls: "fv-dual-grid" });

    const left = grid.createDiv({ cls: "fv-slot" });
    await mountTemplateCard(left, "mem", [
      "@bitfield",
      "title: IEEE 754 Single-Precision (fp32)",
      "style: fresh",
      "preset: ieee754-fp32",
      "floatValue: 3.1415927",
      "height: 255",
    ].join("\\n"));

    const right = grid.createDiv({ cls: "fv-slot" });
    await mountTemplateCard(right, "mem", [
      "@struct",
      "struct Packet {",
      "  char tag;",
      "  int id;",
      "  short flags;",
      "  double score;",
      "}",
    ].join("\\n"));

    // Click "Compare Optimal Reorder" so both Declared Order (24 B) & Optimal Reorder (16 B) fit side-by-side!
    const compareBtn = right.querySelector<HTMLButtonElement>('[data-mem-action="compare-optimal"]');
    compareBtn?.click();
  } else if (sceneId === "preview-matrix-transform") {
    root.classList.add("fv-layout-dual");
    const grid = root.createDiv({ cls: "fv-dual-grid" });

    const left = grid.createDiv({ cls: "fv-slot" });
    await mountTemplateCard(left, "matrix", [
      "@transform",
      "title: 2D Linear Transform (@transform)",
      "style: fresh",
      "matrix: [[2, -1], [-1, 2]]",
      "vectors: [{ x: 1, y: 0.5, label: v }]",
      "initialT: 1",
      "height: 320",
    ].join("\\n"));

    const right = grid.createDiv({ cls: "fv-slot" });
    await mountTemplateCard(right, "matrix", [
      "title: Transformer Self-Attention Weights",
      "heatmap: true",
      "colormap: viridis",
      "rowLabels: [\\"[CLS]\\", \\"The\\", \\"cat\\", \\"sat\\"]",
      "colLabels: [\\"[CLS]\\", \\"The\\", \\"cat\\", \\"sat\\"]",
      "data:",
      "  - [0.55, 0.15, 0.20, 0.10]",
      "  - [0.10, 0.62, 0.22, 0.06]",
      "  - [0.08, 0.24, 0.56, 0.12]",
      "  - [0.12, 0.08, 0.34, 0.46]",
      "height: 320",
    ].join("\\n"));
  } else {
    throw new Error("Unknown sceneId: " + sceneId);
  }

  await waitSettled();
  const rect = root.getBoundingClientRect();
  return {
    x: Math.floor(rect.left),
    y: Math.floor(rect.top),
    width: Math.ceil(rect.width),
    height: Math.ceil(rect.height),
  };
}

installObsidianDomHelpers();
(window as unknown as Record<string, unknown>).__renderScene = renderScene;
`;

const HTML_TEMPLATE = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>FastViz README Preview Renderer</title>
  <link rel="stylesheet" href="/styles.css" />
  <style>
    :root {
      /* Authentic Obsidian Default Light theme tokens */
      --background-primary: #ffffff;
      --background-primary-alt: #f8fafc;
      --background-secondary: #f1f5f9;
      --background-modifier-border: #e2e8f0;
      --background-modifier-hover: rgba(15, 23, 42, 0.06);
      --background-modifier-error: #dc2626;
      --text-normal: #1e293b;
      --text-muted: #64748b;
      --text-faint: #94a3b8;
      --text-on-accent: #ffffff;
      --text-error: #dc2626;
      --interactive-accent: #0284c7;
      --font-interface: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", "Segoe UI", Roboto, sans-serif;
      --font-monospace: ui-monospace, "SF Mono", Menlo, Monaco, Consolas, monospace;
    }

    * {
      box-sizing: border-box;
    }

    html, body {
      margin: 0;
      padding: 0;
      background: #e9eff6;
      color: var(--text-normal);
      font-family: var(--font-interface);
      -webkit-font-smoothing: antialiased;
      -moz-osx-font-smoothing: grayscale;
    }

    .fv-capture-frame {
      display: inline-block;
      padding: 18px;
      background: linear-gradient(135deg, #edf2f7 0%, #e4ecf5 100%);
      border-radius: 16px;
    }

    .fv-layout-hero {
      width: 1320px;
    }

    .fv-layout-dual {
      width: 1260px;
    }

    .fv-layout-dual-wide {
      width: 1320px;
    }

    .fv-hero-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 15px;
      align-items: stretch;
    }

    .fv-dual-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 16px;
      align-items: stretch;
    }

    .fv-slot {
      min-width: 0;
      display: flex;
      flex-direction: column;
    }

    .fv-slot > .fastviz {
      margin: 0;
      flex: 1 1 auto;
      display: flex;
      flex-direction: column;
      box-shadow: 0 4px 16px rgba(15, 23, 42, 0.06), 0 1px 3px rgba(15, 23, 42, 0.04);
      border-radius: 12px;
      overflow: hidden;
    }

    .fv-slot > .fastviz > .fastviz-stage {
      flex: 1 1 auto;
    }

    /* Keep card headers razor-sharp on a single line across both dual & hero grids */
    .fastviz-header {
      flex-wrap: nowrap;
      gap: 8px;
      padding: 9px 12px;
    }
    .fastviz-header-meta {
      min-width: 0;
      flex: 1 1 auto;
      overflow: hidden;
    }
    .fastviz-title {
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      font-size: 13.5px;
    }
    .fastviz-subtitle {
      display: none;
    }
    .fastviz-toolbar {
      flex-shrink: 0;
      flex-wrap: nowrap;
      gap: 5px;
    }
    .fastviz-tool-button {
      padding: 4px 7px;
      font-size: 11.5px;
      gap: 4px;
    }

    /* Hide floating bottom-left hint pills in static screenshots so axes stay 100% crisp */
    .fastviz-hint {
      display: none;
    }

    /* Compact hero bento toolbar: keep Style + Reset so 3-col headers never crowd */
    .fv-layout-hero .fastviz-header {
      padding: 8px 10px;
    }
    .fv-layout-hero .fastviz-title {
      font-size: 12.5px;
    }
    .fv-layout-hero .fastviz-toolbar > .fastviz-tool-button:nth-child(n + 3) {
      display: none;
    }
    .fv-layout-hero .fastviz-toolbar > .fastviz-appearance + .fastviz-tool-button + .fastviz-tool-button {
      display: none;
    }
    .fv-layout-hero .fastviz-readout-bar {
      padding: 6px 10px;
      gap: 5px;
    }
    .fv-layout-hero .fastviz-readout-item {
      font-size: 11px;
      padding: 2px 6px;
    }
    .fv-layout-hero .fastviz-params {
      padding: 7px 10px;
      gap: 6px;
    }
    .fv-layout-hero .fastviz-param-preset-btn {
      font-size: 10.5px;
      padding: 3px 7px;
    }

    /* Hero 3D Liquid Glass card styled seamlessly as a dark FastViz 3D card */
    .fv-hero-3d-card {
      background: #141923;
      border-color: #243043;
      color: #e2e8f0;
    }
    .fv-hero-3d-header {
      background: #18202c;
      border-bottom: 1px solid #243043;
    }
    .fv-hero-3d-header .fastviz-title {
      color: #f1f5f9;
    }
    .fv-hero-3d-header .fastviz-tool-button {
      background: #1f2937;
      border-color: #334155;
      color: #cbd5e1;
    }
    .fv-hero-3d-stage {
      flex: 1 1 auto;
      display: flex;
      align-items: center;
      justify-content: center;
      background: #141923;
      overflow: hidden;
      padding: 6px;
      min-height: 220px;
    }
    .fv-hero-3d-canvas {
      width: 100%;
      height: 100%;
      object-fit: contain;
      display: block;
    }
    .fv-hero-3d-footer {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      padding: 8px 10px;
      background: #18202c;
      border-top: 1px solid #243043;
    }
    .fv-hero-3d-chip {
      font-size: 11px;
      font-weight: 500;
      color: #cbd5e1;
      background: #1e293b;
      border: 1px solid #334155;
      border-radius: 6px;
      padding: 3px 8px;
    }
  </style>
</head>
<body>
  <div id="capture-root"></div>
  <script type="module" src="/bundle.js"></script>
</body>
</html>
`;

const SCENES = [
  "preview-hero-overview",
  "preview-2d-calculus-field",
  "preview-venn-euler",
  "preview-tree-structures",
  "preview-ds-automata",
  "preview-mem-systems",
  "preview-matrix-transform",
];

async function buildBundle() {
  const result = await esbuild.build({
    stdin: {
      contents: HARNESS_TS,
      resolveDir: ROOT,
      loader: "ts",
    },
    bundle: true,
    write: false,
    format: "esm",
    platform: "browser",
    target: "es2022",
    define: {
      __FASTVIZ_DEV__: "false",
    },
  });
  return result.outputFiles[0].text;
}

function startStaticServer(bundleCode) {
  const stylesCss = readFileSync(path.join(ROOT, "styles.css"), "utf8");
  const finishesPng = readFileSync(path.join(OUT_DIR, "preview-3d-finishes.png"));

  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const url = (req.url ?? "/").split("?")[0];
      if (url === "/" || url === "/index.html") {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(HTML_TEMPLATE);
        return;
      }
      if (url === "/styles.css") {
        res.writeHead(200, { "Content-Type": "text/css; charset=utf-8" });
        res.end(stylesCss);
        return;
      }
      if (url === "/bundle.js") {
        res.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8" });
        res.end(bundleCode);
        return;
      }
      if (url === "/assets/preview-3d-finishes.png") {
        res.writeHead(200, { "Content-Type": "image/png" });
        res.end(finishesPng);
        return;
      }
      res.writeHead(404);
      res.end("Not found");
    });
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
  });
}

function launchChrome(chromePath, userDataDir) {
  return new Promise((resolve, reject) => {
    const args = [
      "--headless=new",
      "--disable-gpu",
      "--no-sandbox",
      "--disable-dev-shm-usage",
      "--disable-extensions",
      "--hide-scrollbars",
      "--mute-audio",
      "--remote-debugging-port=0",
      `--user-data-dir=${userDataDir}`,
      "--window-size=1500,1200",
      "--force-device-scale-factor=2",
      "about:blank",
    ];
    const proc = spawn(chromePath, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stderrBuf = "";
    let resolved = false;

    const timer = setTimeout(() => {
      if (!resolved) {
        proc.kill("SIGKILL");
        reject(new Error(`Timed out waiting for Chrome DevTools URL.\nStderr:\n${stderrBuf}`));
      }
    }, 15_000);

    proc.stderr.on("data", (chunk) => {
      stderrBuf += chunk.toString("utf8");
      const match = /DevTools listening on (ws:\/\/[^\s]+)/.exec(stderrBuf);
      if (match && !resolved) {
        resolved = true;
        clearTimeout(timer);
        const wsUrl = new URL(match[1]);
        resolve({ proc, debugPort: Number(wsUrl.port) });
      }
    });

    proc.on("exit", (code) => {
      if (!resolved) {
        clearTimeout(timer);
        reject(new Error(`Chrome exited prematurely with code ${code}.\nStderr:\n${stderrBuf}`));
      }
    });
  });
}

class CdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.nextId = 1;
    this.pending = new Map();
    this.eventWaiters = [];
    this.ws = null;
  }

  async connect() {
    await new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;
      ws.addEventListener("open", () => resolve());
      ws.addEventListener("error", (err) => reject(err));
      ws.addEventListener("message", (ev) => {
        const msg = JSON.parse(String(ev.data));
        if (typeof msg.id === "number") {
          const entry = this.pending.get(msg.id);
          if (entry) {
            this.pending.delete(msg.id);
            if (msg.error) entry.reject(new Error(`CDP ${entry.method}: ${msg.error.message}`));
            else entry.resolve(msg.result);
          }
        } else if (typeof msg.method === "string") {
          for (let i = this.eventWaiters.length - 1; i >= 0; i -= 1) {
            const waiter = this.eventWaiters[i];
            if (waiter.method === msg.method) {
              this.eventWaiters.splice(i, 1);
              waiter.resolve(msg.params);
            }
          }
        }
      });
    });
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { method, resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  waitForEvent(method, timeoutMs = 15_000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Timed out waiting for CDP event ${method}`));
      }, timeoutMs);
      this.eventWaiters.push({
        method,
        resolve: (params) => {
          clearTimeout(timer);
          resolve(params);
        },
      });
    });
  }

  close() {
    try { this.ws?.close(); } catch { /* ignore */ }
  }
}

async function getPageWsUrl(debugPort) {
  const res = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
  const targets = await res.json();
  const page = targets.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
  if (!page) throw new Error("No inspectable Chrome page target found.");
  return page.webSocketDebuggerUrl;
}

async function main() {
  mkdirSync(OUT_DIR, { recursive: true });
  const chromePath = findChromeBinary();
  console.log(`[preview] Bundling FastViz harness with esbuild...`);
  const bundleCode = await buildBundle();
  console.log(`[preview] Harness bundled (${(bundleCode.length / 1024).toFixed(1)} KB)`);

  const { server, port } = await startStaticServer(bundleCode);
  const userDataDir = mkdtempSync(path.join(os.tmpdir(), "fastviz-chrome-"));
  let chromeProc = null;
  let cdp = null;

  try {
    console.log(`[preview] Launching Headless Chrome (${chromePath})...`);
    const launched = await launchChrome(chromePath, userDataDir);
    chromeProc = launched.proc;

    const wsUrl = await getPageWsUrl(launched.debugPort);
    cdp = new CdpClient(wsUrl);
    await cdp.connect();

    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 1520,
      height: 1200,
      deviceScaleFactor: 2,
      mobile: false,
    });

    const loaded = cdp.waitForEvent("Page.loadEventFired");
    await cdp.send("Page.navigate", { url: `http://127.0.0.1:${port}/` });
    await loaded;

    const readyRes = await cdp.send("Runtime.evaluate", {
      expression: `new Promise((resolve, reject) => {
        const start = Date.now();
        (function poll() {
          if (typeof window.__renderScene === "function") return resolve(true);
          if (Date.now() - start > 10000) return reject(new Error("Harness never initialized"));
          setTimeout(poll, 30);
        })();
      })`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (readyRes.exceptionDetails) {
      throw new Error(`Harness init error: ${readyRes.exceptionDetails.text}`);
    }

    for (const sceneId of SCENES) {
      const evalRes = await cdp.send("Runtime.evaluate", {
        expression: `window.__renderScene(${JSON.stringify(sceneId)})`,
        awaitPromise: true,
        returnByValue: true,
      });
      if (evalRes.exceptionDetails) {
        const desc = evalRes.exceptionDetails.exception?.description ?? evalRes.exceptionDetails.text;
        throw new Error(`Scene ${sceneId} failed: ${desc}`);
      }
      const box = evalRes.result.value;
      const vpW = Math.max(1520, Math.ceil(box.x + box.width + 40));
      const vpH = Math.max(1200, Math.ceil(box.y + box.height + 40));
      await cdp.send("Emulation.setDeviceMetricsOverride", {
        width: vpW,
        height: vpH,
        deviceScaleFactor: 2,
        mobile: false,
      });
      await new Promise((r) => setTimeout(r, 80));

      const shot = await cdp.send("Page.captureScreenshot", {
        format: "png",
        fromSurface: true,
        clip: {
          x: box.x,
          y: box.y,
          width: box.width,
          height: box.height,
          scale: 1,
        },
      });
      const outPath = path.join(OUT_DIR, `${sceneId}.png`);
      const rawBuf = Buffer.from(shot.data, "base64");
      const optBuf = optimizeOpaquePng(rawBuf);
      writeFileSync(outPath, optBuf);
      const rawKb = (rawBuf.length / 1024).toFixed(1);
      const optKb = (statSync(outPath).size / 1024).toFixed(1);
      console.log(`[preview] ✓ ${path.relative(ROOT, outPath)} (${box.width}×${box.height} CSS px @2x, ${optKb} KB, was ${rawKb} KB)`);
    }
  } finally {
    cdp?.close();
    if (chromeProc) {
      chromeProc.kill("SIGTERM");
    }
    server.close();
    try {
      rmSync(userDataDir, { recursive: true, force: true });
    } catch { /* ignore */ }
  }
}

main().catch((err) => {
  console.error("[preview] FAILED:", err);
  process.exit(1);
});
