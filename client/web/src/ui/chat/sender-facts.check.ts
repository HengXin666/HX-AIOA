// 资料卡事实行自测: node --import tsx client/web/src/ui/chat/sender-facts.check.ts (不进应用包)
import type { ChatAgent } from "@hx-aioa/protocol";
import { agentFacts, spoke, spokeFact } from "./sender-facts";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}

const when = (ts: number) => `t${ts}`;
const msg = (id: string, ts: number, deleted?: boolean) => ({ ts, source: { id }, ...(deleted ? { deleted: { mode: "recall" } } : {}) });
const items = [msg("user:u2", 10), msg("user:u1", 20), msg("user:u2", 30), msg("user:u2", 40, true)];

ok(spoke(items, "user:u2").count === 2 && spoke(items, "user:u2").last === 30, "数条数与最近一次, 撤回的不算");
ok(spoke(items, "user:u9").count === 0 && spoke(items, "user:u9").last === undefined, "没发过");
ok(spokeFact({ count: 2, last: 30 }, false, when).value === "2 条 · 最近 t30", "条数与最近一次");
ok(spokeFact({ count: 2, last: 30 }, true, when).value === "2+ 条 · 最近 t30", "还有更早的没加载时加 +");
ok(spokeFact({ count: 0 }, true, when).value === "已加载的消息里没有", "没加载完时不说没发过");
ok(spokeFact({ count: 0 }, false, when).value === "还没发过言", "全部加载了才说没发过");

const NOW = Date.UTC(2026, 11, 5, 12, 0, 0);
const agent: ChatAgent = { keyId: "k1", sourceId: "agent:k1", name: "构建机器人", reads: ["1105", "1106"], created: 100, active: 500, joined: 300 };
const facts = agentFacts(agent, "1105", (c) => (c === "1106" ? "发版群" : c), when, NOW);
ok(facts[0]!.value === "本群, 发版群", "可读的群列出本群以外的名字");
ok(facts[1]!.value === "t500" && facts[2]!.value === "t100", "最近活跃取 active 与 joined 较新的, 接入时间");
ok(facts[3]!.value === "群主" && facts.length === 4, "接入者是群主, 没有定时就不写下次触发");
ok(agentFacts({ ...agent, plugin: "github" }, "1105", String, when, NOW)[3]!.value === "插件 github", "插件装的写插件");
ok(agentFacts({ ...agent, reads: ["1105"], active: undefined, joined: undefined }, "1105", String, when, NOW)[1]!.value === "还没报到", "没报到");
ok(agentFacts({ ...agent, reads: ["1105"] }, "1105", String, when, NOW)[0]!.value === "只有本群", "只读本群");
const timed = agentFacts({ ...agent, trigger: { expr: "every 1h", at: NOW - 30 * 60_000 }, lastRun: NOW - 30 * 60_000 }, "1105", String, when, NOW);
ok(timed[4]!.label === "下次触发" && timed[4]!.value === `t${NOW + 30 * 60_000}`, "间隔写法按上次运行推下一次");
ok(agentFacts({ ...agent, trigger: { expr: "乱写", at: NOW } }, "1105", String, when, NOW)[4]!.value === "看不懂 乱写", "看不懂的表达式如实说");

console.log(`资料卡事实行自测通过 ${n} 项`);
