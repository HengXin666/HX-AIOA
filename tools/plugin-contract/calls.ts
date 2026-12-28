// 界面按钮发出的 call 与 act() 认的 call: 用 TS checker 走 server/src, 常量, as const 表, 帮手函数 (ui.action, 本地包装, 默认参数) 都解成字面量
import { dirname, join, relative } from "node:path";
import ts from "typescript";
import { REPO, type Src } from "./core.ts";

export type Site = { value: string; prefix?: boolean; file: string; line: number; owners: string[]; declared?: true };
export type Dyn = { file: string; line: number; text: string };
// 一个声明了 calls 的界面: branches 是它的 act (连同 act 调到的函数) 里按 call 分的支
export type ViewCalls = { file: string; line: number; owners: string[]; calls: Site[]; branches: Site[] };
export type CallFacts = { emitted: Site[]; handled: Site[]; dynEmit: Dyn[]; dynHandle: Dyn[]; views: ViewCalls[] };

const CFG = join(REPO, "server", "tsconfig.json");
const SRC = join(REPO, "server", "src");
const CALL = "call";
const CALLS = "calls";
const sfCache = new Map<string, ts.SourceFile>();
let last: ts.Program | undefined;

// 同一份源码文件对象跨次复用, 自测的改坏副本只换被改的那个文件
export function program(src: Src): ts.Program {
  const cfg = ts.readConfigFile(CFG, ts.sys.readFile);
  const parsed = ts.parseJsonConfigFileContent(cfg.config, ts.sys, dirname(CFG));
  const options = { ...parsed.options, noEmit: true };
  const host = ts.createCompilerHost(options, true);
  const over = (f: string) => src.overrides.get(relative(REPO, f));
  const baseGet = host.getSourceFile.bind(host);
  host.readFile = (f) => over(f) ?? ts.sys.readFile(f);
  host.getSourceFile = (f, lang, onErr) => {
    const text = over(f);
    if (text !== undefined) return ts.createSourceFile(f, text, lang, true);
    return sfCache.get(f) ?? sfCache.set(f, baseGet(f, lang, onErr)!).get(f);
  };
  last = ts.createProgram({ rootNames: parsed.fileNames, options, host, oldProgram: last });
  return last;
}

