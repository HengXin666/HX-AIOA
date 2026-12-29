// 回合状态给下游 Agent 看 (#2350 P3): 回合卡与点到的桥接 Agent 此刻的回合状态, 都只经协议 ctxTurnOf (turnStateOf) 判
import { CTX_MENTION_PREFIX, CTX_SOURCE_TYPE, ctxSourceId, type CtxGrant, ctxTurnFacts, ctxTurnOf, type TurnRow, type AgentPending, type CtxMsgTurn, type CtxTurnPeer, type Envelope, type MsgCard } from "@hx-aioa/protocol";
import type { Core } from "../core";
import type { Bridge } from "./store";
import { TURN_KEY } from "./supplement";
import { loadTurn } from "./turn-store";

// 段不算这几类: 补充与步骤是时间线上的事, 不是上游回的一段
const NOT_SEG = new Set(["note", "steps"]);

/** 这张卡是哪把令牌哪一回合的回合卡: 来源是外接令牌, 去重键 bridge:<起回合 seq> (同回合多张带 #2); 不是给 null。 */
export function cardBridge(ev: Envelope): { gid: string; seq: number; card: MsgCard } | null {
  const card = ev.kind === "event" ? ev.data.card : undefined;
  const key = ev.dedupeKey ?? "", seq = key.startsWith(TURN_KEY) ? Number.parseInt(key.slice(TURN_KEY.length), 10) : NaN; // 运行时取 TURN_KEY: supplement 与本文件经 view 成环
  return card?.face && seq > 0 && ev.source.type === CTX_SOURCE_TYPE && ev.source.id.startsWith(CTX_MENTION_PREFIX) ? { gid: ev.source.id.slice(CTX_MENTION_PREFIX.length), seq, card } : null;
}

/** 卡上已到几段: 有段号 (srcs, 一回合各张接着记) 读段号; 老卡按上游每回一次 (同一次追加的各部件时间相同) 算一段, 补充与步骤不算。 */
export function cardSegs(card: MsgCard): number {
  if (card.srcs?.length) return card.srcs.length;
  return new Set(card.parts.filter((p) => !NOT_SEG.has(p.type)).map((p, i) => p.at ?? -i - 1)).size;
}

const rowOf = (b: Bridge): TurnRow => ({ state: b.state, at: b.at, done: b.done, reason: b.reason });

/** 落定的卡不读转发行: 卡与转发行由同一次落定写, 按卡合成那一行再判 (不多一次行读, #767)。 */
const settledRow = (ev: Envelope, card: MsgCard): TurnRow => ({ state: card.state === "error" ? "failed" : "replied", at: card.face?.at ?? ev.ts, done: card.face?.end ?? ev.ts, reason: "" });

/** 回合卡此刻的回合状态: 进行中的按转发行 (多在内存), 落定的按卡; 不是回合卡或没有转发行给 undefined。 */
export function cardTurn(core: Core, ev: Envelope, now = Date.now()): CtxMsgTurn | undefined {
  const c = cardBridge(ev);
  if (!c) return undefined;
  const f = c.card.face, beat = Math.max(f?.upd ?? 0, f?.liveAt ?? 0); // 卡上新段与上游动态的时间都是服务端盖的, 算心跳
  const facts = { seg: cardSegs(c.card), ...(beat ? { beat } : {}) };
  if (c.card.state !== "going") return ctxTurnOf(settledRow(ev, c.card), facts, now);
  const b = core.ctx.store.bridgeOf(c.gid, c.seq), mem = b ? core.ctx.store.bm.factsOf(b) : {}; // 盯梢记的段号, 心跳与问网关的结论 (#2350 g5)
  return b ? ctxTurnOf(rowOf(b), { ...mem, seg: Math.max(facts.seg, mem.seg ?? 0), ...(Math.max(beat, mem.beat ?? 0) ? { beat: Math.max(beat, mem.beat ?? 0) } : {}) }, now) : undefined;
}

/** 这条 @ (seq) 里除 self 外点到的桥接 Agent 此刻的回合状态: 各自在这条之前的最近一回合 (这条自己也转给它时不算这条); 没有回合的不列。 */
export async function turnPeers(core: Core, at: { seq: number; room: string; mentions?: readonly string[] }, self: string | null, now = Date.now()): Promise<CtxTurnPeer[]> {
  const mentions = at.mentions;
  const gids = [...new Set((mentions ?? []).filter((m) => m.startsWith(CTX_MENTION_PREFIX)).map((m) => m.slice(CTX_MENTION_PREFIX.length)))].filter((id) => id !== self && !!core.ctx.store.grant(id)?.target);
  if (!gids.length) return [];
  const last = core.ctx.store.bridgeLatestMany(gids);
  const out: CtxTurnPeer[] = [];
  for (const id of gids) {
    const l = last.get(id), b = l && l.seq >= at.seq ? core.ctx.store.bridgeBefore(id, at.room, at.seq) : l, g = core.ctx.store.grant(id);
    if (!b || !g) continue;
    const open = b.state === "forwarded" || b.state === "watching", mem = open ? core.ctx.store.bm.factsOf(b) : {}; // 落定的只画落定时刻, 不读卡数段; 内存记着段号就不读卡
    const card = open && !mem.seg ? await core.store.byDedupe(`${ctxSourceId(id)}|${TURN_KEY}${b.seq}`) : null;
    const c = card && !card.deleted ? cardBridge(card) : null;
    out.push({ name: g.name, turn: ctxTurnOf(rowOf(b), { ...mem, seg: mem.seg ?? (c ? cardSegs(c.card) : 0) }, now) });
  }
  return out;
}

/** 转发正文末尾的事实行 (#2350 P3): 这条 @ 还点到的别的桥接 Agent 各一行; 没有给空数组。 */
export async function turnPeerLines(core: Core, at: { seq: number; room: string; mentions?: readonly string[] }, self: string, now = Date.now()): Promise<string[]> {
  const text = ctxTurnFacts(await turnPeers(core, at, self, now), now);
  return text ? [text] : [];
}

/** 触发包的 peers (#2350 P3): 触发里还点到的别的桥接 Agent。 */
export const packetPeers = async (core: Core, ev: Envelope, self: string): Promise<{ peers?: CtxTurnPeer[] }> => {
  const peers = await turnPeers(core, { seq: ev.seq, room: ev.channel ?? "", ...(ev.mentions ? { mentions: ev.mentions } : {}) }, self);
  return peers.length ? { peers } : {};
};

/** 一回合上游共回了几段 (回执用, #2350): 这一回合的各张卡相加。 */
export async function turnSegs(core: Core, g: CtxGrant, b: { seq: number; room: string }): Promise<number> {
  const slots = await loadTurn(core, { grant: g, room: b.room, sid: ctxSourceId(g.id), key: `${TURN_KEY}${b.seq}` });
  const live = slots.filter((s) => !s.ev.deleted), last = live.at(-1)?.card;
  return last?.srcs?.length ? last.srcs.length : live.reduce((n, s) => n + cardSegs(s.card), 0); // 有段号读最后一张的 (各张接着记, 不能相加)
}

/** next 的待处理消息带回合状态 (#2350): 与 ctx read 同一字段。 */
export const withTurn = (core: Core, ev: AgentPending, now: number): AgentPending => {
  const turn = cardTurn(core, ev, now);
  return turn ? { ...ev, turn } : ev;
};
