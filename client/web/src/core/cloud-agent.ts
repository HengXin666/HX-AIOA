import {
  PATH_CLOUD_AGENT_ACCOUNT,
  PATH_CLOUD_AGENT_ACCOUNT_PROJECTS,
  PATH_CLOUD_AGENT_ACCOUNT_PROXY,
  PATH_CLOUD_AGENT_ACCOUNT_PROXY_ROTATE,
  PATH_CLOUD_AGENT_ACCOUNT_PROJECT,
  PATH_CLOUD_AGENT_ACCOUNT_WATCH,
  PATH_CLOUD_AGENT_ACCOUNT_QUOTA,
  PATH_CLOUD_AGENT_ACCOUNT_QUOTAS,
  QUERY_CLOUD_AGENT_ACCOUNT_IDS,
  CLOUD_QUOTA_BATCH_CONCURRENCY,
  type CloudAccountQuotas,
  PATH_CLOUD_AGENT_ACCOUNTS,
  PATH_CLOUD_AGENT_GROUP,
  PATH_CLOUD_AGENT_GROUPS,
  PATH_CLOUD_AGENT_RUNS,
  PATH_CLOUD_AGENT_STOP,
  type CloudAgentStopped,
  type CloudAccount,
  type CloudAccountList,
  type CloudAccountQuota,
  type CloudAgentGroup,
  type CloudAgentGroupChange,
  type CloudProxy,
  type CloudProxyRotated,
  type CloudRun,
  PATH_CLOUD_AGENT_AGENT,
  PATH_CLOUD_AGENT_GATEWAY,
  PATH_CLOUD_AGENT_GATEWAYS,
  PATH_CLOUD_AGENT_HEALTH,
  PATH_CLOUD_AGENT_MESSAGES,
  PATH_CLOUD_AGENT_NOTIFY,
  PATH_CLOUD_AGENT_PROJECT_MESSAGES,
  QUERY_CLOUD_AGENT_BEFORE,
  QUERY_CLOUD_AGENT_RAW,
  PATH_CLOUD_AGENT_PROJECTS,
  PATH_CLOUD_AGENT_QUOTA,
  PATH_CLOUD_AGENT_REPLY,
  PATH_CLOUD_AGENT_WATCH,
  PATH_CLOUD_AGENT_WATCHES,
  PATH_CLOUD_AGENT_WORKSPACE,
  type CloudAgent,
  type CloudAgentAgentPatch,
  type CloudAgentDirect,
  type CloudAgentGateway,
  type CloudAgentGatewayInput,
  type CloudAgentNotify,
  type CloudAgentProject,
  type CloudAgentReply,
  type CloudAgentSent,
  type CloudAgentWatch,
  type CloudAgentWorkspace,
  type CloudDirectOps,
  type CloudMessage,
  type CloudMessagePage,
  type CloudQuotaReport,
  cloudQuotaOf,
  CLOUD_AGENT_UNGROUPED,
  CLOUD_AGENT_UNGROUPED_NAME,
  CLOUD_AGENT_GROUP_DEPTH_MAX,
  CLOUD_AGENT_ROOT_GROUPS,
  runsMerge,
} from "@hx-aioa/protocol";
import { api, fill } from "./auth";
import { caKey, caKeyDrop, DirectOff, directOps, via } from "./ca-direct";
import { caLocalRuns, caRunSent, caRunStopped } from "./ca-runs";

// 云 Agent 网关 (插件 hengxin666.cloud-agent, #187, 对照安卓 ui/cloudagent): 访问令牌只在服务端, 这里只拿名字, 地址与转发结果
export type CloudTarget = { gateway: string; agentId: string; accountId?: string; projectId?: string };

const json = (method: string, body?: unknown): RequestInit => ({ method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const query = (q: Record<string, string | number | undefined>) => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== "") s.set(k, String(v));
  const out = s.toString();
  return out ? `?${out}` : "";
};

