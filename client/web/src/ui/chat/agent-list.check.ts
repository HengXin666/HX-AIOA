// 群里的 Agent 列表 (切点 ui.chat.agents.list) 的合名单, 排序与分页自测: node --import tsx client/web/src/ui/chat/agent-list.check.ts (不进应用包)
import { agentLine, botTrigger, pollTrigger, type ChatAgent, type CtxChatBot, type CtxPollAgent } from "@hx-aioa/protocol";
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

// 分组组头 (#877): 各组组头 + 组内, 有分组时没分组的 (含定时巡群) 收进最后一组 "未分组 (N)"; 组头只写区分得开的项目, 其余段接在行上; 折叠的组只留组头; 只有一组时不加组头
const grp = (i: number, project: string): CtxChatBot => ({ ...bot(i), group: { project, purpose: "写", account: "a" } }) as CtxChatBot;
const ge = agentEntries([poll], [grp(1, "甲"), bot(2), grp(3, "乙"), grp(4, "甲")], [full]);
const rows = agentRows(ge, new Set());
ok(rows.map((r) => (r.type === "head" ? `[${r.label}]` : r.key)).join() === "[甲 (2)],ctx:b1,ctx:b4,[乙 (1)],ctx:b3,[未分组 (2)],agent:k1,ctx:b2", "组头与顺序, 未分组收在最后一组");
ok(rows.every((r) => r.type === "head" || (r.key === "agent:k1" || r.key === "ctx:b2" ? !r.more : r.more === "写 · a")), "组头没写的段接在行上");
const heads = rows.filter((r) => r.type === "head");
const under = (i: number) => {
  const next = rows.findIndex((r, j) => j > i && r.type === "head");
  return (next < 0 ? rows.length : next) - i - 1;
};
ok(heads.every((h) => Number(/\((\d+)\)$/.exec(h.label)?.[1]) === under(rows.indexOf(h))), "组头数目与组内行数对得上");
const head = rows.find((r) => r.type === "head")!;
ok(agentRows(ge, new Set([head.key])).map((r) => (r.type === "head" ? `[${r.label}]` : r.key)).join() === "[甲 (2)],[乙 (1)],ctx:b3,[未分组 (2)],agent:k1,ctx:b2", "折叠的组只留组头");
ok(agentRows(agentEntries([], [grp(1, "甲"), grp(2, "甲")]), new Set()).every((r) => r.type !== "head"), "只有一组不加组头");
ok(agentRows(agentEntries([poll], [grp(1, "甲"), grp(2, "甲")]), new Set()).filter((r) => r.type === "head").length === 2, "一组加定时巡群: 两个组头");
ok(agentRows(agentEntries([], [bot(1), bot(2)]), new Set()).length === 2, "没有分组时与原名单一样");

// 行的次行 (切点 ui.chat.agents.line): 接入人 · 类型 · 触发方式, 与安卓 AgentLineTest 同样的字
ok(agentLine({ who: "小红", kind: "cloud-user", trigger: botTrigger({ mode: "bridge", canMention: true }), more: "主账号" }) === "小红 接入 · 云 Agent · 桥接 · 主账号", "外接令牌的次行");
ok(agentLine({ who: "我", kind: "local", trigger: botTrigger({ canMention: true }) }) === "我 接入 · 本地 Agent · @ 触发", "没给 mode 按能不能 @ 推");
ok(agentLine({ who: "群主", kind: "cloud-poll", trigger: pollTrigger(true) }) === "群主 接入 · 云 Agent · 定时巡群 · 即时收 @", "定时巡群的次行");
ok(agentLine({ who: "小雨", trigger: "" }) === "小雨 接入 · Agent", "认不出种类写 Agent");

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
