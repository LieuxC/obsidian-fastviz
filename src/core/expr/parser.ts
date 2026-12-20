import { FastVizError } from "../errors";
import type { BinaryOp, Node } from "./ast";
import { FUNCTIONS } from "./functions";
import type { Token, TokenKind } from "./tokens";

function isComparisonToken(kind: TokenKind): boolean {
  return kind === "LT" || kind === "LTE" || kind === "GT" || kind === "GTE" || kind === "EQ" || kind === "NEQ";
}

export interface ParserOptions {
  variables?: readonly string[];
}

const PREFIX_BINDING_POWER = 25;
const MAX_PARSE_NESTING = 40;

function syntaxError(message: string, token: Token, hint?: string): FastVizError {
  return new FastVizError("EXPR_SYNTAX", message, { column: token.pos + 1, hint });
}

export class Parser {
  private index = 0;
  private lastTokenKind: TokenKind | undefined;
  private lastIdentImplicitMul = false;
  private nesting = 0;
  private readonly declaredVariables: ReadonlySet<string>;

  constructor(private readonly tokens: Token[], options: ParserOptions = {}) {
    this.declaredVariables = new Set(options.variables ?? []);
  }

  parse(): Node {
    const expression = this.parseExpression(0);
    const rest = this.current();
    if (rest.kind !== "EOF") this.throwUnexpected(rest);
    return expression;
  }

  private current(): Token {
    return this.tokens[this.index] ?? { kind: "EOF", text: "", pos: 0 };
  }

  private consume(): Token {
    const token = this.current();
    if (token.kind !== "EOF") this.index += 1;
    this.lastTokenKind = token.kind;
    this.lastIdentImplicitMul = token.kind === "IDENT"
      && this.declaredVariables.has(token.text)
      && !Object.hasOwn(FUNCTIONS, token.text);
    return token;
  }

  private parseExpression(minBindingPower: number): Node {
    let left = this.parsePrefix();

    while (true) {
      const token = this.current();
      const implicit = this.isImplicitMultiplication(token);
      const bindingPower = implicit ? 20 : this.infixBindingPower(token.kind);
      if (bindingPower === undefined || bindingPower < minBindingPower) break;

      if (implicit) {
        const right = this.parseExpression(21);
        left = { type: "binary", op: "*", left, right };
        continue;
      }

      this.consume();
      const rightBindingPower = token.kind === "CARET" ? 30 : bindingPower + 1;
      const right = this.parseExpression(rightBindingPower);
      left = {
        type: "binary",
        op: this.binaryOperator(token.kind),
        left,
        right,
      };
      if (isComparisonToken(token.kind) && isComparisonToken(this.current().kind)) {
        throw syntaxError("不支持链式比较运算符，请使用括号或嵌套 if()", this.current());
      }
    }

    return left;
  }

  private parsePrefix(): Node {
    const token = this.current();
    if (token.kind === "PLUS" || token.kind === "MINUS") {
      this.consume();
      return {
        type: "unary",
        op: token.kind === "PLUS" ? "+" : "-",
        arg: this.parseExpression(PREFIX_BINDING_POWER),
      };
    }

    if (token.kind === "NUMBER") {
      this.consume();
      return { type: "num", value: token.value ?? Number(token.text) };
    }

    if (token.kind === "IDENT") {
      this.consume();
      if (this.current().kind !== "LPAREN") return { type: "var", name: token.text, pos: token.pos };
      if (this.declaredVariables.has(token.text) && !Object.hasOwn(FUNCTIONS, token.text)) {
        return { type: "var", name: token.text, pos: token.pos };
      }
      this.enterNesting(token);
      try {
        this.consume();
        const args: Node[] = [];
        if (this.current().kind !== "RPAREN") {
          args.push(this.parseExpression(0));
          while (this.current().kind === "COMMA") {
            this.consume();
            args.push(this.parseExpression(0));
          }
        }
        const closing = this.current();
        if (closing.kind !== "RPAREN") {
          throw syntaxError("函数参数列表缺少右括号", closing);
        }
        this.consume();
        return { type: "call", name: token.text, args, pos: token.pos };
      } finally {
        this.nesting -= 1;
      }
    }

    if (token.kind === "LPAREN") {
      this.enterNesting(token);
      try {
        this.consume();
        const expression = this.parseExpression(0);
        const closing = this.current();
        if (closing.kind !== "RPAREN") throw syntaxError("缺少右括号“)”", closing);
        this.consume();
        return expression;
      } finally {
        this.nesting -= 1;
      }
    }

    this.throwUnexpected(token);
  }

  private enterNesting(token: Token): void {
    this.nesting += 1;
    if (this.nesting > MAX_PARSE_NESTING) {
      this.nesting -= 1;
      throw new FastVizError("EXPR_TOO_COMPLEX", "表达式嵌套层数超过上限", { column: token.pos + 1 });
    }
  }

  private isImplicitMultiplication(token: Token): boolean {
    if (this.lastTokenKind === "NUMBER") return token.kind === "IDENT" || token.kind === "LPAREN";
    if (this.lastTokenKind === "RPAREN") {
      return token.kind === "LPAREN" || token.kind === "IDENT" || token.kind === "NUMBER";
    }
    if (this.lastTokenKind === "IDENT" && token.kind === "LPAREN") {
      return this.lastIdentImplicitMul;
    }
    return false;
  }

  private infixBindingPower(kind: TokenKind): number | undefined {
    switch (kind) {
      case "LT":
      case "LTE":
      case "GT":
      case "GTE":
      case "EQ":
      case "NEQ":
        return 5;
      case "PLUS":
      case "MINUS":
        return 10;
      case "STAR":
      case "SLASH":
        return 20;
      case "CARET":
        return 31;
      default:
        return undefined;
    }
  }

  private binaryOperator(kind: TokenKind): BinaryOp {
    switch (kind) {
      case "PLUS":
        return "+";
      case "MINUS":
        return "-";
      case "STAR":
        return "*";
      case "SLASH":
        return "/";
      case "CARET":
        return "^";
      case "LT":
        return "<";
      case "LTE":
        return "<=";
      case "GT":
        return ">";
      case "GTE":
        return ">=";
      case "EQ":
        return "==";
      case "NEQ":
        return "!=";
      default:
        throw new FastVizError("INTERNAL", "未知运算符");
    }
  }

  private throwUnexpected(token: Token): never {
    const hint = token.kind === "IDENT" && this.lastTokenKind === "IDENT"
      ? "请使用 * 表示乘法。"
      : undefined;
    const message = token.kind === "EOF" ? "表达式不完整" : `此处不能使用“${token.text}”`;
    throw syntaxError(message, token, hint);
  }
}
