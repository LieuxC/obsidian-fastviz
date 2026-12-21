import type { Plot2DModel } from "../../core/runtime/plotModel";
import type { Range, ThemeInfo } from "../../core/types";
import { sampleColormap } from "../colormap";
import { resolveCurveAppearance, type PlotStylePreset } from "../styles";
import type { Plot2DGeometry } from "./axes2d";
import { resolveCurveColor } from "./plot2dSnap";
import { appendSvg, setSvgAttributes } from "./svgUtil";

const rgbScratch = new Float32Array(3);

interface CurvePoolEntry {
  g: SVGPathElement | null;
  p: SVGPathElement;
}

interface CurveDescriptor {
  s: string;
  i: number;
  d: string;
  c: string;
  l: boolean;
  w: number;
  o: number | undefined;
  a: string | null;
  h: boolean;
  gw: number;
  go: number;
}

function rangeSpan(range: Range): number {
  return range.max - range.min;
}

function rgb01ToHex(r: number, g: number, b: number): string {
  const channel = (v: number): string => Math.min(255, Math.max(0, Math.round(v * 255)))
    .toString(16)
    .padStart(2, "0");
  return `#${channel(r)}${channel(g)}${channel(b)}`;
}

/** Fast pre-allocated array SVG path builder for sampled 2D polylines. */
export function pathFromPoints(points: Float64Array, geometry: Plot2DGeometry): string {
  const pairCount = points.length >>> 1;
  if (pairCount === 0) return "";
  const commands = new Array<string>(pairCount);
  let count = 0;
  let drawing = false;
  for (let index = 0; index + 1 < points.length; index += 2) {
    const x = points[index];
    const y = points[index + 1];
    if (x === undefined || y === undefined || !Number.isFinite(x) || !Number.isFinite(y)) {
      drawing = false;
      continue;
    }
    const screenX = geometry.mapX(x).toFixed(2);
    const screenY = geometry.mapY(y).toFixed(2);
    commands[count] = `${drawing ? "L" : "M"}${screenX} ${screenY}`;
    count += 1;
    drawing = true;
  }
  if (count === 0) return "";
  commands.length = count;
  return commands.join(" ");
}

/** Fast pre-allocated array SVG polygon path builder for shaded regions. */
export function polygonPathFromPoints(points: Float64Array, geometry: Plot2DGeometry): string {
  const pairCount = points.length >>> 1;
  if (pairCount < 3) return "";
  const commands = new Array<string>(pairCount + 1);
  let count = 0;
  for (let index = 0; index + 1 < points.length; index += 2) {
    const x = points[index];
    const y = points[index + 1];
    if (x === undefined || y === undefined || !Number.isFinite(x) || !Number.isFinite(y)) continue;
    const screenX = geometry.mapX(x).toFixed(2);
    const screenY = geometry.mapY(y).toFixed(2);
    commands[count] = `${count === 0 ? "M" : "L"}${screenX} ${screenY}`;
    count += 1;
  }
  if (count < 3) return "";
  commands[count] = "Z";
  commands.length = count + 1;
  return commands.join(" ");
}

/** Pools curve `<path>` elements across pan/zoom/slider frames, updating `d` in-place. */
export class CurvePathPool {
  private _a: CurvePoolEntry[] = [];

