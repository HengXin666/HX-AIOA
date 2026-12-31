import { CARD_FOLD_POINT, FOLD_INTO_CARD_POINT, POINT_THREAD_MULTI, cardAtMe, chatConvs, rootReplyLine, runAsks, runHidden, threadBlock, threadBlockKey, type BridgeThread, type ChatConvs, type CtxChatBot, type MsgCard, type RootReply } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { currentUser } from "../../core/auth";
import type { Message } from "../../core/chats";
import { KitChevron } from "../kit";

const REVEAL = "aioa:reveal-msg";
const FLASH_MS = 1600;
const FIND_FRAMES = 8;

const BRIDGE_MODE = "bridge";
// 回合卡 (#687): 卡上带 face
type TurnCardLike = Partial<Pick<MsgCard, "state" | "parts" | "face">>;
const cardOf = (m: Message): TurnCardLike | undefined => (m.kind === "event" ? (m.data?.card as TurnCardLike | undefined) : undefined);
export const DISC_KEY = (anchor: number): string => `disc${anchor}`;
// 讨论块 (协议 runStreams) 要的: 接力深度, 回合卡进行中, 正文 @ 了我 (按显示名, 协议 cardAtMe), 最后动静, 巡群报告处理掉的 seq
function runFields(m: Message, meName: string | undefined) {
  const c = cardOf(m);
  const raw = m.kind === "event" ? (m.data as { covers?: unknown }).covers : undefined;
  const covers = Array.isArray(raw) ? raw.filter((x): x is number => typeof x === "number") : undefined;
  const face = c?.face;
  return {
    ...(m.hop !== undefined ? { hop: m.hop } : {}),
    ...(covers ? { covers } : {}),
    ...(face ? { going: c.state === "going", atMe: !!meName && cardAtMe({ parts: c.parts ?? [] }, meName), end: face.end ?? face.upd ?? face.at } : {}),
  };
}
const isTurn = (m: Message): boolean => Boolean(cardOf(m)?.face);
// 卡时间线上插过的补充 (#805 note.ins): 协议 turnMoved 据此把补充只画在卡里 (#29821)
const insOf = (m: Message): number[] => (isTurn(m) ? (cardOf(m)?.parts ?? []).flatMap((p) => (p.type === "note" && typeof p.ins === "number" ? [p.ins] : [])) : []);
/** 本群已加载消息的群流框 (#904, 协议 chatConvs): 桥接与否看服务端盖在消息来源上的 mode, 旧消息再看在读名单的 mode; 都没有按非桥接。 */
export function threadConvs(items: readonly Message[], me: string | undefined, bots?: readonly CtxChatBot[], meName?: string): ChatConvs {
  const bridged = new Set([...(bots ?? []).filter((b) => b.mode === BRIDGE_MODE).map((b) => b.id), ...items.filter((m) => m.source.mode === BRIDGE_MODE).map((m) => m.source.id)]);
  return chatConvs(
    items.map((m) => ({ seq: m.seq, ts: m.ts, mine: Boolean(me && m.by === me), from: m.source.id, ...(m.mentions ? { mentions: m.mentions } : {}), ...(m.reply ? { replySeq: m.reply.seq } : {}), ...(m.deleted ? { deleted: true } : {}), ...(isTurn(m) ? { turn: true, ins: insOf(m) } : {}), ...runFields(m, meName) })),
    (id) => bridged.has(id),
    me,
  );
}

/**
 * 讨论块 (切点 ui.chat.message.fold-into-card 的扩展, 协议 runStreams) 盖过同一批消息的桥接框 (#904): 讨论里的消息只在讨论块里画, 碰到讨论的框与它的 "已回复 N 条" 不画,
 * 框里不在讨论里的回复回到原位; 块里除锚以外不在原位画, 块里的回合卡不收卡顶 (协议 runHidden / runAsks); CLI 连发还不画块, 不收。
 */
export function withDiscussions(c: ChatConvs): ChatConvs {
  if (!c.discussions.size) return c;
  const inDisc = new Set([...c.discussions.values()].flatMap((d) => d.seqs));
  const threads = new Map<number, BridgeThread[]>();
  const freed = new Set<number>();
  for (const [k, list] of c.threads) {
    const keep = list.filter((t) => !t.replies.some((s) => inDisc.has(s)));
    list.filter((t) => !keep.includes(t)).forEach((t) => t.replies.forEach((s) => freed.add(s)));
    if (keep.length) threads.set(k, keep);
  }
  const anchors = new Set([...threads.values()].flat().map((t) => t.root));
  const roots = new Map([...c.roots].map(([k, rs]) => [k, rs.filter((r) => anchors.has(r.anchor))] as const).filter(([, rs]) => rs.length));
  const asks = runAsks(c);
  const kept = new Set([...asks.values(), ...c.moved.keys()]);
  const back = new Set([...[...c.asks].filter(([card]) => inDisc.has(card)).map(([, s]) => s), ...[...freed].filter((s) => !kept.has(s))]);
  const hidden = new Set([...[...c.hidden].filter((s) => !back.has(s)), ...runHidden({ bursts: new Map(), discussions: c.discussions })]);
  return { ...c, threads, roots, asks, hidden };
}

function flash(el: HTMLElement): void {
  el.scrollIntoView({ block: "center" });
  el.setAttribute("data-flash", "");
  setTimeout(() => el.removeAttribute("data-flash"), FLASH_MS);
}

