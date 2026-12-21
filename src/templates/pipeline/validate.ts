import { FastVizError } from "../../core/errors";
import { getUiStrings } from "../../core/i18n";
import type {
  NarrativeStep,
  PipelineCycleDiagnostic,
  PipelineData,
  PipelineEvent,
  PipelineScheduleDiagnostics,
  PipelineScheduleIssue,
  PipelineTimingViolation,
} from "./schema";

const MAX_JSON_BYTES = 5 * 1024 * 1024;
const EVENT_ID = /^[\w.-]{1,64}$/;
const COLOR = /^#[0-9a-fA-F]{6}$/;

type ValidationFailure = { ok: false; path: string; message: string };
type ValidationResult =
  | {
    ok: true;
    data: PipelineData;
    scheduleValid: boolean;
    diagnostics: PipelineScheduleDiagnostics;
  }
  | ValidationFailure;

function isUnknownArray(value: unknown): value is readonly unknown[] {
  return Array.isArray(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fail(path: string, message: string): ValidationFailure {
  return { ok: false, path, message };
}

function unknownKey(value: Record<string, unknown>, allowed: readonly string[], path: string): ValidationFailure | null {
  const known = new Set(allowed);
  const key = Object.keys(value).find((candidate) => !known.has(candidate));
  return key === undefined ? null : fail(path ? `${path}.${key}` : key, "包含未知键。");
}

function readString(value: unknown, path: string, options: { nonEmpty?: boolean } = {}): ValidationFailure | string {
  if (typeof value !== "string") return fail(path, "必须是字符串。");
  if (value.length > 200) return fail(path, "字符串不能超过 200 个字符。");
  if (options.nonEmpty && value.trim().length === 0) return fail(path, "不能为空。");
  return value;
}

function readNumber(value: unknown, path: string, options: { min?: number; exclusiveMin?: number; integer?: boolean } = {}): ValidationFailure | number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fail(path, "必须是有限数字。");
  if (options.integer && !Number.isInteger(value)) return fail(path, "必须是整数。");
  if (options.min !== undefined && value < options.min) return fail(path, `必须大于或等于 ${options.min}。`);
  if (options.exclusiveMin !== undefined && value <= options.exclusiveMin) return fail(path, `必须大于 ${options.exclusiveMin}。`);
  return value;
}

function isFailure(value: unknown): value is ValidationFailure {
  return typeof value === "object" && value !== null && "ok" in value && value.ok === false;
}

function readStringArray(value: unknown, path: string, maxItems: number, nonEmpty = true): ValidationFailure | string[] {
  if (!Array.isArray(value)) return fail(path, "必须是数组。");
  if (value.length > maxItems) return fail(path, `项目数不能超过 ${maxItems}。`);
  const output: string[] = [];
  for (let index = 0; index < value.length; index += 1) {
    const item = readString(value[index], `${path}[${index}]`, { nonEmpty });
    if (isFailure(item)) return item;
    output.push(item);
  }
  return output;
}

function validateEvent(
  value: unknown,
  path: string,
  stages: number,
  devicesPerStage: number,
): ValidationFailure | PipelineEvent {
  if (!isRecord(value)) return fail(path, "必须是对象。");
  const unknown = unknownKey(value, ["id", "stage", "batch", "kind", "start", "duration", "devices", "dependsOn", "label"], path);
  if (unknown !== null) return unknown;

  const id = readString(value.id, `${path}.id`, { nonEmpty: true });
  if (isFailure(id)) return id;
  if (!EVENT_ID.test(id)) return fail(`${path}.id`, "必须匹配 /^[\\w.-]{1,64}$/。");
  const stage = readNumber(value.stage, `${path}.stage`, { min: 1, integer: true });
  if (isFailure(stage)) return stage;
  if (stage > stages) return fail(`${path}.stage`, `不能超过 topology.stages (${stages})。`);
  const batch = readNumber(value.batch, `${path}.batch`, { min: 0, integer: true });
  if (isFailure(batch)) return batch;
  const kind = readString(value.kind, `${path}.kind`);
  if (isFailure(kind)) return kind;
  const start = readNumber(value.start, `${path}.start`, { min: 0 });
  if (isFailure(start)) return start;
  const duration = readNumber(value.duration, `${path}.duration`, { exclusiveMin: 0 });
  if (isFailure(duration)) return duration;
  if (!Number.isFinite(start + duration)) return fail(`${path}.duration`, "事件结束时间必须是有限数字。");

  let devices: number[] | undefined;
  if (value.devices !== undefined) {
    if (!Array.isArray(value.devices)) return fail(`${path}.devices`, "必须是数组。");
    if (value.devices.length > devicesPerStage) return fail(`${path}.devices`, `项目数不能超过 ${devicesPerStage}。`);
    devices = [];
    for (let index = 0; index < value.devices.length; index += 1) {
      const device = readNumber(value.devices[index], `${path}.devices[${index}]`, { min: 1, integer: true });
      if (isFailure(device)) return device;
      if (device > devicesPerStage) return fail(`${path}.devices[${index}]`, `不能超过 topology.devicesPerStage (${devicesPerStage})。`);
      devices.push(device);
    }
  }

  let dependsOn: string[] | undefined;
  if (value.dependsOn !== undefined) {
    const result = readStringArray(value.dependsOn, `${path}.dependsOn`, 5000);
    if (isFailure(result)) return result;
    dependsOn = result;
    for (let index = 0; index < dependsOn.length; index += 1) {
      if (!EVENT_ID.test(dependsOn[index] ?? "")) return fail(`${path}.dependsOn[${index}]`, "必须是合法事件 id。");
    }
  }

  let label: string | undefined;
  if (value.label !== undefined) {
    const result = readString(value.label, `${path}.label`);
    if (isFailure(result)) return result;
    label = result;
  }
  return {
    id,
    stage,
    batch,
    kind,
    start,
    duration,
    ...(devices === undefined ? {} : { devices }),
    ...(dependsOn === undefined ? {} : { dependsOn }),
    ...(label === undefined ? {} : { label }),
  };
}

function validateNarrative(value: unknown, path: string): ValidationFailure | NarrativeStep[] {
  if (!isUnknownArray(value)) return fail(path, "必须是数组。");
  if (value.length > 200) return fail(path, "步骤数不能超过 200。");
  const steps: NarrativeStep[] = [];
  for (let index = 0; index < value.length; index += 1) {
    const itemPath = `${path}[${index}]`;
    const item = value[index];
    if (!isRecord(item)) return fail(itemPath, "必须是对象。");
    const unknown = unknownKey(item, ["id", "title", "text", "at", "until", "focus"], itemPath);
    if (unknown !== null) return unknown;
    const id = readString(item.id, `${itemPath}.id`);
    if (isFailure(id)) return id;
    const title = readString(item.title, `${itemPath}.title`);
    if (isFailure(title)) return title;
    const at = readNumber(item.at, `${itemPath}.at`, { min: 0 });
    if (isFailure(at)) return at;
    let text: string | undefined;
    if (item.text !== undefined) {
      const result = readString(item.text, `${itemPath}.text`);
      if (isFailure(result)) return result;
      text = result;
    }
    let until: number | undefined;
    if (item.until !== undefined) {
      const result = readNumber(item.until, `${itemPath}.until`, { min: 0 });
      if (isFailure(result)) return result;
      if (result < at) return fail(`${itemPath}.until`, "不能早于步骤的 at 时间。");
      until = result;
    }
    let focus: string[] | undefined;
    if (item.focus !== undefined) {
      const result = readStringArray(item.focus, `${itemPath}.focus`, 5000);
      if (isFailure(result)) return result;
      focus = result;
      for (let focusIndex = 0; focusIndex < focus.length; focusIndex += 1) {
        if (!EVENT_ID.test(focus[focusIndex] ?? "")) return fail(`${itemPath}.focus[${focusIndex}]`, "必须是合法事件 id。");
      }
    }
    steps.push({
      id,
      title,
      at,
      ...(text === undefined ? {} : { text }),
      ...(until === undefined ? {} : { until }),
      ...(focus === undefined ? {} : { focus }),
    });
  }
  return steps;
}

const TIMING_EPSILON_FACTOR = 64;

function timingTolerance(startA: number, durationA: number, endA: number, startB: number): number {
  const scale = Math.max(
    1,
    Math.abs(startA),
    Math.abs(durationA),
    Math.abs(endA),
    Math.abs(startB),
  );
  return TIMING_EPSILON_FACTOR * Number.EPSILON * scale;
}

function formatDiagnosticNumber(value: number): string {
  if (!Number.isFinite(value)) return String(value);
  return Number(value.toPrecision(12)).toString();
}

export function diagnosePipelineSchedule(
  events: readonly PipelineEvent[],
  timeUnit: PipelineData["schedule"]["timeUnit"],
): PipelineScheduleDiagnostics {
  const n = events.length;
  let complete = n > 0;
  const indexById = new Map<string, number>();
  for (let i = 0; i < n; i += 1) {
    const ev = events[i];
    if (
      !Number.isFinite(ev.start)
      || !Number.isFinite(ev.duration)
      || !Number.isFinite(ev.start + ev.duration)
      || ev.duration <= 0
    ) {
      complete = false;
    }
    if (indexById.has(ev.id)) {
      complete = false;
    } else {
      indexById.set(ev.id, i);
    }
  }

  // Build deduplicated dependency adjacency (predecessor -> successor) and in-degrees
  const successors: number[][] = Array.from({ length: n }, () => []);
  const predecessors: Array<Array<{ depIdx: number; depPos: number }>> = Array.from({ length: n }, () => []);
  const inDegree = new Int32Array(n);

  for (let i = 0; i < n; i += 1) {
    const deps = events[i].dependsOn;
    if (deps === undefined || deps.length === 0) continue;
    const seenDeps = new Set<number>();
    for (let depPos = 0; depPos < deps.length; depPos += 1) {
      const depId = deps[depPos];
      const depIdx = depId !== undefined ? indexById.get(depId) : undefined;
      if (depIdx === undefined) {
        complete = false;
        continue;
      }
      if (seenDeps.has(depIdx)) continue;
      seenDeps.add(depIdx);
      successors[depIdx].push(i);
      predecessors[i].push({ depIdx, depPos });
      inDegree[i] += 1;
    }
  }

  // Iterative Kahn topological sweep (index-based queue, O(V + E), no recursion)
  const queue: number[] = [];
  for (let i = 0; i < n; i += 1) {
    if (inDegree[i] === 0) queue.push(i);
  }

  let processed = 0;
  for (let head = 0; head < queue.length; head += 1) {
    const u = queue[head];
    processed += 1;
    const nextList = successors[u];
    for (let j = 0; j < nextList.length; j += 1) {
      const v = nextList[j];
      inDegree[v] -= 1;
      if (inDegree[v] === 0) queue.push(v);
    }
  }

  const cycles: PipelineCycleDiagnostic[] = [];
  if (processed < n) {
    const remaining = new Uint8Array(n);
    let firstRemaining = -1;
    for (let i = 0; i < n; i += 1) {
      if (inDegree[i] > 0) {
        remaining[i] = 1;
        if (firstRemaining === -1) firstRemaining = i;
      }
    }

    if (firstRemaining !== -1) {
      // Every remaining node has at least one predecessor inside `remaining`.
      // Walking backward strictly inside `remaining` guarantees finding an exact cycle
      // and excluding any downstream successors that only depend on the cycle.
      const visitedPos = new Map<number, number>();
      const walkNodes: number[] = [];
      const walkDepPos: number[] = [];
      let curr = firstRemaining;

      while (!visitedPos.has(curr)) {
        visitedPos.set(curr, walkNodes.length);
        walkNodes.push(curr);
        const preds = predecessors[curr];
        let nextPredIdx = -1;
        let nextDepPos = 0;
        for (let k = 0; k < preds.length; k += 1) {
          if (remaining[preds[k].depIdx] === 1) {
            nextPredIdx = preds[k].depIdx;
            nextDepPos = preds[k].depPos;
            break;
          }
        }
        if (nextPredIdx === -1) break;
        walkDepPos.push(nextDepPos);
        curr = nextPredIdx;
      }

      const startIdx = visitedPos.get(curr);
      if (startIdx !== undefined) {
        const revNodes = walkNodes.slice(startIdx);
        const revDepPositions = walkDepPos.slice(startIdx);
        const cycleNodeIndices = [...revNodes].reverse();
        const cycleIds = cycleNodeIndices.map((idx) => events[idx].id);
        cycleIds.push(cycleIds[0]);

        const paths: string[] = [];
        for (let k = revNodes.length - 1; k >= 0; k -= 1) {
          const evIdx = revNodes[k];
          const depPos = revDepPositions[k];
          paths.push(`schedule.events[${evIdx}].dependsOn[${depPos}]`);
        }

        cycles.push({
          kind: "dependency-cycle",
          cycleIds,
          paths,
          message: getUiStrings().pipelineDiagnostics.cycleIssue(cycleIds, paths),
        });
      }
    }
  }

  // Timing constraints: for every dependency edge pred -> succ, require pred.start + pred.duration <= succ.start + eps
  const timingViolations: PipelineTimingViolation[] = [];
  for (let i = 0; i < n; i += 1) {
    const ev = events[i];
    if (!Number.isFinite(ev.start)) continue;
    const preds = predecessors[i];
    for (let k = 0; k < preds.length; k += 1) {
      const { depIdx, depPos } = preds[k];
      const pred = events[depIdx];
      const predEnd = pred.start + pred.duration;
      if (!Number.isFinite(pred.start) || !Number.isFinite(pred.duration) || !Number.isFinite(predEnd)) {
        continue;
      }
      const overlap = predEnd - ev.start;
      const eps = timingTolerance(pred.start, pred.duration, predEnd, ev.start);
      if (overlap > eps) {
        const path = `schedule.events[${i}].dependsOn[${depPos}]`;
        timingViolations.push({
          kind: "timing-violation",
          eventId: ev.id,
          dependencyId: pred.id,
          path,
          timeUnit,
          predecessorEnd: predEnd,
          successorStart: ev.start,
          overlapAmount: overlap,
          message: getUiStrings().pipelineDiagnostics.timingIssue(
            ev.id,
            pred.id,
            formatDiagnosticNumber(predEnd),
            formatDiagnosticNumber(ev.start),
            formatDiagnosticNumber(overlap),
            timeUnit,
            path,
          ),
        });
      }
    }
  }

  const issues: PipelineScheduleIssue[] = [...cycles, ...timingViolations];
  const hasCycle = cycles.length > 0;
  return {
    scheduleValid: complete && issues.length === 0,
    complete,
    hasCycle,
    cycles,
    timingViolations,
    issues,
  };
}

export function validatePipelineData(input: unknown): ValidationResult {
  if (!isRecord(input)) return fail("", "流水线数据必须是对象。");
  const unknown = unknownKey(input, ["schemaVersion", "template", "title", "topology", "schedule", "narrative"], "");
  if (unknown !== null) return unknown;
  if (input.schemaVersion !== 1) return fail("schemaVersion", "必须为 1。");
  if (input.template !== "pipeline-schedule") return fail("template", "必须为 pipeline-schedule。");

  let title: string | undefined;
  if (input.title !== undefined) {
    const result = readString(input.title, "title");
    if (isFailure(result)) return result;
    title = result;
  }

  if (!isRecord(input.topology)) return fail("topology", "必须是对象。");
  const topologyUnknown = unknownKey(input.topology, ["stages", "devicesPerStage", "layout", "stageLabels"], "topology");
  if (topologyUnknown !== null) return topologyUnknown;
  const stages = readNumber(input.topology.stages, "topology.stages", { min: 1, integer: true });
  if (isFailure(stages)) return stages;
  if (stages > 64) return fail("topology.stages", "不能超过 64。");
  const devicesPerStage = readNumber(input.topology.devicesPerStage, "topology.devicesPerStage", { min: 1, integer: true });
  if (isFailure(devicesPerStage)) return devicesPerStage;
  if (devicesPerStage > 64) return fail("topology.devicesPerStage", "不能超过 64。");
  let layout: "isometric" | "flat" | undefined;
  if (input.topology.layout !== undefined) {
    if (input.topology.layout !== "isometric" && input.topology.layout !== "flat") {
      return fail("topology.layout", "必须是 isometric 或 flat。");
    }
    layout = input.topology.layout;
  }
  let stageLabels: string[] | undefined;
  if (input.topology.stageLabels !== undefined) {
    const result = readStringArray(input.topology.stageLabels, "topology.stageLabels", 64, false);
    if (isFailure(result)) return result;
    if (result.length !== stages) return fail("topology.stageLabels", "长度必须等于 topology.stages。");
    stageLabels = result;
  }

  if (!isRecord(input.schedule)) return fail("schedule", "必须是对象。");
  const scheduleUnknown = unknownKey(input.schedule, ["timeUnit", "events", "kinds"], "schedule");
  if (scheduleUnknown !== null) return scheduleUnknown;
  const timeUnit = input.schedule.timeUnit;
  if (timeUnit !== "s" && timeUnit !== "ms" && timeUnit !== "us" && timeUnit !== "step") {
    return fail("schedule.timeUnit", "必须是 s、ms、us 或 step。");
  }
  if (!Array.isArray(input.schedule.events)) return fail("schedule.events", "必须是数组。");
  if (input.schedule.events.length < 1 || input.schedule.events.length > 5000) {
    return fail("schedule.events", "事件数必须在 1 到 5000 之间。");
  }
  const events: PipelineEvent[] = [];
  const eventIds = new Set<string>();
  for (let index = 0; index < input.schedule.events.length; index += 1) {
    const event = validateEvent(input.schedule.events[index], `schedule.events[${index}]`, stages, devicesPerStage);
    if (isFailure(event)) return event;
    if (eventIds.has(event.id)) return fail(`schedule.events[${index}].id`, `事件 id “${event.id}”重复。`);
    eventIds.add(event.id);
    events.push(event);
  }
  for (let index = 0; index < events.length; index += 1) {
    const event = events[index];
    if (event === undefined || event.dependsOn === undefined) continue;
    for (let dependencyIndex = 0; dependencyIndex < event.dependsOn.length; dependencyIndex += 1) {
      const dependencyId = event.dependsOn[dependencyIndex];
      if (dependencyId === event.id) return fail(`schedule.events[${index}].dependsOn[${dependencyIndex}]`, "事件不能依赖自己。");
      if (!eventIds.has(dependencyId ?? "")) return fail(`schedule.events[${index}].dependsOn[${dependencyIndex}]`, `找不到依赖事件 “${dependencyId}”。`);
    }
  }

  let kinds: PipelineData["schedule"]["kinds"];
  if (input.schedule.kinds !== undefined) {
    if (!isRecord(input.schedule.kinds)) return fail("schedule.kinds", "必须是对象。");
    kinds = Object.create(null) as NonNullable<PipelineData["schedule"]["kinds"]>;
    for (const [kind, raw] of Object.entries(input.schedule.kinds)) {
      if (kind.length > 200) return fail(`schedule.kinds.${kind}`, "kind 名称不能超过 200 个字符。");
      const kindPath = `schedule.kinds.${kind}`;
      if (!isRecord(raw)) return fail(kindPath, "必须是对象。");
      const kindUnknown = unknownKey(raw, ["label", "color"], kindPath);
      if (kindUnknown !== null) return kindUnknown;
      const label = readString(raw.label, `${kindPath}.label`);
      if (isFailure(label)) return label;
      let color: string | undefined;
      if (raw.color !== undefined) {
        const result = readString(raw.color, `${kindPath}.color`, { nonEmpty: true });
        if (isFailure(result)) return result;
        if (!COLOR.test(result)) return fail(`${kindPath}.color`, "颜色必须匹配 /^#[0-9a-fA-F]{6}$/。");
        color = result;
      }
      Object.defineProperty(kinds, kind, {
        value: color === undefined ? { label } : { label, color },
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }
  }

  let narrative: NarrativeStep[] | undefined;
  if (input.narrative !== undefined) {
    const result = validateNarrative(input.narrative, "narrative");
    if (isFailure(result)) return result;
    for (let index = 0; index < result.length; index += 1) {
      const step = result[index];
      for (let focusIndex = 0; focusIndex < (step?.focus?.length ?? 0); focusIndex += 1) {
        const eventId = step?.focus?.[focusIndex];
        if (!eventIds.has(eventId ?? "")) return fail(`narrative[${index}].focus[${focusIndex}]`, `找不到聚焦事件 “${eventId}”。`);
      }
    }
    narrative = [...result].sort((left, right) => left.at - right.at);
  }

  const diagnostics = diagnosePipelineSchedule(events, timeUnit);
  const data: PipelineData = {
    schemaVersion: 1,
    template: "pipeline-schedule",
    ...(title === undefined ? {} : { title }),
    topology: {
      stages,
      devicesPerStage,
      ...(layout === undefined ? {} : { layout }),
      ...(stageLabels === undefined ? {} : { stageLabels }),
    },
    schedule: {
      timeUnit,
      events,
      ...(kinds === undefined ? {} : { kinds }),
    },
    ...(narrative === undefined ? {} : { narrative }),
    diagnostics,
  };

  return {
    ok: true,
    data,
    scheduleValid: diagnostics.scheduleValid,
    diagnostics,
  };
}

export function parsePipelineData(text: string): PipelineData {
  if (new TextEncoder().encode(text).byteLength > MAX_JSON_BYTES) {
    throw new FastVizError("FILE_TOO_LARGE", "流水线 JSON 文件不能超过 5 MB。");
  }
  let input: unknown;
  try {
    input = JSON.parse(text) as unknown;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new FastVizError("DATA_INVALID", `JSON 无法解析：${reason}`);
  }
  const result = validatePipelineData(input);
  if (!result.ok) throw new FastVizError("DATA_INVALID", `${result.path || "数据"}：${result.message}`, { hint: result.path || "数据" });
  return result.data;
}

