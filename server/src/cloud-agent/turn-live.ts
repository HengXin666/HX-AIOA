import { CTX_BRIDGE_TIMEOUT_MS, CTX_WORK_SHOW_MS, TURN_FRAME, TURN_GONE_FRAME, TURN_OFFLINE_LABEL, TURN_OFFLINE_MS, TURN_OFFLINE_NOTE, defaultPriority, parseMsgCard, turnApply, type Envelope, type LiveTurn, type MsgCard, type TurnFrame, type TurnGoneFrame } from "@hx-aioa/protocol";
import { randomId } from "../auth";
import { botTextMentions, wantsTextMentions } from "../bot-mentions";
import type { Core } from "../core";
import type { GrantAdvices } from "../ctx/grant-points";
import { postTurn, turnInput, turnRoute } from "../ctx/send";
import type { Bridge } from "../ctx/store";
import { syncBridge } from "../ctx/bridge-sync";
import { pushMention } from "../ctx/mention-status";
import { TURN_KEY } from "../ctx/supplement";
import type { TurnSlot, TurnWrite } from "../ctx/turn-store";
import { SEP, vpsStore } from "../feed-store";
import { joinOnSend } from "../projects/sync";
import type { BridgeWatch } from "./bridge-watch";
import type { WatchStore } from "./watch";

// 回合过程状态存插件后端 (#22166, 主人: "回合的过程状态 (开张卡, 段落, 盯梢, 回执) 存插件自己的后端 (VPS), 实时显示走 WS 临时帧不落库"):
// 进行中的回合卡存主人 VPS 的插件派生态存储 (切点 store.vps.call, 同 #1439 #1441 的 hxoad pstore) + 本 DO 内存, 经临时帧 turn 推给群里的人;
// 首段插 ev 一行把位置定住 (只插不删, 同去重键), 之后只改后端与临时帧, 落定原地写那一行 (记 rev); 回执由 core 并进这一行 (#1784)。VPS 存不了 (没接或连不上) 时交给 core: (照旧写 ev)
export const NS_TURNS = "cloud-agent.turns";
// DO 醒来拉不到后端, 这么久内不再试 (期间新回合照 core 写 ev)
const RETRY_MS = 30_000;
// 后端里的卡超过这么久没更新当作没人收尾 (实例崩在落定前), 醒来拉回时先把最新版写回 ev 再删 (#28146)
const STALE_MS = 24 * 3_600_000;
const PAGE = 500;

type Live = { room: string; ev: Envelope; card: MsgCard; mine: boolean; at: number };

// 兜底收口 (#2403): 回合卡只在回合落定那一步 settle, 那一步错过 (落定与拦下的催促擦肩, 定稿出错被吞, 首段后没人接着盯) 卡就永远写着工作中,
// 刷新 (GET turns) 与连上时一直回放它。这里不加定时: 只在已有的回放与醒来拉回时看一眼, 安静过掉线时限且这一回合已没有开着的转发也没有盯梢的, 按掉线落定 (error + 掉线那句, 不写已完成)
// 还有盯梢行却一小时没心跳的 (#2403 二: 盯梢行回收后照开着的转发推出来, 有它不等于在跑) 同样收, 并关掉那一回合的转发行
const OPEN_ROW = new Set<Bridge["state"]>(["forwarded", "watching", "queued"]);

type ReapCard = { room: string; ev: Envelope; card: MsgCard; at: number };

