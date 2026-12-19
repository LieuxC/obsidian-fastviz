import type { TemplateFactory, TemplateInstance, TemplateLoadContext } from "../index";
import { MemTemplateInstance } from "./memView";
import { parseMemSpec } from "./parser";

export const memTemplateFactory: TemplateFactory = {
  id: "mem",
  async loadContext(ctx: TemplateLoadContext): Promise<TemplateInstance> {
    const spec = parseMemSpec(ctx);
    return new MemTemplateInstance(spec, ctx.io);
  },
};

export * from "./bitfield";
export * from "./memoryLayout";
export * from "./parser";
export * from "./schema";
export { MemTemplateInstance } from "./memView";
