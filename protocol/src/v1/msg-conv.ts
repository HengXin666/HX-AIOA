import { CTX_BRIDGE_QUIET_MS, CTX_MENTION_PREFIX } from "./ctx";
import type { MsgCard, MsgCardSeg } from "./chat-ext";
import { runStreams, type RunBurst, type RunDiscussion } from "./run-stream";

// 内联对话 (#861): 卡片按段画成一段对话, 自动折叠只露最新一段; 群流的框 (#904) 见 chatConvs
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

// turn: 这条是桥接回合卡 (带 face, #687); ins: 卡时间线上插过的补充的 seq (#805, note.ins)
// 多条 Agent 消息的折叠 (run-stream) 另用: src 消息来源 (服务端盖的, 没有时按 from 推), hop 接力深度, covers 巡群报告处理掉的 seq,
// going 回合卡还在进行, atMe 正文 @ 了我 (回合卡按已送到的正文算, 协议 cardAtMe), end 最后动静的时间 (回合卡落定或最后一段)
export const CONV_SRCS = ["human", "bridge", "cli", "patrol"] as const;
export type ConvSrc = (typeof CONV_SRCS)[number];
export type ConvMsg = ChainMsg & { seq: number; ts: number; mine: boolean; deleted?: boolean; turn?: boolean; ins?: readonly number[]; src?: ConvSrc; hop?: number; covers?: readonly number[]; going?: boolean; atMe?: boolean; end?: number };
// 群流里的一个框 (#904): root 是框锚 (框里首条的 seq), replies 是框里的消息, 按 seq
export type BridgeThread = { root: number; agent: string; replies: number[] };
type Turn = { agent: string; seqs: number[]; last: number; replied: boolean };

/** 一串回复的键 (开合状态按它记)。 */
export const threadKey = (t: BridgeThread): string => `${t.root}:${t.agent}`;
/** 根下一串的开合行: 一条 @ 了几个 Agent 时前面带它的名字, 分得清是谁的。 */
export const threadFoldLine = (toggle: string, name: string, multi: boolean): string => (multi ? `${name} · ${toggle}` : toggle);

type Sorted = { sorted: ConvMsg[]; get: (seq: number) => ConvMsg | undefined };
const sortedOf = (list: readonly ConvMsg[]): Sorted => {
  const sorted = [...list].filter((m) => !m.deleted).sort((a, b) => a.seq - b.seq);
  const bySeq = new Map(sorted.map((m) => [m.seq, m]));
  return { sorted, get: (seq) => bySeq.get(seq) };
};

/** 认回合: 我 @ 某个 Agent 开一回合, 引用链落在回合里的补充与它的回复并进来 (只认 isAgent 判为 Agent 的发送者)。 */
function turnsOf(list: readonly ConvMsg[], isAgent: (id: string) => boolean): Sorted & { turns: Turn[] } {
  const { sorted, get } = sortedOf(list);
  const turns: Turn[] = [];
  const cur = new Map<string, Turn>();
  const inTurn = (t: Turn, seq: number | undefined) => seq !== undefined && chainSeqs(seq, get).some((s) => t.seqs.includes(s));
  const find = (agent: string, seq: number | undefined) => [...turns].reverse().find((t) => t.agent === agent && inTurn(t, seq));
  const add = (t: Turn, m: ConvMsg) => (t.seqs.push(m.seq), (t.last = m.ts));
  for (const m of sorted) {
    if (isAgent(m.from)) {
      const t = m.replySeq !== undefined ? find(m.from, m.replySeq) : cur.get(m.from);
      if (t && (m.replySeq !== undefined || m.ts - t.last <= CTX_BRIDGE_QUIET_MS)) {
        add(t, m);
        t.replied = true;
        cur.set(m.from, t);
      } else if (m.replySeq !== undefined) cur.delete(m.from);
      continue;
    }
    for (const id of new Set((m.mentions ?? []).filter(isAgent))) {
      const t = find(id, m.replySeq);
      if (t) add(t, m);
      else if (m.mine) {
        turns.push({ agent: id, seqs: [m.seq], last: m.ts, replied: false });
        cur.delete(id);
      }
    }
  }
  return { sorted, get, turns };
}

// 群流顺序 (#904): 主流严格按 seq, 消息不离开自己的时间位置, 折叠只在原地
// roots: 我 @ 桥接 Agent 的那条 -> 各 Agent 回了几条与框的位置 (根留原位, 画 "已回复 N 条", 点了跳到框)
export type RootReply = { agent: string; anchor: number; n: number };
// asks: 回合卡 -> 收进卡顶的那条 (#28146); moved: 补充 -> 收进的那张回合卡 (#29821)
// bursts: CLI 连发块 (锚 -> 块); discussions: 讨论块 (锚 -> 块); handled: 被巡群报告处理掉的 -> 报告 (run-stream)
export type ChatConvs = { threads: Map<number, BridgeThread[]>; hidden: Set<number>; roots: Map<number, RootReply[]>; asks: Map<number, number>; moved: Map<number, number>; bursts: Map<number, RunBurst>; discussions: Map<number, RunDiscussion>; handled: Map<number, number> };
export const rootReplyLine = (name: string, n: number, multi: boolean): string => `${multi ? `${name} ` : ""}已回复 ${n} 条`;