  render(
    layer: SVGGElement,
    doc: Document,
    model: Plot2DModel,
    geometry: Plot2DGeometry,
    preset: PlotStylePreset,
    theme: ThemeInfo,
    focusedSeriesIndex: number | null = null,
  ): void {
    const curvesSpec = model.compiled.spec.curves;
    const seriesCount = curvesSpec.length;
    const descriptors: CurveDescriptor[] = [];

    for (let index = 0; index < model.data.length; index += 1) {
      if (model.hiddenCurves.has(index)) continue;
      const curve = model.data[index];
      if (curve === undefined) continue;
      const d = pathFromPoints(curve.points, geometry);
      if (d.length === 0) continue;
      const appearance = resolveCurveAppearance(curvesSpec[index], index, seriesCount, preset, theme);
      const isFocused = focusedSeriesIndex === index;
      const isDimmed = focusedSeriesIndex !== null && !isFocused;
      const effectiveOpacity = isDimmed
        ? Math.max(0.28, appearance.opacity * 0.35)
        : (appearance.explicitOpacity ? appearance.opacity : undefined);
      const effectiveWidth = isFocused ? appearance.strokeWidth + 0.7 : appearance.strokeWidth;
      const hasGlow = isDimmed ? false : ((isFocused && appearance.dashArray === null) || appearance.hasGlow);
      const glowWidth = isFocused ? effectiveWidth * 2.0 : appearance.glowWidth;
      const glowOpacity = isFocused
        ? (theme.mode === "dark" ? 0.18 : 0.12)
        : appearance.glowOpacity;
      descriptors.push({
        s: appearance.seriesId,
        i: index,
        d,
        c: appearance.color,
        l: appearance.lowContrastColor,
        w: effectiveWidth,
        o: effectiveOpacity,
        a: appearance.dashArray,
        h: hasGlow,
        gw: glowWidth,
        go: glowOpacity,
      });
    }

    let prefixMatches = true;
    const minLen = Math.min(this._a.length, descriptors.length);
    for (let i = 0; i < minLen; i += 1) {
      if ((this._a[i].g !== null) !== descriptors[i].h) {
        prefixMatches = false;
        break;
      }
    }

    const makeSlot = (hasGlow: boolean): CurvePoolEntry => ({
      g: hasGlow ? appendSvg(layer, "path", { class: "fastviz-curve-glow" }) : null,
      p: appendSvg(layer, "path", { class: "fastviz-curve" }),
    });

    if (!prefixMatches) {
      layer.replaceChildren();
      this._a = descriptors.map((desc) => makeSlot(desc.h));
    } else if (this._a.length > descriptors.length) {
      for (let i = descriptors.length; i < this._a.length; i += 1) {
        this._a[i].g?.remove();
        this._a[i].p.remove();
      }
      this._a.length = descriptors.length;
    } else if (this._a.length < descriptors.length) {
      for (let i = this._a.length; i < descriptors.length; i += 1) {
        this._a.push(makeSlot(descriptors[i].h));
      }
    }

    const toggleAttr = (el: SVGPathElement, name: string, val: string | null): void => {
      if (val !== null) el.setAttribute(name, val);
      else el.removeAttribute(name);
    };

    for (let i = 0; i < descriptors.length; i += 1) {
      const desc = descriptors[i];
      const slot = this._a[i];
      if (slot.g !== null) {
        setSvgAttributes(slot.g, {
          "data-series-id": desc.s,
          stroke: desc.c,
          "stroke-width": desc.gw.toFixed(2),
          opacity: desc.go.toFixed(2),
          d: desc.d,
        });
      }
      setSvgAttributes(slot.p, {
        "data-series-id": desc.s,
        "data-curve-index": String(desc.i),
        stroke: desc.c,
        "stroke-width": desc.w.toFixed(2),
        d: desc.d,
      });
      slot.p.removeAttribute("marker-start");
      slot.p.removeAttribute("marker-end");
      toggleAttr(slot.p, "data-low-contrast", desc.l ? "true" : null);
      toggleAttr(slot.p, "stroke-dasharray", desc.a);
      toggleAttr(slot.p, "opacity", desc.o !== undefined ? desc.o.toFixed(2) : null);
    }
  }

  clear(): void {
    this._a = [];
  }
}

export function renderFills(
  layer: SVGGElement,
  doc: Document,
  model: Plot2DModel,
  geometry: Plot2DGeometry,
  preset: PlotStylePreset,
): void {
  layer.replaceChildren();
  const curvesSpec = model.compiled.spec.curves;
  const fillsSpec = model.compiled.spec.fills ?? [];
  model.fillsData.forEach((fillData, index) => {
    const spec = fillsSpec[index];
    const compiledFill = model.compiled.fills[index];
    if (
      (compiledFill?.y1Bound.kind === "reference" && model.hiddenCurves.has(compiledFill.y1Bound.curveIndex))
      || (compiledFill?.y2Bound.kind === "reference" && model.hiddenCurves.has(compiledFill.y2Bound.curveIndex))
    ) {
      return;
    }
    const refCurve = compiledFill?.refCurveIndex !== undefined ? curvesSpec[compiledFill.refCurveIndex] : undefined;
    const color = spec?.color
      ?? (compiledFill?.refCurveIndex !== undefined
        ? resolveCurveColor(refCurve, compiledFill.refCurveIndex, preset)
        : (preset.curveColors[index % preset.curveColors.length] ?? preset.curveColors[0] ?? "#0284c7"));
    const opacity = spec?.opacity ?? 0.16;
    for (const poly of fillData.polygons) {
      const d = polygonPathFromPoints(poly.points, geometry);
      if (d.length === 0) continue;
      appendSvg(layer, "path", { class: "fastviz-fill", d, fill: color, "fill-opacity": opacity.toFixed(2), stroke: "none" });
    }
  });
}

