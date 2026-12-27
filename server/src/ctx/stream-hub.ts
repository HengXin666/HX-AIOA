import {
  evCursor,
  CTX_STREAM_HEARTBEAT_S,
  CTX_ASK_KIND,
  CTX_LISTEN_PRESET,
  CTX_OP_KIND,
  CTX_RELAY_READ_Q_MAX,
  CTX_RELAY_READ_ROOMS_MAX,
  CTX_RELAY_QUOTA_MAX,
  CAP_AGENT_GATEWAY,
  type AgentsRead,
  type CtxRelayQuota,
  ctxOpSnapWanted,
  ctxStreamKeyId,
  type CtxAskFrame,
  type CtxAskReply,
  type CtxGrant,
  type CtxOpFrame,
  type CtxOpSnapFrame,
  type CtxOpState,
  type CtxRelayDirty,
  type CtxRelayDirtyWhat,
  type CtxRelayRead,
  type CtxStreamFilter,
  type CtxStreamFrame,
  type CtxStreamHello,
  type Envelope,
} from "@hx-aioa/protocol";
import { bareId } from "../cloud-agent/render";
import type { Core } from "../core";
import { attOf, sendFrame } from "../sockets";
import { AgentsMirrorPush } from "./agents-mirror";
import type { CloudAgentHub } from "../cloud-agent/plugin";
import { capOn } from "../plugins/caps";
import { applyRelayReads, applyRelayWhole } from "./quota-fill";
import { groupOf } from "../store";
import { ctxRooms } from "./access";
import { CTX_REVOKED_CODE, ERR_CTX_TOKEN } from "./constants";
import { keyMe, keyOfStreamId, subForKey } from "./key-stream";
import { opSnapshot } from "./op-state";
import { WHAT_READ } from "./read";
import { receiptSaved } from "./receipt-stats";
import { searchWhat } from "./search";
import { WHAT_TOPIC } from "../topic/api";
import type { WsHost } from "./service";
import { CTX_STREAM_TAG, STREAM_TAG_PREFIX, eventOf, isGrantSub, matchBare, opBare, scan, streamAsk, streamOp, subFor, subSees, type GrantSub, type StreamSub } from "./stream";

// 全局消息流的投递核心 (#1033 片1): 外接令牌与群密钥 (#1195) 的订阅, listen 预设都经它推与等
// 记住最近这么多条直连 ask 的发起令牌 (只在内存), 再早的按同一颁发人回退
const ASK_KEEP = 500;
// 读得到的群一次变了超过这么多个, 照旧整份作废 (scope)
const SCOPE_ROOMS_MAX = 20;
// 一个群看不看得到变了: 群尾巴与议题页 (room), 议题列表 (topics)
const ROOM_DIRTY: readonly CtxRelayDirtyWhat[] = ["room", "topics"];
// WS 订阅的读者 (范围, 议题, 读防护) 在内存里缓存多久再按当前令牌或 key 重算
const SUB_TTL_MS = 60_000;
const ERR_STREAM_SUB = "订阅已失效";

type Wake = "event" | "revoked" | "timeout";
type Waiters<T> = Map<string, Set<(v: T) => void>>;
type Asker = { grant: string; id: string };
// 一条触发交给了谁 (#1409): direct 是 CLI 自己的监听 (listen WS), relay 只有 hxoad 读副本的连接; Worker 代等长轮询的连接两样都不算 (它出回应时才记送达)
export type PresetTo = { direct: boolean; relay: boolean };
// hxoad 读副本的连接 (#1409) 都打这个标签; 令牌有 listen 的也打 listen 预设标签收触发
export const CTX_RELAY_TAG = "ctxr";

/** WS 推送与长轮询等待者 (都只在内存): 每个连接一条串行链, 保证先补发再实时, 按 seq 升序, 推过的不再推。 */
export class StreamHub {
  private readonly subs = new WeakMap<WebSocket, { sub: StreamSub; at: number }>();
  private readonly marks = new WeakMap<WebSocket, number>();
  // 预设 (触发) 的游标单独记: relay 连接同时收流与触发, 两路各自去重
  private readonly pmarks = new WeakMap<WebSocket, number>();
  private readonly chains = new WeakMap<WebSocket, Promise<void>>();
  private readonly waiters: Waiters<Wake> = new Map();
  private readonly askWaiters: Waiters<Wake> = new Map();
  private readonly askers = new Map<string, Asker>();
  // 每条 ask 最近一次有回复的时刻: 长轮询取回复途中 (等网关) 到的回调不漏醒
  private readonly askSeen = new Map<string, number>();

