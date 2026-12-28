// 插件截断用的上限不能大于协议的界面上限: 字符串截到 N 要 ≤ MAX_VIEW_TEXT, 数组截到 N 或一页取 N 条要 ≤ MAX_VIEW_LIST
import { relative } from "node:path";
import ts from "typescript";
import { type Findings, REPO } from "./core.ts";
import { viewFlow } from "./flow.ts";

export type Caps = { text: number; list: number };
type Kind = keyof Caps;
const CAP_NAME: Record<Kind, string> = { text: "MAX_VIEW_TEXT", list: "MAX_VIEW_LIST" };
// 拼进请求地址的一页条数: 取回来的条目原样进列表
const PAGE_PARAM = /[?&](?:limit|per_page|page_size|count)=$/;
const CMP = new Set([ts.SyntaxKind.GreaterThanToken, ts.SyntaxKind.GreaterThanEqualsToken, ts.SyntaxKind.LessThanToken, ts.SyntaxKind.LessThanEqualsToken]);

export function checkLimits(out: Findings, prog: ts.Program, pluginOf: (file: string) => string | undefined, caps: Caps) {
  const ck = prog.getTypeChecker();
  const toView = viewFlow(prog, (f) => !!pluginOf(f) || f.startsWith("protocol/src/"));
  const rel = (n: ts.Node) => relative(REPO, n.getSourceFile().fileName);
  const at = (n: ts.Node) => `${rel(n)}:${n.getSourceFile().getLineAndCharacterOfPosition(n.getStart()).line + 1}`;

  const decl = (e: ts.Expression) => {
    let s = ck.getSymbolAtLocation(e);
    if (s && s.flags & ts.SymbolFlags.Alias) s = ck.getAliasedSymbol(s);
    const d = s?.valueDeclaration;
    return d && ts.isVariableDeclaration(d) && d.initializer && ts.getCombinedNodeFlags(d) & ts.NodeFlags.Const ? d : undefined;
  };
  // 静态能算出的数: 字面量, const 常量, 加减乘
  const num = (e: ts.Expression, depth = 0): number | undefined => {
    if (depth > 6) return;
    while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e)) e = e.expression;
    if (ts.isNumericLiteral(e)) return Number(e.text);
    if (ts.isBinaryExpression(e)) {
      const [a, b] = [num(e.left, depth + 1), num(e.right, depth + 1)];
      if (a === undefined || b === undefined) return;
      const k = e.operatorToken.kind;
      return k === ts.SyntaxKind.AsteriskToken ? a * b : k === ts.SyntaxKind.PlusToken ? a + b : k === ts.SyntaxKind.MinusToken ? a - b : undefined;
    }
    if (ts.isIdentifier(e) || ts.isPropertyAccessExpression(e)) {
      const d = decl(e);
      return d ? num(d.initializer!, depth + 1) : undefined;
    }
  };
  // [...s].slice(0, N).join("") 是按字截文本
  const joined = (call: ts.Node) => ts.isPropertyAccessExpression(call.parent) && call.parent.name.text === "join";
  const kindOf = (recv: ts.Expression): Kind | undefined => {
    const t = ck.getTypeAtLocation(recv);
    if (t.flags & ts.TypeFlags.StringLike) return "text";
    if (ck.isArrayType(t) || ck.isTupleType(t)) return "list";
  };
  // PATHS_MAX - 1 记在 PATHS_MAX 名下
  const named = (e: ts.Expression): ts.VariableDeclaration | undefined => {
    if (ts.isIdentifier(e) || ts.isPropertyAccessExpression(e)) return decl(e);
    let hit: ts.VariableDeclaration | undefined;
    e.forEachChild((c) => void (hit ??= ts.isExpression(c) ? named(c) : undefined));
    return hit;
  };
  const over = (bound: ts.Expression, kind: Kind) => (num(bound) ?? 0) > caps[kind];
  const seen = new Set<string>();
  const report = (plugin: string, bound: ts.Expression, kind: Kind, use: ts.Node) => {
    const v = num(bound);
    if (v === undefined || v <= caps[kind]) return;
    const d = named(bound);
    const name = d && ts.isIdentifier(d.name) ? d.name.text : String(v);
    const subject = d ? `${name}@${rel(d)}` : `${v}@${rel(use)}`;
    if (seen.has(subject + kind)) return;
    seen.add(subject + kind);
    const what = kind === "text" ? "把文本截到" : "把列表截到 / 一页取";
    out.add({ plugin, edge: "limit→protocol", level: "error", where: d ? at(d) : at(use), subject, detail: `${name} = ${v} 用来${what} ${v} (${at(use)}), 大于协议 ${CAP_NAME[kind]} = ${caps[kind]}, 数据一长界面就不合法` });
  };

  for (const sf of prog.getSourceFiles()) {
    const plugin = pluginOf(relative(REPO, sf.fileName));
    if (!plugin) continue;
    const walk = (n: ts.Node): void => {
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === "slice" && n.arguments.length === 2 && num(n.arguments[0]!) === 0) {
        const k = kindOf(n.expression.expression);
        const kind = joined(n) ? "text" : k;
        if (kind && over(n.arguments[1]!, kind) && toView(n)) report(plugin, n.arguments[1]!, kind, n);
      }
      if (ts.isBinaryExpression(n) && CMP.has(n.operatorToken.kind)) {
        for (const [side, other] of [[n.left, n.right], [n.right, n.left]] as const) {
          if (!ts.isPropertyAccessExpression(side) || side.name.text !== "length") continue;
          const k = kindOf(side.expression);
          if (k && over(other, k) && toView(side.expression)) report(plugin, other, k, n);
        }
      }
      if (ts.isTemplateExpression(n)) {
        let before = n.head.text;
        for (const span of n.templateSpans) {
          if (PAGE_PARAM.test(before)) report(plugin, span.expression, "list", n);
          before = span.literal.text;
        }
      }
      ts.forEachChild(n, walk);
    };
    walk(sf);
  }
}
