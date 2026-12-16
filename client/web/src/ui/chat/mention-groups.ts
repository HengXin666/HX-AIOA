import { MENTION_AGENTS_LABEL, type AgentFace } from "@hx-aioa/protocol";

// @ 选择器的候选与分组 (#661, 对标微信 / QQ 群 @): 只列本群, 分三段: 全体在最上面不带组头, Agent (本群收 @ 的, 与右栏同一批, 规则见协议 ctxBotMentionable; 云 / 本地写在备注), 群成员 (按账号 id 去重);
// 不按部门, 项目或工作区分组, 同一个人只出现一次
export type CandidateKind = "all" | "agent" | "bot" | "user";
export type Candidate = { id: string; name: string; kind: CandidateKind; avatar?: string; face?: AgentFace; note?: string };
// label 为空的组不画组头 (全体)
export type CandidateGroup = { key: string; label: string; items: Candidate[] };
export type CandidateInput = { head: readonly Candidate[]; bots: readonly Candidate[]; users: readonly Candidate[] };

export const AGENTS_LABEL = MENTION_AGENTS_LABEL;
export const MEMBERS_LABEL = "群成员";
const PER_GROUP = 6;

const match = (q: string) => {
  const k = q.toLowerCase();
  return (c: Candidate) => c.name.toLowerCase().includes(k);
};

/** 同一个 id 只留第一个 (成员按页取, 翻页与重取可能重复)。 */
const uniq = (cs: readonly Candidate[]): Candidate[] => {
  const seen = new Set<string>();
  return cs.filter((c) => !seen.has(c.id) && !!seen.add(c.id));
};

/** 按输入过滤后分组; 空组去掉, 每组最多 PER_GROUP 个。 */
export function groupCandidates({ head, bots, users }: CandidateInput, q: string): CandidateGroup[] {
  const hit = match(q);
  const groups: CandidateGroup[] = [
    { key: "head", label: "", items: head.filter((c) => c.kind === "all" && hit(c)) },
    { key: "agents", label: AGENTS_LABEL, items: uniq([...head.filter((c) => c.kind === "agent"), ...bots]).filter(hit) },
    { key: "users", label: MEMBERS_LABEL, items: uniq(users).filter(hit) },
  ];
  return groups.filter((g) => g.items.length).map((g) => ({ ...g, items: g.items.slice(0, PER_GROUP) }));
}

/** 键盘上下选按显示顺序走一遍; key 带组名。 */
export const flatten = (groups: readonly CandidateGroup[]): { key: string; c: Candidate }[] => groups.flatMap((g) => g.items.map((c) => ({ key: `${g.key}/${c.id}`, c })));