export function renderRiemann(
  layer: SVGGElement,
  doc: Document,
  model: Plot2DModel,
  geometry: Plot2DGeometry,
  preset: PlotStylePreset,
  theme: ThemeInfo,
): void {
  layer.replaceChildren();
  if (model.riemannData === null || model.riemannData.cells.length === 0) return;
  const riemannSpec = model.compiled.spec.riemann;
  const posColor = riemannSpec?.color ?? preset.curveColors[0] ?? theme.accentColor;
  const negColor = riemannSpec?.color ?? preset.curveColors[2] ?? posColor;
  const opacity = riemannSpec?.opacity ?? 0.2;
  const yZero = geometry.mapY(0);
  const yZeroStr = yZero.toFixed(2);
  const cells = model.riemannData.cells;
  const avgCellPx = cells.length > 0
    ? Math.abs(geometry.mapX(cells[cells.length - 1].x1) - geometry.mapX(cells[0].x0)) / cells.length
    : 0;
  const drawSharedDividers = avgCellPx >= 4;

  const appendSubPoly = (
    points: string,
    sign: "positive" | "negative",
    fillColor: string,
  ): void => {
    appendSvg(layer, "polygon", {
      class: `fastviz-riemann-cell is-${sign}`,
      "data-sign": sign,
      points,
      fill: fillColor,
      "fill-opacity": (sign === "negative" ? Math.max(0.1, opacity * 0.85) : opacity).toFixed(2),
      stroke: "none",
    });
  };

  const posEdgeCmds: string[] = [];
  const negEdgeCmds: string[] = [];
  let prevRightX = Number.NaN;
  let prevRightY = Number.NaN;

  for (const cell of cells) {
    const x0 = geometry.mapX(cell.x0);
    const x1 = geometry.mapX(cell.x1);
    if (!Number.isFinite(x0) || !Number.isFinite(x1)) continue;
    const x0Str = x0.toFixed(2);
    const x1Str = x1.toFixed(2);

    if (!cell.valid) {
      appendSvg(layer, "line", {
        class: "fastviz-riemann-missing",
        x1: x0Str,
        y1: yZeroStr,
        x2: x1Str,
        y2: yZeroStr,
        stroke: theme.mutedColor,
        "stroke-width": "2",
        "stroke-dasharray": "3 3",
      });
      prevRightX = Number.NaN;
      prevRightY = Number.NaN;
      continue;
    }

    const yL = geometry.mapY(cell.yLeft);
    const yR = geometry.mapY(cell.yRight);
    if (!Number.isFinite(yL) || !Number.isFinite(yR)) continue;
    const yLStr = yL.toFixed(2);
    const yRStr = yR.toFixed(2);

    const crossesZero = (cell.yLeft > 0 && cell.yRight < 0) || (cell.yLeft < 0 && cell.yRight > 0);
    if (crossesZero) {
      const frac = Math.abs(cell.yLeft) / (Math.abs(cell.yLeft) + Math.abs(cell.yRight));
      const xz = x0 + (x1 - x0) * frac;
      const xzStr = xz.toFixed(2);
      const leftSign = cell.yLeft >= 0 ? "positive" : "negative";
      const rightSign = cell.yRight >= 0 ? "positive" : "negative";
      appendSubPoly(`${x0Str},${yZeroStr} ${x0Str},${yLStr} ${xzStr},${yZeroStr}`, leftSign, leftSign === "positive" ? posColor : negColor);
      appendSubPoly(`${xzStr},${yZeroStr} ${x1Str},${yRStr} ${x1Str},${yZeroStr}`, rightSign, rightSign === "positive" ? posColor : negColor);
      (leftSign === "positive" ? posEdgeCmds : negEdgeCmds).push(`M${x0Str} ${yLStr} L${xzStr} ${yZeroStr}`);
      (rightSign === "positive" ? posEdgeCmds : negEdgeCmds).push(`M${xzStr} ${yZeroStr} L${x1Str} ${yRStr}`);
    } else {
      const sign: "positive" | "negative" = (cell.yLeft + cell.yRight) < 0 ? "negative" : "positive";
      const fillColor = sign === "positive" ? posColor : negColor;
      appendSubPoly(`${x0Str},${yZeroStr} ${x0Str},${yLStr} ${x1Str},${yRStr} ${x1Str},${yZeroStr}`, sign, fillColor);
      const bucket = sign === "positive" ? posEdgeCmds : negEdgeCmds;
      // Single-stroke outline: top segment + left vertical edge (skip duplicate shared edge when overlapping)
      bucket.push(`M${x0Str} ${yLStr} L${x1Str} ${yRStr}`);
      if (drawSharedDividers) {
        const sharesLeft = Number.isFinite(prevRightX) && Math.abs(prevRightX - x0) < 0.75;
        if (!sharesLeft) {
          bucket.push(`M${x0Str} ${yZeroStr} L${x0Str} ${yLStr}`);
        } else if (Number.isFinite(prevRightY) && Math.abs(prevRightY - yL) > 0.5) {
          // Extend only the uncovered vertical step between adjacent cells (zero double-draw!)
          const outerY = Math.abs(yL - yZero) > Math.abs(prevRightY - yZero) ? yL : prevRightY;
          const innerY = Math.abs(yL - yZero) > Math.abs(prevRightY - yZero) ? prevRightY : yL;
          bucket.push(`M${x0Str} ${innerY.toFixed(2)} L${x0Str} ${outerY.toFixed(2)}`);
        }
        bucket.push(`M${x1Str} ${yZeroStr} L${x1Str} ${yRStr}`);
      }
    }
    prevRightX = x1;
    prevRightY = yR;
  }

  if (posEdgeCmds.length > 0) {
    appendSvg(layer, "path", { class: "fastviz-riemann-outline is-positive", d: posEdgeCmds.join(" "), fill: "none", stroke: posColor, "stroke-opacity": "0.78", "stroke-width": "1" });
  }
  if (negEdgeCmds.length > 0) {
    appendSvg(layer, "path", { class: "fastviz-riemann-outline is-negative", d: negEdgeCmds.join(" "), fill: "none", stroke: negColor, "stroke-opacity": "0.82", "stroke-width": "1", "stroke-dasharray": "4 2" });
  }
}

