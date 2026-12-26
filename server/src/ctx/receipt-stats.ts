import { CTX_MENTION_PREFIX, PATH_RECEIPT_STATS, QUANT_DAY_MS, RECEIPT_DAY_WIDTH, type Envelope, RECEIPT_SINCE, RECEIPT_STATS_WINDOW_MS, type CtxGrant, quantHourFloor, quantSum, receiptDayBody, receiptPrevOf, receiptQuant, receiptTotals, type ReceiptAgentStats, type ReceiptListener, type ReceiptStats, type ReceiptTurn } from "@hx-aioa/protocol";
import { CODE_FORBIDDEN, GET } from "../constants";
import { type Core, ROOM, type Route, route } from "../core";
import { ApiFail, json } from "../http";
import { roleIn } from "../room-access";
import { EventStore } from "../store";
import { errCtxPermMissing } from "./constants";
import { aop } from "../aop/run";
import { guardedReader } from "./read";
import { RECEIPT_STATES, receiptKey, receiptTo, receiptWanted } from "./receipt";
import { receiptDueOf } from "./receipt-due";
import { TURN_KEY } from "./supplement";
import type { CtxReq } from "./route";
import { dayStartOf, hasQuantDay, putQuantDay, quantDays } from "./quant-day";

// 回执监听观测 (#1209): 读时算, 窗口内落定的转发行 (部分索引 ctx_bridge_settled, 同 #1159 调度统计), 每个落定回合按去重键查回执 (每种状态一次), 在线订阅读 WS 附件; 不建表不加写入
// 收件人落定时挂着派活状态订阅的回合不发回执 (#1522), 不算应回执也不算漏发; 这个判定落定时记进 ctx_rcpt_due (receipt-due.ts), 读时不再查此刻的订阅 (#1736 二期)
// 分母 (#1228): 窗口内落定的回合按回合归并 (网关把几条 @ 并成一回合时它们 turn 相同, 回执只引用回调那条), 再按 receiptTo 与 receiptWanted 判该不该回执 (人起的回合不回执, #1784); 落定早于窗口起点的不算 (起点由调用方取 3 天前与回执上线时刻较晚的)
// 读行 (#1541): 窗口内落定的行常驻内存 (CtxStore.settledLong, 换实例头一次读一遍, 之后跟着写入), 找到的回执按去重键记在内存 (回执落库后不变, 改或撤回经 receiptSaved 换掉);
// 没找到的照旧每次查 (查不到不读行), 所以每次只多读漏发回合的原消息
type Row = { gid: string; seq: number; room: string; at: number; done: number; mid: string; turn: string };
const seen = new WeakMap<object, Map<string, Envelope>>();
const seenOf = (core: Core) => {
  let m = seen.get(core.store);
  if (!m) seen.set(core.store, (m = new Map()));
  return m;
};
async function receiptOf(core: Core, key: string): Promise<Envelope | null> {
  const m = seenOf(core);
  const hit = m.get(key);
  if (hit) return hit;
  const ev = await core.store.byDedupe(key);
  if (ev) m.set(key, ev);
  return ev;
}

/** 回执并进了回合卡 (#1784): 那张卡就是回执。 */
async function foldedOf(core: Core, gid: string, seq: number): Promise<Envelope | null> {
  const ev = await receiptOf(core, `${CTX_MENTION_PREFIX}${gid}|${TURN_KEY}${seq}`);
  return ev?.kind === "event" && ev.data.rcpt?.seq === seq ? ev : null;
}

/** 落库后调用 (#1541): 记着的回执被改或撤回, 换成落库后的版本。 */
export function receiptSaved(core: Core, ev: Envelope): void {
  const key = EventStore.dedupeOf(ev);
  const m = key ? seen.get(core.store) : undefined;
  if (key && m?.has(key)) m.set(key, ev);
}
type Acc = ReceiptAgentStats & { who: Map<string, ReceiptListener> };
// unjudgedRooms: 每群判定记录上线前落定, 没记该不该回执的回合数 (不计入分母), 出口按看得到的群合进 totals.unjudged
type Loaded = ReceiptStats & { prevRooms?: Record<string, number[]>; unjudgedRooms?: Record<string, number> };
// 每日汇总 (#1736): 过完的天 (昨天, 前天) 整天都在窗口里时记下, 该不该回执按落定时记下的判定 (二期), 不往回补; 一天有两天的机会记, 不因某天没人看就断档
const SETTLE_DAYS = [1, 2] as const;

