import type { Diagnostics } from "../../core/runtime/diagnostics";
import type { BoxTransform } from "../../core/math";
import { collectValidGridTriangles } from "../../core/sampling/surface";
import type { Colormap, Curve3DData, Range, SurfaceData, Vector3DData } from "../../core/types";
import { normalizeZToT, sampleColormap } from "../colormap";
import { extractMeshFloorContourSegments } from "../floorContour";

import type { BufferGeometry, ThreeNamespace } from "./threeSubset";

function boxAxisScales(box: BoxTransform): [number, number, number] {
  const o = new Float32Array(3);
  const px = new Float32Array(3);
  const py = new Float32Array(3);
  const pz = new Float32Array(3);
  box.apply(0, 0, 0, o, 0);
  box.apply(1, 0, 0, px, 0);
  box.apply(0, 1, 0, py, 0);
  box.apply(0, 0, 1, pz, 0);
  const sx = Math.abs((px[0] ?? 1) - (o[0] ?? 0)) || 1;
  const sy = Math.abs((py[1] ?? 1) - (o[1] ?? 0)) || 1;
  const sz = Math.abs((pz[2] ?? 1) - (o[2] ?? 0)) || 1;
  return [sx, sy, sz];
}

function fillGeometryArrays(
  surface: SurfaceData,
  box: BoxTransform,
  zRange: Range,
  colormap: Colormap,
  solidRgb?: [number, number, number] | null,
  flattenZ?: number,
): { positions: Float32Array; colors: Float32Array; heights: Float32Array; normals: Float32Array | null; indices: Uint32Array } {
  const vertexCount = surface.valid.length;
  const positions = new Float32Array(vertexCount * 3);
  const colors = new Float32Array(vertexCount * 3);
  const heights = new Float32Array(vertexCount);
  const color = new Float32Array(3);

  for (let vertex = 0; vertex < vertexCount; vertex += 1) {
    const offset = vertex * 3;
    const x = surface.positions[offset];
    const y = surface.positions[offset + 1];
    const z = surface.positions[offset + 2];
    if (surface.valid[vertex] !== 1 || x === undefined || y === undefined || z === undefined) {
      continue;
    }
    box.apply(x, y, z, positions, offset);
    if (flattenZ !== undefined) {
      positions[offset + 2] = flattenZ;
    }
    const t = normalizeZToT(z, zRange);
    heights[vertex] = t;
    if (solidRgb !== undefined && solidRgb !== null) {
      colors[offset] = solidRgb[0];
      colors[offset + 1] = solidRgb[1];
      colors[offset + 2] = solidRgb[2];
    } else {
      sampleColormap(colormap, t, color, 0);
      colors[offset] = color[0] ?? 0;
      colors[offset + 1] = color[1] ?? 0;
      colors[offset + 2] = color[2] ?? 0;
    }
  }

  if (surface.kind === "mesh") {
    let normals: Float32Array | null = null;
    if (flattenZ === undefined && surface.normals !== undefined && surface.normals.length === vertexCount * 3) {
      normals = new Float32Array(vertexCount * 3);
      const [sx, sy, sz] = boxAxisScales(box);
      for (let v = 0; v < vertexCount; v += 1) {
        const o = v * 3;
        const nx = (surface.normals[o] ?? 0) / sx;
        const ny = (surface.normals[o + 1] ?? 0) / sy;
        const nz = (surface.normals[o + 2] ?? 0) / sz;
        const len = Math.hypot(nx, ny, nz);
        if (len > 1e-12) {
          normals[o] = nx / len;
          normals[o + 1] = ny / len;
          normals[o + 2] = nz / len;
        } else {
          normals[o] = 0;
          normals[o + 1] = 0;
          normals[o + 2] = 1;
        }
      }
    }
    return {
      positions,
      colors,
      heights,
      normals,
      indices: surface.indices !== undefined ? surface.indices.slice() : new Uint32Array(0),
    };
  }

  return {
    positions,
    colors,
    heights,
    normals: null,
    indices: collectValidGridTriangles(surface.valid, surface.nu, surface.nv),
  };
}

