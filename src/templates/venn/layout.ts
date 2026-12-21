import { solveEulerLayout } from "./eulerSolver";
import type {
  EulerAreaAccuracyStatus,
  EulerAtomicErrorReport,
  EulerAtomicRegionError,
  VennCircleShape,
  VennEllipseShape,
  VennLayoutResult,
  VennRegionLayout,
  VennSetLabelAnchor,
  VennShape,
  VennSpec,
  VennUniverseBox,
} from "./schema";

const DEFAULT_VIEW_WIDTH = 640;

/** Tunable warning threshold: 2 percentage points of union share error triggers approximate warning. */
export const EULER_ATOMIC_WARN_THRESHOLD = 0.02;
const ZERO_TARGET_VISIBLE_AREA_THRESHOLD = 0.005;

/**
 * Analytically test whether point (x, y) lies inside a circle or rotated ellipse,
 * and return an approximate signed/unsigned Euclidean distance to its boundary.
 */
export function evaluateShapePoint(
  shape: VennShape,
  x: number,
  y: number,
): { inside: boolean; boundaryDistance: number } {
  if (shape.kind === "circle") {
    const d = Math.hypot(x - shape.cx, y - shape.cy);
    return {
      inside: d <= shape.r,
      boundaryDistance: Math.abs(shape.r - d),
    };
  }

  const rad = (-shape.angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = x - shape.cx;
  const dy = y - shape.cy;
  const lx = dx * cos - dy * sin;
  const ly = dx * sin + dy * cos;
  const rx2 = shape.rx * shape.rx;
  const ry2 = shape.ry * shape.ry;
  const q = (lx * lx) / rx2 + (ly * ly) / ry2;
  // First-order Newton distance estimate |f(p)| / ||∇f(p)|| to the ellipse boundary f(lx, ly) = q - 1 = 0.
  const grad = Math.hypot((2 * lx) / rx2, (2 * ly) / ry2);
  const dist = grad > 1e-6 ? Math.abs(q - 1) / grad : Math.min(shape.rx, shape.ry);
  return {
    inside: q <= 1,
    boundaryDistance: dist,
  };
}

/**
 * O(n) analytical point-in-shape hit-test returning the exact atomic bitmask m ∈ [0, (1<<n)-1].
 */
export function hitTestBitmask(shapes: readonly VennShape[], x: number, y: number): number {
  let mask = 0;
  for (const shape of shapes) {
    if (evaluateShapePoint(shape, x, y).inside) {
      mask |= 1 << shape.setIndex;
    }
  }
  return mask;
}

function buildSymmetricVennShapes(
  setCount: number,
  box: { x: number; y: number; width: number; height: number },
): VennShape[] {
  const cx = box.x + box.width * 0.5;
  const cy = box.y + box.height * 0.5;

  if (setCount === 2) {
    const r = Math.min(box.height * 0.43, box.width * 0.30);
    const offset = r * 0.62;
    return [
      { kind: "circle", setIndex: 0, cx: cx - offset, cy, r },
      { kind: "circle", setIndex: 1, cx: cx + offset, cy, r },
    ];
  }

  if (setCount === 3) {
    const r = Math.min(box.height * 0.33, box.width * 0.25);
    const dist = r * 0.64;
    // Classic equilateral triangle: A (top-left), B (top-right), C (bottom-center)
    const cyShifted = cy + r * 0.06;
    const dx = dist * Math.cos(Math.PI / 6);
    const dyTop = -dist * Math.sin(Math.PI / 6);
    const circles: VennCircleShape[] = [
      { kind: "circle", setIndex: 0, cx: cx - dx, cy: cyShifted + dyTop - r * 0.14, r },
      { kind: "circle", setIndex: 1, cx: cx + dx, cy: cyShifted + dyTop - r * 0.14, r },
      { kind: "circle", setIndex: 2, cx, cy: cyShifted + dist - r * 0.14, r },
    ];
    return circles;
  }

  // setCount === 4: Optimal symmetric 4-ellipse 16-region Venn diagram.
  // Normalized unit parameters verified so every single region 1..15 has clearance >= 0.154 * rx.
  const normRy = 0.46;
  const angleDeg = 42;
  const x1 = 0.06;
  const y1 = -0.14;
  const x2 = 0.30;
  const y2 = 0.14;

  // Approximate unit bounding box half-extents of the 4 ellipses:
  // horizontal half-extent ≈ x2 + hypot(cos(42°)*1, sin(42°)*0.46) ≈ 0.30 + 0.805 = 1.105
  // vertical half-extent ≈ max(|y1|, |y2|) + hypot(sin(42°)*1, cos(42°)*0.46) ≈ 0.14 + 0.752 = 0.892
  const rx = Math.min(box.width / 2.42, box.height / 1.98);
  const ry = rx * normRy;
  const cyCenter = cy + rx * 0.02;

  const ellipses: VennEllipseShape[] = [
    { kind: "ellipse", setIndex: 0, cx: cx - x2 * rx, cy: cyCenter + y2 * rx, rx, ry, angleDeg },
    { kind: "ellipse", setIndex: 1, cx: cx - x1 * rx, cy: cyCenter + y1 * rx, rx, ry, angleDeg },
    { kind: "ellipse", setIndex: 2, cx: cx + x1 * rx, cy: cyCenter + y1 * rx, rx, ry, angleDeg: -angleDeg },
    { kind: "ellipse", setIndex: 3, cx: cx + x2 * rx, cy: cyCenter + y2 * rx, rx, ry, angleDeg: -angleDeg },
  ];
  return ellipses;
}

function computeEulerShapes(
  spec: VennSpec,
  box: { x: number; y: number; width: number; height: number },
): { shapes: VennShape[]; maxError: number } {
  const n = spec.sets.length;
  const setSizes = spec.sets.map((s) => (s.size !== null ? s.size : 1));
  const pairwise: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));

  for (let i = 0; i < n; i += 1) {
    pairwise[i][i] = setSizes[i]!;
    for (let j = i + 1; j < n; j += 1) {
      let overlap = 0;
      if (spec.hasNumericData) {
        for (const r of spec.regions) {
          if (((r.mask >> i) & 1) === 1 && ((r.mask >> j) & 1) === 1) {
            overlap += r.size ?? 0;
          }
        }
      } else {
        overlap = 0.25 * Math.min(setSizes[i], setSizes[j]);
      }
      pairwise[i][j] = overlap;
      pairwise[j][i] = overlap;
    }
  }

  const solved = solveEulerLayout({ setSizes, pairwise, box });
  return { shapes: [...solved.circles], maxError: solved.maxRelativeError };
}