/** 回合卡的锚 (去重键 bridge:<seq>, 拆出的 bridge:<seq>#2); 不是桥接回合卡为 null。 */
export function turnAnchorOf(key: string | undefined): number | null {
  const m = key?.startsWith(TURN_KEY) ? /^(\d+)(?:#\d+)?$/.exec(key.slice(TURN_KEY.length)) : null;
  return m ? Number(m[1]) : null;
}

/** 卡上最近一次动静: 内容 (upd), 动态 (liveAt), 开张 (at), 后端副本最后写入的时刻里最新的。 */
export const turnQuietSince = (t: ReapCard): number => Math.max(t.at, t.card.face?.upd ?? 0, t.card.face?.liveAt ?? 0, t.card.face?.at ?? 0);

// 盯梢真正在跑的心跳时限 (#2403 二): 这一回合一小时内没有任何心跳 (新回复, 网关说在跑, 盯梢问到网关) 就当盯梢已不在跑。
// 盯梢行只在内存 (#1367), 回收后 list() 按开着的转发行推出冷行, 有盯梢行不说明它在跑 (闹钟丢了, 冷行每次回收后从头退避, 别名会话随网关重启没了)
export const TURN_HEARD_MS = 60 * 60_000;
const WORK_ROW = new Set<Bridge["state"]>(["forwarded", "watching"]);

/** 一回合最近一次心跳: 转发, 最近一条回复 (done, 盖过内存), 内存里网关说在跑 (beat), 盯梢问到网关 (probe ok)。 */
export function turnHeardAt(core: Core, b: Bridge): number {
  const f = core.ctx.store.bm.factsOf(b);
  return Math.max(b.at, b.done, f.beat ?? 0, f.probe?.ok ? f.probe.at : 0);
}

/**
 * 这张卡没人收尾了吗; 不收返回 null, 收返回要一并关掉的转发行 (这一回合还开着却一小时没心跳的)。还是工作中且安静过 TURN_OFFLINE_MS (卡上本来也该显示掉线) 时:
 * - 本群这个令牌没有从锚起开着的转发 (工作状态那一份窗口), 锚那一次的转发要么不开着, 要么开着却没有盯梢行: 收卡;
 * - 否则 (还有盯梢行, 或这个令牌在忙别的回合): 这张卡和它那一回合的转发行 (锚那行与同一 turn 并进来的) 都一小时没心跳就收卡并关掉这些行 (#2403 二, 不管有没有盯梢行, 别的回合在忙也不挡)。
 */
export function turnOrphan(core: Core, t: ReapCard, now: number, watching: (gateway: string, mid: string) => boolean): Bridge[] | null {
  if (t.card.state !== "going" || now - turnQuietSince(t) < TURN_OFFLINE_MS) return null;
  const anchor = turnAnchorOf(t.ev.dedupeKey);
  const gid = t.ev.source.id.startsWith("ctx:") ? t.ev.source.id.slice(4) : "";
  if (anchor === null || !gid) return null;
  const store = core.ctx.store;
  const b = store.bridgeOf(gid, anchor);
  const rows = store.bridgeRoom(t.room, now - CTX_BRIDGE_TIMEOUT_MS - CTX_WORK_SHOW_MS, now - CTX_WORK_SHOW_MS);
  const busy = rows.some((r) => r.gid === gid && r.seq >= anchor && OPEN_ROW.has(r.state));
  if (!busy && !(b && OPEN_ROW.has(b.state) && (watching(b.gateway, b.mid) || (!!b.turn && watching(b.gateway, b.turn))))) return [];
  const turn = b ? b.turn || b.mid : "";
  const mine = store.openTurns().filter((r) => r.gid === gid && r.room === t.room && WORK_ROW.has(r.state) && (r.seq === anchor || (!!turn && r.gateway === b!.gateway && (r.turn || r.mid) === turn)));
  if (b && WORK_ROW.has(b.state) && !mine.some((r) => r.seq === b.seq)) mine.push(b);
  const heard = Math.max(turnQuietSince(t), ...mine.map((r) => turnHeardAt(core, r)));
  return now - heard >= TURN_HEARD_MS ? mine : null;
}

/**
 * 关掉没人再盯的那一回合转发行 (#2403 二, 同盯梢停了的库写): 盯梢中的落定, 等回调的写出错 (原因掉线); 不推派活落定, 不发回执 (那一回合早过去了),
 * 推这条 @ 的派活状态, 重算本群工作状态, 放这个令牌排着的。
 */
async function closeOffline(core: Core, r: Bridge): Promise<void> {
  const s = core.ctx.store;
  const b = s.bridgeOf(r.gid, r.seq);
  if (!b || !WORK_ROW.has(b.state)) return;
  if (b.state === "watching") s.bridgeEnd(b);
  else s.bridgeDone(b, "failed", TURN_OFFLINE_LABEL);
  await syncBridge(core, s);
  void pushMention(core, b.gid, b.room, b.seq).catch(() => undefined);
  await core.ctx.refreshWork(b.room).catch((e: unknown) => console.warn("桥接工作状态重算失败:", e));
  void core.ctx.pump(b.gid);
}

/** 按掉线落定这一回合的卡 (同回合落定的写法, 经切点 agent.turn.store 原地写那一行并删后端副本); 令牌没了或看不到这个群返回 false。 */
export async function reapTurn(core: Core, t: ReapCard): Promise<boolean> {
  const anchor = turnAnchorOf(t.ev.dedupeKey);
  const g = anchor === null ? null : core.ctx.store.grant(t.ev.source.id.slice(4));
  if (anchor === null || !g) return false;
  return postTurn(core, g, t.room, `${TURN_KEY}${anchor}`, { op: "settle", state: "error", note: TURN_OFFLINE_NOTE }, { title: t.card.face?.title ?? "", who: t.ev.source.id, src: anchor }, anchor);
}

/** 同 reapTurn 落成掉线的那一版 (纯函数): 醒来拉回过期副本写回 ev 时用, 不再把工作中写回去。 */
export function offlineCard(card: MsgCard, ev: Envelope, now: number): MsgCard {
  const f = card.face;
  return turnApply(card, { op: "settle", state: "error", note: TURN_OFFLINE_NOTE }, { title: f?.title ?? "", who: ev.source.id, at: f?.at ?? ev.ts, ...(f?.src ? { src: f.src } : {}), ...(f?.conv ? { conv: f.conv } : {}) }, now);
}

type Rec = { room: string; ev: Envelope; at: number };

const recKey = (room: string, sid: string, dedupeKey: string) => [room, sid, dedupeKey].join(SEP);
const cardOf = (ev: Envelope): MsgCard | null => {
  const c = ev.kind === "event" ? parseMsgCard(ev.data.card) : null;
  return c && typeof c !== "string" ? c : null;
};

/**
 * 过期卡删副本前先把后端里的最新版写回 ev (#28146, 聊天记录不留一截只在 VPS): 首段插过的那一行还是进行中就原地写 (durable, seq 不变, 不删不插);
 * 那一行已落定, 撤回或清群 (库里比它新) 不写; 还没插进 ev 但有正文的 (拆出的 #2, 首段前崩的) 只插一行。写不进返回 false, 副本留着下次醒来再试。
 */
async function writeBack(core: Core, ev: Envelope, card: MsgCard, now: number): Promise<boolean> {
  try {
    // 过期了还写着工作中的 (#2403): 没人会再落定它, 按掉线落定写回 (原地, seq 不变), 不再把 "工作中" 永久写进 ev
    if (card.state === "going") {
      const done = offlineCard(card, ev, now);
      const out = { ...ev, data: { ...ev.data, card: done } } as Envelope;
      if (ev.seq > 0) await core.store.settleInPlace(out);
      else if (done.parts.length && !(await core.store.byDedupe(`${ev.source.id}|${ev.dedupeKey}`))) await core.store.put(out, now, true);
      return true;
    }
    if (ev.seq > 0) await core.store.rewriteGoing(ev);
    else if (card.parts.length && !(await core.store.byDedupe(`${ev.source.id}|${ev.dedupeKey}`))) await core.store.put(ev, now, true);
    return true;
  } catch (e) {
    console.warn("过期回合卡写回 ev 失败, 副本留到下次:", e instanceof Error ? e.message : String(e));
    return false;
  }
}

/** 进行中回合卡的 DO 内存副本 + 插件后端 (主人 VPS); 键与 ev 去重列同形 `<来源 id>|<dedupeKey>`。 */
export class LiveTurns {
  private readonly turns = new Map<string, Live>();
  private readonly reaping = new Set<string>();
  private hydrated = false;
  private failedAt = Number.NEGATIVE_INFINITY;
  private loading: Promise<boolean> | null = null;

  /** 后端可用: 本实例已从后端拉回过 (醒来第一次用时拉), 且最近没写失败; 拉不到返回 false, 调用方交给 core。 */
  ready(core: Core, now = Date.now()): Promise<boolean> {
    if (now - this.failedAt < RETRY_MS) return Promise.resolve(false);
    if (this.hydrated) return Promise.resolve(true);
    this.loading ??= this.hydrate(core, now).finally(() => (this.loading = null));
    return this.loading;
  }

  private async hydrate(core: Core, now: number): Promise<boolean> {
    try {
      const stale: string[] = [];
      for (let since = 0, more = true; more; ) {
        const r = await vpsStore(core, NS_TURNS, { op: "list", seg: "", since, limit: PAGE });
        for (const x of r.records ?? []) {
          since = Math.max(since, x.rev);
          const v = x.value as Rec | null;
          const card = v?.ev ? cardOf(v.ev) : null;
          const k = v?.ev?.dedupeKey ? `${v.ev.source.id}|${v.ev.dedupeKey}` : "";
          if (!v || !card || !k) stale.push(x.key);
          else if (now - v.at > STALE_MS) {
            if (await writeBack(core, v.ev, card, now)) stale.push(x.key);
          } else if (!this.turns.has(k)) this.turns.set(k, { room: v.room, ev: v.ev, card, mine: false, at: v.at });
        }
        more = !!r.more && !!r.records?.length;
      }
      for (const seg of stale) await vpsStore(core, NS_TURNS, { op: "delete", seg }).catch(() => undefined);
      this.hydrated = true;
      return true;
    } catch (e) {
      this.failedAt = now;
      console.warn("回合后端拉取失败, 新回合照写 ev:", e instanceof Error ? e.message : String(e));
      return false;
    }
  }

  /** 一回合在内存里的卡 (key, key#2 ...), 按序。 */
  slots(sid: string, key: string): Live[] {
    const out: Live[] = [];
    for (let i = 1; ; i++) {
      const t = this.turns.get(`${sid}|${i === 1 ? key : `${key}#${i}`}`);
      if (!t) return out;
      out.push(t);
    }
  }

  list(room?: string): LiveTurn[] {
    return [...this.turns.entries()].filter(([, t]) => !room || t.room === room).map(([key, t]) => ({ key, ev: t.ev }));
  }

  /**
   * 回放前收掉没人收尾的卡 (#2403, turn-reap.ts): 按掉线落定 (落定那一步自己删内存与后端副本); 一小时没心跳还开着的那一回合转发行一并关掉,
   * 盯梢行经 unwatch 撤掉 (不再为它醒, 也不会再落定一次); 同一张同时只收一次, 收不了的照旧回放。
   */
  async reap(core: Core, room: string | undefined, now: number, watching: (gateway: string, mid: string) => boolean, unwatch: (gateway: string, mid: string) => void = () => undefined): Promise<void> {
    for (const [key, t] of [...this.turns.entries()]) {
      if ((room && t.room !== room) || this.reaping.has(key)) continue;
      const rows = turnOrphan(core, t, now, watching);
      if (!rows) continue;
      this.reaping.add(key);
      try {
        await reapTurn(core, t);
        for (const r of rows) {
          unwatch(r.gateway, r.mid);
          if (r.turn) unwatch(r.gateway, r.turn);
          await closeOffline(core, r);
        }
      } catch (e) {
        console.warn("没人收尾的回合卡按掉线落定失败:", e instanceof Error ? e.message : String(e));
      } finally {
        this.reaping.delete(key);
      }
    }
  }

  /** 先写后端再记内存; 写不进返回 false (记下失败, 一阵子内新回合交给 core)。 */
  async put(core: Core, list: Live[], now = Date.now()): Promise<boolean> {
    try {
      await vpsStore(core, NS_TURNS, { op: "put", records: list.map((t) => ({ key: recKey(t.room, t.ev.source.id, t.ev.dedupeKey!), value: { room: t.room, ev: t.ev, at: t.at } satisfies Rec })) });
    } catch (e) {
      this.failedAt = now;
      console.warn("回合后端写入失败, 这一回合退回写 ev:", e instanceof Error ? e.message : String(e));
      return false;
    }
    for (const t of list) this.turns.set(`${t.ev.source.id}|${t.ev.dedupeKey}`, t);
    return true;
  }

  /** 回合落定或退回 ev: 内存先删, 后端尽力删 (删不掉的醒来拉回时按过期删)。 */
  async drop(core: Core, list: Live[]): Promise<void> {
    for (const t of list) this.turns.delete(`${t.ev.source.id}|${t.ev.dedupeKey}`);
    for (const t of list) await vpsStore(core, NS_TURNS, { op: "delete", seg: recKey(t.room, t.ev.source.id, t.ev.dedupeKey!) }).catch((e: unknown) => console.warn("回合后端删除失败:", e instanceof Error ? e.message : String(e)));
  }
}

// lost: 醒来从后端拉回的 (不是本实例写的), 落定前同 core 一样按网关会话重建 (#1350 冷唤醒不变)
const slotOf = (t: Live): TurnSlot => ({ key: t.ev.dedupeKey!, ev: t.ev, card: t.card, lost: !t.mine });

/** 临时帧发给这条消息的收件人 (同它的 ev 帧, 只给 v1 连接与 CLI 长连)。 */
function tell(core: Core, ev: Envelope, frame: TurnFrame | TurnGoneFrame): void {
  core.sockets.toEvAudience(ev, frame);
}

// bridges: 盯梢行 (#2403 兜底收口据它判这一回合还有没有人在盯); 没开桥接或测试替身可以不给
type Hub = { turns: LiveTurns; bridges?: WatchStore<BridgeWatch> | null };
type StoreIn = Parameters<NonNullable<GrantAdvices<Hub>["agent.turn.store"]>>[1]["input"];

/** 这一步写完后整回合的卡: 内存里的几张按 key 换成这一步写的, 新拆出的接在后面。 */
function merged(held: Live[], writes: TurnWrite[]): TurnWrite[] {
  const out: TurnWrite[] = held.map((h) => writes.find((w) => w.key === h.ev.dedupeKey) ?? { key: h.ev.dedupeKey!, card: h.card, prev: h.ev });
  return [...out, ...writes.filter((w) => !held.some((h) => h.ev.dedupeKey === w.key))];
}

/** 这张卡这一步要不要插进 ev 定位置: 回合的第一张 (去重键就是回合键), 还不在 ev, 这一步有了正文 (同 core 首段删旧插新换 seq 的那一刻)。 */
const pins = (x: StoreIn, w: TurnWrite, was: Live | undefined): boolean => w.key === x.key && !((was?.ev.seq ?? 0) > 0) && w.card.parts.length > 0;

/**
 * 进行中的一步: 卡的消息此刻的样子存后端与内存, 推临时帧; 后端写不进返回 null。
 * 首段 (#22166 主人定 "首段插 1 行把位置定住"): 第一张刚有正文时插进 ev 一行 (只 INSERT, 不发 DELETE, 同 id), seq 就是 core 首段重插后卡的位置; 之后的段, 动态, 附件只改后端与临时帧, 这一行不动。
 * 拆出的 #2 ... 进行中只在后端, 落定才写。
 */
async function stepLive(core: Core, t: LiveTurns, x: StoreIn, held: Live[], now: number): Promise<number | null> {
  const ref = x.ref === null ? null : await core.store.bySeq(x.ref);
  const list: Live[] = [];
  for (const w of x.writes) {
    const input = await turnInput(core, x.grant, x.room, x.key, w, ref);
    if (!input || input.kind !== "event") continue;
    const was = held.find((h) => h.ev.dedupeKey === w.key);
    const id = was?.ev.id ?? randomId("e_");
    if (pins(x, w, was)) {
      if (!core.rooms.member(x.room, x.grant.uid)) joinOnSend(core, x.room, x.grant.uid);
      // 同 core 首段那一下的写法: 经 pipeline 落库 (ev 帧, @ 钩子, 路由同), 库里没有这条只插
      const saved = await core.pipeline.fromInput(input, { source: x.source }, turnRoute(core, x.room), { fresh: true, id });
      if (saved.seq > 0) {
        list.push({ room: x.room, ev: saved, card: w.card, mine: true, at: now });
        continue;
      }
    }
    const raw = { id, seq: was?.ev.seq ?? 0, ts: was?.ev.ts ?? now, kind: "event", source: x.source, priority: defaultPriority("event", input.data), channel: x.room, dedupeKey: w.key, data: input.data, route: turnRoute(core, x.room), ...(input.topic ? { topic: input.topic } : {}), ...(input.reply ? { reply: input.reply } : {}) } as Envelope;
    // 进行中这段不过 pipeline, 正文 @名字 同落库那一路认 (#1781), 临时帧里两端就只亮名字
    const ev = wantsTextMentions(raw) ? await botTextMentions(core, raw) : raw;
    list.push({ room: x.room, ev, card: w.card, mine: true, at: now });
  }
  if (!list.length) return 0;
  if (!(await t.put(core, list, now))) return null;
  if (!core.rooms.member(x.room, x.grant.uid)) joinOnSend(core, x.room, x.grant.uid);
  tell(core, list[0]!.ev, { t: TURN_FRAME, channel: x.room, turns: list.map((l) => ({ key: `${l.ev.source.id}|${l.ev.dedupeKey}`, ev: l.ev })) });
  core.presence.sent(x.room, x.source.id);
  return list.length;
}

/**
 * 落定: 首段插过的那一行原地写 (同 core 落定, 经 settleInPlace 记 rev, seq 不变);
 * 还不在 ev 的 (没有正文就落定的第一张, 拆出的 #2 ...) 只插一行 (同 id, 同去重键)。再删后端副本并告诉客户端临时卡没了。整回合不发 DELETE。
 */
async function settleLive(core: Core, t: LiveTurns, x: StoreIn, held: Live[], now: number): Promise<number> {
  const ref = x.ref === null ? null : await core.store.bySeq(x.ref);
  if (!core.rooms.member(x.room, x.grant.uid)) joinOnSend(core, x.room, x.grant.uid);
  let n = 0;
  for (const w of merged(held, x.writes)) {
    const input = await turnInput(core, x.grant, x.room, x.key, w, ref);
    if (!input || input.kind !== "event") continue;
    const was = held.find((h) => h.ev.dedupeKey === w.key);
    // 已在 ev (首段插的): 原地落定, 库里已不是进行中 (撤回, 清群) 就丢弃, 同 core; 不在: 只插
    const opt = was && was.ev.seq > 0 ? { settle: true, id: was.ev.id } : { fresh: true, ...(was ? { id: was.ev.id } : {}) };
    const saved = await core.pipeline.fromInput(input, { source: x.source }, turnRoute(core, x.room), opt);
    if (saved.seq > 0) n += 1;
  }
  core.presence.sent(x.room, x.source.id);
  await t.drop(core, held);
  if (held.length) tell(core, held[0]!.ev, { t: TURN_GONE_FRAME, channel: x.room, keys: held.map((h) => `${h.ev.source.id}|${h.ev.dedupeKey}`) });
  return n;
}

/** 云 Agent 插件在回合存储与回放切点上的一层 (#22166)。 */
export const TURN_LIVE_ASPECTS: GrantAdvices<Hub> = {
  // 内存 (醒来先从后端拉回) 里有这一回合就给它, 没有交给 core (ev)
  "agent.turn.load": async (hub, jp, next, ctx) => {
    const x = jp.input;
    await hub.turns.ready(ctx.core());
    const live = hub.turns.slots(x.sid, x.key);
    return live.length ? { cards: live.map(slotOf) } : next();
  },
  "agent.turn.store": async (hub, jp, next, ctx) => {
    const x = jp.input;
    const core = ctx.core();
    const t = hub.turns;
    const held = t.slots(x.source.id, x.key);
    // 卡已在 ev 里 (退回过 core, 或落定后又并进来的回合), 或这一步就是落定却没有进行中的卡: 照 core 写
    if (!held.length && (x.settle || x.writes.some((w) => (w.prev?.seq ?? 0) > 0))) return next();
    const now = Date.now();
    if (x.settle) return { stored: await settleLive(core, t, x, held, now) };
    let pinned = false;
    if (await t.ready(core, now)) {
      const n = await stepLive(core, t, x, held, now);
      if (n !== null) return { stored: n };
      for (const w of x.writes) if (!pinned && w.key === x.key) pinned = !!(await core.store.byDedupe(`${x.source.id}|${w.key}`));
    }
    // 后端不通: 这一回合退回 ev (整回合写进去), 后端里的副本删掉, 告诉客户端临时卡没了; 首段插过的那一行原地写进最新版 (durable, 不删不插), 没插过的照 core 写
    if (!held.length) return next(pinned ? { ...x, durable: true } : x);
    const out = await next({ ...x, writes: merged(held, x.writes), durable: true });
    await t.drop(core, held);
    tell(core, held[0]!.ev, { t: TURN_GONE_FRAME, channel: x.room, keys: held.map((h) => `${h.ev.source.id}|${h.ev.dedupeKey}`) });
    return out;
  },
  // 刷新与连上: 进行中的卡从内存 (醒来先从后端拉回) 补给客户端
  // 回放前先把没人收尾的卡按掉线落定 (#2403): 只在这条已有的入口里看, 不加定时与轮询
  "agent.turn.replay": async (hub, jp, next, ctx) => {
    const base = await next();
    const core = ctx.core();
    const id = (gateway: string, mid: string) => `${gateway}:${mid}`;
    if (await hub.turns.ready(core)) await hub.turns.reap(core, jp.input.room, Date.now(), (gateway, mid) => !!hub.bridges?.list().some((w) => w.id === id(gateway, mid)), (gateway, mid) => void hub.bridges?.remove(id(gateway, mid)));
    return { turns: [...base.turns, ...hub.turns.list(jp.input.room)] };
  },
};
