import { PATH_CTX_LEDGER, PATH_CTX, PATH_CTX_AGENT, PATH_CTX_AGENTS, PATH_CTX_AGENTS_STALE, PATH_CTX_AGENTS_RENEWED, PATH_CTX_BRIDGES, PATH_CTX_DISPATCH, PATH_CTX_DISPATCH_REPLY, PATH_CTX_DISPATCH_BRIDGE, PATH_CTX_GRANT_RELEASE_BY_CTX, PATH_CTX_GRANT_RECONNECT_BY_CTX, PATH_CTX_WORKSPACES, PATH_CTX_WORKSPACES_GRANT, PATH_CTX_WS_CHECK, PATH_CTX_BUNDLE, PATH_CTX_LISTEN, PATH_CTX_ME, PATH_CTX_MESSAGES, PATH_CTX_ROOMS, PATH_CTX_SEARCH, PATH_CTX_SEND, PATH_CTX_THREAD, PATH_CTX_TURN, PATH_CTX_WORKING, PATH_CTX_STATUS, PATH_CTX_CTL, type CtxGrant, PATH_CTX_HANDOFF, PATH_CTX_REGISTER, PATH_CTX_CHILDREN, PATH_CTX_CHILD, PATH_CTX_KB, PATH_CTX_STREAM, PATH_CTX_BOARD, PATH_CTX_TODOS, PATH_CTX_CF, PATH_CTX_OVERVIEW_TOKEN, PATH_CTX_DISPATCH_STATS, PATH_CTX_HANDOFF_QUANT, PATH_CTX_PLUGIN_ACTION, PATH_CTX_PLUGIN_ACTIONS, PATH_CTX_RECEIPT_STATS, PATH_CTX_LEGACY_USE, PATH_CTX_E2E_ROOMS, PATH_CTX_E2E_ROOM, PATH_CTX_E2E_SAY, PATH_CTX_E2E_KEYS, PATH_CTX_E2E_KEY, PATH_CTX_E2E_MEMBERS, PATH_CTX_E2E_SESSION, PATH_CTX_RELAY, PATH_CTX_IDLE, PATH_CTX_PAUSE } from "@hx-aioa/protocol";
import { baseOf } from "../api-chats";
import { initOrigin } from "./bridge-init";
import { bearerOf, credentialOf } from "../auth";
import { agentJoined } from "../agent-joined";
import { pushBots } from "./mention";
import { CODE_NOT_FOUND, CODE_RATE_LIMITED, CODE_UNAUTHORIZED, DELETE, ERR_NOT_FOUND, ERR_RATE, GET, PATCH, POST, PUT } from "../constants";
import type { Core } from "../core";
import { ApiFail, fail, json } from "../http";
import { runOp } from "../aop/op";
import { attOf } from "../sockets";
import { ERR_CTX_TOKEN, HEADER_UPGRADE, UPGRADE_WS } from "./constants";
import { shadowGate } from "./replace";
import { dispatch, dispatchReply, patchAgent } from "./dispatch";
import { dispatchBridge } from "./bridge-worker";
import { agentsFill, agentsRoute, localsRoute } from "./agents-route";
import { status } from "./local-status";
import { ctlRoute } from "./local-ctl";
import { renewedRoute, staleList, staleSweep } from "./stale-route";
import { bridges } from "./bridges";
import { idleLog, idleRun, pauseSet } from "./idle-route";
import { ctxDispatchStats } from "./dispatch-stats";
import { ctxHandoffQuant } from "./handoff-day";
import { ctxReceiptStats } from "./receipt-stats";
import { ctxLegacyUse } from "../legacy-use";
import { releaseRouteByCtx } from "./topic-release";
import { reconnectByCtx } from "./reconnect";
import { handOver, noteBase } from "./auto-swap";
import { ctxLedger } from "../topic/ledger";
import { generateFace, revokeGrant } from "./grant-points";
import { listen } from "./listen";
import { keyStream } from "./key-stream";
import { e2eAddKey, e2eCreate, e2eDrop, e2eDropKey, e2eLogin, e2eMembers, e2eSay, e2eView } from "./e2e-room";
import { handoffGet, handoffPut, register } from "./register";
import { children, setChild } from "./children";
import { kbSearch } from "./kb";
import { ctxSource } from "./mention";
import { bundle, me, messages, rooms, thread } from "./read";
import { search } from "./search";
import { turnResult } from "./turn";
import { send } from "./send";
import { working } from "./working";
import { homeTopic, topicReachStrict } from "./topic-scope";
import { PATH_CTX_WORKSPACES_FILL, checkWs, grantWs, provision, workspacesFill, workspacesRoute } from "./workspaces";
import { boardRead, boardWrite } from "./board";
import { todosRead } from "../plugins/todo-ctx-read";
import { PATH_CTX_CF_FILL, cfFill, cfRead } from "./cf";
import { ctxActionRun, ctxActions } from "./plugin-actions";
import { overviewToken } from "./overview-token";
import { relay, streamRoute } from "./relay";
import { CTX_REACTION_ROUTES } from "../reactions";
import { CTX_FILE_ROUTES } from "../files/api";
import { CTX_POLL_ROUTES } from "../polls";
import { CTX_EDIT_ROUTES } from "../edit";
import { CTX_MSG_PIN_ROUTES } from "../msg-pin/api";
import { CTX_CONTEXT_ROUTES } from "../context/api";
import { CTX_SCOPED_FILE_ROUTES } from "../space/api";
import { CTX_TOPIC_ROUTES } from "../topic/api";
import { CTX_THREAD_ROUTES } from "./thread-api";
import { RouteTable, compilePath } from "../route-table";
import { adoptNewFace } from "../avatar/legacy";

