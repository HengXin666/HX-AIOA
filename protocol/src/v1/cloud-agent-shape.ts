// 网关工作区与额度回包的收敛 (#1803 由服务端移来): 主 DO 与 CLI 读副本合成人员池用同一份, 回应逐字一致
import { CLOUD_AGENT_ACTIVITY_STALE_MS, CLOUD_AGENT_LOCAL_LOCK_LEAF, CLOUD_AGENT_ROOT_GROUPS, type CloudAgent, type CloudAgentAccount, type CloudAgentGroup, type CloudAgentWorkspace } from "./plugin-cloud-agent";
import type { CloudQuotaAccount, CloudQuotaMeter, CloudQuotaReport } from "./plugin-cloud-agent";

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Obj) : {});
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
/** 网关说这个 Agent 在忙: 侧栏状态 busy 或有实时动态, 且快照不陈旧 (#2256); 人员池忙闲与桥接截止核对 (#25885) 共用 */
export const cloudAgentBusy = (a: Pick<CloudAgent, "status" | "activity" | "lastActivityAt">, now = Date.now()): boolean =>
  (a.status === "busy" || !!a.activity) && !(a.lastActivityAt !== undefined && now - a.lastActivityAt > CLOUD_AGENT_ACTIVITY_STALE_MS);
/** 账号的平台 (#906): BotArk 的账号与工作区接口给 platformId, 也收 platform; 小写 (如 hark) */
export const platformOf = (raw: Obj): string => (str(raw.platform) || str(raw.platformId)).toLowerCase();
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const rows = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(obj) : []);

function account(raw: Obj): CloudAgentAccount {
  const id = str(raw.id);
  return { id, name: str(raw.displayName) || str(raw.handle) || id, handle: str(raw.handle), status: str(raw.status) || "offline", ...(platformOf(raw) ? { platform: platformOf(raw) } : {}), ...(raw.localLocked === true ? { localLocked: true } : {}) };
}

function group(raw: Obj): CloudAgentGroup {
  const order = num(raw.order);
  return { id: str(raw.id), name: str(raw.name), ...(typeof raw.collapsed === "boolean" ? { collapsed: raw.collapsed } : {}), ...(str(raw.parentId) ? { parentId: str(raw.parentId) } : {}), ...(order !== undefined ? { order } : {}), ...(raw.localLocked === true ? { localLocked: true } : {}), ...(raw.localUsage === true ? { localUsage: true } : {}) };
}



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

const [AIOA, , IDLE] = CLOUD_AGENT_ROOT_GROUPS;
export const CLOUD_AGENT_ROOT_IDS: ReadonlySet<string> = new Set(CLOUD_AGENT_ROOT_GROUPS.map((g) => g.id));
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
  const flat = groups.filter((g) => !g.parentId && !CLOUD_AGENT_ROOT_IDS.has(g.id));
  const roots = CLOUD_AGENT_ROOT_GROUPS.filter((r) => !groups.some((g) => g.id === r.id));
  if (!flat.length && !roots.length) return groups;
  const moved = groups.map((g) => {
    if (g.parentId || CLOUD_AGENT_ROOT_IDS.has(g.id)) return g;
    const to = FLAT_MOVES[g.name] ?? { parentId: IDLE.id, name: g.name };
    return { ...g, parentId: to.parentId, name: to.name };
  });
  return [...roots.map((r, i) => ({ id: r.id, name: r.name, order: i })), ...moved];
}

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


const PAIRS: Array<{ used: string; limit: string; id: string; label: string; unit: CloudQuotaMeter["unit"] }> = [
  { used: "dailyUsed", limit: "dailyLimit", id: "daily", label: "今日额度", unit: "token" },
  { used: "poolUsed", limit: "poolLimit", id: "pool", label: "周期额度", unit: "token" },
  { used: "usedTokens", limit: "limitTokens", id: "tokens", label: "Token 额度", unit: "token" },
  { used: "used", limit: "limit", id: "used", label: "额度", unit: "count" },
  { used: "used", limit: "total", id: "total", label: "总额度", unit: "count" },
  { used: "spent", limit: "budget", id: "budget", label: "预算", unit: "count" },
];
const RESET_KEYS = ["resetAt", "periodEnd", "renewAt", "expiresAt"];
// 同层有几组字段对时各认各的重置时间: dailyUsed 配 dailyResetsAt (BotArk 转发的 Hark /billing/summary)
const OWN_RESET = ["ResetsAt", "ResetAt"];
const prefixOf = (usedKey: string) => usedKey.replace(/Used$/, "");

