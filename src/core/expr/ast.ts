export type BinaryOp =
  | "+"
  | "-"
  | "*"
  | "/"
  | "^"
  | "<"
  | "<="
  | ">"
  | ">="
  | "=="
  | "!=";

export type Node =
  | { type: "num"; value: number }
  | { type: "var"; name: string; pos: number }
  | { type: "unary"; op: "-" | "+"; arg: Node }
  | { type: "binary"; op: BinaryOp; left: Node; right: Node }
  | { type: "call"; name: string; args: Node[]; pos: number };
