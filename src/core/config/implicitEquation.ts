import { FastVizError } from "../errors";

export interface ParsedImplicitEquation {
  compileExpr: string;
  displayExpr: string;
  iso: number | undefined;
  /** 0-based index of the top-level `=` within `displayExpr`, if present. */
  eqOffset?: number;
}

export interface ImplicitEquationOptions {
  allowComparisons?: boolean;
}

/**
 * Shared pure scanner for 2D/3D implicit equations (`F = c` or `F` with `iso`).
 * Tracks parenthesis nesting and multi-character operator boundaries so 2D config,
 * 3D config, and the 3D sampling Worker interpret implicit equations identically.
 */
export function parseImplicitEquation(
  rawExpr: string,
  iso: number | undefined,
  prefix: string,
  options: ImplicitEquationOptions = {},
): ParsedImplicitEquation {
  const trimmed = rawExpr.trim();
  if (trimmed.length === 0) {
    throw new FastVizError("CONFIG_INVALID", `${prefix} 表达式不能为空。`, { field: prefix });
  }

  const allowComparisons = options.allowComparisons !== false;
  let depth = 0;
  let firstOpenParenPos = -1;
  let topLevelEqIndex = -1;
  let topLevelComparison: { op: string; pos: number } | null = null;

  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    const next = trimmed[i + 1];

    if (ch === "(") {
      if (depth === 0) firstOpenParenPos = i;
      depth += 1;
      continue;
    }

    if (ch === ")") {
      if (depth === 0) {
        throw new FastVizError("EXPR_SYNTAX", `${prefix} 存在多余的右括号“)”。`, {
          column: i + 1,
          field: prefix,
        });
      }
      depth -= 1;
      continue;
    }

    // Multi-character comparison boundaries: ==, !=, <=, >=
    if (
      (ch === "=" && next === "=")
      || (ch === "!" && next === "=")
      || (ch === "<" && next === "=")
      || (ch === ">" && next === "=")
    ) {
      const op = `${ch}${next}`;
      if (!allowComparisons) {
        throw new FastVizError(
          "CONFIG_INVALID",
          `${prefix} 不支持比较运算符“${op}”，请写隐式等式 F = c 或仅写 F 并配合 iso。`,
          { column: i + 1, field: prefix },
        );
      }
      if (depth === 0 && topLevelComparison === null) {
        topLevelComparison = { op, pos: i };
      }
      i += 1;
      continue;
    }

    if (ch === "<" || ch === ">") {
      if (!allowComparisons) {
        throw new FastVizError(
          "CONFIG_INVALID",
          `${prefix} 不支持比较运算符“${ch}”，请写隐式等式 F = c 或仅写 F 并配合 iso。`,
          { column: i + 1, field: prefix },
        );
      }
      if (depth === 0 && topLevelComparison === null) {
        topLevelComparison = { op: ch, pos: i };
      }
      continue;
    }

    if (ch === "=") {
      if (depth > 0) {
        throw new FastVizError(
          "CONFIG_INVALID",
          `${prefix} 中的等号“=”只能出现在顶层，不能放在括号内部。`,
          { column: i + 1, field: prefix },
        );
      }
      if (topLevelEqIndex !== -1) {
        throw new FastVizError(
          "CONFIG_INVALID",
          `${prefix} 只能包含一个顶层等号“=”。`,
          { column: i + 1, field: prefix },
        );
      }
      topLevelEqIndex = i;
    }
  }

  if (depth > 0) {
    throw new FastVizError("EXPR_SYNTAX", `${prefix} 缺少右括号“)”。`, {
      column: firstOpenParenPos >= 0 ? firstOpenParenPos + 1 : trimmed.length + 1,
      field: prefix,
    });
  }

  if (topLevelEqIndex === -1 && topLevelComparison !== null) {
    throw new FastVizError(
      "CONFIG_INVALID",
      `${prefix} 顶层隐式方程请使用单个等号“=”（如 F = c），比较运算符“${topLevelComparison.op}”请放在括号或 if(...) 条件中。`,
      { column: topLevelComparison.pos + 1, field: prefix },
    );
  }

  if (topLevelEqIndex !== -1) {
    if (iso !== undefined && iso !== 0) {
      throw new FastVizError(
        "CONFIG_INVALID",
        `${prefix} 已使用“=”等式写法，请勿同时指定非零 iso。`,
        { field: `${prefix}.iso` },
      );
    }
    const lhs = trimmed.slice(0, topLevelEqIndex).trim();
    const rhs = trimmed.slice(topLevelEqIndex + 1).trim();
    if (lhs.length === 0 || rhs.length === 0) {
      throw new FastVizError(
        "CONFIG_INVALID",
        `${prefix} 等号两侧必须是非空表达式。`,
        { column: topLevelEqIndex + 1, field: prefix },
      );
    }
    return {
      compileExpr: `(${lhs}) - (${rhs})`,
      displayExpr: trimmed,
      iso: undefined,
      eqOffset: topLevelEqIndex,
    };
  }

  return {
    compileExpr: trimmed,
    displayExpr: trimmed,
    iso,
  };
}