function writeGeometry(
  THREE: ThreeNamespace,
  geometry: BufferGeometry,
  surface: SurfaceData,
  box: BoxTransform,
  zRange: Range,
  colormap: Colormap,
  solidRgb?: [number, number, number] | null,
  flattenZ?: number,
): void {
  const arrays = fillGeometryArrays(surface, box, zRange, colormap, solidRgb, flattenZ);
  const position = geometry.getAttribute("position");
  if (position !== undefined && position.count === surface.valid.length) {
    (position.array as Float32Array).set(arrays.positions);
    position.needsUpdate = true;
  } else {
    geometry.setAttribute("position", new THREE.BufferAttribute(arrays.positions, 3));
  }
  const color = geometry.getAttribute("color");
  if (color !== undefined && color.count === surface.valid.length) {
    (color.array as Float32Array).set(arrays.colors);
    color.needsUpdate = true;
  } else {
    geometry.setAttribute("color", new THREE.BufferAttribute(arrays.colors, 3));
  }
  const height = geometry.getAttribute("aHeight");
  if (height !== undefined && height.count === surface.valid.length) {
    (height.array as Float32Array).set(arrays.heights);
    height.needsUpdate = true;
  } else {
    geometry.setAttribute("aHeight", new THREE.BufferAttribute(arrays.heights, 1));
  }
  geometry.setIndex(new THREE.BufferAttribute(arrays.indices, 1));
  if (arrays.normals !== null) {
    const normalAttr = geometry.getAttribute("normal");
    if (normalAttr !== undefined && normalAttr.count === surface.valid.length) {
      (normalAttr.array as Float32Array).set(arrays.normals);
      normalAttr.needsUpdate = true;
    } else {
      geometry.setAttribute("normal", new THREE.BufferAttribute(arrays.normals, 3));
    }
  } else {
    geometry.computeVertexNormals();
  }
  geometry.computeBoundingSphere();
}

export function buildSurfaceGeometry(
  THREE: ThreeNamespace,
  surface: SurfaceData,
  box: BoxTransform,
  zRange: Range,
  colormap: Colormap,
  diagnostics?: Diagnostics,
  solidRgb?: [number, number, number] | null,
): BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  try {
    writeGeometry(THREE, geometry, surface, box, zRange, colormap, solidRgb);
  } catch (error) {
    geometry.dispose();
    throw error;
  }
  if (diagnostics !== undefined) {
    geometry.userData.fastVizCounted = true;
    diagnostics.inc("geometries");
  }
  return geometry;
}

export function updateSurfaceGeometry(
  THREE: ThreeNamespace,
  geometry: BufferGeometry,
  surface: SurfaceData,
  box: BoxTransform,
  zRange: Range,
  colormap: Colormap,
  diagnostics?: Diagnostics,
  solidRgb?: [number, number, number] | null,
): BufferGeometry {
  const position = geometry.getAttribute("position");
  if (position === undefined || position.count !== surface.valid.length) {
    disposeSurfaceGeometry(geometry, diagnostics);
    return buildSurfaceGeometry(THREE, surface, box, zRange, colormap, diagnostics, solidRgb);
  }

  writeGeometry(THREE, geometry, surface, box, zRange, colormap, solidRgb);
  return geometry;
}

export const FLOOR_PROJECTION_Z = -0.694;
export const FLOOR_CONTOUR_LINE_Z = -0.691;

export function buildFloorProjectionGeometry(
  THREE: ThreeNamespace,
  surface: SurfaceData,
  box: BoxTransform,
  zRange: Range,
  colormap: Colormap,
  diagnostics?: Diagnostics,
  solidRgb?: [number, number, number] | null,
): BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  try {
    writeGeometry(THREE, geometry, surface, box, zRange, colormap, solidRgb, FLOOR_PROJECTION_Z);
  } catch (error) {
    geometry.dispose();
    throw error;
  }
  if (diagnostics !== undefined) {
    geometry.userData.fastVizCounted = true;
    diagnostics.inc("geometries");
  }
  return geometry;
}

export function updateFloorProjectionGeometry(
  THREE: ThreeNamespace,
  geometry: BufferGeometry,
  surface: SurfaceData,
  box: BoxTransform,
  zRange: Range,
  colormap: Colormap,
  diagnostics?: Diagnostics,
  solidRgb?: [number, number, number] | null,
): BufferGeometry {
  const position = geometry.getAttribute("position");
  if (position === undefined || position.count !== surface.valid.length) {
    disposeSurfaceGeometry(geometry, diagnostics);
    return buildFloorProjectionGeometry(THREE, surface, box, zRange, colormap, diagnostics, solidRgb);
  }
  writeGeometry(THREE, geometry, surface, box, zRange, colormap, solidRgb, FLOOR_PROJECTION_Z);
  return geometry;
}