/** 记下昨天与前天里还没记的; 那天不全在窗口里就不记。 */
function recordDay(core: Core, turns: readonly ReceiptTurn[], from: number, now: number): void {
  for (const n of SETTLE_DAYS) {
    const d = dayStartOf(now) - n * QUANT_DAY_MS;
    if (d < from || hasQuantDay(core.ctx.store.sql, "receipt", d)) continue;
    putQuantDay(core.ctx.store.sql, "receipt", d, receiptDayBody(turns, d));
  }
}

/** 上一个 3 天 (按整点): 窗口被回执上线时刻截短, 或涉及的天没记全, 就不给。 */
function prevOf(core: Core, x: { since: number; now: number }): Record<string, number[]> | undefined {
  if (x.now - x.since < RECEIPT_STATS_WINDOW_MS) return undefined;
  const to = quantHourFloor(x.since);
  const from = to - RECEIPT_STATS_WINDOW_MS;
  if (from < RECEIPT_SINCE) return undefined;
  const { days, complete } = quantDays(core.ctx.store.sql, "receipt", from, to);
  if (!complete) return undefined;
  const rooms = new Set(days.flatMap((d) => Object.keys(d.body)));
  return Object.fromEntries([...rooms].map((room) => [room, quantSum(days, from, to, RECEIPT_DAY_WIDTH, (r) => r === room)]));
}
const BRIDGE_KIND = "cloud-user";

// 一回合: 回调落定的那条 (mid 等于 turn) 是回执引用的, 没有就取最后一条
function turnsOf(rows: readonly Row[]): Row[][] {
  const by = new Map<string, Row[]>();
  for (const r of rows) {
    const k = `${r.gid}|${r.turn || r.mid || `#${r.seq}`}`;
    by.set(k, [...(by.get(k) ?? []), r]);
  }
  return [...by.values()].map((t) => t.sort((p, q) => Number(q.mid === (q.turn || q.mid)) - Number(p.mid === (p.turn || p.mid)) || q.seq - p.seq));
}

function nameOf(core: Core, id: string): string {
  if (id.startsWith(CTX_MENTION_PREFIX)) return core.ctx.store.grant(id.slice(CTX_MENTION_PREFIX.length))?.name ?? id;
  const u = core.users.get(id);
  return u ? u.display || u.name : id;
}

// 已收回的令牌 (#1736): 转发行留到 7 天, 它的回合照算进窗口与每日汇总, 名字只剩令牌 id 尾巴
type TurnGrant = Pick<CtxGrant, "id" | "name" | "expires">;
const goneGrant = (gid: string): TurnGrant => ({ id: gid, name: `已收回的令牌 ${gid.slice(-6)}`, expires: Number.POSITIVE_INFINITY });

function accOf(core: Core, by: Map<string, Acc>, g: TurnGrant, room: string): Acc {
  let a = by.get(g.id);
  if (!a) by.set(g.id, (a = { agent: g.id, name: g.name, room, roomName: core.chats.chat(room)?.title || room, turns: 0, receipts: 0, missed: [], savedMs: 0, live: 0, listeners: [], who: new Map() }));
  return a;
}