function shapeBoundingBox(shape: VennShape): { minX: number; maxX: number; minY: number; maxY: number } {
  if (shape.kind === "circle") {
    return {
      minX: shape.cx - shape.r,
      maxX: shape.cx + shape.r,
      minY: shape.cy - shape.r,
      maxY: shape.cy + shape.r,
    };
  }
  const rad = (shape.angleDeg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const halfW = Math.hypot(shape.rx * c, shape.ry * s);
  const halfH = Math.hypot(shape.rx * s, shape.ry * c);
  return {
    minX: shape.cx - halfW,
    maxX: shape.cx + halfW,
    minY: shape.cy - halfH,
    maxY: shape.cy + halfH,
  };
}

/**
 * Compute Pole of Inaccessibility (maximum interior clearance point) for every atomic region
 * on a fast 96 × 96 sampling grid covering all shapes + universe box.
 */
function computeRegionLayouts(
  shapes: readonly VennShape[],
  universeBox: VennUniverseBox,
): VennRegionLayout[] {
  const n = shapes.length;
  const regionCount = 1 << n;

  // Tight sampling domain around the shapes (plus small margin) for interior regions 1..(1<<n)-1
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const s of shapes) {
    const bb = shapeBoundingBox(s);
    minX = Math.min(minX, bb.minX);
    maxX = Math.max(maxX, bb.maxX);
    minY = Math.min(minY, bb.minY);
    maxY = Math.max(maxY, bb.maxY);
  }
  const padX = Math.max(8, (maxX - minX) * 0.04);
  const padY = Math.max(8, (maxY - minY) * 0.04);
  const sampleMinX = minX - padX;
  const sampleMaxX = maxX + padX;
  const sampleMinY = minY - padY;
  const sampleMaxY = maxY + padY;

  const gridSize = 96;
  const cellW = (sampleMaxX - sampleMinX) / gridSize;
  const cellH = (sampleMaxY - sampleMinY) / gridSize;

  const counts = new Int32Array(regionCount);
  const bestDist = new Float64Array(regionCount).fill(-1);
  const bestX = new Float64Array(regionCount);
  const bestY = new Float64Array(regionCount);
  const sumX = new Float64Array(regionCount);
  const sumY = new Float64Array(regionCount);

  for (let iy = 0; iy < gridSize; iy += 1) {
    const y = sampleMinY + (iy + 0.5) * cellH;
    for (let ix = 0; ix < gridSize; ix += 1) {
      const x = sampleMinX + (ix + 0.5) * cellW;
      let mask = 0;
      let minDist = Number.POSITIVE_INFINITY;
      for (let i = 0; i < n; i += 1) {
        const res = evaluateShapePoint(shapes[i], x, y);
        if (res.inside) mask |= 1 << i;
        if (res.boundaryDistance < minDist) minDist = res.boundaryDistance;
      }
      counts[mask] = (counts[mask] ?? 0) + 1;
      sumX[mask] = (sumX[mask] ?? 0) + x;
      sumY[mask] = (sumY[mask] ?? 0) + y;
      if (minDist > (bestDist[mask] ?? -1)) {
        bestDist[mask] = minDist;
        bestX[mask] = x;
        bestY[mask] = y;
      }
    }
  }

  // Refine best interior point for each non-empty interior region with a quick 7×7 local sub-grid search
  // so labels sit dead-center inside narrow lenses and symmetric ellipses.
  for (let m = 1; m < regionCount; m += 1) {
    if ((counts[m] ?? 0) === 0) continue;
    let cx = bestX[m];
    let cy = bestY[m];
    let bestD = bestDist[m];
    const subSpanX = cellW * 1.4;
    const subSpanY = cellH * 1.4;
    const subSteps = 7;
    for (let sy = 0; sy < subSteps; sy += 1) {
      const y = cy - subSpanY + (2 * subSpanY * sy) / (subSteps - 1);
      for (let sx = 0; sx < subSteps; sx += 1) {
        const x = cx - subSpanX + (2 * subSpanX * sx) / (subSteps - 1);
        let mask = 0;
        let minDist = Number.POSITIVE_INFINITY;
        for (let i = 0; i < n; i += 1) {
          const res = evaluateShapePoint(shapes[i], x, y);
          if (res.inside) mask |= 1 << i;
          if (res.boundaryDistance < minDist) minDist = res.boundaryDistance;
        }
        if (mask === m && minDist > bestD) {
          bestD = minDist;
          cx = x;
          cy = y;
        }
      }
    }
    bestX[m] = cx;
    bestY[m] = cy;
    bestDist[m] = bestD;
  }

  // Complement region m = 0 sits cleanly in the bottom-right corner inside the universe box.
  const compX = universeBox.x + universeBox.width - 28;
  const compY = universeBox.y + universeBox.height - 20;

  const totalCells = gridSize * gridSize;
  const layouts: VennRegionLayout[] = [];
  for (let m = 0; m < regionCount; m += 1) {
    if (m === 0) {
      layouts.push({
        mask: 0,
        exists: true,
        cx: compX,
        cy: compY,
        clearance: 24,
        areaWeight: Math.max(0.05, (counts[0] ?? 0) / totalCells),
      });
      continue;
    }
    const count = counts[m] ?? 0;
    const exists = count > 0;
    layouts.push({
      mask: m,
      exists,
      cx: exists ? bestX[m] : 0,
      cy: exists ? bestY[m] : 0,
      clearance: exists ? Math.max(0, bestDist[m]) : 0,
      areaWeight: count / totalCells,
    });
  }
  return layouts;
}

