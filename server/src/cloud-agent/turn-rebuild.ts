import { ctxSourceId, turnApply, turnCarry, turnFits, type FileRef, type MsgCard, type MsgCardPart, type TurnHead } from "@hx-aioa/protocol";
import type { Core } from "../core";
import { ctxSource } from "../ctx/mention";
import { loadTurn, storeTurn, turnLost, type TurnWrite } from "../ctx/turn-store";
import { TURN_KEY, turnAnchor } from "../ctx/supplement";
import { CtxReader } from "../ctx/view";

// 休眠后重建回合卡 (#1350, 云 Agent 插件自己的盯梢流程里用, #1358 从内核挪来): 进行中的中间版只在内存, DO 休眠就丢; 桥接回合落定前按网关会话 (VPS 上的 BotArk) 把回复重新接上, 落定那一步写进库
const TURN_CARDS_MAX = 20;

export type TurnLost = { from: string; files: Record<string, FileRef> };

/** 这一回合的卡哪张还在进行中却不是本实例落过的: 返回起收回复的那次转发 (同一回合最早一行) 的网关消息 id 与卡上已存好的附件; 不用重建为 null。any (#1367): 盯梢行回收后重建时, 卡没丢也照样给。 */
export async function bridgeLost(core: Core, gateway: string, mid: string, any = false): Promise<TurnLost | null> {
  const store = core.ctx.store;
  const b = store.bridgeByMid(gateway, mid), g = b && store.grant(b.gid);
  if (!b || !g || b.state !== "watching") return null;
  const key = `${TURN_KEY}${await turnAnchor(core, g, b.seq, TURN_KEY)}`;
  const slots = await loadTurn(core, { grant: g, room: b.room, sid: ctxSourceId(g.id), key });
  let gone = false;
  for (const s of slots) {
    gone = s.card.state === "going" && (any || (await turnLost(core, s)));
    if (gone) break;
  }
  if (!gone) return null;
  const turn = b.turn || b.mid;
  const rows = store.openTurns().filter((r) => r.gid === b.gid && r.gateway === gateway && (r.turn || r.mid) === turn && r.mid);
  const files: Record<string, FileRef> = {};
  for (const s of slots) for (const p of s.card.parts) if (p.type === "media") for (const m of p.media) if (m.id && m.file) files[m.id] = m.file;
  return { from: rows[0]?.mid ?? b.mid, files };
}

/** 按源头重建: 每张卡只留补充 (ins, 是人说的, 网关里没有), 回复按顺序一条一步接上, 装不下另起; 中间版照旧只发实时帧。没有可重建的返回 false。 */
// ids (#2350): 每条回复的上游消息 id (同 replies 下标), 卡上 srcs 按它重排, 段号随之定
export async function bridgeRebuild(core: Core, gateway: string, mid: string, replies: MsgCardPart[][], now = Date.now(), ids: string[] = []): Promise<boolean> {
  const store = core.ctx.store;
  const b = store.bridgeByMid(gateway, mid), g = b && store.grant(b.gid);
  if (!b || !g || !replies.length || !new CtxReader(core, g).sees(b.room)) return false;
  const source = await ctxSource(core, g, b.room);
  const key = `${TURN_KEY}${await turnAnchor(core, g, b.seq, TURN_KEY)}`;
  const slots = await loadTurn(core, { grant: g, room: b.room, sid: source.id, key });
  const first = slots[0];
  if (!first || first.card.state !== "going") return false;
  const face = first.card.face;
  const head: TurnHead = { title: face?.title ?? "", who: source.id, at: face?.at ?? now, ...(face?.src ? { src: face.src } : {}) };
  const keep = slots.flatMap((s) => s.card.parts.filter((p) => p.type === "note" && p.ins !== undefined));
  const { srcs: _s, ...base } = first.card;
  const cards: MsgCard[] = [{ ...base, parts: keep }];
  for (const [i, parts] of replies.entries()) {
    const step = { op: "append" as const, parts, ...(ids[i] ? { ids: [ids[i]!] } : {}) };
    const next = turnApply(cards.at(-1)!, step, head, now);
    if (turnFits(next)) cards[cards.length - 1] = next;
    else if (cards.length < TURN_CARDS_MAX) cards.push(turnApply(turnCarry(cards.at(-1)!), step, head, now));
  }
  const writes: TurnWrite[] = cards.map((card, i) => ({ key: i ? `${key}#${i + 1}` : key, card, ...(slots[i] ? { prev: slots[i]!.ev } : {}) }));
  // 重建后用不着的旧卡清空 (删也是写库, 落定时照常定稿)
  for (const s of slots.slice(cards.length)) writes.push({ key: s.key, card: turnApply({ ...s.card, parts: [] }, { op: "live", text: "" }, head, now), prev: s.ev });
  await storeTurn(core, { grant: g, room: b.room, key, source, writes, ref: face?.src ?? null, durable: false, settle: false });
  return true;
}