export type CtxReq = { core: Core; req: Request; url: URL; params: string[]; grant: CtxGrant };
// op 是协议 ops-agent.ts 里这个接口所属的 Agent 能力 id; 处理函数都经 runOp (切点 op.<id>.run, #1168)
// ws: 这条路由是 WS 握手 (令牌可走 ?token=, Hub 不按主连接处理)
type CtxRoute = { method: string; path: string; op: string; re: RegExp; run: (c: CtxReq) => Response | Promise<Response>; ws?: true };
export type CtxRouteDef = { method: string; path: string; op: string; run: CtxRoute["run"] };

// 自助线上测试群 (#1195) 的几个接口同属一个 Agent 能力
const E2E_OP = "grant.e2e";
const r = (method: string, path: string, op: string, run: CtxRoute["run"]): CtxRoute => ({ method, path, op, re: compilePath(path), run });

const ROUTES: CtxRoute[] = [
  r(GET, PATH_CTX_ME, "grant.me", me),
  r(DELETE, PATH_CTX_ME, "grant.done", end),
  r(GET, PATH_CTX_ROOMS, "read.rooms", rooms),
  r(GET, PATH_CTX_MESSAGES, "read.messages", messages),
  r(GET, PATH_CTX_THREAD, "read.thread", thread),
  r(GET, PATH_CTX_TURN, "listen.sub", turnResult),
  r(GET, PATH_CTX_BUNDLE, "read.bundle", bundle),
  r(GET, PATH_CTX_SEARCH, "read.search", search),
  { ...r(GET, PATH_CTX_LISTEN, "listen.mention", listen), ws: true },
  { ...r(GET, PATH_CTX_STREAM, "listen.stream", streamRoute), ws: true },
  r(POST, PATH_CTX_SEND, "msg.send", send),
  r(POST, PATH_CTX_WORKING, "msg.working", working),
  r(POST, PATH_CTX_STATUS, "msg.status", status),
  r(GET, PATH_CTX_WORKSPACES, "read.workspaces", workspacesRoute),
  r(POST, PATH_CTX_WORKSPACES_FILL, "read.workspaces", workspacesFill),
  r(POST, PATH_CTX_WORKSPACES, "workspace.provision", provision),
  r(POST, PATH_CTX_WORKSPACES_GRANT, "workspace.grant", grantWs),
  r(POST, PATH_CTX_WS_CHECK, "workspace.check", checkWs),
  r(GET, PATH_CTX_BOARD, "read.board", boardRead),
  r(POST, PATH_CTX_BOARD, "read.board", boardWrite),
  r(GET, PATH_CTX_TODOS, "read.todos", todosRead),
  r(GET, PATH_CTX_LEDGER, "read.ledger", ctxLedger),
  r(GET, PATH_CTX_CF, "read.cf", cfRead),
  r(POST, PATH_CTX_CF_FILL, "read.cf", cfFill),
  r(GET, PATH_CTX_PLUGIN_ACTIONS, "patrol.plugin", ctxActions),
  r(POST, PATH_CTX_PLUGIN_ACTION, "patrol.plugin", ctxActionRun),
  r(GET, PATH_CTX_OVERVIEW_TOKEN, "read.overview-token", overviewToken),
  r(GET, PATH_CTX_RELAY, "read.relay", relay),
  ...[...CTX_TOPIC_ROUTES, ...CTX_THREAD_ROUTES].map((x) => r(x.method, x.path, x.op, x.run)),
  r(GET, PATH_CTX_AGENTS, "gateway.agents", agentsRoute),
  r(GET, PATH_CTX_STATUS, "gateway.agents", localsRoute),
  r(POST, PATH_CTX_CTL, "gateway.ctl", ctlRoute),
  r(GET, PATH_CTX_AGENTS_STALE, "gateway.agents", staleList),
  r(POST, PATH_CTX_AGENTS_STALE, "gateway.dispatch", staleSweep),
  r(GET, PATH_CTX_AGENTS_RENEWED, "gateway.agents", renewedRoute),
  r(POST, PATH_CTX_AGENTS, "gateway.agents", agentsFill),
  r(GET, PATH_CTX_BRIDGES, "gateway.bridges", bridges),
  r(GET, PATH_CTX_IDLE, "gateway.idle", idleLog),
  r(POST, PATH_CTX_IDLE, "gateway.idle-run", idleRun),
  r(POST, PATH_CTX_PAUSE, "gateway.pause", pauseSet),
  r(GET, PATH_CTX_DISPATCH_STATS, "gateway.agents", ctxDispatchStats),
  r(GET, PATH_CTX_HANDOFF_QUANT, "gateway.agents", ctxHandoffQuant),
  r(GET, PATH_CTX_RECEIPT_STATS, "gateway.receipts", ctxReceiptStats),
  r(GET, PATH_CTX_LEGACY_USE, "read.legacy", ctxLegacyUse),
  r(POST, PATH_CTX_E2E_ROOMS, E2E_OP, e2eCreate),
  r(GET, PATH_CTX_E2E_ROOM, E2E_OP, e2eView),
  r(DELETE, PATH_CTX_E2E_ROOM, E2E_OP, e2eDrop),
  r(POST, PATH_CTX_E2E_SAY, E2E_OP, e2eSay),
  r(POST, PATH_CTX_E2E_KEYS, E2E_OP, e2eAddKey),
  r(DELETE, PATH_CTX_E2E_KEY, E2E_OP, e2eDropKey),
  r(POST, PATH_CTX_E2E_MEMBERS, E2E_OP, e2eMembers),
  r(POST, PATH_CTX_E2E_SESSION, E2E_OP, e2eLogin),
  r(POST, PATH_CTX_DISPATCH, "gateway.ask", dispatch),
  r(GET, PATH_CTX_DISPATCH_REPLY, "gateway.reply", dispatchReply),
  r(POST, PATH_CTX_DISPATCH_BRIDGE, "gateway.dispatch", dispatchBridge),
  r(POST, PATH_CTX_GRANT_RELEASE_BY_CTX, "gateway.release", releaseRouteByCtx),
  r(POST, PATH_CTX_GRANT_RECONNECT_BY_CTX, "gateway.reconnect", reconnectByCtx),
  r(PATCH, PATH_CTX_AGENT, "gateway.agent-rename", patchAgent),
  r(POST, PATH_CTX_REGISTER, "grant.register", register),
  r(GET, PATH_CTX_CHILDREN, "grant.children", children),
  r(PATCH, PATH_CTX_CHILD, "grant.set", setChild),
  r(GET, PATH_CTX_HANDOFF, "workspace.handoff", handoffGet),
  r(GET, PATH_CTX_KB, "read.kb", kbSearch),
  r(PUT, PATH_CTX_HANDOFF, "workspace.handoff-set", handoffPut),
  ...[...CTX_REACTION_ROUTES, ...CTX_FILE_ROUTES, ...CTX_EDIT_ROUTES, ...CTX_MSG_PIN_ROUTES, ...CTX_CONTEXT_ROUTES, ...CTX_SCOPED_FILE_ROUTES, ...CTX_POLL_ROUTES].map((x) => r(x.method, x.path, x.op, x.run)),
];
const TABLE = new RouteTable(ROUTES);
/** 外接令牌路由表的 (方法, 路径, op), 单测核对每条都登记了 Agent 能力。 */
export const CTX_ROUTE_OPS: readonly Pick<CtxRoute, "method" | "path" | "op">[] = ROUTES.map(({ method, path, op }) => ({ method, path, op }));

