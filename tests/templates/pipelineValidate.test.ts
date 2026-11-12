import { describe, expect, it } from "vitest";
import { parsePipelineData, validatePipelineData } from "../../src/templates/pipeline/validate";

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
});