// 网关或出口代理出错时可能回 {} / null / 字段类型不对 (p12): 进页面前整理成合法形状, 页面渲染不再读到 undefined 白屏
type Raw = Record<string, unknown>;
const rec = (v: unknown): v is Raw => typeof v === "object" && v !== null && !Array.isArray(v);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const txt = (v: unknown): string => (typeof v === "string" ? v : "");
const numOf = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const opt = <K extends string>(k: K, v: unknown): Partial<Record<K, string>> => (typeof v === "string" && v ? ({ [k]: v } as Record<K, string>) : {});
const hasId = (v: unknown): v is Raw => rec(v) && typeof v.id === "string" && v.id !== "";
const RUN_STATES: readonly CloudRun["status"][] = ["running", "done", "error", "interrupted", "timeout"];

export const gatewaysOf = (raw: unknown): CloudAgentGateway[] =>
  arr(rec(raw) ? raw.gateways : undefined)
    .filter(hasId)
    .map((g) => ({ ...(g as unknown as CloudAgentGateway), name: txt(g.name) || txt(g.id), base: txt(g.base), at: numOf(g.at) ?? 0, ...opt("error", g.error) }));

export function accountListOf(raw: unknown): CloudAccountList {
  const r = rec(raw) ? raw : {};
  const groups: CloudAgentGroup[] = arr(r.groups)
    .filter(hasId)
    .map((g) => ({ id: g.id as string, name: txt(g.name), ...(g.collapsed === true ? { collapsed: true } : {}), ...(txt(g.parentId) ? { parentId: txt(g.parentId) } : {}), ...(numOf(g.order) !== undefined ? { order: numOf(g.order) } : {}) }));
  const accounts = arr(r.accounts)
    .filter(hasId)
    .map((a) => ({
      ...(a as unknown as CloudAccount),
      email: txt(a.email),
      name: txt(a.name),
      status: txt(a.status),
      groupId: txt(a.groupId),
      lastActivityAt: numOf(a.lastActivityAt),
      pinned: a.pinned === true,
      busy: a.busy === true,
      sessionTitle: txt(a.sessionTitle) || undefined,
      activity: txt(a.activity) || undefined,
    }));
  // 分组对不上的账号归 "未分组", 不然侧栏按分组列时整个账号看不见
  const known = new Set(groups.map((g) => g.id));
  const loose = accounts.filter((a) => !known.has(a.groupId));
  for (const a of loose) a.groupId = CLOUD_AGENT_UNGROUPED;
  if (loose.length && !known.has(CLOUD_AGENT_UNGROUPED)) groups.push({ id: CLOUD_AGENT_UNGROUPED, name: CLOUD_AGENT_UNGROUPED_NAME });
  return { groups, accounts };
}

export const runsOf = (raw: unknown): CloudRun[] =>
  arr(rec(raw) ? raw.runs : undefined)
    .filter((x): x is Raw => rec(x) && typeof x.messageId === "string")
    .map((x) => ({ ...(x as unknown as CloudRun), text: txt(x.text), at: numOf(x.at) ?? 0, status: RUN_STATES.includes(x.status as CloudRun["status"]) ? (x.status as CloudRun["status"]) : "error", ...opt("error", x.error) }));

// 代理没给时报原因, 不让右栏一直停在读取
export const TXT_CA_NO_PROXY = "云端没有给出代理信息";
export function proxyOf(raw: unknown): CloudProxy {
  const p = rec(raw) ? raw.proxy : undefined;
  if (!rec(p) || typeof p.mode !== "string") throw new Error(TXT_CA_NO_PROXY);
  return { mode: p.mode, ...opt("host", p.host), ...(numOf(p.port) !== undefined ? { port: numOf(p.port)! } : {}) };
}

/** 给请求一个时限: 到点先报 why, 再中止底下的请求 (不让额度这类经代理打上游的请求一直转圈)。 */
export async function withTimeout<T>(run: (signal: AbortSignal) => Promise<T>, ms: number, why: string): Promise<T> {
  const ctl = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(why));
      ctl.abort();
    }, ms);
  });
  try {
    return await Promise.race([run(ctl.signal), late]);
  } finally {
    clearTimeout(timer);
  }
}

