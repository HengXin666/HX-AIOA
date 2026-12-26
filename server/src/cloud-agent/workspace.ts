import { CLOUD_AGENT_CODE, CLOUD_AGENT_GROUP_DEPTH_MAX, CLOUD_AGENT_LOCAL_LOCK_LEAF, CLOUD_AGENT_ROOT_GROUPS, type CloudAgent, type CloudAgentAccount, type CloudAgentGroup, type CloudAgentGroupChange, type CloudAgentGroupPatch, type CloudAgentWorkspace } from "@hx-aioa/protocol";
import { ApiFail } from "../http";

type Obj = Record<string, unknown>;
type MetaBot = { matchHandle: string; name: string; groupId: string; pinned?: boolean };
export type MetaBody = { groups: CloudAgentGroup[]; bots: MetaBot[]; removeEmptyGroups: boolean };

const obj = (v: unknown): Obj => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Obj) : {});
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
/** 账号的平台 (#906): BotArk 的账号与工作区接口给 platformId, 也收 platform; 小写 (如 hark) */
export const platformOf = (raw: Obj): string => (str(raw.platform) || str(raw.platformId)).toLowerCase();
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const rows = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(obj) : []);
const conflict = (text: string) => new ApiFail(409, CLOUD_AGENT_CODE, text);

function account(raw: Obj): CloudAgentAccount {
  const id = str(raw.id);
  return { id, name: str(raw.displayName) || str(raw.handle) || id, handle: str(raw.handle), status: str(raw.status) || "offline", ...(platformOf(raw) ? { platform: platformOf(raw) } : {}), ...(raw.localLocked === true ? { localLocked: true } : {}) };
}

function group(raw: Obj): CloudAgentGroup {
  const order = num(raw.order);
  return { id: str(raw.id), name: str(raw.name), ...(typeof raw.collapsed === "boolean" ? { collapsed: raw.collapsed } : {}), ...(str(raw.parentId) ? { parentId: str(raw.parentId) } : {}), ...(order !== undefined ? { order } : {}), ...(raw.localLocked === true ? { localLocked: true } : {}), ...(raw.localUsage === true ? { localUsage: true } : {}) };
}

/** 分组的远端写法: 只带有值的字段。 */
export const groupBody = (g: CloudAgentGroup): CloudAgentGroup => ({ id: g.id, name: g.name, ...(g.collapsed !== undefined ? { collapsed: g.collapsed } : {}), ...(g.parentId ? { parentId: g.parentId } : {}), ...(g.order !== undefined ? { order: g.order } : {}), ...(g.localLocked ? { localLocked: true } : {}), ...(g.localUsage ? { localUsage: true } : {}) });

/** 分组本身或祖先链上有 localLocked / 「本地锁定」组 (含「本地锁定」叶子与其下子组)。 */
export function groupLocalLocked(groups: CloudAgentGroup[], groupId: string | undefined): boolean {
  const byId = new Map(groups.map((g) => [g.id, g]));
  const seen = new Set<string>();
  for (let g = groupId ? byId.get(groupId) : undefined; g && !seen.has(g.id); g = g.parentId ? byId.get(g.parentId) : undefined) {
    seen.add(g.id);
    if (g.localLocked === true || g.name === CLOUD_AGENT_LOCAL_LOCK_LEAF) return true;
  }
  return false;
}

/** 命中任一锁定信号即本地锁定: 账号/Agent localLocked、分组链 localLocked 或「本地锁定」、handle ∈ workspace.localLocks。 */
export function isLocalLockedAgent(ws: CloudAgentWorkspace, target: { groupId?: string; accountId?: string; localLocked?: boolean }): boolean {
  if (target.localLocked === true) return true;
  if (groupLocalLocked(ws.groups, target.groupId)) return true;
  const acc = ws.accounts.find((x) => x.id === target.accountId);
  if (acc?.localLocked === true) return true;
  const handle = (acc?.handle ?? "").trim().toLowerCase();
  return !!handle && (ws.localLocks ?? []).some((h) => h.trim().toLowerCase() === handle);
}

export const CODE_ACCOUNT_LOCKED_LOCAL_ONLY = "account_locked_local_only";

/** 锁定账号禁止远程调度的 403 错误 (文案带 handle 与「仅本地使用」「本地锁定」)。 */
export function localLockedError(ws: CloudAgentWorkspace, target: { agentId?: string; groupId?: string; accountId?: string }): ApiFail {
  const acc = ws.accounts.find((x) => x.id === target.accountId);
  const label = acc?.handle || acc?.name || target.agentId || target.accountId || "";
  return new ApiFail(403, CODE_ACCOUNT_LOCKED_LOCAL_ONLY, `账号 ${label} 已标记仅本地使用（本地锁定/本地使用中），禁止远程调度、发消息与桥接；请改用 AIOA使用中/未使用 下的其它 Agent 或网页会话`);
}