  // 人员池镜像推给读副本 (#1803)
  readonly agents: AgentsMirrorPush;

  constructor(
    private readonly core: () => Core,
    private readonly host: WsHost | null,
  ) {
    this.agents = new AgentsMirrorPush(core, host);
  }

  /** 新连接: 先 hello, 再从 cursor 补发到 head (一批一帧); listen 为 false 的 relay 连接不收触发 (#1730), hello 写明。 */
  async attach(ws: WebSocket, sub: StreamSub, cursor: number, relay = false, listen = true): Promise<void> {
    this.subs.set(ws, { sub, at: Date.now() });
    this.marks.set(ws, cursor);
    const core = this.core();
    sendFrame(ws, {
      t: "ctx_stream_hello",
      cursor,
      head: await core.store.head(),
      filter: sub.filter,
      heartbeatS: CTX_STREAM_HEARTBEAT_S,
      ask: true,
      ...(relay ? { relay, matchCore: matchBare(core, sub), ...(listen ? {} : { listen: false as const }), model: true as const, ...this.opsHello(sub) } : {}),
    } satisfies CtxStreamHello);
    void this.chain(ws, async () => {
      await this.snap(ws, sub);
      let cur = cursor;
      for (;;) {
        const b = await scan(core, sub, cur);
        if (b.events.length || b.gap || (relay && b.cursor > cur)) sendFrame(ws, { t: "ctx_stream", ...b } satisfies CtxStreamFrame); // #1897 补发全被过滤也给副本空批推游标
        cur = b.cursor;
        this.marks.set(ws, Math.max(this.marks.get(ws) ?? 0, cur));
        if (!b.more) break;
      }
    });
  }

  /** 读副本等待 (#1837): 收快照的 relay 连接告诉副本可答 ctx/ops 与 ask 等待, opCore 说两个切点是不是只有 core。 */
  private opsHello(sub: StreamSub): { ops?: true; opCore?: boolean } {
    return isGrantSub(sub) && ctxOpSnapWanted(sub.filter) ? { ops: true, opCore: opBare(this.core(), sub) } : {};
  }

  /** 落库后: 叫醒所有长轮询, 每个 WS 连接排一条判定。 */
  onSaved(ev: Envelope): void {
    receiptSaved(this.core(), ev); // 回执观测记着的回执被改或撤回 (#1541)
    for (const [id] of this.waiters) this.wake(id, "event", this.waiters);
    for (const ws of this.host?.getWebSockets(CTX_STREAM_TAG) ?? []) void this.chain(ws, () => this.push(ws, ev));
  }

  /** 操作状态 (#1053): 只推给此刻连着且读得到那个群的 WS 订阅, 不落库, 长轮询收不到。 */
  op(o: CtxOpState): void {
    for (const ws of this.host?.getWebSockets(CTX_STREAM_TAG) ?? [])
      void this.chain(ws, async () => {
        const sub = await this.grantSubOf(ws);
        if (!sub || !(await subSees(sub, o.room))) return;
        const r = await streamOp(this.core(), { grant: sub.grant, filter: sub.filter, op: o });
        if (r.deliver) sendFrame(ws, { t: "ctx_op", event: r.op ?? o } satisfies CtxOpFrame);
      });
  }