export function renderVectorField(
  layer: SVGGElement,
  doc: Document,
  model: Plot2DModel,
  geometry: Plot2DGeometry,
  preset: PlotStylePreset,
  theme: ThemeInfo,
): void {
  layer.replaceChildren();
  if (model.vectorFieldData === null || model.compiled.spec.vectorField === undefined) return;
  const vfSpec = model.compiled.spec.vectorField;
  const vfData = model.vectorFieldData;
  const pxPerX = geometry.plotWidth / rangeSpan(model.xView);
  const pxPerY = geometry.plotHeight / rangeSpan(model.yView);
  const scale = vfSpec.scale ?? 1;
  const cellPxX = vfData.cellWidth * pxPerX;
  const cellPxY = vfData.cellHeight * pxPerY;
  // Visually thin dense grids on narrow viewports without mutating sampled data or user seeds
  const strideX = cellPxX > 0 ? Math.max(1, Math.ceil(16 / cellPxX)) : 1;
  const strideY = cellPxY > 0 ? Math.max(1, Math.ceil(16 / cellPxY)) : 1;
  const effectivePitchPx = Math.min(cellPxX * strideX, cellPxY * strideY);
  const maxLenPx = Math.max(6, effectivePitchPx * 0.72 * scale);
  const useColormap = vfSpec.colorByMagnitude ?? (vfSpec.color === undefined);
  const fixedColor = vfSpec.color ?? preset.curveColors[0] ?? theme.accentColor;

  // Render auto streamlines first (subdued) so primary vector arrows remain legible on top
  const streamColor = vfSpec.color ?? preset.curveColors[0] ?? theme.accentColor;
  const userStreamColor = preset.curveColors[2] ?? theme.accentColor;
  for (const stream of vfData.streamlines) {
    if (stream.isUserSeed) continue;
    const d = pathFromPoints(stream.points, geometry);
    if (d.length === 0) continue;
    appendSvg(layer, "path", { class: "fastviz-streamline", d, fill: "none", stroke: streamColor, "stroke-width": "1.15", "stroke-opacity": "0.52", "stroke-linecap": "round", "stroke-linejoin": "round" });
  }

  for (const arrow of vfData.arrows) {
    if (strideX > 1 || strideY > 1) {
      const col = Math.round((arrow.x - model.xView.min) / vfData.cellWidth - 0.5);
      const row = Math.round((arrow.y - model.yView.min) / vfData.cellHeight - 0.5);
      if ((col % strideX !== 0) || (row % strideY !== 0)) continue;
    }
    const sx = geometry.mapX(arrow.x);
    const sy = geometry.mapY(arrow.y);
    const sdx = arrow.dx * pxPerX;
    const sdy = -arrow.dy * pxPerY;
    const sLen = Math.hypot(sdx, sdy);
    if (!Number.isFinite(sx) || !Number.isFinite(sy) || !(sLen > 1e-6)) continue;

    const ux = sdx / sLen;
    const uy = sdy / sLen;
    const len = maxLenPx * (0.35 + 0.65 * arrow.normalizedMagnitude);
    const x1 = sx - ux * len * 0.45;
    const y1 = sy - uy * len * 0.45;
    const ex = sx + ux * len * 0.55;
    const ey = sy + uy * len * 0.55;
    const maxHead = Math.max(2.5, effectivePitchPx * 0.42);
    const headLen = Math.min(6.5, maxHead, Math.max(3.0, len * 0.34));
    const halfW = headLen * 0.42;

    let arrowColor = fixedColor;
    if (useColormap) {
      sampleColormap(preset.colormap, arrow.normalizedMagnitude, rgbScratch, 0);
      arrowColor = rgb01ToHex(rgbScratch[0], rgbScratch[1], rgbScratch[2]);
    }

    appendSvg(layer, "line", {
      class: "fastviz-vf-arrow",
      x1: x1.toFixed(2),
      y1: y1.toFixed(2),
      x2: (ex - ux * headLen * 0.7).toFixed(2),
      y2: (ey - uy * headLen * 0.7).toFixed(2),
      stroke: arrowColor,
      "stroke-width": "1.30",
      "stroke-opacity": "0.86",
      "stroke-linecap": "round",
    });

    const px = -uy;
    const py = ux;
    const bx = ex - ux * headLen;
    const by = ey - uy * headLen;
    appendSvg(layer, "polygon", {
      class: "fastviz-vf-head",
      points: `${ex.toFixed(2)},${ey.toFixed(2)} ${(bx + px * halfW).toFixed(2)},${(by + py * halfW).toFixed(2)} ${(bx - px * halfW).toFixed(2)},${(by - py * halfW).toFixed(2)}`,
      fill: arrowColor,
      "fill-opacity": "0.90",
    });
  }

  let userIdx = 0;
  for (const stream of vfData.streamlines) {
    if (!stream.isUserSeed) continue;
    const d = pathFromPoints(stream.points, geometry);
    if (d.length > 0) {
      appendSvg(layer, "path", {
        class: "fastviz-streamline fastviz-streamline-user",
        "data-user-seed-index": String(userIdx),
        d,
        fill: "none",
        stroke: userStreamColor,
        "stroke-width": "2.10",
        "stroke-opacity": "0.95",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      });
    }

    const sx = geometry.mapX(stream.seedX);
    const sy = geometry.mapY(stream.seedY);
    if (Number.isFinite(sx) && Number.isFinite(sy)) {
      const r = 4.6;
      appendSvg(layer, "polygon", {
        class: "fastviz-streamline-seed",
        "data-user-seed-index": String(userIdx),
        points: `${sx.toFixed(2)},${(sy - r).toFixed(2)} ${(sx + r).toFixed(2)},${sy.toFixed(2)} ${sx.toFixed(2)},${(sy + r).toFixed(2)} ${(sx - r).toFixed(2)},${sy.toFixed(2)}`,
        fill: userStreamColor,
        stroke: theme.backgroundColor,
        "stroke-width": "1.5",
      });
    }
    userIdx += 1;
  }
}

