import {
  evCursor,
  CTX_STREAM_BATCH,
  CTX_STREAM_DEFAULT_WAIT_S,
  CTX_STREAM_MAX_WAIT_S,
  CTX_STREAM_Q,
  CTX_STREAM_SCAN,
  MENTION_AGENT_PREFIX,
  ctxAskMatches,
  ctxOpMatches,
  ctxStreamMatches,
  ctxTriggered,
  parseCtxStreamFilter,
  type ChatAgentMe,
  type CtxAskReply,
  type CtxGrant,
  type CtxMsg,
  type CtxOpState,
  type CtxStreamBatch,
  type CtxStreamEvent,
  type CtxStreamFilter,
  type CtxTurnSeg,
  type Envelope,
} from "@hx-aioa/protocol";
import { acceptWs, ERR_WS_NOT_MAIN } from "../bus/hub-bus";
import { CODE_BAD_REQUEST, CODE_FORBIDDEN, CODE_UNAUTHORIZED, PROTO_V1 } from "../constants";
import type { Core } from "../core";
import { ApiFail, clampInt, json } from "../http";
import type { Attachment } from "../sockets";
import { groupOf } from "../store";
import { ctxCanSee } from "../perm";
import { segOf } from "./turn-seg";
import { CTX_WS_DEVICE, ERR_CTX_TOKEN, HEADER_UPGRADE, SECOND_MS, UPGRADE_WS, errCtxPermMissing } from "./constants";
import { readGuard } from "./grant-points";
import { aop } from "../aop/run";
import type { CtxReq } from "./route";
import { topicReach } from "./topic-scope";
import { CtxReader } from "./view";

// 全局消息流 (#1033 片1): 外接令牌或群密钥 (#1195) 一条连接收可读范围内所有群的新消息; 游标是全局 seq, 只在客户端存
// 送达规则都在切点上: ctx.stream.subscribe 定订阅 (core: 不越 scope), ctx.stream.match 定每条送不送 (core: 按订阅条件)
export const CTX_STREAM_TAG = "ctxs";
export const STREAM_TAG_PREFIX = `${CTX_STREAM_TAG}:`;
const SUBSCRIBE = "ctx.stream.subscribe";
const MATCH = "ctx.stream.match";
const OP = "ctx.stream.op";
const ASK = "ctx.stream.ask";
const ASK_PERM = "dispatch";
const SWITCHING = 101;
const ERR_STREAM_CURSOR = "cursor 超过当前 head: 游标只能用这个服务给过的";
const ERR_STREAM_WS = "不支持 WS";

export type Via = "ws" | "poll";
// 流只用读者的这三样: 看不看得到群, 群名, 一条消息归一 (看不到的给 null)
export type StreamReader = { sees(channel: string | undefined): boolean; roomName(ch: string): string; msg(ev: Envelope): CtxMsg | null };
// widen: 推送用的订阅 (#21443) 不先算整个可读范围, 判到哪个群才把那个群补进读防护; 全量建的订阅没有它
export type GrantSub = { grant: CtxGrant; rd: CtxReader; filter: CtxStreamFilter; widen?: (room: string) => Promise<void> };
// 群密钥的订阅 (#1195): 身份与范围就是这把 key (读群白名单), uid 是颁发人
export type KeySub = { key: ChatAgentMe; uid: string; rd: StreamReader; filter: CtxStreamFilter };
export type StreamSub = GrantSub | KeySub;
type Who = { uid: string; grant?: CtxGrant; key?: ChatAgentMe };

export const isGrantSub = (s: StreamSub): s is GrantSub => "grant" in s;
const whoOf = (s: StreamSub): Who => (isGrantSub(s) ? { uid: s.grant.uid, grant: s.grant } : { uid: s.uid, key: s.key });

/** 切点 ctx.stream.subscribe 的 core: 指定的群都要在此刻可读的群里, 否则拒绝 (不越 scope)。 */
export const streamSubscribe = (core: Core, x: Who & { filter: CtxStreamFilter; rooms: string[]; via: Via }) =>
  aop.run(core, SUBSCRIBE, x, async (y) => {
    const out = y.filter.rooms?.find((r) => !y.rooms.includes(r));
    return out ? { filter: y.filter, deny: `群 ${out} 不在可读范围` } : { filter: y.filter };
  });

/** 切点 ctx.stream.match 的 core: 按订阅条件判 (协议 ctxStreamMatches)。 */
export const streamMatch = (core: Core, x: Who & { filter: CtxStreamFilter; event: CtxStreamEvent }) =>
  aop.run(core, MATCH, x, async (y) => ({
    deliver: ctxStreamMatches(y.event, y.filter),
  }));

