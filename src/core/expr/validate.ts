import { FastVizError } from "../errors";
import type { Node } from "./ast";
import { CONSTANTS, FUNCTIONS } from "./functions";

export interface ValidateOptions {
  variables: string[];
  maxNodes: number;
  maxDepth: number;
}

export function validate(ast: Node, opts: ValidateOptions): void {
  const variables = new Set(opts.variables);
  let nodeCount = 0;

  const visit = (node: Node, depth: number): void => {
    nodeCount += 1;
    if (nodeCount > opts.maxNodes || depth > opts.maxDepth) {
      throw new FastVizError("EXPR_TOO_COMPLEX", "表达式复杂度超过上限");
    }

    switch (node.type) {
      case "num":
        return;
      case "var":
        if (variables.has(node.name) || Object.hasOwn(CONSTANTS, node.name)) return;
        if (Object.hasOwn(FUNCTIONS, node.name)) {
          throw new FastVizError(
            "EXPR_UNKNOWN_SYMBOL",
            `函数“${node.name}”需要括号调用`,
            { column: node.pos + 1, hint: `函数需要括号，如 ${node.name}(x)` },
          );
        }
        throw new FastVizError("EXPR_UNKNOWN_SYMBOL", `未知变量“${node.name}”`, { column: node.pos + 1 });
      case "unary":
        visit(node.arg, depth + 1);
        return;
      case "binary":
        visit(node.left, depth + 1);
        visit(node.right, depth + 1);
        return;
      case "call": {
        if (!Object.hasOwn(FUNCTIONS, node.name)) {
          throw new FastVizError("EXPR_UNKNOWN_FUNCTION", `未知函数“${node.name}”`, { column: node.pos + 1 });
        }
        const def = FUNCTIONS[node.name];
        if (def === undefined) throw new FastVizError("INTERNAL", "函数表不一致");
        if (def.arity === "variadic" ? node.args.length < 1 : node.args.length !== def.arity) {
          const expected = def.arity === "variadic" ? "至少 1 个" : `${def.arity} 个`;
          throw new FastVizError(
            "EXPR_ARITY",
            `函数“${node.name}”需要 ${expected}参数，实际为 ${node.args.length} 个`,
            { column: node.pos + 1 },
          );
        }
        for (const arg of node.args) visit(arg, depth + 1);
        return;
      }
    }
  };

  visit(ast, 1);
}
