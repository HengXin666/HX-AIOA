import { CAP_WORKSPACE_LINK, CTX_RELAY_TTL_S, CTX_STREAM_Q, HXOA_RELAY_RO_SINCE, hxoaAtLeast, type CtxGrant, type CtxRelayHost, type CtxRelayReply, type CtxStreamFilter } from "@hx-aioa/protocol";
import { aop } from "../aop/run";
import type { Core } from "../core";
import type { HxoaHub } from "../hxoa/plugin";
import { capOn } from "../plugins/caps";
import { HXOA_WS_TAG_PREFIX } from "../hxoa/push-live";
import type { Attachment } from "../sockets";
import { ApiFail, json } from "../http";
import { CODE_BAD_REQUEST, CODE_FORBIDDEN } from "../constants";
import { HEADER_UPGRADE, UPGRADE_WS, errCtxPermMissing } from "./constants";
import { attachListen, listenSub, listenTag } from "./listen";
import { serveStream, stream, subFor, type StreamOpen, type Via } from "./stream";
import { CTX_RELAY_TAG } from "./stream-hub";
import type { CtxReq } from "./route";
import { CTX_AGENTS_TAG } from "./agents-mirror";
import { ctxRooms } from "./access";
import { readGuard } from "./grant-points";
import { agentsTouch } from "./agents-touch";

// 直连谁 (#1409): CLI 启动问一次, 缓存 CTX_RELAY_TTL_S; 只读内存里的接入与推送登记, 不读行
const POINT = "ctx.relay.hosts";

// 没收到过心跳 (DO 刚起) 判不了版本时, 让 CLI 早点再问, 不按 CTX_RELAY_TTL_S 存一天空主机
const RELAY_UNSURE_TTL_S = 600;

/** 颁发人推送已登记总览公钥的 hxoad (同总览直连的主机口径), 带最近心跳报的版本与读副本 WS 开没开着; hxoa 插件没开给空。 */
function issuerConns(core: Core, g: CtxGrant): (CtxRelayHost & { server: string; up: boolean })[] {
  const hub = capOn<HxoaHub>(core, CAP_WORKSPACE_LINK);
  if (!hub) return [];
  return hub
    .of(g.uid)
    .bases()
    .filter((c) => hub.push.get(c.id)?.ov === 1)
    .map((c) => ({ name: c.name, base: c.base.replace(/\/+$/, ""), server: hub.live.server(c.id), up: hub.live.wsUp(c.id) }));
}

/** 副本答不了的不给 (#1730): 没有 read 的令牌一个都不给; 没有 listen 的只给版本认 ro=1 的 (没收到心跳当不认)。 */
function answerable(g: CtxGrant, server: string): boolean {
  return g.perms.includes("read") && (g.perms.includes("listen") || hxoaAtLeast(server, HXOA_RELAY_RO_SINCE));
}

/** 切点 ctx.relay.hosts 的 core: 颁发人的 hxoad 读副本主机里能答这把令牌的。 */
export const relayHosts = (core: Core, grant: CtxGrant) =>
  aop.run(core, POINT, { grant, hosts: issuerConns(core, grant).filter((c) => answerable(grant, c.server)).map(({ name, base }) => ({ name, base })) }, async (x) => ({ hosts: x.hosts }));

/** GET /ctx/relay: 任何权限的令牌都能问; 回空就是全走 CF。有主机因没收到心跳被筛掉时缓存期取短的。 */
export async function relay(c: CtxReq): Promise<Response> {
  return json(await relayReply(c.core, c.grant));
}

/** 直连谁 (GET /ctx/relay 与登录时 ctx/me?relay=1 同一份, #1923): 登录本来就问 CF 一次, 顺带回, 新配置档不再单独问一次。
 * 缓存期取短只看读副本 WS 开着却还没心跳的 (Hub 刚醒, 至多一个保活间隔补上); 离线的那台 (WS 没开) 不算, 否则它一直让每把令牌 10 分钟再问一次 (#23241)。 */
export async function relayReply(core: Core, grant: CtxGrant): Promise<CtxRelayReply> {
  const out = await relayHosts(core, grant);
  const unsure = grant.perms.includes("read") && issuerConns(core, grant).some((h) => h.up && !h.server && !answerable(grant, h.server));
  return { hosts: out.hosts, ttlS: unsure ? RELAY_UNSURE_TTL_S : CTX_RELAY_TTL_S };
}

const ERR_RELAY_WS = "relay 只走 WS";

