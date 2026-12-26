import type { Envelope } from "@hx-aioa/protocol";
import type { CardOver } from "./store-rev";
import type { StatOld, TopicStore } from "./topic/store";

// 议题汇总的写时副作用 (#1435) 在别的后端 (#1649 ev-store) 上记成一串操作, 回到 Hub 照做: 汇总表与议题卡内容都在 Hub 的库
export type StatSink = Pick<TopicStore, "statMove" | "mentionAdd" | "inPlace" | "forget" | "cardOf" | "cardsAll">;
export type StatOp = { op: "statMove"; old: StatOld | undefined; ev: Envelope } | { op: "mentionAdd"; topic: number; ev: Envelope; seq: number } | { op: "inPlace"; ev: Envelope } | { op: "forget"; topic: number | null | undefined };

/** 只记不做的汇总: 议题卡读时叠加取不到内容 (cardOf 回 null), 叠加由 Hub 照做。 */
export class StatLog implements StatSink {
  private ops: StatOp[] = [];
  statMove(old: StatOld | undefined, ev: Envelope): void {
    this.ops.push({ op: "statMove", old, ev });
  }
  mentionAdd(topic: number, ev: Envelope, seq: number): void {
    this.ops.push({ op: "mentionAdd", topic, ev, seq });
  }
  inPlace(ev: Envelope): void {
    this.ops.push({ op: "inPlace", ev });
  }
  forget(topic: number | null | undefined): void {
    this.ops.push({ op: "forget", topic: topic ?? null });
  }
  cardOf(): CardOver | null {
    return null;
  }
  cardsAll(): Map<number, CardOver> {
    return new Map();
  }
  drain(): StatOp[] {
    const out = this.ops;
    this.ops = [];
    return out;
  }
}

export function replayStat(sink: StatSink | null, ops: readonly StatOp[]): void {
  for (const o of sink ? ops : []) {
    if (o.op === "statMove") sink!.statMove(o.old ?? undefined, o.ev);
    else if (o.op === "mentionAdd") sink!.mentionAdd(o.topic, o.ev, o.seq);
    else if (o.op === "inPlace") sink!.inPlace(o.ev);
    else sink!.forget(o.topic);
  }
}