/** 切点 receipt.stats.read 的 core:receipt-window: 窗口内落定的回合与它们的回执, 加上此刻挂着订阅的连接, 按桥接 Agent 归总。 */
export async function receiptStatsLoad(core: Core, x: { uid: string; since: number; now: number }): Promise<Loaded> {
  const by = new Map<string, Acc>();
  const day: ReceiptTurn[] = [];
  const unjudged: Record<string, number> = {};
  // 内存窗口固定取 3 天前 (与派活没接成的近 3 天同一份), 再按 since 截, 两处交替读不来回重装
  const from = x.now - RECEIPT_STATS_WINDOW_MS;
  for (const t of turnsOf((core.ctx.store.settledLong(from) as Row[]).filter((r) => r.done > x.since))) {
    const r = t[0]!;
    const g: TurnGrant = core.ctx.store.grant(r.gid) ?? goneGrant(r.gid);
    const done = Math.max(...t.map((y) => y.done));
    // 该不该回执按落定时记下的判定 (#1736 二期), 不看此刻的订阅; 判定记录上线前落定的单列不计, 之后落定却没记的 (漏走落定) 按回合本身判
    const due = receiptDueOf(core.ctx.store.sql, t, done, x.now);
    if (due === undefined) {
      unjudged[r.room] = (unjudged[r.room] ?? 0) + 1;
      continue;
    }
    const ev = (await Promise.all(t.flatMap((y) => [...RECEIPT_STATES.map((st) => receiptOf(core, receiptKey(y.gid, y.seq, st))), foldedOf(core, y.gid, y.seq)]))).find((e) => e && !e.deleted);
    const to = ev?.mentions?.[0];
    if (!to && (due === false || (due === null && !receiptWanted(receiptTo(core, g, await core.store.bySeq(r.seq), done))))) continue;
    const a = accOf(core, by, g, r.room);
    a.turns++;
    const savedMs = Math.max(0, done - Math.min(...t.map((y) => y.at)));
    day.push({ room: r.room, done, got: !!to, savedMs });
    if (!to) {
      a.missed.push(r.seq);
      continue;
    }
    a.receipts++;
    a.savedMs += savedMs;
    const l = a.who.get(to) ?? { id: to, name: nameOf(core, to), via: "receipt" as const, receipts: 0 };
    l.receipts++;
    a.who.set(to, l);
  }
  const bridges = core.ctx.store.live(x.now).filter((g) => g.kind === BRIDGE_KIND && !!g.target && g.scope.kind === "room");
  for (const s of await core.ctx.stream.listening()) {
    for (const g of bridges) {
      const room = g.scope.kind === "room" ? g.scope.channel : "";
      if ((s.agents && !s.agents.includes(g.id)) || !(await s.sees(room))) continue;
      const a = accOf(core, by, g, room);
      a.live++;
      const id = `${CTX_MENTION_PREFIX}${s.grant.id}`;
      if (!a.who.has(id)) a.who.set(id, { id, name: s.grant.name, via: "sub", receipts: 0 });
    }
  }
  const agents = [...by.values()].map(({ who, ...a }) => ({ ...a, listeners: [...who.values()].sort((p, q) => q.receipts - p.receipts) }));
  agents.sort((p, q) => q.receipts - p.receipts || q.live - p.live || q.turns - p.turns || p.name.localeCompare(q.name));
  recordDay(core, day, Math.max(from, x.since), x.now);
  const prevRooms = prevOf(core, x);
  return { since: x.since, now: x.now, windowMs: RECEIPT_STATS_WINDOW_MS, agents, unjudgedRooms: unjudged, ...(prevRooms ? { prevRooms } : {}) };
}

/** 先过切点 (插件可改口径或加列), 再按看的人能看哪些群收窄; 窗口起点不早于回执上线时刻。 */
async function statsFor(core: Core, uid: string, sees: (room: string) => boolean, now = Date.now()): Promise<ReceiptStats> {
  const { prevRooms, unjudgedRooms, ...out }: Loaded = await aop.run(core, "receipt.stats.read", { uid, since: Math.max(now - RECEIPT_STATS_WINDOW_MS, RECEIPT_SINCE), now }, (x) => receiptStatsLoad(core, x));
  const agents = out.agents.filter((a) => sees(a.room));
  const unjudged = Object.entries(unjudgedRooms ?? {}).reduce((n, [room, k]) => n + (sees(room) ? k : 0), 0);
  const totals = { ...receiptTotals(agents), ...(unjudged ? { unjudged } : {}) };
  const prev = prevRooms ? receiptPrevOf(Object.entries(prevRooms).filter(([room]) => sees(room)).reduce((t, [, v]) => t.map((n, i) => n + (v[i] ?? 0)), new Array<number>(RECEIPT_DAY_WIDTH).fill(0))) : undefined;
  return { ...out, agents, totals, ...(prev ? { prev } : {}), quant: receiptQuant(totals, prev) };
}

/** GET /api/v1/receipts/stats: 主人看得到的群全给, 普通成员只给自己在的群。 */
export const RECEIPT_STATS_ROUTES: Route[] = [
  route(GET, PATH_RECEIPT_STATS, ROOM, async ({ core, who }) => json(await statsFor(core, who.owner ? core.users.ownerId() : (who.member?.user.id ?? ""), (room) => roleIn(core, who, room) !== null))),
];

/** GET /api/v1/ctx/receipts/stats: 外接令牌 (要 read) 只给它读得到的群。 */
export async function ctxReceiptStats(c: CtxReq): Promise<Response> {
  if (!c.grant.perms.includes("read")) throw new ApiFail(403, CODE_FORBIDDEN, errCtxPermMissing("read"));
  const rd = await guardedReader(c);
  return json(await statsFor(c.core, c.grant.uid, (room) => rd.sees(room)));
}
