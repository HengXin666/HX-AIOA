import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

// 站内跳转是真链接 (#856, 切点 ui.nav.link): 主人原话 "所有的链接都应该支持中键点击 (即直接新开标签页的快捷交互)"。
// Web 页面里点击回调 (onClick / onOpen / onBack) 直接调路由跳转 (nav / go / up / openTarget / location.hash =, 或本文件里包了它们的函数) 报错:
// 改成 href (KitRow href, Button asChild + NavLink, client/web/src/app/nav-link.tsx), 中键与 Ctrl / Cmd 点才能开新标签页。
// 菜单项与命令面板 (onSelect), 键盘, 提交后的跳转不是链接, 不查。--list 列出全部命中 (含白名单)。
const WEB_SRC = "client/web/src/ui";
const SKIP = [/\.harness\.tsx$/, /dev-harness/, /\/ui\/dev\//, /\.check\.tsx?$/];
const ATTR = /\b(onClick|onOpen|onBack)=\{/g;
// 路由跳转函数: 只认从路由与跳转模块导入的名字, 页面里同名的本地函数 (翻页, 目录) 不算; 别的文件导出的跳转函数 (openInfo, openTopic) 也算
const ROUTER_MODULE = /\/(app\/router|core\/nav)$/;
const ALL_SRC = "client/web/src";
const NAV_FNS = new Set(["nav", "go", "up", "openTarget"]);

// 还不能是链接的点击 (只减不增): 文件 -> [个数, 理由]
const ALLOW: Record<string, [number, string]> = {
  "client/web/src/ui/agent/gui/Sidebar.tsx": [1, "新建会话: 先在本机建会话 (Shift 点还记下目录) 再进它, 是动作不是去一个已有地址"],
  "client/web/src/ui/agent/gui/issue/IssueDetail.tsx": [1, "交给 Agent 做: 先开会话派活再跳过去, 是动作"],
  "client/web/src/ui/MessageItem.tsx": [1, "点引用 (#2118): 先在本页找, 没加载就往前取页再高亮, 只有原消息在议题或别的群时才换地址, 是动作; 去处点之前不知道"],
  "client/web/src/ui/chat/info/members.tsx": [1, "私聊: 先建 (或找) 单聊会话再进, 会话号点之前还不知道"],
  "client/web/src/ui/chat-list/dialogs.tsx": [1, "建群对话框的提交: 建好才有群号"],
  "client/web/src/ui/shell/ProjectTree.tsx": [1, "切项目: 当前项目存在本机状态里, 地址不带它, 新标签页打不开同一项目"],
};

/** 从 at 处的 "{" 起数括号, 返回到配对 "}" 为止的正文。 */
function block(src: string, at: number): string {
  let i = at + 1;
  for (let d = 1; d && i < src.length; i++) d += src[i] === "{" ? 1 : src[i] === "}" ? -1 : 0;
  return src.slice(at + 1, i - 1);
}

/** 文件里定义的函数 (名字, 正文, 是否导出): function x() {..}, const x = (..) => {..} 或单行箭头。 */
function defs(src: string): { name: string; body: string; exported: boolean }[] {
  const out: { name: string; body: string; exported: boolean }[] = [];
  for (const m of src.matchAll(/(export\s+)?(?:async\s+)?function\s+(\w+)\s*(?:<[^>]*>)?\([^)]*\)[^{;]*\{/g)) out.push({ name: m[2]!, body: block(src, m.index! + m[0].length - 1), exported: !!m[1] });
  for (const m of src.matchAll(/(export\s+)?(?:const|let)\s+(\w+)\s*(?::[^=\n]+)?=\s*(?:async\s+)?(?:\([^)]*\)|\w+)\s*(?::\s*[\w<>[\]| ]+)?\s*=>\s*(\{?)([^\n]*)/g))
    out.push({ name: m[2]!, body: m[3] ? block(src, m.index! + m[0].length - m[4]!.length - 1) : m[4]!, exported: !!m[1] });
  return out;
}

/** 文件里从路由与跳转模块导入的跳转函数名 (含 as 别名), 再加上 known 里的名字 (别的文件导出的跳转函数)。 */
function navNames(src: string, known: ReadonlySet<string>): Set<string> {
  const fns = new Set<string>();
  for (const m of src.matchAll(/import\s*\{([^}]*)\}\s*from\s*["']([^"']+)["']/g))
    for (const part of m[1]!.split(",")) {
      const [name, alias] = part.trim().split(/\s+as\s+/);
      if (!name) continue;
      if ((ROUTER_MODULE.test(m[2]!) && NAV_FNS.has(name)) || known.has(name)) fns.add(alias ?? name);
    }
  return fns;
}

// 调用 (x(...)) 或整个回调就是它 (onClick={x}); 同名变量 (!open) 不算
const caller = (fns: ReadonlySet<string>) => (s: string) => /location\.hash\s*=/.test(s) || [...fns].some((f) => s.trim() === f || new RegExp(`(?<![\\w.])${f}\\(`).test(s));

/** 文件里会跳转的函数 (调了跳转或本文件里会跳转的函数, 算到不再变); exported 只留导出的。 */
export function navigating(src: string, known: ReadonlySet<string> = new Set(), exported = false): Set<string> {
  const fns = navNames(src, known);
  const ds = defs(src);
  for (let grew = true; grew; ) {
    grew = false;
    const call = caller(fns);
    for (const d of ds) if (!fns.has(d.name) && call(d.body)) (fns.add(d.name), (grew = true));
  }
  return exported ? new Set(ds.filter((d) => d.exported && fns.has(d.name)).map((d) => d.name)) : fns;
}

/** 一个文件里点击回调直接跳转的位置 (行号与回调正文)。 */
export function navClicks(src: string, known: ReadonlySet<string> = new Set()): { line: number; body: string }[] {
  const call = caller(navigating(src, known));
  const hits: { line: number; body: string }[] = [];
  for (const m of src.matchAll(ATTR)) {
    const body = block(src, m.index! + m[0].length - 1);
    if (call(body)) hits.push({ line: src.slice(0, m.index).split("\n").length, body: body.replace(/\s+/g, " ").trim() });
  }
  return hits;
}

function walk(dir: string, ext: RegExp, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p, ext, out);
    else if (ext.test(f) && !SKIP.some((re) => re.test(p))) out.push(p);
  }
  return out;
}

