import { agentGroupHead, agentGroups, pollAgentView, type ChatAgent, type CtxChatBot, type CtxPollAgent } from "@hx-aioa/protocol";

// 群里的 Agent 列表 (切点 ui.chat.agents.list 的 core) 的纯逻辑: 合名单, 排序, 分页; 右栏 Agent 段与 群里的 Agent 子页同一份, 自测 agent-list.check.ts

// 服务端 GET /chats/{c}/ctx 一次给全量, 没有游标; 按页增量展开, 免得一次挂上几十个带额度与进度条的行
export const AGENT_PAGE = 20;
// 未量过的行按两行字的 sm 行估高, 滚动条才稳; 行间距同 KitRowGroup (ItemGroup gap-0.5)
export const AGENT_ROW_PX = 56;
export const AGENT_ROW_GAP = 2;
// 段内滚动的最大高度: 右栏约露 6 行, 不把群成员挤出首屏; 子页占大半屏
export const AGENT_VIEW_PX = { rail: 360, page: 640 } as const;
export type AgentListVariant = keyof typeof AGENT_VIEW_PX;

export type AgentEntry = { key: string; type: "poll"; poll: CtxPollAgent; agent?: ChatAgent } | { key: string; type: "bot"; bot: CtxChatBot };

/**
 * 定时巡群在前, 外接 Agent 按已接入在前 (同 @ 候选与旧右栏); 定时巡群以共享名单为准 (成员也拿得到), 管理名单 (meta.agents, 只有群主拿得到) 里同一来源的带上完整资料给 "管理";
 * 共享名单还没到时退回管理名单; 外接读取关了不列外接 (同旧子页)。
 */
export function agentEntries(polls: readonly CtxPollAgent[] | undefined, bots: readonly CtxChatBot[] | undefined, agents: readonly ChatAgent[] = [], ctxOff = false): AgentEntry[] {
  const full = new Map(agents.map((a) => [a.sourceId, a]));
  const shared = polls?.length ? polls : agents.map((a) => pollAgentView(a, {}));
  const seen = new Set<string>();
  const out: AgentEntry[] = [];
  for (const p of shared) {
    if (seen.has(p.sourceId)) continue;
    seen.add(p.sourceId);
    const agent = full.get(p.sourceId);
    out.push({ key: p.sourceId, type: "poll", poll: p, ...(agent ? { agent } : {}) });
  }
  if (ctxOff) return out;
  const sorted = [...(bots ?? [])].sort((a, b) => Number(b.joined) - Number(a.joined));
  for (const b of sorted) if (!seen.has(b.id)) (seen.add(b.id), out.push({ key: b.id, type: "bot", bot: b }));
  return out;
}

export type AgentPage = { shown: number; more: boolean; paged: boolean };

/** 展开了 pages 页时画前几个, 还有没有下一页; paged: 总数超过一页 (到底时才写 "已显示全部")。 */
export function agentPage(total: number, pages: number): AgentPage {
  const shown = Math.min(total, Math.max(1, pages) * AGENT_PAGE);
  return { shown, more: shown < total, paged: total > AGENT_PAGE };
}

/** 到底时的一句, 只在分过页时写。 */
export const agentsEndLine = (total: number): string => `已显示全部 ${total} 个`;

// 分组组头 (#877, 切点 ui.chat.agents.group 的 core 是协议 agentGroups): 自助接入的 Agent 按分组成块, 有分组时没分组的 (含定时巡群) 收进最后一组 "未分组 (N)"; 组头点一下折叠
export type AgentHead = { key: string; type: "head"; label: string; open: boolean };
// more: 组头没写的分组段 (用途, 账号), 接在行的次行 (切点 ui.chat.agents.line)
export type AgentRow = AgentEntry & { more?: string };
export type AgentListRow = AgentRow | AgentHead;
const HEAD_PREFIX = "group:";

/** 画成的行: 没有组时与 entries 一样; 有组时各组 (组头 + 展开时的组内行), 最后一组是未分组 (定时巡群在前)。 */
export function agentRows(entries: readonly AgentEntry[], folded: ReadonlySet<string>): AgentListRow[] {
  const { groups, rest } = agentGroups(entries, (e) => (e.type === "bot" ? e.bot.group : undefined));
  const out: AgentListRow[] = [...rest];
  for (const g of groups) {
    const key = `${HEAD_PREFIX}${g.key}`;
    const open = !folded.has(key);
    out.push({ key, type: "head", label: agentGroupHead(g), open });
    if (open) out.push(...g.items.map((e) => (g.more ? { ...e, more: g.more } : e)));
  }
  return out;
}
