import type { Diagnostics } from "../../core/runtime/diagnostics";
import type { BoxTransform } from "../../core/math";
import type { Colormap, Curve3DData, Range, SurfaceData } from "../../core/types";
import { sampleColormap } from "../colormap";

type ThreeNamespace = typeof import("three");

function fillGeometryArrays(
  surface: SurfaceData,
  box: BoxTransform,
  zRange: Range,
  colormap: Colormap,
  solidRgb?: [number, number, number] | null,
): { positions: Float32Array; colors: Float32Array; indices: Uint32Array } {
  const positions = new Float32Array(surface.valid.length * 3);
  const colors = new Float32Array(surface.valid.length * 3);
  const color = new Float32Array(3);
  const span = zRange.max - zRange.min;

  for (let vertex = 0; vertex < surface.valid.length; vertex += 1) {
    const offset = vertex * 3;
    const x = surface.positions[offset];
    const y = surface.positions[offset + 1];
    const z = surface.positions[offset + 2];
    if (surface.valid[vertex] !== 1 || x === undefined || y === undefined || z === undefined) {
      continue;
    }
    box.apply(x, y, z, positions, offset);
    if (solidRgb !== undefined && solidRgb !== null) {
      colors[offset] = solidRgb[0];
      colors[offset + 1] = solidRgb[1];
      colors[offset + 2] = solidRgb[2];
    } else {
      const t = span > 0 ? Math.min(1, Math.max(0, (z - zRange.min) / span)) : 0.5;
      sampleColormap(colormap, t, color, 0);
      colors[offset] = color[0] ?? 0;
      colors[offset + 1] = color[1] ?? 0;
      colors[offset + 2] = color[2] ?? 0;
    }
  }

  const indices: number[] = [];
  for (let j = 0; j < surface.nv - 1; j += 1) {
    for (let i = 0; i < surface.nu - 1; i += 1) {
      const a = j * surface.nu + i;
      const b = a + 1;
      const c = a + surface.nu;
      const d = c + 1;
      if (surface.valid[a] === 1 && surface.valid[b] === 1 && surface.valid[d] === 1) {
        indices.push(a, b, d);
      }
      if (surface.valid[a] === 1 && surface.valid[d] === 1 && surface.valid[c] === 1) {
        indices.push(a, d, c);
      }
    }
  }
  return { positions, colors, indices: new Uint32Array(indices) };
}

function writeGeometry(
  THREE: ThreeNamespace,
  geometry: import("three").BufferGeometry,
  surface: SurfaceData,
  box: BoxTransform,
  zRange: Range,
  colormap: Colormap,
  solidRgb?: [number, number, number] | null,
): void {
  const arrays = fillGeometryArrays(surface, box, zRange, colormap, solidRgb);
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
  geometry.setIndex(new THREE.BufferAttribute(arrays.indices, 1));
  geometry.computeVertexNormals();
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
): import("three").BufferGeometry {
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
  geometry: import("three").BufferGeometry,
  surface: SurfaceData,
  box: BoxTransform,
  zRange: Range,
  colormap: Colormap,
  diagnostics?: Diagnostics,
  solidRgb?: [number, number, number] | null,
): import("three").BufferGeometry {
  const position = geometry.getAttribute("position");
  if (position === undefined || position.count !== surface.valid.length) {
    disposeSurfaceGeometry(geometry, diagnostics);
    return buildSurfaceGeometry(THREE, surface, box, zRange, colormap, diagnostics, solidRgb);
  }

  writeGeometry(THREE, geometry, surface, box, zRange, colormap, solidRgb);
  return geometry;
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
): import("three").BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(coords), 3));
  geometry.computeBoundingSphere();
  if (diagnostics !== undefined) {
    geometry.userData.fastVizCounted = true;
    diagnostics.inc("geometries");
  }
  return geometry;
}

/**
 * 生成无对角线斜杠的干净 (u, v) 参数等值网格线几何体，并根据曲面在盒内的归一化尺度自适应调整网格疏密，
 * 防止微元贴片在高采样率下糊成黑斑。
 */
export function buildSurfaceGridGeometry(
  THREE: ThreeNamespace,
  surface: SurfaceData,
  box: BoxTransform,
  wireframe: boolean,
  diagnostics?: Diagnostics,
): import("three").BufferGeometry {
  const { positions, maxSpan } = computeNormalizedPositions(surface, box);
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
      if (surface.valid[a] === 1 && surface.valid[b] === 1) {
        pushSegment(coords, positions, a, b);
      }
    }
  }

  for (const i of colIndices) {
    for (let j = 0; j < surface.nv - 1; j += 1) {
      const a = j * surface.nu + i;
      const b = a + surface.nu;
      if (surface.valid[a] === 1 && surface.valid[b] === 1) {
        pushSegment(coords, positions, a, b);
      }
    }
  }

  return createLineBufferGeometry(THREE, coords, diagnostics);
}