function computeSetLabelAnchors(
  shapes: readonly VennShape[],
  layoutMode: "venn" | "euler",
  viewWidth: number,
  viewHeight: number,
): VennSetLabelAnchor[] {
  const n = shapes.length;

  // Special clean symmetric placement for 4-ellipse Venn
  if (n === 4 && shapes.every((s) => s.kind === "ellipse")) {
    const e0 = shapes[0];
    const e1 = shapes[1];
    const e2 = shapes[2];
    const e3 = shapes[3];
    const bb0 = shapeBoundingBox(e0);
    const bb1 = shapeBoundingBox(e1);
    const bb2 = shapeBoundingBox(e2);
    const bb3 = shapeBoundingBox(e3);
    return [
      { setIndex: 0, x: Math.max(18, bb0.minX + 6), y: Math.max(24, bb0.minY - 6), anchor: "start" },
      { setIndex: 1, x: e1.cx - e1.rx * 0.45, y: Math.max(22, bb1.minY - 8), anchor: "end" },
      { setIndex: 2, x: e2.cx + e2.rx * 0.45, y: Math.max(22, bb2.minY - 8), anchor: "start" },
      { setIndex: 3, x: Math.min(viewWidth - 18, bb3.maxX - 6), y: Math.max(24, bb3.minY - 6), anchor: "end" },
    ];
  }

  // Symmetric 2-circle and 3-circle Venn
  if (layoutMode === "venn" && shapes.every((s) => s.kind === "circle")) {
    const circles = shapes;
    if (n === 2) {
      const c0 = circles[0];
      const c1 = circles[1];
      return [
        { setIndex: 0, x: c0.cx - c0.r * 0.42, y: Math.max(22, c0.cy - c0.r - 12), anchor: "middle" },
        { setIndex: 1, x: c1.cx + c1.r * 0.42, y: Math.max(22, c1.cy - c1.r - 12), anchor: "middle" },
      ];
    }
    if (n === 3) {
      const c0 = circles[0];
      const c1 = circles[1];
      const c2 = circles[2];
      return [
        { setIndex: 0, x: c0.cx - c0.r * 0.55, y: Math.max(22, c0.cy - c0.r - 10), anchor: "middle" },
        { setIndex: 1, x: c1.cx + c1.r * 0.55, y: Math.max(22, c1.cy - c1.r - 10), anchor: "middle" },
        { setIndex: 2, x: c2.cx, y: Math.min(viewHeight - 12, c2.cy + c2.r + 18), anchor: "middle" },
      ];
    }
  }

  // General Euler circle label placement: push radially outward from the centroid of all circles,
  // handling subset containment where a small circle sits inside a larger circle.
  const circles = shapes as readonly VennCircleShape[];
  const avgX = circles.reduce((acc, c) => acc + c.cx, 0) / n;
  const avgY = circles.reduce((acc, c) => acc + c.cy, 0) / n;

  return circles.map((c) => {
    // Check if circle c is strictly contained inside another circle
    const containing = circles.find(
      (other) => other.setIndex !== c.setIndex
        && Math.hypot(c.cx - other.cx, c.cy - other.cy) + c.r <= other.r + 1.5,
    );
    if (containing !== undefined) {
      // Place inner subset label cleanly near the top inside its own circle
      return {
        setIndex: c.setIndex,
        x: c.cx,
        y: Math.max(c.cy - c.r + 18, c.cy - c.r * 0.62),
        anchor: "middle",
      };
    }

    let vx = c.cx - avgX;
    let vy = c.cy - avgY;
    const len = Math.hypot(vx, vy);
    if (len < 1e-3) {
      vx = 0;
      vy = -1;
    } else {
      vx /= len;
      vy /= len;
    }

    // Bias slightly upward for left/right horizontal layouts so labels sit nicely above arcs
    if (Math.abs(vy) < 0.25) {
      vy = -0.68;
      vx *= 0.72;
    }
    const norm = Math.hypot(vx, vy) || 1;
    vx /= norm;
    vy /= norm;

    const x = Math.max(24, Math.min(viewWidth - 24, c.cx + vx * (c.r + 14)));
    const y = Math.max(22, Math.min(viewHeight - 12, c.cy + vy * (c.r + 14)));
    const anchor: "start" | "middle" | "end" = vx > 0.35 ? "start" : vx < -0.35 ? "end" : "middle";
    return { setIndex: c.setIndex, x, y, anchor };
  });
}

