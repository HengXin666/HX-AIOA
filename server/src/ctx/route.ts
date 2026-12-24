import { PATH_CTX, PATH_CTX_AGENT, PATH_CTX_AGENTS, PATH_CTX_BRIDGES, PATH_CTX_DISPATCH, PATH_CTX_DISPATCH_REPLY, PATH_CTX_DISPATCH_BRIDGE, PATH_CTX_GRANT_RELEASE_BY_CTX, PATH_CTX_TOPIC, PATH_CTX_TOPIC_ANCHOR, PATH_CTX_TOPIC_CLOSE, PATH_CTX_TOPIC_EDITS, PATH_CTX_TOPIC_REVERT, PATH_CTX_TOPICS, PATH_CTX_WORKSPACES, PATH_CTX_BUNDLE, PATH_CTX_LISTEN, PATH_CTX_ME, PATH_CTX_MESSAGES, PATH_CTX_ROOMS, PATH_CTX_SEARCH, PATH_CTX_SEND, PATH_CTX_THREAD, PATH_CTX_TURN, PATH_CTX_WORKING, type CtxGrant, PATH_CTX_HANDOFF, PATH_CTX_REGISTER, PATH_CTX_KB, PATH_CTX_STREAM, PATH_CTX_BOARD, PATH_CTX_CF, PATH_CTX_OVERVIEW_TOKEN, PATH_CTX_DISPATCH_STATS, PATH_CTX_PLUGIN_ACTION, PATH_CTX_PLUGIN_ACTIONS } from "@hx-aioa/protocol";
import { bearerOf, credentialOf } from "../auth";
import { agentJoined } from "../agent-joined";
import { CODE_NOT_FOUND, CODE_RATE_LIMITED, CODE_UNAUTHORIZED, DELETE, ERR_NOT_FOUND, ERR_RATE, GET, PATCH, POST, PUT } from "../constants";
import type { Core } from "../core";
import { ApiFail, fail, json } from "../http";
import { attOf } from "../sockets";
import { ERR_CTX_TOKEN, HEADER_UPGRADE, UPGRADE_WS } from "./constants";
import { agents, dispatch, dispatchBridge, dispatchReply, patchAgent } from "./dispatch";
import { bridges } from "./bridges";
import { ctxDispatchStats } from "./dispatch-stats";
import { releaseRouteByCtx } from "./topic-release";
import { generateFace, revokeGrant } from "./grant-points";
import { listen } from "./listen";
import { stream } from "./stream";
import { handoffGet, handoffPut, register } from "./register";
import { kbSearch } from "./kb";
import { ctxSource } from "./mention";
import { bundle, me, messages, rooms, thread } from "./read";
import { search } from "./search";
import { turnResult } from "./turn";
import { send } from "./send";
import { topicAnchor, topicClose, topicCreate, topicEdits, topicPatch, topicRead, topicRevert, topics } from "./topics";
import { working } from "./working";
import { homeTopic, topicReachStrict } from "./topic-scope";
import { provision, workspaces } from "./workspaces";
import { boardRead, boardWrite } from "./board";
import { cfRead } from "./cf";
import { ctxActionRun, ctxActions } from "./plugin-actions";
import { overviewToken } from "./overview-token";
import { CTX_REACTION_ROUTES } from "../reactions";
import { CTX_FILE_ROUTES } from "../files/api";
import { CTX_POLL_ROUTES } from "../polls";
import { CTX_EDIT_ROUTES } from "../edit";
import { CTX_MSG_PIN_ROUTES } from "../msg-pin/api";

export type CtxReq = { core: Core; req: Request; url: URL; params: string[]; grant: CtxGrant };
type CtxRoute = { method: string; re: RegExp; run: (c: CtxReq) => Response | Promise<Response> };

const r = (method: string, path: string, run: CtxRoute["run"]): CtxRoute => ({ method, re: new RegExp(`^${path.replace(/\{[^}]+\}/g, "([^/]+)")}$`), run });

