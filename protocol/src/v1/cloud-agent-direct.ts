import { ApiFail } from "./api-fail";
import { normalizeQuotaAccount, normalizeQuotaReport, normalizeWorkspace } from "./cloud-agent-shape";
import { QUOTA_STATUSES } from "./agent-quota";
import { accountMetaBody, addGroupPatch, applyPatch, findAgent, metaBody, normalizeAccounts, normalizeProxy, removeGroupPatch, renameGroupPatch, retryStale, STALE_REV, withBase } from "./cloud-agent-meta";
import { normalizerOf, replyTurn, stillRunning } from "./cloud-agent-msg";
import {
  CLOUD_AGENT_CODE,
  CLOUD_AGENT_INVALID_EVENTS,
  CLOUD_AGENT_MAX_MESSAGE_LIMIT,
  CLOUD_AGENT_MESSAGE_LIMIT,
  cloudPageOf,
  type CloudAgent,
  type CloudAgentAgentPatch,
  type CloudAgentGroup,
  type CloudAgentGroupChange,
  type CloudAgentGroupPatch,
  type CloudAgentProject,
  type CloudAgentReply,
  type CloudAgentSent,
  type CloudAgentStopped,
  type CloudAgentWorkspace,
  type CloudMessage,
  type CloudMessagePage,
  type CloudQuotaReport,
} from "./plugin-cloud-agent";
import {
  CLOUD_AGENT_ROTATE_BUDGET_MS,
  CLOUD_AGENT_ROTATE_MAX,
  CLOUD_AGENT_SETTLE_GRACE_MS,
  cloudAgentRotatedNote,
  cloudAgentRotateWait,
  cloudAgentSettleWait,
  type CloudAccount,
  type CloudAccountList,
  type CloudAccountQuota,
  type CloudProxy,
  type CloudProxyRotated,
} from "./plugin-cloud-agent-account";

// 直连网关 (BotArk REST v1, #1737 v2 P2 P3): 主人端拿管理密钥直调 <base>/api/v1/..., 回的形状与 CF 代理 (server/src/cloud-agent) 一致; 服务端代理也用这里的改法

type Obj = Record<string, unknown>;
/** 调一次网关: path 不带 /api/v1 前缀; 网关的 4xx 原样抛 ApiFail, 连不上由实现决定 (客户端据此回落代理)。 */
export type CloudDirectCall = (method: string, path: string, body?: unknown, signal?: AbortSignal) => Promise<Obj>;

/** 切点 cloud-agent.direct.route (v2 第 4 节): 这一请求直连哪台网关, 用哪种凭证; null 走旧 CF 代理 (只在 P7 删代理前存在)。 */
export const CLOUD_DIRECT_ROUTE_POINT = "cloud-agent.direct.route";
export type CloudDirectRouteIn = { gateway: string; role: "owner" | "shared"; method: string; path: string };
export type CloudDirectRoute = { base: string; auth: "admin" | "principal" } | null;
/** core: 主人用管理密钥直连 (base 为空说明还没拿到密钥, 走代理); 共享 (P5) 用子凭证。 */
export const directRouteCore = (x: CloudDirectRouteIn, base: string | undefined): CloudDirectRoute => (base ? { base, auth: x.role === "owner" ? "admin" : "principal" } : null);

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const obj = (v: unknown): Obj => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Obj) : {});
const arr = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(obj) : []);
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const enc = encodeURIComponent;
const pick = (body: Obj, ...keys: string[]) => Object.fromEntries(keys.filter((k) => str(body[k])).map((k) => [k, str(body[k])]));
const acc = (accountId: string) => `/accounts/${enc(accountId)}`;
const GROUP_BYTES = 3;
const hex = (n: number) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, "0")).join("");

/** 网关会话列表 -> CloudAgentProject (云端新版给毫秒 activityMs, 旧版只有字符串 activityAt)。 */
export function normalizeProjects(raw: unknown): CloudAgentProject[] {
  return arr(obj(raw).projects).map((p) => ({
    id: str(p.id),
    kind: str(p.kind) || "project",
    title: str(p.title),
    ...(p.favorite === true ? { favorite: true } : {}),
    ...(typeof p.activityMs === "number" && p.activityMs > 0 ? { activityAt: p.activityMs } : Number.isFinite(Date.parse(str(p.activityAt))) ? { activityAt: Date.parse(str(p.activityAt)) } : {}),
    ...(str(p.status) ? { status: str(p.status).toLowerCase() } : {}),
    ...(str(p.aliasOf) ? { aliasOf: str(p.aliasOf) } : {}),
  }));
}