function sampleAtomicSharesOnGrid(
  shapes: readonly VennShape[],
  gridSize: number,
): { counts: Int32Array; unionCells: number; shares: Float64Array } {
  const n = shapes.length;
  const regionCount = 1 << n;
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const s of shapes) {
    const bb = shapeBoundingBox(s);
    minX = Math.min(minX, bb.minX);
    maxX = Math.max(maxX, bb.maxX);
    minY = Math.min(minY, bb.minY);
    maxY = Math.max(maxY, bb.maxY);
  }
  const spanX = Math.max(1e-6, maxX - minX);
  const spanY = Math.max(1e-6, maxY - minY);
  const cellW = spanX / gridSize;
  const cellH = spanY / gridSize;

  const counts = new Int32Array(regionCount);
  let unionCells = 0;

  for (let iy = 0; iy < gridSize; iy += 1) {
    const y = minY + (iy + 0.5) * cellH;
    for (let ix = 0; ix < gridSize; ix += 1) {
      const x = minX + (ix + 0.5) * cellW;
      let mask = 0;
      for (let i = 0; i < n; i += 1) {
        if (evaluateShapePoint(shapes[i], x, y).inside) {
          mask |= 1 << i;
        }
      }
      if (mask !== 0) {
        counts[mask] += 1;
        unionCells += 1;
      }
    }
  }

  const shares = new Float64Array(regionCount);
  if (unionCells > 0) {
    for (let m = 1; m < regionCount; m += 1) {
      shares[m] = counts[m] / unionCells;
    }
  }
  return { counts, unionCells, shares };
}

