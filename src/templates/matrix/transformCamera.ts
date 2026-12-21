import { applyMat2, type Mat2 } from "./eigen2d";
import type { Transform2DSpec } from "./schema";
import { clampTransformCamera, type TransformCamera, type WorldViewportMetrics } from "./transformGridMath";

export interface StageRectLike {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export function computeTransformViewportExtent(spec: Transform2DSpec, matrix: Mat2): number {
  if (spec.range !== null) return spec.range;
  const pts: Array<[number, number]> = [
    [1, 0],
    [0, 1],
    [1, 1],
    applyMat2(matrix, 1, 0),
    applyMat2(matrix, 0, 1),
    applyMat2(matrix, 1, 1),
  ];
  for (const v of spec.vectors) {
    pts.push([v.x, v.y], applyMat2(matrix, v.x, v.y));
  }
  let maxCoord = 2.5;
  for (const [x, y] of pts) {
    const m = Math.max(Math.abs(x), Math.abs(y));
    if (Number.isFinite(m) && m > maxCoord) maxCoord = m;
  }
  return Math.min(20, Math.ceil(maxCoord * 1.25));
}

export function computeDefaultTransformCamera(spec: Transform2DSpec, matrix: Mat2): TransformCamera {
  return clampTransformCamera({
    centerX: 0,
    centerY: 0,
    worldHalfSpan: computeTransformViewportExtent(spec, matrix),
  });
}

export function clientToStagePointPure(
  clientX: number,
  clientY: number,
  rect: StageRectLike | null,
  stageWidth: number,
  stageHeight: number,
): { x: number; y: number } {
  if (rect === null) return { x: stageWidth * 0.5, y: stageHeight * 0.5 };
  if (rect.width > 0 && rect.height > 0) {
    return {
      x: ((clientX - rect.left) / rect.width) * stageWidth,
      y: ((clientY - rect.top) / rect.height) * stageHeight,
    };
  }
  return { x: clientX, y: clientY };
}

export function clientDeltaToStageDeltaPure(
  dx: number,
  dy: number,
  rect: StageRectLike | null,
  stageWidth: number,
  stageHeight: number,
): { dx: number; dy: number } {
  if (rect === null) return { dx, dy };
  const scaleX = rect.width > 0 ? stageWidth / rect.width : 1;
  const scaleY = rect.height > 0 ? stageHeight / rect.height : 1;
  return { dx: dx * scaleX, dy: dy * scaleY };
}

/**
 * Anchor-preserving zoom calculation: keeps the world coordinates under anchorStage
 * fixed after clamping worldHalfSpan. Zero DOM dependencies.
 */
export function zoomTransformCameraAtAnchor(
  camera: TransformCamera,
  metricsBefore: Pick<WorldViewportMetrics, "screenToWorldX" | "screenToWorldY">,
  factor: number,
  anchorStage: { x: number; y: number },
): TransformCamera {
  if (!Number.isFinite(factor) || factor <= 0) return camera;
  const anchorWorldX = metricsBefore.screenToWorldX(anchorStage.x);
  const anchorWorldY = metricsBefore.screenToWorldY(anchorStage.y);

  const nextCam = clampTransformCamera({
    centerX: camera.centerX,
    centerY: camera.centerY,
    worldHalfSpan: camera.worldHalfSpan / factor,
  });
  const spanRatio = nextCam.worldHalfSpan / camera.worldHalfSpan;
  return clampTransformCamera({
    centerX: anchorWorldX - (anchorWorldX - camera.centerX) * spanRatio,
    centerY: anchorWorldY - (anchorWorldY - camera.centerY) * spanRatio,
    worldHalfSpan: nextCam.worldHalfSpan,
  });
}