// 额度经账号代理打上游, 出口代理坏了会挂很久 (p12); 超过这个就当取不到
export const CA_QUOTA_TIMEOUT_MS = 20_000;
export const TXT_CA_QUOTA_TIMEOUT = `额度请求 ${CA_QUOTA_TIMEOUT_MS / 1000} 秒没有回应, 多半是网关的出口代理不通`;
export const TXT_CA_QUOTA_BAD = "云端回的额度读不出来";

export const caGateways = async (health = false): Promise<CloudAgentGateway[]> => gatewaysOf(await api<unknown>(`${PATH_CLOUD_AGENT_GATEWAYS}${health ? "?health=1" : ""}`));
export const caAddGateway = (g: CloudAgentGatewayInput) => api<CloudAgentGateway>(PATH_CLOUD_AGENT_GATEWAYS, json("POST", g));
export const caRenameGateway = (id: string, name: string) => api(fill(PATH_CLOUD_AGENT_GATEWAY, id), json("PATCH", { name }));
export const caDropGateway = async (id: string) => {
  const r = await api(fill(PATH_CLOUD_AGENT_GATEWAY, id), json("DELETE"));
  await caKeyDrop(id);
  return r;
};
// 后台提醒 (Webhook): 打开或关闭这条接入的云端回调
export const caNotify = (id: string, enabled: boolean): Promise<CloudAgentNotify> => api<CloudAgentNotify>(fill(PATH_CLOUD_AGENT_NOTIFY, id), json("POST", { enabled }));
// 网关地址与管理密钥 (#187 #1737): 直连读写与事件流同一把, 缓存在本机 (ca-key), 网关回 401 才重取
export const caDirect = (id: string, force = false): Promise<CloudAgentDirect> => caKey(id, force);
export const caHealth = (id: string) => via(id, "GET", "/health", (o) => o.health(), () => api<{ ok: boolean; version?: string }>(fill(PATH_CLOUD_AGENT_HEALTH, id)));
export const caWorkspace = (id: string) => via(id, "GET", "/workspace", (o) => o.workspace(), () => api<CloudAgentWorkspace>(fill(PATH_CLOUD_AGENT_WORKSPACE, id)));
export const caQuota = (id: string) => via(id, "GET", "/quota", (o) => o.quota(), () => api<CloudQuotaReport>(fill(PATH_CLOUD_AGENT_QUOTA, id)));
export const caPatchAgent = (id: string, agentId: string, p: CloudAgentAgentPatch) => via(id, "PATCH", "/workspace/metadata", (o) => o.patchAgent(agentId, p), () => api<CloudAgent>(fill(PATH_CLOUD_AGENT_AGENT, id, agentId), json("PATCH", p)));
export const caProjects = (id: string, accountId: string): Promise<CloudAgentProject[]> =>
  via(id, "GET", "/accounts/{id}/projects", (o) => o.projects(accountId), async () => (await api<{ projects: CloudAgentProject[] }>(fill(PATH_CLOUD_AGENT_PROJECTS, id, accountId))).projects ?? []);

/** 取一个会话的消息: 给了 projectId 就取那个会话, 否则取 Agent 当前的。 */
export async function caMessages(t: CloudTarget, limit?: number): Promise<CloudMessage[]> {
  const path =
    t.accountId && t.projectId
      ? fill(PATH_CLOUD_AGENT_PROJECT_MESSAGES, t.gateway, t.accountId, t.projectId) + query({ limit })
      : fill(PATH_CLOUD_AGENT_MESSAGES, t.gateway, t.agentId) + query({ limit });
  return via(t.gateway, "GET", "/messages", (o) => o.agentMessages(t.agentId, { accountId: t.accountId, projectId: t.projectId }, limit), async () => (await api<{ messages: CloudMessage[] }>(path)).messages ?? []);
}

/**
 * 发消息 (含运行中插话): 直连网关, 上游 403 换 IP 重试最多 3 次 (协议 withDirectRotate); 直连发出的本机记进行中 (ca-runs), 不经 CF 登记;
 * 连不上才走旧代理 (服务端登记)。回复由事件流或调用方拿 messageId 取 reply。
 */
