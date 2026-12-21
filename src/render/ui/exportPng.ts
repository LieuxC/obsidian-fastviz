import { createSvgElement } from "../svg/svgUtil";

export class ClipboardImageUnsupportedError extends Error {
  constructor(message = "当前环境不支持图片剪贴板写入。") {
    super(message);
    this.name = "ClipboardImageUnsupportedError";
  }
}

export interface ExportLegendEntry {
  label: string;
  color: string;
  dash?: string;
}

export interface ExportColorbarSpec {
  label?: string;
  minLabel: string;
  maxLabel: string;
  stops: readonly string[];
}

export interface ExportAnnotationSnapshot {
  title?: string;
  subtitle?: string;
  legend?: readonly ExportLegendEntry[];
  colorbars?: readonly ExportColorbarSpec[];
  units?: string;
  warnings?: readonly string[];
  step?: string;
  readouts?: readonly string[];
}

export interface CompositeExportOptions {
  backgroundColor?: string;
  textColor?: string;
  mutedColor?: string;
  borderColor?: string;
  fontFamily?: string;
  scale?: number;
  maxPixels?: number;
  annotation?: ExportAnnotationSnapshot;
}

export interface CompositeExportResult {
  blob: Blob;
  width: number;
  height: number;
  scale: number;
  downgraded: boolean;
}

const DEFAULT_MAX_EXPORT_PIXELS = 16_777_216;
const TRANSIENT_SVG_SELECTOR = ".fastviz-crosshair, .fastviz-snap-halo, .fastviz-snap-dot, .fastviz-curve-glow, [data-export-ignore='true']";

const SVG_INLINE_STYLE_PROPERTIES = [
  "stroke",
  "stroke-width",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-dasharray",
  "fill",
  "fill-opacity",
  "stroke-opacity",
  "font-family",
  "font-size",
  "font-weight",
  "text-anchor",
  "dominant-baseline",
  "paint-order",
  "opacity",
] as const;

function releaseCanvas(canvas: HTMLCanvasElement | null | undefined): void {
  if (canvas === null || canvas === undefined) return;
  canvas.width = 0;
  canvas.height = 0;
}

function parseColorStops(css: string): string[] {
  const matches = css.match(/#[0-9a-fA-F]{3,8}|rgba?\([^)]+\)|hsla?\([^)]+\)/g);
  return matches !== null && matches.length >= 2 ? matches : ["#3b82f6", "#f59e0b"];
}

function isHiddenNode(el: HTMLElement | null): boolean {
  for (let cur = el; cur !== null; cur = cur.parentElement) if (cur.hidden) return true;
  return false;
}

function readVisibleText(root: HTMLElement, selector: string): string | undefined {
  const el = root.querySelector<HTMLElement>(selector);
  return el !== null && !isHiddenNode(el) ? el.textContent?.trim() || undefined : undefined;
}

export function collectCardAnnotationSnapshot(cardRoot: HTMLElement): ExportAnnotationSnapshot {
  const title = readVisibleText(cardRoot, ".fastviz-title");
  const subtitle = readVisibleText(cardRoot, ".fastviz-subtitle");
  const step = readVisibleText(cardRoot, ".fastviz-step-caption-title");

  const legend: ExportLegendEntry[] = [];
  for (const chip of Array.from(cardRoot.querySelectorAll<HTMLElement>(".fastviz-legend-chip"))) {
    if (isHiddenNode(chip) || chip.classList.contains("is-muted") || chip.classList.contains("is-hidden") || chip.getAttribute("aria-pressed") === "false") continue;
    const label = (chip.querySelector<HTMLElement>(".fastviz-legend-text")?.textContent ?? chip.textContent ?? "").replace(/^⊘\s*/, "").trim();
    if (!label) continue;
    const line = chip.querySelector("line");
    const dashRaw = chip.dataset.dashArray ?? line?.getAttribute("stroke-dasharray") ?? undefined;
    const dash = dashRaw && dashRaw !== "solid" && dashRaw !== "none" ? dashRaw : undefined;
    legend.push({ label, color: chip.dataset.seriesColor ?? line?.getAttribute("stroke") ?? chip.dataset.swatchCss ?? "#4C78A8", dash });
  }

  const colorbars: ExportColorbarSpec[] = [];
  for (const cb of Array.from(cardRoot.querySelectorAll<HTMLElement>(".fastviz-colorbar"))) {
    if (isHiddenNode(cb) || cb.getAttribute("aria-hidden") === "true") continue;
    const labels = Array.from(cb.querySelectorAll<HTMLElement>(".fastviz-colorbar-label"));
    colorbars.push({
      label: cb.getAttribute("aria-label") ?? undefined,
      minLabel: labels[0]?.textContent?.trim() ?? "",
      maxLabel: labels[1]?.textContent?.trim() ?? "",
      stops: parseColorStops(cb.dataset.gradientCss ?? ""),
    });
  }

  const warnings: string[] = [];
  for (const el of Array.from(cardRoot.querySelectorAll<HTMLElement>(".fastviz-approx-banner,.fastviz-implicit-banner,.fastviz-fill-warning,.fastviz-venn-notice,.fastviz-pipeline-diagnostics"))) {
    const txt = !isHiddenNode(el) ? el.textContent?.trim() ?? "" : "";
    if (txt && !warnings.includes(txt)) warnings.push(txt);
  }

  const readouts = Array.from(cardRoot.querySelectorAll<HTMLElement>(".fastviz-readout-item"))
    .filter((el) => !isHiddenNode(el))
    .map((el) => {
      const k = el.querySelector<HTMLElement>(".fastviz-readout-label")?.textContent?.trim();
      const v = el.querySelector<HTMLElement>(".fastviz-readout-value")?.textContent?.trim();
      return k && v ? `${k}: ${v}` : (el.textContent?.replace(/\s+/g, " ").trim() ?? "");
    })
    .filter(Boolean);

  return {
    ...(title ? { title } : {}),
    ...(subtitle ? { subtitle } : {}),
    ...(legend.length > 0 ? { legend } : {}),
    ...(colorbars.length > 0 ? { colorbars } : {}),
    ...(warnings.length > 0 ? { warnings } : {}),
    ...(step ? { step } : {}),
    ...(readouts.length > 0 ? { readouts } : {}),
  };
}

function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob((blob) => {
        if (blob === null) reject(new Error("浏览器未能生成 PNG 数据。"));
        else resolve(blob);
      }, "image/png");
    } catch (error) {
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
}

