#!/usr/bin/env node
// 处处可切面的棘轮 (#578, 设计 docs/design/aop.md 第 7 节): 切点运行时 (P1) 落地前, 先拦住两种新增的写死
//   1. 直调: 默认实现 (名单 DIRECT) 在定义它的文件以外被引用的次数, 每个文件只减不增
//   2. 新行为文件: 服务端, 协议, Web 纯逻辑, 安卓 proto 下新增的文件要在棘轮 registered 里写明切点 id 或 "写死: 理由"
//   node tools/check-aop.mjs              核对 (CI)
//   node tools/check-aop.mjs --write      按当前代码重写棘轮 (只在改小或登记时用, diff 由评审看)
//   node tools/check-aop.mjs --self-test  规则自测
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const RATCHET = "tools/aop-ratchet.json";
// 默认实现 → 定义它的文件; 别处每出现一次, 就是一处绕过切点的直接调用 (盘点 docs/design/aop/inventory.md)
export const DIRECT = {
  AGENT_KINDS: "protocol/src/v1/agent-kinds.ts",
  notifyOf: "protocol/src/v1/projects.ts",
  notifies: "server/src/projects/push.ts",
  fires: "server/src/ctx/service.ts",
  implicitMentionsAllowed: "server/src/bots.ts",
  CLOUD_AGENT_ROUTE: "server/src/cloud-agent/notify.ts",
  PUSH_TITLE: "server/src/constants.ts",
  sendFallback: "server/src/notify.ts",
  BUILTIN_RULES: "server/src/rules/builtin.ts",
  runAdapter: "server/src/adapters/index.ts",
  feedGuard: "server/src/feed-guard.ts",
  RECALL_WINDOW_MS: "server/src/recall.ts",
};
// 直调扫描的范围: 两端与服务端的 TypeScript, 测试与自测不算
const CODE = /^(protocol\/src|server\/src|client\/web\/src|cli\/src)\/.+\.(ts|tsx|mts|mjs)$/;
const NOT_CODE = /(\.(test|check|harness)\.(ts|tsx|mts)$)|(\/test\/)/;
// 行为文件: 写死的行为住在这些地方; 生成物与私有源挂载不进仓库, 不算
const BEHAVIOR = [
  /^server\/src\/.+\.ts$/,
  /^protocol\/src\/v1\/.+\.ts$/,
  /^client\/web\/src\/core\/.+\.ts$/,
  /^client\/android\/app\/src\/proto\/kotlin\/.+\.kt$/,
];
const NOT_BEHAVIOR = /(\.(test|check)\.ts$)|(-mock\.ts$)|(\.gen\.ts$)|(^server\/src\/private\/)|(plugin-l2a-private\.ts$)/;
const REGISTERED = /^(写死: .+|[a-z][\w-]*(\.[\w-]+)+)$/;
const IMPORTS = /^\s*(import|export)\s[^;]*?\sfrom\s*["'][^"']+["'];?/gm;

export const isBehavior = (f) => BEHAVIOR.some((r) => r.test(f)) && !NOT_BEHAVIOR.test(f);

/** 某个名字在一段源码里被引用几次 (import / export from 语句不算)。 */
export function refs(src, name) {
  return src.replace(IMPORTS, "").match(new RegExp(`\\b${name}\\b`, "g"))?.length ?? 0;
}

/** 纯规则: files 是仓库里跟踪的路径, read(f) 读源码; 返回当前的直调次数与行为文件 (按目录分组)。 */
export function scan(files, read) {
  const calls = {};
  for (const [name, def] of Object.entries(DIRECT)) {
    const per = {};
    for (const f of files) {
      if (f === def || !CODE.test(f) || NOT_CODE.test(f)) continue;
      const n = refs(read(f), name);
      if (n) per[f] = n;
    }
    calls[name] = per;
  }
  const dirs = {};
  for (const f of files.filter(isBehavior).sort()) {
    const i = f.lastIndexOf("/");
    (dirs[f.slice(0, i)] ??= []).push(f.slice(i + 1));
  }
  const grouped = Object.fromEntries(Object.entries(dirs).map(([d, list]) => [d, list.join(" ")]));
  return { calls, files: grouped };
}

const listed = (grouped) => new Set(Object.entries(grouped ?? {}).flatMap(([d, names]) => names.split(" ").map((n) => `${d}/${n}`)));

/** 对照棘轮: errors 拦下, notes 只提示可以收紧。 */
export function compare(base, cur, present) {
  const errors = [];
  const notes = [];
  for (const [name, def] of Object.entries(DIRECT)) {
    if (!present.has(def)) errors.push(`${name} 的定义文件 ${def} 不在了: 改名或搬家时同步 tools/check-aop.mjs 的 DIRECT`);
    const was = base.calls?.[name] ?? {};
    const now = cur.calls[name];
    for (const [f, n] of Object.entries(now)) {
      const m = was[f] ?? 0;
      if (n > m) errors.push(`${f} 直接用了 ${name} ${n} 次 (棘轮 ${m}): 默认实现只经切点调用, 见 docs/design/aop.md 第 3.7 节`);
      else if (n < m) notes.push(`${f} 的 ${name} 从 ${m} 降到 ${n}`);
    }
    for (const f of Object.keys(was)) if (!now[f]) notes.push(`${f} 不再直接用 ${name}`);
  }
  const known = listed(base.files);
  const reg = base.registered ?? {};
  for (const [f, why] of Object.entries(reg)) {
    if (!REGISTERED.test(why)) errors.push(`registered 里 ${f} 要写切点 id (如 push.decide) 或 "写死: <理由>", 现在是 "${why}"`);
  }
  for (const f of listed(cur.files)) {
    if (!known.has(f) && !(f in reg)) errors.push(`新行为文件 ${f} 没登记: 在 ${RATCHET} 的 registered 写 "${f}": "<切点 id>" 或 "写死: <理由>", 由评审放行`);
  }
  for (const f of known) if (!present.has(f)) notes.push(`${f} 已删除`);
  return { errors, notes };
}

