import {
  CTX_STREAM_BATCH,
  CTX_STREAM_DEFAULT_WAIT_S,
  CTX_STREAM_HEARTBEAT_S,
  CTX_STREAM_MAX_WAIT_S,
  CTX_STREAM_Q,
  CTX_STREAM_SCAN,
  CTX_ASK_KIND,
  CTX_LISTEN_PRESET,
  CTX_OP_KIND,
  ctxAskMatches,
  ctxOpMatches,
  ctxOpSnapWanted,
  ctxStreamMatches,
  ctxTriggered,
  parseCtxStreamFilter,
  type CtxAskFrame,
  type CtxAskReply,
  type CtxGrant,
  type CtxOpFrame,
  type CtxOpSnapFrame,
  type CtxOpState,
  type CtxStreamBatch,
  type CtxStreamEvent,
  type CtxStreamFilter,
  type CtxStreamFrame,
  type CtxStreamHello,
  type Envelope,
} from "@hx-aioa/protocol";
import { bareId } from "../cloud-agent/render";
import { CODE_BAD_REQUEST, CODE_FORBIDDEN, CODE_UNAUTHORIZED, PROTO_V1 } from "../constants";
import type { Core } from "../core";
import { ApiFail, clampInt, json } from "../http";
import { type Attachment, attOf, sendFrame } from "../sockets";
import { groupOf } from "../store";
import { ctxRooms } from "./access";
import { CTX_REVOKED_CODE, CTX_WS_DEVICE, ERR_CTX_TOKEN, HEADER_UPGRADE, SECOND_MS, UPGRADE_WS, errCtxPermMissing } from "./constants";
import { readGuard } from "./grant-points";
import { aop } from "../aop/run";
import { opSnapshot } from "./op-state";
import type { CtxReq } from "./route";
import type { WsHost } from "./service";
import { topicReach } from "./topic-scope";
import { CtxReader } from "./view";

// 全局消息流 (#1033 片1): 外接令牌一条连接收可读范围内所有群的新消息; 游标是全局 seq, 只在客户端存
// 送达规则都在切点上: ctx.stream.subscribe 定订阅 (core: 不越 scope), ctx.stream.match 定每条送不送 (core: 按订阅条件)
export const CTX_STREAM_TAG = "ctxs";
const STREAM_TAG_PREFIX = `${CTX_STREAM_TAG}:`;
const SUBSCRIBE = "ctx.stream.subscribe";
const MATCH = "ctx.stream.match";
const OP = "ctx.stream.op";
const ASK = "ctx.stream.ask";
const ASK_PERM = "dispatch";
// 记住最近这么多条直连 ask 的发起令牌 (只在内存), 再早的按同一颁发人回退
const ASK_KEEP = 500;
const SWITCHING = 101;
// WS 订阅的读者 (范围, 议题, 读防护) 在内存里缓存多久再按当前令牌重算
const SUB_TTL_MS = 60_000;
const ERR_STREAM_CURSOR = "cursor 超过当前 head: 游标只能用这个服务给过的";
const ERR_STREAM_WS = "不支持 WS";
const ERR_STREAM_SUB = "订阅已失效";

type Via = "ws" | "poll";
type Wake = "event" | "revoked" | "timeout";
type Waiters<T> = Map<string, Set<(v: T) => void>>;
type Asker = { grant: string; id: string };
export type StreamSub = {
  grant: CtxGrant;
  rd: CtxReader;
  filter: CtxStreamFilter;
};

/** 切点 ctx.stream.subscribe 的 core: 指定的群都要在这把令牌此刻可读的群里, 否则拒绝 (不越 scope)。 */
export const streamSubscribe = (core: Core, x: { grant: CtxGrant; filter: CtxStreamFilter; rooms: string[]; via: Via }) =>
  aop.run(core, SUBSCRIBE, x, async (y) => {
    const out = y.filter.rooms?.find((r) => !y.rooms.includes(r));
    return out ? { filter: y.filter, deny: `群 ${out} 不在这把令牌的可读范围` } : { filter: y.filter };
  });