const ROUTES: CtxRoute[] = [
  r(GET, PATH_CTX_ME, me),
  r(DELETE, PATH_CTX_ME, end),
  r(GET, PATH_CTX_ROOMS, rooms),
  r(GET, PATH_CTX_MESSAGES, messages),
  r(GET, PATH_CTX_THREAD, thread),
  r(GET, PATH_CTX_TURN, turnResult),
  r(GET, PATH_CTX_BUNDLE, bundle),
  r(GET, PATH_CTX_SEARCH, search),
  r(GET, PATH_CTX_LISTEN, listen),
  r(GET, PATH_CTX_STREAM, stream),
  r(POST, PATH_CTX_SEND, send),
  r(POST, PATH_CTX_WORKING, working),
  r(GET, PATH_CTX_WORKSPACES, workspaces),
  r(POST, PATH_CTX_WORKSPACES, provision),
  r(GET, PATH_CTX_BOARD, boardRead),
  r(POST, PATH_CTX_BOARD, boardWrite),
  r(GET, PATH_CTX_CF, cfRead),
  r(GET, PATH_CTX_PLUGIN_ACTIONS, ctxActions),
  r(POST, PATH_CTX_PLUGIN_ACTION, ctxActionRun),
  r(GET, PATH_CTX_OVERVIEW_TOKEN, overviewToken),
  r(GET, PATH_CTX_TOPICS, topics),
  r(POST, PATH_CTX_TOPICS, topicCreate),
  r(GET, PATH_CTX_TOPIC, topicRead),
  r(PATCH, PATH_CTX_TOPIC, topicPatch),
  r(POST, PATH_CTX_TOPIC_CLOSE, topicClose),
  r(GET, PATH_CTX_TOPIC_EDITS, topicEdits),
  r(POST, PATH_CTX_TOPIC_REVERT, topicRevert),
  r(GET, PATH_CTX_TOPIC_ANCHOR, topicAnchor),
  r(GET, PATH_CTX_AGENTS, agents),
  r(GET, PATH_CTX_BRIDGES, bridges),
  r(GET, PATH_CTX_DISPATCH_STATS, ctxDispatchStats),
  r(POST, PATH_CTX_DISPATCH, dispatch),
  r(GET, PATH_CTX_DISPATCH_REPLY, dispatchReply),
  r(POST, PATH_CTX_DISPATCH_BRIDGE, dispatchBridge),
  r(POST, PATH_CTX_GRANT_RELEASE_BY_CTX, releaseRouteByCtx),
  r(PATCH, PATH_CTX_AGENT, patchAgent),
  r(POST, PATH_CTX_REGISTER, register),
  r(GET, PATH_CTX_HANDOFF, handoffGet),
  r(GET, PATH_CTX_KB, kbSearch),
  r(PUT, PATH_CTX_HANDOFF, handoffPut),
  ...[...CTX_REACTION_ROUTES, ...CTX_FILE_ROUTES, ...CTX_EDIT_ROUTES, ...CTX_MSG_PIN_ROUTES].map((x) => r(x.method, x.path, x.run)),
  ...CTX_POLL_ROUTES.map((x) => r(x.method, x.path, x.run)),
];

/** 干完活自行结束: 走吊销切点 (关联的代码权限一起收回), 放掉监听; 之后这把令牌与网页指引都失效。 */
async function end(c: CtxReq): Promise<Response> {
  await revokeGrant(c.core, c.grant, "end");
  return json({ ok: true });
}

/** 第一次用上令牌: 先给自己生成头像, 范围是单群时在群里说 "已接入", 并告诉颁发人 (接入弹窗等的就是它)。 */
async function firstUse(core: Core, g: CtxGrant): Promise<void> {
  if (!core.ctx.store.join(g)) return;
  await selfFace(core, g);
  const channel = g.scope.kind === "room" ? g.scope.channel : "";
  const source = await ctxSource(core, g, channel);
  // 议题范围 (#844) 的 "已接入" 说在它的议题里
  if (channel) await agentJoined(core, channel, g.uid, g.id, source, homeTopic(topicReachStrict(core, g), g));
  else core.sockets.toUser(g.uid, core.users.ownerId(), { t: "agent_joined", channel, ref: g.id, name: source.name });
}

/** 切点 agent.face.generate: 用户设过图或已生成过的不再生成; 切面出错不挡接入。 */
async function selfFace(core: Core, g: CtxGrant): Promise<void> {
  if (g.avatar || g.faceSeed) return;
  const out = await generateFace(core, { grant: g, now: g.joined ?? Date.now() }).catch(() => ({}) as { seed?: string; avatar?: string });
  if (out.avatar) g.avatar = out.avatar;
  else if (out.seed) g.faceSeed = out.seed;
  else return;
  core.ctx.store.update(g);
}

const CTX_PATH_PREFIX = `${PATH_CTX}/`;
export const isCtxPath = (path: string) => path.startsWith(CTX_PATH_PREFIX);
export const isCtxWs = (url: URL) => url.pathname === PATH_CTX_LISTEN || url.pathname === PATH_CTX_STREAM;
// 外接 WS 只往外推, 客户端发来的帧 (如 ctx_ack) 一律忽略
export const isCtxSocket = (ws: WebSocket) => !!attOf(ws).ctx;

// ?token= 只给 WS 握手 (浏览器 WS 带不了头), 其余接口只认 Authorization 头, 免得令牌进访问日志
function ctxCredential(req: Request, url: URL): string {
  const ws = isCtxWs(url) && req.headers.get(HEADER_UPGRADE) === UPGRADE_WS;
  return ws ? credentialOf(req, url) : bearerOf(req);
}

/** 外接令牌认证: 过期, 吊销, 颁发账号已删都当无效。 */
export async function grantOf(core: Core, req: Request, url: URL): Promise<CtxGrant | null> {
  const g = await core.ctx.store.bySecret(ctxCredential(req, url), req.headers.get("User-Agent"));
  return g && core.users.get(g.uid) ? g : null;
}

/** /api/v1/ctx/* 入口: 只认外接令牌 (hxc_), 不走接入 key 与账号登录。 */
export async function handleCtx(core: Core, req: Request, url: URL): Promise<Response> {
  const grant = await grantOf(core, req, url);
  if (!grant) return fail(401, ERR_CTX_TOKEN, CODE_UNAUTHORIZED);
  if (!core.ctx.allow(grant.id)) return fail(429, ERR_RATE, CODE_RATE_LIMITED);
  await firstUse(core, grant);
  for (const x of ROUTES) {
    if (x.method !== req.method) continue;
    const m = x.re.exec(url.pathname);
    if (!m) continue;
    try {
      return await x.run({ core, req, url, params: m.slice(1), grant });
    } catch (e) {
      if (e instanceof ApiFail) return fail(e.status, e.message, e.code);
      throw e;
    }
  }
  return fail(404, ERR_NOT_FOUND, CODE_NOT_FOUND);
}