export function buildMeshFloorContourGeometry(
  THREE: ThreeNamespace,
  surface: SurfaceData,
  box: BoxTransform,
  zRange: Range,
  colormap: Colormap,
  diagnostics?: Diagnostics,
  solidRgb?: [number, number, number] | null,
): BufferGeometry {
  const vertexCount = surface.valid.length;
  const normPos = new Float32Array(vertexCount * 3);
  for (let v = 0; v < vertexCount; v += 1) {
    if (surface.valid[v] !== 1) continue;
    const o = v * 3;
    const x = surface.positions[o];
    const y = surface.positions[o + 1];
    const z = surface.positions[o + 2];
    if (x === undefined || y === undefined || z === undefined) continue;
    box.apply(x, y, z, normPos, o);
  }

  const segments = surface.indices !== undefined
    ? extractMeshFloorContourSegments(normPos, surface.valid, surface.indices, surface.positions, zRange)
    : [];

  const linePositions = new Float32Array(segments.length * 6);
  const lineColors = new Float32Array(segments.length * 6);
  const colorBuf = new Float32Array(3);

  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i];
    if (seg === undefined) continue;
    const po = i * 6;
    linePositions[po] = seg.x0;
    linePositions[po + 1] = seg.y0;
    linePositions[po + 2] = FLOOR_CONTOUR_LINE_Z;
    linePositions[po + 3] = seg.x1;
    linePositions[po + 4] = seg.y1;
    linePositions[po + 5] = FLOOR_CONTOUR_LINE_Z;

    let cr: number;
    let cg: number;
    let cb: number;
    if (solidRgb !== undefined && solidRgb !== null) {
      cr = solidRgb[0];
      cg = solidRgb[1];
      cb = solidRgb[2];
    } else {
      sampleColormap(colormap, seg.t, colorBuf, 0);
      cr = colorBuf[0] ?? 0;
      cg = colorBuf[1] ?? 0;
      cb = colorBuf[2] ?? 0;
    }
    const shade = seg.major ? 1.0 : 0.78;
    lineColors[po] = Math.min(1, cr * shade);
    lineColors[po + 1] = Math.min(1, cg * shade);
    lineColors[po + 2] = Math.min(1, cb * shade);
    lineColors[po + 3] = Math.min(1, cr * shade);
    lineColors[po + 4] = Math.min(1, cg * shade);
    lineColors[po + 5] = Math.min(1, cb * shade);
  }

  const geometry = new THREE.BufferGeometry();
  try {
    geometry.setAttribute("position", new THREE.BufferAttribute(linePositions, 3));
    geometry.setAttribute("color", new THREE.BufferAttribute(lineColors, 3));
    geometry.computeBoundingSphere();
  } catch (error) {
    geometry.dispose();
    throw error;
  }
  if (diagnostics !== undefined) {
    geometry.userData.fastVizCounted = true;
    diagnostics.inc("geometries");
  }
  return geometry;
}

export function updateMeshFloorContourGeometry(
  THREE: ThreeNamespace,
  geometry: BufferGeometry,
  surface: SurfaceData,
  box: BoxTransform,
  zRange: Range,
  colormap: Colormap,
  diagnostics?: Diagnostics,
  solidRgb?: [number, number, number] | null,
): BufferGeometry {
  disposeSurfaceGeometry(geometry, diagnostics);
  return buildMeshFloorContourGeometry(THREE, surface, box, zRange, colormap, diagnostics, solidRgb);
}

function selectIsolineIndices(totalVertices: number, targetDivisions: number): number[] {
  if (totalVertices <= 1) return [0];
  const maxIndex = totalVertices - 1;
  const divisions = Math.max(1, Math.min(maxIndex, targetDivisions));
  const chosen = new Set<number>([0, maxIndex]);
  for (let k = 1; k < divisions; k += 1) {
    chosen.add(Math.round((k * maxIndex) / divisions));
  }
  return [...chosen].sort((a, b) => a - b);
}