function measureSvgDimensions(svg: SVGSVGElement): { width: number; height: number } {
  const viewBox = svg.viewBox?.baseVal;
  const width = Math.max(1, Math.round(svg.clientWidth || viewBox?.width || Number(svg.getAttribute("width")) || 640));
  const height = Math.max(1, Math.round(svg.clientHeight || viewBox?.height || Number(svg.getAttribute("height")) || 320));
  return { width, height };
}

export function serializeSvgStandalone(svg: SVGSVGElement, backgroundColor?: string): string {
  const doc = svg.ownerDocument;
  const view = doc.defaultView;
  const { width, height } = measureSvgDimensions(svg);
  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("width", String(width));
  clone.setAttribute("height", String(height));

  const originalElements = [svg, ...Array.from(svg.querySelectorAll("*"))];
  const clonedElements = [clone, ...Array.from(clone.querySelectorAll("*"))];
  if (view !== null && typeof view.getComputedStyle === "function") {
    originalElements.forEach((original, index) => {
      const copy = clonedElements[index];
      if (copy === undefined) return;
      const style = view.getComputedStyle(original);
      for (const property of SVG_INLINE_STYLE_PROPERTIES) {
        const value = style.getPropertyValue(property);
        if (value.length > 0) copy.setAttribute(property, value);
      }
    });
  }

  for (const transient of Array.from(clone.querySelectorAll(TRANSIENT_SVG_SELECTOR))) {
    transient.remove();
  }

  if (backgroundColor !== undefined && backgroundColor.length > 0) {
    const bgRect = createSvgElement("rect");
    bgRect.setAttribute("x", "0");
    bgRect.setAttribute("y", "0");
    bgRect.setAttribute("width", String(width));
    bgRect.setAttribute("height", String(height));
    bgRect.setAttribute("fill", backgroundColor);
    clone.insertBefore(bgRect, clone.firstChild);
  }

  return new XMLSerializer().serializeToString(clone);
}

