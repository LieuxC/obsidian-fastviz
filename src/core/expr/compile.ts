import { FastVizError } from "../errors";
import type { Node } from "./ast";
import { CONSTANTS, FUNCTIONS } from "./functions";

export type Evaluator = (vars: Float64Array) => number;

export function compile(ast: Node, variables: string[]): Evaluator {
  const index = new Map(variables.map((variable, i) => [variable, i]));
  const build = (node: Node): Evaluator => {
    switch (node.type) {
      case "num": {
        const constant = node.value;
        return () => constant;
      }
      case "var": {
        const variableIndex = index.get(node.name);
        if (variableIndex !== undefined) return (values) => values[variableIndex] ?? Number.NaN;
        if (Object.hasOwn(CONSTANTS, node.name)) {
          const constant = CONSTANTS[node.name];
          return () => constant ?? Number.NaN;
        }
        throw new FastVizError("EXPR_UNKNOWN_SYMBOL", `未知变量“${node.name}”`, { column: node.pos + 1 });
      }
      case "unary": {
        const argument = build(node.arg);
        return node.op === "-" ? (values) => -argument(values) : argument;
      }
      case "binary": {
        const left = build(node.left);
        const right = build(node.right);
        switch (node.op) {
          case "+":
            return (values) => left(values) + right(values);
          case "-":
            return (values) => left(values) - right(values);
          case "*":
            return (values) => left(values) * right(values);
          case "/":
            return (values) => left(values) / right(values);
          case "^":
            return (values) => Math.pow(left(values), right(values));
          default:
            throw new FastVizError("INTERNAL", "未知运算符");
        }
      }
      case "call": {
        if (!Object.hasOwn(FUNCTIONS, node.name)) {
          throw new FastVizError("EXPR_UNKNOWN_FUNCTION", `未知函数“${node.name}”`, { column: node.pos + 1 });
        }
        const definition = FUNCTIONS[node.name];
        if (definition === undefined) throw new FastVizError("INTERNAL", "函数表不一致");
        const args = node.args.map(build);
        const fn = definition.fn;
        if (args.length === 1) {
          const arg0 = args[0];
          if (arg0 === undefined) throw new FastVizError("INTERNAL", "函数参数缺失");
          return (values) => fn(arg0(values));
        }
        if (args.length === 2) {
          const arg0 = args[0];
          const arg1 = args[1];
          if (arg0 === undefined || arg1 === undefined) throw new FastVizError("INTERNAL", "函数参数缺失");
          return (values) => fn(arg0(values), arg1(values));
        }
        return (values) => fn(...args.map((arg) => arg(values)));
      }
    }
  };

  return build(ast);
}