export function renderVectors(
  layer: SVGGElement,
  doc: Document,
  model: Plot2DModel,
  geometry: Plot2DGeometry,
  preset: PlotStylePreset,
  theme: ThemeInfo,
): void {
  layer.replaceChildren();
  const vectorsSpec = model.compiled.spec.vectors ?? [];
  model.vectorsData.forEach((vec, index) => {
    if (!vec.valid) return;
    const spec = vectorsSpec[index];
    const color = spec?.color ?? preset.curveColors[(index + model.data.length) % preset.curveColors.length] ?? theme.accentColor;
    const width = spec?.width ?? 2.1;
    const sx = geometry.mapX(vec.x);
    const sy = geometry.mapY(vec.y);
    const ex = geometry.mapX(vec.x + vec.dx);
    const ey = geometry.mapY(vec.y + vec.dy);
    if (!Number.isFinite(sx) || !Number.isFinite(sy) || !Number.isFinite(ex) || !Number.isFinite(ey)) return;

    const sdx = ex - sx;
    const sdy = ey - sy;
    const screenLength = Math.hypot(sdx, sdy);
    if (!(screenLength > 1e-3)) return;

    const ux = sdx / screenLength;
    const uy = sdy / screenLength;
    const headLen = Math.min(12, Math.max(7, width * 3.6));
    const trim = screenLength > 2 ? Math.min(headLen * 0.72, screenLength * 0.45) : 0;

    const line = appendSvg(layer, "line", {
      class: "fastviz-vector-shaft",
      x1: sx.toFixed(2),
      y1: sy.toFixed(2),
      x2: (ex - ux * trim).toFixed(2),
      y2: (ey - uy * trim).toFixed(2),
      stroke: color,
      "stroke-width": width.toFixed(2),
      "stroke-linecap": "round",
    });
    if (spec?.dashed === true) line.setAttribute("stroke-dasharray", "5 4");

    if (screenLength > 2) {
      const halfWidth = headLen * 0.42;
      const px = -uy;
      const py = ux;
      const bx = ex - ux * headLen;
      const by = ey - uy * headLen;
      appendSvg(layer, "polygon", {
        class: "fastviz-vector-head",
        points: `${ex.toFixed(2)},${ey.toFixed(2)} ${(bx + px * halfWidth).toFixed(2)},${(by + py * halfWidth).toFixed(2)} ${(bx - px * halfWidth).toFixed(2)},${(by - py * halfWidth).toFixed(2)}`,
        fill: color,
      });
    }

    if (spec?.label !== undefined) {
      appendSvg(layer, "text", {
        class: "fastviz-vector-label",
        x: (ex + ux * 6 + 4).toFixed(2),
        y: (ey + uy * 6 - 4).toFixed(2),
        fill: theme.textColor,
        stroke: theme.backgroundColor,
        "stroke-width": 3,
        "paint-order": "stroke",
        "font-size": 12,
        "font-weight": 600,
      }, spec.label);
    }
  });
}