function computeNormalizedPositions(surface: SurfaceData, box: BoxTransform): {
  positions: Float32Array;
  maxSpan: number;
} {
  const positions = new Float32Array(surface.valid.length * 3);
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;

  for (let v = 0; v < surface.valid.length; v += 1) {
    if (surface.valid[v] !== 1) continue;
    const offset = v * 3;
    const x = surface.positions[offset];
    const y = surface.positions[offset + 1];
    const z = surface.positions[offset + 2];
    if (x === undefined || y === undefined || z === undefined) continue;
    box.apply(x, y, z, positions, offset);
    const nx = positions[offset] ?? 0;
    const ny = positions[offset + 1] ?? 0;
    const nz = positions[offset + 2] ?? 0;
    minX = Math.min(minX, nx);
    maxX = Math.max(maxX, nx);
    minY = Math.min(minY, ny);
    maxY = Math.max(maxY, ny);
    minZ = Math.min(minZ, nz);
    maxZ = Math.max(maxZ, nz);
  }

  const spanX = Number.isFinite(maxX - minX) ? maxX - minX : 0;
  const spanY = Number.isFinite(maxY - minY) ? maxY - minY : 0;
  const spanZ = Number.isFinite(maxZ - minZ) ? maxZ - minZ : 0;
  return {
    positions,
    maxSpan: Math.max(spanX, spanY, spanZ),
  };
}

function pushSegment(out: number[], positions: Float32Array, a: number, b: number): void {
  const oa = a * 3;
  const ob = b * 3;
  out.push(
    positions[oa] ?? 0,
    positions[oa + 1] ?? 0,
    positions[oa + 2] ?? 0,
    positions[ob] ?? 0,
    positions[ob + 1] ?? 0,
    positions[ob + 2] ?? 0,
  );
}

function createLineBufferGeometry(
  THREE: ThreeNamespace,
  coords: number[],
  diagnostics?: Diagnostics,
): BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(coords), 3));
  geometry.computeBoundingSphere();
  if (diagnostics !== undefined) {
    geometry.userData.fastVizCounted = true;
    diagnostics.inc("geometries");
  }
  return geometry;
}

function collectValidSurfaceEdgeSet(surface: SurfaceData): { edges: Set<number>; stride: number } {
  const stride = Math.max(1, surface.valid.length + 1);
  const edges = new Set<number>();
  const addEdge = (a: number, b: number): void => {
    const lo = a < b ? a : b;
    const hi = a < b ? b : a;
    edges.add(lo * stride + hi);
  };
  const indices = collectValidGridTriangles(surface.valid, surface.nu, surface.nv);
  for (let t = 0; t + 2 < indices.length; t += 3) {
    const i0 = indices[t];
    const i1 = indices[t + 1];
    const i2 = indices[t + 2];
    addEdge(i0, i1);
    addEdge(i1, i2);
    addEdge(i2, i0);
  }
  return { edges, stride };
}

function hasValidSurfaceEdge(edgeSet: Set<number>, stride: number, a: number, b: number): boolean {
  const lo = a < b ? a : b;
  const hi = a < b ? b : a;
  return edgeSet.has(lo * stride + hi);
}

/**
 * 生成无对角线斜杠的干净 (u, v) 参数等值网格线几何体，并根据曲面在盒内的归一化尺度自适应调整网格疏密，
 * 防止微元贴片在高采样率下糊成黑斑。仅绘制属于主表面有效三角形掩码的网格边。
 */
