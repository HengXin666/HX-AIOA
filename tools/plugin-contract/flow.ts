// 一个值会不会进插件界面: 沿变量, 对象属性, 函数实参与返回值往下追, 碰到 ui.* 或界面节点类型就算进了
import { relative } from "node:path";
import ts from "typescript";
import { REPO } from "./core.ts";

const VIEW_FILE = /^(server\/src\/plugins\/sdk\/view\.ts|protocol\/src\/v1\/plugin-view[\w-]*\.ts)$/;
const CHAIN = new Set(["map", "filter", "join", "trim", "concat", "slice", "flat", "flatMap", "sort", "reverse", "toString", "replace", "replaceAll", "padEnd", "padStart"]);
const PUSH = new Set(["push", "unshift"]);
const DEPTH = 7;

export function viewFlow(prog: ts.Program, inScope: (file: string) => boolean) {
  const ck = prog.getTypeChecker();
  const rel = (n: ts.Node) => relative(REPO, n.getSourceFile().fileName);
  const declOf = (n: ts.Node) => {
    let s = ck.getSymbolAtLocation(n);
    if (s && s.flags & ts.SymbolFlags.Alias) s = ck.getAliasedSymbol(s);
    return s?.declarations?.[0];
  };
  // 声明 → 引用它的标识符; 只索引插件目录与协议, 界面都在这里拼
  const refs = new Map<ts.Node, ts.Identifier[]>();
  const calls = new Map<ts.Node, ts.CallExpression[]>();
  let indexed = false;
  const index = () => {
    indexed = true;
    for (const sf of prog.getSourceFiles()) {
      if (!inScope(relative(REPO, sf.fileName))) continue;
      const walk = (n: ts.Node): void => {
        if (ts.isIdentifier(n)) {
          const d = declOf(n);
          if (d && d.getSourceFile() && !d.getSourceFile().isDeclarationFile) (refs.get(d) ?? refs.set(d, []).get(d)!).push(n);
        }
        if (ts.isCallExpression(n)) {
          const fn = fnOf(n.expression);
          if (fn) (calls.get(fn) ?? calls.set(fn, []).get(fn)!).push(n);
        }
        ts.forEachChild(n, walk);
      };
      walk(sf);
    }
  };
  function fnOf(callee: ts.Expression): ts.SignatureDeclaration | undefined {
    const d = declOf(ts.isPropertyAccessExpression(callee) ? callee.name : callee);
    if (!d) return;
    if (ts.isFunctionDeclaration(d) || ts.isMethodDeclaration(d) || ts.isArrowFunction(d) || ts.isFunctionExpression(d)) return d;
    if ((ts.isVariableDeclaration(d) || ts.isPropertyAssignment(d)) && d.initializer && (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer))) return d.initializer;
  }
  const isViewType = (t: ts.Type | undefined): boolean => !!t && (t.isUnion() ? t.types : [t]).some((p) => (p.aliasSymbol ?? p.getSymbol())?.declarations?.some((d) => VIEW_FILE.test(rel(d))));
  const viewCallee = (callee: ts.Expression) => {
    const d = declOf(ts.isPropertyAccessExpression(callee) ? callee.name : callee);
    return !!d && VIEW_FILE.test(rel(d));
  };

  const seen = new Set<ts.Node>();
  const fromDecl = (d: ts.Node | undefined, depth: number): boolean => !!d && (refs.get(d) ?? []).some((r) => up(r, depth + 1));
  // n 这个表达式的值往上流到哪
  function up(n: ts.Node, depth: number): boolean {
    if (depth > DEPTH || seen.has(n)) return false;
    seen.add(n);
    const p = n.parent;
    if (!p) return false;
    if (ts.isParenthesizedExpression(p) || ts.isAsExpression(p) || ts.isNonNullExpression(p) || ts.isSatisfiesExpression(p) || ts.isAwaitExpression(p) || ts.isSpreadElement(p) || ts.isTemplateSpan(p) || ts.isTemplateExpression(p) || ts.isArrayLiteralExpression(p) || ts.isSpreadAssignment(p)) return up(p, depth);
    if (ts.isConditionalExpression(p)) return p.condition !== n && up(p, depth);
    if (ts.isBinaryExpression(p)) {
      const k = p.operatorToken.kind;
      if (k === ts.SyntaxKind.EqualsToken && p.right === n) return fromDecl(declOf(ts.isPropertyAccessExpression(p.left) ? p.left.name : p.left), depth);
      return (k === ts.SyntaxKind.PlusToken || k === ts.SyntaxKind.QuestionQuestionToken || k === ts.SyntaxKind.BarBarToken || k === ts.SyntaxKind.AmpersandAmpersandToken) && up(p, depth);
    }
    if (ts.isPropertyAccessExpression(p) && p.name === n) return up(p, depth);
    if (ts.isPropertyAccessExpression(p) && p.expression === n) {
      const m = p.name.text;
      if (CHAIN.has(m) && ts.isCallExpression(p.parent) && p.parent.expression === p) return up(p.parent, depth);
      if (PUSH.has(m) && ts.isCallExpression(p.parent)) return false;
      return up(p, depth);
    }
    if (ts.isElementAccessExpression(p) && p.expression === n) return up(p, depth);
    if (ts.isCallExpression(p) && p.arguments.includes(n as ts.Expression)) {
      if (viewCallee(p.expression)) return true;
      if (ts.isPropertyAccessExpression(p.expression) && PUSH.has(p.expression.name.text)) return fromDecl(declOf(p.expression.expression), depth);
      if (ts.isPropertyAccessExpression(p.expression) && CHAIN.has(p.expression.name.text)) return up(p, depth);
      const fn = fnOf(p.expression);
      const param = fn?.parameters[p.arguments.indexOf(n as ts.Expression)];
      return !!param && fromDecl(param, depth);
    }
    if (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) {
      const lit = p.parent;
      if (isViewType(ck.getContextualType(lit))) return true;
      const name = p.name.getText();
      const ct = ck.getContextualType(lit);
      const decls = (ct ? (ct.isUnion() ? ct.types : [ct]) : []).flatMap((t) => t.getProperty(name)?.declarations ?? []);
      return decls.some((d) => fromDecl(d, depth)) || up(lit, depth);
    }
    if (ts.isVariableDeclaration(p) && p.initializer === n) return fromDecl(p, depth);
    if (ts.isReturnStatement(p) || (ts.isArrowFunction(p) && p.body === n)) {
      let fn: ts.Node | undefined = p;
      while (fn && !ts.isFunctionLike(fn)) fn = fn.parent;
      if (fn && ts.isFunctionLike(fn) && isViewType(ck.getReturnTypeOfSignature(ck.getSignatureFromDeclaration(fn as ts.SignatureDeclaration)!))) return true;
      return (calls.get(fn!) ?? []).some((c) => up(c, depth + 1)) || (!!fn && ts.isArrowFunction(fn) && up(fn, depth + 1));
    }
    return false;
  }
  // 标识符看它的全部引用, 其余看这个表达式本身
  return (n: ts.Node) => {
    if (!indexed) index();
    seen.clear();
    return ts.isIdentifier(n) ? fromDecl(declOf(n), 0) : up(n, 0);
  };
}