/** 新建会话的回包 -> {id, kind, title}。 */
export function normalizeNewProject(raw: unknown, title?: string): CloudAgentProject {
  const p = obj(obj(raw).project);
  return { id: str(p.id), kind: str(p.kind) || "project", title: str(p.title) || title || "" };
}

/** 改分组 / Agent: 取快照叠改动并校验, 带基线 rev 提交; 落后重读重放一次 (#975); 本次新建或改动的分组保留 (#1098), 返回叠好的快照。 */
// seed (#2040): 刚读过的快照当第一次提交的基线 (调用方保证只给一次), 带 rev 提交, 落后重读重放时 seed 已空照旧读
export function mutateWorkspace(call: CloudDirectCall, build: (current: CloudAgentWorkspace) => CloudAgentGroupPatch, seed?: () => CloudAgentWorkspace | undefined): Promise<CloudAgentWorkspace> {
  return retryStale(async () => {
    const current = seed?.() ?? normalizeWorkspace(await call("GET", "/workspace"));
    const next = applyPatch(current, build(current));
    const before = new Map(current.groups.map((g) => [g.id, g]));
    const keep = next.groups
      .filter((g) => {
        const b = before.get(g.id);
        return !b || b.name !== g.name || b.parentId !== g.parentId || b.collapsed !== g.collapsed || b.order !== g.order;
      })
      .map((g) => g.id);
    await call("POST", "/workspace/metadata", withBase(metaBody(next, keep), current.rev));
    return next;
  });
}

/** 账号改名 / 分组 / 置顶写回元数据 (带基线 rev, 落后重放一次), 返回改后的账号。 */
export async function patchAccountVia(call: CloudDirectCall, accountId: string, change: CloudAgentAgentPatch): Promise<CloudAccount> {
  const list = await retryStale(async () => {
    const [raw, wsRaw] = await Promise.all([call("GET", "/accounts"), call("GET", "/workspace")]);
    const ws = normalizeWorkspace(wsRaw);
    const fresh = normalizeAccounts(raw, ws);
    await call("POST", "/workspace/metadata", withBase(accountMetaBody(fresh, accountId, change), ws.rev));
    return fresh;
  });
  const before = list.accounts.find((a) => a.id === accountId)!;
  return { ...before, ...(change.name ? { name: change.name } : {}), ...(change.groupId ? { groupId: change.groupId } : {}), ...(change.pinned !== undefined ? { pinned: change.pinned } : {}) };
}

