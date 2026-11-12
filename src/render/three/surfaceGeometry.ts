import type { Diagnostics } from "../../core/runtime/diagnostics";
import type { BoxTransform } from "../../core/math";
import type { Colormap, Range, SurfaceData } from "../../core/types";
import { sampleColormap } from "../colormap";

type ThreeNamespace = typeof import("three");

function fillGeometryArrays(
  surface: SurfaceData,
  box: BoxTransform,
  zRange: Range,
  colormap: Colormap,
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
    const t = span > 0 ? Math.min(1, Math.max(0, (z - zRange.min) / span)) : 0.5;
    sampleColormap(colormap, t, color, 0);
    colors[offset] = color[0] ?? 0;
    colors[offset + 1] = color[1] ?? 0;
    colors[offset + 2] = color[2] ?? 0;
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
): void {
  const arrays = fillGeometryArrays(surface, box, zRange, colormap);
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
): import("three").BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  try {
    writeGeometry(THREE, geometry, surface, box, zRange, colormap);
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
): import("three").BufferGeometry {
  const position = geometry.getAttribute("position");
  if (position === undefined || position.count !== surface.valid.length) {
    disposeSurfaceGeometry(geometry, diagnostics);
    return buildSurfaceGeometry(THREE, surface, box, zRange, colormap, diagnostics);
  }

  writeGeometry(THREE, geometry, surface, box, zRange, colormap);
  return geometry;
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
