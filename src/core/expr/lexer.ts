import { FastVizError } from "../errors";
import type { Token, TokenKind } from "./tokens";

const isDigit = (char: string | undefined): boolean => char !== undefined && char >= "0" && char <= "9";
const isIdentifierStart = (char: string | undefined): boolean =>
  char !== undefined && ((char >= "a" && char <= "z") || (char >= "A" && char <= "Z") || char === "_");
const isIdentifierPart = (char: string | undefined): boolean => isIdentifierStart(char) || isDigit(char);

function syntaxError(message: string, pos: number): FastVizError {
  return new FastVizError("EXPR_SYNTAX", message, { column: pos + 1 });
}

export function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let pos = 0;

  while (pos < source.length) {
    const char = source[pos];
    if (char === undefined) break;
    if (/\s/.test(char)) {
      pos += 1;
      continue;
    }

    if (isDigit(char) || (char === "." && isDigit(source[pos + 1]))) {
      const start = pos;
      if (char === ".") {
        pos += 1;
        while (isDigit(source[pos])) pos += 1;
      } else {
        while (isDigit(source[pos])) pos += 1;
        if (source[pos] === "." && isDigit(source[pos + 1])) {
          pos += 1;
          while (isDigit(source[pos])) pos += 1;
        }
      }

      const exponent = source[pos];
      if (exponent === "e" || exponent === "E") {
        let exponentEnd = pos + 1;
        if (source[exponentEnd] === "+" || source[exponentEnd] === "-") exponentEnd += 1;
        if (isDigit(source[exponentEnd])) {
          pos = exponentEnd + 1;
          while (isDigit(source[pos])) pos += 1;
        }
      }

      const text = source.slice(start, pos);
      tokens.push({ kind: "NUMBER", text, pos: start, value: Number(text) });
      continue;
    }

    if (isIdentifierStart(char)) {
      const start = pos;
      pos += 1;
      while (isIdentifierPart(source[pos])) pos += 1;
      tokens.push({ kind: "IDENT", text: source.slice(start, pos), pos: start });
      continue;
    }

    const kinds: Partial<Record<string, TokenKind>> = {
      "+": "PLUS",
      "-": "MINUS",
      "*": "STAR",
      "/": "SLASH",
      "^": "CARET",
      "(": "LPAREN",
      ")": "RPAREN",
      ",": "COMMA",
    };
    const kind = kinds[char];
    if (kind !== undefined) {
      tokens.push({ kind, text: char, pos });
      pos += 1;
      continue;
    }

    throw syntaxError(`非法字符“${char}”`, pos);
  }

  tokens.push({ kind: "EOF", text: "", pos: source.length });
  return tokens;
}
