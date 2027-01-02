import { CTX_MENTION_PREFIX, ctxMention, type CtxGrant, type HubBlocked, type HubLedger, type HubMsg, type HubSnapshot, type HubThread, type ThreadEntry, type Topic, type TopicTrack } from "@hx-aioa/protocol";
import type { Core } from "../core";
import { threadStore } from "./thread-store";

// Hub 检测的真快照 (#2421 补, 接 L3 #2425 线程, L2 #2423 账本与负责人租约, L4 #2419 本地 blocked{dep}); 只读, 不写库, 对账每轮现取一次
// 交给切点 hub.detect 的 snap, 插件照旧可在那里改; 影子期 (HUB_LIMITS_REPORT 为 null) 命中只进送达簿
/**
 * 一轮最多看多少条没结的线程, 每条读最新多少条消息 (#2604): 线程按议题走部分索引 ctx_thread_live, 只读挂在进行中议题上且没结的,
 * 结了的与不挂议题的 ctx ask 别名 (topic 0) 一行不读; 消息从最新的倒着读 HUB_SNAP_MSGS 条就停。一轮行读上限 ≈ 没结线程数 × (1 + HUB_SNAP_MSGS)。
 * 检测读的 "账本没变" 只看 lastProgressAt 之后的 (sigsOf), 又问一遍与没回的请求看最近几来回, 最新 20 条够用; 之前读的是最早 200 条, 长线程反而看不到最新的。
 */
export const HUB_SNAP_THREADS = 500;
export const HUB_SNAP_MSGS = 20;
/** 线程一方统一成 ctx:<令牌 id>: 线程存的是令牌 id, 议题负责人与升级路由用 ctx: 前缀, 网关 Agent (gw:) 与账号原样; 三份数据的边才能连上。 */
export function partyOf(core: Core, id: string): string {
  if (!id || id.startsWith(CTX_MENTION_PREFIX)) return id;
  return core.ctx.store.grant(id) ? ctxMention(id) : id;
}

/** 议题账本的 sig: 与 topic.progress.mark 判 "真进展" 同一口径 (state, 验收结果, 交付), 只比变没变。 */
export function ledgerSig(t: TopicTrack): string {
  return JSON.stringify([t.state ?? "", (t.acceptance ?? []).map((a) => [a.id, a.passes]), t.delivery ?? []]);
}

/** 议题账本一行: 只有设了租约 (lease > 0) 的负责人才带 owner, 租约 0 是没设, 不算过期。 */
export function ledgerOf(core: Core, t: Topic): HubLedger {
  const o = t.owner;
  return { topic: t.id, room: t.room, sig: ledgerSig(t), ...(o && o.lease > 0 ? { owner: { id: partyOf(core, o.id), lease: o.lease, ...(o.parent ? { parent: partyOf(core, o.parent) } : {}) } } : {}) };
}

const TEXT_KINDS = new Set<ThreadEntry["kind"]>(["question", "answer", "progress", "result"]);

/** 线程消息压成检测读的几个字段: question / answer / progress / result 带正文, request 的最晚回复时间取交接包 reply_by。 */
export function hubMsgOf(core: Core, e: ThreadEntry): HubMsg {
  const text = TEXT_KINDS.has(e.kind) && "text" in e ? e.text : undefined;
  const replyBy = e.kind === "request" ? e.packet.reply_by : undefined;
  return { seq: e.seq, kind: e.kind, from: partyOf(core, e.from), at: e.at, ...(text ? { text } : {}), ...(replyBy !== undefined ? { reply_by: replyBy } : {}) };
}

/**
 * 每条线程按 seq 的账本 sig: 议题账本上次真变是 lastProgressAt, 之后落库的消息都对着现在这份账本 (sig 相同);
 * 之前的不知道当时账本的样子, 不给 sig (乒乓的 "账本没变" 只在有 sig 的连续几条里数, 宁可漏不误报)。没有 lastProgressAt 的议题自 L2 起账本没真变过, 全部同一份。
 */