function repo() {
  const files = execFileSync("git", ["ls-files"], { encoding: "utf8" }).split("\n").filter(Boolean);
  return { files, read: (f) => readFileSync(f, "utf8") };
}

function run(write) {
  const { files, read } = repo();
  const base = JSON.parse(readFileSync(RATCHET, "utf8"));
  const cur = scan(files, read);
  if (write) {
    const reg = Object.fromEntries(Object.entries(base.registered ?? {}).filter(([f]) => files.includes(f)));
    const keep = listed(cur.files);
    for (const f of Object.keys(reg)) keep.delete(f);
    const regrouped = scan([...keep], () => "").files;
    const out = { 说明: base.说明, calls: cur.calls, files: regrouped, registered: reg };
    writeFileSync(RATCHET, `${JSON.stringify(out, null, 2)}\n`);
    console.log(`已重写 ${RATCHET}`);
    return;
  }
  const { errors, notes } = compare(base, cur, new Set(files));
  for (const n of notes) console.log(`可收紧: ${n} (node tools/check-aop.mjs --write)`);
  for (const e of errors) console.error(`失败: ${e}`);
  if (errors.length) process.exit(1);
  console.log("check-aop 通过: 直调只减不增, 新行为文件都已登记");
}

function selfTest() {
  const src = {
    "protocol/src/v1/agent-kinds.ts": "export const AGENT_KINDS = {};",
    "server/src/a.ts": 'import { AGENT_KINDS } from "@hx-aioa/protocol";\nconst k = AGENT_KINDS.local;',
    "server/src/a.test.ts": "AGENT_KINDS.local; AGENT_KINDS.cloud;",
    "client/web/src/ui/X.tsx": "const n = notifyOf(m);",
  };
  const defs = Object.values(DIRECT);
  const tree = (extra = {}) => {
    const all = { ...Object.fromEntries(defs.map((d) => [d, ""])), ...src, ...extra };
    return { files: Object.keys(all), read: (f) => all[f] };
  };
  const t0 = tree();
  const base = { ...scan(t0.files, t0.read), registered: {} };
  const check = (t, b = base) => compare(b, scan(t.files, t.read), new Set(t.files));
  const cases = [
    ["基线自己通过", check(t0).errors.length === 0],
    ["import 行不算引用", base.calls.AGENT_KINDS["server/src/a.ts"] === 1],
    ["测试文件不算直调", !("server/src/a.test.ts" in base.calls.AGENT_KINDS)],
    ["界面文件里的直调也数", base.calls.notifyOf["client/web/src/ui/X.tsx"] === 1],
    ["直调变多拦下", check(tree({ "server/src/a.ts": "AGENT_KINDS.a; AGENT_KINDS.b;" })).errors.length === 1],
    ["新文件直调拦下", check(tree({ "server/src/b.ts": "fires(rd, ev)" })).errors.some((e) => e.includes("直接用了 fires"))],
    ["直调变少只提示", check(tree({ "server/src/a.ts": "" })).errors.length === 0],
    ["新行为文件没登记拦下", check(tree({ "server/src/c.ts": "" })).errors.some((e) => e.includes("新行为文件 server/src/c.ts"))],
    ["登记切点 id 放行", check(tree({ "server/src/c.ts": "" }), { ...base, registered: { "server/src/c.ts": "push.decide" } }).errors.length === 0],
    ["登记写死理由放行", check(tree({ "server/src/c.ts": "" }), { ...base, registered: { "server/src/c.ts": "写死: 只是常量表" } }).errors.length === 0],
    ["登记内容不对拦下", check(tree({ "server/src/c.ts": "" }), { ...base, registered: { "server/src/c.ts": "以后再说" } }).errors.length === 1],
    ["安卓 proto 新文件算行为", check(tree({ "client/android/app/src/proto/kotlin/p/New.kt": "" })).errors.length === 1],
    ["Web 自测与 mock 不算行为", check(tree({ "client/web/src/core/x.check.ts": "", "client/web/src/core/x-mock.ts": "" })).errors.length === 0],
    ["界面文件不算行为文件", check(tree({ "client/web/src/ui/Y.tsx": "" })).errors.length === 0],
    ["定义文件没了拦下", check({ files: t0.files.filter((f) => f !== DIRECT.feedGuard), read: t0.read }).errors.some((e) => e.includes("feedGuard"))],
  ];
  const failed = cases.filter(([, ok]) => !ok);
  for (const [name] of failed) console.error(`失败: ${name}`);
  if (failed.length) process.exit(1);
  console.log(`check-aop 自测 ${cases.length} 条通过`);
}

const arg = process.argv[2];
if (arg === "--self-test") selfTest();
else if (arg === "--write") run(true);
else if (!arg) run(false);
else {
  console.error("用法: node tools/check-aop.mjs [--write | --self-test]");
  process.exit(2);
}