/** 生成曲面外边界轮廓线几何体，使切平面微元与底面投影微元边界清晰锐利。 */
export function buildSurfaceBorderGeometry(
  THREE: ThreeNamespace,
  surface: SurfaceData,
  box: BoxTransform,
  diagnostics?: Diagnostics,
): import("three").BufferGeometry {
  const { positions } = computeNormalizedPositions(surface, box);
  const coords: number[] = [];

  if (surface.nv >= 1) {
    for (const j of surface.nv > 1 ? [0, surface.nv - 1] : [0]) {
      const rowOffset = j * surface.nu;
      for (let i = 0; i < surface.nu - 1; i += 1) {
        const a = rowOffset + i;
        const b = a + 1;
        if (surface.valid[a] === 1 && surface.valid[b] === 1) {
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
        if (surface.valid[a] === 1 && surface.valid[b] === 1) {
          pushSegment(coords, positions, a, b);
        }
      }
    }
  }

  return createLineBufferGeometry(THREE, coords, diagnostics);
}

/** 生成 3D 空间曲线（支持连续实线与等弧长空间虚线）的 LineSegments 几何体。 */
export function buildCurve3DGeometry(
  THREE: ThreeNamespace,
  curve: Curve3DData,
  box: BoxTransform,
  dashed: boolean,
  diagnostics?: Diagnostics,
): import("three").BufferGeometry {
  const count = curve.valid.length;
  const normalized = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) {
    if (curve.valid[i] !== 1) continue;
    const offset = i * 3;
    box.apply(
      curve.positions[offset] ?? 0,
      curve.positions[offset + 1] ?? 0,
      curve.positions[offset + 2] ?? 0,
      normalized,
      offset,
    );
  }

  const coords: number[] = [];
  if (!dashed) {
    for (let i = 0; i < count - 1; i += 1) {
      if (curve.valid[i] === 1 && curve.valid[i + 1] === 1) {
        pushSegment(coords, normalized, i, i + 1);
      }
    }
    return createLineBufferGeometry(THREE, coords, diagnostics);
  }

  const dashLen = 0.045;
  const gapLen = 0.032;
  const period = dashLen + gapLen;
  let arcLength = 0;

  for (let i = 0; i < count - 1; i += 1) {
    if (curve.valid[i] !== 1 || curve.valid[i + 1] !== 1) {
      arcLength = 0;
      continue;
    }
    const oa = i * 3;
    const ob = (i + 1) * 3;
    const ax = normalized[oa] ?? 0;
    const ay = normalized[oa + 1] ?? 0;
    const az = normalized[oa + 2] ?? 0;
    const bx = normalized[ob] ?? 0;
    const by = normalized[ob + 1] ?? 0;
    const bz = normalized[ob + 2] ?? 0;
    const dx = bx - ax;
    const dy = by - ay;
    const dz = bz - az;
    const segLen = Math.hypot(dx, dy, dz);
    if (!(segLen > 1e-7)) continue;

    let travelled = 0;
    while (travelled < segLen - 1e-6) {
      const cyclePos = (arcLength + travelled) % period;
      if (cyclePos < dashLen - 1e-6) {
        const step = Math.max(1e-6, Math.min(segLen - travelled, dashLen - cyclePos));
        const t0 = travelled / segLen;
        const t1 = Math.min(1, (travelled + step) / segLen);
        coords.push(
          ax + dx * t0,
          ay + dy * t0,
          az + dz * t0,
          ax + dx * t1,
          ay + dy * t1,
          az + dz * t1,
        );
        travelled += step;
      } else {
        const remainingInCycle = period - cyclePos;
        const step = Math.max(1e-6, Math.min(segLen - travelled, remainingInCycle > 1e-6 ? remainingInCycle : period));
        travelled += step;
      }
    }
    arcLength += segLen;
  }

  return createLineBufferGeometry(THREE, coords, diagnostics);
}

export function disposeSurfaceGeometry(geometry: import("three").BufferGeometry, diagnostics?: Diagnostics): void {
  try {
    geometry.dispose();
  } finally {
    if (geometry.userData.fastVizCounted === true) {
      geometry.userData.fastVizCounted = false;
      diagnostics?.dec("geometries");
    }
  }
}