async function resolveDrawSource(
  source: HTMLDivElement | HTMLCanvasElement | Blob,
  urlsToRevoke: string[],
): Promise<{ drawSource: HTMLImageElement | HTMLCanvasElement; width: number; height: number }> {
  if (source instanceof Blob) {
    const url = URL.createObjectURL(source);
    urlsToRevoke.push(url);
    const img = await decodeImageFromUrl(url);
    return { drawSource: img, width: Math.max(1, img.naturalWidth || img.width), height: Math.max(1, img.naturalHeight || img.height) };
  }
  if (source.tagName.toLowerCase() === "canvas") {
    const c = source as HTMLCanvasElement;
    return { drawSource: c, width: Math.max(1, c.clientWidth || c.width), height: Math.max(1, c.clientHeight || c.height) };
  }
  const svg = source.querySelector("svg");
  if (svg !== null) {
    const dims = measureSvgDimensions(svg);
    const url = URL.createObjectURL(new Blob([serializeSvgStandalone(svg)], { type: "image/svg+xml;charset=utf-8" }));
    urlsToRevoke.push(url);
    return { drawSource: await decodeImageFromUrl(url), width: dims.width, height: dims.height };
  }
  const img = source.querySelector("img");
  if (img !== null) {
    if (typeof img.decode === "function") await img.decode();
    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    if (width <= 0 || height <= 0) throw new Error("静态快照尚未加载，无法导出 PNG。");
    return { drawSource: img, width, height };
  }
  const c = source.querySelector("canvas");
  if (c === null) throw new Error("找不到可导出的静态图像。");
  return { drawSource: c, width: Math.max(1, c.clientWidth || c.width), height: Math.max(1, c.clientHeight || c.height) };
}

export async function exportStaticLayerPng(layer: HTMLDivElement, backgroundColor?: string): Promise<Blob> {
  const sourceCanvas = layer.querySelector("svg") === null && layer.querySelector("img") === null
    ? layer.querySelector("canvas")
    : null;
  if (sourceCanvas !== null) return canvasToPngBlob(sourceCanvas, backgroundColor);
  const urls: string[] = [];
  const canvas = createEl("canvas");
  try {
    const { drawSource, width, height } = await resolveDrawSource(layer, urls);
    const scale = layer.querySelector("svg") !== null ? Math.min(layer.ownerDocument.defaultView?.devicePixelRatio ?? 1, 2) : 1;
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext("2d");
    if (ctx === null) throw new Error("无法创建 PNG 导出上下文。");
    if (scale !== 1) ctx.scale(scale, scale);
    if (backgroundColor) {
      ctx.fillStyle = backgroundColor;
      ctx.fillRect(0, 0, width, height);
    }
    ctx.drawImage(drawSource, 0, 0, width, height);
    return await canvasToBlob(canvas);
  } finally {
    releaseCanvas(canvas);
    for (const u of urls) URL.revokeObjectURL(u);
  }
}

export async function canvasToPngBlob(sourceCanvas: HTMLCanvasElement, backgroundColor?: string): Promise<Blob> {
  if (backgroundColor !== undefined && backgroundColor.length > 0 && sourceCanvas.width > 0 && sourceCanvas.height > 0) {
    const outCanvas = createEl("canvas");
    try {
      outCanvas.width = sourceCanvas.width;
      outCanvas.height = sourceCanvas.height;
      const context = outCanvas.getContext("2d");
      if (context !== null) {
        context.fillStyle = backgroundColor;
        context.fillRect(0, 0, outCanvas.width, outCanvas.height);
        context.drawImage(sourceCanvas, 0, 0);
        return await canvasToBlob(outCanvas);
      }
    } finally {
      releaseCanvas(outCanvas);
    }
  }
  return canvasToBlob(sourceCanvas);
}

async function decodeImageFromUrl(url: string): Promise<HTMLImageElement> {
  const image = createEl("img");
  image.src = url;
  if (typeof image.decode === "function") await image.decode();
  else {
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("图像无法读取。"));
    });
  }
  return image;
}

function wrapTextLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.split(/(\s+)/);
  const lines: string[] = [];
  let line = "";
  for (const token of words) {
    const candidate = line + token;
    if (line.length > 0 && ctx.measureText(candidate).width > maxWidth) {
      lines.push(line.trimEnd());
      line = token.trimStart();
    } else {
      line = candidate;
    }
  }
  if (line.trim().length > 0) lines.push(line.trimEnd());
  return lines.length > 0 ? lines : [text];
}