/** 查网关工作区并校验目标 Agent 不是本地锁定账号, 是则抛 403 account_locked_local_only。 */
export async function assertNotLocalLocked(svc: { workspace(id: string): Promise<CloudAgentWorkspace> }, gateway: string, target: { agentId?: string; accountId?: string }): Promise<void> {
  if (typeof svc?.workspace !== "function") return;
  const ws = await svc.workspace(gateway);
  const a = target.agentId ? ws.agents.find((x) => x.id === target.agentId) : undefined;
  const accountId = target.accountId || a?.accountId || undefined;
  if (a && isLocalLockedAgent(ws, a)) throw localLockedError(ws, { ...target, groupId: a.groupId, accountId: accountId ?? a.accountId });
  if (!a && accountId && isLocalLockedAgent(ws, { accountId })) throw localLockedError(ws, { ...target, accountId });
}

/** 元数据整组提交时必须保留的分组 id: 「本地锁定」叶子、localLocked / localUsage 组 (祖先由 pruneEmptyGroups 连带保留)。 */
export function localLockKeepGroupIds(groups: CloudAgentGroup[]): string[] {
  return groups.filter((g) => g.name === CLOUD_AGENT_LOCAL_LOCK_LEAF || g.localLocked === true || g.localUsage === true).map((g) => g.id);
}

const [AIOA, , IDLE] = CLOUD_AGENT_ROOT_GROUPS;
const ROOT_IDS: ReadonlySet<string> = new Set(CLOUD_AGENT_ROOT_GROUPS.map((g) => g.id));
// 扁平分组按名迁到哪个一级根下, 改成什么名; 新名也收, 远端没存下 parentId 时重读仍落在同一处
const FLAT_MOVES: Record<string, { parentId: string; name: string }> = {
  "[工作区]": { parentId: IDLE.id, name: "满额度" },
  满额度: { parentId: IDLE.id, name: "满额度" },
  AIOA: { parentId: AIOA.id, name: "待命" },
  待命: { parentId: AIOA.id, name: "待命" },
  额度0: { parentId: IDLE.id, name: "额度0" },
};

/** 扁平分组迁成树 (#906): 补三个一级根, 其余一级分组按名挂到根下 (认不出的归 "未使用"); 只改 parentId 与名, id 和成员不动; 已是树就原样返回。 */
export function migrateGroups(groups: CloudAgentGroup[]): CloudAgentGroup[] {
  const flat = groups.filter((g) => !g.parentId && !ROOT_IDS.has(g.id));
  const roots = CLOUD_AGENT_ROOT_GROUPS.filter((r) => !groups.some((g) => g.id === r.id));
  if (!flat.length && !roots.length) return groups;
  const moved = groups.map((g) => {
    if (g.parentId || ROOT_IDS.has(g.id)) return g;
    const to = FLAT_MOVES[g.name] ?? { parentId: IDLE.id, name: g.name };
    return { ...g, parentId: to.parentId, name: to.name };
  });
  return [...roots.map((r, i) => ({ id: r.id, name: r.name, order: i })), ...moved];
}

const levelKey = (g: CloudAgentGroup): string => `${g.parentId ?? ""}/${g.name}`;
const sameLevel = (groups: CloudAgentGroup[]): Map<string, number> => {
  const n = new Map<string, number>();
  for (const g of groups) n.set(levelKey(g), (n.get(levelKey(g)) ?? 0) + 1);
  return n;
};

/** 树的规矩: 父分组存在, 不成环, 不超过三级, 同级不新添重名 (远端本来就有的重名不挡别的改动, #998)。 */
function checkTree(groups: CloudAgentGroup[], before: CloudAgentGroup[] = []): void {
  const byId = new Map(groups.map((g) => [g.id, g]));
  for (const g of groups) {
    let depth = 1;
    for (let p = g.parentId; p; p = byId.get(p)?.parentId) {
      if (p === g.id) throw conflict(`分组 ${g.name} 不能移到自己或自己的子分组下`);
      if (!byId.has(p)) throw conflict(`分组 ${g.name} 的上级分组 ${p} 不存在`);
      if (++depth > CLOUD_AGENT_GROUP_DEPTH_MAX) throw conflict(`分组最多 ${CLOUD_AGENT_GROUP_DEPTH_MAX} 级`);
    }
  }
  const [now, had] = [sameLevel(groups), sameLevel(before)];
  const dup = groups.find((g) => now.get(levelKey(g))! > Math.max(1, had.get(levelKey(g)) ?? 0));
  if (dup) throw conflict(`同一级下已有分组 ${dup.name}`);
}

