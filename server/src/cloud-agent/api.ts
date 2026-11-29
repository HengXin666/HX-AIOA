import {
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
  parseCloudAgentRename,
  parseCloudAgentText,
  parseCloudAgentWorkspacePatch,
} from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST, DELETE, GET, PATCH, POST } from "../constants";
import { type Core, type Handler, OWNER, type ReqCtx, type Route, route } from "../core";
import { ApiFail, clampInt, json, pathParam, readJson } from "../http";
import type { PluginContext } from "../plugins/sdk/types";
import type { CloudAgentService, MessageScope } from "./service";
import { publicWatch, watch } from "./watch";

/** 插件服务实例; 启用门控由宿主统一做 (scope owner, 只看主人的启用)。 */
const svcOf = (core: Core): CloudAgentService => core.l2a.get(CLOUD_AGENT_PLUGIN);
// 只有主人能用: 访问令牌等于远端服务的控制权, 不开放给 Agent 的 key
const r = (method: string, path: string, h: Handler) => route(method, path, OWNER, h);
const bad = (text: string) => new ApiFail(400, CODE_BAD_REQUEST, text);
const OK = { ok: true };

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

// 后台提醒是主人的开关 (#187): 只有 ?watch=1 才登记盯回复; 页面开着时客户端直连远端事件流, 不靠 Hub
async function watched<T extends { messageId?: string; accountId?: string; projectId?: string }>(c: ReqCtx, ctx: PluginContext, sent: T, w: { gateway: string; agentId: string; text: string }): Promise<T & { watch?: string }> {
  const svc = svcOf(c.core);
  if (c.url.searchParams.get(QUERY_CLOUD_AGENT_WATCH) !== "1" || !sent.messageId || !svc.watches) return sent;
  const agentName = await svc.agent(w.gateway, w.agentId).then((a) => a.name).catch(() => undefined);
  const id = await watch(svc.watches, ctx, { ...w, messageId: sent.messageId, ...(sent.accountId && sent.projectId ? { accountId: sent.accountId, projectId: sent.projectId } : {}), ...(agentName ? { agentName } : {}) });
  return id ? { ...sent, watch: id } : sent;
}

export const cloudAgentRoutes = (ctx: PluginContext): Route[] => [
  r(GET, PATH_CLOUD_AGENT_WATCHES, (c) => json({ watches: (svcOf(c.core).watches?.list() ?? []).map(publicWatch) })),
  r(DELETE, PATH_CLOUD_AGENT_WATCH, (c) => {
    const id = pathParam(c.params, 0);
    if (!isCloudAgentRef(id)) throw bad("watchId 不合法");
    return json({ ok: svcOf(c.core).watches?.remove(id) ?? false });
  }),
  r(GET, PATH_CLOUD_AGENT_GATEWAYS, async (c) => json({ gateways: await svcOf(c.core).list(c.url.searchParams.get("health") === "1") })),
  r(POST, PATH_CLOUD_AGENT_GATEWAYS, async (c) => json(await svcOf(c.core).add(await body(c, parseCloudAgentGateway)))),
  r(PATCH, PATH_CLOUD_AGENT_GATEWAY, async (c) => {
    const id = gw(c);
    svcOf(c.core).rename(id, (await body(c, parseCloudAgentRename)).name);
    return json(OK);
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
    return json(await watched(c, ctx, await svcOf(c.core).send(id, agentId, input.text, input.projectId), { gateway: id, agentId, text: input.text }));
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
    return json(await watched(c, ctx, sent, { gateway: id, agentId: accountId, text: input.text }));
  }),
];
