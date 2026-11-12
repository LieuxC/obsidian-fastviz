import { describe, expect, it } from "vitest";
import { createStore } from "../../src/core/state/store";
import { TimelineController, type TimelineState } from "../../src/core/state/timeline";

describe("Store", () => {
  it("batches synchronous updates into one microtask notification and ignores unchanged values", async () => {
    const store = createStore({ count: 0, label: "init" });
    const notifications: Array<{ current: { count: number; label: string }; previous: { count: number; label: string } }> = [];
    const unsubscribe = store.subscribe((current, previous) => {
      notifications.push({ current, previous });
    });

    store.set({ count: 0 });
    await Promise.resolve();
    expect(notifications).toHaveLength(0);

    store.set({ count: 1 });
    store.set({ count: 2, label: "updated" });
    expect(store.get()).toEqual({ count: 2, label: "updated" });
    expect(notifications).toHaveLength(0);

    await Promise.resolve();
    expect(notifications).toHaveLength(1);
    expect(notifications[0]).toEqual({
      previous: { count: 0, label: "init" },
      current: { count: 2, label: "updated" },
    });

    unsubscribe();
    store.set({ count: 3 });
    await Promise.resolve();
    expect(notifications).toHaveLength(1);
  });
});

describe("TimelineController", () => {
  function makeFixture(): {
    store: ReturnType<typeof createStore<TimelineState>>;
    controller: TimelineController;
    advance(seconds: number): void;
    pendingFrames(): number;
  } {
    let now = 0;
    const queue: Array<() => void> = [];
    const store = createStore<TimelineState>({
      time: 0,
      playing: false,
      speed: 1,
      stepIndex: null,
      focus: [],
      selectedEventId: null,
      hoverEventId: null,
    }, (cb) => cb());

    const steps = [
      { id: "s1", title: "Step 1", at: 2, until: 4, focus: ["e1"] },
      { id: "s2", title: "Step 2", at: 6, focus: ["e2", "e3"] },
      { id: "s3", title: "Step 3", at: 8 },
    ];
    const controller = new TimelineController(
      store,
      10,
      steps,
      {
        now: () => now,
        request: (cb) => { queue.push(cb); },
      },
      (t) => (t >= 8 ? ["active-at-8"] : []),
    );

    return {
      store,
      controller,
      advance(seconds: number): void {
        now += seconds;
        const cb = queue.shift();
        cb?.();
      },
      pendingFrames: () => queue.length,
    };
  }

  it("updates stepIndex and focus during playback, pauses at step.until, and restarts from 0 at end", () => {
    const { store, controller, advance, pendingFrames } = makeFixture();

    controller.play();
    expect(store.get().playing).toBe(true);
    expect(pendingFrames()).toBe(1);

    // speed = 1, totalTime = 10 -> 1s wall clock = 1 timeline unit
    advance(2.5);
    expect(store.get().time).toBeCloseTo(2.5);
    expect(store.get().stepIndex).toBe(0);
    expect(store.get().focus).toEqual(["e1"]);

    // Crosses step 1's until = 4 -> auto-pauses at 4
    advance(2.5);
    expect(store.get().time).toBeCloseTo(4);
    expect(store.get().playing).toBe(false);
    expect(pendingFrames()).toBe(0);

    // Seeking to t = 1 (before step 1) clears stepIndex and focus
    controller.seek(1);
    expect(store.get().stepIndex).toBeNull();
    expect(store.get().focus).toEqual([]);

    // Step navigation sets activeEventsAt fallback when focus is omitted
    controller.stepTo(2);
    expect(store.get().time).toBe(8);
    expect(store.get().stepIndex).toBe(2);
    expect(store.get().focus).toEqual(["active-at-8"]);

    // Seek to end, then play -> auto-restarts from 0
    controller.seek(10);
    controller.play();
    expect(store.get().time).toBe(0);
    expect(store.get().playing).toBe(true);

    controller.dispose();
  });
});
