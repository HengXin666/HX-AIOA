// 侧栏与右栏 Agent 一眼进度 (#1282): node --import tsx src/ui/shell/agent-glance.check.ts
import { agentWorkOf, TOPIC_WORKING_LINE, type ProgressCard } from "@hx-aioa/protocol";
import { agentGlance, cardWork } from "./agent-glance";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
const card: ProgressCard = { issue: 12, title: "侧栏进度", agent: "衡昭", state: "working", origin: "group", step: { done: 2, total: 4, title: "改左侧栏" }, at: 1 };
const base = { line: TOPIC_WORKING_LINE, tone: "primary" as const };

const a = agentGlance(base, cardWork("ctx:a", card, "正在执行 pnpm test"), "正在执行 pnpm test");
ok(a.line === "第 3/4 步 · 改左侧栏 · 正在执行 pnpm test" && a.ratio === 0.5 && a.tone === "primary" && a.label === "工作中" && a.live, "进度卡加此刻动态: 第几步, 动态, 进度条, 蓝色在动");
const b = agentGlance(base, cardWork("ctx:a", card));
ok(b.line === "第 3/4 步 · 改左侧栏", "没有动态时写第几步与步骤名");
const c = agentGlance(base, cardWork("ctx:a", { ...card, state: "blocked", blocker: "等主人给令牌" }), "思考");
ok(c.tone === "warning" && c.label === "需要你看" && c.line.endsWith("等主人给令牌") && !c.live, "卡住: 琥珀色, 写卡点不写动态");
const d = agentGlance(base, agentWorkOf({ bot: { id: "ctx:b", progress: { state: "working", step: { done: 0, total: 3, title: "读代码" }, at: 1 } }, cards: [] }));
ok(d.line === "第 1/3 步 · 读代码" && d.ratio === 0, "没有卡时用 hxoa 心跳进度");
const e = agentGlance(base, null, "正在执行 rg");
ok(e.line === "正在执行 rg" && e.ratio === undefined && e.label === "工作中", "只有此刻动态时写动态, 不再只写正在回复");
const f = agentGlance(base, null);
ok(f.line === TOPIC_WORKING_LINE, "什么都没有时退回原行");
console.log(`agent-glance.check: ${n} 项通过`);
