import { CARD_FOLD_POINT, FOLD_INTO_CARD_POINT, bridgeConvs, convFold, threadFoldLine, threadKey, type BridgeConvs, type BridgeThread } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Message } from "../../core/chats";
import { KitChevron } from "../kit";

const REVEAL = "aioa:reveal-msg";
const FLASH_MS = 1600;
const FIND_FRAMES = 8;

/** 本群已加载消息里的桥接线程 (协议 bridgeConvs 的入参照群消息填)。 */
export const threadConvs = (items: readonly Message[], me: string | undefined): BridgeConvs =>
  bridgeConvs(items.map((m) => ({ seq: m.seq, ts: m.ts, mine: Boolean(me && m.by === me), from: m.source.id, ...(m.mentions ? { mentions: m.mentions } : {}), ...(m.reply ? { replySeq: m.reply.seq } : {}), ...(m.deleted ? { deleted: true } : {}) })));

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
export function useBridge(items: readonly Message[] | undefined, me: string | undefined) {
  const b = useMemo(() => threadConvs(items ?? [], me), [items, me]);
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => {
    const on = (e: Event) => {
      const seq = (e as CustomEvent<number>).detail;
      const t = [...b.threads.values()].flat().find((x) => x.replies.includes(seq));
      if (!t) return;
      e.preventDefault();
      setOpen((o) => new Set([...o, threadKey(t)]));
    };
    window.addEventListener(REVEAL, on);
    return () => window.removeEventListener(REVEAL, on);
  }, [b]);
  const toggle = (key: string) => setOpen((o) => (o.has(key) ? new Set([...o].filter((k) => k !== key)) : new Set([...o, key])));
  return { ...b, open, toggle };
}

/**
 * 切点 ui.chat.message.fold-into-card 的界面 (#861, core 是协议 bridgeConvs): 根 (我 @ 它的那条) 照常画在原位, 下面挂各 Agent 的一串; 每条都是普通消息 (draw, 附件, 菜单, 跳转同群流);
 * 根下的一串画成一块 (左缩进 + 竖线, 开合行在块里), 与群流分得开; 一串里默认只露最新一条, 上方开合行 (切点 ui.message.card.fold, core 协议 convFold) "展开前面 N 条" / "收起"; 一条 @ 了几个 Agent 时开合行带名字 (协议 threadFoldLine)。
 */
export function BridgeReplies({ list, open, onToggle, name, draw }: { list: readonly BridgeThread[]; open: ReadonlySet<string>; onToggle: (key: string) => void; name: (agent: string) => string; draw: (seq: number) => ReactNode }) {
  return list.map((t, i) => {
    const key = threadKey(t);
    const f = convFold(t.replies.length, open.has(key));
    return (
      // 一串包成一块 (同 Slack / 飞书 / Discord 的线程): 左缩进, 从根头像下引一条竖线到这串最后一条, 开合行在块里; 只有一条回复也一样, 块结束后群流照常
      // 一条 @ 了几个 Agent 时各串之间留一道空, 竖线断开, 不读成同一串 (#867 评审 r3)
      <div key={key} className={`ml-3.5 min-w-0 border-l-2 border-border pl-3${i > 0 ? " mt-2" : ""}`} data-thread-block={key}>
        {f.toggle && (
          <div className="flex min-w-0 justify-start py-0.5" data-point={FOLD_INTO_CARD_POINT} data-thread={key}>
            <Button variant="ghost" size="xs" className="-ml-1.5 max-w-full min-w-0 text-sem-text-muted" data-point={CARD_FOLD_POINT} aria-expanded={open.has(key)} onClick={() => onToggle(key)} data-conv-toggle="">
              <KitChevron open={open.has(key)} />
              <span className="truncate">{threadFoldLine(f.toggle, name(t.agent), list.length > 1)}</span>
            </Button>
          </div>
        )}
        {t.replies.slice(f.from).map((s) => (
          <Fragment key={s}>{draw(s)}</Fragment>
        ))}
      </div>
    );
  });
}
