import { FastVizError } from "../errors";
import type { BinaryOp, Node } from "./ast";
import { CONSTANTS, FUNCTIONS } from "./functions";

export type Evaluator = (vars: Float64Array) => number;

function evalBinary(op: BinaryOp, left: number, right: number): number {
  switch (op) {
    case "+": return left + right;
    case "-": return left - right;
    case "*": return left * right;
    case "/": return left / right;
    case "^": return Math.pow(left, right);
    case "<": return Number.isFinite(left) && Number.isFinite(right) ? (left < right ? 1 : 0) : Number.NaN;
    case "<=": return Number.isFinite(left) && Number.isFinite(right) ? (left <= right ? 1 : 0) : Number.NaN;
    case ">": return Number.isFinite(left) && Number.isFinite(right) ? (left > right ? 1 : 0) : Number.NaN;
    case ">=": return Number.isFinite(left) && Number.isFinite(right) ? (left >= right ? 1 : 0) : Number.NaN;
    case "==": return Number.isFinite(left) && Number.isFinite(right) ? (left === right ? 1 : 0) : Number.NaN;
    case "!=": return Number.isFinite(left) && Number.isFinite(right) ? (left !== right ? 1 : 0) : Number.NaN;
  }
}

export function foldConstants(ast: Node, variables: readonly string[]): Node {
  const variableSet = new Set(variables);

  const fold = (node: Node): Node => {
    switch (node.type) {
      case "num":
        return node;
      case "var":
        if (!variableSet.has(node.name) && Object.hasOwn(CONSTANTS, node.name)) {
          const constant = CONSTANTS[node.name];
          if (constant !== undefined) {
            return { type: "num", value: constant };
          }
        }
        return node;
      case "unary": {
        const arg = fold(node.arg);
        if (arg.type === "num") {
          return { type: "num", value: node.op === "-" ? -arg.value : arg.value };
        }
        if (node.op === "+") return arg;
        return { type: "unary", op: node.op, arg };
      }
      case "binary": {
        const left = fold(node.left);
        const right = fold(node.right);
        if (left.type === "num" && right.type === "num") {
          return { type: "num", value: evalBinary(node.op, left.value, right.value) };
        }
        return { type: "binary", op: node.op, left, right };
      }
      case "call": {
        const args = node.args.map(fold);
        if ((node.name === "if" || node.name === "select") && args.length === 3) {
          const cond = args[0];
          const thenBranch = args[1];
          const elseBranch = args[2];
          if (cond !== undefined && cond.type === "num" && Number.isFinite(cond.value)
            && thenBranch !== undefined && elseBranch !== undefined) {
            return cond.value > 0 ? thenBranch : elseBranch;
          }
        }
        if (Object.hasOwn(FUNCTIONS, node.name) && args.every((arg) => arg.type === "num")) {
          const definition = FUNCTIONS[node.name];
          if (definition !== undefined) {
            const nums = args.map((arg) => (arg).value);
            return { type: "num", value: definition.fn(...nums) };
          }
        }
        return { type: "call", name: node.name, args, pos: node.pos };
      }
    }
  };

  return fold(ast);
}

export function compile(ast: Node, variables: string[]): Evaluator {
  const folded = foldConstants(ast, variables);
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
          case "<":
            return (values) => {
              const l = left(values);
              const r = right(values);
              return Number.isFinite(l) && Number.isFinite(r) ? (l < r ? 1 : 0) : Number.NaN;
            };
          case "<=":
            return (values) => {
              const l = left(values);
              const r = right(values);
              return Number.isFinite(l) && Number.isFinite(r) ? (l <= r ? 1 : 0) : Number.NaN;
            };
          case ">":
            return (values) => {
              const l = left(values);
              const r = right(values);
              return Number.isFinite(l) && Number.isFinite(r) ? (l > r ? 1 : 0) : Number.NaN;
            };
          case ">=":
            return (values) => {
              const l = left(values);
              const r = right(values);
              return Number.isFinite(l) && Number.isFinite(r) ? (l >= r ? 1 : 0) : Number.NaN;
            };
          case "==":
            return (values) => {
              const l = left(values);
              const r = right(values);
              return Number.isFinite(l) && Number.isFinite(r) ? (l === r ? 1 : 0) : Number.NaN;
            };
          case "!=":
            return (values) => {
              const l = left(values);
              const r = right(values);
              return Number.isFinite(l) && Number.isFinite(r) ? (l !== r ? 1 : 0) : Number.NaN;
            };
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

        if ((node.name === "if" || node.name === "select") && node.args.length === 3) {
          const condNode = node.args[0];
          const thenNode = node.args[1];
          const elseNode = node.args[2];
          if (condNode === undefined || thenNode === undefined || elseNode === undefined) {
            throw new FastVizError("INTERNAL", "函数参数缺失");
          }
          const condFn = build(condNode);
          const thenFn = build(thenNode);
          const elseFn = build(elseNode);
          return (values) => (condFn(values) > 0 ? thenFn(values) : elseFn(values));
        }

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
        if (args.length === 3) {
          const arg0 = args[0];
          const arg1 = args[1];
          const arg2 = args[2];
          if (arg0 === undefined || arg1 === undefined || arg2 === undefined) {
            throw new FastVizError("INTERNAL", "函数参数缺失");
          }
          return (values) => fn(arg0(values), arg1(values), arg2(values));
        }
        return (values) => fn(...args.map((arg) => arg(values)));
      }
    }
  };

  return build(folded);
}
