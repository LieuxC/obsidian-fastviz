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

export const PLOT_STYLES = ["fresh", "ocean", "sunset", "academic", "monochrome"] as const;
export type PlotStyle = (typeof PLOT_STYLES)[number];

export const COLORMAPS = ["fresh", "ocean", "sunset", "viridis", "coolwarm", "plasma", "ink"] as const;
export type Colormap = (typeof COLORMAPS)[number];

export const STYLE_DEFAULT_COLORMAP: Readonly<Record<PlotStyle, Colormap>> = {
  fresh: "fresh",
  ocean: "ocean",
  sunset: "sunset",
  academic: "viridis",
  monochrome: "ink",
};

export interface View3D {
  yaw: number;
  pitch: number;
  distance: number;
}

export type Surface3D =
  | { type: "explicit"; z: string }
  | { type: "parametric"; x: string; y: string; z: string; u: Range; v: Range };

export interface Plot3DSpec {
  kind: "plot3d";
  surfaces: Surface3D[];
  x: Range;
  y: Range;
  z: Range | null;
  params: ParamSpec[];
  resolution: number;
  colormap: Colormap;
  style?: PlotStyle | null;
  wireframe: boolean;
  view: View3D;
  height: number;
  title: string | null;
  /** 保留用户输入的范围文本，供保存视图时尽量原样写回。 */
  rawRanges?: Record<string, [string | number, string | number]>;
  /** 标记用户是否在配置中显式指定了 colormap。 */
  colormapExplicit?: boolean;
}

export type Curve2D =
  | { type: "function"; y: string }
  | { type: "parametric"; x: string; y: string; t: Range };

export interface Plot2DSpec {
  kind: "plot";
  curves: Curve2D[];
  x: Range;
  y: Range | null;
  params: ParamSpec[];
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

/** 3D 采样结果。 */
export interface SurfaceData {
  nu: number;
  nv: number;
  positions: Float32Array;
  valid: Uint8Array;
  zRange: Range;
  bounds: { x: Range; y: Range; z: Range };
}

/** 2D 采样结果：x、y 交替；NaN 表示断开。 */
export interface CurveData {
  points: Float64Array;
  yFinite: Range | null;
}
