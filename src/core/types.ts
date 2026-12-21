export interface Range {
  min: number;
  max: number;
}

export interface ParamSpec {
  name: string;
  min: number;
  max: number;
  value: number;
  step: number;
}

export interface ParamPresetSpec {
  label: string;
  values: Record<string, number>;
}

export interface SandboxParamPresetSpec {
  label: string;
  values: Record<string, number | boolean>;
}

export interface BooleanParamSpec {
  name: string;
  value: boolean;
}

export type SandboxParamSpec =
  | ({ type: "number" } & ParamSpec)
  | ({ type: "boolean" } & BooleanParamSpec);

export interface ReadoutSpec {
  label: string;
  expr: string;
  precision?: number;
}

export interface ReadoutValue {
  label: string;
  value: number;
  formatted: string;
  status?: "normal" | "warning" | "error";
  title?: string;
}

export type FrameQuality = "preview" | "final";

export interface FrameVersionToken {
  readonly instanceId: string;
  readonly generation: number;
  readonly revision: number;
  readonly quality: FrameQuality;
}

export interface FrameCommitState {
  readonly instanceId: string;
  generation: number;
  targetRevision: number;
  committedRevision: number;
  committedQuality: FrameQuality;
  disposed: boolean;
}

export const PLOT_STYLES = ["fresh", "ocean", "sunset", "academic", "monochrome"] as const;
export type PlotStyle = (typeof PLOT_STYLES)[number];

export const PLOT3D_FINISHES = ["standard", "glass", "jelly", "clay", "editorial", "holo"] as const;
export type Plot3DFinish = (typeof PLOT3D_FINISHES)[number];

export const COLORMAPS = ["fresh", "ocean", "sunset", "viridis", "coolwarm", "plasma", "ink"] as const;
export type Colormap = (typeof COLORMAPS)[number];

export const STYLE_DEFAULT_COLORMAP: Readonly<Record<PlotStyle, Colormap>> = {
  fresh: "fresh",
  ocean: "ocean",
  sunset: "sunset",
  academic: "viridis",
  monochrome: "ink",
};

export type Vec3Tuple = [number, number, number];

export interface View3D {
  yaw: number;
  pitch: number;
  distance: number;
  /** 归一化场景坐标中的注视目标点；省略时默认为原点 [0, 0, 0]。 */
  target?: Vec3Tuple;
}

export interface SurfaceAppearance {
  color?: string;
  opacity?: number;
  wireframe?: boolean;
  resolution?: number;
  label?: string;
}

export type Surface3D =
  | ({ type: "explicit"; z: string } & SurfaceAppearance)
  | ({ type: "parametric"; x: string; y: string; z: string; u: Range; v: Range } & SurfaceAppearance)
  | ({ type: "implicit"; expr: string; iso?: number } & SurfaceAppearance);

export interface Curve3DSpec {
  x: string;
  y: string;
  z: string;
  t: Range;
  color?: string;
  dashed?: boolean;
  width?: number;
  label?: string;
}

export interface Point3DSpec {
  x: string;
  y: string;
  z: string;
  color?: string;
  size?: number;
  label?: string;
}

export interface Vector3DSpec {
  x: string;
  y: string;
  z: string;
  dx: string;
  dy: string;
  dz: string;
  color?: string;
  width?: number;
  dashed?: boolean;
  label?: string;
}

export interface Vector2DSpec {
  x: string;
  y: string;
  dx: string;
  dy: string;
  color?: string;
  width?: number;
  dashed?: boolean;
  label?: string;
}

export interface Point2DSpec {
  x: string;
  y: string;
  color?: string;
  size?: number;
  label?: string;
}