/**
 * 我那条收进回合卡 (#28146): 回合卡引用的那条是人发的, 且只 @ 了这一个 Agent (mentions 去重后只剩它) 时, 不再单独占一行, 画在卡顶;
 * 多 @ 或还 @ 了人照旧留气泡。只是画法, 消息照常在 ev 里, 接口与 CLI 照常读到。返回 卡 -> 那条, 一条只收进最早引用它的那张卡。
 */
export function turnAsks(list: readonly ConvMsg[]): Map<number, number> {
  const { sorted, get } = sortedOf(list);
  const out = new Map<number, number>();
  const taken = new Set<number>();
  for (const c of sorted) {
    if (!c.turn || c.replySeq === undefined || taken.has(c.replySeq)) continue;
    const a = get(c.replySeq);
    const at = [...new Set(a?.mentions ?? [])];
    if (!a || a.turn || isCtx(a.from) || at.length !== 1 || at[0] !== c.from) continue;
    out.set(c.seq, a.seq);
    taken.add(a.seq);
  }
  return out;
}

/**
 * 补充移进回合卡 (#29821, 主人: "用户补充消息直接移入回合卡、不要外面留一份"): 卡时间线上插过的补充 (ins) 只在卡里画, 原位不再留气泡;
 * 卡还没插它 (补充刚发, 服务端还没写卡) 时照常留在原位。返回 补充 -> 卡, 一条只算最早插它的那张卡。
 */
export function turnMoved(list: readonly ConvMsg[]): Map<number, number> {
  const { sorted, get } = sortedOf(list);
  const out = new Map<number, number>();
  for (const c of sorted) {
    if (!c.turn) continue;
    for (const s of c.ins ?? []) {
      const m = get(s);
      if (m && !m.turn && !isCtx(m.from) && !out.has(s)) out.set(s, c.seq);
    }
  }
  return out;
}

/**
 * 切点 ui.chat.message.fold-into-card 的 core (#904 定版, 主人原话见 issue): 按发送者分三档
 * - 桥接云 Agent (isBridge): 一回合的回复收成一个内嵌框, 框锚在首条回复的时间位置 (threads 的键与 root 都是它), 其余回复只在框里画 (hidden); 根留在原位, 补充没插进卡时也留原位
 * - 非桥接 Agent (CLI 直发): 不进框, 每条在自己的时间位置是普通消息 (#1056 #1059: 连发套框会画出框左边的贴边竖线), 同人连发靠消息行自己的头像分组
 * - 人: 不动; 只 @ 一个 Agent 的那条被它的回合卡引用时收进卡顶 (turnAsks, #28146); 补充插进了回合卡的只在卡里画 (turnMoved, #29821, 取代 #904 的 "补充留在原位")
 * - 多条 Agent 消息 (runStreams): 只多给 bursts / discussions / handled, 上面几项照旧不变 (两端画块的那片再按 runHidden 收起块里的消息); me 是我的账号 id
 */
export function chatConvs(list: readonly ConvMsg[], isBridge: (id: string) => boolean, me?: string): ChatConvs {
  const bridged = (id: string) => isCtx(id) && isBridge(id);
  const { get, turns } = turnsOf(list, bridged);
  const threads = new Map<number, BridgeThread[]>();
  const hidden = new Set<number>();
  const roots = new Map<number, RootReply[]>();
  const taken = new Set<number>();
  for (const t of turns.filter((x) => x.replied)) {
    const root = t.seqs[0]!;
    const replies = [...new Set(t.seqs)].filter((s) => s !== root && get(s)?.from === t.agent && !taken.has(s)).sort((a, b) => a - b);
    if (!replies.length) continue;
    const anchor = replies[0]!;
    replies.forEach((s) => (taken.add(s), s !== anchor && hidden.add(s)));
    threads.set(anchor, [...(threads.get(anchor) ?? []), { root: anchor, agent: t.agent, replies }]);
    roots.set(root, [...(roots.get(root) ?? []), { agent: t.agent, anchor, n: replies.length }]);
  }
  const asks = turnAsks(list);
  for (const s of asks.values()) (hidden.add(s), roots.delete(s));
  const moved = turnMoved(list);
  for (const s of moved.keys()) (hidden.add(s), roots.delete(s));
  return { threads, hidden, roots, asks, moved, ...runStreams(list, { isBridge: bridged, ...(me ? { me } : {}) }) };
}

/** 画成讨论块 / CLI 连发块后不在原位单画的: 每块除锚 (首条) 以外的消息。 */
export function runHidden(c: Pick<ChatConvs, "bursts" | "discussions">): Set<number> {
  return new Set([...c.discussions.values(), ...c.bursts.values()].flatMap((b) => b.seqs.slice(1)));
}

/** 画讨论块时的卡顶收 @ (#28146): 卡在讨论块里的不收, 讨论里的人话永远露出; 其余同 asks。 */
export function runAsks(c: Pick<ChatConvs, "asks" | "discussions">): Map<number, number> {
  const inDisc = new Set([...c.discussions.values()].flatMap((d) => d.seqs));
  return new Map([...c.asks].filter(([card]) => !inDisc.has(card)));
}

/** 收进回合卡的那几条 (卡顶的 @ 与插进卡的补充): 不按群流排的列表 (议题页) 也不再单画 (#28146, #29821)。 */
export function convsInCard(c: Pick<ChatConvs, "asks" | "moved">): Set<number> {
  return new Set([...c.asks.values(), ...c.moved.keys()]);
}
