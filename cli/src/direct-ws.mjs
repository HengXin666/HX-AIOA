// BotArk 工作区与额度的解析, 本地锁定判定, 点名解析, 人员池分段; 口径同 server/src/cloud-agent/workspace.ts 与 quota.ts
import { DirectError } from "./direct-config.mjs";
import { STATUS_NOT_FOUND } from "./direct-http.mjs";

// 来源 protocol/src/v1/plugin-cloud-agent.ts CLOUD_AGENT_LOCAL_LOCK_LEAF
export const LOCAL_LOCK_LEAF = "本地锁定";
export const STATE = { busy: "忙 / 在干活", idle: "空闲可派", locked: "本地锁定", offline: "离线" };
export const LOCKED_MARK = "本地锁定 · 不选";
const OFFLINE = "offline";
const QUOTA_UNKNOWN = "额度未知";
const LIST_MAX = 10;

const obj = (v) => (typeof v === "object" && v !== null && !Array.isArray(v) ? v : {});
const str = (v) => (typeof v === "string" ? v.trim() : "");
const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const rows = (v) => (Array.isArray(v) ? v.map(obj) : []);
const low = (s) => str(s).toLowerCase();
const yes = (o, k) => (o[k] === true ? { [k]: true } : {});

const group = (g) => ({ id: str(g.id), name: str(g.name), ...(str(g.parentId) ? { parentId: str(g.parentId) } : {}), ...yes(g, "localLocked") });
const account = (a) => ({ id: str(a.id), handle: str(a.handle), name: str(a.displayName) || str(a.handle) || str(a.id), status: str(a.status) || OFFLINE, ...yes(a, "localLocked") });

function agent(b) {
  const busy = b.activityBusy === true || b.busy === true || b.status === "busy";
  const activity = str(b.activityText) || str(b.activity);
  return { id: str(b.id), name: str(b.name) || str(b.id), groupId: str(b.groupId), accountId: str(b.activeAccountId) || str(b.accountId), ...yes(b, "localLocked"), ...(busy ? { busy } : {}), ...(activity ? { activity } : {}), ...(str(b.activeSessionTitle) ? { sessionTitle: str(b.activeSessionTitle) } : {}) };
}

/** GET /api/v1/workspace 的返回收敛成 { groups, agents, accounts, localLocks }, 缓存存这个。 */
export function normalizeWorkspace(raw) {
  const root = obj(obj(raw).workspace ?? raw);
  return {
    groups: rows(root.groups).map(group).filter((g) => g.id && g.name),
    agents: rows(root.bots).map(agent).filter((a) => a.id),
    accounts: Object.entries(obj(root.accounts)).map(([k, v]) => account(obj(v).id ? obj(v) : { ...obj(v), id: k })),
    localLocks: Array.isArray(root.localLocks) ? root.localLocks.map(str).filter(Boolean) : [],
  };
}

const accountOf = (ws, id) => ws.accounts.find((a) => a.id === id);

/** 分组自身或祖先链上有 localLocked 或名为「本地锁定」。 */
export function groupLocked(ws, groupId) {
  const byId = new Map(ws.groups.map((g) => [g.id, g]));
  const seen = new Set();
  for (let g = byId.get(groupId); g && !seen.has(g.id); g = byId.get(g.parentId)) {
    seen.add(g.id);
    if (g.localLocked || g.name === LOCAL_LOCK_LEAF) return true;
  }
  return false;
}

/** 本地锁定: Agent / 账号 localLocked, 分组链锁定, 或 handle 在 localLocks (大小写不敏感)。 */
export function isLocked(ws, { groupId, accountId, localLocked } = {}) {
  if (localLocked || groupLocked(ws, groupId)) return true;
  const acc = accountOf(ws, accountId);
  if (acc?.localLocked) return true;
  const h = low(acc?.handle);
  return !!h && ws.localLocks.some((x) => low(x) === h);
}

export function groupPath(ws, groupId) {
  const byId = new Map(ws.groups.map((g) => [g.id, g]));
  const names = [];
  const seen = new Set();
  for (let g = byId.get(groupId); g && !seen.has(g.id); g = byId.get(g.parentId)) {
    seen.add(g.id);
    names.unshift(g.name);
  }
  return names.join("/") || "未分组";
}

/** 点名: 账号 id, Agent id, handle (可带 @), Agent 名, 账号显示名; 认不出抛 404 (调用方据此重取一次工作区)。 */
export function resolve(ws, who) {
  const q = low(String(who ?? "").replace(/^@/, ""));
  if (!q) throw new DirectError("要点名一个账号: 账号 id, handle 或 Agent 名");
  const acc = ws.accounts.find((a) => low(a.id) === q) ?? ws.accounts.find((a) => low(a.handle) === q);
  if (acc) return { account: acc, agent: ws.agents.find((a) => a.accountId === acc.id) };
  const byAgent = [ws.agents.filter((a) => low(a.id) === q), ws.agents.filter((a) => low(a.name) === q)].find((l) => l.length);
  if (byAgent?.length > 1) throw new DirectError(`有 ${byAgent.length} 个 Agent 叫 ${who}: ${byAgent.map((a) => `${a.id} (${accountOf(ws, a.accountId)?.handle ?? a.accountId})`).join(", ")}; 改用账号 id 或 handle`);
  if (byAgent?.length) return { account: accountOf(ws, byAgent[0].accountId) ?? { id: byAgent[0].accountId, handle: "", name: byAgent[0].name, status: OFFLINE }, agent: byAgent[0] };
  const named = ws.accounts.filter((a) => low(a.name) === q);
  if (named.length === 1) return { account: named[0], agent: ws.agents.find((a) => a.accountId === named[0].id) };
  throw new DirectError(`工作区里没有 ${who} (账号 id, handle 或 Agent 名); hxaioa direct pool 看全部`, { status: STATUS_NOT_FOUND });
}