  /** 此刻挂着收派活状态的连接 (#1209 观测, ctx sub 与带 --kind op_state 的 ctx watch): 令牌, 它读得到的群, 订了哪些 Agent (没写为全部)。 */
  async listening(): Promise<{ grant: CtxGrant; sees: (room: string) => Promise<boolean>; agents?: string[] }[]> {
    const out: { grant: CtxGrant; sees: (room: string) => Promise<boolean>; agents?: string[] }[] = [];
    for (const ws of this.host?.getWebSockets(CTX_STREAM_TAG) ?? []) {
      const sub = await this.grantSubOf(ws);
      if (sub?.filter.kinds?.includes(CTX_OP_KIND)) out.push({ grant: sub.grant, sees: (room) => subSees(sub, room), ...(sub.filter.agents ? { agents: sub.filter.agents } : {}) });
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
        const sub = await this.grantSubOf(ws);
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
    this.pmarks.set(ws, cursor);
    void this.chain(ws, () => replay((seq) => this.pmarks.set(ws, Math.max(this.pmarks.get(ws) ?? 0, seq))));
  }

  /** 交给一把令牌的预设订阅: 给打了 tag 的 WS 各排一帧 (frame 按连接的订阅条件算, 同条件只算一次, 给 null 不发; relay 连接的帧带全文); 返回交给了谁。 */
  preset(tag: string, ev: Envelope, frame: (filter: CtxStreamFilter, relay: boolean) => Promise<object | null>): PresetTo {
    const socks = this.host?.getWebSockets(tag) ?? [];
    // 触发包马上开算 (不等链轮到), 同条件的连接共用一份
    const memo = new Map<string, Promise<object | null>>();
    let direct = false;
    let relay = false;
    for (const ws of socks) {
      const r = isRelay(ws);
      if (r) relay = true;
      else if (!isHeld(ws)) direct = true;
      const filter = presetFilter(ws);
      const key = JSON.stringify([filter, r]);
      if (!memo.has(key)) memo.set(key, frame(filter, r));
      const once = memo.get(key)!;
      void this.chain(ws, () =>
        once.then((f) => {
          if ((this.pmarks.get(ws) ?? 0) >= ev.seq) return;
          if (f) sendFrame(ws, f);
          this.pmarks.set(ws, ev.seq);
        }),
      );
    }
    return { direct, relay };
  }

  /** 读副本作废通知 (#1409): pdata 只给同一颁发人的 relay 连接, 带 room 的只给读得到那个群的; 不读行 (订阅读者已缓存)。 */
  /** 任务群可能变了 (转发行写入, 触发落库): 和副本连接附件里的基线比 (#1557, 醒来照认 #2033), 变了记新基线; 旧基线建的缓存还对 (relay.ts tasksStale) 不推。 */
  async tasksMaybe(gid: string, now = Date.now()): Promise<void> {
    const socks = (this.host?.getWebSockets(CTX_RELAY_TAG) ?? []).filter((ws) => attOf(ws).ctx === gid);
    if (!socks.length) return; // 没有副本连着, 不算
    const core = this.core(), { tasksKey, tasksStale } = await import("./relay");
    const key = await tasksKey(core, gid, now), g = core.ctx.store.grant(gid);
    for (const ws of socks) {
      const att = attOf(ws);
      if (att.tasks === key) continue;
      ws.serializeAttachment({ ...att, tasks: key });
      if (g && att.tasks !== undefined && !(await tasksStale(core, g, att.tasks, key))) continue;
      sendFrame(ws, { t: "ctx_relay_dirty", what: "tasks", ts: Date.now() } satisfies CtxRelayDirty);
    }
  }

  /** 已有消息的正文改了 (#1680): 带 seq 与议题, 副本只作废装着它的缓存。 */
  touched(room: string, ev: Envelope): void {
    this.dirty("room", { room, seq: ev.seq, ...(ev.topic !== undefined ? { topic: ev.topic } : {}) });
  }

  dirty(what: CtxRelayDirtyWhat, x: { uid?: string; room?: string; grant?: string; seq?: number; topic?: number }): void {
    const exact = { ...(x.seq ? { seq: x.seq } : {}), ...(x.topic !== undefined ? { topic: x.topic } : {}) };
    const frame: CtxRelayDirty = { t: "ctx_relay_dirty", what, ...(x.room ? { room: x.room } : {}), ...exact, ts: Date.now() };
    for (const ws of this.host?.getWebSockets(CTX_RELAY_TAG) ?? [])
      void this.chain(ws, async () => {
        // 只给这把令牌的 (#1529 tasks): 先比附件, 不为别的令牌重算订阅
        if (x.grant && attOf(ws).ctx !== x.grant) return;
        const sub = await this.grantSubOf(ws);
        if (!sub || (x.uid && sub.grant.uid !== x.uid) || (x.room && !(await subSees(sub, x.room)))) return;
        sendFrame(ws, frame);
      });
  }

  /** 在跑回合快照 (#1117): 收操作状态的连接一连上就知道此刻谁在跑, 重连靠它对账断线期间落定的回合; 和实时帧同一套读防护与切点。 */
  private async snap(ws: WebSocket, sub: StreamSub): Promise<void> {
    if (!isGrantSub(sub) || !ctxOpSnapWanted(sub.filter)) return;
    const core = this.core();
    const ops: CtxOpState[] = [];
    for (const o of opSnapshot(core.ctx)) {
      if (!(await subSees(sub, o.room))) continue;
      const r = await streamOp(core, { grant: sub.grant, filter: sub.filter, op: o });
      if (r.deliver) ops.push(r.op ?? o);
    }
    sendFrame(ws, { t: "ctx_op_snap", ops, ts: Date.now() } satisfies CtxOpSnapFrame);
  }

  /** 吊销: 长轮询给 401, WS 关掉 (含打了 presetTag 的预设连接, Worker 代等的据关闭码回空闲)。 */
  revoked(id: string, presetTag?: string): void {
    this.wake(id, "revoked", this.waiters);
    for (const ws of this.host?.getWebSockets(STREAM_TAG_PREFIX + id) ?? []) close(ws);
    for (const ws of presetTag ? (this.host?.getWebSockets(presetTag) ?? []) : []) close(ws);
  }

  /** 群密钥删了 (含轮换, #1195): 用它订的流同吊销。 */
  keyGone(keyId: string): void {
    this.revoked(ctxStreamKeyId(keyId));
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

  /**
   * 这个连接此刻的订阅: 令牌失效就关掉给 null; 休眠醒来或缓存过期按令牌此刻的范围重算, 范围收窄到不再允许这个订阅就断开。
   * 群密钥 (#1195) 在重算时查 key (删 key 经 revoked 立刻断), 范围是它此刻的读群白名单。
   */
  private async subOf(ws: WebSocket): Promise<StreamSub | null> {
    const core = this.core();
    const att = attOf(ws);
    const keyId = keyOfStreamId(att.ctx);
    const g = att.ctx && !keyId ? core.ctx.store.grant(att.ctx) : null;
    if (!keyId && (!g || g.expires <= Date.now() || !core.users.get(g.uid) || !g.perms.includes("read"))) return (close(ws), null);
    let cached = this.subs.get(ws);
    if (!cached || Date.now() - cached.at > SUB_TTL_MS) {
      const sub = keyId ? await this.keySub(keyId, att.stream ?? {}) : await subFor(core, g!, att.stream ?? {}, "ws");
      if (sub === null) return (close(ws), null);
      if (typeof sub === "string") return (close(ws, ERR_STREAM_SUB), null);
      // 读副本 (#1529): 令牌读得到的群变了 (改范围, 进出群, 群主关读), 只让变了的群作废 (#1794)
      // 新订阅的读防护按需补群 (widen): 先把旧订阅判过的群补进来再比, 否则每次重算都把推过的群当成读不到了
      if (cached && att.relay) {
        await rewiden(cached.sub, sub);
        for (const f of scopeDirty(cached.sub, sub)) sendFrame(ws, f);
      }
      this.subs.set(ws, (cached = { sub, at: Date.now() }));
    }
    return cached.sub;
  }

  private async keySub(keyId: string, filter: CtxStreamFilter): Promise<StreamSub | string | null> {
    const k = keyMe(this.core(), keyId);
    return k ? subForKey(this.core(), k.me, k.uid, filter, "ws") : null;
  }

  /** 外接令牌的订阅 (操作状态, ask 回复, 观测只给它们); 群密钥的连接给 null。 */
  private async grantSubOf(ws: WebSocket): Promise<GrantSub | null> {
    const sub = await this.subOf(ws);
    return sub && isGrantSub(sub) ? sub : null;
  }

  private async push(ws: WebSocket, ev: Envelope): Promise<void> {
    // 游标按 evCursor (#1463): 原地落定的卡 seq 小于已推过的, 按 rev 判
    const at = evCursor(ev);
    if ((this.marks.get(ws) ?? 0) >= at) return;
    const sub = await this.subOf(ws);
    if (!sub) return;
    // 只订操作状态 / 回复到的连接 (#1117 ctx sub, #1169 ctx ask): 消息一条也不会命中, 不读行不判定
    if (sub.filter.kinds?.every((k) => k === CTX_OP_KIND || k === CTX_ASK_KIND)) return void (this.marks.set(ws, at), isRelay(ws) && sendFrame(ws, { t: "ctx_stream", events: [], cursor: at, head: at } satisfies CtxStreamFrame));
    const e = await eventOf(this.core(), sub, ev, isRelay(ws));
    this.marks.set(ws, at);
    if (e)
      sendFrame(ws, {
        t: "ctx_stream",
        events: [e],
        cursor: at,
        head: at,
      } satisfies CtxStreamFrame);
    // 读副本 (#1529): 读得到的群里一条不进流的群消息也占搜索的读行, 告诉副本哪个群多了一行 (出站帧, 不读行)
    // #1794: 带 seq, 议题里的也推 (带 topic): 它也占议题页 / 群尾巴的窗口, 副本按页增量时据此挪窗口或作废
    else if (isRelay(ws)) {
      // #1897 不进流的一条 (别的群, 看不到的议题) 也推高全局头: 空批把副本流游标推到它, 群尾巴 json 与 ctx/me 命中时 head 与直读相同; 出站帧, 不读行
      sendFrame(ws, { t: "ctx_stream", events: [], cursor: at, head: at } satisfies CtxStreamFrame);
      const room = groupOf(ev);
      if (room && sub.rd.sees(room)) sendFrame(ws, { t: "ctx_relay_dirty", what: "row", room, seq: ev.seq, ...(ev.topic !== undefined ? { topic: ev.topic } : {}), ts: Date.now() } satisfies CtxRelayDirty);
    }
    // 读副本 (#1744): 一条回复 (进不进流都推) 让它回复的那条的回合结果与引用链作废; 出站帧, 不读行
    const to = ev.reply?.seq;
    if (to && isRelay(ws)) {
      const room = groupOf(ev);
      if (room && sub.rd.sees(room)) sendFrame(ws, { t: "ctx_relay_dirty", what: "turn", room, seq: to, ts: Date.now() } satisfies CtxRelayDirty);
    }
  }

  /**
   * 读副本的上行帧 (#1529): 副本命中有任务群的搜索时发 ctx_relay_read, 照 CF 搜索的写法给每个任务群记跨群读。
   * 任务群按此刻算 (同直接搜索); 只认这把令牌读得到的群, 条数与长度有上限; 不认的帧丢掉。
   */
  async relayIn(ws: WebSocket, data: string): Promise<void> {
    if (!isRelay(ws)) return;
    let f: Partial<CtxRelayRead>;
    try {
      f = JSON.parse(data) as Partial<CtxRelayRead>;
    } catch {
      return;
    }
    if ((f as { t?: string }).t === "ctx_relay_quota") return this.relayQuota(ws, f as Partial<CtxRelayQuota>);
    const what = f.what === "search" && typeof f.q === "string" ? searchWhat(f.q) : f.what === "topic" ? WHAT_TOPIC : f.what === "messages" ? WHAT_READ : null;
    if (f.t !== "ctx_relay_read" || !what || (f.q?.length ?? 0) > CTX_RELAY_READ_Q_MAX || !Array.isArray(f.rooms)) return;
    const sub = await this.grantSubOf(ws);
    if (!sub) return;
    const core = this.core();
    const tasks = await core.ctx.store.activeRooms(sub.grant.id, Date.now(), (seq) => core.store.tsAt(seq));
    const rooms = new Set(ctxRooms(core, sub.grant));
    for (const room of f.rooms.slice(0, CTX_RELAY_READ_ROOMS_MAX)) {
      if (typeof room !== "string" || !rooms.has(room) || tasks.includes(room)) continue;
      for (const t of tasks) core.ctx.readLog.note(sub.grant.id, t, room, what, "");
    }
  }

  /** 读副本交回的补读结果 (#1803): 只认有 dispatch 的令牌, 只记颁发人自己的网关, 照 Worker 代取送回同样读进读数簿。 */
  private async relayQuota(ws: WebSocket, f: Partial<CtxRelayQuota>): Promise<void> {
    if (!Array.isArray(f.reads)) return;
    const sub = await this.grantSubOf(ws);
    const g = sub?.grant;
    const core = this.core();
    const hub = g?.perms.includes("dispatch") ? capOn<CloudAgentHub>(core, CAP_AGENT_GATEWAY, g.uid) : undefined;
    if (!g || !hub) return;
    const mine = new Set((await hub.of(g.uid).list()).map((x) => x.id));
    const now = Date.now();
    const reads = f.reads.slice(0, CTX_RELAY_QUOTA_MAX).filter((r): r is AgentsRead => !!r && typeof r.gateway === "string" && mine.has(r.gateway) && typeof r.accountId === "string" && !!r.accountId && typeof r.at === "number" && r.at <= now && (r.error === undefined || typeof r.error === "string"));
    applyRelayReads(g.uid, reads);
    if (Array.isArray(f.whole)) await applyRelayWhole(core, g.uid, f.whole, mine, now);
  }
}

// 预设连接的订阅条件存在附件里 (休眠醒来也在); 读不到附件时用 listen 预设; relay 连接的附件是流的条件, 触发一律按 listen 预设
function presetFilter(ws: WebSocket): CtxStreamFilter {
  try {
    const a = attOf(ws);
    return (a.relay ? undefined : a.stream) ?? CTX_LISTEN_PRESET;
  } catch {
    return CTX_LISTEN_PRESET;
  }
}

// 订阅读得到的群 (#1529): 重算前后不同才让副本作废
const seen = (s: StreamSub): string => (isGrantSub(s) ? [...(s.rd.guard?.only ?? [])].sort().join(",") : "");
const onlyOf = (s: StreamSub): ReadonlySet<string> | null => (isGrantSub(s) && s.rd.guard ? s.rd.guard.only : null);
// 议题范围 (#844) 读得到的议题 (各收进来几条) 与能不能读群流 (#1794 第四片): 变了让副本作废那个群的群尾巴与议题页; 不是议题范围的为空
const reachKey = (s: StreamSub): string => {
  const r = isGrantSub(s) ? s.rd.reach : null;
  return r ? `${r.stream ? 1 : 0}|${[...r.topics].map(([id, got]) => `${id}:${got.size}`).sort().join(",")}` : "";
};
// 旧订阅判过的群 (读得到的与被读防护拒的) 在新订阅里重判一遍; 全量建的订阅没有 widen, 不用补
async function rewiden(was: StreamSub, now: StreamSub): Promise<void> {
  if (!isGrantSub(was) || !isGrantSub(now) || !now.widen || !was.rd.guard) return;
  for (const room of new Set([...was.rd.guard.only, ...was.rd.guard.denied.keys()])) await now.widen(room);
}
const reachRoom = (s: StreamSub): string | null => (isGrantSub(s) && s.grant.scope.kind === "room" ? s.grant.scope.channel : null);

/**
 * 读得到的群变了时给副本的作废帧 (#1794): 群尾巴, 议题页, 议题列表只随自己那个群看不看得到变, 只按变了的群推 room 与 topics
 * (副本据此作废那个群的页, 全部搜索与碰到它的单条回应); 读不出群集合或变得太多照旧推 scope 整份作废。
 * 议题范围令牌读得到的议题变了 (第四片: 它的群尾巴页按议题补, 议题删了, 切点改了范围) 同样推那个群的 room 与 topics。
 */
export function scopeDirty(was: StreamSub, now: StreamSub, ts = Date.now()): CtxRelayDirty[] {
  const scope: CtxRelayDirty[] = [{ t: "ctx_relay_dirty", what: "scope", ts }];
  let changed: string[] = [];
  if (seen(was) !== seen(now)) {
    const a = onlyOf(was);
    const b = onlyOf(now);
    if (!a || !b) return scope;
    changed = [...new Set([...a, ...b])].filter((r) => a.has(r) !== b.has(r));
  }
  if (reachKey(was) !== reachKey(now)) {
    const room = reachRoom(now) ?? reachRoom(was);
    if (!room) return scope;
    if (!changed.includes(room)) changed.push(room);
  }
  if (changed.length > SCOPE_ROOMS_MAX) return scope;
  return changed.sort().flatMap((room) => ROOM_DIRTY.map((what): CtxRelayDirty => ({ t: "ctx_relay_dirty", what, room, ts })));
}

function isRelay(ws: WebSocket): boolean {
  try {
    return attOf(ws).relay === true;
  } catch {
    return false;
  }
}

function isHeld(ws: WebSocket): boolean {
  try {
    return attOf(ws).held === true;
  } catch {
    return false;
  }
}

function close(ws: WebSocket, reason = ERR_CTX_TOKEN): void {
  try {
    ws.close(CTX_REVOKED_CODE, reason);
  } catch {
    // 已关闭
  }
}