function selfTest() {
  const imp = 'import { nav, link } from "../app/router";\nimport { openTarget as open } from "../core/nav";\n';
  const bad = navClicks(`${imp}const a = <Button onClick={() => nav("chat")} />;\nconst b = <KitRow onOpen={() => open(t)} />;\nconst c = <div onClick={() => (location.hash = "#/me")} />;`);
  const helper = navClicks(`${imp}const toChat = (id: string) => nav("chat", id);\nconst d = <Button onClick={() => toChat(x)} />;`);
  const known = navigating('import { nav } from "../../app/router";\nexport function openInfo(c: string) {\n  nav("chat", c);\n}\nexport const label = (c: string) => c;', new Set(), true);
  const cross = navClicks(`import { openInfo, label } from "./who";\nconst h = <KitRow onOpen={() => openInfo(c)} />;\nconst i = <span onClick={() => label(c)} />;`, known);
  const good = navClicks(`${imp}const go = (n: number) => setPage(n);\nconst e = <KitRow href={link("chat")} />;\nconst f = <Button onClick={() => go(1)} />;\nconst g = <Item onSelect={() => nav("me")} />;`);
  if (bad.length !== 3 || helper.length !== 1 || cross.length !== 1 || good.length !== 0) throw new Error(`链接守卫自测失败: ${bad.length} / ${helper.length} / ${cross.length} / ${good.length}`);
}

selfTest();
const list = process.argv.includes("--list");
const errs: string[] = [];
// 别的文件导出的跳转函数: 两轮, 第二轮认得出包了第一轮的
const known = new Set<string>();
const sources = walk(ALL_SRC, /\.tsx?$/).map((f) => readFileSync(f, "utf8"));
for (let round = 0; round < 2; round++) for (const src of sources) for (const n of navigating(src, known, true)) known.add(n);
for (const f of walk(WEB_SRC, /\.tsx$/)) {
  const hits = navClicks(readFileSync(f, "utf8"), known);
  if (list) for (const h of hits) console.log(`${f}:${h.line}: ${h.body.slice(0, 120)}`);
  const allow = ALLOW[f]?.[0] ?? 0;
  if (hits.length > allow) for (const h of hits) errs.push(`${f}:${h.line}: 点击回调直接跳转, 中键开不了新标签页; 改成 href (KitRow href, Button asChild + NavLink, src/app/nav-link.tsx)`);
  else if (hits.length < allow) errs.push(`${f}: 已经迁成链接, 把 tools/check-nav-links.ts 的 ALLOW 改成 ${hits.length} 或删掉这一行`);
}
for (const f of Object.keys(ALLOW)) if (!existsSync(f)) errs.push(`${f}: 文件已删, 从 tools/check-nav-links.ts 的 ALLOW 删掉`);
if (errs.length) {
  console.error(errs.join("\n"));
  process.exit(1);
}
console.log("站内跳转都是链接 (#856)");
