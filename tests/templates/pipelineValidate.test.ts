import { describe, expect, it, vi } from "vitest";
vi.mock("obsidian", () => ({
  MarkdownRenderChild: class {
    constructor(public containerEl: HTMLElement) {}
    onload(): void {}
    onunload(): void {}
  },
  Notice: class {},
  Modal: class {},
}));
import { TemplateChild } from "../../obsidian/templateChild";
import { createPipelinePalette } from "../../src/templates/pipeline/palette";
import { PipelineInstance } from "../../src/templates/pipeline/pipelineInstance";
import { diagnosePipelineSchedule, parsePipelineData, validatePipelineData } from "../../src/templates/pipeline/validate";
import { createMockDom, createMockServices, type MockElement } from "../sandbox/domStub";

function validPayload(): Record<string, unknown> {
  return {
    schemaVersion: 1,
    template: "pipeline-schedule",
    title: "1F1B Pipeline",
    topology: {
      stages: 2,
      devicesPerStage: 2,
      layout: "isometric",
      stageLabels: ["Stage 1", "Stage 2"],
    },
    schedule: {
      timeUnit: "ms",
      events: [
        { id: "f0_s1", stage: 1, batch: 0, kind: "forward", start: 0, duration: 10 },
        { id: "f0_s2", stage: 2, batch: 0, kind: "forward", start: 10, duration: 10, dependsOn: ["f0_s1"] },
        { id: "b0_s2", stage: 2, batch: 0, kind: "backward", start: 20, duration: 15, devices: [1], dependsOn: ["f0_s2"] },
        { id: "b0_s1", stage: 1, batch: 0, kind: "backward", start: 35, duration: 15, dependsOn: ["b0_s2"] },
      ],
      kinds: {
        forward: { label: "Forward", color: "#4C78A8" },
        backward: { label: "Backward", color: "#F58518" },
      },
    },
    narrative: [
      { id: "step-late", title: "Backward", at: 20, focus: ["b0_s2"] },
      { id: "step-early", title: "Warmup", at: 0, until: 10, focus: ["f0_s1"] },
    ],
  };
}