/**
 * Evaluates true atomic-region area accuracy for an Euler layout by normalizing
 * target counts over the count union and rendered geometry over the geometric union
 * (strictly excluding external canvas whitespace mask 0), with multi-tier grid refinement.
 */
export function computeEulerAtomicError(
  spec: VennSpec,
  shapes: readonly VennShape[],
  regionLayouts: readonly VennRegionLayout[],
  warnThreshold = EULER_ATOMIC_WARN_THRESHOLD,
): EulerAtomicErrorReport {
  const n = spec.sets.length;
  const regionCount = 1 << n;

  if (!spec.hasNumericData) {
    return {
      status: "not-applicable",
      unionCount: 0,
      warnThreshold,
      maxAbsShareError: 0,
      samplingUncertainty: 0,
      gridResolution: 0,
      missingGeometryMasks: [],
      falsePositiveMasks: [],
      regions: [],
    };
  }

  let unionCount = 0;
  for (let m = 1; m < regionCount; m += 1) {
    unionCount += Math.max(0, spec.regions[m]?.size ?? 0);
  }

  // Two-tier grid sampling (96 and 192); refine to 320 when near threshold or marginal pixel counts
  const coarse = sampleAtomicSharesOnGrid(shapes, 96);
  let fine = sampleAtomicSharesOnGrid(shapes, 192);
  let gridResolution = 192;
  let samplingUncertainty = 0;
  for (let m = 1; m < regionCount; m += 1) {
    const diff = Math.abs(fine.shares[m] - coarse.shares[m]);
    if (diff > samplingUncertainty) samplingUncertainty = diff;
  }

  const evaluateMetrics = (sample: { counts: Int32Array; unionCells: number; shares: Float64Array }) => {
    const minVisibleCells = Math.max(2, Math.floor(sample.unionCells * 0.0004));
    let maxErr = 0;
    let hasMarginal = false;
    for (let m = 1; m < regionCount; m += 1) {
      const targetCount = Math.max(0, spec.regions[m]?.size ?? 0);
      const targetShare = unionCount > 0 ? targetCount / unionCount : 0;
      const err = Math.abs(sample.shares[m] - targetShare);
      if (err > maxErr) maxErr = err;
      if (sample.counts[m] > 0 && sample.counts[m] <= minVisibleCells + 2) {
        hasMarginal = true;
      }
    }
    return { maxErr, hasMarginal, minVisibleCells };
  };

  let metrics = evaluateMetrics(fine);
  const nearThreshold =
    Math.abs(metrics.maxErr - warnThreshold) <= Math.max(0.008, samplingUncertainty * 2.5);
  if (nearThreshold || metrics.hasMarginal) {
    const ultra = sampleAtomicSharesOnGrid(shapes, 320);
    samplingUncertainty = 0;
    for (let m = 1; m < regionCount; m += 1) {
      const diff = Math.abs(ultra.shares[m] - fine.shares[m]);
      if (diff > samplingUncertainty) samplingUncertainty = diff;
    }
    fine = ultra;
    gridResolution = 320;
    metrics = evaluateMetrics(fine);
  }

  const regions: EulerAtomicRegionError[] = [];
  const missingGeometryMasks: number[] = [];
  const falsePositiveMasks: number[] = [];
  let maxAbsShareError = 0;

  for (let m = 1; m < regionCount; m += 1) {
    const rData = spec.regions[m];
    const rLayout = regionLayouts[m];
    const targetCount = Math.max(0, rData?.size ?? 0);
    const targetShare = unionCount > 0 ? targetCount / unionCount : 0;
    const renderedShare = fine.unionCells > 0 ? fine.shares[m] : 0;
    const absShareError = Math.abs(renderedShare - targetShare);
    if (absShareError > maxAbsShareError) maxAbsShareError = absShareError;

    // Require multi-cell presence (never a single stray pixel) AND layout hit-testability
    const existsInGeometry =
      (rLayout?.exists ?? false) && fine.counts[m] >= metrics.minVisibleCells;
    const hasPositiveCountWithoutGeometry = targetCount > 0 && !existsInGeometry;
    const hasZeroCountWithVisibleArea =
      unionCount > 0 && targetCount === 0 && renderedShare >= ZERO_TARGET_VISIBLE_AREA_THRESHOLD;

    if (hasPositiveCountWithoutGeometry) missingGeometryMasks.push(m);
    if (hasZeroCountWithVisibleArea) falsePositiveMasks.push(m);

    regions.push({
      mask: m,
      expression: rData?.expression ?? String(m),
      targetCount,
      targetShare,
      renderedShare,
      absShareError,
      existsInGeometry,
      hasPositiveCountWithoutGeometry,
      hasZeroCountWithVisibleArea,
    });
  }

  let status: EulerAreaAccuracyStatus;
  if (unionCount <= 0) {
    status = "empty-union";
  } else if (
    maxAbsShareError > warnThreshold
    || missingGeometryMasks.length > 0
    || falsePositiveMasks.length > 0
  ) {
    status = "approximate";
  } else if (
    samplingUncertainty >= warnThreshold * 0.5
    && maxAbsShareError + samplingUncertainty > warnThreshold
  ) {
    status = "uncertain";
  } else {
    status = "exact";
  }

  return {
    status,
    unionCount,
    warnThreshold,
    maxAbsShareError,
    samplingUncertainty,
    gridResolution,
    missingGeometryMasks,
    falsePositiveMasks,
    regions,
  };
}

