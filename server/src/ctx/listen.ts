import { CTX_HEADER_CURSOR, CTX_LISTEN_PRESET, CTX_Q, renderCtxPacket, type CtxGrant, type CtxListenIdle, type CtxStreamFilter, type CtxTriggerFrame, type Envelope } from "@hx-aioa/protocol";
import { acceptWs, ERR_WS_NOT_MAIN } from "../bus/hub-bus";
import { CODE_BAD_REQUEST, CODE_FORBIDDEN, PROTO_V1 } from "../constants";
import type { Core } from "../core";
import { ApiFail, clampInt, json } from "../http";
import { type Attachment, sendFrame } from "../sockets";
import { groupOf } from "../store";
import { CTX_LISTEN_SCAN, CTX_WS_BACKLOG, CTX_WS_DEVICE, CTX_WS_TAG_PREFIX, errCtxPermMissing, HEADER_UPGRADE, TEXT_PLAIN, UPGRADE_WS } from "./constants";
import type { CtxReq } from "./route";
import { packetOf } from "./service";
import { eventOf, streamSubscribe, type GrantSub } from "./stream";
import type { PresetTo } from "./stream-hub";
import { triggerFires } from "./trigger-fire";
import { CtxReader, outOf } from "./view";
import { topicReach } from "./topic-scope";
import { ctxRooms } from "./access";
import { replayInbox } from "./local-ctl";
import { touchBeat } from "./local-status";

// /ctx/listen = /ctx/stream 的 "触发" 预设 (#1195): 订阅条件 CTX_LISTEN_PRESET 过同一组切点 (ctx.stream.subscribe / ctx.stream.match),
// 再过 agent.trigger.fire; 投递 (WS 串行链, 游标去重, 吊销) 是 StreamHub 同一个核心, 这里只剩预设与旧形状 (触发包, 204) 的适配
// 长轮询不在 DO 里挂: 带 wait 的由 Worker 代等 (listen-worker.ts), 到这里的 HTTP 一律不等
export const HEADER_CTX_GAP = "X-Ctx-Gap";
export const HEADER_CTX_ROOM = "X-Ctx-Room";
// 只有 Worker 会加 (外部带来的在入口剥掉): ws 是 Worker 代等的连接 (不记送达, 出回应那一问才记), g 是首轮扫到了 gap, 回应照旧带
export const HEADER_CTX_HELD = "X-Aioa-Ctx-Held";
const HELD_WS = "ws";
const HELD_GAP = "g";
export type HeldPoll = { ws?: boolean; gap?: boolean };

/** Worker 代等的标记; 没带给 null。 */
export function heldOf(req: Request): HeldPoll | null {
  const raw = req.headers.get(HEADER_CTX_HELD);
  if (raw === null) return null;
  const parts = raw.split(",");
  return { ws: parts.includes(HELD_WS), gap: parts.includes(HELD_GAP) };
}

export const heldValue = (h: HeldPoll): string => [...(h.ws ? [HELD_WS] : []), ...(h.gap ? [HELD_GAP] : [])].join(",");
export const listenTag = (id: string) => CTX_WS_TAG_PREFIX + id;
const SWITCHING = 101;
const NO_CONTENT = 204;

type Found = { ev?: Envelope; gap: boolean; head: number };
type Via = "ws" | "poll";

/** 预设订阅: 读者不加读防护 (直接 @ 它的照旧送到, 同旧 listen), 订阅条件过 ctx.stream.subscribe; 被拒给原因。 */
export async function listenSub(core: Core, grant: CtxGrant, via: Via, rd?: CtxReader): Promise<GrantSub | string> {
  const out = await streamSubscribe(core, { uid: grant.uid, grant, filter: CTX_LISTEN_PRESET, rooms: ctxRooms(core, grant), via });
  if (out.deny) return out.deny;
  return { grant, rd: rd ?? new CtxReader(core, grant, undefined, await topicReach(core, grant)), filter: out.filter };
}