export function renderPoints(
  layer: SVGGElement,
  _doc: Document,
  model: Plot2DModel,
  geometry: Plot2DGeometry,
  preset: PlotStylePreset,
  theme: ThemeInfo,
): void {
  layer.replaceChildren();
  const vectorsLen = model.compiled.spec.vectors?.length ?? 0;
  const pointsSpec = model.compiled.spec.points ?? [];
  model.pointsData.forEach((pt, index) => {
    if (!pt.valid) return;
    const spec = pointsSpec[index];
    const color = spec?.color ?? preset.curveColors[(index + model.data.length + vectorsLen) % preset.curveColors.length] ?? "#f43f5e";
    const radius = spec?.size ?? 4.5;
    const sx = geometry.mapX(pt.x);
    const sy = geometry.mapY(pt.y);
    if (!Number.isFinite(sx) || !Number.isFinite(sy)) return;

    appendSvg(layer, "circle", { class: "fastviz-point-halo", cx: sx.toFixed(2), cy: sy.toFixed(2), r: (radius + 3).toFixed(2), fill: color, opacity: "0.24" });
    appendSvg(layer, "circle", { class: "fastviz-point-dot", cx: sx.toFixed(2), cy: sy.toFixed(2), r: radius.toFixed(2), fill: color, stroke: theme.backgroundColor, "stroke-width": "1.6" });
    if (spec?.label !== undefined) {
      appendSvg(layer, "text", {
        class: "fastviz-point-label",
        x: (sx + radius + 5).toFixed(2),
        y: (sy - 4).toFixed(2),
        fill: theme.textColor,
        stroke: theme.backgroundColor,
        "stroke-width": 3,
        "paint-order": "stroke",
        "font-size": 12,
        "font-weight": 600,
      }, spec.label);
    }
  });
}
