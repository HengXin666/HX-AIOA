import { CTX_BRIDGE_QUIET_MS, CTX_MENTION_PREFIX } from "./ctx";
import type { MsgCard, MsgCardSeg } from "./chat-ext";

// 内联对话 (#861): 卡片按段画成一段对话, 自动折叠只露最新一段; 群里桥接的 @ 是根留在原位, 补充与它的回复挂在根下成一串
export const CARD_FOLD_POINT = "ui.message.card.fold";
export const FOLD_INTO_CARD_POINT = "ui.chat.message.fold-into-card";

/** 卡片的段; 旧卡片没有段返回 null, 照 parts 画。 */
export const msgCardSegs = (card: MsgCard): MsgCardSeg[] | null => (card.segs?.length ? card.segs : null);

export type ConvFold = { from: number; hidden: number; toggle?: string };
/** 切点 ui.message.card.fold 的 core: n 段, 收起时只露最后一段, 按钮写 "展开前面 N 条"; 展开露全部, 按钮写 "收起"; 只有一段不给按钮。 */
export function convFold(n: number, open: boolean): ConvFold {
  if (n <= 1) return { from: 0, hidden: 0 };
  return open ? { from: 0, hidden: 0, toggle: "收起" } : { from: n - 1, hidden: n - 1, toggle: `展开前面 ${n - 1} 条` };
}

// from: 发送者 id (外接 Agent 是 ctx:<令牌>); replySeq: 引用的那条
export type ChainMsg = { from: string; mentions?: readonly string[]; replySeq?: number };
export const QUOTE_CHAIN_MAX = 20;
const isCtx = (id: string) => id.startsWith(CTX_MENTION_PREFIX);

/** 从 seq 起沿引用链往上走 (含 seq 自己), 最多 max 层, 成环或断了就停。 */
export function chainSeqs(seq: number, get: (seq: number) => ChainMsg | undefined, max = QUOTE_CHAIN_MAX): number[] {
  const out: number[] = [];
  for (let cur: number | undefined = seq; cur !== undefined && out.length < max && !out.includes(cur); ) {
    const m = get(cur);
    if (!m) break;
    out.push(cur);
    cur = m.replySeq;
  }
  return out;
}

/** 引用即补充 (#861): 引用 seq 这条时该 @ 的外接 Agent: 沿引用链找第一条是它发的或 @ 了它的; 都没有为 null。 */
export function chainAgent(seq: number, get: (seq: number) => ChainMsg | undefined, max = QUOTE_CHAIN_MAX): string | null {
  for (const s of chainSeqs(seq, get, max)) {
    const m = get(s)!;
    if (isCtx(m.from)) return m.from;
    const at = m.mentions?.find(isCtx);
    if (at) return at;
  }
  return null;
}

export type ConvMsg = ChainMsg & { seq: number; ts: number; mine: boolean; deleted?: boolean };
// 根下的一串: root 是我 @ 它的那条 (留在原位), replies 是补充与它的回复, 按 seq
export type BridgeThread = { root: number; agent: string; replies: number[] };
export type BridgeConvs = { threads: Map<number, BridgeThread[]>; hidden: Set<number> };
type Turn = { agent: string; seqs: number[]; last: number; replied: boolean };

/** 一串回复的键 (开合状态按它记)。 */
export const threadKey = (t: BridgeThread): string => `${t.root}:${t.agent}`;
/** 根下一串的开合行: 一条 @ 了几个 Agent 时前面带它的名字, 分得清是谁的。 */
export const threadFoldLine = (toggle: string, name: string, multi: boolean): string => (multi ? `${name} · ${toggle}` : toggle);

/**
 * 切点 ui.chat.message.fold-into-card 的 core (同 Slack / 飞书的线程): 我 @ 桥接 Agent 的那条是根, 留在原位; 引用链落在这一回合里并 @ 它的补充 (谁发的都算)
 * 与它这一回合的回复 (引用回合里某条的, 与之后不引用别的消息的后续) 挂在根下面成一串 (threads: 根 -> 各 Agent 的一串, 按 @ 的先后), 不在各自的时间位置再显示 (hidden);
 * 一条 @ 了几个 Agent 时根只出现一次, 每个 Agent 各挂一串; 一条消息只进最先认领它的那串, 别的回合的根不进任何一串;
 * 它还没回时照常显示; 我再 @ 它 (不是补充) 开新回合, 隔 30 分钟没动静的后续不再并入。
 */
export function bridgeConvs(list: readonly ConvMsg[]): BridgeConvs {
  const sorted = [...list].filter((m) => !m.deleted).sort((a, b) => a.seq - b.seq);
  const bySeq = new Map(sorted.map((m) => [m.seq, m]));
  const get = (seq: number) => bySeq.get(seq);
  const turns: Turn[] = [];
  const cur = new Map<string, Turn>();
  const inTurn = (t: Turn, seq: number | undefined) => seq !== undefined && chainSeqs(seq, get).some((s) => t.seqs.includes(s));
  const find = (agent: string, seq: number | undefined) => [...turns].reverse().find((t) => t.agent === agent && inTurn(t, seq));
  const add = (t: Turn, m: ConvMsg) => (t.seqs.push(m.seq), (t.last = m.ts));
  for (const m of sorted) {
    if (isCtx(m.from)) {
      const t = m.replySeq !== undefined ? find(m.from, m.replySeq) : cur.get(m.from);
      if (t && (m.replySeq !== undefined || m.ts - t.last <= CTX_BRIDGE_QUIET_MS)) {
        add(t, m);
        t.replied = true;
        cur.set(m.from, t);
      } else if (m.replySeq !== undefined) cur.delete(m.from);
      continue;
    }
    for (const id of new Set((m.mentions ?? []).filter(isCtx))) {
      const t = find(id, m.replySeq);
      if (t) add(t, m);
      else if (m.mine) {
        turns.push({ agent: id, seqs: [m.seq], last: m.ts, replied: false });
        cur.delete(id);
      }
    }
  }
  const replied = turns.filter((t) => t.replied);
  const roots = new Set(replied.map((t) => t.seqs[0]!));
  const threads = new Map<number, BridgeThread[]>();
  const hidden = new Set<number>();
  for (const t of replied) {
    const root = t.seqs[0]!;
    const replies = [...new Set(t.seqs)].filter((s) => !roots.has(s) && !hidden.has(s)).sort((a, b) => a - b);
    if (!replies.length) continue;
    for (const s of replies) hidden.add(s);
    threads.set(root, [...(threads.get(root) ?? []), { root, agent: t.agent, replies }]);
  }
  return { threads, hidden };
}
