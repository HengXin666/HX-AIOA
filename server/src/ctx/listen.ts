import { CTX_DEFAULT_WAIT_S, CTX_HEADER_CURSOR, CTX_MAX_WAIT_S, CTX_Q, renderCtxPacket, type CtxListenIdle, type Envelope } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST, CODE_FORBIDDEN, PROTO_V1 } from "../constants";
import { ApiFail, clampInt, json } from "../http";
import { type Attachment, sendFrame } from "../sockets";
import { groupOf } from "../store";
import { CTX_LISTEN_SCAN, CTX_WS_BACKLOG, CTX_WS_DEVICE, CTX_WS_TAG_PREFIX, errCtxPermMissing, HEADER_UPGRADE, SECOND_MS, TEXT_PLAIN, UPGRADE_WS } from "./constants";
import type { CtxReq } from "./route";
import { packetOf } from "./service";
import { triggerFires } from "./trigger-fire";
import { CtxReader, outOf } from "./view";
import { topicReach } from "./topic-scope";
import { ctxRooms } from "./access";

export const HEADER_CTX_GAP = "X-Ctx-Gap";
export const HEADER_CTX_ROOM = "X-Ctx-Room";
const SWITCHING = 101;
const NO_CONTENT = 204;

type Found = { ev?: Envelope; gap: boolean; head: number };

/** cursor 之后最早的一条触发; 积压超过 CTX_LISTEN_SCAN 条只看最近的并标 gap。不写库。 */
export function findTrigger(rd: CtxReader, cursor: number): Found {
  const store = rd.core.store;
  const head = store.head();
  const gap = head - cursor > CTX_LISTEN_SCAN;
  const start = gap ? head - CTX_LISTEN_SCAN : cursor;
  // 只扫令牌看得到的群 (#1043): 触发只会来自这些群, 别的群消息再多也不读
  for (const ev of store.sinceIn(ctxRooms(rd.core, rd.grant), start, CTX_LISTEN_SCAN)) if (triggerFires(rd, ev)) return { ev, gap, head };
  return { gap, head };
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

function cursorOf(c: CtxReq): number {
  const raw = c.url.searchParams.get(CTX_Q.cursor);
  return raw === null ? c.core.store.head() : clampInt(raw, 0, Number.MAX_SAFE_INTEGER);
}

/** WS 监听: 休眠 API, 连上先补发积压, 之后由 CtxService.onSaved 推。 */
async function listenWs(c: CtxReq, rd: CtxReader): Promise<Response> {
  const host = c.core.ctx.host;
  if (!host) throw new ApiFail(400, CODE_BAD_REQUEST, "不支持 WS");
  const [client, server] = Object.values(new WebSocketPair()) as [WebSocket, WebSocket];
  host.acceptWebSocket(server, [CTX_WS_TAG_PREFIX + c.grant.id]);
  // 当成没有群的子号 chat 连接: 收不到任何主人帧, 发来的帧都被忽略
  server.serializeAttachment({ device: CTX_WS_DEVICE, proto: PROTO_V1, role: "chat", member: true, reads: [], ctx: c.grant.id } satisfies Attachment);
  let cur = cursorOf(c);
  for (let i = 0; i < CTX_WS_BACKLOG; i++) {
    const f = findTrigger(rd, cur);
    if (!f.ev) break;
    sendFrame(server, { t: "ctx_trigger", packet: await packetOf(rd, f.ev, f.gap) });
    c.core.ctx.delivered(c.grant, f.ev);
    cur = f.ev.seq;
  }
  return new Response(null, { status: SWITCHING, webSocket: client });
}

export async function listen(c: CtxReq): Promise<Response> {
  if (!c.grant.perms.includes("listen")) throw new ApiFail(403, CODE_FORBIDDEN, errCtxPermMissing("listen"));
  const reach = await topicReach(c.core, c.grant);
  const rd = new CtxReader(c.core, c.grant, undefined, reach);
  if (c.req.headers.get(HEADER_UPGRADE) === UPGRADE_WS) return listenWs(c, rd);
  const found = findTrigger(rd, cursorOf(c));
  if (found.ev) {
    c.core.ctx.delivered(c.grant, found.ev);
    return packetRes(c, rd, found.ev, found.gap);
  }
  const wait = clampInt(c.url.searchParams.get(CTX_Q.wait), CTX_DEFAULT_WAIT_S, CTX_MAX_WAIT_S);
  const ev = wait ? await c.core.ctx.wait(c.grant.id, wait * SECOND_MS) : null;
  return ev ? packetRes(c, new CtxReader(c.core, c.grant, undefined, reach), ev, found.gap) : idleRes(c, c.core.store.head(), found.gap);
}