const SERVER_ERROR = 500;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * 直连时的 403 自动换 IP (#861, 原在 CF 的切点 cloud-agent.forbidden.retry): 上游 403 就换这个账号的出口再发同一请求, 最多 CLOUD_AGENT_ROTATE_MAX 次;
 * 换完等新出口 (cloudAgentRotateWait), 宽限内连不上或 5xx 同一 IP 退避重试 (#1053); 总预算 CLOUD_AGENT_ROTATE_BUDGET_MS; 最后抛上游原话加 "已自动换 IP N 次"。
 */
export async function withDirectRotate<T>(run: () => Promise<T>, rotate: () => Promise<unknown>, wait: (ms: number) => Promise<void> = sleep, now: () => number = Date.now): Promise<T> {
  const start = now();
  let rotated = 0;
  let settledAt = 0;
  let tries = 0;
  let last: ApiFail | undefined;
  const failWith = (e: ApiFail, rotateError?: string) => new ApiFail(e.status, e.code, e.message + cloudAgentRotatedNote(rotated, rotateError));
  for (;;) {
    try {
      return await run();
    } catch (e) {
      if (last && (!(e instanceof ApiFail) || e.status >= SERVER_ERROR)) {
        const ms = cloudAgentSettleWait(++tries);
        if (now() - settledAt >= CLOUD_AGENT_SETTLE_GRACE_MS || now() + ms - start > CLOUD_AGENT_ROTATE_BUDGET_MS) throw failWith(last);
        await wait(ms);
        continue;
      }
      if (!(e instanceof ApiFail && e.status === 403)) throw e;
      if (rotated >= CLOUD_AGENT_ROTATE_MAX || (rotated && now() - start >= CLOUD_AGENT_ROTATE_BUDGET_MS)) throw failWith(e);
      try {
        await rotate();
      } catch (r) {
        throw failWith(e, r instanceof Error ? r.message : String(r));
      }
      rotated++;
      last = e;
      tries = 0;
      await wait(Math.max(0, Math.min(cloudAgentRotateWait(rotated), CLOUD_AGENT_ROTATE_BUDGET_MS - (now() - start))));
      settledAt = now();
    }
  }
}

// 网关原样带回的状态 (同 CF 代理 callWith): 402 / 429 额度用完 (#1158) 不记成 502
const PASS = [400, 401, 403, 404, 409, ...QUOTA_STATUSES];

/** 网关错误回包 -> ApiFail (同 CF 代理 callWith: 上游错误码只透传 409 stale_rev 与 400 invalid_events, 其余记 cloud_agent)。 */
export function cloudDirectFail(status: number, body: unknown, text: string): ApiFail {
  const b = obj(body);
  const message = str(obj(b.error).message) || str(b.error) || text.slice(0, 200);
  const up = str(obj(b.error).code);
  const pass = PASS.includes(status);
  const code = (status === 409 && up === STALE_REV) || (status === 400 && up === CLOUD_AGENT_INVALID_EVENTS) ? up : CLOUD_AGENT_CODE;
  return new ApiFail(pass ? status : 502, code, pass && message ? message : `云端接口返回 ${status}`);
}

/** 一条接入的直连操作表: 读 (P2) 与写 (P3), 每个只打一到两次网关, 形状同 CF 代理对应接口。 */
export function cloudDirectOps(call: CloudDirectCall, at: { gateway: string; base: string }) {
  const norm = (accountId?: string) => normalizerOf(at.gateway, at.base, accountId);
  const limitOf = (limit?: number) => Math.max(1, Math.min(CLOUD_AGENT_MAX_MESSAGE_LIMIT, Math.floor(limit ?? CLOUD_AGENT_MESSAGE_LIMIT)));
  const workspace = async (): Promise<CloudAgentWorkspace> => normalizeWorkspace(await call("GET", "/workspace"));
  const projectMessages = async (accountId: string, projectId: string, limit?: number, before?: string): Promise<CloudMessagePage> => {
    const body = await call("GET", `${acc(accountId)}/projects/${enc(projectId)}/messages?limit=${limitOf(limit)}${before ? `&before=${enc(before)}` : ""}`);
    return { messages: arr(body.messages).map(norm(accountId)), ...cloudPageOf(body) };
  };
  const agentMessages = async (agentId: string, scope: { accountId?: string; projectId?: string }, limit?: number): Promise<CloudMessage[]> => {
    if (scope.accountId && scope.projectId) return (await projectMessages(scope.accountId, scope.projectId, limit)).messages;
    return arr((await call("GET", `/bots/${enc(agentId)}/messages?limit=${limitOf(limit)}`)).messages).map(norm());
  };
  const proxy = async (accountId: string): Promise<CloudProxy> => normalizeProxy((await call("GET", `${acc(accountId)}/proxy`)).proxy);
  const rotate = async (accountId: string): Promise<CloudProxyRotated> => {
    const body = await call("POST", `${acc(accountId)}/proxy/rotate`, {});
    return { proxy: normalizeProxy(body.proxy), probed: num(body.probed), removed: num(body.removed) };
  };
  const mutate = (build: (c: CloudAgentWorkspace) => CloudAgentGroupPatch) => mutateWorkspace(call, build);
  return {
    health: async (): Promise<{ ok: boolean; version?: string }> => ({ ok: true, ...pick(await call("GET", "/health"), "version") }),
    workspace,
    accounts: async (): Promise<CloudAccountList> => {
      const [raw, ws] = await Promise.all([call("GET", "/accounts"), workspace()]);
      return normalizeAccounts(raw, ws);
    },
    accountQuota: async (accountId: string, signal?: AbortSignal): Promise<CloudAccountQuota> => {
      const q = normalizeQuotaAccount(await call("GET", `${acc(accountId)}/quota`, undefined, signal));
      return { ...q, accountId: q.accountId || accountId };
    },
    quota: async (): Promise<CloudQuotaReport> => normalizeQuotaReport(await call("GET", "/quota")),
    projects: async (accountId: string): Promise<CloudAgentProject[]> => normalizeProjects(await call("GET", `${acc(accountId)}/projects`)),
    projectMessages,
    agentMessages,
    /** 按 messageId 精确找这一回合的回复 (#880); 找不到或还在生成就 pending。 */
    reply: async (agentId: string, messageId: string, scope: { accountId?: string; projectId?: string }): Promise<CloudAgentReply> => {
      const turn = replyTurn(await agentMessages(agentId, scope), messageId);
      return { messageId, pending: !turn.length || stillRunning(turn.at(-1)!), ...(turn[0] ? { reply: turn[0] } : {}) };
    },
    proxy,
    rotate,
    // 写 (P3): 发送与新开会话被上游 403 时换 IP 重试
    sendToProject: async (accountId: string, projectId: string, text: string): Promise<{ accepted: true; projectId: string; accountId: string; messageId?: string }> => {
      const body = await withDirectRotate(() => call("POST", `${acc(accountId)}/projects/${enc(projectId)}/messages`, { text }), () => rotate(accountId));
      return { accepted: true, projectId, accountId, ...pick(body, "messageId") };
    },
    sendToAgent: async (agentId: string, text: string): Promise<CloudAgentSent> => {
      const ws = await workspace();
      const accountId = findAgent(ws, agentId)?.accountId;
      const send = () => call("POST", `/bots/${enc(agentId)}/messages`, { text });
      const body = accountId ? await withDirectRotate(send, () => rotate(accountId)) : await send();
      return { accepted: true, agentId, ...pick(body, "messageId", "accountId", "projectId") };
    },
    createProject: async (accountId: string, title?: string): Promise<CloudAgentProject> =>
      normalizeNewProject(await withDirectRotate(() => call("POST", `${acc(accountId)}/projects`, title ? { title } : {}), () => rotate(accountId)), title),
    deleteProject: async (accountId: string, projectId: string): Promise<{ deleted: true }> => (await call("DELETE", `${acc(accountId)}/projects/${enc(projectId)}`), { deleted: true }),
    /** 停止会话正在跑的回复; 云端还没有这个接口 (404) 时 unsupported, 由调用方只停本地。 */
    stop: async (accountId: string, projectId: string): Promise<CloudAgentStopped> => {
      try {
        await call("POST", `${acc(accountId)}/projects/${enc(projectId)}/stop`, {});
        return { ok: true };
      } catch (e) {
        if (e instanceof ApiFail && e.status === 404) return { ok: false, unsupported: true };
        throw e;
      }
    },
    watch: async (accountId: string, projectId?: string): Promise<{ watching: boolean; projectId?: string }> => {
      const body = await call("POST", `${acc(accountId)}/watch`, projectId ? { projectId } : {});
      return { watching: body.watching === true, ...pick(body, "projectId") };
    },
    patchAccount: (accountId: string, change: CloudAgentAgentPatch): Promise<CloudAccount> => patchAccountVia(call, accountId, change),
    patchAgent: async (agentId: string, change: CloudAgentAgentPatch): Promise<CloudAgent> => findAgent(await mutate(() => ({ agents: [{ id: agentId, ...change }] })), agentId)!,
    addGroup: async (name: string, parentId?: string): Promise<CloudAgentGroup> => {
      const id = "g_" + hex(GROUP_BYTES);
      await mutate((c) => addGroupPatch(c, id, name, parentId));
      return { id, name, ...(parentId ? { parentId } : {}) };
    },
    changeGroup: async (groupId: string, change: CloudAgentGroupChange): Promise<void> => void (await mutate((c) => renameGroupPatch(c, groupId, change))),
    removeGroup: async (groupId: string): Promise<void> => void (await mutate((c) => removeGroupPatch(c, groupId))),
  };
}

export type CloudDirectOps = ReturnType<typeof cloudDirectOps>;
