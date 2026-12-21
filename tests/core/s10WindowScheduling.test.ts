import { describe, expect, it, vi } from "vitest";
import { Diagnostics } from "../../src/core/runtime/diagnostics";
import { FrameScheduler, type WindowRafHost } from "../../src/core/runtime/frameScheduler";
import { ResourceBag, type TimerHost } from "../../src/core/runtime/resourceBag";

function createFakeWindowRaf(): {
  host: WindowRafHost;
  callbacks: Map<number, FrameRequestCallback>;
  cancelled: number[];
  flushAll(): void;
} {
  const callbacks = new Map<number, FrameRequestCallback>();
  const cancelled: number[] = [];
  const host: WindowRafHost = {
    // Deliberately always return the SAME numeric ID (1) to prove cross-window isolation.
    requestAnimationFrame(cb: FrameRequestCallback): number {
      callbacks.set(1, cb);
      return 1;
    },
    cancelAnimationFrame(id: number): void {
      cancelled.push(id);
      callbacks.delete(id);
    },
  };
  return {
    host,
    callbacks,
    cancelled,
    flushAll(): void {
      for (const [id, cb] of [...callbacks.entries()]) {
        callbacks.delete(id);
        cb(0);
      }
    },
  };
}

describe("S10.6a owner-window FrameScheduler & ResourceBag isolation", () => {
  it("isolates two windows sharing identical numeric RAF IDs and disposes only the closed window", () => {
    const diag = new Diagnostics({ enabled: true });
    const scheduler = new FrameScheduler(undefined, undefined, diag);
    const winA = createFakeWindowRaf();
    const winB = createFakeWindowRaf();

    const frameA = vi.fn();
    const frameB = vi.fn();

    scheduler.requestFor({ renderFrame: frameA }, winA.host);
    scheduler.requestFor({ renderFrame: frameB }, winB.host);

    // Closing window A cancels only A's RAF ID 1, leaving window B intact
    scheduler.disposeWindow(winA.host);
    expect(winA.cancelled).toEqual([1]);
    expect(winB.cancelled).toEqual([]);

    winA.flushAll();
    winB.flushAll();
    expect(frameA).not.toHaveBeenCalled();
    expect(frameB).toHaveBeenCalledTimes(1);

    // Re-opening a new window after A closed still works independently
    const winC = createFakeWindowRaf();
    const frameC = vi.fn();
    scheduler.requestFor({ renderFrame: frameC }, winC.host);
    winC.flushAll();
    expect(frameC).toHaveBeenCalledTimes(1);

    scheduler.dispose();
    scheduler.dispose();
  });

  it("injects owner-window TimerHost into ResourceBag and child bags with balanced diagnostics", () => {
    const diag = new Diagnostics();
    let nextId = 100;
    const timeouts = new Map<number, () => void>();
    const cleared: number[] = [];
    const timerHost: TimerHost = {
      setTimeout(fn): number {
        const id = nextId++;
        timeouts.set(id, fn);
        return id;
      },
      clearTimeout(id): void {
        cleared.push(id);
        timeouts.delete(id);
      },
      setInterval(fn): number {
        const id = nextId++;
        timeouts.set(id, fn);
        return id;
      },
      clearInterval(id): void {
        cleared.push(id);
        timeouts.delete(id);
      },
    };

    const bag = new ResourceBag(diag, timerHost);
    const child = bag.child();
    const fn = vi.fn();
    const t1 = bag.timeout(fn, 50);
    const t2 = child.interval(fn, 100);
    expect(diag.snapshot().timers).toBe(2);

    bag.dispose();
    bag.dispose();
    expect(cleared).toContain(t1);
    expect(cleared).toContain(t2);
    expect(diag.snapshot().timers).toBe(0);
    expect(diag.snapshot().listeners).toBe(0);
    expect(diag.snapshot().observers).toBe(0);
  });
});
