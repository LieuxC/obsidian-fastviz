import { FastVizError } from "../errors";

declare const __FASTVIZ_DEV__: boolean | undefined;

const DEFAULT_COUNTERS = [
  "instances",
  "liveContexts",
  "liveSandboxes",
  "cachedModels",
  "listeners",
  "timers",
  "observers",
  "geometries",
  "textures",
] as const;

export type DiagnosticStage = "parse" | "compile" | "wait" | "sample" | "geometry" | "draw" | "finalFrame";
export type DiagnosticOutcome = "ok" | "cancelled" | "superseded" | "syncFallback" | "error";

export interface DiagnosticEvent {
  readonly ts: number;
  readonly stage: DiagnosticStage;
  readonly durationMs: number;
  readonly instanceId?: string;
  readonly generation?: number;
  readonly revision?: number;
  readonly quality?: "preview" | "final";
  readonly outcome?: DiagnosticOutcome;
  readonly work?: number;
}

export interface DiagnosticUnderflow {
  readonly name: string;
  readonly current: number;
  readonly delta: number;
}

export interface DiagnosticsOptions {
  enabled?: boolean;
  devMode?: boolean;
  maxEvents?: number;
  now?: () => number;
  onUnderflow?: (underflow: DiagnosticUnderflow) => void;
}

const DEFAULT_MAX_EVENTS = 256;

function isDevBuild(): boolean {
  try {
    return typeof __FASTVIZ_DEV__ === "boolean" && __FASTVIZ_DEV__;
  } catch {
    return false;
  }
}

function mapToRecord(map: Map<string, number>): Record<string, number> {
  const result: Record<string, number> = {};
  for (const [name, value] of map) {
    Object.defineProperty(result, name, { value, enumerable: true, configurable: true, writable: true });
  }
  return result;
}

export class Diagnostics {
  private readonly _a = new Map<string, number>(DEFAULT_COUNTERS.map((name) => [name, 0]));
  private readonly _b = new Map<string, number>(DEFAULT_COUNTERS.map((name) => [name, 0]));
  private readonly _c: () => number;
  private readonly _d: boolean;
  private readonly _e?: (underflow: DiagnosticUnderflow) => void;
  private _f: boolean;
  private _g: number;
  private _h: DiagnosticEvent[] = [];
  private _i: DiagnosticUnderflow[] = [];

  constructor(options: DiagnosticsOptions = {}) {
    this._d = options.devMode ?? isDevBuild();
    this._f = options.enabled ?? false;
    this._g = Math.max(1, Math.floor(options.maxEvents ?? DEFAULT_MAX_EVENTS));
    this._c = options.now ?? (() => (typeof performance !== "undefined" ? performance.now() : Date.now()));
    this._e = options.onUnderflow;
  }

  isEnabled(): boolean { return this._f; }
  setEnabled(enabled: boolean): void { this._f = enabled; if (!enabled) this._h = []; }
  now(): number { return this._c(); }

  inc(name: string, n = 1): void {
    this._j(n);
    const next = (this._a.get(name) ?? 0) + n;
    this._a.set(name, next);
    this.observePeak(name, next);
  }

  dec(name: string, n = 1): void {
    this._j(n);
    const current = this._a.get(name) ?? 0;
    if (current < n) {
      const record: DiagnosticUnderflow = { name, current, delta: n };
      if (this._i.length >= this._g) this._i.shift();
      this._i.push(record);
      this._e?.(record);
      if (this._d) console.warn(`[FastViz] double-release "${name}" (${current}-${n})`);
    }
    this._a.set(name, Math.max(0, current - n));
  }

  set(name: string, value: number): void {
    if (!Number.isFinite(value) || value < 0) throw new FastVizError("CONFIG_INVALID", "诊断计数必须是非负有限数。");
    this._a.set(name, value);
    this.observePeak(name, value);
  }

  observePeak(name: string, value: number): void {
    if (Number.isFinite(value) && value > (this._b.get(name) ?? 0)) this._b.set(name, value);
  }

  recordStage(
    stage: DiagnosticStage,
    durationMs: number,
    meta?: {
      instanceId?: string;
      generation?: number;
      revision?: number;
      quality?: "preview" | "final";
      outcome?: DiagnosticOutcome;
      work?: number;
    },
  ): void {
    if (!this._f) return;
    if (this._h.length >= this._g) this._h.shift();
    this._h.push({
      ts: this._c(),
      stage,
      durationMs: Number.isFinite(durationMs) && durationMs >= 0 ? durationMs : 0,
      ...meta,
    });
  }

  getEvents(instanceId?: string): readonly DiagnosticEvent[] {
    return instanceId === undefined ? [...this._h] : this._h.filter((ev) => ev.instanceId === instanceId);
  }

  clearEvents(): void { this._h = []; }
  getUnderflows(): readonly DiagnosticUnderflow[] { return [...this._i]; }
  snapshot(): Record<string, number> { return mapToRecord(this._a); }
  peaksSnapshot(): Record<string, number> { return mapToRecord(this._b); }

  private _j(value: number): void {
    if (!Number.isFinite(value) || value < 0) throw new FastVizError("CONFIG_INVALID", "诊断计数增量必须是非负有限数。");
  }
}
