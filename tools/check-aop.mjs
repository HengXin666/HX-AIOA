#!/usr/bin/env node
// 处处可切面的棘轮 (#578, 设计 docs/design/aop.md 第 7 节): 切点运行时 (P1) 落地前, 先拦住三种新增的写死
//   1. 直调: 默认实现 (名单 DIRECT) 在定义它的文件以外被导入并使用的次数, 每个文件只减不增
//   2. 固定路由: 字面量写死的推送路由 (PATTERNS), 交给 pipeline 的 fixed 会跳过规则引擎与 push.route (盘点 H23)
//   3. 新行为文件: 盘点涉及的目录里新增的文件要在棘轮 registered 写明切点 id 或 "写死: 理由"
//   4. 内核点名插件 id (#1912): 插件自有目录以外引用协议插件 id 常量的 server/src 文件, 只减不增, 每个在 pluginIds 写理由 (check-aop-ids.mjs)
// 上限永远取 base 分支 (默认 origin/main) 的棘轮, 不取本 PR 自己带的; base 还没有棘轮时按 base 的代码现算
//   node tools/check-aop.mjs [--base <ref>]          核对 (CI 传 PR 的目标分支)
//   node tools/check-aop.mjs --write [--base <ref>]  只往下收紧棘轮; 超过 base 的次数与没登记的新文件不写, 照样失败
//   node tools/check-aop.mjs --json [--base <ref>]   核对结果打成 JSON { errors, review, notes } (ixd-gate 用, 退出 0)
//   node tools/check-aop.mjs --self-test             规则自测
// 确实要提高某个文件的次数: 在棘轮 raise 写 { "<名字>": { "<文件>": { "to": n, "理由": "..." } } };
// 新的 raise 与 registered 默认写理由即可合入; PR 打 "需评审" 标签时 ixd-gate 才要主人发 "## 切面放行" 逐行贴出 (Agent 不得代发)
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { compareIds, kernelIdFiles, rewriteIds } from "./check-aop-ids.mjs";

