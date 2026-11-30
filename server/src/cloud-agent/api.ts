import {
  PATH_CLOUD_AGENT_ACCOUNT,
  PATH_CLOUD_AGENT_ACCOUNT_PROJECTS,
  PATH_CLOUD_AGENT_ACCOUNT_PROXY,
  PATH_CLOUD_AGENT_ACCOUNT_PROXY_ROTATE,
  PATH_CLOUD_AGENT_ACCOUNT_PROJECT,
  PATH_CLOUD_AGENT_ACCOUNT_WATCH,
  PATH_CLOUD_AGENT_ACCOUNT_QUOTA,
  PATH_CLOUD_AGENT_ACCOUNTS,
  PATH_CLOUD_AGENT_RUNS,
  CLOUD_AGENT_MESSAGE_LIMIT,
  CLOUD_AGENT_MAX_MESSAGE_LIMIT,
  CLOUD_AGENT_PLUGIN,
  PATH_CLOUD_AGENT_AGENT,
  PATH_CLOUD_AGENT_AGENTS,
  PATH_CLOUD_AGENT_DIRECT,
  PATH_CLOUD_AGENT_GATEWAY,
  PATH_CLOUD_AGENT_GATEWAYS,
  PATH_CLOUD_AGENT_GROUP,
  PATH_CLOUD_AGENT_GROUPS,
  PATH_CLOUD_AGENT_HEALTH,
  PATH_CLOUD_AGENT_MESSAGES,
  PATH_CLOUD_AGENT_NOTIFY,
  PATH_CLOUD_AGENT_PROJECTS,
  PATH_CLOUD_AGENT_PROJECT_MESSAGES,
  PATH_CLOUD_AGENT_QUOTA,
  PATH_CLOUD_AGENT_REPLY,
  PATH_CLOUD_AGENT_WATCH,
  PATH_CLOUD_AGENT_WATCHES,
  PATH_CLOUD_AGENT_WORKSPACE,
  QUERY_CLOUD_AGENT_WATCH,
  isCloudAgentId,
  isCloudAgentRef,
  parseCloudAgentAgentPatch,
  parseCloudAgentGateway,
  parseCloudAgentGroup,
  parseCloudAgentNotify,
  parseCloudAgentRename,
  parseCloudAgentText,
  parseCloudAgentWorkspacePatch,
} from "@hx-aioa/protocol";
import { baseOf } from "../api-chats";
import { CODE_BAD_REQUEST, DELETE, GET, PATCH, POST } from "../constants";
import { type Core, type Handler, OWNER, type ReqCtx, type Route, route } from "../core";
import { ApiFail, clampInt, json, pathParam, readJson } from "../http";
import type { PluginContext } from "../plugins/sdk/types";
import { accountProxy, accountQuota, createProject, deleteProject, listAccounts, patchAccount, rotateProxy, watchAccount } from "./account-ops";
import type { CloudAgentService, MessageScope } from "./service";

/** 插件服务实例; 启用门控由宿主统一做 (scope owner, 只看主人的启用)。 */
const svcOf = (core: Core): CloudAgentService => core.l2a.get(CLOUD_AGENT_PLUGIN);
// 只有主人能用: 访问令牌等于远端服务的控制权, 不开放给 Agent 的 key
const r = (method: string, path: string, h: Handler) => route(method, path, OWNER, h);
const bad = (text: string) => new ApiFail(400, CODE_BAD_REQUEST, text);
const OK = { ok: true };
const TITLE_MAX = 80;

/** 路径里的接入 id 与远端 id 都先校验 (编码与字符集), 不合法 400, 不打远端。 */
function gw(c: ReqCtx): string {
  const id = pathParam(c.params, 0);
  if (!isCloudAgentId(id)) throw bad("接入 id 不合法");
  return id;
}
function ref(c: ReqCtx, i: number, name: string): string {
  const v = pathParam(c.params, i);
  if (!isCloudAgentRef(v)) throw bad(`${name} 只能包含字母, 数字, . _ : -, 最长 128`);
  return v;
}
function query(c: ReqCtx, name: string): string | undefined {
  const v = c.url.searchParams.get(name);
  if (v === null || v === "") return undefined;
  if (!isCloudAgentRef(v)) throw bad(`${name} 不合法`);
  return v;
}
/** accountId 与 projectId 要么都给 (直接取那个会话), 要么都不给 (取 Agent 当前的消息)。 */
function scope(c: ReqCtx): MessageScope {
  const accountId = query(c, "accountId");
  const projectId = query(c, "projectId");
  if (!accountId !== !projectId) throw bad("accountId 与 projectId 要一起给");
  return accountId && projectId ? { accountId, projectId } : {};
}
async function body<T>(c: ReqCtx, parse: (raw: unknown) => T | string): Promise<T> {
  const v = parse(await readJson(c.req));
  if (typeof v === "string") throw bad(v);
  return v;
}
const limitOf = (c: ReqCtx) => clampInt(c.url.searchParams.get("limit"), CLOUD_AGENT_MESSAGE_LIMIT, CLOUD_AGENT_MAX_MESSAGE_LIMIT) || CLOUD_AGENT_MESSAGE_LIMIT;