/** 这条消息是这个预设订阅的触发吗: agent.trigger.fire 放行, 且按订阅条件 (ctx.stream.match) 送。 */
export async function presetFires(core: Core, sub: GrantSub, ev: Envelope): Promise<boolean> {
  return triggerFires(sub.rd, ev) && (await eventOf(core, sub, ev)) !== null;
}

/** cursor 之后最早的一条触发; 积压超过 CTX_LISTEN_SCAN 条只看最近的并标 gap。不写库。 */
export async function findTrigger(core: Core, sub: GrantSub, cursor: number): Promise<Found> {
  const store = core.store;
  await store.warmTail(); // 冷实例接上边缘快照的尾巴 (#1794 第五片): 游标在最近几百条里时 sinceIn 从尾巴答, 不按群读库
  const head = await store.head();
  const gap = head - cursor > CTX_LISTEN_SCAN;
  const start = gap ? head - CTX_LISTEN_SCAN : cursor;
  // 只扫令牌看得到的群 (#1043): 触发只会来自这些群, 别的群消息再多也不读
  for (const ev of await store.sinceIn(ctxRooms(core, sub.grant), start, CTX_LISTEN_SCAN)) if (await presetFires(core, sub, ev)) return { ev, gap, head };
  return { gap, head };
}

/** WS 上的触发帧 (补发与实时共用); relay 连接 (#1409) 多带服务端渲染好的全文, 副本按它答文本模式。 */
const triggerFrame = <T = CtxTriggerFrame>(rd: CtxReader, ev: Envelope, gap: boolean, pick: (f: CtxTriggerFrame) => T = (f) => f as T, relay = false): Promise<T> =>
  packetOf(rd, ev, gap).then((packet) => pick({ t: "ctx_trigger", packet, ...(relay ? { text: renderCtxPacket(packet, { names: rd.names }) } : {}) }));

/** 没被桥接接走的触发 (CtxService.route 之后): 交给 StreamHub 投递, 返回交给了谁; 订阅条件 (ctx.stream.match) 与触发包一起算, 不多等一轮。 */
export function listenDeliver(core: Core, rd: CtxReader, ev: Envelope): PresetTo {
  const frame = (filter: CtxStreamFilter, relay: boolean) => {
    // 判定通常先于触发包算完: 那时直接用结果, 触发包一到就发, 不多等一轮
    let hit: unknown;
    const judged = eventOf(core, { grant: rd.grant, rd, filter }, ev).then((e) => (hit = e));
    return triggerFrame(rd, ev, false, (f) => (hit !== undefined ? (hit ? f : null) : judged.then((e) => (e ? f : null))), relay);
  };
  return core.ctx.stream.preset(listenTag(rd.grant.id), ev, frame);
}

async function packetRes(c: CtxReq, rd: CtxReader, ev: Envelope, gap: boolean): Promise<Response> {
  const p = await packetOf(rd, ev, gap);
  if (outOf(c.url).format === "json") return json(p);
  const headers: Record<string, string> = { "Content-Type": TEXT_PLAIN, [CTX_HEADER_CURSOR]: String(p.cursor), [HEADER_CTX_ROOM]: groupOf(ev) ?? "" };
  if (gap) headers[HEADER_CTX_GAP] = "1";
  return new Response(renderCtxPacket(p, { maxChars: outOf(c.url).maxChars, names: rd.names }), { headers });
}

function idleRes(c: CtxReq, cursor: number, gap: boolean): Response {
  if (outOf(c.url).format === "json") return json({ idle: true, cursor, ...(gap ? { gap } : {}) } satisfies CtxListenIdle);
  const headers: Record<string, string> = { [CTX_HEADER_CURSOR]: String(cursor) };
  if (gap) headers[HEADER_CTX_GAP] = "1";
  return new Response(null, { status: NO_CONTENT, headers });
}

