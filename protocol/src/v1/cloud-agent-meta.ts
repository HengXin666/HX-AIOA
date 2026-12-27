import { ApiFail } from "./api-fail";
import { CLOUD_AGENT_ROOT_IDS as ROOT_IDS, isLocalLockedAgent, migrateGroups, platformOf } from "./cloud-agent-shape";
import { CLOUD_AGENT_CODE, CLOUD_AGENT_GROUP_DEPTH_MAX, CLOUD_AGENT_LOCAL_LOCK_LEAF, CLOUD_AGENT_ROOT_GROUPS, type CloudAgent, type CloudAgentAgentPatch, type CloudAgentGroup, type CloudAgentGroupChange, type CloudAgentGroupPatch, type CloudAgentWorkspace } from "./plugin-cloud-agent";
import { CLOUD_AGENT_UNGROUPED, CLOUD_AGENT_UNGROUPED_NAME, type CloudAccount, type CloudAccountList, type CloudProxy } from "./plugin-cloud-agent-account";

// 网关工作区元数据 (分组树, 账号名称 / 分组 / 置顶) 的改法与账号列表归一 (#906 #975 #1098); 服务端代理与客户端直连 (#1737) 同一套
type Obj = Record<string, unknown>;
type MetaBot = { matchHandle: string; name: string; groupId: string; pinned?: boolean };
export type MetaBody = { groups: CloudAgentGroup[]; bots: MetaBot[]; removeEmptyGroups: boolean };

const conflict = (text: string) => new ApiFail(409, CLOUD_AGENT_CODE, text);

/** 分组的远端写法: 只带有值的字段。 */
export const groupBody = (g: CloudAgentGroup): CloudAgentGroup => ({ id: g.id, name: g.name, ...(g.collapsed !== undefined ? { collapsed: g.collapsed } : {}), ...(g.parentId ? { parentId: g.parentId } : {}), ...(g.order !== undefined ? { order: g.order } : {}), ...(g.localLocked ? { localLocked: true } : {}), ...(g.localUsage ? { localUsage: true } : {}) });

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

const obj = (v: unknown): Obj => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Obj) : {});
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const rows = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(obj) : []);
// 合成的 "未分组" 是叶子, 挂在 "未使用" 下 (#906)
const UNGROUPED: CloudAgentGroup = { id: CLOUD_AGENT_UNGROUPED, name: CLOUD_AGENT_UNGROUPED_NAME, parentId: CLOUD_AGENT_ROOT_GROUPS[2].id };

/**
 * 云端账号列表 + 工作区 -> 按账号的列表。名称与分组取云端侧栏里绑着这个账号的那一项;
 * 没有对应项或分组已不存在的归 "未分组"。邮箱 (handle) 是云端按账号匹配改动的依据。
 */
export function normalizeAccounts(rawAccounts: unknown, ws: CloudAgentWorkspace): CloudAccountList {
  const groupIds = new Set(ws.groups.map((g) => g.id));
  const byAccount = new Map(ws.agents.filter((a) => a.accountId).map((a) => [a.accountId, a]));
  const known = new Map(ws.accounts.map((a) => [a.id, a]));
  const seen = new Set<string>();
  const accounts: CloudAccount[] = [];
  const push = (id: string, email: string, display: string, status: string, botId?: string, platform?: string) => {
    if (!id || seen.has(id)) return;
    seen.add(id);
    const agent = byAccount.get(id);
    const groupId = agent && groupIds.has(agent.groupId) ? agent.groupId : CLOUD_AGENT_UNGROUPED;
    accounts.push({
      id,
      email,
      name: agent?.name || display || email || id,
      status: agent?.status || status || "offline",
      groupId,
      ...(agent?.pinned !== undefined ? { pinned: agent.pinned } : {}),
      ...(agent?.lastActivityAt !== undefined ? { lastActivityAt: agent.lastActivityAt } : {}),
      ...(agent?.id || botId ? { botId: agent?.id || botId } : {}),
      ...(agent?.sessionId ? { sessionId: agent.sessionId } : {}),
      ...(agent?.sessionTitle ? { sessionTitle: agent.sessionTitle } : {}),
      ...(agent?.status === "busy" ? { busy: true } : {}),
      ...(agent?.activity ? { activity: agent.activity } : {}),
      ...(agent?.avatarShape ? { avatarShape: agent.avatarShape } : {}),
      ...(agent?.avatarColor ? { avatarColor: agent.avatarColor } : {}),
      ...(platform ? { platform } : {}),
    });
  };
  for (const raw of rows(obj(rawAccounts).accounts)) {
    const id = str(raw.id);
    const k = known.get(id);
    push(id, str(raw.handle) || k?.handle || "", str(raw.displayName) || k?.name || "", str(raw.status), str(raw.botId) || undefined, platformOf(raw) || k?.platform);
  }
  for (const k of ws.accounts) push(k.id, k.handle, k.name, k.status, undefined, k.platform);
  const groups = ws.groups.some((g) => g.id === CLOUD_AGENT_UNGROUPED) ? ws.groups : [...ws.groups, UNGROUPED];
  return { groups, accounts };
}