const RATCHET = "tools/aop-ratchet.json";
const DEFAULT_BASE = "origin/main";
// 默认实现 → 定义它的文件; 别的文件导入它并使用一次, 就是一处绕过切点的直接调用 (盘点 docs/design/aop/inventory.md)
export const DIRECT = {
  AGENT_KINDS: "protocol/src/v1/agent-kinds.ts", // H1
  TOKEN_AGENT_KINDS: "protocol/src/v1/agent-kinds.ts",
  isTokenKind: "protocol/src/v1/agent-kinds.ts",
  agentSetupLine: "protocol/src/v1/agent-kinds.ts", // H2
  agentJoinedText: "protocol/src/v1/agent-kinds.ts",
  tokenPrompt: "protocol/src/v1/agent-kinds.ts", // H3
  notifyOf: "protocol/src/v1/projects.ts", // H4 H5
  PUSH_BY_MODE: "protocol/src/v1/projects.ts",
  notifies: "server/src/projects/push.ts",
  fires: "server/src/ctx/service.ts", // H6
  packetOf: "server/src/ctx/service.ts",
  CTX_HOP_MAX: "server/src/ctx/constants.ts",
  CTX_CONTEXT_COUNT: "protocol/src/v1/ctx.ts",
  CTX_TZ_OFFSET_MIN: "protocol/src/v1/ctx-render.ts", // H6 触发包正文
  CTX_BOT_MARK: "protocol/src/v1/ctx-render.ts",
  renderCtx: "protocol/src/v1/ctx-render.ts",
  renderCtxPacket: "protocol/src/v1/ctx-render.ts",
  ctxLine: "protocol/src/v1/ctx-render.ts",
  findTrigger: "server/src/ctx/listen.ts", // H7
  CLOUD_AGENT_ROUTE: "server/src/cloud-agent/notify.ts", // H8 H13
  CLOUD_AGENT_QUIET_ROUTE: "server/src/cloud-agent/notify.ts",
  notifyPluginGroup: "server/src/cloud-agent/notify.ts",
  PLUGIN_NOTICE_ROUTE: "server/src/plugins/sdk/notify.ts", // H23
  // #1743: 系统提醒只经切点 notice.emit (server/src/notice/emit.ts emitNotice), 新的直发点一律拦
  coreEmit: "server/src/notice/emit.ts",
  systemNotice: "server/src/system-notice.ts",
  notifyPlugin: "server/src/plugins/sdk/notify.ts",
  WATCH_EVERY_MS: "server/src/hxoa/watch.ts", // H13
  STUCK_MS: "server/src/hxoa/watch.ts",
  halfHourly: "server/src/cron.ts", // H9
  heatmapDaily: "server/src/cron.ts",
  groupCandidates: "client/web/src/ui/chat/mention-groups.ts", // H12
  ownerSees: "server/src/room-access.ts", // H10
  authorOf: "server/src/room-access.ts",
  ctxSees: "server/src/ctx/access.ts",
  permsAllowed: "protocol/src/v1/agent-kinds.ts",
  pushOf: "server/src/agent-gui.ts", // H13
  PUSH_TITLE: "server/src/constants.ts", // H14
  FALLBACK_DELAY_MS: "server/src/constants.ts",
  FALLBACK: "server/src/pipeline.ts",
  sendFallback: "server/src/notify.ts",
  aggregateWindowSec: "server/src/rules/engine.ts",
  forwardText: "client/web/src/core/msg-actions.ts", // H15
  RECALL_WINDOW_MS: "protocol/src/v1/chat-rules.ts", // H16
  mayRecall: "server/src/recall.ts",
  mayAdmin: "server/src/recall.ts",
  TEXT_RECALLED: "server/src/recall.ts",
  feedGuard: "server/src/feed-guard.ts",
  implicitMentionsAllowed: "server/src/bots.ts", // H17
  hopAfter: "server/src/bots.ts",
  CORE_SKILL: "protocol/src/v1/agent-skill.ts", // H18
  runTimer: "server/src/timer-jobs.ts", // H19
  runAdapter: "server/src/adapters/index.ts", // H20
  isHookAdapter: "protocol/src/v1/source.ts",
  BUILTIN_RULES: "server/src/rules/builtin.ts", // H21
  unreadState: "protocol/src/v1/chat-rules.ts", // H22
  isUnread: "protocol/src/v1/chat-rules.ts",
  attentionOf: "client/web/src/core/attention.ts",
  CTX_PRODUCTS: "protocol/src/v1/ctx.ts", // H24
  CTX_PRODUCT_TITLE: "protocol/src/v1/ctx.ts",
  CLOUD_PRODUCTS: "protocol/src/v1/ctx.ts",
  CLOUD_PRODUCT_TITLE: "protocol/src/v1/ctx.ts",
  BRANDS: "client/web/src/agentgui/brands.ts",
  brandOf: "client/web/src/agentgui/brands.ts",
  productBrand: "client/web/src/ui/chat/connect/connect-model.ts",
};
// 写死的写法 (不是某个名字), 只在 server/src 与 protocol/src 数 (盘点 H23):
//   固定路由: 推送路由字面量 { action: "push" | "silent" ... } 或 x.action = "push"
//   路由常量: 整个值就是路由动作的常量 (const Q = "silent", 带类型, 三目), 防 "写成常量再传"; 比较与判断 (=== "push") 不算
const ACTION = String.raw`(["'\`])(?:push|silent|alert|aggregate|drop)\1`;
export const PATTERNS = {
  固定路由: new RegExp(String.raw`\baction\s*(?::|=(?![=>]))[^,;}\n]*${ACTION}`, "g"),
  路由常量: new RegExp(String.raw`\b(?:const|let|var)\s+[\w$]+\s*(?::[^=;\n]+)?=(?![=>])(?:[^;\n"'\`=!<>]|=>)*?${ACTION}`, "g"),
};
const PATTERN_SCOPE = /^(server|protocol)\/src\//;
// 直调扫描的范围: 两端与服务端的 TypeScript / JavaScript (含 .mts .cts .mjs .cjs), 测试与自测不算
const EXT = String.raw`(ts|tsx|mts|cts|js|mjs|cjs)`;
const CODE = new RegExp(String.raw`^(protocol\/src|server\/src|client\/web\/src|cli\/src)\/.+\.${EXT}$`);
const NOT_CODE = new RegExp(String.raw`(\.(test|check|harness)\.${EXT}$)|(\/test\/)|(\.d\.ts$)`);
// 行为文件: 盘点 H1-H24 涉及的目录 (协议, 服务端, Web 整个 src 含 agentgui, CLI, 安卓);
// 测试, 生成物, 类型声明, 私有源挂载, 界面组件 (.tsx, 安卓 ui/ 归 UI 切点与 check:kit) 不算
const SCRIPT = String.raw`(ts|mts|cts|js|mjs|cjs)`;
const BEHAVIOR = [
  new RegExp(String.raw`^(server|protocol|client\/web|cli)\/src\/.+\.${SCRIPT}$`),
  /^client\/android\/app\/src\/proto\/kotlin\/.+\.kt$/,
  /^client\/android\/app\/src\/main\/java\/.+\.kt$/,
];
const NOT_BEHAVIOR = /(\.(test|check|harness)\.[cm]?[jt]s$)|(\.d\.ts$)|(-mock\.ts$)|(\.gen\.ts$)|(^server\/src\/private\/)|(plugin-l2a-private\.ts$)|(^client\/android\/app\/src\/main\/java\/.+\/ui\/.+\.kt$)/;
const REGISTERED = /^(写死: .+|[a-z][\w-]*(\.[\w-]+)+)$/;
const IMPORT = /^\s*import\s+(?:type\s+)?([\s\S]*?)\s+from\s*["'][^"']+["'];?/gm;
const REEXPORT = /^\s*export\s+(?:type\s+)?([{*][^;]*?)\sfrom\s*["'][^"']+["'];?/gm;
// 从命名空间或动态导入解构: const { notifyOf: decide } = p / = await import("...")
const DESTRUCTURE = /\b(?:const|let|var)\s*\{([^}]*)\}\s*=\s*(?:await\s+import\s*\(\s*["'][^"']+["']\s*\)|([\w$]+)\b)/g;
// 动态导入整个赋给变量: const p = await import("..."), p 与 import * as p 一样是命名空间
const DYN_NS = /\b(?:const|let|var)\s+([\w$]+)\s*=\s*await\s+import\s*\(\s*["'][^"']+["']\s*\)/g;

