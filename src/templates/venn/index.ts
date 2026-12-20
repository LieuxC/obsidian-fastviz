import type { TemplateFactory, TemplateInstance, TemplateIO, TemplateLoadContext } from "../index";
import { parseVennSource } from "./parser";
import { VennInstance } from "./vennView";

export type {
  VennAtomicRegion,
  VennCircleShape,
  VennEllipseShape,
  VennLayoutMode,
  VennLayoutResult,
  VennPreset,
  VennPresetMode,
  VennRegionLayout,
  VennSetLabelAnchor,
  VennSetSpec,
  VennShape,
  VennSpec,
  VennStateSnapshot,
  VennUniverseBox,
  VennUniverseSpec,
} from "./schema";
export {
  compileBoolExpr,
  evaluateBoolAst,
  formatAtomicRegionExpression,
  generateVennPresets,
  parseBoolExpr,
  singleSetRegionBitmask,
  type BoolAstNode,
  type VennSetRef,
} from "./boolExpr";
export { parseVennSource } from "./parser";
export {
  circleIntersectionArea,
  solveCircleDistance,
  solveEulerLayout,
  type EulerSolverInput,
  type EulerSolverOutput,
} from "./eulerSolver";
export { computeVennLayout, evaluateShapePoint, hitTestBitmask } from "./layout";
export {
  prepareVennSaveCandidate,
  validateVennCandidate,
  type VennAllowedChanges,
  type VennSavePreparation,
} from "./vennSave";
export { VennInstance } from "./vennView";

export const vennTemplateFactory: TemplateFactory = {
  id: "venn",
  async loadContext(ctx: TemplateLoadContext): Promise<TemplateInstance> {
    const spec = parseVennSource(ctx);
    return new VennInstance(spec, ctx.io, ctx.defaultTemplateId);
  },
  async load(params: Record<string, unknown>, io: TemplateIO): Promise<TemplateInstance> {
    const spec = parseVennSource({
      rawSource: "",
      bodySource: "",
      directive: null,
      parsedYaml: params,
      io,
    });
    return new VennInstance(spec, io);
  },
};
