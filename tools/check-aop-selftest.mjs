// check-aop 的规则自测 (#578): node tools/check-aop.mjs --self-test 调用; 每种绕法一条, 先写用例看它失败再改规则
// 规则函数由 check-aop.mjs 传进来 (互相导入加顶层 await 会卡死)
export function selfTest({ DIRECT, compare, listed, rewrite, scan }) {
  const defs = Object.fromEntries([...new Set(Object.values(DIRECT))].map((d) => [d, ""]));
  const src = {
    "server/src/a.ts": 'import { AGENT_KINDS } from "@hx-aioa/protocol";\nconst k = AGENT_KINDS.local;',
    "server/src/a.test.ts": 'import { AGENT_KINDS } from "x";\nAGENT_KINDS.local; AGENT_KINDS.cloud;',
    "server/src/chat.ts": 'import { fires } from "./ctx/service";\nfires(rd, ev);',
    "server/src/route.ts": 'const R: RouteInfo = { action: "silent", channels: ["ws"], reason: "x" };',
    "client/web/src/ui/X.tsx": 'import { notifyOf } from "@hx-aioa/protocol";\nconst n = notifyOf(m);',
  };
  const tree = (extra = {}, drop = []) => {
    const all = { ...defs, ...src, ...extra };
    for (const f of drop) delete all[f];
    return { files: Object.keys(all), read: (f) => all[f] };
  };
  const t0 = tree();
  const base = { ...scan(t0.files, t0.read), registered: {} };
  // pr 默认等于 base (本 PR 没动棘轮); 第二个参数改本 PR 带的棘轮
  const check = (t, pr = base, b = base) => compare(b, pr, scan(t.files, t.read), new Set(t.files));
  const errs = (t, pr, b) => check(t, pr, b).errors;
  const fails = (t, word, pr) => errs(t, pr).some((e) => e.includes(word));
  const uses = (code) => scan(["server/src/z.ts"], () => code).calls;
  const raise = (to, 理由) => ({ ...base, raise: { fires: { "server/src/chat.ts": { to, 理由 } } } });
  const t2 = tree({ "server/src/chat.ts": 'import { fires } from "./ctx/service";\nfires(a); fires(b);' });
  const w = (t, pr = base) => rewrite(base, pr, scan(t.files, t.read), new Set(t.files));
  const tNew = tree({ "server/src/new-rule.ts": 'import { notifyOf } from "@hx-aioa/protocol";\nnotifyOf(m);' });
  const wNew = w(tNew);
  return [
    ["基线自己通过", errs(t0).length === 0],
    ["import 行不算引用", base.calls.AGENT_KINDS["server/src/a.ts"] === 1],
    ["测试文件不算直调", !("server/src/a.test.ts" in base.calls.AGENT_KINDS)],
    ["界面文件里的直调也数", base.calls.notifyOf["client/web/src/ui/X.tsx"] === 1],
    ["换名导入照数", uses('import { notifyOf as decide } from "@hx-aioa/protocol";\ndecide(m); decide(n);').notifyOf["server/src/z.ts"] === 2],
    ["命名空间导入照数", uses('import * as p from "@hx-aioa/protocol";\np.notifyOf(m);').notifyOf["server/src/z.ts"] === 1],
    ["注释与字符串里的名字不算", !("server/src/z.ts" in uses('import { fires } from "./ctx/service";\n// the trigger fires when mentioned\nconst s = "fires";').fires)],
    ["没导入的同名本地变量不算", !("server/src/z.ts" in uses("const fires = 1; fires + 1;").fires)],
    ["模板字符串 ${} 里的调用照数", uses('import { fires } from "./ctx/service";\nconst s = `a ${fires(x)} b ${"fires"}`;').fires["server/src/z.ts"] === 1],
    ["换名再导出算一次直调", uses('export { notifyOf as decide } from "@hx-aioa/protocol";').notifyOf["server/src/z.ts"] === 1],
    ["从命名空间解构换名照数", uses('import * as p from "@hx-aioa/protocol";\nconst { notifyOf: d } = p;\nd(m);').notifyOf["server/src/z.ts"] === 1],
    ["从动态导入解构照数", uses('const { fires } = await import("./ctx/service");\nfires(a);').fires["server/src/z.ts"] === 1],
    // #597: 下标与动态导入赋给变量这两种写法也是直调
    ["命名空间下标照数", uses('import * as P from "@hx-aioa/protocol";\nP["notifyOf"](m); P[\'notifyOf\'](n); P[`notifyOf`](k);').notifyOf["server/src/z.ts"] === 3],
    ["动态导入赋给的变量当命名空间", uses('const p = await import("@hx-aioa/protocol");\np.notifyOf(m); p["notifyOf"](n);').notifyOf["server/src/z.ts"] === 2],
    ["从动态导入的命名空间解构照数", uses('let p = await import("@hx-aioa/protocol");\nconst { notifyOf: d } = p;\nd(m);').notifyOf["server/src/z.ts"] === 1],
    ["命名空间可选链照数", uses('import * as P from "@hx-aioa/protocol";\nP?.notifyOf(m); P?.["notifyOf"](n); const x = a ?.5 : 1;').notifyOf["server/src/z.ts"] === 2],
    ["没导入的对象下标与字符串里的下标不算", !("server/src/z.ts" in uses('import * as P from "@hx-aioa/protocol";\no["notifyOf"](m); const s = \'P["notifyOf"]\'; P[k](m);').notifyOf)],
    ["解构别的对象不算", !("server/src/z.ts" in uses("const { fires } = cfg;\nfires(a);").fires)],
    ["对象属性同名不算", uses('import { fires } from "./ctx/service";\nfires(a); o.fires = 1;').fires["server/src/z.ts"] === 1],
    ["直调变多拦下", fails(t2, "直接用了 fires 2 次")],
    ["新文件直调拦下", fails(tree({ "server/src/b.ts": 'import { fires } from "./ctx/service";\nfires(rd, ev)' }), "直接用了 fires")],
    ["盘点里的默认实现都在名单 (ownerSees)", fails(tree({ "server/src/pipeline.ts": 'import { ownerSees } from "./room-access";\nownerSees(a)' }), "直接用了 ownerSees")],
    ["单引号与反引号的固定路由也拦", fails(tree({ "server/src/c.ts": "x({ action: 'silent' }); y({ action: `push` });" }), "写了固定路由 2 次")],
    ["块注释里的 import 不算导入", !("server/src/z.ts" in uses('/* import { fires } from "./ctx/service"; */\nfires(a);').fires)],
    ["字符串里的 /* 不吃掉后面的 import", uses('const a = "/*";\nimport { fires } from "./ctx/service";\nconst b = "*/";\nfires(x);').fires["server/src/z.ts"] === 1],
    ["字符串里的 /* 不吃掉后面的固定路由", fails(tree({ "server/src/c.ts": 'const a = "/*";\nx({ action: "push" });\nconst b = "*/";' }), "写了固定路由")],
    ["新固定路由拦下", fails(tree({ "server/src/c.ts": 'await core.pipeline.fromInput(i, o, { action: quiet ? "silent" : "push", channels: ["ws"] });' }), "写了固定路由")],
    ["注释里的路由不算", !fails(tree({ "server/src/c.ts": '// { action: "push" }\nconst u = "https://x";' }), "写了固定路由")],
    ["直调变少只提示", errs(tree({ "server/src/a.ts": "" })).length === 0],
    ["PR 自己把棘轮调高也拦下", fails(t2, "直接用了 fires", { ...base, calls: { ...base.calls, fires: { "server/src/chat.ts": 2 } } })],
    ["raise 带理由列给主人放行", errs(t2, raise(2, "迁移期临时")).length === 0 && check(t2, raise(2, "迁移期临时")).review.length === 1],
    ["raise 没理由拦下", fails(t2, "raise 里 fires", raise(2, " "))],
    ["新行为文件没登记拦下", fails(tree({ "server/src/c.ts": "" }), "新行为文件 server/src/c.ts")],
    ["登记切点 id 列给主人放行", (() => { const r = check(tree({ "server/src/c.ts": "" }), { ...base, registered: { "server/src/c.ts": "push.decide" } }); return !r.errors.length && r.review.length === 1; })()],
    ["登记写死理由放行", errs(tree({ "server/src/c.ts": "" }), { ...base, registered: { "server/src/c.ts": "写死: 只是常量表" } }).length === 0],
    ["登记内容不对拦下", errs(tree({ "server/src/c.ts": "" }), { ...base, registered: { "server/src/c.ts": "以后再说" } }).length === 1],
    ["棘轮 files 里两边都删掉的旧文件只提示", (() => { const r = check(t0, { ...base, files: { ...base.files, "server/src": `${base.files["server/src"]} gone.ts` } }); return !r.errors.length && r.notes.some((n) => n.includes("gone.ts")); })()],
    ["棘轮 files 混进新文件拦下", fails(tree({ "server/src/c.ts": "" }), "files 混进了", { ...base, files: { ...base.files, "server/src": `${base.files["server/src"]} c.ts` } })],
    ["安卓 proto 新文件算行为", errs(tree({ "client/android/app/src/proto/kotlin/p/New.kt": "" })).length === 1],
    ["安卓 main/java 新文件算行为", errs(tree({ "client/android/app/src/main/java/com/hengxin/aioa/proto/NotifyText2.kt": "" })).length === 1],
    ["安卓界面组件不算行为", errs(tree({ "client/android/app/src/main/java/com/hengxin/aioa/ui/chat/Row2.kt": "" })).length === 0],
    ["Web ui 下的 .ts 算行为", errs(tree({ "client/web/src/ui/chat/msg-perms2.ts": "" })).length === 1],
    ["cli/src 新文件算行为", errs(tree({ "cli/src/rule.ts": "" })).length === 1],
    ["Web 自测与 mock 不算行为", errs(tree({ "client/web/src/core/x.check.ts": "", "client/web/src/core/x-mock.ts": "" })).length === 0],
    ["界面 .tsx 不算行为文件", errs(tree({ "client/web/src/ui/Y.tsx": "" })).length === 0],
    ["定义文件没了拦下", errs(tree({}, [DIRECT.feedGuard])).some((e) => e.includes("feedGuard"))],
    ["--write 不收新直调", wNew.out.calls.notifyOf["server/src/new-rule.ts"] === undefined && wNew.refused.length === 2],
    ["--write 不收没登记的新文件", !listed(wNew.out.files).has("server/src/new-rule.ts")],
    ["--write 之后核对照样失败", errs(tNew, wNew.out).length === 2],
    // 第三轮盲审的绕法 (#580): 定义文件里起别名, 路由写成常量, 扫描范围漏的目录与扩展名
    ["定义文件里起别名再在别处调拦下", fails(tree({ [DIRECT.notifyOf]: "export function notifyOf(m) {}\nexport const decide = notifyOf;", "server/src/z.ts": 'import { decide } from "@hx-aioa/protocol";\ndecide(m);' }), "notifyOf")],
    ["定义文件里 export as 换名拦下", fails(tree({ [DIRECT.notifyOf]: "export function notifyOf(m) {}\nexport { notifyOf as decide };" }), "notifyOf")],
    ["定义文件里 export default 拦下", fails(tree({ [DIRECT.notifyOf]: "export function notifyOf(m) {}\nexport default notifyOf;" }), "notifyOf")],
    ["定义文件里放进对象拦下", fails(tree({ [DIRECT.notifyOf]: "export function notifyOf(m) {}\nexport const api = { decide: notifyOf };" }), "notifyOf")],
    ["定义文件里包一层函数拦下", fails(tree({ [DIRECT.notifyOf]: "export function notifyOf(m) {}\nexport const decide = (m) => notifyOf(m);" }), "notifyOf")],
    ["定义文件的声明与同名导出不算", errs(tree({ [DIRECT.notifyOf]: "/** notifyOf 说明 */\nexport function notifyOf(m: M): R;\nexport function notifyOf(m) { return 1; }\nexport { notifyOf };\ntype T = typeof notifyOf;\nconst o = { notifyOf: 1 };" })).length === 0],
    ["路由写成常量再传拦下", fails(tree({ "server/src/c.ts": 'const QUIET = "silent" as const;\nx({ action: QUIET });' }), "路由常量")],
    ["路由常量带类型与三目也拦", fails(tree({ "server/src/c.ts": 'const a: RouteInfo["action"] = quiet ? "silent" : "push";' }), "路由常量")],
    ["协议里定义路由常量也拦", fails(tree({ "protocol/src/v1/routes.ts": 'export const QUIET = "silent";' }), "路由常量")],
    ["给 action 赋值也算固定路由", fails(tree({ "server/src/c.ts": 'r.action = "push";' }), "固定路由")],
    ["比较与判断不算路由", (() => { const c = uses('const push = o.mode === "push";\nconst s = (a) => a.mode !== "silent";\nif (r.action === "drop") x();'); return !c.固定路由["server/src/z.ts"] && !c.路由常量?.["server/src/z.ts"]; })()],
    ...["client/web/src/agentgui/z.ts", "protocol/src/z.ts", "server/src/z.mts", "server/src/z.cts", "server/src/z.mjs", "cli/src/z.cjs"].map((f) => [`新行为文件 ${f} 没登记拦下`, fails(tree({ [f]: "" }), `新行为文件 ${f}`)]),
    ...["server/src/z.mts", "server/src/z.cts", "client/web/src/agentgui/z.ts"].map((f) => [`${f} 里的直调也数`, scan([f], () => 'import { fires } from "./ctx/service";\nfires(a);').calls.fires[f] === 1]),
    ["类型声明与 .test.mts 不算行为", errs(tree({ "client/web/src/agentgui/x.d.ts": "", "server/src/x.test.mts": "" })).length === 0],
    ["--write 会往下收", w(tree({ "server/src/a.ts": "" })).out.calls.AGENT_KINDS["server/src/a.ts"] === undefined],
    ...idCases(tree, scan, compare, base),
  ];
}