export function computeVennLayout(
  spec: VennSpec,
  viewWidth = DEFAULT_VIEW_WIDTH,
  viewHeight = spec.height,
): VennLayoutResult {
  const safeW = Math.max(320, viewWidth);
  const safeH = Math.max(200, viewHeight);

  const universeBox: VennUniverseBox = {
    x: 16,
    y: 14,
    width: safeW - 32,
    height: safeH - 28,
    rx: 12,
  };

  // Inner drawing box leaving breathing room for outer set labels & universe header
  const topPad = spec.universe !== null ? 44 : 34;
  const bottomPad = spec.sets.length === 3 && spec.layout === "venn" ? 36 : 26;
  const sidePad = 36;
  const innerBox = {
    x: universeBox.x + sidePad,
    y: universeBox.y + topPad,
    width: Math.max(120, universeBox.width - sidePad * 2),
    height: Math.max(100, universeBox.height - topPad - bottomPad),
  };

  let shapes: VennShape[];
  let eulerPairwiseError = 0;

  if (spec.layout === "euler") {
    const euler = computeEulerShapes(spec, innerBox);
    shapes = euler.shapes;
    eulerPairwiseError = euler.maxError;
  } else {
    shapes = buildSymmetricVennShapes(spec.sets.length, innerBox);
  }

  const regions = computeRegionLayouts(shapes, universeBox);
  const setLabels = computeSetLabelAnchors(shapes, spec.layout, safeW, safeH);
  const eulerAtomicError = spec.layout === "euler"
    ? computeEulerAtomicError(spec, shapes, regions)
    : null;
  const eulerMaxError = eulerAtomicError !== null
    ? Math.max(eulerPairwiseError, eulerAtomicError.maxAbsShareError)
    : eulerPairwiseError;

  return {
    viewWidth: safeW,
    viewHeight: safeH,
    shapes,
    regions,
    setLabels,
    universeBox,
    eulerMaxError,
    eulerPairwiseError,
    eulerAtomicError,
  };
}