/** 干完活自行结束: 走吊销切点 (关联的代码权限一起收回), 放掉监听; 之后这把令牌与网页指引都失效。 */
async function end(c: CtxReq): Promise<Response> {
  await revokeGrant(c.core, c.grant, "end");
  return json({ ok: true });
}

/** 第一次用上令牌: 先给自己生成头像, 范围是单群时在群里说 "已接入", 并告诉颁发人 (接入弹窗等的就是它)。 */
async function firstUse(core: Core, g: CtxGrant): Promise<void> {
  const now = Date.now();
  if (!core.ctx.store.claim(g, now)) return;
  await selfFace(core, g, now);
  core.ctx.store.joinedSave(g); // joined 与头像一次写行 (#1545), 原来 join, 头像各写一次行与快照
  const channel = g.scope.kind === "room" ? g.scope.channel : "";
  const source = await ctxSource(core, g, channel);
  // 议题范围 (#844) 的 "已接入" 说在它的议题里
  if (channel) await agentJoined(core, channel, g.uid, g.id, source, homeTopic(topicReachStrict(core, g), g));
  else core.sockets.toUser(g.uid, core.users.ownerId(), { t: "agent_joined", channel, ref: g.id, name: source.name });
  pushBots(core, [g]); // 报到: 各端就地换在读 (#1913)
  // 自动换人接手的 (#1853): 报到这一刻把原派活那条转给它
  await handOver(core, g);
}