describe("validatePipelineData", () => {
  it("accepts a valid pipeline schedule and sorts narrative steps by at", () => {
    const result = validatePipelineData(validPayload());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.narrative?.map((step) => step.id)).toEqual(["step-early", "step-late"]);
  });

  it("rejects duplicate event ids with exact path", () => {
    const payload = validPayload();
    const events = (payload.schedule as { events: Array<Record<string, unknown>> }).events;
    events[2] = { ...events[2], id: "f0_s1" };
    const result = validatePipelineData(payload);
    expect(result).toEqual({
      ok: false,
      path: "schedule.events[2].id",
      message: expect.stringContaining("重复"),
    });
  });

  it("rejects out-of-range stage numbers with exact path", () => {
    const payload = validPayload();
    const events = (payload.schedule as { events: Array<Record<string, unknown>> }).events;
    events[3] = { ...events[3], stage: 5 };
    const result = validatePipelineData(payload);
    expect(result).toEqual({
      ok: false,
      path: "schedule.events[3].stage",
      message: expect.stringContaining("topology.stages"),
    });
  });

  it("rejects non-positive duration values with exact path", () => {
    const payload = validPayload();
    const events = (payload.schedule as { events: Array<Record<string, unknown>> }).events;
    events[1] = { ...events[1], duration: -2 };
    const result = validatePipelineData(payload);
    expect(result).toEqual({
      ok: false,
      path: "schedule.events[1].duration",
      message: expect.stringContaining("0"),
    });
  });

  it("rejects unknown keys with exact path", () => {
    const payload = validPayload();
    (payload.topology as Record<string, unknown>).unexpected = true;
    const result = validatePipelineData(payload);
    expect(result).toEqual({
      ok: false,
      path: "topology.unexpected",
      message: expect.stringContaining("未知键"),
    });
  });

  it("rejects dangling and self-referencing dependsOn entries with exact path", () => {
    const dangling = validPayload();
    const events = (dangling.schedule as { events: Array<Record<string, unknown>> }).events;
    events[1] = { ...events[1], dependsOn: ["missing_id"] };
    expect(validatePipelineData(dangling)).toEqual({
      ok: false,
      path: "schedule.events[1].dependsOn[0]",
      message: expect.stringContaining("missing_id"),
    });

    const selfDep = validPayload();
    const selfEvents = (selfDep.schedule as { events: Array<Record<string, unknown>> }).events;
    selfEvents[0] = { ...selfEvents[0], dependsOn: ["f0_s1"] };
    expect(validatePipelineData(selfDep)).toEqual({
      ok: false,
      path: "schedule.events[0].dependsOn[0]",
      message: expect.stringContaining("自己"),
    });
  });

  it("throws DATA_INVALID when JSON is malformed", () => {
    expect(() => parsePipelineData("{ invalid json")).toThrowError(
      expect.objectContaining({ code: "DATA_INVALID" }),
    );
  });

  it("S2.6a: verifies official 4x4 pipeline demo, detects 2-node and 3-node cycles excluding downstream successors, and handles duplicates/branches/5000-chain", () => {
    // 1. Official 4x4 generator topology/schedule
    const officialEvents: Array<Record<string, unknown>> = [];
    for (let stage = 1; stage <= 4; stage += 1) {
      for (let batch = 1; batch <= 4; batch += 1) {
        officialEvents.push({
          id: `F${stage}-${batch}`,
          stage,
          batch,
          kind: "forward",
          start: (stage - 1) + (batch - 1),
          duration: 1,
          ...(stage > 1 ? { dependsOn: [`F${stage - 1}-${batch}`] } : {}),
        });
      }
    }
    for (let stage = 1; stage <= 4; stage += 1) {
      for (let batch = 1; batch <= 4; batch += 1) {
        officialEvents.push({
          id: `B${stage}-${batch}`,
          stage,
          batch,
          kind: "backward",
          start: 7 + 2 * (4 - stage) + 2 * (batch - 1),
          duration: 2,
          dependsOn: [stage < 4 ? `B${stage + 1}-${batch}` : `F4-${batch}`],
        });
      }
    }
    const official = validatePipelineData({
      schemaVersion: 1,
      template: "pipeline-schedule",
      topology: { stages: 4, devicesPerStage: 4 },
      schedule: { timeUnit: "s", events: officialEvents },
    });
    expect(official.ok).toBe(true);
    if (official.ok) {
      expect(official.scheduleValid).toBe(true);
      expect(official.diagnostics.hasCycle).toBe(false);
    }

    // 2. Bidirectional cycle A <-> B with downstream successor C (C must NOT be in cycleIds; teaching data preserved)
    const twoCycle = validatePipelineData({
      schemaVersion: 1,
      template: "pipeline-schedule",
      topology: { stages: 2, devicesPerStage: 1 },
      schedule: {
        timeUnit: "ms",
        events: [
          { id: "C", stage: 2, batch: 0, kind: "forward", start: 20, duration: 5, dependsOn: ["B"] },
          { id: "A", stage: 1, batch: 0, kind: "forward", start: 0, duration: 10, dependsOn: ["B"] },
          { id: "B", stage: 2, batch: 0, kind: "forward", start: 10, duration: 10, dependsOn: ["A"] },
        ],
      },
    });
    expect(twoCycle.ok).toBe(true);
    if (twoCycle.ok) {
      expect(twoCycle.scheduleValid).toBe(false);
      expect(twoCycle.diagnostics.hasCycle).toBe(true);
      expect(twoCycle.diagnostics.cycles).toHaveLength(1);
      const cyc = twoCycle.diagnostics.cycles[0]!;
      expect(cyc.cycleIds).not.toContain("C");
      expect(new Set(cyc.cycleIds)).toEqual(new Set(["A", "B"]));
      expect(cyc.cycleIds[0]).toBe(cyc.cycleIds[cyc.cycleIds.length - 1]);
      expect(cyc.paths).toHaveLength(2);
      // Original event order preserved for teaching display
      expect(twoCycle.data.schedule.events.map((e) => e.id)).toEqual(["C", "A", "B"]);
    }

    // 3. 3-node cycle A -> B -> C -> A with downstream D excluded
    const threeCycle = validatePipelineData({
      schemaVersion: 1,
      template: "pipeline-schedule",
      topology: { stages: 2, devicesPerStage: 1 },
      schedule: {
        timeUnit: "ms",
        events: [
          { id: "D", stage: 2, batch: 0, kind: "forward", start: 30, duration: 5, dependsOn: ["C"] },
          { id: "A", stage: 1, batch: 0, kind: "forward", start: 0, duration: 5, dependsOn: ["C"] },
          { id: "B", stage: 1, batch: 0, kind: "forward", start: 5, duration: 5, dependsOn: ["A"] },
          { id: "C", stage: 2, batch: 0, kind: "forward", start: 10, duration: 5, dependsOn: ["B"] },
        ],
      },
    });
    expect(threeCycle.ok).toBe(true);
    if (threeCycle.ok) {
      expect(threeCycle.scheduleValid).toBe(false);
      expect(threeCycle.diagnostics.hasCycle).toBe(true);
      const cyc = threeCycle.diagnostics.cycles[0]!;
      expect(cyc.cycleIds).not.toContain("D");
      expect(cyc.cycleIds).toHaveLength(4);
      expect(new Set(cyc.cycleIds)).toEqual(new Set(["A", "B", "C"]));
    }

    // 4. Duplicate dependencies & independent branches
    const dupAndBranches = validatePipelineData({
      schemaVersion: 1,
      template: "pipeline-schedule",
      topology: { stages: 2, devicesPerStage: 1 },
      schedule: {
        timeUnit: "ms",
        events: [
          { id: "A1", stage: 1, batch: 0, kind: "forward", start: 0, duration: 5 },
          { id: "A2", stage: 2, batch: 0, kind: "forward", start: 5, duration: 5, dependsOn: ["A1", "A1"] },
          { id: "B1", stage: 1, batch: 1, kind: "forward", start: 0, duration: 5 },
          { id: "B2", stage: 2, batch: 1, kind: "forward", start: 5, duration: 5, dependsOn: ["B1"] },
        ],
      },
    });
    expect(dupAndBranches.ok).toBe(true);
    if (dupAndBranches.ok) {
      expect(dupAndBranches.scheduleValid).toBe(true);
      expect(dupAndBranches.diagnostics.hasCycle).toBe(false);
    }

    // 5. Long 5000-node chain without recursion or stack overflow
    const longChain = Array.from({ length: 5000 }, (_, i) => ({
      id: `e${i}`,
      stage: 1,
      batch: 0,
      kind: "forward",
      start: i,
      duration: 1,
      ...(i > 0 ? { dependsOn: [`e${i - 1}`] } : {}),
    }));
    const chainRes = validatePipelineData({
      schemaVersion: 1,
      template: "pipeline-schedule",
      topology: { stages: 1, devicesPerStage: 1 },
      schedule: { timeUnit: "step", events: longChain },
    });
    expect(chainRes.ok).toBe(true);
    if (chainRes.ok) {
      expect(chainRes.scheduleValid).toBe(true);
      expect(chainRes.diagnostics.hasCycle).toBe(false);
    }
  });

  it("S2.6b: checks predecessor start+duration <= successor start with scaled float tolerance and exposes diagnostics in view", () => {
    const makePair = (bStart: number, unit: "s" | "ms" | "us" | "step" = "ms") => ({
      schemaVersion: 1,
      template: "pipeline-schedule",
      topology: { stages: 2, devicesPerStage: 1 },
      schedule: {
        timeUnit: unit,
        events: [
          { id: "A", stage: 1, batch: 0, kind: "forward", start: 1, duration: 2 },
          { id: "B", stage: 2, batch: 0, kind: "forward", start: bStart, duration: 1, dependsOn: ["A"] },
        ],
      },
    });

    // 1. Exact touch (1 + 2 === 3) -> valid
    const touch = validatePipelineData(makePair(3, "ms"));
    expect(touch.ok).toBe(true);
    if (touch.ok) {
      expect(touch.scheduleValid).toBe(true);
      expect(touch.diagnostics.timingViolations).toHaveLength(0);
    }

    // 2. Early start (2.9 < 3) -> timing violation recorded, original timestamp preserved
    const early = validatePipelineData(makePair(2.9, "ms"));
    expect(early.ok).toBe(true);
    if (early.ok) {
      expect(early.scheduleValid).toBe(false);
      expect(early.diagnostics.timingViolations).toHaveLength(1);
      const v = early.diagnostics.timingViolations[0]!;
      expect(v.eventId).toBe("B");
      expect(v.dependencyId).toBe("A");
      expect(v.path).toBe("schedule.events[1].dependsOn[0]");
      expect(v.timeUnit).toBe("ms");
      expect(v.predecessorEnd).toBe(3);
      expect(v.successorStart).toBe(2.9);
      expect(v.overlapAmount).toBeCloseTo(0.1, 12);
      // Original timestamp is NEVER mutated
      expect(early.data.schedule.events[1]?.start).toBe(2.9);
    }

    // 3. Float rounding tolerance: 0.1 + 0.2 followed by 0.3 MUST NOT false-positive
    const fpTouch = validatePipelineData({
      schemaVersion: 1,
      template: "pipeline-schedule",
      topology: { stages: 2, devicesPerStage: 1 },
      schedule: {
        timeUnit: "s",
        events: [
          { id: "A", stage: 1, batch: 0, kind: "forward", start: 0.1, duration: 0.2 },
          { id: "B", stage: 2, batch: 0, kind: "forward", start: 0.3, duration: 0.5, dependsOn: ["A"] },
        ],
      },
    });
    expect(fpTouch.ok).toBe(true);
    if (fpTouch.ok) {
      expect(fpTouch.scheduleValid).toBe(true);
      expect(fpTouch.diagnostics.timingViolations).toHaveLength(0);
    }

    // 4. Tiny real violation (2.99999 vs 3.0) is STILL detected (display rounding must not hide it)
    const tinyViolation = validatePipelineData(makePair(2.99999, "us"));
    expect(tinyViolation.ok).toBe(true);
    if (tinyViolation.ok) {
      expect(tinyViolation.scheduleValid).toBe(false);
      expect(tinyViolation.diagnostics.timingViolations[0]?.timeUnit).toBe("us");
      expect(tinyViolation.diagnostics.timingViolations[0]?.overlapAmount).toBeCloseTo(1e-5, 10);
    }

    // 5. Independent overlapping events on same stage/device WITHOUT dependsOn are NOT flagged
    const overlapNoDep = validatePipelineData({
      schemaVersion: 1,
      template: "pipeline-schedule",
      topology: { stages: 1, devicesPerStage: 1 },
      schedule: {
        timeUnit: "step",
        events: [
          { id: "X", stage: 1, batch: 0, kind: "forward", start: 0, duration: 5, devices: [1], dependsOn: [] },
          { id: "Y", stage: 1, batch: 1, kind: "forward", start: 2, duration: 5, devices: [1], dependsOn: [] },
        ],
      },
    });
    expect(overlapNoDep.ok).toBe(true);
    if (overlapNoDep.ok) {
      expect(overlapNoDep.scheduleValid).toBe(true);
    }

    // 6. Multiple predecessors (one satisfied, one violated) + known cycle still reports both
    const multiPred = validatePipelineData({
      schemaVersion: 1,
      template: "pipeline-schedule",
      topology: { stages: 2, devicesPerStage: 1 },
      schedule: {
        timeUnit: "s",
        events: [
          { id: "P1", stage: 1, batch: 0, kind: "forward", start: 0, duration: 2 },
          { id: "P2", stage: 1, batch: 1, kind: "forward", start: 0, duration: 5 },
          { id: "Q", stage: 2, batch: 0, kind: "forward", start: 3, duration: 1, dependsOn: ["P1", "P2"] },
        ],
      },
    });
    expect(multiPred.ok).toBe(true);
    if (multiPred.ok) {
      expect(multiPred.scheduleValid).toBe(false);
      expect(multiPred.diagnostics.timingViolations).toHaveLength(1);
      expect(multiPred.diagnostics.timingViolations[0]?.dependencyId).toBe("P2");
      expect(multiPred.diagnostics.timingViolations[0]?.path).toBe("schedule.events[2].dependsOn[1]");
    }

    // 7. Incomplete direct data is NEVER marked scheduleValid
    const incompleteEmpty = diagnosePipelineSchedule([], "ms");
    expect(incompleteEmpty.complete).toBe(false);
    expect(incompleteEmpty.scheduleValid).toBe(false);
    const incompleteUnknownDep = diagnosePipelineSchedule(
      [{ id: "A", stage: 1, batch: 0, kind: "forward", start: 0, duration: 1, dependsOn: ["MISSING"] }],
      "ms",
    );
    expect(incompleteUnknownDep.complete).toBe(false);
    expect(incompleteUnknownDep.scheduleValid).toBe(false);

    // 8. PipelineInstance renders conflict banner in view while keeping teaching schedule mounted
    if (early.ok) {
      const { doc, host } = createMockDom();
      const origCreate = doc.createElement.bind(doc);
      const patchCanvas = (el: MockElement): MockElement => {
        (el as unknown as { getContext?: () => null }).getContext = () => null;
        return el;
      };
      (doc as unknown as {
        createElement: (tag: string) => MockElement;
        createElementNS: (ns: string, tag: string) => MockElement;
      }).createElement = (tag: string) => patchCanvas(origCreate(tag));
      (doc as unknown as { createElementNS: (ns: string, tag: string) => MockElement }).createElementNS = (
        _ns: string,
        tag: string,
      ) => patchCanvas(origCreate(tag));
      const env = createMockServices();
      const inst = new PipelineInstance({
        data: early.data,
        height: 480,
        scheduler: env.services.scheduler,
        theme: env.services.theme,
        diagnostics: env.services.diagnostics,
      });
      inst.mount(host);
      const mockHost = host as unknown as MockElement;
      const section = mockHost.querySelector(".fastviz-pipeline");
      expect(section?.dataset.scheduleValid).toBe("false");
      const banner = mockHost.querySelector(".fastviz-pipeline-diagnostics");
      expect(banner).not.toBeNull();
      expect(banner?.textContent).toContain("B");
      expect(banner?.textContent).toContain("A");
      expect(banner?.textContent).toContain("ms");
      inst.dispose();
    }
  });

  it("S8.7a: syncs topology & timeline selection, kind abbreviations, tiny-event hit test, conflict rendering, 5000-event stress, and slow-load cancellation", async () => {
    const validated = validatePipelineData({
      schemaVersion: 1,
      template: "pipeline-schedule",
      title: "S8.7a Sync & Conflict",
      topology: { stages: 2, devicesPerStage: 2, layout: "isometric", stageLabels: ["Encoder", "Decoder"] },
      schedule: {
        timeUnit: "ms",
        events: [
          { id: "e_base", stage: 1, batch: 0, kind: "forward", start: 0, duration: 20, devices: [1] },
          // Same-start legal overlap on device 2 (no dependsOn -> NOT a conflict)
          { id: "e_legal_overlap", stage: 1, batch: 1, kind: "custom_sync", start: 0, duration: 20, devices: [2] },
          // Tiny event (0.05ms in 100ms span)
          { id: "e_tiny", stage: 1, batch: 2, kind: "comm", start: 50, duration: 0.05, devices: [1] },
          // Illegal early start depending on e_base (ends at 20, starts at 15 -> 5ms conflict)
          { id: "e_conflict", stage: 2, batch: 0, kind: "backward", start: 15, duration: 25, devices: [2], dependsOn: ["e_base"] },
          { id: "e_tail", stage: 2, batch: 1, kind: "optimizer", start: 90, duration: 10, devices: [1, 2] },
        ],
        kinds: {
          forward: { label: "Forward", color: "#2563eb" },
          custom_sync: { label: "AllReduce", color: "#0d9488" },
        },
      },
    });
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;
    expect(validated.scheduleValid).toBe(false);
    expect(validated.diagnostics.timingViolations).toHaveLength(1);
    expect(validated.diagnostics.timingViolations[0]?.eventId).toBe("e_conflict");
    // Legal overlap is NOT reported as a conflict
    expect(validated.diagnostics.timingViolations.some((v) => v.eventId === "e_legal_overlap")).toBe(false);

    const palette = createPipelinePalette(validated.data);
    expect(palette.colorByKind.get("custom_sync")).toBe("#0d9488");
    expect(palette.abbrByKind.get("forward")).toBe("F");
    expect(palette.abbrByKind.get("backward")).toBe("B");
    expect(palette.abbrByKind.get("comm")).toBe("C");
    expect(palette.abbrByKind.get("custom_sync")).toBe("A");

    const { doc, host } = createMockDom();
    const origCreate = doc.createElement.bind(doc);
    const patchCanvas = (el: MockElement): MockElement => {
      (el as unknown as { getContext?: () => null }).getContext = () => null;
      return el;
    };
    (doc as unknown as {
      createElement: (tag: string) => MockElement;
      createElementNS: (ns: string, tag: string) => MockElement;
    }).createElement = (tag: string) => patchCanvas(origCreate(tag));
    (doc as unknown as { createElementNS: (ns: string, tag: string) => MockElement }).createElementNS = (
      _ns: string,
      tag: string,
    ) => patchCanvas(origCreate(tag));
    const env = createMockServices();
    const inst = new PipelineInstance({
      data: validated.data,
      height: 480,
      scheduler: env.services.scheduler,
      theme: env.services.theme,
      diagnostics: env.services.diagnostics,
    });
    inst.mount(host);
    const mockHost = host as unknown as MockElement;

    // Kind legend includes text abbreviations for grayscale/color-blind legibility
    const abbrBadges = mockHost.findAll((el) => el.classList.contains("fastviz-pipeline-kind-abbr"));
    expect(abbrBadges.map((b) => b.textContent)).toContain("A");
    expect(abbrBadges.map((b) => b.textContent)).toContain("F");

    // Device glyphs in TopologyView have labels and clicking device (stage 2, device 2) selects e_conflict
    const s2d2 = mockHost.findAll((el) => el.classList.contains("fastviz-pipeline-device"))
      .find((el) => el.getAttribute("data-stage") === "2" && el.getAttribute("data-device") === "2");
    expect(s2d2).toBeDefined();
    s2d2?.dispatchEvent({ type: "click" });
    await Promise.resolve();
    const snapAfterClick = inst.snapshot();
    expect(snapAfterClick.selectedEventId).toBe("e_conflict");
    expect(snapAfterClick.time).toBe(15);

    const detail = mockHost.querySelector(".fastviz-pipeline-detail");
    expect(detail?.textContent).toContain("e_conflict");
    expect(detail?.textContent).toContain("ms");
    expect(detail?.textContent).toContain("Decoder");
    expect(detail?.textContent).toContain("D2");
    expect(detail?.textContent).toContain("e_base");
    expect(detail?.classList.contains("is-conflict")).toBe(true);

    // Tiny event expanded hit test: click 2px off-center from tiny event at t=50 (stage 1) still hits e_tiny
    const overlay = mockHost.querySelector(".fastviz-pipeline-timeline-overlay")!;
    (overlay as unknown as { getBoundingClientRect: () => DOMRect }).getBoundingClientRect = () => ({
      left: 0, top: 0, width: 640, height: 100, right: 640, bottom: 100, x: 0, y: 0, toJSON: () => ({}),
    });
    // plotWidth = 640 - 82 - 12 = 546; t=50 / 100 -> x = 82 + 273 = 355; click at x=357 (+2px) on stage 1 (y=20)
    overlay.dispatchEvent({ type: "pointerdown", button: 0, pointerId: 1, clientX: 357, clientY: 20 });
    overlay.dispatchEvent({ type: "pointerup", button: 0, pointerId: 1, clientX: 357, clientY: 20 });
    await Promise.resolve();
    expect(inst.snapshot().selectedEventId).toBe("e_tiny");
    // Real duration is NEVER mutated
    expect(validated.data.schedule.events.find((e) => e.id === "e_tiny")?.duration).toBe(0.05);
    expect(detail?.textContent).toContain("0.05 ms");

    // Snapshot/restore preserves selectedEventId
    const savedSnap = inst.snapshot();
    inst.restore({ time: 0, stepIndex: null, selectedEventId: "e_base" });
    expect(inst.snapshot().selectedEventId).toBe("e_base");
    inst.restore(savedSnap);
    expect(inst.snapshot().selectedEventId).toBe("e_tiny");
    inst.dispose();

    // 5000-event stress sample loads & disposes within reasonable budget
    const stressEvents = Array.from({ length: 5000 }, (_, i) => ({
      id: `ev_${i}`,
      stage: (i % 4) + 1,
      batch: Math.floor(i / 4),
      kind: i % 2 === 0 ? "forward" : "backward",
      start: i * 0.5,
      duration: 0.4,
    }));
    const stressStart = performance.now();
    const stressValidated = validatePipelineData({
      schemaVersion: 1,
      template: "pipeline-schedule",
      topology: { stages: 4, devicesPerStage: 2 },
      schedule: { timeUnit: "ms", events: stressEvents },
    });
    expect(stressValidated.ok).toBe(true);
    if (stressValidated.ok) {
      const stressInst = new PipelineInstance({
        data: stressValidated.data,
        height: 480,
        scheduler: env.services.scheduler,
        theme: env.services.theme,
        diagnostics: env.services.diagnostics,
      });
      stressInst.mount(host);
      const stressMs = performance.now() - stressStart;
      expect(stressMs).toBeLessThan(3000);
      stressInst.dispose();
    }

    // Slow-load cancellation: unloading TemplateChild before slow read resolves does NOT mount stale diagram
    let resolveSlowRead: (v: string) => void = () => undefined;
    const slowApp = {
      vault: {
        getAbstractFileByPath: () => ({ path: "slow.json", stat: { size: 200 } }),
        cachedRead: () => new Promise<string>((resolve) => { resolveSlowRead = resolve; }),
        on: () => ({}),
        offref: () => undefined,
      },
      metadataCache: {
        getFirstLinkpathDest: () => ({ path: "slow.json", stat: { size: 200 } }),
      },
    };
    const { host: slowHost } = createMockDom();
    const child = new TemplateChild(slowHost, {
      source: "template: pipeline-schedule\ndata: slow.json",
      sourcePath: "note.md",
      app: slowApp as never,
      parseYaml: () => ({ template: "pipeline-schedule", data: "slow.json" }),
      services: env.services,
    });
    child.onload();
    child.onunload();
    resolveSlowRead(JSON.stringify(validPayload()));
    await Promise.resolve();
    await Promise.resolve();
    expect((slowHost as unknown as MockElement).querySelector(".fastviz-pipeline")).toBeNull();
  });
});

