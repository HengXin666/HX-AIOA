import { CLOUD_AGENT_CODE, type CloudAgent, type CloudAgentAccount, type CloudAgentGroup, type CloudAgentGroupChange, type CloudAgentGroupPatch, type CloudAgentWorkspace } from "@hx-aioa/protocol";
import { ApiFail } from "../http";

type Obj = Record<string, unknown>;
type MetaBot = { matchHandle: string; name: string; groupId: string; pinned?: boolean };
export type MetaBody = { groups: CloudAgentGroup[]; bots: MetaBot[]; removeEmptyGroups: boolean };

const obj = (v: unknown): Obj => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Obj) : {});
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const rows = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(obj) : []);
const conflict = (text: string) => new ApiFail(409, CLOUD_AGENT_CODE, text);

function account(raw: Obj): CloudAgentAccount {
  const id = str(raw.id);
  return { id, name: str(raw.displayName) || str(raw.handle) || id, handle: str(raw.handle), status: str(raw.status) || "offline" };
}

function group(raw: Obj): CloudAgentGroup {
  return { id: str(raw.id), name: str(raw.name), ...(typeof raw.collapsed === "boolean" ? { collapsed: raw.collapsed } : {}) };
}

function agent(raw: Obj): CloudAgent {
  return {
    id: str(raw.id),
    name: str(raw.name) || str(raw.id),
    groupId: str(raw.groupId),
    accountId: str(raw.activeAccountId),
    ...(str(raw.activeSessionId) ? { sessionId: str(raw.activeSessionId) } : {}),
    ...(str(raw.activeSessionTitle) ? { sessionTitle: str(raw.activeSessionTitle) } : {}),
    ...(raw.activityBusy === true ? { status: "busy" } : {}),
    ...(str(raw.activityText) ? { activity: str(raw.activityText) } : {}),
    ...(str(raw.avatarShape) ? { avatarShape: str(raw.avatarShape) } : {}),
    ...(str(raw.avatarColor) ? { avatarColor: str(raw.avatarColor) } : {}),
    ...(typeof raw.pinned === "boolean" ? { pinned: raw.pinned } : {}),
    ...(num(raw.lastActivityAt) !== undefined ? { lastActivityAt: num(raw.lastActivityAt) } : {}),
  };
}

/** 把远端工作区收敛成通用结构: 去掉平台字段, 只保留分组, Agent 与账号。 */
export function normalizeWorkspace(raw: unknown): CloudAgentWorkspace {
  const root = obj(obj(raw).workspace ?? raw);
  return {
    groups: rows(root.groups).map(group).filter((g) => g.id && g.name),
    agents: rows(root.bots).map(agent).filter((a) => a.id),
    accounts: Object.values(obj(root.accounts)).map((a) => account(obj(a))),
    ...(num(root.updatedAtMs) !== undefined ? { updatedAt: num(root.updatedAtMs) } : {}),
  };
}

export const findAgent = (ws: CloudAgentWorkspace, id: string): CloudAgent | undefined => ws.agents.find((a) => a.id === id);
const handleOf = (ws: CloudAgentWorkspace, a: CloudAgent): string => ws.accounts.find((x) => x.id === a.accountId)?.handle ?? "";

/** 把改动叠到快照上, 先校验: 分组 id 存在, 不留空引用, 被改的 Agent 有可匹配的账号。 */
export function applyPatch(current: CloudAgentWorkspace, patch: CloudAgentGroupPatch): CloudAgentWorkspace {
  const groups = patch.groups ?? current.groups;
  const ids = new Set(groups.map((g) => g.id));
  const changes = new Map((patch.agents ?? []).map((a) => [a.id, a]));
  for (const id of changes.keys()) {
    const a = findAgent(current, id);
    if (!a) throw new ApiFail(404, "not_found", `Agent ${id} 不存在`);
    if (!handleOf(current, a)) throw conflict(`Agent ${id} 没有可匹配的账号, 远端改不了它`);
  }
  const agents = current.agents.map((a) => {
    const c = changes.get(a.id);
    return c ? { ...a, ...(c.name ? { name: c.name } : {}), ...(c.groupId ? { groupId: c.groupId } : {}), ...(c.pinned !== undefined ? { pinned: c.pinned } : {}) } : a;
  });
  // 只拦这次新造成的空引用; 远端本来就挂空的 Agent 不挡别的改动
  const had = new Set(current.groups.map((g) => g.id));
  const orphan = agents.find((a) => !ids.has(a.groupId) && (changes.has(a.id) || had.has(a.groupId)));
  if (orphan) throw conflict(`Agent ${orphan.id} 所在的分组 ${orphan.groupId} 不存在`);
  return { ...current, groups, agents };
}

/** 远端元数据接口要整组分组与全部 Agent: 按叠好的快照重建, 原有的 collapsed 与 pinned 原样带上。 */
export function metaBody(next: CloudAgentWorkspace): MetaBody {
  const groups = next.groups.map((g) => ({ id: g.id, name: g.name, ...(g.collapsed !== undefined ? { collapsed: g.collapsed } : {}) }));
  // 没有账号 handle 的 Agent 远端匹配不到, 不提交 (applyPatch 已保证被改的那几个都有)
  const bots = next.agents.flatMap((a) => {
    const handle = handleOf(next, a);
    return handle ? [{ matchHandle: handle, name: a.name, groupId: a.groupId, ...(a.pinned !== undefined ? { pinned: a.pinned } : {}) }] : [];
  });
  return { groups, bots, removeEmptyGroups: false };
}

export function addGroupPatch(current: CloudAgentWorkspace, id: string, name: string): CloudAgentGroupPatch {
  if (current.groups.some((g) => g.name === name)) throw conflict("分组名已存在");
  return { groups: [...current.groups, { id, name }] };
}

/** 单个分组改名与 / 或折叠 (折叠状态跨设备同步, 原样写回云端)。 */
export function renameGroupPatch(current: CloudAgentWorkspace, id: string, change: CloudAgentGroupChange): CloudAgentGroupPatch {
  if (!current.groups.some((g) => g.id === id)) throw new ApiFail(404, "not_found", "分组不存在");
  const { name, collapsed } = change;
  if (name && current.groups.some((g) => g.id !== id && g.name === name)) throw conflict("分组名已存在");
  return { groups: current.groups.map((g) => (g.id === id ? { ...g, ...(name ? { name } : {}), ...(collapsed !== undefined ? { collapsed } : {}) } : g)) };
}

export function removeGroupPatch(current: CloudAgentWorkspace, id: string): CloudAgentGroupPatch {
  if (!current.groups.some((g) => g.id === id)) throw new ApiFail(404, "not_found", "分组不存在");
  if (current.agents.some((a) => a.groupId === id)) throw conflict("分组里还有 Agent, 不能删除");
  if (current.groups.length <= 1) throw conflict("至少保留一个分组");
  return { groups: current.groups.filter((g) => g.id !== id) };
}
