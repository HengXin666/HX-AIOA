// 侧栏议题树的数据 (#861, 切点 ui.chat.topic.agents): node --import tsx src/ui/shell/topic-agents.check.ts; 与安卓 TopicAgentsTest 读同一份样例
import { topicAgentCount, topicAgents, topicWorkersOf, type TopicCardMsg, type TopicNode, type TopicWorker } from "@hx-aioa/protocol";
import CASES from "../../../../../protocol/fixtures/topic-agents/cases.json";

const FX = CASES as unknown as { name: string; msgs: TopicCardMsg[]; working: TopicWorker[]; now: number; nodes: TopicNode[] }[];
let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
for (const c of FX) ok(JSON.stringify(topicAgents(c.msgs, c.working, c.now)) === JSON.stringify(c.nodes), `${c.name}: 同样例`);
const [two, gone] = FX.map((c) => c.nodes);
ok(two![0]!.agents.length === 2 && two![0]!.agents[0]!.line === "第 3/4 步 · 进度卡写成人话", "同一张卡取最新一版, 写正在做的计划项");
ok(two![0]!.agents[1]!.tone === "warning", "卡住的 Agent 警示色");
ok(two!.at(-1)!.key === "chat" && two!.at(-1)!.agents.map((a) => a.name).join() === "Muse", "在议题里的桥接 Agent 不重复, 其余单列回复群里的 @");
ok(topicAgentCount(two!) === 4 && gone!.length === 0, "做完, 待开工与太旧的不算在跑");
const W = topicWorkersOf([{ id: "u_lin", name: "林" }, { id: "ctx:g1", name: "Grok", work: { state: "working" } }, { id: "ctx:g2", name: "Muse", work: { state: "failed" } }, { id: "ctx:g3", name: "旧", until: 1 }], 10);
ok(W.map((w) => w.name).join() === "Grok", "真人在输入, 出错与过期的不算工作中的 Agent");
console.log(`topic-agents.check: ${n} 项通过`);