export function sigsOf(msgs: readonly HubMsg[], topic: Pick<Topic, "lastProgressAt"> & TopicTrack): Record<number, string> {
  const sig = ledgerSig(topic);
  const since = topic.lastProgressAt ?? 0;
  return Object.fromEntries(msgs.filter((m) => m.at >= since).map((m) => [m.seq, sig]));
}

/** blocked{dep} 的 detail 认成一方: ctx:<id>, 令牌 id, 或同一颁发人还在的令牌名 (不分大小写, 可带 @); 都认不出的原样 (只是不会和线程的边连上)。 */
export function depOf(core: Core, live: readonly CtxGrant[], detail: string): string {
  const raw = detail.trim().replace(/^@/, "");
  if (raw.startsWith(CTX_MENTION_PREFIX)) return raw;
  if (core.ctx.store.grant(raw)) return ctxMention(raw);
  const byName = live.find((g) => g.name.trim().toLowerCase() === raw.toLowerCase());
  return byName ? ctxMention(byName.id) : raw;
}

/** 本地 Agent 上报的阻塞依赖 (L4 令牌行 local.blocked, DO 回收后仍在): reason dep 且写了等谁, 没到 until 的才算一条边。 */
export function blockedOf(core: Core, live: readonly CtxGrant[], now: number): HubBlocked[] {
  return live.flatMap((g) => {
    const b = g.local?.blocked;
    if (b?.reason !== "dep" || !b.detail?.trim() || (b.until !== undefined && b.until <= now)) return [];
    const on = depOf(core, live, b.detail);
    return on && on !== ctxMention(g.id) ? [{ who: ctxMention(g.id), on }] : [];
  });
}

/** 没结的线程: 挂在进行中议题上, 议题在这个颁发人的令牌能进的群里 (不挂议题的 ctx ask 别名没有群可升级, 不进); 结了的 (accepted / rejected / closed) 由部分索引挡在外面。 */
function threadsOf(core: Core, topics: ReadonlyMap<number, Topic>): { threads: HubThread[]; sigs: Record<string, Record<number, string>> } {
  const s = threadStore(core.ctx.store.sql);
  const threads: HubThread[] = [];
  const sigs: Record<string, Record<number, string>> = {};
  for (const topic of topics.values()) {
    if (threads.length >= HUB_SNAP_THREADS) break;
    for (const t of s.liveOf(topic.id, HUB_SNAP_THREADS - threads.length)) {
      const msgs = s.tail(t.id, HUB_SNAP_MSGS).map((e) => hubMsgOf(core, e));
      threads.push({ id: t.id, topic: t.topic, room: topic.room, from: partyOf(core, t.from), to: partyOf(core, t.to), round: t.round, msgs });
      const sig = sigsOf(msgs, topic);
      if (Object.keys(sig).length) sigs[t.id] = sig;
    }
  }
  return { threads, sigs };
}

/** hubScan 的快照 (hop 超限另由 hopTake 取): 颁发人令牌所在群的进行中议题出账本, 其上没结的线程, 还在的令牌上报的 blocked{dep}。 */
export function hubSnap(core: Core, uid: string, now: number): Omit<HubSnapshot, "hops"> {
  const live = core.ctx.store.grants(uid).filter((g) => g.expires > now);
  const rooms = new Set(live.flatMap((g) => (g.scope.kind === "room" ? [g.scope.channel] : [])));
  const topics = new Map<number, Topic>();
  for (const room of rooms) for (const t of core.chats.topics.list(room, ["open"])) topics.set(t.id, t);
  const { threads, sigs } = topics.size ? threadsOf(core, topics) : { threads: [], sigs: {} };
  return { threads, ledgers: [...topics.values()].map((t) => ledgerOf(core, t)), blocked: blockedOf(core, live, now), ...(Object.keys(sigs).length ? { sigs } : {}) };
}