export async function composeAnnotatedPng(
  source: HTMLDivElement | HTMLCanvasElement | Blob,
  options: CompositeExportOptions = {},
): Promise<CompositeExportResult> {
  const doc = source instanceof Blob ? null : (source.ownerDocument ?? null);
  const ownerWin = doc?.defaultView ?? (typeof window !== "undefined" ? window : null);
  if (doc !== null && "fonts" in doc && doc.fonts !== undefined && typeof doc.fonts.ready?.then === "function") {
    try { await doc.fonts.ready; } catch { /* Ignore font-loading errors. */ }
  }

  const urlsToRevoke: string[] = [];
  let outCanvas: HTMLCanvasElement | null = null;
  try {
    const { drawSource, width: figW, height: figH } = await resolveDrawSource(source, urlsToRevoke);

    const ann = options.annotation ?? {};
    const pad = 16;
    const contentW = Math.max(320, figW);
    const totalW = contentW + pad * 2;
    const fontFamily = options.fontFamily || "system-ui, -apple-system, sans-serif";
    const bg = options.backgroundColor || "#ffffff";
    const textColor = options.textColor || "#1e293b";
    const mutedColor = options.mutedColor || "#64748b";
    const borderColor = options.borderColor || "#cbd5e1";

    // Build SVG layers cleanly
    const measureCanvas = createEl("canvas");
    const mctx = measureCanvas.getContext("2d");
    const collectWrapped = (font: string, items: readonly string[]): string[] => {
      if (mctx === null || items.length === 0) return [];
      mctx.font = font;
      return items.flatMap((t) => wrapTextLines(mctx, t, contentW));
    };
    const titleLines = collectWrapped(`600 15px ${fontFamily}`, ann.title ? [ann.title] : []);
    const subtitleLines = collectWrapped(`400 12px ${fontFamily}`, ann.subtitle ? [ann.subtitle] : []);
    const warningLines = collectWrapped(`400 11.5px ${fontFamily}`, (ann.warnings ?? []).map((w) => `⚠ ${w}`));
    const metaInputs = [ann.step, ann.units, (ann.readouts?.length ?? 0) > 0 ? ann.readouts!.join("  ·  ") : undefined].filter((v): v is string => Boolean(v));
    const metaLines = collectWrapped(`400 11.5px ${fontFamily}`, metaInputs);
    releaseCanvas(measureCanvas);

    // Legend grid layout
    const legendItems = ann.legend ?? [];
    const legendRows: ExportLegendEntry[][] = [];
    if (legendItems.length > 0) {
      let row: ExportLegendEntry[] = [];
      let rowW = 0;
      for (const item of legendItems) {
        const itemW = Math.min(contentW, 38 + item.label.length * 7.2 + 14);
        if (row.length > 0 && rowW + itemW > contentW) {
          legendRows.push(row);
          row = [item];
          rowW = itemW;
        } else {
          row.push(item);
          rowW += itemW;
        }
      }
      if (row.length > 0) legendRows.push(row);
    }

    const headerH = (titleLines.length > 0 ? titleLines.length * 20 + 4 : 0)
      + (subtitleLines.length > 0 ? subtitleLines.length * 16 + 4 : 0)
      + (titleLines.length > 0 || subtitleLines.length > 0 ? 6 : 0);
    const legendH = legendRows.length > 0 ? legendRows.length * 20 + 8 : 0;
    const colorbarH = (ann.colorbars?.length ?? 0) * 28;
    const metaH = metaLines.length > 0 ? metaLines.length * 16 + 6 : 0;
    const warnH = warningLines.length > 0 ? warningLines.length * 16 + 8 : 0;
    const footerH = legendH + colorbarH + metaH + warnH;
    const totalH = Math.ceil(pad + headerH + figH + (footerH > 0 ? 10 + footerH : 0) + pad);

    const requestedScale = Math.max(1, Math.min(2, options.scale ?? Math.min(ownerWin?.devicePixelRatio || 1, 2)));
    const maxPixels = Math.max(1024, options.maxPixels ?? DEFAULT_MAX_EXPORT_PIXELS);
    let actualScale = requestedScale;
    let downgraded = false;
    if (totalW * actualScale * totalH * actualScale > maxPixels) {
      actualScale = Math.max(0.25, Math.sqrt(maxPixels / (totalW * totalH)));
      downgraded = actualScale < requestedScale - 1e-4;
    }

    outCanvas = createEl("canvas");
    outCanvas.width = Math.max(1, Math.round(totalW * actualScale));
    outCanvas.height = Math.max(1, Math.round(totalH * actualScale));
    const ctx = outCanvas.getContext("2d");
    if (ctx === null) throw new Error("无法创建 PNG 导出上下文。");
    ctx.scale(actualScale, actualScale);

    // Background
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, totalW, totalH);

    // Header
    let y = pad;
    const drawBlock = (lines: string[], font: string, color: string, stepY: number, gapAfter: number): void => {
      if (lines.length === 0) return;
      ctx.fillStyle = color;
      ctx.font = font;
      for (const line of lines) {
        ctx.fillText(line, pad, y, contentW);
        y += stepY;
      }
      y += gapAfter;
    };
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    drawBlock(titleLines, `600 15px ${fontFamily}`, textColor, 20, 4);
    drawBlock(subtitleLines, `400 12px ${fontFamily}`, mutedColor, 16, 4);
    if (headerH > 0) y += 6;

    // Figure centered horizontally
    ctx.drawImage(drawSource, pad + Math.max(0, (contentW - figW) / 2), y, figW, figH);
    y += figH;

    // Footer
    if (footerH > 0) {
      y += 8;
      ctx.strokeStyle = borderColor;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(pad, y);
      ctx.lineTo(pad + contentW, y);
      ctx.stroke();
      y += 8;

      if (legendRows.length > 0) {
        ctx.font = `500 12px ${fontFamily}`;
        ctx.textBaseline = "middle";
        for (const row of legendRows) {
          let x = pad;
          for (const item of row) {
            ctx.save();
            ctx.strokeStyle = item.color;
            ctx.lineWidth = 2.4;
            if (item.dash) {
              const segs = item.dash.split(/[\s,]+/).map(Number).filter((n) => Number.isFinite(n) && n > 0);
              if (segs.length > 0) ctx.setLineDash(segs);
            }
            ctx.beginPath();
            ctx.moveTo(x, y + 8);
            ctx.lineTo(x + 22, y + 8);
            ctx.stroke();
            ctx.restore();
            ctx.fillStyle = textColor;
            ctx.fillText(item.label, x + 28, y + 8, Math.max(40, contentW - (x - pad) - 32));
            x += Math.min(contentW, 38 + item.label.length * 7.2 + 14);
          }
          y += 20;
        }
        y += 4;
      }

      for (const cb of ann.colorbars ?? []) {
        const barW = Math.min(200, Math.max(100, contentW * 0.45));
        ctx.font = `500 11px ${fontFamily}`;
        ctx.textBaseline = "middle";
        ctx.fillStyle = mutedColor;
        const minW = Math.max(32, ctx.measureText(cb.minLabel).width + 8);
        ctx.fillText(cb.minLabel, pad, y + 10);
        const barX = pad + minW;
        const grad = ctx.createLinearGradient(barX, 0, barX + barW, 0);
        cb.stops.forEach((stop, idx) => grad.addColorStop(cb.stops.length > 1 ? idx / (cb.stops.length - 1) : 0, stop));
        ctx.fillStyle = grad;
        ctx.fillRect(barX, y + 5, barW, 10);
        ctx.strokeStyle = borderColor;
        ctx.lineWidth = 1;
        ctx.strokeRect(barX, y + 5, barW, 10);
        ctx.fillStyle = mutedColor;
        ctx.fillText(cb.maxLabel, barX + barW + 8, y + 10);
        y += 28;
      }

      ctx.textBaseline = "top";
      drawBlock(metaLines, `400 11.5px ${fontFamily}`, mutedColor, 16, 4);
      drawBlock(warningLines, `500 11.5px ${fontFamily}`, "#b45309", 16, 0);
    }

    const blob = await canvasToBlob(outCanvas);
    return {
      blob,
      width: outCanvas.width,
      height: outCanvas.height,
      scale: actualScale,
      downgraded,
    };
  } finally {
    releaseCanvas(outCanvas);
    for (const url of urlsToRevoke) URL.revokeObjectURL(url);
  }
}

