import { API_V1 } from "./constants";
import type { Envelope } from "./event";

// 进行中的回合卡 (#22166): 回合存储切点 agent.turn.store 的插件实现 (云 Agent 插件, 存主人 VPS 上的插件后端) 把还没落定的卡放在插件后端与 DO 内存, 不进 ev;
// 实时只走临时帧 turn / turn_gone (不落库, 不按游标补拉), 刷新与连上时整份补。主人定 (2026-12-26): 首段那一刻插 ev 一行把位置定住 (同 id 同去重键), 之后的段只改插件后端与临时帧,
// 落定原地写那一行 (记 rev); 客户端把临时卡盖在同 key (或同 id) 的那条消息上 (原地画, 不挪位置), 还没有那条 (首段之前) 时画在最后。
// 纯 CF 部署 (core:) 进行中的卡本来就是 ev 消息, 不发这两种帧, GET .../turns 回空。

/** 一张进行中的卡: key 与 ev 的去重列同形 (`<来源 id>|<dedupeKey>`, dedupeKey 是 `bridge:<起回合那条的 seq>` 或拆出的 `#2` `#3`); ev 是这张卡此刻的样子, seq 在首段插进 ev 之前为 0, 之后是那一行的 seq。 */
export type LiveTurn = { key: string; ev: Envelope };
/** 服务端 → 客户端: 这些卡新出现或改了 (同 key 整张替换); full 为真时是这个群此刻进行中的全部卡 (连上与刷新时), 客户端先清掉本群旧的临时卡。 */
export type TurnFrame = { t: "turn"; channel: string; turns: LiveTurn[]; full?: boolean };
/** 服务端 → 客户端: 这些卡不再进行中 (落定成原生消息, 或退回 ev), 删掉临时卡; 落定那条的 ev 帧在它之前已发出。 */
export type TurnGoneFrame = { t: "turn_gone"; channel: string; keys: string[] };
/** 刷新时补回 "正在…" 卡: GET 一个群进行中的卡 (切点 agent.turn.replay); core: 总是空。 */
export const PATH_CHAT_TURNS = `${API_V1}/chats/{channel}/turns`;
export type ChatTurns = { turns: LiveTurn[] };
export const TURN_FRAME = "turn";
export const TURN_GONE_FRAME = "turn_gone";

/** 与 ev 去重列同形的 key: 有 dedupeKey 时 `<source.id>|<dedupeKey>`, 没有为 null。 */
export const liveTurnKeyOf = (ev: Pick<Envelope, "source" | "dedupeKey">): string | null => (ev.dedupeKey ? `${ev.source.id}|${ev.dedupeKey}` : null);

/** 读帧: 认得的返回帧, 认不得返回 null (老客户端忽略)。 */
export function parseTurnFrame(f: Record<string, unknown>): TurnFrame | TurnGoneFrame | null {
  if (typeof f.channel !== "string" || !f.channel) return null;
  if (f.t === TURN_GONE_FRAME) return Array.isArray(f.keys) ? { t: TURN_GONE_FRAME, channel: f.channel, keys: f.keys.filter((k): k is string => typeof k === "string") } : null;
  if (f.t !== TURN_FRAME || !Array.isArray(f.turns)) return null;
  const turns = f.turns.filter((x): x is LiveTurn => !!x && typeof x === "object" && typeof (x as LiveTurn).key === "string" && !!(x as LiveTurn).ev && typeof (x as LiveTurn).ev === "object");
  return { t: TURN_FRAME, channel: f.channel, turns, ...(f.full === true ? { full: true } : {}) };
}

/** 一个群的临时卡收一帧: full 整份替换, 否则同 key 替换; gone 删掉。返回新表 (不改入参)。 */
export function liveTurnsApply(cur: readonly LiveTurn[], f: TurnFrame | TurnGoneFrame): LiveTurn[] {
  if (f.t === TURN_GONE_FRAME) return cur.filter((t) => !f.keys.includes(t.key));
  const base = f.full ? [] : cur.filter((t) => !f.turns.some((x) => x.key === t.key));
  return [...base, ...f.turns];
}

/** 已加载的这条消息 (同 key 或同 id 的原生消息) 盖不盖临时卡: 撤回, 已落定 (原地落定带 rev, 或卡不在进行中) 时消息为准。 */
const evWins = (ev: Pick<Envelope, "kind" | "deleted" | "rev"> & { data?: unknown }): boolean => {
  if (ev.deleted || (ev.rev ?? 0) > 0 || ev.kind !== "event") return true;
  const card = (ev.data as { card?: { state?: unknown } } | undefined)?.card;
  return !card || card.state !== "going";
};

type Loaded = Pick<Envelope, "id" | "seq" | "source" | "dedupeKey" | "kind" | "deleted" | "rev"> & { data?: unknown };

/**
 * 客户端合并: over 是盖在已加载消息上的 (键是那条消息的 id, 值是临时卡此刻的样子, seq 用那条的), 原地画, 位置不变;
 * tail 是还没有那条消息的 (首段之前的开张卡, 拆出还没落定的 #2), 按开张时间排, 画在最后。那条消息已落定或撤回时以消息为准, 临时卡不画。
 */
export function liveTurnsMerge(turns: readonly LiveTurn[], loaded: readonly Loaded[]): { over: Map<string, Envelope>; tail: LiveTurn[] } {
  const byKey = new Map<string, Loaded>();
  const byId = new Map<string, Loaded>();
  for (const ev of loaded) {
    byId.set(ev.id, ev);
    const k = liveTurnKeyOf(ev);
    if (k) byKey.set(k, ev);
  }
  const over = new Map<string, Envelope>();
  const tail: LiveTurn[] = [];
  for (const t of turns) {
    const row = byKey.get(t.key) ?? byId.get(t.ev.id);
    if (!row) tail.push(t);
    else if (!evWins(row)) over.set(row.id, { ...t.ev, id: row.id, seq: row.seq } as Envelope);
  }
  tail.sort((a, b) => a.ev.ts - b.ev.ts || (a.key < b.key ? -1 : 1));
  return { over, tail };
}
