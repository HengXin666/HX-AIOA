import { API_MESSAGES_PATH, API_SEND_PATH, API_V1, PATH_AGENT_GUI, PATH_CLOUD_AGENT_HOOK, PATH_CHAT, PATH_GITHUB_TRACKED, PATH_HOOKS, PATH_HXOA_PUSH, QUERY_LIMIT, QUERY_SINCE, isBody, type Scope, type SendRequest } from "@hx-aioa/protocol";
import { routeKey } from "./sql-meter-day";
import { whoOfPrincipal } from "./sql-meter-who";
import { AGENT_ROUTES } from "./api-agent";
import { CF_ROUTES } from "./api-cf";
import { DEPLOY_ROUTES } from "./deploy-caps";
import { UPGRADE_ROUTES } from "./upgrade/api";
import { CF_BUDGET_ROUTES } from "./cf-budget";
import { CF_ENDPOINT_ROUTES } from "./cf-endpoints";
import { CF_ZONE_ROUTES } from "./api-cf-zones";
import { CF_STORAGE_ROUTES } from "./api-cf-storage";
import { CHAT_ROUTES } from "./api-chats";
import { ownerPage } from "./room-access";
import { CHAT_META_ROUTES } from "./api-chat-meta";
import { TOPIC_ROUTES } from "./topic/api";
import { THREAD_ROUTES } from "./ctx/thread-api";
import { BUNDLE_ROUTES } from "./api-bundle";
import { SENDER_ROUTES } from "./api-senders";
import { AVATAR_ROUTES } from "./avatar/api";
import { FEED_TAG_ROUTES } from "./api-feed-tags";
import { FEED_SIGNAL_ROUTES } from "./api-feed-signals";
import { FEED_REFILL_ROUTES } from "./api-feed-refill";
import { PRESENCE_ROUTES } from "./api-presence";
import { MEMORY_ROUTES } from "./api-agent-memory";
import { AGENT_NEXT_ROUTES } from "./api-agent-next";
import { CHAT_DELETE_ROUTES } from "./api-chat-delete";
import { RECALL_ROUTES } from "./recall";
import { REACTION_ROUTES } from "./reactions";
import { EDIT_ROUTES } from "./edit";
import { MSG_PIN_ROUTES } from "./msg-pin/api";
import { CONTEXT_ROUTES } from "./context/api";
import { SCOPED_FILE_ROUTES } from "./space/api";
import { ROOM_ROUTES } from "./api-rooms";
import { FILE_ROUTES } from "./files/api";
import { DRIVE_ROUTES } from "./drive/api";
import { PLUGIN_ROUTES } from "./plugins/api";
import { ALLOW_ROUTES } from "./plugins/api-allow";
import { SOURCE_ROUTES } from "./plugins/api-sources";
import { DEV_ROUTES } from "./plugins/api-dev";
import { COMPAT_ROUTES } from "./compat";
import { PDATA_ROUTES } from "./plugins/api-pdata";
import { SHARE_ROUTES } from "./plugins/api-shares";
import { TRANSLATE_ROUTES } from "./translate/api";
import { CONFIG_ROUTES } from "./api-config";
import { chatParams } from "./chat-ids";
import { INTEGRATION_ROUTES } from "./api-integrations";
import { PROBE_ROUTES } from "./api-probes";
import { AGENT_GUI_ROUTES } from "./api-agent-gui";
import { RELAY_ROUTES } from "./api-relay";
import { SPACE_ROUTES } from "./api-spaces";
import { WEBPUSH_ROUTES } from "./webpush/api";
import { PROFILE_ROUTES } from "./profile";
import { PROJECTS_ROUTES } from "./projects/routes";
import { CONVERGE_ROUTES } from "./converge/api";
import { CTX_GRANT_ROUTES } from "./ctx/grants-api";
import { CTX_REPLACE_ROUTES } from "./ctx/replace";
import { CTX_RECONNECT_ROUTES } from "./ctx/reconnect";
import { CTX_RELINK_ROUTES } from "./ctx/relink";
import { DISPATCH_STATS_ROUTES } from "./ctx/dispatch-stats";
import { HANDOFF_QUANT_ROUTES } from "./ctx/handoff-day";
import { DISPATCH_FAIL_ROUTES } from "./ctx/dispatch-fail";
import { RECEIPT_STATS_ROUTES } from "./ctx/receipt-stats";
import { LOCAL_POOL_ROUTES } from "./ctx/local-pool";
import { PROMPT_ROUTES } from "./prompts/api";
import { SPEC_ROUTES } from "./prompts/spec-api";
import { PUSH_BOT_ROUTES } from "./push-bot/api";
import { rateLimited } from "./push-bot/rate";
import { handleCtx, isCtxPath } from "./ctx/route";
export { ctxParts } from "./ctx/wire";
export { isCtxSocket, isCtxWs } from "./ctx/route";
import { EVENT_ROUTES, messageInput, originOf, writeEvent } from "./api-events";
import { credentialOf, isOwnerToken } from "./auth";
import {
  CODE_FORBIDDEN,
  CODE_NOT_FOUND,
  CODE_RATE_LIMITED,
  CODE_UNAUTHORIZED,
  ERR_BAD_BODY,
  ERR_FORBIDDEN,
  ERR_NOT_FOUND,
  ERR_RATE,
  ERR_UNAUTHORIZED,
  GET,
  HISTORY_DEFAULT_LIMIT,
  HISTORY_MAX_LIMIT,
  PATCH,
  POST,
  SRC_API_DEFAULT,
} from "./constants";
import { type Core, type Principal, type Route, allowed } from "./core";
import { GUIDE_ROUTES, stampGuide } from "./agent-sync";
import { handleHook } from "./hooks";
import { handleCloudAgentHook } from "./cloud-agent/webhook";
import { hookRoute } from "./cloud-agent/hook-kind";
import { handleHxoaPush } from "./hxoa/push";
import { handleHxoaTracked } from "./hxoa/tracked";
import { FLOW_ROUTES } from "./workflow/flow-api";
import { ApiFail, clampInt, fail, json, readJson } from "./http";

