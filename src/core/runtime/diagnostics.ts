import { FastVizError } from "../errors";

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

export class Diagnostics {
  private readonly counters = new Map<string, number>(DEFAULT_COUNTERS.map((name) => [name, 0]));

  inc(name: string, n = 1): void {
    this.assertDelta(n);
    this.counters.set(name, (this.counters.get(name) ?? 0) + n);
  }

  dec(name: string, n = 1): void {
    this.assertDelta(n);
    this.counters.set(name, Math.max(0, (this.counters.get(name) ?? 0) - n));
  }

  set(name: string, value: number): void {
    if (!Number.isFinite(value) || value < 0) {
      throw new FastVizError("CONFIG_INVALID", "诊断计数必须是非负有限数。");
    }
    this.counters.set(name, value);
  }

  snapshot(): Record<string, number> {
    const result: Record<string, number> = {};
    for (const [name, value] of this.counters) {
      Object.defineProperty(result, name, {
        value,
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }
    return result;
  }

  private assertDelta(value: number): void {
    if (!Number.isFinite(value) || value < 0) {
      throw new FastVizError("CONFIG_INVALID", "诊断计数增量必须是非负有限数。");
    }
  }
}