export const isBehavior = (f) => BEHAVIOR.some((r) => r.test(f)) && !NOT_BEHAVIOR.test(f);
const esc = (s) => s.replace(/[.$]/g, (c) => `\\${c}`);

/**
 * 按词法去注释: keepStrings 为假时字符串也去掉 (模板里 `${...}` 的代码保留, 那里的调用照数);
 * 为真时字符串原样留着, 只去注释, 字符串里的 "/*" 不会被当成注释吃掉后面的代码。
 * 去字符串时可选链 `x?.a` 与下标里的标识符 `x["a"]` 都写成 `x.a`, 与点号一样数。
 */
export function stripNoise(src, keepStrings = false) {
  let out = "";
  const quote = (i, q) => {
    for (i++; i < src.length && src[i] !== q && src[i] !== "\n"; i += src[i] === "\\" ? 2 : 1);
    return i + 1;
  };
  const tmpl = (i) => {
    while (i < src.length && src[i] !== "`") {
      if (src[i] === "\\") i += 2;
      else if (src[i] === "$" && src[i + 1] === "{") {
        out += " ";
        i = code(i + 2, true);
        out += " ";
      } else i++;
    }
    return i + 1;
  };
  const code = (i, inExpr) => {
    let depth = 0;
    while (i < src.length) {
      const [c, d] = [src[i], src[i + 1]];
      if (c === "/" && (d === "/" || d === "*")) {
        const e = d === "/" ? src.indexOf("\n", i) : src.indexOf("*/", i + 2) + 2;
        i = e < 2 || e < i ? src.length : e;
        continue;
      }
      if (c === '"' || c === "'" || c === "`") {
        const [at, from] = [out.length, i];
        i = c === "`" ? tmpl(i + 1) : quote(i, c);
        const key = src.slice(from + 1, i - 1);
        const close = !keepStrings && /^[\w$]+$/.test(key) && /\[\s*$/.test(out) ? src.slice(i).match(/^\s*\]/) : null;
        if (close) {
          out = `${out.replace(/\s*\.?\s*\[\s*$/, ".")}${key}`;
          i += close[0].length;
        } else out = keepStrings ? out.slice(0, at) + src.slice(from, i) : `${out.slice(0, at)}""${out.slice(at)}`;
        continue;
      }
      if (!keepStrings && c === "?" && d === "." && !/\d/.test(src[i + 2] ?? "")) {
        out += ".";
        i += 2;
        continue;
      }
      if (inExpr && c === "{") depth++;
      if (inExpr && c === "}" && !depth--) return i + 1;
      out += c;
      i++;
    }
    return i;
  };
  code(0, false);
  return out;
}
const stripComments = (src) => stripNoise(src, true);
const namesIn = (clause, name) =>
  clause.split(",").flatMap((part) => {
    const [orig, alias] = part.replace(/^\s*type\s+/, "").trim().split(/\s*(?:\s+as\s+|:)\s*/);
    return orig === name ? [alias ?? orig] : [];
  });