/** 账号的改动 (名称 / 分组 / 置顶) -> 云端元数据接口要的整份: 全部分组 + 所有有邮箱的账号。 */
export function accountMetaBody(list: CloudAccountList, accountId: string, change: CloudAgentAgentPatch): MetaBody {
  const target = list.accounts.find((a) => a.id === accountId);
  if (!target) throw new ApiFail(404, "not_found", "账号不存在");
  if (!target.email) throw new ApiFail(409, "cloud_agent", "这个账号没有邮箱, 云端匹配不到它");
  if (change.groupId && !list.groups.some((g) => g.id === change.groupId)) throw new ApiFail(409, "cloud_agent", "分组不存在");
  if (change.groupId && (CLOUD_AGENT_ROOT_GROUPS.some((g) => g.id === change.groupId) || list.groups.some((g) => g.parentId === change.groupId))) throw new ApiFail(409, "cloud_agent", "Agent 只能放在最下一级分组里");
  const bots = list.accounts.flatMap((a) => {
    if (!a.email) return [];
    const c = a.id === accountId ? change : {};
    const pinned = c.pinned ?? a.pinned;
    return [{ matchHandle: a.email, name: c.name ?? a.name, groupId: c.groupId ?? a.groupId, ...(pinned !== undefined ? { pinned } : {}) }];
  });
  // 空分组同步时回收 (#1098): 只留一级根, 有账号的分组与祖先, 其余空壳让网关删掉
  // 按分组 localLocked / 「本地锁定」叶子 / localUsage 保留锁组与本地使用组
  const groups = pruneEmptyGroups(list.groups, bots.map((b) => b.groupId), localLockKeepGroupIds(list.groups)).map(groupBody);
  return { groups, bots, removeEmptyGroups: true };
}

/** 云端代理视图只留模式, 地址与端口。 */
export function normalizeProxy(raw: unknown): CloudProxy {
  const p = obj(raw);
  const mode = str(p.mode) || "direct";
  if (mode === "direct") return { mode };
  return { mode, ...(str(p.host) ? { host: str(p.host) } : {}), port: num(p.port) ?? null };
}

// 写分组树的乐观并发 (#975, botark#77): 读到的 groupsRev 作 baseRev 带上, 远端回 409 stale_rev 说明别处在我们读后改过树

/** 远端错误码: 基线 rev 落后 */
export const STALE_REV = "stale_rev";

/** 远端有 rev 才带 baseRev; 老 BotArk 没有就照旧不带, 它也不检查 */
export const withBase = <T extends object>(body: T, rev: number | undefined): T & { baseRev?: number } => (rev === undefined ? body : { ...body, baseRev: rev });

export const isStale = (e: unknown): boolean => e instanceof ApiFail && e.status === 409 && e.code === STALE_REV;

/**
 * 读-算-写包一层: 落后时重读, 同一改动在最新树上重算再写, 只重放一次;
 * 再落后照原样抛 409, 不拿旧快照覆盖别人的改动。其它错误不重试。
 */
export async function retryStale<R>(attempt: () => Promise<R>): Promise<R> {
  try {
    return await attempt();
  } catch (e) {
    if (!isStale(e)) throw e;
    return attempt();
  }
}