/** 切点 agent.face.generate: 用户设过图或已生成过的不再生成; 切面出错不挡接入。只改 g, 由 firstUse 一并写库。 */
async function selfFace(core: Core, g: CtxGrant, now: number): Promise<void> {
  if (g.avatar || g.faceSeed) return;
  const out = await generateFace(core, { grant: g, now }).catch(() => ({}) as { seed?: string; avatar?: string });
  if (out.avatar) g.avatar = out.avatar;
  else if (out.seed) g.faceSeed = out.seed;
  adoptNewFace(core, g);
}

const CTX_PATH_PREFIX = `${PATH_CTX}/`;
export const isCtxPath = (path: string) => path.startsWith(CTX_PATH_PREFIX);
export const isCtxWs = (url: URL) => TABLE.find(GET, url.pathname)?.route.ws === true;
// 外接 WS 只往外推, 客户端发来的帧 (如 ctx_ack) 一律忽略
export const isCtxSocket = (ws: WebSocket) => !!attOf(ws).ctx;

// ?token= 只给 WS 握手 (浏览器 WS 带不了头), 其余接口只认 Authorization 头, 免得令牌进访问日志
function ctxCredential(req: Request, url: URL): string {
  const ws = isCtxWs(url) && req.headers.get(HEADER_UPGRADE) === UPGRADE_WS;
  return ws ? credentialOf(req, url) : bearerOf(req);
}

/** 群密钥只开放全局消息流 (#1195, 替代 role=chat 长连); 别的接口与认不出的 key 给 null。 */
async function keyRoute(core: Core, req: Request, url: URL): Promise<Response | null> {
  try {
    return await keyStream(core, req, url, ctxCredential(req, url));
  } catch (e) {
    if (e instanceof ApiFail) return fail(e.status, e.message, e.code);
    throw e;
  }
}

/** 外接令牌认证: 过期, 吊销, 颁发账号已删都当无效。 */
export async function grantOf(core: Core, req: Request, url: URL): Promise<CtxGrant | null> {
  const g = await core.ctx.store.bySecret(ctxCredential(req, url), req.headers.get("User-Agent"));
  return g && core.users.get(g.uid) ? g : null;
}

/** /api/v1/ctx/* 入口: 只认外接令牌 (hxc_), 不走接入 key 与账号登录。 */
export async function handleCtx(core: Core, req: Request, url: URL): Promise<Response> {
  let grant = await grantOf(core, req, url);
  if (!grant) return (await keyRoute(core, req, url)) ?? fail(401, ERR_CTX_TOKEN, CODE_UNAUTHORIZED);
  // 替换中的影子行 (#2153): 新令牌报到推进替换, 切成了按原授权接着跑; 旧令牌不再收 @
  if (grant.shadowOf) {
    const g = await shadowGate(core, grant);
    if (g instanceof ApiFail) return fail(g.status, g.message, g.code);
    grant = g;
  }
  core.meter?.as(`ctx:${grant.id}`, grant.name);
  noteBase(url);
  if (!core.ctx.allow(grant.id)) return fail(429, ERR_RATE, CODE_RATE_LIMITED);
  initOrigin.base = baseOf(url);
  await firstUse(core, grant);
  const hit = TABLE.find(req.method, url.pathname);
  if (hit) {
    const x = hit.route;
    try {
      const c: CtxReq = { core, req, url, params: hit.params, grant };
      return await runOp(core, x.op, { method: req.method, path: url.pathname, uid: grant.uid, grant, req }, () => x.run(c));
    } catch (e) {
      if (e instanceof ApiFail) return fail(e.status, e.message, e.code);
      throw e;
    }
  }
  return fail(404, ERR_NOT_FOUND, CODE_NOT_FOUND);
}