const spacesOf = (src) => new Set([...[...src.matchAll(IMPORT)].flatMap((m) => m[1].match(/\*\s*as\s+([\w$]+)/)?.slice(1) ?? []), ...[...src.matchAll(DYN_NS)].map((m) => m[1])]);

/**
 * 这个文件里 name 以什么名字出现: 具名导入 (含 `as` 换名), 命名空间 `ns.name` (`import * as ns` 或 `const ns = await import()`),
 * 从命名空间或动态导入解构出来的 (含 `name: 别名`); 没导入就是空的。
 */
export function aliasesOf(src, name) {
  // 注释掉的 import 不算导入
  const clean = stripComments(src);
  const spaces = spacesOf(clean);
  const out = new Set([...spaces].map((ns) => `${ns}.${name}`));
  for (const m of clean.matchAll(IMPORT)) {
    const named = m[1].match(/\{([\s\S]*)\}/);
    if (named) for (const a of namesIn(named[1], name)) out.add(a);
  }
  for (const m of src.matchAll(DESTRUCTURE)) {
    if (m[2] === undefined || spaces.has(m[2])) for (const a of namesIn(m[1], name)) out.add(a);
  }
  return out;
}

/**
 * 默认实现 name 在一段源码里被使用几次: 只数导入过的, 换名照数, 模板 `${}` 里的照数, 命名空间下标 `ns["name"]` 照数;
 * 在定义文件以外把它再导出 (`export { notifyOf as decide } from`) 算一次, 换个名字转手也是直调;
 * import 语句与解构导入那一句, 注释与字符串不算。
 */
export function refs(src, name) {
  let n = 0;
  for (const m of src.matchAll(REEXPORT)) {
    const named = m[1].match(/\{([\s\S]*)\}/);
    if (named) n += namesIn(named[1], name).length;
  }
  const names = aliasesOf(src, name);
  if (!names.size) return n;
  const spaces = spacesOf(src);
  const bare = src.replace(IMPORT, "").replace(REEXPORT, "").replace(DESTRUCTURE, (m, _, from) => (from === undefined || spaces.has(from) ? "" : m));
  const code = stripNoise(bare);
  for (const a of names) n += code.match(new RegExp(`(?<![\\w$.])${esc(a)}(?![\\w$])`, "g"))?.length ?? 0;
  return n;
}

/**
 * 定义文件里 name 被用了几次: 除了它自己的声明, 同名导出 `export { name }`, `typeof name`, 对象键 `name:`,
 * 别的都算 (起别名 `const d = name`, `export { name as d }`, `export default name`, 放进对象, 包一层函数,
 * 内部再调一次)。定义文件不再整个跳过, 否则在那里起个别名, 别处按新名字调就绕过了直调棘轮。
 */