/** 读副本连接带 hxoa=<接入 id> 且那条推送登记归颁发人时, 打标签与附件让 Hub 按这条 WS 判 hxoad 在线 (#1426); 不合就当没带, 不报错。 */
export function relayHxoa(core: Core, g: CtxGrant, conn: string | null): { tags: string[]; att?: Partial<Attachment> } {
  const hub = conn ? capOn<HxoaHub>(core, CAP_WORKSPACE_LINK, g.uid) : undefined;
  if (!conn || !hub) return { tags: [] };
  if (hub.push.get(conn)?.u !== g.uid) return { tags: [] };
  return { tags: [HXOA_WS_TAG_PREFIX + conn], att: { hxoa: conn } };
}

/**
 * GET /ctx/stream: 带 relay=1 是 hxoad 读副本的连接 (#1409), 同一条休眠 WS 上除了流还收 listen 预设的触发 (带全文) 与 dirty 帧;
 * 要 read 权限, 订阅与送达照旧过 ctx.stream.subscribe / ctx.stream.match / agent.trigger.fire; 不带就是原来的流。
 * 没有 listen 的令牌 (#1730) 只在 hxoad 带 ro=1 (认 hello 的 listen: false) 时放行, 只收流与 dirty 帧, 同普通流要的权限一样, 不打 listen 标签不收触发。
 */
export async function streamRoute(c: CtxReq): Promise<Response> {
  if (c.url.searchParams.get(CTX_STREAM_Q.relay) !== "1") return stream(c);
  if (c.req.headers.get(HEADER_UPGRADE) !== UPGRADE_WS) throw new ApiFail(400, CODE_BAD_REQUEST, ERR_RELAY_WS);
  return serveStream(c.core, c.req, c.url, await relayOpen(c.core, c.grant, c.url));
}

/** relay=1 连接的开法: 打哪些标签, 要不要接上触发; 权限不够抛 403。 */
export async function relayOpen(core: Core, g: CtxGrant, url: URL): Promise<StreamOpen> {
  if (!g.perms.includes("read")) throw new ApiFail(403, CODE_FORBIDDEN, errCtxPermMissing("read"));
  const listen = g.perms.includes("listen");
  if (!listen && url.searchParams.get(CTX_STREAM_Q.ro) !== "1") throw new ApiFail(403, CODE_FORBIDDEN, errCtxPermMissing("listen"));
  const hx = relayHxoa(core, g, url.searchParams.get(CTX_STREAM_Q.hxoa));
  // 人员池镜像 (#1803): 只给有 dispatch 的令牌打标签
  if (url.searchParams.get(CTX_STREAM_Q.agents) === "1" && g.perms.includes("dispatch")) hx.tags.push(CTX_AGENTS_TAG), agentsTouch();
  const base = { id: g.id, open: (f: CtxStreamFilter, via: Via) => subFor(core, g, f, via), att: { ...hx.att, tasks: await tasksKey(core, g.id) } };
  if (!listen) return { ...base, relay: { tags: [CTX_RELAY_TAG, ...hx.tags] } };
  const lsub = await listenSub(core, g, "ws");
  if (typeof lsub === "string") throw new ApiFail(403, CODE_FORBIDDEN, lsub);
  return { ...base, relay: { tags: [listenTag(g.id), CTX_RELAY_TAG, ...hx.tags], attach: (ws, cursor) => attachListen(core, ws, lsub, cursor, true) } };
}

/** 这把令牌此刻的任务群, 排序后逗号连 (读副本连接附件里记的基线, #2033)。 */
export const tasksKey = async (core: Core, gid: string, now = Date.now()): Promise<string> => (await core.ctx.store.activeRooms(gid, now, (seq) => core.store.tsAt(seq))).sort().join(",");

const roomsOf = (k: string): string[] => (k ? k.split(",") : []);
const guardText = (r: { rooms: string[]; denied: { room: string; reason: string }[] }): string => JSON.stringify([[...r.rooms].sort(), r.denied.map((d) => `${d.room}\u0000${d.reason}`).sort()]);

/**
 * 任务群从 was 变成 now, 副本里按 was 建的缓存还对不对 (#2033): 两点都不变才算对。
 * 一, 跨群读记录: 有任务群时读的群不在其中要记 (回应头带 notes, 副本命中照它上报); 变后要记而按 was 建时不用记的群 (now 非空, 群不在 now, was 空或群在 was) 就不对。
 * 二, 读防护: 两组任务群各过一遍 agent.read.guard, 读得到的群与拒的原因要一样。单群令牌 core 原样放行, 总是对。
 */
export async function tasksStale(core: Core, g: CtxGrant, was: string, now: string): Promise<boolean> {
  const a = roomsOf(was), b = roomsOf(now);
  const rooms = ctxRooms(core, g);
  if (b.length && rooms.some((r) => !b.includes(r) && (!a.length || a.includes(r)))) return true;
  const [x, y] = await Promise.all([readGuard(core, { grant: g, tasks: a, rooms }), readGuard(core, { grant: g, tasks: b, rooms })]);
  return guardText(x) !== guardText(y);
}
