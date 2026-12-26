import { TURN_LAYOUT_POINT, TURN_LOCATE, turnLayout, turnMovedLine, turnPillLine, type MsgCardFace, type TurnLayout, type TurnLayoutOut } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { LocateFixed } from "lucide-react";
import { useMemo } from "react";
import type { Message } from "../../core/chats";
import { goToMsg } from "./BridgeConv";
import { turnTime } from "./MsgCard";

// 云 Agent 群消息的两种版式 (#1835, 切点 ui.chat.turn.layout, core 是协议 turnLayout): 群流照它排, 这里只把消息转成它的入参, 再画淡提示与定位键
const faceOf = (m: Message): MsgCardFace | undefined => (m.kind === "event" ? (m.data?.card as { face?: MsgCardFace } | undefined)?.face : undefined);

/** 卡最近一次变的时间 (胶囊按它挑最近那张); 不是卡为 0。 */
export const turnUpd = (m: Message | undefined): number => (m ? (faceOf(m)?.upd ?? m.ts) : 0);

export type LaidRow<R> = { row: R; moved?: undefined } | { row?: undefined; moved: { card: number; from: string; upd: number } };

/** 群流按版式排: rows 照原样 (带折叠等别的字段), 结果里多出 A 版式的淡提示; locate 是 B 版式带定位键的那几条 -> 卡的 seq, latest 是每个发送者最近那张卡。 */
export function useTurnRows<R extends { m: Message }>(rows: readonly R[], layout: TurnLayout): { laid: LaidRow<R>[]; out: TurnLayoutOut } {
  return useMemo(() => {
    const input = rows.map(({ m }) => {
      const f = faceOf(m);
      return { seq: m.seq, ts: m.ts, from: m.source.id, ...(f ? { turn: { start: f.at, upd: f.upd ?? m.ts, ...(f.src ? { src: f.src } : {}) } } : {}) };
    });
    const out = turnLayout(input, layout);
    const bySeq = new Map(rows.map((r) => [r.m.seq, r]));
    const laid = out.slots.flatMap((s): LaidRow<R>[] => {
      if ("moved" in s) return [{ moved: { card: s.moved, from: s.from, upd: s.upd } }];
      const r = bySeq.get(s.seq);
      return r ? [{ row: r }] : [];
    });
    return { laid, out };
  }, [rows, layout]);
}

/** A 版式原位那一行: "Hark 的消息已移到最新 ↓ (14:52 更新)", 点了跳过去亮一下。 */
export function MovedHint({ name, card, upd }: { name: string; card: number; upd: number }) {
  return (
    <div className="flex justify-center py-1" data-slot="turn-moved" data-point={TURN_LAYOUT_POINT}>
      <Button variant="ghost" size="xs" className="text-sem-text-muted" onClick={() => goToMsg(card)}>
        {turnMovedLine(name, turnTime(upd, Date.now()))}
      </Button>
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