export interface Plot3DSpec {
  kind: "plot3d";
  surfaces: Surface3D[];
  curves?: Curve3DSpec[];
  points?: Point3DSpec[];
  vectors?: Vector3DSpec[];
  x: Range;
  y: Range;
  z: Range | null;
  params: ParamSpec[];
  paramPresets?: ParamPresetSpec[];
  readout?: ReadoutSpec[];
  resolution: number;
  colormap: Colormap;
  style?: PlotStyle | null;
  finish?: Plot3DFinish | null;
  contours?: boolean;
  floorProjection?: boolean;
  opacity?: number;
  wireframe: boolean;
  view: View3D;
  height: number;
  title: string | null;
  /** 保留用户输入的范围文本，供保存视图时尽量原样写回。 */
  rawRanges?: Record<string, [string | number, string | number]>;
  /** 标记用户是否在配置中显式指定了 colormap。 */
  colormapExplicit?: boolean;
  /** 标记用户是否在配置中显式指定了 contours / wireframe / floorProjection。 */
  contoursExplicit?: boolean;
  wireframeExplicit?: boolean;
  floorProjectionExplicit?: boolean;
}

export interface Curve2DAppearance {
  color?: string;
  dashed?: boolean;
  width?: number;
  opacity?: number;
  label?: string;
}

export type Curve2D =
  | ({ type: "function"; y: string } & Curve2DAppearance)
  | ({ type: "parametric"; x: string; y: string; t: Range } & Curve2DAppearance)
  | ({ type: "polar"; r: string; theta: Range } & Curve2DAppearance)
  | ({ type: "implicit"; expr: string; iso?: number; resolution?: number } & Curve2DAppearance);

export type FillCondition2D = "all" | "y1>=y2" | "y1<=y2";

export interface FillCurveRef2D {
  curve: number;
}

export type FillBoundInput2D = string | number | FillCurveRef2D;

export type FillBoundSource2D =
  | "default-zero"
  | "string-expression"
  | "number-constant"
  | "legacy-number-ref"
  | "legacy-zero-fallback"
  | "explicit-curve-ref";

export type ResolvedFillBound2D =
  | { kind: "constant"; value: number; expr: string; source: FillBoundSource2D }
  | { kind: "expression"; expr: string; source: FillBoundSource2D }
  | { kind: "reference"; curveIndex: number; expr: string; source: FillBoundSource2D };

export interface Plot2DWarning {
  code: "FILL_BOUND_AMBIGUOUS";
  field: string;
  value: number;
  interpretedAs: "reference" | "constant";
  curveIndex?: number;
  curveExpr?: string;
}

export interface Fill2DSpec {
  y1: FillBoundInput2D;
  y2?: FillBoundInput2D;
  domain?: [string | number, string | number];
  color?: string;
  opacity?: number;
  where?: FillCondition2D;
}

export type RiemannMethod = "left" | "right" | "midpoint" | "trapezoid";

export interface Riemann2DSpec {
  expr: string;
  domain: [string | number, string | number];
  n?: number | string;
  method?: RiemannMethod;
  color?: string;
  opacity?: number;
}

export interface VectorField2DSpec {
  dx: string;
  dy: string;
  density?: number;
  scale?: number;
  color?: string;
  colorByMagnitude?: boolean;
  streamlines?: boolean;
  seeds?: Array<[number, number]>;
}

export interface Plot2DSpec {
  kind: "plot";
  curves: Curve2D[];
  vectors?: Vector2DSpec[];
  points?: Point2DSpec[];
  fills?: Fill2DSpec[];
  riemann?: Riemann2DSpec;
  vectorField?: VectorField2DSpec;
  polarGrid?: boolean;
  x: Range;
  y: Range | null;
  params: ParamSpec[];
  paramPresets?: ParamPresetSpec[];
  readout?: ReadoutSpec[];
  style?: PlotStyle | null;
  height: number;
  title: string | null;
  /** 保留用户输入的范围文本，供保存视图时尽量原样写回。 */
  rawRanges?: Record<string, [string | number, string | number]>;
  /** 标记 x 范围是否由用户显式指定（未指定且仅有参数曲线时可自动适配 x 视图）。 */
  xExplicit?: boolean;
}

export type PlotSpec = Plot3DSpec | Plot2DSpec;

export interface ThemeInfo {
  mode: "light" | "dark";
  textColor: string;
  mutedColor: string;
  gridColor: string;
  accentColor: string;
  backgroundColor: string;
  fontFamily: string;
}

