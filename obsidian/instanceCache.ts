import type { Diagnostics } from "../src/core/runtime/diagnostics";
export { normalizeSource } from "../src/core/config/normalizeSource";

interface CacheEntry<M> {
  id: number;
  key: string;
  model: M;
  timer: number | null;
}

export interface InstanceCacheOptions<M> {
  ttlMs?: number;
  maxEntries?: number;
  onEvict: (model: M) => void;
  setTimeout?: typeof window.setTimeout;
  clearTimeout?: typeof window.clearTimeout;
  diagnostics?: Diagnostics;
  onSizeChange?: (size: number) => void;
}

const DEFAULT_TTL_MS = 10_000;
const DEFAULT_MAX_ENTRIES = 50;

function assertTtl(value: number): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError("InstanceCache ttlMs must be a non-negative safe integer.");
  }
}

function assertMaxEntries(value: number): void {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new RangeError("InstanceCache maxEntries must be a positive safe integer.");
  }
}

/**
 * A short-lived FIFO model cache. Repeated keys keep a FIFO queue so identical
 * code blocks in one note restore their own instances in render order.
 */
export class InstanceCache<M> {
  private readonly entries = new Map<number, CacheEntry<M>>();
  private readonly entriesByKey = new Map<string, CacheEntry<M>[]>();
  private readonly scheduleTimeout: typeof window.setTimeout;
  private readonly cancelTimeout: typeof window.clearTimeout;
  private readonly onEvict: (model: M) => void;
  private readonly diagnostics: Diagnostics | undefined;
  private readonly onSizeChange: ((size: number) => void) | undefined;
  private ttlMs: number;
  private maxEntries: number;
  private nextId = 1;
  private isDisposed = false;

  constructor(options: InstanceCacheOptions<M>) {
    this.ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
    this.maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
    assertTtl(this.ttlMs);
    assertMaxEntries(this.maxEntries);
    this.onEvict = options.onEvict;
    this.scheduleTimeout = options.setTimeout ?? window.setTimeout.bind(window);
    this.cancelTimeout = options.clearTimeout ?? window.clearTimeout.bind(window);
    this.diagnostics = options.diagnostics;
    this.onSizeChange = options.onSizeChange;
    this.updateDiagnostics();
  }

  get size(): number {
    return this.entries.size;
  }

  put(key: string, model: M): void {
    if (this.isDisposed || this.ttlMs === 0) {
      this.evictModel(model);
      return;
    }

    const entry: CacheEntry<M> = { id: this.nextId, key, model, timer: null };
    this.nextId += 1;
    this.entries.set(entry.id, entry);
    const queue = this.entriesByKey.get(key) ?? [];
    queue.push(entry);
    this.entriesByKey.set(key, queue);
    try {
      this.scheduleEntry(entry);
    } catch (error) {
      this.removeEntry(entry, false);
      this.updateDiagnostics();
      this.evictModel(model);
      throw error;
    }

    while (this.size > this.maxEntries) {
      const oldest = this.entries.values().next().value as CacheEntry<M> | undefined;
      if (oldest === undefined) break;
      this.evictEntry(oldest, true);
    }
    this.updateDiagnostics();
  }

  take(key: string): M | null {
    if (this.isDisposed) return null;
    const entry = this.entriesByKey.get(key)?.[0];
    if (entry === undefined) return null;
    this.removeEntry(entry, true);
    this.updateDiagnostics();
    return entry.model;
  }

  setTtlMs(ttlMs: number): void {
    assertTtl(ttlMs);
    this.ttlMs = ttlMs;
    if (this.isDisposed) return;

    for (const entry of [...this.entries.values()]) {
      if (ttlMs === 0) {
        this.evictEntry(entry, true);
      } else {
        this.clearEntryTimer(entry);
        this.scheduleEntry(entry);
      }
    }
    this.updateDiagnostics();
  }

  clear(): void {
    const entries = [...this.entries.values()];
    for (const entry of entries) this.removeEntry(entry, true);
    this.entriesByKey.clear();
    this.updateDiagnostics();
    for (const entry of entries) this.evictModel(entry.model);
  }

  dispose(): void {
    if (this.isDisposed) return;
    this.isDisposed = true;
    this.clear();
  }

  private scheduleEntry(entry: CacheEntry<M>): void {
    entry.timer = this.scheduleTimeout(() => {
      if (this.entries.get(entry.id) !== entry) return;
      if (entry.timer !== null) {
        entry.timer = null;
        this.diagnostics?.dec("timers");
      }
      this.removeEntry(entry, false);
      this.updateDiagnostics();
      this.evictModel(entry.model);
    }, this.ttlMs);
    this.diagnostics?.inc("timers");
  }

  private clearEntryTimer(entry: CacheEntry<M>): void {
    if (entry.timer === null) return;
    const timer = entry.timer;
    entry.timer = null;
    try {
      this.cancelTimeout(timer);
    } finally {
      this.diagnostics?.dec("timers");
    }
  }

  private removeEntry(entry: CacheEntry<M>, cancelTimer: boolean): void {
    if (this.entries.get(entry.id) !== entry) return;
    this.entries.delete(entry.id);
    if (cancelTimer) this.clearEntryTimer(entry);

    const queue = this.entriesByKey.get(entry.key);
    if (queue !== undefined) {
      const index = queue.indexOf(entry);
      if (index >= 0) queue.splice(index, 1);
      if (queue.length === 0) this.entriesByKey.delete(entry.key);
    }
  }

  private evictEntry(entry: CacheEntry<M>, cancelTimer: boolean): void {
    if (this.entries.get(entry.id) !== entry) return;
    this.removeEntry(entry, cancelTimer);
    this.updateDiagnostics();
    this.evictModel(entry.model);
  }

  private evictModel(model: M): void {
    try {
      this.onEvict(model);
    } catch (error) {
      console.error("[FastViz] instance cache eviction cleanup failed", error);
    }
  }

  private updateDiagnostics(): void {
    if (this.onSizeChange !== undefined) this.onSizeChange(this.size);
    else this.diagnostics?.set("cachedModels", this.size);
  }
}