export function buildSurfaceGridGeometry(
  THREE: ThreeNamespace,
  surface: SurfaceData,
  box: BoxTransform,
  wireframe: boolean,
  diagnostics?: Diagnostics,
): BufferGeometry {
  if (surface.kind === "mesh") {
    if (!wireframe || surface.indices === undefined || surface.indices.length < 3) {
      return createLineBufferGeometry(THREE, [], diagnostics);
    }
    const { positions } = computeNormalizedPositions(surface, box);
    const seenEdges = new Set<number>();
    const coords: number[] = [];
    const stride = Math.max(1, surface.valid.length + 1);
    const addEdge = (a: number, b: number): void => {
      const lo = a < b ? a : b;
      const hi = a < b ? b : a;
      const key = lo * stride + hi;
      if (seenEdges.has(key)) return;
      seenEdges.add(key);
      pushSegment(coords, positions, lo, hi);
    };
    const indices = surface.indices;
    for (let t = 0; t + 2 < indices.length; t += 3) {
      const i0 = indices[t];
      const i1 = indices[t + 1];
      const i2 = indices[t + 2];
      addEdge(i0, i1);
      addEdge(i1, i2);
      addEdge(i2, i0);
    }
    return createLineBufferGeometry(THREE, coords, diagnostics);
  }

  const { positions, maxSpan } = computeNormalizedPositions(surface, box);
  const { edges: validEdges, stride: edgeStride } = collectValidSurfaceEdgeSet(surface);
  const baseDivisions = wireframe ? 22 : 12;
  const scale = Math.min(1, Math.max(0.22, maxSpan / 1.8));
  const targetDivisions = Math.max(2, Math.round(baseDivisions * scale));

  const rowIndices = selectIsolineIndices(surface.nv, targetDivisions);
  const colIndices = selectIsolineIndices(surface.nu, targetDivisions);
  const coords: number[] = [];

  for (const j of rowIndices) {
    const rowOffset = j * surface.nu;
    for (let i = 0; i < surface.nu - 1; i += 1) {
      const a = rowOffset + i;
      const b = a + 1;
      if (hasValidSurfaceEdge(validEdges, edgeStride, a, b)) {
        pushSegment(coords, positions, a, b);
      }
    }
  }

  for (const i of colIndices) {
    for (let j = 0; j < surface.nv - 1; j += 1) {
      const a = j * surface.nu + i;
      const b = a + surface.nu;
      if (hasValidSurfaceEdge(validEdges, edgeStride, a, b)) {
        pushSegment(coords, positions, a, b);
      }
    }
  }

  return createLineBufferGeometry(THREE, coords, diagnostics);
}

/** 生成曲面外边界轮廓线几何体，使切平面微元与底面投影微元边界清晰锐利。仅绘制属于主表面有效三角形掩码的边界段。 */
export function buildSurfaceBorderGeometry(
  THREE: ThreeNamespace,
  surface: SurfaceData,
  box: BoxTransform,
  diagnostics?: Diagnostics,
): BufferGeometry {
  if (surface.kind === "mesh") {
    return createLineBufferGeometry(THREE, [], diagnostics);
  }
  const { positions } = computeNormalizedPositions(surface, box);
  const { edges: validEdges, stride: edgeStride } = collectValidSurfaceEdgeSet(surface);
  const coords: number[] = [];

  if (surface.nv >= 1) {
    for (const j of surface.nv > 1 ? [0, surface.nv - 1] : [0]) {
      const rowOffset = j * surface.nu;
      for (let i = 0; i < surface.nu - 1; i += 1) {
        const a = rowOffset + i;
        const b = a + 1;
        if (hasValidSurfaceEdge(validEdges, edgeStride, a, b)) {
          pushSegment(coords, positions, a, b);
        }
      }
    }
  }
  if (surface.nu >= 1) {
    for (const i of surface.nu > 1 ? [0, surface.nu - 1] : [0]) {
      for (let j = 0; j < surface.nv - 1; j += 1) {
        const a = j * surface.nu + i;
        const b = a + surface.nu;
        if (hasValidSurfaceEdge(validEdges, edgeStride, a, b)) {
          pushSegment(coords, positions, a, b);
        }
      }
    }
  }

  return createLineBufferGeometry(THREE, coords, diagnostics);
}