export async function copyPngBlobToClipboard(blob: Blob): Promise<void> {
  const clipboard = typeof navigator !== "undefined" ? navigator.clipboard : undefined;
  const ClipboardItemCtor = typeof ClipboardItem !== "undefined"
    ? (ClipboardItem as typeof ClipboardItem & { supports?: (type: string) => boolean })
    : undefined;
  if (
    clipboard === undefined
    || typeof clipboard.write !== "function"
    || ClipboardItemCtor === undefined
    || (typeof ClipboardItemCtor.supports === "function" && !ClipboardItemCtor.supports("image/png"))
  ) {
    throw new ClipboardImageUnsupportedError("当前环境不支持图片剪贴板写入。");
  }
  try {
    const item = new ClipboardItemCtor({ "image/png": blob });
    await clipboard.write([item]);
  } catch (error) {
    if (error instanceof ClipboardImageUnsupportedError) throw error;
    const errName = error instanceof Error ? error.name : "";
    if (errName === "TypeError" || errName === "NotSupportedError") {
      throw new ClipboardImageUnsupportedError("当前环境不支持图片剪贴板写入。");
    }
    throw error;
  }
}

export async function copyStaticLayerPng(layer: HTMLDivElement, backgroundColor?: string): Promise<void> {
  const blob = await exportStaticLayerPng(layer, backgroundColor);
  await copyPngBlobToClipboard(blob);
}
