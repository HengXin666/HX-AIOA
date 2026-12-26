import { CTX_MENTION_PREFIX, PATH_RECEIPT_STATS, type Envelope, RECEIPT_SINCE, RECEIPT_STATS_WINDOW_MS, type CtxGrant, type ReceiptAgentStats, type ReceiptListener, type ReceiptStats } from "@hx-aioa/protocol";
import { CODE_FORBIDDEN, GET } from "../constants";
import { type Core, ROOM, type Route, route } from "../core";
import { ApiFail, json } from "../http";
import { roleIn } from "../room-access";
import { EventStore } from "../store";
import { errCtxPermMissing } from "./constants";
import { aop } from "../aop/run";
import { guardedReader } from "./read";
import { RECEIPT_STATES, receiptKey, receiptTo, receiptWanted, subscribed } from "./receipt";
import { TURN_KEY } from "./supplement";
import type { CtxReq } from "./route";

// 回执监听观测 (#1209): 读时算, 窗口内落定的转发行 (部分索引 ctx_bridge_settled, 同 #1159 调度统计), 每个落定回合按去重键查回执 (每种状态一次), 在线订阅读 WS 附件; 不建表不加写入
// 收件人此刻挂着派活状态订阅的回合不发回执 (#1522), 不算应回执也不算漏发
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

function accOf(core: Core, by: Map<string, Acc>, g: CtxGrant, room: string): Acc {
  let a = by.get(g.id);
  if (!a) by.set(g.id, (a = { agent: g.id, name: g.name, room, roomName: core.chats.chat(room)?.title || room, turns: 0, receipts: 0, missed: [], savedMs: 0, live: 0, listeners: [], who: new Map() }));
  return a;
}

/** 切点 receipt.stats.read 的 core:receipt-window: 窗口内落定的回合与它们的回执, 加上此刻挂着订阅的连接, 按桥接 Agent 归总。 */
export async function receiptStatsLoad(core: Core, x: { uid: string; since: number; now: number }): Promise<ReceiptStats> {
  const by = new Map<string, Acc>();
  for (const t of turnsOf(core.ctx.store.settledLong(x.since) as Row[])) {
    const r = t[0]!;
    const g = core.ctx.store.grant(r.gid);
    if (!g) continue;
    const done = Math.max(...t.map((y) => y.done));
    const ev = (await Promise.all(t.flatMap((y) => [...RECEIPT_STATES.map((st) => receiptOf(core, receiptKey(y.gid, y.seq, st))), foldedOf(core, y.gid, y.seq)]))).find((e) => e && !e.deleted);
    const to = ev?.mentions?.[0];
    const from = to ? null : receiptTo(core, g, await core.store.bySeq(r.seq), done);
    if (!to && (!receiptWanted(from) || (await subscribed(core, from, g.id, r.room)))) continue;
    const a = accOf(core, by, g, r.room);
    a.turns++;
    if (!to) {
      a.missed.push(r.seq);
      continue;
    }
    a.receipts++;
    a.savedMs += Math.max(0, done - Math.min(...t.map((y) => y.at)));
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
  return { since: x.since, now: x.now, windowMs: RECEIPT_STATS_WINDOW_MS, agents };
}

/** 先过切点 (插件可改口径或加列), 再按看的人能看哪些群收窄; 窗口起点不早于回执上线时刻。 */
async function statsFor(core: Core, uid: string, sees: (room: string) => boolean, now = Date.now()): Promise<ReceiptStats> {
  const out = await aop.run(core, "receipt.stats.read", { uid, since: Math.max(now - RECEIPT_STATS_WINDOW_MS, RECEIPT_SINCE), now }, (x) => receiptStatsLoad(core, x));
  return { ...out, agents: out.agents.filter((a) => sees(a.room)) };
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
