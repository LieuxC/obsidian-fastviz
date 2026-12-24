import { FastVizError } from "../errors";
import type { Node } from "./ast";
import { compile, foldConstants, type Evaluator } from "./compile";
export { foldConstants };
import { tokenize } from "./lexer";
import { Parser } from "./parser";
import { validate } from "./validate";

const MAX_SOURCE_LENGTH = 500;
const MAX_NODES = 300;
const MAX_DEPTH = 40;

export interface CompiledExpression {
  source: string;
  variables: string[];
  evaluate: Evaluator;
}

function parse(source: string, variables: string[]): Node {
  if (source.length > MAX_SOURCE_LENGTH) {
    throw new FastVizError("EXPR_TOO_LONG", `表达式长度不能超过 ${MAX_SOURCE_LENGTH} 个字符`);
  }
  const ast = new Parser(tokenize(source), { variables }).parse();
  validate(ast, { variables, maxNodes: MAX_NODES, maxDepth: MAX_DEPTH });
  return ast;
}

export function compileExpression(source: string, variables: string[]): CompiledExpression {
  const allowedVariables = [...variables];
  const ast = parse(source, allowedVariables);
  return {
    source,
    variables: allowedVariables,
    evaluate: compile(ast, allowedVariables),
  };
}

export {
  buildPlot2DFormulaModel,
  buildPlot3DFormulaModel,
  equationToLatex,
  exprToLatex,
  formatRangeBoundLatex,
  formatRangeBoundText,
  formatRangeLatex,
  formatRangeText,
  type FormulaEntry,
  type FormulaPopoverModel,
} from "./toLatex";

/** 求值仅含常量的表达式，用于范围值如 `-pi`、`2*pi`。 */
export function evaluateConstant(source: string): number {
  const result = compileExpression(source, []).evaluate(new Float64Array(0));
  if (!Number.isFinite(result)) {
    throw new FastVizError("CONFIG_INVALID", `常量表达式“${source}”的结果必须是有限数`);
  }
  return result;
}
