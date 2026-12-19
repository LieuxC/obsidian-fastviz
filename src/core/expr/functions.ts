export const CONSTANTS: Record<string, number> = {
  pi: Math.PI,
  e: Math.E,
  tau: 2 * Math.PI,
};

export interface FnDef {
  arity: number | "variadic";
  fn: (...a: number[]) => number;
}

export const FUNCTIONS: Record<string, FnDef> = {
  sin: { arity: 1, fn: Math.sin },
  cos: { arity: 1, fn: Math.cos },
  tan: { arity: 1, fn: Math.tan },
  asin: { arity: 1, fn: Math.asin },
  acos: { arity: 1, fn: Math.acos },
  atan: { arity: 1, fn: Math.atan },
  atan2: { arity: 2, fn: Math.atan2 },
  sinh: { arity: 1, fn: Math.sinh },
  cosh: { arity: 1, fn: Math.cosh },
  tanh: { arity: 1, fn: Math.tanh },
  exp: { arity: 1, fn: Math.exp },
  ln: { arity: 1, fn: Math.log },
  log: { arity: 1, fn: Math.log },
  log10: { arity: 1, fn: Math.log10 },
  log2: { arity: 1, fn: Math.log2 },
  sqrt: { arity: 1, fn: Math.sqrt },
  cbrt: { arity: 1, fn: Math.cbrt },
  abs: { arity: 1, fn: Math.abs },
  sign: { arity: 1, fn: Math.sign },
  floor: { arity: 1, fn: Math.floor },
  ceil: { arity: 1, fn: Math.ceil },
  round: { arity: 1, fn: Math.round },
  trunc: { arity: 1, fn: Math.trunc },
  pow: { arity: 2, fn: Math.pow },
  hypot: { arity: "variadic", fn: Math.hypot },
  min: { arity: "variadic", fn: Math.min },
  max: { arity: "variadic", fn: Math.max },
  mod: { arity: 2, fn: (a, b) => ((a % b) + b) % b },
  clamp: { arity: 3, fn: (x, lo, hi) => Math.min(hi, Math.max(lo, x)) },
  if: { arity: 3, fn: (cond, thenVal, elseVal) => (cond > 0 ? thenVal : elseVal) },
  select: { arity: 3, fn: (cond, thenVal, elseVal) => (cond > 0 ? thenVal : elseVal) },
  step: { arity: 1, fn: (x) => (Number.isNaN(x) ? Number.NaN : (x >= 0 ? 1 : 0)) },
  lerp: { arity: 3, fn: (a, b, t) => a + (b - a) * t },
  fract: { arity: 1, fn: (x) => x - Math.floor(x) },
  sinc: { arity: 1, fn: (x) => (x === 0 ? 1 : Math.sin(x) / x) },
  deg: { arity: 1, fn: (rad) => (rad * 180) / Math.PI },
  rad: { arity: 1, fn: (deg) => (deg * Math.PI) / 180 },
};