function buildThickSegmentsGeometry(
  THREE: ThreeNamespace,
  coords: readonly number[],
  diagnostics?: Diagnostics,
): BufferGeometry {
  const segCount = Math.floor(coords.length / 6);
  const pos = new Float32Array(segCount * 12);
  const other = new Float32Array(segCount * 12);
  const side = new Float32Array(segCount * 4);
  const indices = new Uint32Array(segCount * 6);
  let validSegs = 0;

  for (let s = 0; s < segCount; s += 1) {
    const o = s * 6;
    const ax = coords[o] ?? 0;
    const ay = coords[o + 1] ?? 0;
    const az = coords[o + 2] ?? 0;
    const bx = coords[o + 3] ?? 0;
    const by = coords[o + 4] ?? 0;
    const bz = coords[o + 5] ?? 0;
    if (!(Math.hypot(bx - ax, by - ay, bz - az) > 1e-7)) continue;

    const vBase = validSegs * 4;
    const pBase = vBase * 3;
    // 0: A (-1), 1: A (+1), 2: B (+1), 3: B (-1)
    pos[pBase] = ax; pos[pBase + 1] = ay; pos[pBase + 2] = az;
    pos[pBase + 3] = ax; pos[pBase + 4] = ay; pos[pBase + 5] = az;
    pos[pBase + 6] = bx; pos[pBase + 7] = by; pos[pBase + 8] = bz;
    pos[pBase + 9] = bx; pos[pBase + 10] = by; pos[pBase + 11] = bz;

    other[pBase] = bx; other[pBase + 1] = by; other[pBase + 2] = bz;
    other[pBase + 3] = bx; other[pBase + 4] = by; other[pBase + 5] = bz;
    other[pBase + 6] = ax; other[pBase + 7] = ay; other[pBase + 8] = az;
    other[pBase + 9] = ax; other[pBase + 10] = ay; other[pBase + 11] = az;

    side[vBase] = -1;
    side[vBase + 1] = 1;
    side[vBase + 2] = -2;
    side[vBase + 3] = 2;

    const iBase = validSegs * 6;
    indices[iBase] = vBase;
    indices[iBase + 1] = vBase + 1;
    indices[iBase + 2] = vBase + 3;
    indices[iBase + 3] = vBase;
    indices[iBase + 4] = vBase + 3;
    indices[iBase + 5] = vBase + 2;
    validSegs += 1;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(pos.subarray(0, validSegs * 12), 3));
  geometry.setAttribute("aOther", new THREE.BufferAttribute(other.subarray(0, validSegs * 12), 3));
  geometry.setAttribute("aSide", new THREE.BufferAttribute(side.subarray(0, validSegs * 4), 1));
  geometry.setIndex(new THREE.BufferAttribute(indices.subarray(0, validSegs * 6), 1));
  geometry.computeBoundingSphere();
  if (diagnostics !== undefined) {
    geometry.userData.fastVizCounted = true;
    diagnostics.inc("geometries");
  }
  return geometry;
}

function pushDashedSegment(
  coords: number[],
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  arcOffset: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  const segLen = Math.hypot(dx, dy, dz);
  if (!(segLen > 1e-7)) return arcOffset;
  const dashLen = 0.045;
  const period = 0.077;
  let travelled = 0;
  while (travelled < segLen - 1e-6) {
    const cyclePos = (arcOffset + travelled) % period;
    if (cyclePos < dashLen - 1e-6) {
      const step = Math.max(1e-6, Math.min(segLen - travelled, dashLen - cyclePos));
      const t0 = travelled / segLen;
      const t1 = Math.min(1, (travelled + step) / segLen);
      coords.push(ax + dx * t0, ay + dy * t0, az + dz * t0, ax + dx * t1, ay + dy * t1, az + dz * t1);
      travelled += step;
    } else {
      const rem = period - cyclePos;
      travelled += Math.max(1e-6, Math.min(segLen - travelled, rem > 1e-6 ? rem : period));
    }
  }
  return arcOffset + segLen;
}

/** 生成 3D 空间曲线（支持连续实线与等弧长空间虚线）的屏幕空间宽线几何体。 */
export function buildCurve3DGeometry(
  THREE: ThreeNamespace,
  curve: Curve3DData,
  box: BoxTransform,
  dashed: boolean,
  diagnostics?: Diagnostics,
): BufferGeometry {
  const count = curve.valid.length;
  const normalized = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) {
    if (curve.valid[i] !== 1) continue;
    const o = i * 3;
    box.apply(curve.positions[o] ?? 0, curve.positions[o + 1] ?? 0, curve.positions[o + 2] ?? 0, normalized, o);
  }

  const coords: number[] = [];
  let arcLength = 0;
  for (let i = 0; i < count - 1; i += 1) {
    if (curve.valid[i] !== 1 || curve.valid[i + 1] !== 1) {
      arcLength = 0;
      continue;
    }
    if (!dashed) {
      pushSegment(coords, normalized, i, i + 1);
    } else {
      const oa = i * 3;
      const ob = oa + 3;
      arcLength = pushDashedSegment(
        coords,
        normalized[oa] ?? 0, normalized[oa + 1] ?? 0, normalized[oa + 2] ?? 0,
        normalized[ob] ?? 0, normalized[ob + 1] ?? 0, normalized[ob + 2] ?? 0,
        arcLength,
      );
    }
  }
  return buildThickSegmentsGeometry(THREE, coords, diagnostics);
}

export const VECTOR3D_CONE_HEIGHT = 0.085;
export const VECTOR3D_CONE_RADIUS = 0.028;

export interface Vector3DMetrics {
  startBox: [number, number, number];
  endBox: [number, number, number];
  direction: [number, number, number];
  boxLength: number;
  valid: boolean;
}

