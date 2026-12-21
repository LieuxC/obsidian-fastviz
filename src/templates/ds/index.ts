import type { TemplateFactory, TemplateInstance, TemplateLoadContext } from "../index";
import { DsTemplateInstance } from "./dsView";
import { parseDsSpec } from "./parser";

export { DsTemplateInstance } from "./dsView";
export { compileFsm, epsilonClosure, getCompiledFsm, isEpsilonToken, parseTransitionSymbols, simulateFsm, simulateFsmIncremental } from "./fsmSimulator";
export type { CompiledFsm, FsmSimulationResult, FsmStepFrame } from "./fsmSimulator";
export { layoutGraph } from "./graphLayout";
export type { GraphLayoutResult, PositionedGraphEdge, PositionedGraphNode } from "./graphLayout";
export {
  renderArraySvg,
  renderHashTableSvg,
  renderLinkedListSvg,
  renderStackQueueSvg,
} from "./linearView";
export { normalizeDsType, parseDsSpec } from "./parser";
export { DS_TYPES } from "./schema";
export type {
  ArrayDsSpec,
  DsBaseSpec,
  DsSpec,
  DsStepSpec,
  DsType,
  FsmDsSpec,
  GraphDsSpec,
  GraphEdgeSpec,
  GraphLayoutMode,
  GraphNodeSpec,
  HashEntrySpec,
  HashProbeSpec,
  HashTableDsSpec,
  LinkedListDsSpec,
  LinkedListNodeSpec,
  StackQueueDsSpec,
} from "./schema";

export const dsTemplateFactory: TemplateFactory = {
  id: "ds",
  async loadContext(ctx: TemplateLoadContext): Promise<TemplateInstance> {
    const spec = parseDsSpec(ctx);
    return new DsTemplateInstance(spec, ctx.io);
  },
};