export async function caSend(t: CloudTarget, text: string): Promise<CloudAgentSent> {
  let direct = false;
  const r = await via<CloudAgentSent>(
    t.gateway,
    "POST",
    "/messages",
    async (o) => {
      const s = t.accountId && t.projectId ? await o.sendToProject(t.accountId, t.projectId, text) : await o.sendToAgent(t.agentId, text);
      direct = true;
      return s as CloudAgentSent;
    },
    () =>
      t.accountId && t.projectId
        ? api<CloudAgentSent>(fill(PATH_CLOUD_AGENT_PROJECT_MESSAGES, t.gateway, t.accountId, t.projectId), json("POST", { text }))
        : api<CloudAgentSent>(fill(PATH_CLOUD_AGENT_MESSAGES, t.gateway, t.agentId), json("POST", { text })),
  );
  const accountId = r.accountId ?? t.accountId;
  const projectId = r.projectId ?? t.projectId;
  if (direct && r.messageId) caRunSent(t.gateway, { messageId: r.messageId, text, at: Date.now(), ...(accountId ? { accountId } : {}), ...(projectId ? { projectId } : {}), ...(t.agentId ? { agentId: t.agentId } : {}) });
  return { ...r, ...(accountId ? { accountId } : {}), ...(projectId ? { projectId } : {}) };
}

export const caReply = (t: CloudTarget, messageId: string) =>
  via(t.gateway, "GET", "/messages (reply)", (o) => o.reply(t.agentId, messageId, { accountId: t.accountId, projectId: t.projectId }), () =>
    api<CloudAgentReply>(fill(PATH_CLOUD_AGENT_REPLY, t.gateway, t.agentId) + query({ messageId, accountId: t.accountId, projectId: t.projectId })),
  );
export const caWatches = async (): Promise<CloudAgentWatch[]> => (await api<{ watches: CloudAgentWatch[] }>(PATH_CLOUD_AGENT_WATCHES)).watches ?? [];
export const caDropWatch = (watchId: string) => api(fill(PATH_CLOUD_AGENT_WATCH, watchId), json("DELETE"));

// 按账号 (#187): 名称与分组写回云端; 账号只有查额度与换 IP 两种操作
export type ChatTarget = { gateway: string; accountId: string; projectId: string };
export const caAccounts = async (id: string): Promise<CloudAccountList> => accountListOf(await via<unknown>(id, "GET", "/accounts", (o) => o.accounts(), () => api<unknown>(fill(PATH_CLOUD_AGENT_ACCOUNTS, id))));
export const caPatchAccount = (id: string, accountId: string, p: CloudAgentAgentPatch) =>
  via(id, "PATCH", "/workspace/metadata", (o) => o.patchAccount(accountId, p), () => api<CloudAccount>(fill(PATH_CLOUD_AGENT_ACCOUNT, id, accountId), json("PATCH", p)));
/** 一个账号的额度: 有时限, 回来的形状整理过; 超时或读不出来抛带原因的错, 调用方记成取不到。 */
export async function caAccountQuota(id: string, accountId: string): Promise<CloudAccountQuota> {
  const raw = await withTimeout((signal) => via<unknown>(id, "GET", "/accounts/{id}/quota", (o) => o.accountQuota(accountId, signal), () => api<unknown>(fill(PATH_CLOUD_AGENT_ACCOUNT_QUOTA, id, accountId), { signal })), CA_QUOTA_TIMEOUT_MS, TXT_CA_QUOTA_TIMEOUT);
  const q = cloudQuotaOf(raw);
  if (!q) throw new Error(TXT_CA_QUOTA_BAD);
  return { ...q, accountId: q.accountId || accountId };
}
/**
 * 一批账号的额度 (#1571): 直连时逐个问网关 (同时最多 CLOUD_QUOTA_BATCH_CONCURRENCY 个, #1737 不再经 CF 的 account-quotas); 连不上时一个请求走旧代理, 时限按单个的时限乘以要排几轮。
 * 每个账号给读数或取不到的原因 (同单个接口会回的错); 整批超时或请求失败, 每个账号都记这个原因。
 */