/** 切点 ctx.stream.match 的 core: 按订阅条件判 (协议 ctxStreamMatches)。 */
export const streamMatch = (core: Core, x: { grant: CtxGrant; filter: CtxStreamFilter; event: CtxStreamEvent }) =>
  aop.run(core, MATCH, x, async (y) => ({
    deliver: ctxStreamMatches(y.event, y.filter),
  }));

/** 切点 ctx.stream.op 的 core (#1053): 操作状态帧按订阅条件判 (协议 ctxOpMatches)。 */
export const streamOp = (core: Core, x: { grant: CtxGrant; filter: CtxStreamFilter; op: CtxOpState }) => aop.run(core, OP, x, async (y) => ({ deliver: ctxOpMatches(y.op, y.filter) }));

/** 切点 ctx.stream.ask 的 core (#1169): 同一颁发人且有 dispatch 的令牌, 记得发起者时只给发起者, 订阅条件按协议 ctxAskMatches。 */
export const streamAsk = (core: Core, x: { grant: CtxGrant; filter: CtxStreamFilter; uid: string; origin?: string; reply: CtxAskReply }) =>
  aop.run(core, ASK, x, async (y) => ({ deliver: y.grant.uid === y.uid && y.grant.perms.includes(ASK_PERM) && (!y.origin || y.grant.id === y.origin) && ctxAskMatches(y.filter) }));

/** 按令牌此刻的范围建订阅: 可读的群先过读防护 (agent.read.guard, 不针对某个任务), 再过订阅切点; 拒绝给原因。 */
export async function subFor(core: Core, grant: CtxGrant, filter: CtxStreamFilter, via: Via): Promise<StreamSub | string> {
  const rooms = ctxRooms(core, grant);
  const g = await readGuard(core, { grant, tasks: [], rooms });
  const out = await streamSubscribe(core, {
    grant,
    filter,
    rooms: g.rooms,
    via,
  });
  if (out.deny) return out.deny;
  const guard = {
    only: new Set(g.rooms),
    denied: new Map(g.denied.map((d) => [d.room, d.reason])),
    tasks: [],
  };
  return {
    grant,
    rd: new CtxReader(core, grant, guard, await topicReach(core, grant)),
    filter: out.filter,
  };
}

/** 一条消息对这个订阅的事件: 看不到的群, 议题外, 被令牌过滤器丢掉, 已删除, 订阅条件不中都给 null。 */
export async function eventOf(core: Core, sub: StreamSub, ev: Envelope): Promise<CtxStreamEvent | null> {
  if (ev.deleted) return null;
  const room = groupOf(ev);
  if (!room || !sub.rd.sees(room)) return null;
  const m = sub.rd.msg(ev);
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
    mentionsMe: ctxTriggered(ev, sub.grant.id),
    kind: m.kind,
    ts: m.ts,
    ...(m.bot ? { bot: true } : {}),
  };
  const r = await streamMatch(core, {
    grant: sub.grant,
    filter: sub.filter,
    event,
  });
  return r.deliver ? (r.event ?? event) : null;
}

/** 从 cursor 之后扫一批: 积压超过 CTX_STREAM_SCAN 跳到最近的并标 gap; 批的 cursor 是扫到的最后一条, 扫到 head 时就是 head。 */
export async function scan(core: Core, sub: StreamSub, cursor: number, limit = CTX_STREAM_BATCH): Promise<CtxStreamBatch> {
  const head = core.store.head();
  const from = head - cursor > CTX_STREAM_SCAN ? head - CTX_STREAM_SCAN : cursor;
  const evs = core.store.since(from, limit);
  const events: CtxStreamEvent[] = [];
  for (const ev of evs) {
    const e = await eventOf(core, sub, ev);
    if (e) events.push(e);
  }
  const more = evs.length >= limit && evs[evs.length - 1]!.seq < head;
  return {
    events,
    cursor: more ? evs[evs.length - 1]!.seq : head,
    head,
    ...(from > cursor ? { gap: { from: cursor, to: from } } : {}),
    ...(more ? { more } : {}),
  };
}

