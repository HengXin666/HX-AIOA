// 群里的 Agent 列表 (切点 ui.chat.agents.list) 的合名单, 排序与分页自测: node --import tsx client/web/src/ui/chat/agent-list.check.ts (不进应用包)
import type { ChatAgent, CtxChatBot, CtxPollAgent } from "@hx-aioa/protocol";
import { AGENT_PAGE, AGENT_VIEW_PX, agentEntries, agentPage, agentRows, agentsEndLine } from "./agent-list-model";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
const bot = (i: number, joined = true): CtxChatBot => ({ id: `ctx:b${i}`, name: `B${i}`, label: `B${i}`, kind: "local", face: {}, issuer: { id: "u1", name: "甲" }, canMention: true, joined }) as CtxChatBot;
const poll: CtxPollAgent = { name: "Codex 早报", sourceId: "agent:k1", face: {} };
const full = { keyId: "k1", sourceId: "agent:k1", name: "Codex 早报", reads: [] } as unknown as ChatAgent;

// 合名单与排序
const es = agentEntries([poll], [bot(1, false), bot(2), bot(3)], [full]);
ok(es[0]?.type === "poll" && es[0].agent === full, "定时巡群在前, 管理名单里同一来源的带上完整资料");
ok(es.slice(1).map((e) => e.key).join() === "ctx:b2,ctx:b3,ctx:b1", "外接按已接入在前, 同组保持原顺序");
ok(agentEntries([poll], [bot(1)], []).every((e) => e.type !== "poll" || !e.agent), "成员拿不到管理名单: 定时巡群行没有完整资料 (不给 管理)");
ok(agentEntries(undefined, [], [full])[0]?.type === "poll", "共享名单还没到时退回管理名单");
ok(agentEntries([poll, poll], [bot(1), bot(1)]).length === 2, "同一来源 / 同一令牌只列一次");
ok(agentEntries([poll], [bot(1)], [], true).length === 1, "外接读取关了不列外接");

// 分组组头 (#877): 定时巡群在前, 各组组头 + 组内, 没分组的在后; 折叠的组只留组头; 只有一组时不加组头
const grp = (i: number, project: string): CtxChatBot => ({ ...bot(i), group: { project, purpose: "写", account: "a" } }) as CtxChatBot;
const ge = agentEntries([poll], [grp(1, "甲"), bot(2), grp(3, "乙"), grp(4, "甲")], [full]);
const rows = agentRows(ge, new Set());
ok(rows.map((r) => (r.type === "head" ? `[${r.label}]` : r.key)).join() === "agent:k1,[甲 · 写 · a (2)],ctx:b1,ctx:b4,[乙 · 写 · a (1)],ctx:b3,ctx:b2", "组头与顺序");
const head = rows.find((r) => r.type === "head")!;
ok(agentRows(ge, new Set([head.key])).map((r) => r.key).join() === `agent:k1,${head.key},${rows[4]!.key},ctx:b3,ctx:b2`, "折叠的组只留组头");
ok(agentRows(agentEntries([], [grp(1, "甲"), grp(2, "甲")]), new Set()).every((r) => r.type !== "head"), "只有一组不加组头");
ok(agentRows(agentEntries([], [bot(1), bot(2)]), new Set()).length === 2, "没有分组时与原名单一样");

// 分页: 一次给全量, 按页增量展开
const many = 60;
ok(agentPage(many, 1).shown === AGENT_PAGE && agentPage(many, 1).more, "第一页只画一页, 还有下一页");
ok(agentPage(many, 2).shown === 2 * AGENT_PAGE, "滚到底展开第二页");
const last = agentPage(many, Math.ceil(many / AGENT_PAGE));
ok(last.shown === many && !last.more && last.paged, "展开到底: 全画, 没有下一页, 写到底");
ok(agentPage(many, 99).shown === many, "多翻也不超过总数");
ok(agentPage(3, 0).shown === 3 && !agentPage(3, 1).more && !agentPage(3, 1).paged, "不满一页: 全画, 不写到底");
ok(agentPage(0, 1).shown === 0 && !agentPage(0, 1).more, "没有 Agent");
ok(agentsEndLine(many) === "已显示全部 60 个", "到底的一句写总数");
ok(AGENT_VIEW_PX.rail < AGENT_VIEW_PX.page, "右栏段高小于子页");

console.log(`agent-list: ${n} 项通过`);