// 不能直接放 Agent 的分组: 有子分组的, 和一级根 (一级只分使用归属, Agent 要落到下面的叶子)
const parents = (groups: CloudAgentGroup[]): Set<string> => new Set([...ROOT_IDS, ...groups.flatMap((g) => (g.parentId ? [g.parentId] : []))]);

function agent(raw: Obj): CloudAgent {
  return {
    id: str(raw.id),
    name: str(raw.name) || str(raw.id),
    groupId: str(raw.groupId),
    accountId: str(raw.activeAccountId),
    ...(raw.localLocked === true ? { localLocked: true } : {}),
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
    groups: migrateGroups(rows(root.groups).map(group).filter((g) => g.id && g.name)),
    agents: rows(root.bots).map(agent).filter((a) => a.id),
    accounts: Object.entries(obj(root.accounts)).map(([k, v]) => { const o = obj(v); return account(o.id ? o : { ...o, id: k }); }),
    ...(Array.isArray(root.localLocks) ? { localLocks: root.localLocks.map((h) => str(h)).filter(Boolean) } : {}),
    ...(num(root.updatedAtMs) !== undefined ? { updatedAt: num(root.updatedAtMs) } : {}),
    ...(num(root.groupsRev) !== undefined ? { rev: num(root.groupsRev) } : {}),
  };
}

export const findAgent = (ws: CloudAgentWorkspace, id: string): CloudAgent | undefined => ws.agents.find((a) => a.id === id);
const handleOf = (ws: CloudAgentWorkspace, a: CloudAgent): string => ws.accounts.find((x) => x.id === a.accountId)?.handle ?? "";

/** 把改动叠到快照上, 先校验: 分组树合法, 分组 id 存在, 不留空引用, 不新添挂在非叶子分组上的 Agent, 被改的 Agent 有可匹配的账号。 */
export function applyPatch(current: CloudAgentWorkspace, patch: CloudAgentGroupPatch): CloudAgentWorkspace {
  const groups = patch.groups ? migrateGroups(patch.groups) : current.groups;
  if (patch.groups) checkTree(groups, current.groups);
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
  // Agent 只挂叶子分组; 远端本来就挂在非叶子上的不挡别的改动
  const was = parents(current.groups);
  const now = parents(groups);
  const inner = agents.find((a) => now.has(a.groupId) && (changes.has(a.id) || !was.has(a.groupId)));
  if (inner) throw conflict(`Agent ${inner.name} 只能放在最下一级分组里`);
  return { ...current, groups, agents };
}

/**
 * 同步时回收空分组 (#1098): 只留一级根, 有 Agent 的分组, 它们的祖先, 与本次明确新建或改名的分组 (keep);
 * 其余空壳不再提交, 配合 removeEmptyGroups 让网关把堆积的空分组一并删掉, 变空即自动回收。
 */
export function pruneEmptyGroups(groups: CloudAgentGroup[], used: Iterable<string>, keep: Iterable<string> = []): CloudAgentGroup[] {
  const byId = new Map(groups.map((g) => [g.id, g]));
  const alive = new Set<string>([...ROOT_IDS, ...keep]);
  for (const id of used) {
    for (let g = byId.get(id); g && !alive.has(g.id); g = g.parentId ? byId.get(g.parentId) : undefined) alive.add(g.id);
  }
  for (const id of [...alive]) {
    for (let g = byId.get(id); g?.parentId && !alive.has(g.parentId); g = byId.get(g.parentId)) alive.add(g.parentId);
  }
  return groups.filter((g) => alive.has(g.id));
}

/** 远端元数据接口要整组分组与全部 Agent: 按叠好的快照重建, 原有的 collapsed 与 pinned 原样带上; 空分组回收见 pruneEmptyGroups。 */
export function metaBody(next: CloudAgentWorkspace, keep: Iterable<string> = []): MetaBody {
  // 没有账号 handle 的 Agent 远端匹配不到, 不提交 (applyPatch 已保证被改的那几个都有)
  const bots = next.agents.flatMap((a) => {
    const handle = handleOf(next, a);
    return handle ? [{ matchHandle: handle, name: a.name, groupId: a.groupId, ...(a.pinned !== undefined ? { pinned: a.pinned } : {}) }] : [];
  });
  const groups = pruneEmptyGroups(next.groups, next.agents.map((a) => a.groupId), [...keep, ...localLockKeepGroupIds(next.groups)]).map(groupBody);
  return { groups, bots, removeEmptyGroups: true };
}

