import { CLOUD_AGENT, LOCAL_AGENT } from "./agent-kinds";

// @ 选择器的候选与分组 (#351, #399): 全体在最上面不带组头, 然后 云 Agent, 可 @ 的本地 Agent (注明谁颁发), 成员按工作区分组 (一人多工作区各出现一次)
export type CandidateKind = "all" | "agent" | "bot" | "user";
export type Candidate = { id: string; name: string; kind: CandidateKind; avatar?: string; note?: string };
export type WorkspaceMembers = { id: string; name: string; members: ReadonlySet<string> };
// label 为空的组不画组头 (全体)
export type CandidateGroup = { key: string; label: string; items: Candidate[] };
export type CandidateInput = { head: readonly Candidate[]; bots: readonly Candidate[]; users: readonly Candidate[]; workspaces: readonly WorkspaceMembers[] | null };

export const AGENTS_LABEL = CLOUD_AGENT;
export const BOTS_LABEL = LOCAL_AGENT;
export const MEMBERS_LABEL = "成员";
export const OTHERS_LABEL = "其他成员";
const PER_GROUP = 6;

const match = (q: string) => {
  const k = q.toLowerCase();
  return (c: Candidate) => c.name.toLowerCase().includes(k);
};

/** 按输入过滤后分组; 空组去掉, 每组最多 PER_GROUP 个。工作区还没读到 (null) 或没有时成员合成一组。 */
export function groupCandidates({ head, bots, users, workspaces }: CandidateInput, q: string): CandidateGroup[] {
  const hit = match(q);
  const people = users.filter(hit);
  const groups: CandidateGroup[] = [
    { key: "head", label: "", items: head.filter((c) => c.kind !== "agent" && hit(c)) },
    { key: "agents", label: AGENTS_LABEL, items: head.filter((c) => c.kind === "agent" && hit(c)) },
    { key: "bots", label: BOTS_LABEL, items: bots.filter(hit) },
  ];
  if (!workspaces?.length) groups.push({ key: "users", label: MEMBERS_LABEL, items: people });
  else {
    for (const w of workspaces) groups.push({ key: w.id, label: w.name, items: people.filter((p) => w.members.has(p.id)) });
    groups.push({ key: "others", label: OTHERS_LABEL, items: people.filter((p) => !workspaces.some((w) => w.members.has(p.id))) });
  }
  return groups.filter((g) => g.items.length).map((g) => ({ ...g, items: g.items.slice(0, PER_GROUP) }));
}

/** 键盘上下选按显示顺序走一遍; key 带组名, 同一人在两个工作区里是两项。 */
export const flatten = (groups: readonly CandidateGroup[]): { key: string; c: Candidate }[] => groups.flatMap((g) => g.items.map((c) => ({ key: `${g.key}/${c.id}`, c })));