export async function caAccountQuotas(id: string, accountIds: readonly string[]): Promise<Map<string, CloudAccountQuota | Error>> {
  const ops = await directOps(id, "GET", "/accounts/{id}/quota");
  if (ops) {
    try {
      return await directQuotas(ops, accountIds);
    } catch (e) {
      if (!(e instanceof DirectOff)) throw e;
    }
  }
  const ms = CA_QUOTA_TIMEOUT_MS * Math.ceil(accountIds.length / CLOUD_QUOTA_BATCH_CONCURRENCY);
  const raw = await withTimeout((signal) => api<CloudAccountQuotas>(fill(PATH_CLOUD_AGENT_ACCOUNT_QUOTAS, id) + query({ [QUERY_CLOUD_AGENT_ACCOUNT_IDS]: accountIds.join(",") }), { signal }), ms, TXT_CA_QUOTA_TIMEOUT);
  const out = new Map<string, CloudAccountQuota | Error>();
  const items = Array.isArray(raw?.quotas) ? raw.quotas : [];
  accountIds.forEach((accountId, i) => {
    const it = items[i];
    if (it && typeof it.failed === "string") return void out.set(accountId, new Error(it.failed));
    const q = cloudQuotaOf(it);
    out.set(accountId, q ? { ...q, accountId: q.accountId || accountId } : new Error(TXT_CA_QUOTA_BAD));
  });
  return out;
}

// 直连一批: 每个账号各自的时限与错误; 有一个连不上就整批回落代理
async function directQuotas(ops: CloudDirectOps, accountIds: readonly string[]): Promise<Map<string, CloudAccountQuota | Error>> {
  const out = new Map<string, CloudAccountQuota | Error>();
  let next = 0;
  let off: DirectOff | undefined;
  const worker = async () => {
    for (let k = next++; k < accountIds.length && !off; k = next++) {
      const accountId = accountIds[k]!;
      try {
        const q = cloudQuotaOf(await withTimeout((signal) => ops.accountQuota(accountId, signal), CA_QUOTA_TIMEOUT_MS, TXT_CA_QUOTA_TIMEOUT));
        out.set(accountId, q ? { ...q, accountId: q.accountId || accountId } : new Error(TXT_CA_QUOTA_BAD));
      } catch (e) {
        if (e instanceof DirectOff) off = e;
        else out.set(accountId, e instanceof Error ? e : new Error(String(e)));
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CLOUD_QUOTA_BATCH_CONCURRENCY, accountIds.length) }, worker));
  if (off) throw off;
  return out;
}
export const caProxy = async (id: string, accountId: string): Promise<CloudProxy> =>
  proxyOf(await via<unknown>(id, "GET", "/accounts/{id}/proxy", async (o) => ({ proxy: await o.proxy(accountId) }), () => api<unknown>(fill(PATH_CLOUD_AGENT_ACCOUNT_PROXY, id, accountId))));
export const caRotateProxy = (id: string, accountId: string) => via(id, "POST", "/accounts/{id}/proxy/rotate", (o) => o.rotate(accountId), () => api<CloudProxyRotated>(fill(PATH_CLOUD_AGENT_ACCOUNT_PROXY_ROTATE, id, accountId), json("POST", {})));
export const caDeleteProject = (id: string, accountId: string, projectId: string) =>
  via(id, "DELETE", "/accounts/{id}/projects/{id}", (o) => o.deleteProject(accountId, projectId), () => api<{ deleted: true }>(fill(PATH_CLOUD_AGENT_ACCOUNT_PROJECT, id, accountId, projectId), { method: "DELETE" }));
export const caWatch = (id: string, accountId: string, projectId?: string) =>
  via(id, "POST", "/accounts/{id}/watch", (o) => o.watch(accountId, projectId), () => api<{ watching: boolean; projectId?: string }>(fill(PATH_CLOUD_AGENT_ACCOUNT_WATCH, id, accountId), json("POST", projectId ? { projectId } : {})));