export function addGroupPatch(current: CloudAgentWorkspace, id: string, name: string, parentId?: string): CloudAgentGroupPatch {
  if (current.groups.some((g) => g.name === name && (g.parentId ?? "") === (parentId ?? ""))) throw conflict("分组名已存在");
  return { groups: [...current.groups, { id, name, ...(parentId ? { parentId } : {}) }] };
}

/** 单个分组改名, 折叠 (跨设备同步), 移动与排序; 一级根不能移动, 防环与同级重名由 applyPatch 统一校验。 */
export function renameGroupPatch(current: CloudAgentWorkspace, id: string, change: CloudAgentGroupChange): CloudAgentGroupPatch {
  if (!current.groups.some((g) => g.id === id)) throw new ApiFail(404, "not_found", "分组不存在");
  const { name, collapsed, parentId, order } = change;
  if (parentId !== undefined && ROOT_IDS.has(id)) throw conflict("一级分组不能移动");
  const edit = (g: CloudAgentGroup): CloudAgentGroup => {
    const parent = parentId === undefined ? g.parentId : parentId ?? undefined;
    return groupBody({ ...g, ...(name ? { name } : {}), ...(collapsed !== undefined ? { collapsed } : {}), parentId: parent, ...(order !== undefined ? { order } : {}) });
  };
  return { groups: current.groups.map((g) => (g.id === id ? edit(g) : g)) };
}

export function removeGroupPatch(current: CloudAgentWorkspace, id: string): CloudAgentGroupPatch {
  if (!current.groups.some((g) => g.id === id)) throw new ApiFail(404, "not_found", "分组不存在");
  if (ROOT_IDS.has(id)) throw conflict("一级分组不能删除");
  if (current.groups.some((g) => g.parentId === id)) throw conflict("分组下还有子分组, 不能删除");
  if (current.agents.some((a) => a.groupId === id)) throw conflict("分组里还有 Agent, 不能删除");
  if (current.groups.length <= 1) throw conflict("至少保留一个分组");
  return { groups: current.groups.filter((g) => g.id !== id) };
}

/**
 * 把 Agent 放到 一级根/下面几级名字 这条路径的末级并改名 (#906 调度接入): 路径上缺的分组按名新建 (newId 给 id),
 * 已有的同级同名直接用; 叶子与防环等规矩仍由 applyPatch 校验, 一次提交。
 */
export function placePatch(current: CloudAgentWorkspace, agentId: string, rootId: string, names: string[], name: string, newId: () => string): { patch: CloudAgentGroupPatch; groupId: string } {
  if (!current.groups.some((g) => g.id === rootId)) throw new ApiFail(404, "not_found", `一级分组 ${rootId} 不存在`);
  const groups = [...current.groups];
  let parent = rootId;
  for (const [i, n] of names.entries()) {
    // 同级重名 (#998) 时挑已有下一级的那个, 不再补建
    const same = groups.filter((g) => g.parentId === parent && g.name === n);
    const hit = same.find((g) => groups.some((c) => c.parentId === g.id && c.name === names[i + 1])) ?? same[0];
    if (hit) parent = hit.id;
    else {
      const id = newId();
      groups.push({ id, name: n, parentId: parent });
      parent = id;
    }
  }
  const added = groups.length > current.groups.length;
  return { patch: { ...(added ? { groups } : {}), agents: [{ id: agentId, groupId: parent, name }] }, groupId: parent };
}

/** 桥接失败退回原组 (#906): 原组在移走后变空已被同步回收 (#1098) 时, 按移走前的分组连祖先补建回来再移回。 */
export function restorePatch(current: CloudAgentWorkspace, was: CloudAgentGroup[], agentId: string, name: string, groupId?: string): CloudAgentGroupPatch {
  const have = new Set(current.groups.map((g) => g.id));
  const byId = new Map(was.map((g) => [g.id, g]));
  const lost: CloudAgentGroup[] = [];
  for (let g = groupId ? byId.get(groupId) : undefined; g && !have.has(g.id); g = g.parentId ? byId.get(g.parentId) : undefined) lost.unshift(g);
  return { ...(lost.length ? { groups: [...current.groups, ...lost] } : {}), agents: [{ id: agentId, name, ...(groupId ? { groupId } : {}) }] };
}