/** 读副本 (#21337): 这个订阅的 ctx.stream.match 此刻只有 core, 副本可照协议 ctxStreamMatches 答带过滤的流 (只看账号, 不看哪条消息)。 */
export const matchBare = (core: Core, sub: StreamSub): boolean => aop.bare(core, MATCH, { ...whoOf(sub), filter: sub.filter });

/** 读副本等待 (#1837): ctx.stream.op 与 ctx.stream.ask 对这把令牌此刻都只有 core, 副本可照协议 ctxOpMatches 答带过滤的等待与 ask 等待。 */
export const opBare = (core: Core, sub: StreamSub): boolean => isGrantSub(sub) && aop.bare(core, OP, { grant: sub.grant, filter: sub.filter }) && aop.bare(core, ASK, { grant: sub.grant, filter: sub.filter, uid: sub.grant.uid });

/** 切点 ctx.stream.op 的 core (#1053): 操作状态帧按订阅条件判 (协议 ctxOpMatches)。 */
export const streamOp = (core: Core, x: { grant: CtxGrant; filter: CtxStreamFilter; op: CtxOpState }) => aop.run(core, OP, x, async (y) => ({ deliver: ctxOpMatches(y.op, y.filter) }));

/** 切点 ctx.stream.ask 的 core (#1169): 同一颁发人且有 dispatch 的令牌, 记得发起者时只给发起者, 订阅条件按协议 ctxAskMatches。 */
export const streamAsk = (core: Core, x: { grant: CtxGrant; filter: CtxStreamFilter; uid: string; origin?: string; reply: CtxAskReply }) =>
  aop.run(core, ASK, x, async (y) => ({ deliver: y.grant.uid === y.uid && y.grant.perms.includes(ASK_PERM) && (!y.origin || y.grant.id === y.origin) && ctxAskMatches(y.filter) }));

/**
 * 按令牌此刻的范围建订阅 (开流, 长轮询, Hub 唤醒后长连重建都走这里): 不先算整个可读范围 (#1521 #21443, 原来每次群位置与群资料整表读一遍)。
 * 只判订阅指定的群 (filter.rooms): 可读的过读防护 (agent.read.guard, 不针对某个任务) 再过订阅切点, 拒绝给原因, 结果同原来按整份范围判;
 * 之后判到哪个群, widen 才把那个群过 ctxCanSee 与读防护补进来 (读防护 core 不带任务群时按群逐个判, 单群判与整批判结果相同)。
 */
export async function subFor(core: Core, grant: CtxGrant, filter: CtxStreamFilter, via: Via): Promise<GrantSub | string> {
  const want = (filter.rooms ?? []).filter((ch) => ctxCanSee(core, grant, ch));
  const g = await readGuard(core, { grant, tasks: [], rooms: want });
  const out = await streamSubscribe(core, { uid: grant.uid, grant, filter, rooms: g.rooms, via });
  if (out.deny) return out.deny;
  const guard = { only: new Set(g.rooms), denied: new Map(g.denied.map((d) => [d.room, d.reason])), tasks: [] };
  const known = new Set(want);
  const widen = async (room: string) => {
    if (known.has(room)) return;
    known.add(room);
    if (!ctxCanSee(core, grant, room)) return;
    const r = await readGuard(core, { grant, tasks: [], rooms: [room] });
    for (const x of r.rooms) guard.only.add(x);
    for (const d of r.denied) guard.denied.set(d.room, d.reason);
  };
  return { grant, rd: new CtxReader(core, grant, guard, await topicReach(core, grant)), filter: out.filter, widen };
}

/** 订阅看不看得到这个群 (推送用的订阅先把这个群补进读防护)。 */
export async function subSees(sub: StreamSub, room: string): Promise<boolean> {
  if (isGrantSub(sub) && sub.widen) await sub.widen(room);
  return sub.rd.sees(room);
}

// 群密钥被 @: 结构化 @ 了这把 key (@全体 不算, 同外接令牌), 且不是它自己发的
const keyMentioned = (ev: Envelope, key: ChatAgentMe) => !!ev.mentions?.includes(MENTION_AGENT_PREFIX + key.keyId) && ev.source.id !== key.sourceId;