export function scanCalls(prog: ts.Program, pluginOf: (file: string) => string | undefined): CallFacts {
  const ck = prog.getTypeChecker();
  const files = prog.getSourceFiles().filter((f) => f.fileName.startsWith(SRC) || f.fileName.includes("/protocol/src/"));
  const rel = (f: string) => relative(REPO, f);
  const pos = (n: ts.Node) => ({ file: rel(n.getSourceFile().fileName), line: n.getSourceFile().getLineAndCharacterOfPosition(n.getStart()).line + 1 });
  const visitAll = (f: (n: ts.Node) => void) => {
    for (const sf of files) {
      const walk = (n: ts.Node): void => (f(n), ts.forEachChild(n, walk));
      walk(sf);
    }
  };

  // 函数节点 → 调它的调用表达式, 用来把 call 形参追回到调用方写的字面量
  const callers = new Map<ts.Node, ts.CallExpression[]>();
  const fnOf = (callee: ts.Expression): ts.Node | undefined => {
    let s = ck.getSymbolAtLocation(callee);
    if (s && s.flags & ts.SymbolFlags.Alias) s = ck.getAliasedSymbol(s);
    const d = s?.valueDeclaration ?? s?.declarations?.[0];
    if (!d) return;
    if (ts.isFunctionDeclaration(d) || ts.isMethodDeclaration(d) || ts.isArrowFunction(d) || ts.isFunctionExpression(d)) return d;
    if ((ts.isVariableDeclaration(d) || ts.isPropertyAssignment(d)) && d.initializer && (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer))) return d.initializer;
  };
  visitAll((n) => {
    if (!ts.isCallExpression(n)) return;
    const fn = fnOf(n.expression);
    if (fn) (callers.get(fn) ?? callers.set(fn, []).get(fn)!).push(n);
  });

  type Lit = { value: string; prefix?: boolean; site: ts.Node };
  function lits(e: ts.Expression, site: ts.Node, depth = 0, dyn?: Dyn[]): Lit[] {
    if (depth > 6) return [];
    while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e)) e = e.expression;
    if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return [{ value: e.text, site }];
    if (ts.isConditionalExpression(e)) return [...lits(e.whenTrue, site, depth + 1, dyn), ...lits(e.whenFalse, site, depth + 1, dyn)];
    if (ts.isBinaryExpression(e) && (e.operatorToken.kind === ts.SyntaxKind.BarBarToken || e.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken)) return [...lits(e.left, site, depth + 1, dyn), ...lits(e.right, site, depth + 1, dyn)];
    const t = ck.getTypeAtLocation(e);
    const parts = t.isUnion() ? t.types : [t];
    if (parts.every((p) => p.isStringLiteral())) return parts.map((p) => ({ value: (p as ts.StringLiteralType).value, site }));
    if (ts.isTemplateExpression(e)) {
      const head = e.head.text;
      const first = e.templateSpans[0];
      const pre = first ? lits(first.expression, site, depth + 1) : [];
      const tail = first?.literal.text ?? "";
      if (pre.length && e.templateSpans.length === 1 && pre.every((p) => !p.prefix)) return pre.map((p) => (tail ? { value: head + p.value + tail, site } : { value: head + p.value, prefix: true, site }));
      const known = head + (pre.length === 1 ? pre[0]!.value : "");
      if (known) return [{ value: known, prefix: true, site }];
    }
    let s = ts.isShorthandPropertyAssignment(e.parent) && e.parent.name === e ? ck.getShorthandAssignmentValueSymbol(e.parent) : ck.getSymbolAtLocation(e);
    if (s && s.flags & ts.SymbolFlags.Alias) s = ck.getAliasedSymbol(s);
    const d = s?.valueDeclaration;
    if (d && ts.isParameter(d) && ts.isIdentifier(d.name)) {
      const fn = d.parent;
      const i = fn.parameters.indexOf(d);
      const out: Lit[] = [];
      let missing = false;
      for (const c of callers.get(fn) ?? []) {
        const a = c.arguments[i];
        if (a) out.push(...lits(a, a, depth + 1, dyn));
        else missing = true;
      }
      if ((missing || !(callers.get(fn) ?? []).length) && d.initializer) out.push(...lits(d.initializer, d.initializer, depth + 1, dyn));
      if (out.length) return out;
    }
    if (d && (ts.isVariableDeclaration(d) || ts.isPropertyAssignment(d)) && d.initializer) {
      const r = lits(d.initializer, site, depth + 1);
      if (r.length) return r;
    }
    dyn?.push({ ...pos(site), text: e.getText().slice(0, 80) });
    return [];
  }

  // 节点的代码替哪些插件跑: 自己文件属于插件就是它, 否则看 (传递地) 谁调了外层函数
  const ownMemo = new Map<ts.Node, string[]>();
  function owners(n: ts.Node, depth = 0): string[] {
    const own = pluginOf(rel(n.getSourceFile().fileName));
    if (own) return [own];
    if (depth > 8) return [];
    let fn: ts.Node | undefined = n.parent;
    while (fn && !(ts.isFunctionLike(fn) && callers.has(fn))) fn = fn.parent;
    if (!fn) return [];
    if (ownMemo.has(fn)) return ownMemo.get(fn)!;
    ownMemo.set(fn, []);
    const set = new Set<string>();
    for (const c of callers.get(fn)!) for (const o of owners(c, depth + 1)) set.add(o);
    ownMemo.set(fn, [...set]);
    return [...set];
  }
  const propName = (p: ts.ObjectLiteralElementLike) => (p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) ? p.name.text : undefined);
  const hasMenu = (o: ts.Node) => ts.isObjectLiteralExpression(o) && o.properties.some((p) => propName(p) === "menu");
  // ui.action(X, ...) 带 opt.menu, 或被展开进 { ...ui.action(X), menu }: 点它只开菜单, X 不会发出
  const menuOnly = (site: ts.Node): boolean => {
    const c = site.parent;
    if (!c || !ts.isCallExpression(c)) return false;
    if (c.arguments[2] && hasMenu(c.arguments[2])) return true;
    return !!c.parent && ts.isSpreadAssignment(c.parent) && hasMenu(c.parent.parent);
  };
  const toSite = (l: Lit): Site => {
    const s: Site = { value: l.value, ...(l.prefix ? { prefix: true } : {}), ...pos(l.site), owners: owners(l.site) };
    nodeOf.set(s, l.site);
    return s;
  };
  const isCallId = (e: ts.Expression) => ts.isIdentifier(e) && e.text === CALL;
  const facts: CallFacts = { emitted: [], handled: [], dynEmit: [], dynHandle: [], views: [] };
  const nodeOf = new Map<Site, ts.Node>();
  const defs: { lit: ts.ObjectLiteralExpression; calls: Site[] }[] = [];
  const { emitted, handled, dynEmit, dynHandle } = facts;
  const handle = (e: ts.Expression, prefix = false) => {
    for (const l of lits(e, e, 0, dynHandle)) handled.push(Object.assign(toSite(l), prefix ? { prefix } : {}));
  };

  visitAll((n) => {
    if (ts.isObjectLiteralExpression(n)) {
      const names = n.properties.map(propName);
      if (names.includes("render") && names.includes(CALLS)) defs.push({ lit: n, calls: declared(n.properties[names.indexOf(CALLS)]!) });
      if (!names.includes(CALL) || !names.includes("label") || names.includes("menu")) return;
      const p = n.properties[names.indexOf(CALL)]!;
      const init = ts.isPropertyAssignment(p) ? p.initializer : ts.isShorthandPropertyAssignment(p) ? p.name : undefined;
      if (init) for (const l of lits(init, init, 0, dynEmit)) if (!menuOnly(l.site)) emitted.push(toSite(l));
      return;
    }
    if (ts.isBinaryExpression(n)) {
      const k = n.operatorToken.kind;
      if (k === ts.SyntaxKind.EqualsEqualsEqualsToken || k === ts.SyntaxKind.ExclamationEqualsEqualsToken) {
        const other = isCallId(n.left) ? n.right : isCallId(n.right) ? n.left : undefined;
        if (other) handle(other);
      }
      if (k === ts.SyntaxKind.InKeyword && isCallId(n.left)) keysOf(n.right);
      return;
    }
    if (ts.isSwitchStatement(n) && isCallId(n.expression)) {
      for (const c of n.caseBlock.clauses) if (ts.isCaseClause(c)) handle(c.expression);
      return;
    }
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
      const m = n.expression.name.text;
      if (m === "startsWith" && isCallId(n.expression.expression) && n.arguments[0]) handle(n.arguments[0], true);
      if ((m === "includes" || m === "has" || m === "get") && n.arguments[0] && isCallId(n.arguments[0])) elemsOf(n.expression.expression);
      return;
    }
    if (ts.isElementAccessExpression(n) && isCallId(n.argumentExpression)) keysOf(n.expression);
  });

  // ViewDef.calls: 宿主只放行这里列的动作, "前缀*" 认一族; 数组字面量逐项解, 展开与 Object.values 追到常量表
  function declared(p: ts.ObjectLiteralElementLike): Site[] {
    if (!ts.isPropertyAssignment(p)) return [];
    const got = elemLits(p.initializer, 0);
    if (!got.length) dynHandle.push({ ...pos(p), text: `calls: ${p.initializer.getText().slice(0, 60)}` });
    const sites = got.map((v): Site => ({ ...(v.endsWith("*") ? { value: v.slice(0, -1), prefix: true } : { value: v }), ...pos(p), owners: owners(p), declared: true }));
    handled.push(...sites);
    return sites;
  }
  function elemLits(e: ts.Expression, depth: number): string[] {
    if (depth > 4) return [];
    while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e)) e = e.expression;
    if (ts.isArrayLiteralExpression(e)) return e.elements.flatMap((el) => (ts.isSpreadElement(el) ? elemLits(el.expression, depth + 1) : lits(el, el).map((l) => l.value)));
    if (ts.isCallExpression(e) && e.expression.getText() === "Object.values" && e.arguments[0]) {
      return ck.getTypeAtLocation(e.arguments[0]).getProperties().flatMap((sym) => {
        const t = ck.getTypeOfSymbolAtLocation(sym, e);
        return (t.isUnion() ? t.types : [t]).filter((x) => x.isStringLiteral()).map((x) => (x as ts.StringLiteralType).value);
      });
    }
    const el = ck.getIndexTypeOfType(ck.getTypeAtLocation(e), ts.IndexKind.Number);
    const strs = (el ? (el.isUnion() ? el.types : [el]) : []).filter((t) => t.isStringLiteral()) as ts.StringLiteralType[];
    if (strs.length) return strs.map((t) => t.value);
    const d = ck.getSymbolAtLocation(e)?.valueDeclaration;
    return d && ts.isVariableDeclaration(d) && d.initializer ? elemLits(d.initializer, depth + 1) : [];
  }
  function keysOf(e: ts.Expression) {
    const props = ck.getTypeAtLocation(e).getProperties();
    if (!props.length) return void dynHandle.push({ ...pos(e), text: `[call] on ${e.getText().slice(0, 60)}` });
    for (const p of props) nodeOf.set(handled[handled.push({ value: p.name, ...pos(e), owners: owners(e) }) - 1]!, e);
  }
  // new Map([[K, v]]) / new Set([K]) / [K].map(...): 初始化式里第一个数组字面量写的键
  function initElems(e: ts.Expression): Site[] {
    const d = ck.getSymbolAtLocation(e)?.valueDeclaration;
    if (!d || !ts.isVariableDeclaration(d) || !d.initializer) return [];
    let arr: ts.ArrayLiteralExpression | undefined;
    const find = (n: ts.Node) => {
      if (arr) return;
      if (ts.isArrayLiteralExpression(n)) arr = n;
      else ts.forEachChild(n, find);
    };
    find(d.initializer);
    const out: Site[] = [];
    for (const el of arr?.elements ?? []) {
      const k = ts.isArrayLiteralExpression(el) ? el.elements[0] : el;
      if (k && !ts.isSpreadElement(k)) for (const l of lits(k, e)) out.push(toSite(l));
    }
    return out;
  }
  function elemsOf(e: ts.Expression) {
    const t = ck.getTypeAtLocation(e);
    const el = ck.getIndexTypeOfType(t, ts.IndexKind.Number);
    const parts = ck.isTupleType(t) ? ck.getTypeArguments(t as ts.TypeReference) : el ? (el.isUnion() ? el.types : [el]) : [];
    let strs = parts.filter((p) => p.isStringLiteral()) as ts.StringLiteralType[];
    if (!strs.length) {
      const ty = (t as ts.TypeReference).typeArguments?.[0];
      strs = (ty ? (ty.isUnion() ? ty.types : [ty]) : []).filter((p) => p.isStringLiteral()) as ts.StringLiteralType[];
    }
    if (strs.length) return void strs.forEach((p) => nodeOf.set(handled[handled.push({ value: p.value, ...pos(e), owners: owners(e) }) - 1]!, e));
    const fromInit = initElems(e);
    if (fromInit.length) return void handled.push(...fromInit);
    dynHandle.push({ ...pos(e), text: `includes/has/get(call) on ${e.getText().slice(0, 60)}` });
  }
  // act 连同它 (传递地) 调到的仓库内函数; 分支节点落在其中任一个里就算这个界面的
  const reach = (root: ts.Node): Set<ts.Node> => {
    const set = new Set<ts.Node>([root]);
    const walk = (n: ts.Node): void => {
      if (ts.isCallExpression(n) || ts.isIdentifier(n)) {
        const fn = fnOf(ts.isCallExpression(n) ? n.expression : n);
        if (fn && !set.has(fn) && !fn.getSourceFile().isDeclarationFile) {
          set.add(fn);
          walk(fn);
        }
      }
      ts.forEachChild(n, walk);
    };
    walk(root);
    return set;
  };
  const branches = handled.filter((h) => !h.declared && nodeOf.has(h));
  for (const { lit, calls } of defs) {
    const act = lit.properties.find((p) => propName(p) === "act");
    if (!act || !ts.isPropertyAssignment(act) || !calls.length) continue;
    const set = reach(act.initializer);
    const inside = (n: ts.Node | undefined): boolean => !!n && (set.has(n) || inside(n.parent));
    facts.views.push({ ...pos(lit), owners: owners(lit), calls, branches: branches.filter((b) => inside(nodeOf.get(b))) });
  }
  return facts;
}