// 后台提醒是主人的开关 (#187): ?watch=1 兼容旧客户端, 没开提醒时先开并登记这条发送; 不再排闹钟
async function reminded<T extends { messageId?: string; accountId?: string; projectId?: string }>(c: ReqCtx, sent: T, w: { gateway: string; agentId?: string; text: string }): Promise<T> {
  if (c.url.searchParams.get(QUERY_CLOUD_AGENT_WATCH) !== "1" || !sent.messageId) return sent;
  const svc = svcOf(c.core);
  if (!svc.notifyState(w.gateway).enabled) await svc.setNotify(w.gateway, true, baseOf(c.url));
  svc.recordSent(w.gateway, { messageId: sent.messageId, agentId: w.agentId, accountId: sent.accountId, projectId: sent.projectId, text: w.text });
  return sent;
}

export const cloudAgentRoutes = (_ctx: PluginContext): Route[] => [
  // 旧盯回复接口: 保留形状, 新版本由云端回调推送, 不再有在盯的条目
  r(GET, PATH_CLOUD_AGENT_WATCHES, () => json({ watches: [] })),
  r(DELETE, PATH_CLOUD_AGENT_WATCH, (c) => {
    const id = pathParam(c.params, 0);
    if (!isCloudAgentRef(id)) throw bad("watchId 不合法");
    return json({ ok: true });
  }),
  // 后台提醒常开 (#187): 列表时把还没注册回调的接入补注册一次
  r(GET, PATH_CLOUD_AGENT_GATEWAYS, async (c) => {
    const svc = svcOf(c.core);
    await svc.ensureNotify(baseOf(c.url));
    return json({ gateways: await svc.list(c.url.searchParams.get("health") === "1") });
  }),
  r(POST, PATH_CLOUD_AGENT_GATEWAYS, async (c) => {
    const svc = svcOf(c.core);
    const added = await svc.add(await body(c, parseCloudAgentGateway));
    await svc.ensureNotify(baseOf(c.url));
    return json({ ...added, notify: svc.notifyState(added.id) });
  }),
  r(GET, PATH_CLOUD_AGENT_RUNS, (c) => json({ runs: svcOf(c.core).runs(gw(c)) })),
  r(GET, PATH_CLOUD_AGENT_ACCOUNTS, async (c) => json(await listAccounts(svcOf(c.core), gw(c)))),
  r(PATCH, PATH_CLOUD_AGENT_ACCOUNT, async (c) => {
    const id = gw(c);
    const accountId = ref(c, 1, "accountId");
    return json(await patchAccount(svcOf(c.core), id, accountId, await body(c, parseCloudAgentAgentPatch)));
  }),
  r(GET, PATH_CLOUD_AGENT_ACCOUNT_QUOTA, async (c) => {
    const id = gw(c);
    return json(await accountQuota(svcOf(c.core), id, ref(c, 1, "accountId")));
  }),
  r(GET, PATH_CLOUD_AGENT_ACCOUNT_PROXY, async (c) => {
    const id = gw(c);
    return json({ proxy: await accountProxy(svcOf(c.core), id, ref(c, 1, "accountId")) });
  }),
  r(POST, PATH_CLOUD_AGENT_ACCOUNT_PROXY_ROTATE, async (c) => {
    const id = gw(c);
    return json(await rotateProxy(svcOf(c.core), id, ref(c, 1, "accountId")));
  }),
  r(POST, PATH_CLOUD_AGENT_ACCOUNT_PROJECTS, async (c) => {
    const id = gw(c);
    const accountId = ref(c, 1, "accountId");
    const raw = ((await readJson(c.req)) ?? {}) as { title?: unknown };
    const title = typeof raw.title === "string" ? raw.title.trim().slice(0, TITLE_MAX) : "";
    return json(await createProject(svcOf(c.core), id, accountId, title || undefined));
  }),
  r(DELETE, PATH_CLOUD_AGENT_ACCOUNT_PROJECT, async (c) => {
    const id = gw(c);
    return json(await deleteProject(svcOf(c.core), id, ref(c, 1, "accountId"), ref(c, 2, "projectId")));
  }),
  r(POST, PATH_CLOUD_AGENT_ACCOUNT_WATCH, async (c) => {
    const id = gw(c);
    const accountId = ref(c, 1, "accountId");
    const raw = ((await readJson(c.req)) ?? {}) as { projectId?: unknown };
    const projectId = typeof raw.projectId === "string" && isCloudAgentRef(raw.projectId) ? raw.projectId : undefined;
    return json(await watchAccount(svcOf(c.core), id, accountId, projectId));
  }),
  r(PATCH, PATH_CLOUD_AGENT_GATEWAY, async (c) => {
    const id = gw(c);
    svcOf(c.core).rename(id, (await body(c, parseCloudAgentRename)).name);
    return json(OK);
  }),
  r(POST, PATH_CLOUD_AGENT_NOTIFY, async (c) => {
    const id = gw(c);
    const input = await body(c, parseCloudAgentNotify);
    return json(await svcOf(c.core).setNotify(id, input.enabled, baseOf(c.url)));
  }),
  r(DELETE, PATH_CLOUD_AGENT_GATEWAY, (c) => json({ ok: svcOf(c.core).remove(gw(c)) })),
  r(GET, PATH_CLOUD_AGENT_HEALTH, async (c) => json(await svcOf(c.core).health(gw(c)))),
  r(GET, PATH_CLOUD_AGENT_DIRECT, async (c) => json(await svcOf(c.core).direct(gw(c)))),
  r(GET, PATH_CLOUD_AGENT_WORKSPACE, async (c) => json(await svcOf(c.core).workspace(gw(c)))),
  r(PATCH, PATH_CLOUD_AGENT_WORKSPACE, async (c) => {
    const id = gw(c);
    return json(await svcOf(c.core).updateWorkspace(id, await body(c, parseCloudAgentWorkspacePatch)));
  }),
  r(GET, PATH_CLOUD_AGENT_QUOTA, async (c) => json(await svcOf(c.core).quota(gw(c)))),
  r(GET, PATH_CLOUD_AGENT_AGENTS, async (c) => json({ agents: (await svcOf(c.core).workspace(gw(c))).agents })),
  r(GET, PATH_CLOUD_AGENT_AGENT, async (c) => {
    const id = gw(c);
    return json(await svcOf(c.core).agent(id, ref(c, 1, "agentId")));
  }),
  r(PATCH, PATH_CLOUD_AGENT_AGENT, async (c) => {
    const id = gw(c);
    const agentId = ref(c, 1, "agentId");
    return json(await svcOf(c.core).patchAgent(id, agentId, await body(c, parseCloudAgentAgentPatch)));
  }),
  r(GET, PATH_CLOUD_AGENT_MESSAGES, async (c) => {
    const id = gw(c);
    return json({ messages: await svcOf(c.core).messages(id, ref(c, 1, "agentId"), scope(c), limitOf(c)) });
  }),
  r(POST, PATH_CLOUD_AGENT_MESSAGES, async (c) => {
    const id = gw(c);
    const agentId = ref(c, 1, "agentId");
    const input = await body(c, parseCloudAgentText);
    return json(await reminded(c, await svcOf(c.core).send(id, agentId, input.text, input.projectId), { gateway: id, agentId, text: input.text }));
  }),
  r(GET, PATH_CLOUD_AGENT_REPLY, async (c) => {
    const id = gw(c);
    const agentId = ref(c, 1, "agentId");
    const messageId = query(c, "messageId");
    if (!messageId) throw bad("要给 messageId (发送返回的那个)");
    return json(await svcOf(c.core).reply(id, agentId, messageId, scope(c)));
  }),
  r(GET, PATH_CLOUD_AGENT_GROUPS, async (c) => json({ groups: (await svcOf(c.core).workspace(gw(c))).groups })),
  r(POST, PATH_CLOUD_AGENT_GROUPS, async (c) => {
    const id = gw(c);
    return json(await svcOf(c.core).addGroup(id, (await body(c, parseCloudAgentGroup)).name));
  }),
  r(PATCH, PATH_CLOUD_AGENT_GROUP, async (c) => {
    const id = gw(c);
    const groupId = ref(c, 1, "groupId");
    await svcOf(c.core).renameGroup(id, groupId, (await body(c, parseCloudAgentGroup)).name);
    return json(OK);
  }),
  r(DELETE, PATH_CLOUD_AGENT_GROUP, async (c) => {
    await svcOf(c.core).removeGroup(gw(c), ref(c, 1, "groupId"));
    return json(OK);
  }),
  r(GET, PATH_CLOUD_AGENT_PROJECTS, async (c) => {
    const id = gw(c);
    return json({ projects: await svcOf(c.core).projects(id, ref(c, 1, "accountId")) });
  }),
  r(GET, PATH_CLOUD_AGENT_PROJECT_MESSAGES, async (c) => {
    const id = gw(c);
    return json({ messages: await svcOf(c.core).projectMessages(id, ref(c, 1, "accountId"), ref(c, 2, "projectId"), limitOf(c)) });
  }),
  r(POST, PATH_CLOUD_AGENT_PROJECT_MESSAGES, async (c) => {
    const id = gw(c);
    const accountId = ref(c, 1, "accountId");
    const projectId = ref(c, 2, "projectId");
    const input = await body(c, parseCloudAgentText);
    // 按会话发: 盯回复时用 accountId / projectId 取那个会话, agentId 不参与匹配
    const sent = { ...(await svcOf(c.core).sendToProject(id, accountId, projectId, input.text)), accountId };
    return json(await reminded(c, sent, { gateway: id, text: input.text }));
  }),
];
