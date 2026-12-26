import { MAX_CARD_BYTES, MAX_CARD_SEGS, MAX_CARD_TAIL, TAIL_ERROR, TAIL_MORE, TAIL_REPLIED, type MsgCard, type MsgCardSeg, type MsgCardState, type MsgCardTail } from "@hx-aioa/protocol";

// 通知群一个会话一张卡 (#1835, 主人: "通知直接挂在消息尾部别单独发"): 同一 Agent 会话的每次发送续成新段, 已回复 / 出错 / 收到补充写进卡尾 tail;
// 仍是同一个去重键原地覆盖, 新的一次发送不再插一条新消息, 写入不比每次一张卡多
const SEP = "/";
const TAIL_QUOTE = 40;
type ConvOf = { gateway: string; accountId?: string; projectId?: string; agentId: string };

/** 一个会话的去重键: 接入, 账号, 会话, Agent。 */
export const convKey = (r: ConvOf): string => `conv:${[r.gateway, r.accountId ?? "", r.projectId ?? "", r.agentId].join("|")}`;
const runOf = (s: MsgCardSeg): string => s.id.slice(0, s.id.indexOf(SEP));

const TONE_STATE: Record<NonNullable<MsgCardTail["tone"]>, MsgCardState> = { success: "done", danger: "error", info: "going" };

/** 卡里这一次发送的段与状态 (卡尾最后一条它的小字定状态, 没有算进行中); 卡上没有它为 undefined。 */
export function runPart(card: MsgCard | undefined, run: string): { state: MsgCardState; segs: MsgCardSeg[] } | undefined {
  const segs = (card?.segs ?? []).filter((s) => runOf(s) === run);
  if (!segs.length) return undefined;
  const last = (card?.tail ?? []).filter((t) => t.run === run).at(-1);
  return { state: last?.tone ? TONE_STATE[last.tone] : "going", segs };
}

/** 这一次发送的段 (加上发送前缀, 和卡上存的同形), 用来和卡上那份比有没有变。 */
export const runSegs = (card: MsgCard, run: string): MsgCardSeg[] => (card.segs ?? []).map((s) => ({ ...s, id: `${run}${SEP}${s.id}` }));

function tailFor(state: MsgCardState, quote: string, error?: string): Omit<MsgCardTail, "at" | "run"> | null {
  if (state === "done") return { text: `${TAIL_REPLIED} "${quote.slice(0, TAIL_QUOTE)}"`, tone: "success" };
  if (state === "error") return { text: error ? `${TAIL_ERROR}: ${error}` : TAIL_ERROR, tone: "danger" };
  return null;
}

/**
 * 把一次发送 (run 的一轮卡) 并进会话卡: 别的发送的段原样留着, 这一次的换成新的接在后面; 状态变了 (落定, 出错) 卡尾记一条,
 * 前面已有别的发送时新开的一次记 "收到补充"; 段太多或太大从最早的发送丢起。
 */
export function mergeRun(prev: MsgCard | undefined, run: string, card: MsgCard, opt: { quote: string; error?: string; now: number }): MsgCard {
  const others = (prev?.segs ?? []).filter((s) => runOf(s) !== run);
  let segs = [...others, ...runSegs(card, run)];
  let tail = [...(prev?.tail ?? [])];
  const had = runPart(prev, run);
  if (!had && others.length) tail.push({ at: opt.now, text: TAIL_MORE, tone: "info", run });
  const t = tailFor(card.state, opt.quote, opt.error);
  if (t && had?.state !== card.state) tail.push({ ...t, at: opt.now, run });
  tail = tail.slice(-MAX_CARD_TAIL);
  const fit = (): MsgCard => ({ state: card.state, parts: card.parts, segs, ...(tail.length ? { tail } : {}) });
  while (segs.length > 1 && (segs.length > MAX_CARD_SEGS || JSON.stringify(fit()).length > MAX_CARD_BYTES)) {
    const oldest = runOf(segs[0]!);
    const kept = segs.filter((s) => runOf(s) !== oldest);
    segs = kept.length && oldest !== run ? kept : segs.slice(1);
    tail = tail.filter((x) => x.run !== oldest || oldest === run);
  }
  const out = fit();
  return JSON.stringify(out).length > MAX_CARD_BYTES ? { ...out, parts: [] } : out;
}