function cursorOf(c: CtxReq): number {
  const head = c.core.store.head();
  const raw = c.url.searchParams.get(CTX_STREAM_Q.cursor);
  if (raw === null || raw === "") return head;
  const n = clampInt(raw, -1, Number.MAX_SAFE_INTEGER);
  if (n < 0) throw new ApiFail(400, CODE_BAD_REQUEST, "cursor 要是非负整数");
  if (n > head) throw new ApiFail(400, CODE_BAD_REQUEST, ERR_STREAM_CURSOR);
  return n;
}

async function open(c: CtxReq, via: Via): Promise<StreamSub> {
  if (!c.grant.perms.includes("read")) throw new ApiFail(403, CODE_FORBIDDEN, errCtxPermMissing("read"));
  const filter = parseCtxStreamFilter(c.url.searchParams);
  if (typeof filter === "string") throw new ApiFail(400, CODE_BAD_REQUEST, filter);
  const sub = await subFor(c.core, c.grant, filter, via);
  if (typeof sub === "string") throw new ApiFail(403, CODE_FORBIDDEN, sub);
  return sub;
}

/** GET /ctx/stream: 带 Upgrade 是 WS 推送, 否则长轮询 (有事件, gap 或还没扫完马上回, 否则等到 wait 秒, 期间吊销给 401)。 */
export async function stream(c: CtxReq): Promise<Response> {
  const ws = c.req.headers.get(HEADER_UPGRADE) === UPGRADE_WS;
  const sub = await open(c, ws ? "ws" : "poll");
  const cursor = cursorOf(c);
  if (ws) return streamWs(c, sub, cursor);
  const limit = clampInt(c.url.searchParams.get(CTX_STREAM_Q.limit), CTX_STREAM_BATCH, CTX_STREAM_BATCH) || CTX_STREAM_BATCH;
  const wait = clampInt(c.url.searchParams.get(CTX_STREAM_Q.wait), CTX_STREAM_DEFAULT_WAIT_S, CTX_STREAM_MAX_WAIT_S);
  const deadline = Date.now() + wait * SECOND_MS;
  let b = await scan(c.core, sub, cursor, limit);
  while (!b.events.length && !b.more && !b.gap) {
    const left = deadline - Date.now();
    if (left <= 0) break;
    const why = await c.core.ctx.stream.wait(c.grant.id, left);
    if (why === "revoked") throw new ApiFail(401, CODE_UNAUTHORIZED, ERR_CTX_TOKEN);
    if (why === "timeout") break;
    b = await scan(c.core, sub, b.cursor, limit);
  }
  return json(b);
}

async function streamWs(c: CtxReq, sub: StreamSub, cursor: number): Promise<Response> {
  const host = c.core.ctx.host;
  if (!host) throw new ApiFail(400, CODE_BAD_REQUEST, ERR_STREAM_WS);
  const [client, server] = Object.values(new WebSocketPair()) as [WebSocket, WebSocket];
  host.acceptWebSocket(server, [CTX_STREAM_TAG, STREAM_TAG_PREFIX + c.grant.id]);
  // 同 listen: 当成没有群的子号 chat 连接, 收不到主人帧; 客户端发来的帧只有 PING_TEXT 被自动回
  server.serializeAttachment({
    device: CTX_WS_DEVICE,
    proto: PROTO_V1,
    role: "chat",
    member: true,
    reads: [],
    ctx: c.grant.id,
    stream: sub.filter,
  } satisfies Attachment);
  c.core.ctx.stream.attach(server, sub, cursor);
  return new Response(null, { status: SWITCHING, webSocket: client });
}

/** WS 推送与长轮询等待者 (都只在内存): 每个连接一条串行链, 保证先补发再实时, 按 seq 升序, 推过的不再推。 */
export class StreamHub {
  private readonly subs = new WeakMap<WebSocket, { sub: StreamSub; at: number }>();
  private readonly marks = new WeakMap<WebSocket, number>();
  private readonly chains = new WeakMap<WebSocket, Promise<void>>();
  private readonly waiters: Waiters<Wake> = new Map();
  private readonly askWaiters: Waiters<Wake> = new Map();
  // 预设连接的长轮询 (#1195, /ctx/listen): 醒来时直接带上那条消息
  private readonly presetWaiters: Waiters<Envelope | Wake> = new Map();
  private readonly askers = new Map<string, Asker>();
  // 每条 ask 最近一次有回复的时刻: 长轮询取回复途中 (等网关) 到的回调不漏醒
  private readonly askSeen = new Map<string, number>();

