export const LIMITS = {
  maxResolution3D: 200,
  maxSurfaces: 4,
  maxEval3D: 4 * 201 * 201,
  maxCurves: 8,
  maxPoints3D: 16,
  curveSamples3D: 128,
  initialSamples2D: 256,
  maxSamples2D: 8192,
  maxSubdivisionDepth: 6,
} as const;