/**
 * 跳到群里某条并亮一下 (#861, 点引用, 收藏, 搜索, @ 我的通知): 它收在某串回复里没露出来时先展开那串, 列表重排后再滚过去;
 * 不在已加载的记录里返回 false。
 */
export function goToMsg(seq: number): boolean {
  const now = document.getElementById(`m-${seq}`);
  if (now) return (flash(now), true);
  if (window.dispatchEvent(new CustomEvent(REVEAL, { detail: seq, cancelable: true }))) return false;
  let left = FIND_FRAMES;
  const find = () => {
    const el = document.getElementById(`m-${seq}`);
    if (el) flash(el);
    else if (--left > 0) requestAnimationFrame(find);
  };
  requestAnimationFrame(find);
  return true;
}

/** 群流的桥接线程与各串的开合 (本机状态, 不落库); 跳转目标收在某串里时 (goToMsg) 展开那串。 */
export function useBridge(items: readonly Message[] | undefined, me: string | undefined, bots?: readonly CtxChatBot[]) {
  const meName = currentUser()?.display;
  const b = useMemo(() => withDiscussions(threadConvs(items ?? [], me, bots, meName)), [items, me, bots, meName]);
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => {
    const on = (e: Event) => {
      const seq = (e as CustomEvent<number>).detail;
      // 收进回合卡卡顶的那条 (#28146): 跳到那张卡
      const card = [...b.asks].find(([, a]) => a === seq)?.[0];
      const el = card === undefined ? null : document.getElementById(`m-${card}`);
      if (el) return (e.preventDefault(), flash(el));
      // 收在讨论块里的 (含收起的往来): 展开那块
      const d = [...b.discussions.values()].find((x) => x.seqs.includes(seq));
      const t = [...b.threads.values()].flat().find((x) => x.replies.includes(seq));
      if (!t && !d) return;
      e.preventDefault();
      setOpen((o) => new Set([...o, d ? DISC_KEY(d.seqs[0]!) : threadBlockKey(t!.root)]));
    };
    window.addEventListener(REVEAL, on);
    return () => window.removeEventListener(REVEAL, on);
  }, [b]);
  const toggle = (key: string) => setOpen((o) => (o.has(key) ? new Set([...o].filter((k) => k !== key)) : new Set([...o, key])));
  return { ...b, open, toggle };
}

/**
 * 切点 ui.chat.message.fold-into-card 的界面 (#904, core 是协议 chatConvs): 一个框画在框锚 (首条) 的位置, 框里是桥接 Agent 一回合的回复 (非桥接不进框, #1059); 每条都是普通消息 (draw, 附件, 菜单, 跳转同群流)。
 * 一个根下的回复画成一块 (切点 ui.chat.thread.multi, core 协议 threadBlock, #877 盲审): 左缩进 + 一条竖线, 块头在块里; 一条 @ 了几个 Agent 时块内按回复人分小段 (每段的消息带名字头像, 段间留空不断线),
 * 块头 "2 个 Agent 回复 · 展开前面 1 条" (收起时每个 Agent 只露最新一条) / "收起"; 只 @ 一个时同 ui.message.card.fold 的 "展开前面 N 条"。
 */
export function BridgeReplies({ list, open, onToggle, draw }: { list: readonly BridgeThread[]; open: ReadonlySet<string>; onToggle: (key: string) => void; draw: (seq: number) => ReactNode }) {
  const key = threadBlockKey(list[0]?.root ?? 0);
  const b = threadBlock(list, open.has(key));
  return (
    // 同 Slack / 飞书 / Discord 的线程: 一个根一块, 块结束后群流照常
    <div className="ml-3.5 min-w-0 border-l-2 border-border pl-3" data-thread-block={b.key} data-point={POINT_THREAD_MULTI} data-thread-agents={list.length}>
      {b.line && (
        <div className="flex min-w-0 justify-start py-0.5" data-point={FOLD_INTO_CARD_POINT} data-thread={b.key}>
          {b.toggle ? (
            <Button variant="ghost" size="xs" className="-ml-1.5 max-w-full min-w-0 text-sem-text-muted" data-point={CARD_FOLD_POINT} aria-expanded={open.has(key)} onClick={() => onToggle(key)} data-conv-toggle="">
              <KitChevron open={open.has(key)} />
              <span className="truncate">{b.line}</span>
            </Button>
          ) : (
            <span className="truncate px-0.5 text-xs text-sem-text-muted">{b.line}</span>
          )}
        </div>
      )}
      {b.segs.map((g, i) => (
        <div key={g.agent} className={i > 0 ? "mt-2" : undefined} data-thread-seg={g.agent}>
          {g.seqs.map((s) => (
            <Fragment key={s}>{draw(s)}</Fragment>
          ))}
        </div>
      ))}
    </div>
  );
}

/** 我 @ 桥接 Agent 的那条留在原位 (#904), 下面一行 "已回复 N 条", 点了跳到它的框。 */
export function RootReplies({ list, nameOf }: { list: readonly RootReply[]; nameOf: (id: string) => string }) {
  return (
    <div className="flex min-w-0 flex-wrap justify-start gap-1 py-0.5 pl-12" data-point={FOLD_INTO_CARD_POINT} data-root-replies="">
      {list.map((r) => (
        <Button key={r.agent} variant="ghost" size="xs" className="text-sem-text-muted" onClick={() => goToMsg(r.anchor)} data-root-reply={r.anchor}>
          {rootReplyLine(nameOf(r.agent), r.n, list.length > 1)}
        </Button>
      ))}
    </div>
  );
}
