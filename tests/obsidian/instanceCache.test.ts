import { describe, expect, it, vi } from "vitest";
import { Diagnostics } from "../../src/core/runtime/diagnostics";
import { InstanceCache, normalizeSource } from "../../obsidian/instanceCache";

function fakeTimers(): {
  setTimeout: typeof window.setTimeout;
  clearTimeout: typeof window.clearTimeout;
  fire(id: number): void;
  pending(): number[];
} {
  let nextId = 0;
  const callbacks = new Map<number, () => void>();
  const setTimeout = ((handler: TimerHandler) => {
    nextId += 1;
    const id = nextId;
    if (typeof handler === "function") callbacks.set(id, () => { handler(); });
    return id;
  }) as typeof window.setTimeout;
  const clearTimeout = ((id: number) => {
    callbacks.delete(id);
  }) as typeof window.clearTimeout;
  return {
    setTimeout,
    clearTimeout,
    fire: (id) => {
      const callback = callbacks.get(id);
      callbacks.delete(id);
      callback?.();
    },
    pending: () => [...callbacks.keys()],
  };
}

describe("InstanceCache", () => {
  it("takes duplicate keys in FIFO order and cancels their expiry timers", () => {
    const timers = fakeTimers();
    const diagnostics = new Diagnostics();
    const onEvict = vi.fn();
    const cache = new InstanceCache({ ...timers, diagnostics, onEvict, ttlMs: 10_000, maxEntries: 50 });
    const first = { id: 1 };
    const second = { id: 2 };
    cache.put("note::same", first);
    cache.put("note::same", second);

    expect(cache.take("note::same")).toBe(first);
    expect(cache.take("note::same")).toBe(second);
    expect(cache.size).toBe(0);
    expect(timers.pending()).toEqual([]);
    expect(diagnostics.snapshot()).toMatchObject({ cachedModels: 0, timers: 0 });
    expect(onEvict).not.toHaveBeenCalled();
  });

  it("evicts expired entries and updates model and timer diagnostics", () => {
    const timers = fakeTimers();
    const diagnostics = new Diagnostics();
    const model = { id: 1 };
    const onEvict = vi.fn();
    const cache = new InstanceCache({ ...timers, diagnostics, onEvict, ttlMs: 1_000, maxEntries: 5 });
    cache.put("key", model);
    const [timer] = timers.pending();
    expect(diagnostics.snapshot()).toMatchObject({ cachedModels: 1, timers: 1 });

    if (timer === undefined) throw new Error("Expected a scheduled TTL timer");
    timers.fire(timer);
    expect(cache.size).toBe(0);
    expect(cache.take("key")).toBeNull();
    expect(onEvict).toHaveBeenCalledWith(model);
    expect(diagnostics.snapshot()).toMatchObject({ cachedModels: 0, timers: 0 });
  });

  it("evicts the oldest insertion when over capacity and disposes entries on clear", () => {
    const timers = fakeTimers();
    const diagnostics = new Diagnostics();
    const onEvict = vi.fn();
    const cache = new InstanceCache({ ...timers, diagnostics, onEvict, ttlMs: 10_000, maxEntries: 2 });
    const first = { id: 1 };
    const second = { id: 2 };
    const third = { id: 3 };
    cache.put("first", first);
    cache.put("second", second);
    cache.put("third", third);

    expect(cache.size).toBe(2);
    expect(cache.take("first")).toBeNull();
    expect(onEvict).toHaveBeenCalledWith(first);
    cache.clear();
    cache.clear();
    expect(cache.size).toBe(0);
    expect(timers.pending()).toEqual([]);
    expect(onEvict).toHaveBeenCalledTimes(3);
    expect(diagnostics.snapshot()).toMatchObject({ cachedModels: 0, timers: 0 });
  });

  it("uses zero TTL to disable retention and flushes entries when the setting changes", () => {
    const timers = fakeTimers();
    const onEvict = vi.fn();
    const cache = new InstanceCache({ ...timers, onEvict, ttlMs: 1_000, maxEntries: 5 });
    const first = { id: 1 };
    cache.put("first", first);
    cache.setTtlMs(0);
    const second = { id: 2 };
    cache.put("second", second);

    expect(cache.size).toBe(0);
    expect(cache.take("first")).toBeNull();
    expect(timers.pending()).toEqual([]);
    expect(onEvict.mock.calls.map(([model]) => model)).toEqual([first, second]);
  });

  it("reports size changes so multiple model caches can share one aggregate counter", () => {
    const timers = fakeTimers();
    const onSizeChange = vi.fn();
    const cache = new InstanceCache({ ...timers, onEvict: vi.fn(), onSizeChange });

    cache.put("key", { id: 1 });
    expect(cache.take("key")).toEqual({ id: 1 });
    expect(onSizeChange.mock.calls.map(([size]) => size)).toEqual([0, 1, 0]);
  });
});

describe("normalizeSource", () => {
  it("normalizes line endings and trailing whitespace without changing indentation", () => {
    expect(normalizeSource("\r\n  z: sin(x)  \r\n    x: [-1, 1]\t\r\n\r\n"))
      .toBe("  z: sin(x)\n    x: [-1, 1]");
  });
});
