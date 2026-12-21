import { FastVizError, type FastVizErrorDetail } from "../errors";
import { compileExpression, type CompiledExpression } from "../expr";
import type {
  Curve3DSpec,
  Plot3DSpec,
  Point3DSpec,
  Range,
  ReadoutSpec,
  Surface3D,
  Vector3DSpec,
} from "../types";
import { parseImplicitEquation } from "./implicitEquation";

export type CompiledSurface3D =
  | { type: "explicit"; z: CompiledExpression; resolution?: number }
  | { type: "parametric"; x: CompiledExpression; y: CompiledExpression; z: CompiledExpression; u: Range; v: Range; resolution?: number }
  | { type: "implicit"; expr: CompiledExpression; iso: number; resolution?: number };

export interface CompiledCurve3D {
  x: CompiledExpression;
  y: CompiledExpression;
  z: CompiledExpression;
  t: Range;
}

export interface CompiledPoint3D {
  x: CompiledExpression;
  y: CompiledExpression;
  z: CompiledExpression;
}

export interface CompiledVector3D {
  x: CompiledExpression;
  y: CompiledExpression;
  z: CompiledExpression;
  dx: CompiledExpression;
  dy: CompiledExpression;
  dz: CompiledExpression;
}

export interface CompiledReadoutItem {
  label: string;
  expr: CompiledExpression;
  precision?: number;
}

export interface CompiledPlot3D {
  spec: Plot3DSpec;
  surfaces: CompiledSurface3D[];
  curves: CompiledCurve3D[];
  points: CompiledPoint3D[];
  vectors: CompiledVector3D[];
  readout: CompiledReadoutItem[];
  paramNames: string[];
}

export type ExpressionErrorDetailMapper = (
  detail: FastVizErrorDetail | undefined,
  fieldPath: string,
  rawExpression: string,
  l1Index?: number,
) => FastVizErrorDetail | undefined;

export interface CompilePlot3DOptions {
  /** Whether to compile readout expressions (defaults to true; Worker disables unused readouts). */
  includeReadout?: boolean;
  /** True when the spec originated from L1 shorthand lines so error locations keep line offsets. */
  isL1?: boolean;
  /** Optional host/source-aware mapper for expression compile errors. */
  mapErrorDetail?: ExpressionErrorDetailMapper;
}

function compileWithContext(
  expression: string,
  variables: string[],
  prefix: string,
  fieldPath: string,
  options?: CompilePlot3DOptions,
  l1Index?: number,
  rawExpression?: string,
): CompiledExpression {
  try {
    return compileExpression(expression, variables);
  } catch (error) {
    if (error instanceof FastVizError) {
      const mapped = options?.mapErrorDetail !== undefined
        ? options.mapErrorDetail(error.detail, fieldPath, rawExpression ?? expression, l1Index)
        : {
            ...error.detail,
            field: fieldPath,
          };
      throw new FastVizError(error.code, `${prefix}${error.message}`, mapped);
    }
    throw error;
  }
}

export function compileExplicitSurface3D(
  surface: Extract<Surface3D, { type: "explicit" }>,
  paramNames: string[],
  index: number,
  fieldPath: string,
  options?: CompilePlot3DOptions,
): Extract<CompiledSurface3D, { type: "explicit" }> {
  return {
    type: "explicit",
    z: compileWithContext(
      surface.z,
      ["x", "y", ...paramNames],
      `第 ${index + 1} 个曲面：`,
      fieldPath,
      options,
      options?.isL1 === true ? index : undefined,
    ),
    ...(surface.resolution !== undefined ? { resolution: surface.resolution } : {}),
  };
}

export function compileImplicitSurface3D(
  surface: Extract<Surface3D, { type: "implicit" }>,
  paramNames: string[],
  surfaceIndex: number,
  implicitIndex: number,
  options?: CompilePlot3DOptions,
): Extract<CompiledSurface3D, { type: "implicit" }> {
  const fieldPath = `implicit[${implicitIndex}]`;
  const parsed = parseImplicitEquation(surface.expr, surface.iso, fieldPath);
  return {
    type: "implicit",
    expr: compileWithContext(
      parsed.compileExpr,
      ["x", "y", "z", ...paramNames],
      `第 ${surfaceIndex + 1} 个曲面：`,
      fieldPath,
      options,
      undefined,
      surface.expr,
    ),
    iso: parsed.iso ?? 0,
    ...(surface.resolution !== undefined ? { resolution: surface.resolution } : {}),
  };
}