export function inDef(src, name) {
  const n = esc(name);
  const code = stripNoise(src)
    .replace(new RegExp(String.raw`\b(?:function\*?|const|let|var|class|enum|interface|type)\s+${n}(?![\w$])`, "g"), " ")
    .replace(new RegExp(String.raw`\btypeof\s+${n}(?![\w$])`, "g"), " ")
    .replace(/\bexport\s*(?:type\s*)?\{([^}]*)\}/g, (m, clause) => (namesIn(clause, name).some((a) => a !== name) ? m.replace(new RegExp(String.raw`(?<![\w$])${n}(?=\s+as\b)`), "\u0001") : " "));
  const at = code.match(/\u0001/g)?.length ?? 0;
  const bare = code.match(new RegExp(String.raw`(?<![\w$.])${n}(?![\w$]|\s*:(?!:))`, "g"))?.length ?? 0;
  return at + bare;
}

/** 写死的写法出现几次: 只去注释 (路由字面量本身就是字符串, 不能去), 不误伤 https:// 这类字符串。 */
const hitsRaw = (src, re) => stripComments(src).match(re)?.length ?? 0;

/** 纯规则: files 是仓库里跟踪的路径, read(f) 读源码; 返回当前的直调次数与行为文件 (按目录分组)。 */
export function scan(files, read) {
  const calls = {};
  const code = files.filter((f) => CODE.test(f) && !NOT_CODE.test(f));
  const src = new Map(code.map((f) => [f, read(f)]));
  for (const [name, def] of Object.entries(DIRECT)) {
    const per = {};
    for (const f of code) {
      const n = f === def ? inDef(src.get(f), name) : refs(src.get(f), name);
      if (n) per[f] = n;
    }
    calls[name] = per;
  }
  for (const [name, re] of Object.entries(PATTERNS)) {
    const per = {};
    for (const f of code.filter((x) => PATTERN_SCOPE.test(x))) {
      const n = hitsRaw(src.get(f), re);
      if (n) per[f] = n;
    }
    calls[name] = per;
  }
  return { calls, files: group(files.filter(isBehavior)), ids: kernelIdFiles(files, read, stripNoise) };
}

function group(list) {
  const dirs = {};
  for (const f of [...list].sort()) {
    const i = f.lastIndexOf("/");
    (dirs[f.slice(0, i)] ??= []).push(f.slice(i + 1));
  }
  return Object.fromEntries(Object.entries(dirs).map(([d, names]) => [d, names.join(" ")]));
}
export const listed = (grouped) => new Set(Object.entries(grouped ?? {}).flatMap(([d, names]) => names.split(" ").map((n) => `${d}/${n}`)));
// 理由只许一行: 放行评论要逐行贴出原文
const okWhy = (r) => typeof r?.理由 === "string" && r.理由.trim() !== "" && !r.理由.includes("\n") && Number.isInteger(r?.to);

/** 某个名字在某个文件的上限: base 的次数, 本 PR 在 raise 里带理由显式提高的取 to。 */
function limitOf(base, pr, name, f) {
  const was = base.calls?.[name]?.[f] ?? 0;
  const r = pr.raise?.[name]?.[f];
  return okWhy(r) ? Math.max(was, r.to) : was;
}

/**
 * 对照 base: errors 拦下, review 是要主人在 PR 上放行的 (ixd-gate 核对), notes 只提示可以收紧。
 * base = base 分支的棘轮 (或按 base 代码现算), pr = 本 PR 带的棘轮, cur = 现在代码扫出来的。
 */