  constructor(
    private readonly core: () => Core,
    private readonly host: WsHost | null,
  ) {}

  /** 新连接: 先 hello, 再从 cursor 补发到 head (一批一帧)。 */
  attach(ws: WebSocket, sub: StreamSub, cursor: number): void {
    this.subs.set(ws, { sub, at: Date.now() });
    this.marks.set(ws, cursor);
    const core = this.core();
    sendFrame(ws, {
      t: "ctx_stream_hello",
      cursor,
      head: core.store.head(),
      filter: sub.filter,
      heartbeatS: CTX_STREAM_HEARTBEAT_S,
      ask: true,
    } satisfies CtxStreamHello);
    void this.chain(ws, async () => {
      await this.snap(ws, sub);
      let cur = cursor;
      for (;;) {
        const b = await scan(core, sub, cur);
        if (b.events.length || b.gap) sendFrame(ws, { t: "ctx_stream", ...b } satisfies CtxStreamFrame);
        cur = b.cursor;
        this.marks.set(ws, Math.max(this.marks.get(ws) ?? 0, cur));
        if (!b.more) break;
      }
    });
  }

  /** 落库后: 叫醒所有长轮询, 每个 WS 连接排一条判定。 */
  onSaved(ev: Envelope): void {
    for (const [id] of this.waiters) this.wake(id, "event", this.waiters);
    for (const ws of this.host?.getWebSockets(CTX_STREAM_TAG) ?? []) void this.chain(ws, () => this.push(ws, ev));
  }

  /** 操作状态 (#1053): 只推给此刻连着且读得到那个群的 WS 订阅, 不落库, 长轮询收不到。 */
  op(o: CtxOpState): void {
    for (const ws of this.host?.getWebSockets(CTX_STREAM_TAG) ?? [])
      void this.chain(ws, async () => {
        const sub = await this.subOf(ws);
        if (!sub || !sub.rd.sees(o.room)) return;
        const r = await streamOp(this.core(), { grant: sub.grant, filter: sub.filter, op: o });
        if (r.deliver) sendFrame(ws, { t: "ctx_op", event: r.op ?? o } satisfies CtxOpFrame);
      });
  }

  /** 此刻挂着收派活状态的连接 (#1209 观测, ctx sub 与带 --kind op_state 的 ctx watch): 令牌, 它读得到的群, 订了哪些 Agent (没写为全部)。 */
  async listening(): Promise<{ grant: CtxGrant; rd: CtxReader; agents?: string[] }[]> {
    const out: { grant: CtxGrant; rd: CtxReader; agents?: string[] }[] = [];
    for (const ws of this.host?.getWebSockets(CTX_STREAM_TAG) ?? []) {
      const sub = await this.subOf(ws);
      if (sub?.filter.kinds?.includes(CTX_OP_KIND)) out.push({ grant: sub.grant, rd: sub.rd, ...(sub.filter.agents ? { agents: sub.filter.agents } : {}) });
    }
    return out;
  }

  /** 直连 ask 发出 (#1169): 记下 messageId 是哪把令牌发的, 回复到时只推给它。 */
  asked(messageId: string, grant: string): void {
    const key = bareId(messageId);
    this.askers.delete(key);
    this.askers.set(key, { grant, id: messageId });
    if (this.askers.size > ASK_KEEP) this.askers.delete(this.askers.keys().next().value!);
  }