// 只认这些段后面的 {plugin} / {id} 是插件 id (plugin-allow, plugin-sources 等的 id 是别的东西)
const PLUGIN_PARAM = /\/(?:pdata|plugin-view|plugin-view-diag|plugin-actions|plugin-command|plugin-settings|plugin-asset|plugin-dev)\/\{(?:plugin|id)\}/;
/** 路由模板里插件 id 那一段的值: /pdata/{plugin}/..., /plugin-view/{id}/... 等; 没有返回空串。 */
export function pluginParam(path: string, m: RegExpExecArray): string {
  const hit = PLUGIN_PARAM.exec(path);
  if (!hit) return "";
  const at = (path.slice(0, hit.index + hit[0].length).match(/\{/g) ?? []).length;
  return decodeURIComponent(m[at] ?? "");
}
import { toMsgFrame } from "./sockets";
import { RouteTable, compilePath } from "./route-table";

/** 内核路由表 (不含插件路由), 单测核对注册表分桶与整表顺序扫命中一致。 */
export const ROUTES: readonly Route[] = [...EVENT_ROUTES, ...CONFIG_ROUTES, ...AGENT_ROUTES, ...SPACE_ROUTES, ...CHAT_ROUTES, ...GUIDE_ROUTES, ...CHAT_META_ROUTES, ...BUNDLE_ROUTES, ...SENDER_ROUTES, ...AVATAR_ROUTES, ...FEED_TAG_ROUTES, ...FEED_SIGNAL_ROUTES, ...FEED_REFILL_ROUTES, ...PRESENCE_ROUTES, ...MEMORY_ROUTES, ...AGENT_NEXT_ROUTES, ...CHAT_DELETE_ROUTES, ...ROOM_ROUTES, ...FILE_ROUTES, ...DRIVE_ROUTES, ...PLUGIN_ROUTES, ...ALLOW_ROUTES, ...SOURCE_ROUTES, ...DEV_ROUTES, ...COMPAT_ROUTES, ...PDATA_ROUTES, ...SHARE_ROUTES, ...TRANSLATE_ROUTES, ...RECALL_ROUTES, ...REACTION_ROUTES, ...EDIT_ROUTES, ...MSG_PIN_ROUTES, ...CONTEXT_ROUTES, ...SCOPED_FILE_ROUTES, ...INTEGRATION_ROUTES, ...RELAY_ROUTES, ...PROBE_ROUTES, ...CF_ROUTES, ...CF_ENDPOINT_ROUTES, ...CF_BUDGET_ROUTES, ...CF_ZONE_ROUTES, ...CF_STORAGE_ROUTES, ...DEPLOY_ROUTES, ...UPGRADE_ROUTES, ...WEBPUSH_ROUTES, ...AGENT_GUI_ROUTES, ...PROFILE_ROUTES, ...PROJECTS_ROUTES, ...CONVERGE_ROUTES, ...CTX_GRANT_ROUTES, ...CTX_REPLACE_ROUTES, ...CTX_RECONNECT_ROUTES, ...CTX_RELINK_ROUTES, ...PROMPT_ROUTES, ...SPEC_ROUTES, ...FLOW_ROUTES, ...TOPIC_ROUTES, ...THREAD_ROUTES, ...PUSH_BOT_ROUTES, ...DISPATCH_STATS_ROUTES, ...HANDOFF_QUANT_ROUTES, ...DISPATCH_FAIL_ROUTES, ...RECEIPT_STATS_ROUTES, ...LOCAL_POOL_ROUTES];
// 内核路由 + 服务端插件的路由 (门控已由插件宿主包好); 每个 Hub 算一次
const tableOf = new WeakMap<Core, RouteTable<Route>>();
function table(core: Core): RouteTable<Route> {
  let t = tableOf.get(core);
  if (!t) tableOf.set(core, (t = new RouteTable([...ROUTES, ...core.l2a.routes()])));
  return t;
}
// 公开入口 (#1194): 不认 bearer, 各自验签, 先于鉴权分发; 按方法分桶, 同路径别的方法 (如 PUT 关注清单) 照旧进内核表; 按登记顺序首个命中
type PublicRoute = { method: string; path: string; re: RegExp; run: (core: Core, req: Request, url: URL, p: string[]) => Promise<Response> };
const pub = (path: string, run: PublicRoute["run"], method = POST): PublicRoute => ({ method, path, re: compilePath(path), run });
export const PUBLIC_ROUTES: readonly PublicRoute[] = [
  pub(`${PATH_HOOKS}/{source}/{secret}`, (core, req, url, p) => handleHook(core, req, url, p[0] ?? "", p[1] ?? "")),
  // 云 Agent 回调: 由插件自己验签 (X-Webhook-Signature); 出口按种类计量, Worker 问时告知 hxoad 在盯 (#1882)
  pub(PATH_CLOUD_AGENT_HOOK, (core, req, _url, p) => hookRoute(core, req, p[0] ?? "", (r) => handleCloudAgentHook(core, r, p[0] ?? ""))),
  // hxoad 推送: hxoa 插件按接入验签 (X-Hxoa-Signature)
  pub(PATH_HXOA_PUSH, (core, req, _url, p) => handleHxoaPush(core, req, decodeURIComponent(p[0] ?? ""))),
  // hxoad 读关注清单 (#1376): 按推送登记验签 (X-Hxoa-Timestamp + X-Hxoa-Signature), 只读
  pub(PATH_GITHUB_TRACKED, (core, req) => handleHxoaTracked(core, req), GET),
];
export const PUBLIC_TABLE = new RouteTable(PUBLIC_ROUTES);

export async function principalOf(core: Core, req: Request, url: URL): Promise<Principal | null> {
  const cred = credentialOf(req, url);
  if (isOwnerToken(cred, core.env.AUTH_TOKEN)) return { owner: true };
  const key = await core.registry.keyBySecret(cred);
  return key ? { owner: false, key } : null;
}

const LEGACY_SEND_SCOPES: readonly Scope[] = ["messages:send", "probe"];

// 旧接口: /api/send 等价于 /api/v1/messages 直发给母号, /api/messages 返回旧 msg 帧
async function legacy(core: Core, req: Request, url: URL, who: Principal): Promise<Response | null> {
  if (url.pathname === API_SEND_PATH && req.method === POST) {
    // 探针告警 (tools/probe.mjs) 用探针自己的 key 发给母号, 探针 key 只有 probe scope (api-probes.ts)
    if (!LEGACY_SEND_SCOPES.some((s) => allowed(who, s))) return fail(403, ERR_FORBIDDEN, CODE_FORBIDDEN);
    const payload = (await readJson(req)) as SendRequest | undefined;
    if (!payload || !isBody(payload.body)) return fail(400, ERR_BAD_BODY);
    const input = messageInput({ text: payload.body.text });
    if (typeof input === "string") return fail(400, input);
    const r = await writeEvent(core, who, input, originOf(core, who, payload.src || SRC_API_DEFAULT));
    const ev = await core.store.get(r.id);
    return json({ seq: ev?.seq ?? 0, ts: ev?.ts ?? Date.now() });
  }
  if (url.pathname === API_MESSAGES_PATH && req.method === GET) {
    if (!who.owner) return fail(403, ERR_FORBIDDEN, CODE_FORBIDDEN);
    const since = clampInt(url.searchParams.get(QUERY_SINCE), 0, Number.MAX_SAFE_INTEGER);
    const limit = clampInt(url.searchParams.get(QUERY_LIMIT), HISTORY_DEFAULT_LIMIT, HISTORY_MAX_LIMIT);
    return json((await ownerPage(core, limit, since, (from) => core.store.since(from, limit))).map(toMsgFrame));
  }
  return null;
}

// 没读请求体就提前返回时先丢弃它, 否则 workerd 会报 "请求流未读完" 并影响同一连接的下一个请求
async function early(req: Request, res: Response): Promise<Response> {
  if (req.body && !req.bodyUsed) await req.arrayBuffer().catch(() => undefined);
  return res;
}

export async function handleHttp(core: Core, req: Request, pre?: Principal): Promise<Response> {
  const url = new URL(req.url);
  try {
    const open = PUBLIC_TABLE.find(req.method, url.pathname);
    if (open) return await open.route.run(core, req, url, open.params);
    if (isCtxPath(url.pathname)) return await handleCtx(core, req, url);
    const who = pre ?? (await principalOf(core, req, url));
    if (!who) return await early(req, fail(401, ERR_UNAUTHORIZED, CODE_UNAUTHORIZED));
    core.meter?.as(...whoOfPrincipal(who));
    if (!who.owner && !core.registry.allow(who.key)) return await early(req, rateLimited(fail(429, ERR_RATE, CODE_RATE_LIMITED)));
    if (!url.pathname.startsWith(API_V1) && !url.pathname.startsWith(PATH_AGENT_GUI)) return (await legacy(core, req, url, who)) ?? fail(404, ERR_NOT_FOUND, CODE_NOT_FOUND);
    const hit = table(core).find(req.method, url.pathname);
    if (hit) {
      const { route: r, m } = hit;
      core.meter?.relabel(routeKey(`${r.method} ${r.path}`, req));
      // 插件路由 (#1191): {plugin} 或 plugin-view/{id} 的那一段就是插件 id, 整个入口记在它名下
      const pid = r.plugin ?? pluginParam(r.path, m);
      if (pid) core.meter?.tag(pid);
      if (!allowed(who, r.need)) return await early(req, fail(403, ERR_FORBIDDEN, CODE_FORBIDDEN));
      const params = chatParams(core.chats, r.path, m.slice(1), who.owner && r.method === PATCH && r.path === PATH_CHAT);
      return await stampGuide(core, req, url, who, await r.handler({ req, url, params, who, core }));
    }
    return fail(404, ERR_NOT_FOUND, CODE_NOT_FOUND);
  } catch (e) {
    if (e instanceof ApiFail) return fail(e.status, e.message, e.code);
    console.error("请求处理失败:", e);
    return fail(500, String(e), "internal");
  }
}