function resetAt(raw: Obj, usedKey = ""): number | undefined {
  const prefix = prefixOf(usedKey);
  const own = prefix && prefix !== usedKey ? OWN_RESET.map((s) => prefix + s) : [];
  for (const key of [...own, ...RESET_KEYS]) {
    const n = num(raw[key]);
    if (n !== undefined) return n < 1e12 ? n * 1000 : n;
    const s = str(raw[key]);
    if (s) {
      const t = Date.parse(s);
      if (Number.isFinite(t)) return t;
    }
  }
  return undefined;
}

function collect(value: unknown, out: CloudQuotaMeter[], depth = 0): void {
  if (depth > 8 || value === null || value === undefined) return;
  if (Array.isArray(value)) {
    for (const item of value) collect(item, out, depth + 1);
    return;
  }
  if (typeof value !== "object") return;
  const raw = value as Obj;
  for (const pair of PAIRS) {
    const used = num(raw[pair.used]);
    const limit = num(raw[pair.limit]);
    if (used === undefined || limit === undefined || limit <= 0) continue;
    const id = pair.id;
    if (out.some((m) => m.id === id && m.used === used && m.limit === limit)) continue;
    const reset = resetAt(raw, pair.used);
    out.push({ id, label: pair.label, used, limit, unit: pair.unit, percent: Math.min(100, Math.round((used / limit) * 100)), ...(reset !== undefined ? { resetAt: reset } : {}) });
  }
  for (const [key, item] of Object.entries(raw)) {
    if (typeof item === "object" && item !== null) collect(item, out, depth + 1);
    else if (typeof item === "number" && /(percent|ratio)$/i.test(key) && item >= 0 && item <= 100) {
      // ratio 是 0 到 1 的小数, 换成百分比; 同名但数值不同的各留一条
      const pct = Math.round(/ratio$/i.test(key) && item <= 1 ? item * 100 : item);
      const id = key.replace(/(percent|ratio)$/i, "").toLowerCase() || "percent";
      if (!out.some((m) => m.id === id && m.used === pct)) out.push({ id, label: "使用率", used: pct, limit: 100, unit: "percent", percent: pct });
    }
  }
}

export function normalizeMeters(raw: unknown): CloudQuotaMeter[] {
  const out: CloudQuotaMeter[] = [];
  collect(raw, out);
  return out;
}

export function normalizeQuotaAccount(raw: unknown): CloudQuotaAccount {
  const root = obj(raw);
  const accountId = str(root.accountId);
  const name = str(root.name) || str(root.displayName);
  const label = name ? { name } : {};
  if (root.error) {
    const error = obj(root.error);
    return { accountId, ...label, meters: [], error: str(error.message) || str(root.error) || "额度查询失败" };
  }
  return { accountId, ...label, meters: normalizeMeters(root.quota ?? raw) };
}

export function normalizeQuotaReport(raw: unknown): CloudQuotaReport {
  const root = obj(raw);
  const rows = Array.isArray(root.quotas)
    ? root.quotas
    : root.accountId
      ? [root]
      : root.quota !== undefined || root.meters !== undefined || Object.keys(root).some((key) => /used|limit/i.test(key))
        ? [{ accountId: "default", quota: root.quota ?? root }]
        : [];
  // 失败的账号即使没有 accountId 也留着, 让界面能看到哪条出错
  const accounts = rows.map(normalizeQuotaAccount).filter((a) => a.accountId || a.error);
  const totals = new Map<string, CloudQuotaMeter>();
  for (const account of accounts) {
    for (const meter of account.meters) {
      const prev = totals.get(meter.id);
      if (!prev) {
        totals.set(meter.id, { ...meter });
        continue;
      }
      // 百分比不能相加, 取最高的那个 (最接近用完的账号)
      if (meter.unit === "percent") {
        if (meter.used > prev.used) totals.set(meter.id, { ...meter });
        continue;
      }
      const used = prev.used + meter.used;
      const limit = prev.limit + meter.limit;
      totals.set(meter.id, { ...prev, used, limit, percent: limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : undefined });
    }
  }
  return { accounts, totals: [...totals.values()] };
}