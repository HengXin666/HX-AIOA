import { API_V1 } from "./constants";
import { AGENT_MEMORY_MAX } from "./presence";
import type { AgentProduct, CtxGrant } from "./ctx";

// 自助接入 (#877, 切点 agent.register.allow / agent.register.group): 带 register 权限的外接令牌调一次就给自己接进范围内的群, 拿到一把子令牌
export const PATH_CTX_REGISTER = `${API_V1}/ctx/register`;
// 交接包 (#877, 切点 agent.handoff.save / agent.handoff.inject): 外接令牌读写自己的一份, 新开对话或重置 (#811) 时拼进接入语
export const PATH_CTX_HANDOFF = `${API_V1}/ctx/handoff`;

// 分组是 Agent 的属性 (项目, 用途, 账号), 两端列表按它折叠 (切点 ui.chat.agents.group)
export type CtxAgentGroup = { project: string; purpose: string; account: string };
export const AGENT_GROUP_FIELD_MAX = 32;
export const AGENT_GROUP_NONE = "未注明";
const GROUP_SEP = " · ";
export const agentGroupKey = (g: CtxAgentGroup): string => [g.project, g.purpose, g.account].join("\u0000");
export const agentGroupLabel = (g: CtxAgentGroup): string => [g.project, g.purpose, g.account].join(GROUP_SEP);
/** 自报字段归一: 去首尾空白, 合并空白, 截到 AGENT_GROUP_FIELD_MAX; 空为 undefined。 */
export const groupField = (v: unknown): string | undefined => (typeof v === "string" ? v.trim().replace(/\s+/g, " ").slice(0, AGENT_GROUP_FIELD_MAX) || undefined : undefined);

// room: 接进哪个群 (要在父令牌范围内); 不给时沿用父令牌的范围
export type CtxRegisterReq = { name: string; purpose?: string; project?: string; account?: string; product?: AgentProduct; room?: string };
export type CtxRegistered = { grant: CtxGrant; token: string; group: CtxAgentGroup };
// 接入人管子接入 (#1241, 切点 agent.grant.delegate): 带 register 的令牌列出并改自己接进来的子接入 (名字, 范围, 权限); 不能改自己, 放权不超过自己
export const PATH_CTX_CHILDREN = `${API_V1}/ctx/grants`;
export const PATH_CTX_CHILD = `${API_V1}/ctx/grants/{id}`;
export type CtxChildren = { grants: CtxGrant[] };
export const ERR_DELEGATE_SELF = "不能改自己这把令牌; 范围与权限只能由接你进来的人改";
export const ERR_DELEGATE_PERMS = "给子接入的权限不能超过你自己这把令牌的";
export const ERR_DELEGATE_SCOPE = "子接入的新范围要在你自己这把令牌的范围之内";
export const ERR_DELEGATE_KEYS = "只能改名字 (name), 范围 (scope) 与权限 (perms)";
// register 权限在两端的说法, 用户语言; 切点 ui.ctx.grant.perms: 令牌页每张令牌卡的权限行与接入窗口高级设置的权限勾选项 (core: 照 CTX_PERM_LABEL 列, register 默认不勾)
export const POINT_CTX_GRANT_PERMS = "ui.ctx.grant.perms";
export const REGISTER_PERM_LABEL = "可自助接入群";
export const ERR_REGISTER_PERM = `这把令牌没有自助接入权限, 请颁发人在接入窗口的权限里勾上 ${REGISTER_PERM_LABEL}`;
// 自助接入后在目标群说的一句 (切点 agent.register.notice 的 core): 群成员都看得到, 不响铃
export const POINT_REGISTER_NOTICE = "agent.register.notice";
export const registerNoticeText = (name: string, parent: string, group: CtxAgentGroup): string => `${name} 经 ${parent} 自助接入了本群, 归入 ${agentGroupLabel(group)}`;