export function compare(base, pr, cur, present) {
  const errors = [];
  const review = [];
  const notes = [];
  const names = [...Object.keys(DIRECT), ...Object.keys(PATTERNS)];
  for (const [name, def] of Object.entries(DIRECT)) {
    if (!present.has(def)) errors.push(`${name} 的定义文件 ${def} 不在了: 改名或搬家时同步 tools/check-aop.mjs 的 DIRECT`);
  }
  for (const [name, per] of Object.entries(pr.raise ?? {})) {
    for (const [f, r] of Object.entries(per)) {
      if (!okWhy(r)) errors.push(`raise 里 ${name} ${f} 要写 { "to": <次数>, "理由": "<非空, 一行>" }`);
      else if (JSON.stringify(base.raise?.[name]?.[f]) !== JSON.stringify(r)) review.push(`提高 ${f} 的 ${name} 到 ${r.to} 次, 理由: ${r.理由}`);
    }
  }
  for (const name of names) {
    const was = base.calls?.[name] ?? {};
    const now = cur.calls[name] ?? {};
    for (const [f, n] of Object.entries(now)) {
      const what = name in PATTERNS ? `写了${name}` : f === DIRECT[name] ? `在定义文件里把 ${name} 交出去或再用 (起别名, 换名导出, 放进对象, 包一层)` : `直接用了 ${name}`;
      const m = limitOf(base, pr, name, f);
      if (n > m) errors.push(`${f} ${what} ${n} 次 (base ${m}): 默认实现只经切点调用, 见 docs/design/aop.md 第 3.7 节; 确需提高在 ${RATCHET} 的 raise 写理由由主人放行`);
      else if (n < (was[f] ?? 0)) notes.push(`${f} 的 ${name} 从 ${was[f]} 降到 ${n}`);
    }
    for (const f of Object.keys(was)) if (!now[f]) notes.push(`${f} 不再直接用 ${name}`);
    for (const [f, n] of Object.entries(pr.calls?.[name] ?? {})) {
      if (n > limitOf(base, pr, name, f)) errors.push(`${RATCHET} 把 ${f} 的 ${name} 写成 ${n}, 超过 base: 棘轮只许往下改`);
    }
  }
  const known = new Set([...listed(base.files), ...Object.keys(base.registered ?? {})]);
  const reg = pr.registered ?? {};
  for (const [f, why] of Object.entries(reg)) {
    if (!REGISTERED.test(why)) errors.push(`registered 里 ${f} 要写切点 id (如 push.decide) 或 "写死: <理由>", 现在是 "${why}"`);
    else if (base.registered?.[f] !== why) review.push(`新登记行为文件 ${f}: ${why}`);
  }
  for (const f of listed(pr.files)) {
    if (known.has(f)) continue;
    // base 已删掉的文件 (跟上 main 后的旧条目) 混不进新写死, 只提示收掉
    if (present.has(f)) errors.push(`${RATCHET} 的 files 混进了 base 没有的 ${f}: 新文件只能写进 registered 由主人放行`);
    else notes.push(`${RATCHET} 的 files 里 ${f} 在 base 与本分支都已删除`);
  }
  for (const f of listed(cur.files)) {
    if (!known.has(f) && !(f in reg)) errors.push(`新行为文件 ${f} 没登记: 在 ${RATCHET} 的 registered 写 "${f}": "<切点 id>" 或 "写死: <理由>", 由主人放行`);
  }
  for (const f of known) if (!present.has(f)) notes.push(`${f} 已删除`);
  const ids = compareIds(base, pr, cur, RATCHET);
  return { errors: [...errors, ...ids.errors], review: [...review, ...ids.review], notes: [...notes, ...ids.notes] };
}

/** --write: 只往下收紧。次数取 min(现在, 上限), 新文件只认 registered; 写不进去的列出来, 核对照样失败。 */
export function rewrite(base, pr, cur, present) {
  const refused = [];
  const calls = {};
  for (const [name, now] of Object.entries(cur.calls)) {
    calls[name] = {};
    for (const [f, n] of Object.entries(now)) {
      const m = limitOf(base, pr, name, f);
      if (n > m) refused.push(`${f} 的 ${name} ${n} 次超过 base ${m}`);
      if (Math.min(n, m)) calls[name][f] = Math.min(n, m);
    }
  }
  const known = listed(base.files);
  const registered = Object.fromEntries(Object.entries(pr.registered ?? {}).filter(([f]) => present.has(f)));
  const files = [];
  for (const f of listed(cur.files)) {
    if (f in registered) continue;
    if (known.has(f) || f in (base.registered ?? {})) files.push(f);
    else refused.push(`新行为文件 ${f} 没登记`);
  }
  const raise = Object.fromEntries(Object.entries(pr.raise ?? {}).filter(([, per]) => Object.keys(per).length));
  const out = { 说明: pr.说明 ?? base.说明, calls, files: group(files), registered };
  if (pr.pluginIds) out.pluginIds = rewriteIds(pr, cur);
  if (Object.keys(raise).length) out.raise = raise;
  return { out, refused };
}