export interface Vector3DGeometryResult extends Vector3DMetrics {
  shaftGeometry: BufferGeometry;
  headGeometry: BufferGeometry;
}

export function computeVector3DMetrics(
  vector: Vector3DData,
  box: BoxTransform,
): Vector3DMetrics {
  if (!vector.valid) {
    return {
      startBox: [0, 0, 0],
      endBox: [0, 0, 0],
      direction: [0, 1, 0],
      boxLength: 0,
      valid: false,
    };
  }
  const buf = new Float32Array(3);
  box.apply(vector.x, vector.y, vector.z, buf, 0);
  const sx = buf[0] ?? 0;
  const sy = buf[1] ?? 0;
  const sz = buf[2] ?? 0;
  box.apply(vector.x + vector.dx, vector.y + vector.dy, vector.z + vector.dz, buf, 0);
  const ex = buf[0] ?? 0;
  const ey = buf[1] ?? 0;
  const ez = buf[2] ?? 0;
  const vx = ex - sx;
  const vy = ey - sy;
  const vz = ez - sz;
  const boxLength = Math.hypot(vx, vy, vz);
  if (!(boxLength >= 1e-6) || !Number.isFinite(boxLength)) {
    return {
      startBox: [sx, sy, sz],
      endBox: [ex, ey, ez],
      direction: [0, 1, 0],
      boxLength: Number.isFinite(boxLength) ? boxLength : 0,
      valid: false,
    };
  }
  return {
    startBox: [sx, sy, sz],
    endBox: [ex, ey, ez],
    direction: [vx / boxLength, vy / boxLength, vz / boxLength],
    boxLength,
    valid: true,
  };
}

export function buildVector3DShaftGeometry(
  THREE: ThreeNamespace,
  metrics: Vector3DMetrics,
  dashed: boolean,
  diagnostics?: Diagnostics,
  coneHeight = VECTOR3D_CONE_HEIGHT,
): BufferGeometry {
  const coords: number[] = [];
  const trimLen = Math.min(metrics.boxLength * 0.55, coneHeight * 0.85);
  if (metrics.valid && metrics.boxLength > trimLen + 1e-6) {
    const shaftLen = metrics.boxLength - trimLen;
    const [sx, sy, sz] = metrics.startBox;
    const [dx, dy, dz] = metrics.direction;
    const ex = sx + dx * shaftLen;
    const ey = sy + dy * shaftLen;
    const ez = sz + dz * shaftLen;
    if (!dashed) {
      coords.push(sx, sy, sz, ex, ey, ez);
    } else {
      pushDashedSegment(coords, sx, sy, sz, ex, ey, ez, 0);
    }
  }
  return buildThickSegmentsGeometry(THREE, coords, diagnostics);
}

export function vectorHeadScaleForWidth(width: number, boxLength: number): number {
  const desired = 0.72 + Math.min(6, Math.max(0.5, width)) * 0.14;
  return Math.min(desired, boxLength / VECTOR3D_CONE_HEIGHT);
}

export function buildVector3DGeometry(
  THREE: ThreeNamespace,
  vector: Vector3DData,
  box: BoxTransform,
  dashed: boolean,
  diagnostics?: Diagnostics,
  width = 2.1,
): Vector3DGeometryResult {
  const metrics = computeVector3DMetrics(vector, box);
  const headScale = vectorHeadScaleForWidth(width, metrics.boxLength);
  const shaftGeometry = buildVector3DShaftGeometry(THREE, metrics, dashed, diagnostics, VECTOR3D_CONE_HEIGHT * headScale);
  let headGeometry: BufferGeometry;
  try {
    headGeometry = new THREE.ConeGeometry(VECTOR3D_CONE_RADIUS, VECTOR3D_CONE_HEIGHT, 12);
    if (diagnostics !== undefined) {
      headGeometry.userData.fastVizCounted = true;
      diagnostics.inc("geometries");
    }
  } catch (error) {
    disposeSurfaceGeometry(shaftGeometry, diagnostics);
    throw error;
  }
  return {
    ...metrics,
    shaftGeometry,
    headGeometry,
  };
}

export function disposeSurfaceGeometry(geometry: BufferGeometry, diagnostics?: Diagnostics): void {
  try {
    geometry.dispose();
  } finally {
    if (geometry.userData.fastVizCounted === true) {
      geometry.userData.fastVizCounted = false;
      diagnostics?.dec("geometries");
    }
  }
}
