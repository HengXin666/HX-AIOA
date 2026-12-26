import {
  CLOUD_AGENT_ROOT_GROUPS,
  CLOUD_AGENT_UNGROUPED,
  CLOUD_AGENT_UNGROUPED_NAME,
  type CloudAccount,
  type CloudAccountList,
  type CloudAgentAgentPatch,
  type CloudAgentGroup,
  type CloudAgentWorkspace,
  type CloudProxy,
} from "@hx-aioa/protocol";
import { ApiFail } from "../http";
import { platformOf } from "@hx-aioa/protocol";
import { groupBody, localLockKeepGroupIds, type MetaBody, pruneEmptyGroups } from "./workspace";

type Obj = Record<string, unknown>;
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