// 内核点名插件 id (#1912): 插件自有目录以外引用协议插件 id 常量的 server/src 文件只减不增, 每个写理由
function idCases(tree, scan, compare, base) {
  const proto = { "protocol/src/v1/p.ts": 'export const TODO_PLUGIN = "hengxin666.todo";' };
  const ref = 'import { TODO_PLUGIN } from "@hx-aioa/protocol";\nf(TODO_PLUGIN);';
  const named = { ...proto, "server/src/k.ts": ref, "server/src/todo/own.ts": ref, "server/src/plugins/todo-x.ts": ref, "server/src/c.ts": "// TODO_PLUGIN 只在注释里" };
  const run = (extra, pr) => {
    const t = tree({ ...named, ...extra });
    return compare(base, pr ?? base, scan(t.files, t.read), new Set(t.files));
  };
  const why = (ids) => ({ ...base, pluginIds: ids });
  return [
    ["点名插件 id 的内核文件只数插件自有目录以外, 注释不算", JSON.stringify(scan(tree(named).files, tree(named).read).ids) === '["server/src/k.ts"]'],
    ["没登记理由拦下", run({}).errors.some((e) => e.includes("server/src/k.ts") && e.includes("pluginIds"))],
    ["写了理由放过, base 没登记的交主人放行", (() => { const t = tree(named); const r = compare(why({}), why({ "server/src/k.ts": "登记表" }), scan(t.files, t.read), new Set(t.files)); return !r.errors.some((e) => e.includes("pluginIds")) && r.review.some((x) => x.includes("server/src/k.ts")); })()],
    ["base 已登记同一理由不再要放行", (() => { const b = why({ "server/src/k.ts": "登记表" }); const t = tree(named); const r = compare(b, b, scan(t.files, t.read), new Set(t.files)); return !r.errors.some((e) => e.includes("pluginIds")) && !r.review.some((x) => x.includes("点名")); })()],
    ["不再点名的提示删掉", run({ "server/src/k.ts": "" }, why({ "server/src/k.ts": "登记表" })).notes.some((n) => n.includes("server/src/k.ts"))],
  ];
}
