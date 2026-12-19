import type { TemplateFactory, TemplateInstance, TemplateLoadContext } from "../index";
import { parseTreeSpec } from "./parser";
import { TreeTemplateInstance } from "./treeView";

export { parseNodeToken, parseTreeSpec } from "./parser";
export { isBinaryTreeKind, TRAVERSAL_ORDERS, TREE_KINDS } from "./schema";
export type { TraversalOrder, TreeKind, TreeNodeData, TreeSpec, TreeStepSpec } from "./schema";
export { generateTraversalSteps } from "./traversal";
export { layoutTree } from "./treeLayout";
export type {
  HeapArrayCell,
  LeafChainLink,
  PositionedTreeEdge,
  PositionedTreeNode,
  TreeLayoutResult,
} from "./treeLayout";
export { TreeTemplateInstance } from "./treeView";

export const treeTemplateFactory: TemplateFactory = {
  id: "tree",
  async loadContext(ctx: TemplateLoadContext): Promise<TemplateInstance> {
    const spec = parseTreeSpec(ctx);
    return new TreeTemplateInstance(spec, ctx.io);
  },
};