export const targetLocked = (ws, t) => (t.agent ? isLocked(ws, t.agent) : isLocked(ws, { accountId: t.account.id }));
export const labelOf = (t) => `${t.agent?.name ?? t.account.name} (${[t.account.handle, t.account.id].filter(Boolean).join(" · ")})`;

/** 组及其子组的 id; 认名字或 id, 认不出抛错并列出有哪些。 */
export function groupScope(ws, want) {
  const q = low(want);
  const roots = ws.groups.filter((g) => low(g.id) === q || low(g.name) === q);
  if (!roots.length) throw new DirectError(`没有分组 ${want}; 有: ${ws.groups.slice(0, LIST_MAX).map((g) => g.name).join(", ")}${ws.groups.length > LIST_MAX ? " ..." : ""}`);
  const ids = new Set(roots.map((g) => g.id));
  for (let grew = true; grew; ) {
    grew = false;
    for (const g of ws.groups) {
      if (!g.parentId || !ids.has(g.parentId) || ids.has(g.id)) continue;
      ids.add(g.id);
      grew = true;
    }
  }
  return ids;
}

/** 每个 Agent 一行, 带状态: 锁定优先, 其次忙, 账号离线, 其余空闲可派。 */
export function poolRows(ws, scope) {
  return ws.agents
    .filter((a) => !scope || scope.has(a.groupId))
    .map((a) => {
      const acc = accountOf(ws, a.accountId);
      const state = isLocked(ws, a) ? "locked" : a.busy ? "busy" : !acc || acc.status === OFFLINE ? "offline" : "idle";
      return { agentId: a.id, name: a.name, accountId: a.accountId, handle: acc?.handle ?? "", group: groupPath(ws, a.groupId), state, ...(a.activity ? { activity: a.activity } : {}), ...(a.sessionTitle ? { sessionTitle: a.sessionTitle } : {}) };
    });
}

const QUOTA_ORDER = ["idle", "busy", "offline"];
/** 要查额度的账号: 不含锁定, 空闲在前, 按账号去重, 取前 limit 个。 */
export function quotaTargets(list, limit) {
  const ids = [];
  for (const s of QUOTA_ORDER) for (const r of list) if (r.state === s && r.accountId && !ids.includes(r.accountId)) ids.push(r.accountId);
  return ids.slice(0, Math.max(0, limit));
}

/** GET /accounts/:id/quota 只取 quota.meters.harkTokens 四个数; 缺的为 null。 */
export function normalizeQuota(raw) {
  const root = obj(raw);
  const q = obj(root.quota ?? root);
  const t = obj(obj(q.meters).harkTokens ?? q.harkTokens);
  return { dailyUsed: num(t.dailyUsed), dailyLimit: num(t.dailyLimit), poolUsed: num(t.poolUsed), poolLimit: num(t.poolLimit) };
}

const short = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n));
const meter = (label, used, limit) => (used === null || !limit ? "" : `${label} ${Math.min(100, Math.round((used / limit) * 100))}% (${short(used)}/${short(limit)})`);

export function quotaText(q) {
  if (!q || q.error) return QUOTA_UNKNOWN;
  const parts = [meter("今日", q.dailyUsed, q.dailyLimit), meter("周期", q.poolUsed, q.poolLimit)].filter(Boolean);
  return parts.length ? parts.join(", ") : QUOTA_UNKNOWN;
}

const SECTION_MAX = 20;
const doing = (r) => (r.state === "locked" ? LOCKED_MARK : r.state === "busy" ? `忙${r.activity ? `: ${r.activity}` : ""}` : r.state === "offline" ? "离线" : "空闲");

export function poolLine(r, quota) {
  const q = quota?.[r.accountId];
  return `${r.name} (${[r.handle, r.accountId].filter(Boolean).join(" · ")}) | ${r.group} | ${doing(r)}${q ? ` | ${quotaText(q)}` : ""}`;
}

/** 首行总数, 再按 忙, 空闲可派, 本地锁定, 离线 分段, 末行下一个可派。 */
export function poolLines(list, { quota, age } = {}) {
  const by = Object.fromEntries(Object.keys(STATE).map((s) => [s, list.filter((r) => r.state === s)]));
  const head = `共 ${list.length} 个: ${Object.entries(STATE).map(([s, l]) => `${l} ${by[s].length}`).join(", ")}${age ? ` (${age})` : ""}`;
  const sec = (s) => (by[s].length ? [`${STATE[s]} ${by[s].length}:`, ...by[s].slice(0, SECTION_MAX).map((r) => `  ${poolLine(r, quota)}`), ...(by[s].length > SECTION_MAX ? [`  ... 另 ${by[s].length - SECTION_MAX} 个 (--json 看全部)`] : [])] : []);
  const first = by.idle[0];
  const next = first ? `下一个可派: ${first.name} (hxaioa direct send ${first.handle || first.accountId} <文字>)` : "没有可派的人";
  return [head, ...Object.keys(STATE).flatMap(sec), next].join("\n");
}