/** 一条消息对这个订阅的事件: 看不到的群, 议题外, 被令牌过滤器丢掉, 已删除, 订阅条件不中都给 null。 */
export async function eventOf(core: Core, sub: StreamSub, ev: Envelope, relay = false): Promise<CtxStreamEvent | null> {
  if (ev.deleted) return null;
  const room = groupOf(ev);
  if (!room) return null;
  // 推送用的订阅才要先补这个群; 别的订阅不多等一轮 (listen 的触发包按同一轮判定结果发)
  if (isGrantSub(sub) && sub.widen) await sub.widen(room);
  if (!sub.rd.sees(room)) return null;
  const m = await sub.rd.msg(ev);
  if (!m) return null;
  const event: CtxStreamEvent = {
    cursor: ev.seq,
    room,
    roomTitle: sub.rd.roomName(room),
    ...(ev.topic !== undefined ? { topicId: ev.topic } : {}),
    seq: ev.seq,
    from: m.from,
    fromName: m.name,
    text: m.text || m.attach?.summary || "",
    mentionsMe: isGrantSub(sub) ? ctxTriggered(ev, sub.grant.id) : keyMentioned(ev, sub.key),
    kind: m.kind,
    ts: m.ts,
    ...(m.bot ? { bot: true } : {}),
    ...(m.turn ? { turnState: m.turn } : {}),
  };
  const r = await streamMatch(core, {
    ...whoOf(sub),
    filter: sub.filter,
    event,
  });
  if (!r.deliver) return null;
  // 读副本 (#1794) 另带原始消息, 按页补进存着的议题页与群尾巴
  return relay ? { ...(r.event ?? event), msg: m } : (r.event ?? event);
}

// 按群扫的上限: 订阅可确定的群不多于这么多时逐群走 (grp, seq), 多了照旧全局扫 (每群至少一次索引查找)
const SCAN_ROOMS_MAX = 8;
const plain = (p: string) => !p.includes("*");

/**
 * 订阅只可能收到哪几个群 (#1924): 单群令牌 (ctx.see 非 core 切面只能收紧, 范围外的群本来收不到), 指定 rooms 且 ctx.stream.match 只有 core (core 按 rooms 过滤),
 * 群密钥白名单全是确定群名; 都不是 (域, 项目, 工作区范围, 带通配, 群太多) 给 null, 调用方照旧扫全部群 (算群列表要整表读群位置, #21443)。
 */
export function scanRooms(core: Core, sub: StreamSub): string[] | null {
  const want = sub.filter.rooms;
  if (want?.length && want.length <= SCAN_ROOMS_MAX && matchBare(core, sub)) return [...new Set(want)];
  if (isGrantSub(sub)) return sub.grant.scope.kind === "room" ? [sub.grant.scope.channel] : null;
  const reads = sub.key.reads;
  return reads.length && reads.length <= SCAN_ROOMS_MAX && reads.every(plain) ? [...new Set(reads)] : null;
}

/** 从 cursor 之后扫一批: 积压超过 CTX_STREAM_SCAN 跳到最近的并标 gap; 批的 cursor 是扫到的最后一条, 扫到 head 时就是 head。 */
export async function scan(core: Core, sub: StreamSub, cursor: number, limit = CTX_STREAM_BATCH): Promise<CtxStreamBatch> {
  const head = await core.store.head();
  const from = head - cursor > CTX_STREAM_SCAN ? head - CTX_STREAM_SCAN : cursor;
  // 订阅可确定的群逐群扫增量 (#1924): 单群令牌原来按全部群 seq 与 rev 扫尾巴, 读出别的群的消息再丢
  const rooms = scanRooms(core, sub);
  const evs = rooms ? await core.store.sinceIn(rooms, from, limit) : await core.store.since(from, limit);
  // 这批涉及的群的群资料一次取齐 (#1531): 判群, 群名都只读这几行
  core.chats.preload(evs.map((ev) => groupOf(ev) ?? ""));
  const events: CtxStreamEvent[] = [];
  for (const ev of evs) {
    const e = await eventOf(core, sub, ev);
    if (e) events.push(e);
  }
  // 游标按 evCursor (#1463): 原地落定过的按 rev
  const last = evs[evs.length - 1];
  const more = evs.length >= limit && !!last && evCursor(last) < head;
  return {
    events,
    cursor: more ? evCursor(last!) : head,
    head,
    ...(from > cursor ? { gap: { from: cursor, to: from } } : {}),
    ...(more ? { more } : {}),
  };
}

async function cursorOf(core: Core, url: URL): Promise<number> {
  const head = await core.store.head();
  const raw = url.searchParams.get(CTX_STREAM_Q.cursor);
  if (raw === null || raw === "") return head;
  const n = clampInt(raw, -1, Number.MAX_SAFE_INTEGER);
  if (n < 0) throw new ApiFail(400, CODE_BAD_REQUEST, "cursor 要是非负整数");
  if (n > head) throw new ApiFail(400, CODE_BAD_REQUEST, ERR_STREAM_CURSOR);
  return n;
}

// 一个订阅者开流要的: 长轮询与吊销认的 id, 按过滤建订阅 (拒绝给原因), WS 附件里它自己的字段
// relay (#1409): hxoad 读副本的连接多打的标签, 接上流之后再接上触发补发; 没有 attach 是不收触发的 (#1730)
export type StreamOpen = { id: string; open: (filter: CtxStreamFilter, via: Via) => Promise<StreamSub | string>; att?: Partial<Attachment>; relay?: { tags: string[]; attach?: (ws: WebSocket, cursor: number) => void } };

