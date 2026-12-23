// 跑协议 agentWorkOf 生成安卓 AgentWorkTest 的样例 protocol/fixtures/progress-card/work.json (#789); 用法: node --experimental-strip-types tools/gen-agent-work.mjs
import { registerHooks } from "node:module";
import { existsSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// 协议源码的相对导入不带扩展名, 补上 .ts 再交给 Node 的类型剥离
registerHooks({
  resolve(s, c, next) {
    if (/^\.\.?\//.test(s) && !/\.[cm]?[jt]s$|\.json$/.test(s)) {
      const u = new URL(s + ".ts", c.parentURL);
      if (existsSync(fileURLToPath(u))) return next(u.href, c);
    }
    return next(s, c);
  },
});
const { agentWorkBusy, agentWorkOf } = await import("../protocol/src/v1/progress-card.ts");

const BOT = "ctx:codex";
const card = (issue, at, extra = {}) => ({ issue, title: `标题 ${issue}`, url: `https://github.com/o/r/issues/${issue}`, agent: "Codex", state: "working", origin: "group", step: { done: 1, total: 4, title: "写解码" }, at, ...extra });
const mine = (c) => ({ from: BOT, card: c });
const prog = { state: "working", step: { done: 1, total: 3, title: "跑单测" }, ckpt: { phase: "test", text: "跑单测", at: 5 }, branch: "hxoa/oa_3-x", at: 5 };

const CASES = [
  ["没有卡也没有此刻进度", { bot: { id: BOT }, cards: [] }],
  ["服务端的卡与消息流同一 issue 合并, at 新的赢, 别人的卡不算", { bot: { id: BOT, card: card(12, 10) }, cards: [mine(card(12, 20, { step: { done: 2, total: 4 } })), { from: "ctx:other", card: card(99, 30) }] }],
  ["消息流里旧的不盖过服务端新的", { bot: { id: BOT, card: card(12, 20, { step: { done: 2, total: 4 } }) }, cards: [mine(card(12, 10))] }],
  ["同一个 issue 合入收卡后回到原样", { bot: { id: BOT, card: card(12, 10) }, cards: [mine(card(12, 20, { state: "done" }))] }],
  ["收了一张, 另一张开着的照画", { bot: { id: BOT, card: card(7, 5) }, cards: [mine(card(12, 50, { state: "done" }))] }],
  ["多张开着的取最新", { bot: { id: BOT }, cards: [mine(card(5, 1)), mine(card(6, 2))] }],
  ["卡点优先于检查点与此刻动态", { bot: { id: BOT, card: card(3, 1, { state: "blocked", blocker: "等你定配色", ckpt: { phase: "impl", text: "x", at: 1 } }) }, cards: [], live: "正在跑测试" }],
  ["待开工没计划时用此刻动态, 不写第几步", { bot: { id: BOT, card: card(3, 1, { state: "queued", step: undefined }) }, cards: [], live: " 正在读 issue " }],
  ["检查点写阶段中文, 带 PR", { bot: { id: BOT, card: card(9, 3, { ckpt: { phase: "verify", text: "跑 desktopTest", at: 3 }, pr: { number: 790, url: "https://github.com/o/r/pull/790" } }) }, cards: [] }],
  ["没有标题时只写 #N", { bot: { id: BOT, card: card(4, 1, { title: undefined, url: undefined, step: { done: 4, total: 4 } }) }, cards: [] }],
  ["没有卡时画服务端给的此刻进度, 标题用当前那步", { bot: { id: BOT, progress: prog }, cards: [] }],
  ["此刻进度认得出 issue", { bot: { id: BOT, progress: { ...prog, issue: 807, title: "无卡进度", url: "https://github.com/o/r/issues/807" } }, cards: [] }],
  ["此刻进度只有检查点: 标题是检查点, 不重复写", { bot: { id: BOT, progress: { state: "working", ckpt: { phase: "test", text: "跑单测", at: 1 }, at: 1 } }, cards: [] }],
  ["有卡时卡优先, 不算此刻进度", { bot: { id: BOT, card: card(12, 1), progress: prog }, cards: [] }],
  ["此刻进度做完了不画", { bot: { id: BOT, progress: { ...prog, state: "done" } }, cards: [] }],
  ["计划项画成 To Do: 前 done 项已做, 第 done 项正在做, 其余待做 (#827)", { bot: { id: BOT, card: card(827, 1, { step: { done: 2, total: 5, title: "写清单", items: ["读 issue", "改协议", "写清单", "补单测", "出截图"] } }) }, cards: [] }],
  ["没有卡时此刻进度的计划项也画 (#827)", { bot: { id: BOT, progress: { ...prog, step: { done: 0, total: 2, title: "跑单测", items: ["跑单测", "推分支"] } } }, cards: [] }],
  ["第几步后面跟计划项里的步骤名, start 与上游已开始不显示 (#879)", { bot: { id: BOT, card: card(879, 5, { step: { done: 2, total: 7, items: ["读代码", "改协议", "对齐插件首页呈现", "改 Web", "改安卓", "截图", "合入"] }, ckpt: { phase: "step", text: "start", at: 5 } }) }, cards: [], live: "上游已开始" }],
  ["真没上报步骤名时写未上报步骤名, 不摆空词 (#879)", { bot: { id: BOT, progress: { state: "working", step: { done: 2, total: 7, title: "start" }, ckpt: { phase: "step", text: "start", at: 1 }, at: 1 } }, cards: [], live: "工作中" }],
];

const clean = (v) => JSON.parse(JSON.stringify(v));
const out = CASES.map(([name, input]) => {
  const w = agentWorkOf(clean(input));
  return { name, input: clean(input), expect: w, busy: w ? agentWorkBusy(w) : false };
});
writeFileSync(new URL("../protocol/fixtures/progress-card/work.json", import.meta.url), JSON.stringify(out, null, 2) + "\n");
console.log(`写了 ${out.length} 例`);
