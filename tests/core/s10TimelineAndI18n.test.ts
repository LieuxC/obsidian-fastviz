import { afterEach, describe, expect, it } from "vitest";
import { FastVizError } from "../../src/core/errors";
import { formatErrorMessage, setActiveLocale } from "../../src/core/i18n";
import { createStore } from "../../src/core/state/store";
import { TimelineController, type TimelineState } from "../../src/core/state/timeline";
import { renderErrorCard } from "../../src/render/ui/errorCard";
import { diagnosePipelineSchedule } from "../../src/templates/pipeline/validate";
import { createMockDom, type MockElement } from "../sandbox/domStub";

interface ExtendedTimelineState extends TimelineState {
  customTag: string;
}

describe("S10.5 strongly-typed timeline & structured bilingual errors", () => {
  afterEach(() => {
    setActiveLocale("zh");
  });

  it("S10.5a: preserves extra extended state fields, clamps time, and prevents extra frames on pause/dispose", () => {
    let now = 0;
    const queue: Array<() => void> = [];
    const store = createStore<ExtendedTimelineState>({
      time: 0,
      playing: false,
      speed: 1,
      stepIndex: null,
      focus: [],
      selectedEventId: "ev-a",
      hoverEventId: null,
      customTag: "keep-me",
    }, (cb) => cb());

    const controller = new TimelineController<ExtendedTimelineState>(
      store,
      10,
      [{ id: "s1", title: "One", at: 2, focus: ["ev-1"] }],
      {
        now: () => now,
        request: (cb) => { queue.push(cb); },
      },
    );

    controller.play();
    expect(store.get().playing).toBe(true);
    expect(store.get().customTag).toBe("keep-me");
    expect(store.get().selectedEventId).toBe("ev-a");

    controller.seek(-5);
    expect(store.get().time).toBe(0);
    controller.seek(999);
    expect(store.get().time).toBe(10);
    expect(store.get().customTag).toBe("keep-me");

    controller.pause();
    controller.pause();
    now += 2;
    const cb = queue.shift();
    cb?.();
    expect(queue).toHaveLength(0);

    controller.dispose();
    controller.dispose();
    controller.play();
    expect(store.get().playing).toBe(false);
    expect(store.get().customTag).toBe("keep-me");
  });

  it("S10.5b: formats structured errors identically across zh, en, and unknown locales with safe fallback", () => {
    const err = new FastVizError("CONFIG_UNKNOWN_KEY", "legacy fallback", {
      field: "foo",
      line: 3,
      column: 5,
      messageKey: "config.unknownKey",
      params: { key: "foo" },
    });

    expect(formatErrorMessage(err, "zh")).toContain("foo");
    expect(formatErrorMessage(err, "en")).toBe("Configuration contains unknown key \"foo\".");
    expect(formatErrorMessage(err, "fr")).toContain("foo");

    const { host } = createMockDom();
    renderErrorCard(host, err, "a: 1\nb: 2\nfoo: 3", "en");
    const mock = host as unknown as MockElement;
    const msg = mock.findAll((el) => el.classList.contains("fastviz-error-message"))[0];
    const loc = mock.findAll((el) => el.classList.contains("fastviz-error-location"))[0];
    expect(msg?.textContent).toBe("Configuration contains unknown key \"foo\".");
    expect(loc?.textContent).toContain("foo");
    expect(loc?.textContent).toContain("3");
    expect(loc?.textContent).toContain("5");

    const legacy = new FastVizError("INTERNAL", "Raw legacy message");
    expect(formatErrorMessage(legacy, "en")).toBe("Raw legacy message");
  });

  it("S10.5c: localizes pipeline diagnostics cleanly while keeping IDs, units, and paths intact", () => {
    const events = [
      { id: "e1", stage: 1, batch: 1, kind: "compute", start: 0, duration: 5 },
      { id: "e2", stage: 2, batch: 1, kind: "compute", start: 3, duration: 4, dependsOn: ["e1"] },
    ];

    setActiveLocale("zh");
    const zhDiag = diagnosePipelineSchedule(events, "ms");
    expect(zhDiag.scheduleValid).toBe(false);
    expect(zhDiag.timingViolations[0]?.message).toContain("e2");
    expect(zhDiag.timingViolations[0]?.message).toContain("e1");
    expect(zhDiag.timingViolations[0]?.message).toContain("ms");

    setActiveLocale("en");
    const enDiag = diagnosePipelineSchedule(events, "ms");
    expect(enDiag.scheduleValid).toBe(false);
    expect(enDiag.timingViolations[0]?.message).toContain("e2");
    expect(enDiag.timingViolations[0]?.message).toContain("e1");
    expect(enDiag.timingViolations[0]?.message).toContain("ms");
    expect(enDiag.timingViolations[0]?.message).not.toBe(zhDiag.timingViolations[0]?.message);
  });
});