  /** 直连 ask 有回复或落定 (#1169): 叫醒等这条的长轮询, 推一帧 ctx_ask 给切点放行的 WS 订阅; 桥接转发 (有操作状态帧) 且不是 ask 发的不推。 */
  ask(uid: string, gateway: string, messageId: string, status: string, now = Date.now()): void {
    const key = bareId(messageId);
    this.askSeen.delete(key);
    this.askSeen.set(key, now);
    if (this.askSeen.size > ASK_KEEP) this.askSeen.delete(this.askSeen.keys().next().value!);
    this.wakeAsk(key);
    const who = this.askers.get(key);
    const core = this.core();
    if (!who && core.ctx.store.bridgeByMid(gateway, messageId)) return;
    const reply: CtxAskReply = { kind: CTX_ASK_KIND, messageId: who?.id ?? messageId, gateway, status, ts: now };
    for (const ws of this.host?.getWebSockets(CTX_STREAM_TAG) ?? [])
      void this.chain(ws, async () => {
        const sub = await this.subOf(ws);
        if (!sub) return;
        const r = await streamAsk(core, { grant: sub.grant, filter: sub.filter, uid, ...(who ? { origin: who.grant } : {}), reply });
        if (r.deliver) sendFrame(ws, { t: "ctx_ask", event: r.reply ?? reply } satisfies CtxAskFrame);
      });
  }

  /** GET /ctx/dispatch/{id}?wait= 的等待 (#1169): 这条 ask 有回复或落定时醒 (since 之后已到过就马上醒), 否则到点。 */
  waitAsk(messageId: string, ms: number, since = Date.now()): Promise<Wake> {
    const key = bareId(messageId);
    if ((this.askSeen.get(key) ?? 0) >= since) return Promise.resolve("event");
    return this.park(this.askWaiters, key, ms, "timeout");
  }

  /** 预设连接 (#1195): 不挂 CTX_STREAM_TAG, 不收全量推送, 只收 preset() 交来的; 和全量订阅同一条串行链与游标去重, 先补发 (replay) 再实时。 */
  attachPreset(ws: WebSocket, cursor: number, replay: (mark: (seq: number) => void) => Promise<void>): void {
    this.marks.set(ws, cursor);
    void this.chain(ws, () => replay((seq) => this.marks.set(ws, Math.max(this.marks.get(ws) ?? 0, seq))));
  }

  /** 交给一把令牌的预设订阅: 叫醒它的长轮询 (带上这条), 给打了 tag 的 WS 各排一帧 (frame 按连接的订阅条件算, 同条件只算一次, 给 null 不发); 有人收返回 true。 */
  preset(tag: string, id: string, ev: Envelope, frame: (filter: CtxStreamFilter) => Promise<object | null>): boolean {
    const woke = this.wake(id, ev, this.presetWaiters);
    const socks = this.host?.getWebSockets(tag) ?? [];
    // 触发包马上开算 (不等链轮到), 同条件的连接共用一份
    const memo = new Map<string, Promise<object | null>>();
    for (const ws of socks) {
      const filter = presetFilter(ws);
      const key = JSON.stringify(filter);
      if (!memo.has(key)) memo.set(key, frame(filter));
      const once = memo.get(key)!;
      void this.chain(ws, () =>
        once.then((f) => {
          if ((this.marks.get(ws) ?? 0) >= ev.seq) return;
          if (f) sendFrame(ws, f);
          this.marks.set(ws, ev.seq);
        }),
      );
    }
    return woke || socks.length > 0;
  }

  /** 预设订阅的长轮询: 交来一条给那条消息, 超时或吊销给 null。 */
  async waitPreset(id: string, ms: number): Promise<Envelope | null> {
    const v = await this.park(this.presetWaiters, id, ms, "timeout");
    return typeof v === "string" ? null : v;
  }

  /** 正挂着的预设长轮询个数。 */
  presetWaiting(id: string): number {
    return this.presetWaiters.get(id)?.size ?? 0;
  }

  /** 在跑回合快照 (#1117): 收操作状态的连接一连上就知道此刻谁在跑, 重连靠它对账断线期间落定的回合; 和实时帧同一套读防护与切点。 */
  private async snap(ws: WebSocket, sub: StreamSub): Promise<void> {
    if (!ctxOpSnapWanted(sub.filter)) return;
    const core = this.core();
    const ops: CtxOpState[] = [];
    for (const o of opSnapshot(core.ctx)) {
      if (!sub.rd.sees(o.room)) continue;
      const r = await streamOp(core, { grant: sub.grant, filter: sub.filter, op: o });
      if (r.deliver) ops.push(r.op ?? o);
    }
    sendFrame(ws, { t: "ctx_op_snap", ops, ts: Date.now() } satisfies CtxOpSnapFrame);
  }

