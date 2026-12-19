import type { TemplateFactory, TemplateInstance, TemplateLoadContext } from "../index";
import { MatrixViewInstance } from "./matrixView";
import { parseMatrixSpec } from "./schema";
import { Transform2DViewInstance } from "./transform2dView";

export const matrixTemplateFactory: TemplateFactory = {
  id: "matrix",
  async loadContext(ctx: TemplateLoadContext): Promise<TemplateInstance> {
    const spec = parseMatrixSpec(ctx);
    if (spec.mode === "transform") {
      return new Transform2DViewInstance(spec, ctx.io);
    }
    return new MatrixViewInstance(spec, ctx.io);
  },
};

export * from "./eigen2d";
export * from "./matrixMath";
export * from "./schema";
export * from "./transformGridMath";
export { MatrixViewInstance } from "./matrixView";
export { Transform2DViewInstance } from "./transform2dView";