async function cursorOf(c: CtxReq): Promise<number> {
  const raw = c.url.searchParams.get(CTX_Q.cursor);
  return raw === null ? await c.core.store.head() : clampInt(raw, 0, Number.MAX_SAFE_INTEGER);
}

/** 预设连接接上 StreamHub: 先补发 start 之后积压的触发 (最多 CTX_WS_BACKLOG 条, 每条记送达; relay 连接只记因果不亮处理中; Worker 代等的只补一条, 不记), 之后实时交来的经同一条链推。 */
export function attachListen(core: Core, ws: WebSocket, sub: GrantSub, start: number, relay = false, held = false): void {
  core.ctx.stream.attachPreset(ws, start, async (mark) => {
    let cur = start;
    for (let i = 0; i < (held ? 1 : CTX_WS_BACKLOG); i++) {
      const f = await findTrigger(core, sub, cur);
      if (!f.ev) break;
      sendFrame(ws, await triggerFrame(sub.rd, f.ev, f.gap, undefined, relay));
      if (relay) core.ctx.relayed(sub.grant, f.ev);
      else if (!held) core.ctx.delivered(sub.grant, f.ev);
      mark((cur = f.ev.seq));
    }
    // 本地 Agent 信箱里没回执的指令 (#2419): Agent 本人的长连每次连上都补投
    if (!relay && !held) replayInbox(core, ws, sub.grant);
  });
}

/** WS 监听: 休眠 API, 附件带订阅条件 (休眠醒来照它判); held 是 Worker 代等长轮询的连接 (#DO 时长)。 */
async function listenWs(c: CtxReq, sub: GrantSub, held: boolean): Promise<Response> {
  const host = c.core.ctx.host;
  if (!host) throw new ApiFail(400, CODE_BAD_REQUEST, "不支持 WS");
  const [client, server] = Object.values(new WebSocketPair()) as [WebSocket, WebSocket];
  if (!acceptWs(host, server, [listenTag(c.grant.id)])) throw new ApiFail(403, CODE_FORBIDDEN, ERR_WS_NOT_MAIN);
  // 当成没有群的子号 chat 连接: 收不到任何主人帧, 发来的帧都被忽略
  server.serializeAttachment({ device: CTX_WS_DEVICE, proto: PROTO_V1, role: "chat", member: true, reads: [], ctx: c.grant.id, stream: sub.filter, ...(held ? { held: true as const } : {}) } satisfies Attachment);
  if (!held) touchBeat(c.core, c.grant.id); // 本地 Agent 失联判定的心跳: 连上记一次, 之后看 DO 自动回 pong 的时刻
  attachListen(c.core, server, sub, await cursorOf(c), false, held);
  return new Response(null, { status: SWITCHING, webSocket: client });
}

export async function listen(c: CtxReq): Promise<Response> {
  if (!c.grant.perms.includes("listen")) throw new ApiFail(403, CODE_FORBIDDEN, errCtxPermMissing("listen"));
  const ws = c.req.headers.get(HEADER_UPGRADE) === UPGRADE_WS;
  const held = heldOf(c.req);
  // Worker 代等的连接对切点仍是一次长轮询
  const sub = await listenSub(c.core, c.grant, ws && !held?.ws ? "ws" : "poll", new CtxReader(c.core, c.grant, undefined, await topicReach(c.core, c.grant)));
  if (typeof sub === "string") throw new ApiFail(403, CODE_FORBIDDEN, sub);
  if (ws) return listenWs(c, sub, !!held?.ws);
  const found = await findTrigger(c.core, sub, await cursorOf(c));
  const gap = found.gap || !!held?.gap;
  if (found.ev) {
    c.core.ctx.delivered(c.grant, found.ev);
    return packetRes(c, sub.rd, found.ev, gap);
  }
  return idleRes(c, await c.core.store.head(), gap);
}