  /** 吊销: 长轮询给 401 (预设的给空闲), WS 关掉 (含打了 presetTag 的预设连接)。 */
  revoked(id: string, presetTag?: string): void {
    this.wake(id, "revoked", this.waiters);
    this.wake(id, "revoked", this.presetWaiters);
    for (const ws of this.host?.getWebSockets(STREAM_TAG_PREFIX + id) ?? []) close(ws);
    for (const ws of presetTag ? (this.host?.getWebSockets(presetTag) ?? []) : []) close(ws);
  }

  wait(id: string, ms: number): Promise<Wake> {
    return this.park(this.waiters, id, ms, "timeout");
  }

  private park<T>(map: Waiters<T>, id: string, ms: number, timeout: T): Promise<T> {
    return new Promise((resolve) => {
      let set = map.get(id);
      if (!set) map.set(id, (set = new Set()));
      const w = (v: T) => {
        clearTimeout(timer);
        resolve(v);
      };
      const timer = setTimeout(() => {
        map.get(id)?.delete(w);
        resolve(timeout);
      }, ms);
      set.add(w);
    });
  }

  private wake<T>(id: string, v: T, map: Waiters<T>): boolean {
    const set = map.get(id);
    if (!set) return false;
    map.delete(id);
    for (const w of set) w(v);
    return set.size > 0;
  }

  private wakeAsk(key: string): void {
    this.wake(key, "event", this.askWaiters);
  }

  // 链空着时马上起跑 (不多等一轮), 跑完把自己摘掉
  private chain(ws: WebSocket, job: () => Promise<void>): Promise<void> {
    const prev = this.chains.get(ws);
    const next = (prev ? prev.then(job) : job()).catch((e) => console.error("全局消息流推送出错:", e));
    this.chains.set(ws, next);
    void next.then(() => this.chains.get(ws) === next && this.chains.delete(ws));
    return next;
  }

  /** 这个连接此刻的订阅: 令牌失效就关掉给 null; 休眠醒来或缓存过期按令牌此刻的范围重算, 范围收窄到不再允许这个订阅就断开。 */
  private async subOf(ws: WebSocket): Promise<StreamSub | null> {
    const core = this.core();
    const att = attOf(ws);
    const g = att.ctx ? core.ctx.store.grant(att.ctx) : null;
    if (!g || g.expires <= Date.now() || !core.users.get(g.uid) || !g.perms.includes("read")) return (close(ws), null);
    let cached = this.subs.get(ws);
    if (!cached || Date.now() - cached.at > SUB_TTL_MS) {
      const sub = await subFor(core, g, att.stream ?? {}, "ws");
      if (typeof sub === "string") return (close(ws, ERR_STREAM_SUB), null);
      this.subs.set(ws, (cached = { sub, at: Date.now() }));
    }
    return cached.sub;
  }

  private async push(ws: WebSocket, ev: Envelope): Promise<void> {
    if ((this.marks.get(ws) ?? 0) >= ev.seq) return;
    const sub = await this.subOf(ws);
    if (!sub) return;
    // 只订操作状态 / 回复到的连接 (#1117 ctx sub, #1169 ctx ask): 消息一条也不会命中, 不读行不判定
    if (sub.filter.kinds?.every((k) => k === CTX_OP_KIND || k === CTX_ASK_KIND)) return void this.marks.set(ws, ev.seq);
    const e = await eventOf(this.core(), sub, ev);
    this.marks.set(ws, ev.seq);
    if (e)
      sendFrame(ws, {
        t: "ctx_stream",
        events: [e],
        cursor: ev.seq,
        head: ev.seq,
      } satisfies CtxStreamFrame);
  }
}

// 预设连接的订阅条件存在附件里 (休眠醒来也在); 读不到附件时用 listen 预设
function presetFilter(ws: WebSocket): CtxStreamFilter {
  try {
    return attOf(ws).stream ?? CTX_LISTEN_PRESET;
  } catch {
    return CTX_LISTEN_PRESET;
  }
}

function close(ws: WebSocket, reason = ERR_CTX_TOKEN): void {
  try {
    ws.close(CTX_REVOKED_CODE, reason);
  } catch {
    // 已关闭
  }
}