export interface ThemeSource {
  readonly current: ThemeInfo;
  subscribe(fn: (theme: ThemeInfo) => void): () => void;
}

/** 3D 采样结果（网格曲面或隐式三角网格）。 */
export interface SurfaceData {
  kind?: "grid" | "mesh";
  nu: number;
  nv: number;
  positions: Float32Array;
  valid: Uint8Array;
  indices?: Uint32Array;
  normals?: Float32Array;
  zRange: Range;
  bounds: { x: Range; y: Range; z: Range };
  implicitMeta?: ImplicitSamplingMeta;
}

/** 3D 空间参数曲线采样结果。 */
export interface Curve3DData {
  positions: Float32Array;
  valid: Uint8Array;
  bounds: { x: Range; y: Range; z: Range };
}

/** 3D 空间特征点求值结果。 */
export interface Point3DData {
  x: number;
  y: number;
  z: number;
  valid: boolean;
}

/** 3D 向量求值结果。 */
export interface Vector3DData {
  x: number;
  y: number;
  z: number;
  dx: number;
  dy: number;
  dz: number;
  valid: boolean;
}

/** 2D 向量求值结果。 */
export interface Vector2DData {
  x: number;
  y: number;
  dx: number;
  dy: number;
  valid: boolean;
}

/** 2D 标记点求值结果。 */
export interface Point2DData {
  x: number;
  y: number;
  valid: boolean;
}

export type ImplicitSamplingStatus =
  | "detected"
  | "partial"
  | "budget-exhausted"
  | "unresolved"
  | "empty";

export interface ImplicitSamplingMeta {
  status: ImplicitSamplingStatus;
  confirmedEdges: number;
  unresolvedEdges: number;
  budgetExhaustedEdges: number;
  nonFiniteCells: number;
  edgeEvaluations: number;
  resolution: number;
}

/** 2D 采样结果：x、y 交替；NaN 表示断开。 */
export interface CurveData {
  points: Float64Array;
  yFinite: Range | null;
  implicitMeta?: ImplicitSamplingMeta;
}

/** 2D 区域填充多边形（顺时针/闭合顶点，x、y 交替）。 */
export interface FillPolygon2D {
  points: Float64Array;
}

export interface Fill2DData {
  polygons: FillPolygon2D[];
}

export interface RiemannCell2D {
  x0: number;
  x1: number;
  yLeft: number;
  yRight: number;
  valid: boolean;
}

export type RiemannSumStatus = "valid" | "invalid-domain" | "invalid-cell";

export type ReferenceIntegralStatus =
  | "estimated"
  | "suspected-discontinuity"
  | "budget-exhausted"
  | "invalid-input";

export type ReferenceIntegralReason =
  | "invalid-domain"
  | "non-finite-sample"
  | "unstable-refinement"
  | "rapid-growth"
  | "asymmetric-probe-jump"
  | "max-depth-or-budget";

export interface ReferenceIntegralResult {
  status: ReferenceIntegralStatus;
  estimate: number | null;
  estimatedError: number | null;
  evaluations: number;
  reason: ReferenceIntegralReason | null;
}

export interface Riemann2DData {
  cells: RiemannCell2D[];
  n: number;
  validCellCount: number;
  invalidCellCount: number;
  method: RiemannMethod;
  domain: Range;
  sumStatus: RiemannSumStatus;
  sum: number;
  reference: ReferenceIntegralResult;
  referenceIntegral: number;
  error: number;
}

export interface VectorFieldArrow2D {
  x: number;
  y: number;
  dx: number;
  dy: number;
  magnitude: number;
  normalizedMagnitude: number;
}

export interface VectorFieldStreamline2D {
  /** x、y 交替；NaN 表示断开。 */
  points: Float64Array;
  seedX: number;
  seedY: number;
  isUserSeed: boolean;
}

export interface VectorField2DData {
  arrows: VectorFieldArrow2D[];
  streamlines: VectorFieldStreamline2D[];
  cellWidth: number;
  cellHeight: number;
  maxMagnitude: number;
}