/** GET /ctx/stream: 带 Upgrade 是 WS 推送, 否则长轮询 (有事件, gap 或还没扫完马上回, 否则等到 wait 秒, 期间吊销给 401); 外接令牌与群密钥同一个入口。 */
export async function serveStream(core: Core, req: Request, url: URL, o: StreamOpen): Promise<Response> {
  const ws = req.headers.get(HEADER_UPGRADE) === UPGRADE_WS;
  const filter = parseCtxStreamFilter(url.searchParams);
  if (typeof filter === "string") throw new ApiFail(400, CODE_BAD_REQUEST, filter);
  const sub = await o.open(filter, ws ? "ws" : "poll");
  if (typeof sub === "string") throw new ApiFail(403, CODE_FORBIDDEN, sub);
  const cursor = await cursorOf(core, url);
  if (ws) return streamWs(core, o, sub, cursor);
  const limit = clampInt(url.searchParams.get(CTX_STREAM_Q.limit), CTX_STREAM_BATCH, CTX_STREAM_BATCH) || CTX_STREAM_BATCH;
  const wait = clampInt(url.searchParams.get(CTX_STREAM_Q.wait), CTX_STREAM_DEFAULT_WAIT_S, CTX_STREAM_MAX_WAIT_S);
  const deadline = Date.now() + wait * SECOND_MS;
  // 回合段 (#2350): 带 turn 的长轮询同一批里给 turns, 有段也马上回
  const tq = url.searchParams.get(CTX_STREAM_Q.turn);
  const tsince = tq === null ? null : clampInt(tq, 0, Number.MAX_SAFE_INTEGER);
  let b = await scan(core, sub, cursor, limit);
  let t = tsince === null ? [] : await turnsOf(core, sub, tsince);
  while (!b.events.length && !b.more && !b.gap && !t.length) {
    const left = deadline - Date.now();
    if (left <= 0) break;
    const why = await core.ctx.stream.wait(o.id, left);
    if (why === "revoked") throw new ApiFail(401, CODE_UNAUTHORIZED, ERR_CTX_TOKEN);
    if (why === "timeout") break;
    b = await scan(core, sub, b.cursor, limit);
    if (tsince !== null) t = await turnsOf(core, sub, tsince);
  }
  return json(tsince === null ? b : { ...b, turns: t, turnAt: core.ctx.stream.turns.at(Math.max(tsince, ...t.map((x) => x.tid))) });
}

/** 环里 since 之后这个订阅读得到的段 (同流事件的读防护与切点)。 */
async function turnsOf(core: Core, sub: StreamSub, since: number): Promise<CtxTurnSeg[]> {
  const out: CtxTurnSeg[] = [];
  for (const it of core.ctx.stream.turns.since(since)) {
    const e = await eventOf(core, sub, it.ev);
    if (e) out.push(segOf(e, it));
  }
  return out;
}

/** 外接令牌开流: 要 read 权限, 订阅按令牌此刻的范围。 */
export function stream(c: CtxReq): Promise<Response> {
  if (!c.grant.perms.includes("read")) throw new ApiFail(403, CODE_FORBIDDEN, errCtxPermMissing("read"));
  return serveStream(c.core, c.req, c.url, { id: c.grant.id, open: (f, via) => subFor(c.core, c.grant, f, via) });
}

async function streamWs(core: Core, o: StreamOpen, sub: StreamSub, cursor: number): Promise<Response> {
  const host = core.ctx.host;
  if (!host) throw new ApiFail(400, CODE_BAD_REQUEST, ERR_STREAM_WS);
  const [client, server] = Object.values(new WebSocketPair()) as [WebSocket, WebSocket];
  if (!acceptWs(host, server, [CTX_STREAM_TAG, STREAM_TAG_PREFIX + o.id, ...(o.relay?.tags ?? [])])) throw new ApiFail(403, CODE_FORBIDDEN, ERR_WS_NOT_MAIN);
  // 同 listen: 当成没有群的子号 chat 连接, 收不到主人帧; 客户端发来的帧只有 PING_TEXT 被自动回
  server.serializeAttachment({
    device: CTX_WS_DEVICE,
    proto: PROTO_V1,
    role: "chat",
    member: true,
    reads: [],
    ...o.att,
    ctx: o.id,
    stream: sub.filter,
    ...(o.relay ? { relay: true as const } : {}),
  } satisfies Attachment);
  await core.ctx.stream.attach(server, sub, cursor, !!o.relay, !o.relay || !!o.relay.attach);
  o.relay?.attach?.(server, cursor);
  return new Response(null, { status: SWITCHING, webSocket: client });
}