export const caNewProject = (id: string, accountId: string, title?: string) =>
  via(id, "POST", "/accounts/{id}/projects", (o) => o.createProject(accountId, title), () => api<CloudAgentProject>(fill(PATH_CLOUD_AGENT_ACCOUNT_PROJECTS, id, accountId), json("POST", title ? { title } : {})));
/** 服务端记的发送 (经代理的发送, 隐藏时交登记的, 桥接行); 只在打开, 手动刷新, 事件流断开时取, 与本机记的合并 (#1737 P3)。 */
export const caServerRuns = async (id: string): Promise<CloudRun[]> => runsOf(await api<unknown>(fill(PATH_CLOUD_AGENT_RUNS, id)));
export const caRuns = async (id: string): Promise<CloudRun[]> => runsMerge(caLocalRuns(id), await caServerRuns(id).catch(() => []));
export const caAddGroup = (id: string, name: string, parentId?: string) =>
  via(id, "POST", "/workspace/metadata", (o) => o.addGroup(name, parentId), () => api<CloudAgentGroup>(fill(PATH_CLOUD_AGENT_GROUPS, id), json("POST", { name, ...(parentId ? { parentId } : {}) })));
/** 新建分组 (可指定上级, #906), 给了账号就把它移进去 (#741, 从账号菜单新建时) */
export const caAddGroupWith = async (id: string, name: string, accountId?: string, parentId?: string): Promise<CloudAgentGroup> => {
  const g = await caAddGroup(id, name, parentId);
  if (accountId) await caPatchAccount(id, accountId, { groupId: g.id });
  return g;
};
// 移动分组 (#906): parentId 为 null 移到一级 (服务端防环, 限三级)
const changeGroup = (id: string, groupId: string, change: CloudAgentGroupChange) =>
  via(id, "POST", "/workspace/metadata", (o) => o.changeGroup(groupId, change), () => api(fill(PATH_CLOUD_AGENT_GROUP, id, groupId), json("PATCH", change)));
export const caMoveGroup = (id: string, groupId: string, parentId: string | null) => changeGroup(id, groupId, { parentId });
export const caRenameGroup = (id: string, groupId: string, name: string) => changeGroup(id, groupId, { name });
// 分组折叠跨设备同步; "未分组" 是这边合成的, 不写回云端 (同服务端)
export const caCollapseGroup = async (id: string, groupId: string, collapsed: boolean) => (groupId === CLOUD_AGENT_UNGROUPED ? undefined : changeGroup(id, groupId, { collapsed }));
// 停止会话正在跑的回复; 云端不支持时 { ok: false, unsupported: true }, 调用方只停本地; 本机记的进行中记成被中断
export const caStop = async (t: ChatTarget): Promise<CloudAgentStopped> => {
  const r = await via(t.gateway, "POST", "/accounts/{id}/projects/{id}/stop", (o) => o.stop(t.accountId, t.projectId), () => api<CloudAgentStopped>(fill(PATH_CLOUD_AGENT_STOP, t.gateway, t.accountId, t.projectId), json("POST", {})));
  if (r.ok) caRunStopped(t.gateway, t.accountId, t.projectId);
  return r;
};
export const caDropGroup = (id: string, groupId: string) => via(id, "POST", "/workspace/metadata", (o) => o.removeGroup(groupId), () => api(fill(PATH_CLOUD_AGENT_GROUP, id, groupId), json("DELETE")));
// 一页会话消息; before 是上一页的 nextBefore (往前翻)
// 原始记录 (#2120 三): 网关原文只有 Hub 给 (服务端 raw=1), 不走直连
export const caRawPage = (t: ChatTarget, limit: number, before?: string) =>
  api<CloudMessagePage>(fill(PATH_CLOUD_AGENT_PROJECT_MESSAGES, t.gateway, t.accountId, t.projectId) + query({ limit, [QUERY_CLOUD_AGENT_BEFORE]: before, [QUERY_CLOUD_AGENT_RAW]: 1 }));
