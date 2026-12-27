import { TURN_LAYOUT_POINT, TURN_LOCATE, turnLayout, turnMovedLine, turnPillLine, type MsgCardFace, type TurnLayout, type TurnLayoutOut } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { LocateFixed } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import type { Message } from "../../core/chats";
import { goToMsg } from "./BridgeConv";
import { turnTime } from "./MsgCard";

// 云 Agent 群消息的两种版式 (#1835, 切点 ui.chat.turn.layout, core 是协议 turnLayout): 群流照它排, 这里只把消息转成它的入参, 再画淡提示与定位键
const faceOf = (m: Message): MsgCardFace | undefined => (m.kind === "event" ? (m.data?.card as { face?: MsgCardFace } | undefined)?.face : undefined);

/** 卡最近一次变的时间 (胶囊按它挑最近那张); 不是卡为 0。 */
export const turnUpd = (m: Message | undefined): number => (m ? (faceOf(m)?.upd ?? m.ts) : 0);

export type LaidRow<R> = { row: R; moved?: undefined } | { row?: undefined; moved: { card: number; from: string; upd: number; near: boolean } };

/** 群流按版式排: rows 照原样 (带折叠等别的字段), 结果里多出 A 版式的淡提示; locate 是 B 版式带定位键的那几条 -> 卡的 seq, latest 是每个发送者最近那张卡。 */
export function useTurnRows<R extends { m: Message }>(rows: readonly R[], layout: TurnLayout, hidden?: ReadonlySet<number>): { laid: LaidRow<R>[]; out: TurnLayoutOut } {
  return useMemo(() => {
    const input = rows.map(({ m }) => {
      const f = faceOf(m);
      return { seq: m.seq, ts: m.ts, from: m.source.id, ...(hidden?.has(m.seq) ? { hidden: true } : {}), ...(f ? { turn: { start: f.at, upd: f.upd ?? m.ts, ...(f.src ? { src: f.src } : {}) } } : {}) };
    });
    const out = turnLayout(input, layout);
    const bySeq = new Map(rows.map((r) => [r.m.seq, r]));
    const laid = out.slots.flatMap((s): LaidRow<R>[] => {
      if ("moved" in s) return [{ moved: { card: s.moved, from: s.from, upd: s.upd, near: Boolean(s.near) } }];
      const r = bySeq.get(s.seq);
      return r ? [{ row: r }] : [];
    });
    return { laid, out };
  }, [rows, layout, hidden]);
}

// 虚线连接 (#29821): 离得近时原位一个空心点起头, 中间几条左侧一条虚线, 到卡为止; 线在消息左边的头像栏, 不挤动消息
const LINK_LINE = "pointer-events-none absolute -left-3 w-0 border-l-2 border-dashed border-sem-text-muted/45";

/** A 版式原位那一行: 远时一行字 "Hark 的消息已移到最新 ↓ (14:52 更新)"; 近时 (near) 只画虚线起点, 文字收进提示与读屏; 点了都跳过去亮一下。 */
export function MovedHint({ name, card, upd, near }: { name: string; card: number; upd: number; near?: boolean }) {
  const line = turnMovedLine(name, turnTime(upd, Date.now()));
  if (near)
    return (
      <Button variant="ghost" size="xs" className="relative block h-4 w-full rounded-none p-0 hover:bg-transparent" data-slot="turn-moved-link" data-point={TURN_LAYOUT_POINT} title={line} aria-label={line} onClick={() => goToMsg(card)}>
        <span aria-hidden className="absolute top-1 -left-4 size-2.5 rounded-full border-2 border-sem-text-muted/60 bg-sem-card" />
        <span aria-hidden className={`${LINK_LINE} top-3.5 bottom-0`} />
      </Button>
    );
  return (
    <div className="flex justify-center py-1" data-slot="turn-moved" data-point={TURN_LAYOUT_POINT}>
      <Button variant="ghost" size="xs" className="text-sem-text-muted" onClick={() => goToMsg(card)}>
        {line}
      </Button>
    </div>
  );
}

/** 虚线经过的那条消息 (协议 turnLayout 的 link): 外面包一层, 左侧画一段虚线, 上下接起来。 */
export function LinkPass({ children }: { children: ReactNode }) {
  return (
    <div className="relative" data-slot="turn-link-pass" data-point={TURN_LAYOUT_POINT}>
      <span aria-hidden className={`${LINK_LINE} inset-y-0`} />
      {children}
    </div>
  );
}

/** B 版式它的短回复上的定位键: 跳到它最近那张卡并亮一下。 */
export function LocateKey({ card, mine }: { card: number; mine: boolean }) {
  return (
    <div className={`flex px-12 ${mine ? "justify-end" : "justify-start"}`} data-slot="turn-locate" data-point={TURN_LAYOUT_POINT}>
      <Button variant="outline" size="xs" className="text-sem-text-muted" onClick={() => goToMsg(card)}>
        <LocateFixed />
        {TURN_LOCATE}
      </Button>
    </div>
  );
}

/** B 版式输入框上方胶囊的跳转 (替掉 "N 个 Agent 工作中"): 正在工作的 Agent 里最近变过的那张卡; 没有为 undefined。 */
export function railJump(out: TurnLayoutOut, working: readonly { id: string; name: string }[], updOf: (seq: number) => number): { label: string; go: () => void } | undefined {
  let best: { name: string; card: number; upd: number } | undefined;
  for (const w of working) {
    const card = out.latest.get(w.id);
    if (card !== undefined && (!best || updOf(card) > best.upd)) best = { name: w.name, card, upd: updOf(card) };
  }
  return best && { label: turnPillLine(best.name), go: () => goToMsg(best.card) };
}