// 拼进接入语的时机: 第一次代发接入说明, 桥接重置 (#811), 或无损替换 (#2153, 带最近几回合续接摘要)
export type HandoffCause = "connect" | "reset" | "replace";
export const HANDOFF_PARTS = ["progress", "conclusions", "todos", "memory"] as const;
export type HandoffPart = (typeof HANDOFF_PARTS)[number];
export const HANDOFF_PART_LABEL: Record<HandoffPart, string> = { progress: "当前进度", conclusions: "关键结论", todos: "待办", memory: "长期记忆" };
export type CtxHandoff = Record<HandoffPart, string> & { updated: number };
export type CtxHandoffPatch = Partial<Record<HandoffPart, string>>;
// 四段合计上限同 Agent 记忆 (同一张表)
export const HANDOFF_MAX = AGENT_MEMORY_MAX;
export const HANDOFF_EMPTY: CtxHandoff = { progress: "", conclusions: "", todos: "", memory: "", updated: 0 };
export const handoffSize = (h: CtxHandoffPatch): number => HANDOFF_PARTS.reduce((n, p) => n + (h[p]?.length ?? 0), 0);
export const handoffBlank = (h: CtxHandoff | null | undefined): boolean => !h || HANDOFF_PARTS.every((p) => !h[p].trim());
/** 只合并给了的段 (空字符串清掉那段), 其余保留。 */
export function handoffMerge(cur: CtxHandoff | null, patch: CtxHandoffPatch, now: number): CtxHandoff {
  const out: CtxHandoff = { ...(cur ?? HANDOFF_EMPTY), updated: now };
  for (const p of HANDOFF_PARTS) if (typeof patch[p] === "string") out[p] = patch[p]!.trim();
  return out;
}
/** 给 Agent 读的纯文本: 有内容的段, 段名作小标题。 */
export const handoffText = (h: CtxHandoff): string =>
  HANDOFF_PARTS.filter((p) => h[p].trim())
    .map((p) => `### ${HANDOFF_PART_LABEL[p]}\n${h[p].trim()}`)
    .join("\n\n");

// 两端列 Agent 的每个列表 (Web 右栏成员页签 / 群里的 Agent 子页, 安卓群资料 / 成员与 Agent) 的分组 (切点 ui.chat.agents.group 的 core):
// 按分组成块; 有分组时没分组的 (含定时巡群) 统一收进最后一组 "未分组 (N)", 组数与行数对得上; 没有分组, 或只有一组且没有未分组的, 不加组头
// 组头只写区分得开的最短前缀 (先项目, 撞了再加用途, 账号), 缺的段 (空或 "未注明") 省略; 其余的段 (more) 放行内次要字 (切点 ui.chat.agents.line)
export const POINT_AGENTS_GROUP = "ui.chat.agents.group";
export const AGENT_GROUP_REST = "未分组";
export const AGENT_GROUP_REST_KEY = "rest";
export type AgentGroupBlock<T> = { key: string; label: string; items: T[]; count: number; more: string; rest?: boolean };
export type AgentGrouped<T> = { groups: AgentGroupBlock<T>[]; rest: T[] };
/** 组的有效段: 去掉空与 "未注明"。 */
export const agentGroupParts = (g: CtxAgentGroup): string[] => [g.project, g.purpose, g.account].filter((p) => p && p !== AGENT_GROUP_NONE);
/** outside: 列表外另画的未分组项个数 (如安卓群资料里另画的定时巡群), 计进 "未分组" 的数目。 */
export function agentGroups<T>(items: readonly T[], groupOf: (t: T) => CtxAgentGroup | undefined, outside = 0): AgentGrouped<T> {
  const blocks = new Map<string, { parts: string[]; items: T[] }>();
  const rest: T[] = [];
  for (const t of items) {
    const g = groupOf(t);
    if (!g) {
      rest.push(t);
      continue;
    }
    const key = agentGroupKey(g);
    const b = blocks.get(key) ?? { parts: agentGroupParts(g), items: [] };
    b.items.push(t);
    blocks.set(key, b);
  }
  if (!blocks.size || (blocks.size === 1 && !rest.length && !outside)) return { groups: [], rest: [...blocks.values()].flatMap((b) => b.items).concat(rest) };
  const all = [...blocks.values()].map((b) => b.parts.join(GROUP_SEP));
  const groups: AgentGroupBlock<T>[] = [...blocks].map(([key, b]) => {
    // 最短前缀: 与别的组前缀撞了就多带一段
    let n = 1;
    while (n < b.parts.length && all.filter((x) => x.split(GROUP_SEP).slice(0, n).join(GROUP_SEP) === b.parts.slice(0, n).join(GROUP_SEP)).length > 1) n++;
    return { key, label: b.parts.slice(0, n).join(GROUP_SEP) || AGENT_GROUP_NONE, items: b.items, count: b.items.length, more: b.parts.slice(n).join(GROUP_SEP) };
  });
  if (rest.length || outside) groups.push({ key: AGENT_GROUP_REST_KEY, label: AGENT_GROUP_REST, items: rest, count: rest.length + outside, more: "", rest: true });
  return { groups, rest: [] };
}
export const agentGroupHead = (b: AgentGroupBlock<unknown>): string => `${b.label} (${b.count})`;