export const caChatPage = (t: ChatTarget, limit: number, before?: string) =>
  via(t.gateway, "GET", "/accounts/{id}/projects/{id}/messages", (o) => o.projectMessages(t.accountId, t.projectId, limit, before), () =>
    api<CloudMessagePage>(fill(PATH_CLOUD_AGENT_PROJECT_MESSAGES, t.gateway, t.accountId, t.projectId) + query({ limit, [QUERY_CLOUD_AGENT_BEFORE]: before })),
  );
export const caChatMessages = (t: ChatTarget, limit?: number) => caMessages({ gateway: t.gateway, agentId: "", accountId: t.accountId, projectId: t.projectId }, limit);
export const caChatSend = (t: ChatTarget, text: string) => caSend({ gateway: t.gateway, agentId: "", accountId: t.accountId, projectId: t.projectId }, text);

// 分组树 (#906), 与 CLI ctx agents 同口径: 一级是三类使用归属, 同级按 order 再按原顺序, Agent 只挂叶子
const ROOT_IDS: ReadonlySet<string> = new Set(CLOUD_AGENT_ROOT_GROUPS.map((g) => g.id));
export const isRootGroup = (g: CloudAgentGroup): boolean => ROOT_IDS.has(g.id);
export const isGroupTree = (groups: readonly CloudAgentGroup[]): boolean => groups.some((g) => g.parentId);
export const UNUSED_ROOT = CLOUD_AGENT_ROOT_GROUPS[2].id;
export const GROUP_DEPTH_MAX = CLOUD_AGENT_GROUP_DEPTH_MAX;

/** 这个上级下面的分组 (pid 空是一级; 上级不存在的也当一级) */
export function groupKids(groups: readonly CloudAgentGroup[], pid?: string): CloudAgentGroup[] {
  const ids = new Set(groups.map((g) => g.id));
  const up = (g: CloudAgentGroup) => (g.parentId && ids.has(g.parentId) ? g.parentId : undefined);
  return groups
    .map((g, i) => [g, i] as const)
    .filter(([g]) => up(g) === pid)
    .sort(([a, i], [b, j]) => (a.order ?? 0) - (b.order ?? 0) || i - j)
    .map(([g]) => g);
}

/** 从一级到它的分组链 (断链或成环时停住) */
export function groupChain(groups: readonly CloudAgentGroup[], id: string): CloudAgentGroup[] {
  const byId = new Map(groups.map((g) => [g.id, g]));
  const out: CloudAgentGroup[] = [];
  for (let g = byId.get(id); g && !out.includes(g); g = g.parentId ? byId.get(g.parentId) : undefined) out.unshift(g);
  return out;
}

export const groupPathName = (groups: readonly CloudAgentGroup[], id: string): string => groupChain(groups, id).map((g) => g.name).join("/");

/** 它和所有子孙分组的 id */
export function groupSubtree(groups: readonly CloudAgentGroup[], id: string): Set<string> {
  const out = new Set([id]);
  for (const g of groupKids(groups, id)) for (const x of groupSubtree(groups, g.id)) out.add(x);
  return out;
}

/** 能直接放 Agent 的分组: 不是一级根 (树形时), 也没有子分组 */
export const leafGroups = (groups: readonly CloudAgentGroup[]): CloudAgentGroup[] =>
  groups.filter((g) => !(isGroupTree(groups) && isRootGroup(g)) && !groups.some((c) => c.parentId === g.id));

/** 分组 g 能移到哪些上级下面: 不成环, 上级没有直属账号, 移过去不超过三级 */
export function moveTargets(groups: readonly CloudAgentGroup[], accounts: readonly CloudAccount[], g: CloudAgentGroup): CloudAgentGroup[] {
  const own = groupSubtree(groups, g.id);
  const height = (id: string): number => 1 + Math.max(0, ...groupKids(groups, id).map((c) => height(c.id)));
  const h = height(g.id);
  return groups.filter((t) => !own.has(t.id) && t.id !== CLOUD_AGENT_UNGROUPED && !accounts.some((a) => a.groupId === t.id) && groupChain(groups, t.id).length + h <= GROUP_DEPTH_MAX);
}