export function compileParametricSurface3D(
  surface: Extract<Surface3D, { type: "parametric" }>,
  paramNames: string[],
  surfaceIndex: number,
  parametricIndex: number,
  options?: CompilePlot3DOptions,
): Extract<CompiledSurface3D, { type: "parametric" }> {
  const variables = ["u", "v", ...paramNames];
  const prefix = `第 ${surfaceIndex + 1} 个曲面：`;
  return {
    type: "parametric",
    x: compileWithContext(surface.x, variables, prefix, `parametric[${parametricIndex}].x`, options),
    y: compileWithContext(surface.y, variables, prefix, `parametric[${parametricIndex}].y`, options),
    z: compileWithContext(surface.z, variables, prefix, `parametric[${parametricIndex}].z`, options),
    u: surface.u,
    v: surface.v,
    ...(surface.resolution !== undefined ? { resolution: surface.resolution } : {}),
  };
}

export function compileSurfaces3D(
  surfaces: readonly Surface3D[],
  paramNames: string[],
  options?: CompilePlot3DOptions,
): CompiledSurface3D[] {
  const explicitCount = surfaces.filter((s) => s.type === "explicit").length;
  let parametricSeen = 0;
  let implicitSeen = 0;
  return surfaces.map((surface, index) => {
    if (surface.type === "explicit") {
      const fieldPath = explicitCount === 1 ? "z" : `z[${index}]`;
      return compileExplicitSurface3D(surface, paramNames, index, fieldPath, options);
    }
    if (surface.type === "implicit") {
      return compileImplicitSurface3D(surface, paramNames, index, implicitSeen++, options);
    }
    return compileParametricSurface3D(surface, paramNames, index, parametricSeen++, options);
  });
}

export function compileCurves3D(
  curves: readonly Curve3DSpec[] | undefined,
  paramNames: string[],
  options?: CompilePlot3DOptions,
): CompiledCurve3D[] {
  return (curves ?? []).map((curve, index) => {
    const prefix = `第 ${index + 1} 条 3D 曲线：`;
    const vars = ["t", ...paramNames];
    return {
      x: compileWithContext(curve.x, vars, prefix, `curves[${index}].x`, options),
      y: compileWithContext(curve.y, vars, prefix, `curves[${index}].y`, options),
      z: compileWithContext(curve.z, vars, prefix, `curves[${index}].z`, options),
      t: curve.t,
    };
  });
}

export function compilePoints3D(
  points: readonly Point3DSpec[] | undefined,
  paramNames: string[],
  options?: CompilePlot3DOptions,
): CompiledPoint3D[] {
  return (points ?? []).map((point, index) => {
    const prefix = `第 ${index + 1} 个 3D 点：`;
    const vars = [...paramNames];
    return {
      x: compileWithContext(point.x, vars, prefix, `points[${index}].x`, options),
      y: compileWithContext(point.y, vars, prefix, `points[${index}].y`, options),
      z: compileWithContext(point.z, vars, prefix, `points[${index}].z`, options),
    };
  });
}

export function compileVectors3D(
  vectors: readonly Vector3DSpec[] | undefined,
  paramNames: string[],
  options?: CompilePlot3DOptions,
): CompiledVector3D[] {
  return (vectors ?? []).map((vec, index) => {
    const prefix = `第 ${index + 1} 个 3D 向量：`;
    const vars = [...paramNames];
    return {
      x: compileWithContext(vec.x, vars, prefix, `vectors[${index}].x`, options),
      y: compileWithContext(vec.y, vars, prefix, `vectors[${index}].y`, options),
      z: compileWithContext(vec.z, vars, prefix, `vectors[${index}].z`, options),
      dx: compileWithContext(vec.dx, vars, prefix, `vectors[${index}].dx`, options),
      dy: compileWithContext(vec.dy, vars, prefix, `vectors[${index}].dy`, options),
      dz: compileWithContext(vec.dz, vars, prefix, `vectors[${index}].dz`, options),
    };
  });
}

export function compileReadout3D(
  readout: readonly ReadoutSpec[] | undefined,
  paramNames: string[],
  options?: CompilePlot3DOptions,
): CompiledReadoutItem[] {
  return (readout ?? []).map((item, index) => ({
    label: item.label,
    expr: compileWithContext(
      item.expr,
      [...paramNames],
      `第 ${index + 1} 个读数项：`,
      `readout[${index}].expr`,
      options,
    ),
    ...(item.precision !== undefined ? { precision: item.precision } : {}),
  }));
}

/**
 * Shared pure Plot3D compiler used identically by main-thread parsePlot3D
 * and the background sampling worker. Zero DOM, YAML, or Worker dependencies.
 */
export function compilePlot3DSpec(spec: Plot3DSpec, options?: CompilePlot3DOptions): CompiledPlot3D {
  const paramNames = spec.params.map((param) => param.name);
  return {
    spec,
    surfaces: compileSurfaces3D(spec.surfaces, paramNames, options),
    curves: compileCurves3D(spec.curves, paramNames, options),
    points: compilePoints3D(spec.points, paramNames, options),
    vectors: compileVectors3D(spec.vectors, paramNames, options),
    readout: options?.includeReadout === false ? [] : compileReadout3D(spec.readout, paramNames, options),
    paramNames,
  };
}
