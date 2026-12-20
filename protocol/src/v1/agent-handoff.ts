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
export const ERR_REGISTER_PERM = "这把令牌没有自助接入权限, 请颁发人在接入窗口的权限里勾上 自助接入新 Agent";

// 拼进接入语的时机: 第一次代发接入说明, 或桥接重置 (#811)
export type HandoffCause = "connect" | "reset";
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

// 两端 "群里的 Agent" 列表分组 (切点 ui.chat.agents.group 的 core): 按分组成块, 没分组的不加组头排在后面; 只有一组且没有未分组的不加组头
export const POINT_AGENTS_GROUP = "ui.chat.agents.group";
export type AgentGroupBlock<T> = { key: string; label: string; items: T[] };
export type AgentGrouped<T> = { groups: AgentGroupBlock<T>[]; rest: T[] };
export function agentGroups<T>(items: readonly T[], groupOf: (t: T) => CtxAgentGroup | undefined): AgentGrouped<T> {
  const blocks = new Map<string, AgentGroupBlock<T>>();
  const rest: T[] = [];
  for (const t of items) {
    const g = groupOf(t);
    if (!g) {
      rest.push(t);
      continue;
    }
    const key = agentGroupKey(g);
    const b = blocks.get(key) ?? { key, label: agentGroupLabel(g), items: [] };
    b.items.push(t);
    blocks.set(key, b);
  }
  const groups = [...blocks.values()];
  if (groups.length === 1 && !rest.length) return { groups: [], rest: groups[0]!.items };
  return { groups, rest };
}
export const agentGroupHead = (b: AgentGroupBlock<unknown>): string => `${b.label} (${b.items.length})`;