const git = (args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] });

/** base 分支的棘轮; base 还没有棘轮 (引入它的那个 PR) 时按 base 的代码现算。 */
function baseOf(ref) {
  try {
    git(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
  } catch {
    console.error(`找不到 base ${ref}: 先 git fetch origin, 或用 --base <ref> 指定目标分支`);
    process.exit(2);
  }
  try {
    return JSON.parse(git(["show", `${ref}:${RATCHET}`]));
  } catch {
    const files = git(["ls-tree", "-r", "--name-only", ref]).split("\n").filter(Boolean);
    console.error(`base ${ref} 还没有 ${RATCHET}, 按 base 的代码现算上限`);
    return { ...scan(files, (f) => git(["show", `${ref}:${f}`])), registered: {} };
  }
}

function run(write, ref, json = false) {
  // 还没 git add 的新文件也算, 本机跑和 CI 一样拦
  const files = git(["ls-files", "--cached", "--others", "--exclude-standard"]).split("\n").filter(Boolean);
  const present = new Set(files);
  const cur = scan(files, (f) => readFileSync(f, "utf8"));
  const base = baseOf(ref);
  // 树里没有棘轮 (base 还没有, 或 PR 删了它) 就按 base 的算, 删掉棘轮放宽不了
  const pr = existsSync(RATCHET) ? JSON.parse(readFileSync(RATCHET, "utf8")) : base;
  if (write) {
    const { out, refused } = rewrite(base, pr, cur, present);
    writeFileSync(RATCHET, `${JSON.stringify(out, null, 2)}\n`);
    console.log(`已收紧 ${RATCHET} (对照 base ${ref})`);
    for (const r of refused) console.error(`没写进棘轮: ${r}; 要么改代码走切点, 要么在 raise / registered 写理由`);
    return;
  }
  const { errors, review, notes } = compare(base, pr, cur, present);
  if (json) return console.log(JSON.stringify({ errors, review, notes }));
  const ci = process.env.GITHUB_ACTIONS === "true";
  for (const n of notes) console.log(`可收紧: ${n} (node tools/check-aop.mjs --write)`);
  // 要主人放行的: 这里只列出, ixd-gate 核对 PR 上的 "## 切面放行" 评论 (见 tools/ixd-gate.mjs)
  for (const r of review) console.log(ci ? `::warning title=check-aop 要主人放行::${r}` : `要主人放行: ${r}`);
  for (const e of errors) console.error(ci ? `::error title=check-aop::${e}` : `失败: ${e}`);
  if (errors.length) process.exit(1);
  console.log(`check-aop 通过 (对照 base ${ref}): 直调与固定路由不超过 base, 新行为文件都已登记`);
}

const main = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
const args = process.argv.slice(2);
const at = args.indexOf("--base");
const ref = at >= 0 ? args[at + 1] : process.env.AOP_BASE || DEFAULT_BASE;
const mode = args.filter((a, i) => a !== "--base" && args[i - 1] !== "--base");
if (!main) {
  // 被自测或 ixd-gate 导入时不跑命令行
} else if (mode[0] === "--self-test") {
  const cases = (await import("./check-aop-selftest.mjs")).selfTest({ DIRECT, compare, listed, rewrite, scan });
  const failed = cases.filter(([, ok]) => !ok);
  for (const [name] of failed) console.error(`失败: ${name}`);
  if (failed.length) process.exit(1);
  console.log(`check-aop 自测 ${cases.length} 条通过`);
} else if (mode[0] === "--write" && mode.length === 1) run(true, ref);
else if ((!mode.length || (mode[0] === "--json" && mode.length === 1)) && ref) run(false, ref, mode[0] === "--json");
else {
  console.error("用法: node tools/check-aop.mjs [--write | --json] [--base <ref>] | --self-test");
  process.exit(2);
}
