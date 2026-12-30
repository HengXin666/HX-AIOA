import { CTX_TURN_FRAME, ctxSourceId, turnSegNo, turnText, type CtxStreamEvent, type CtxTurnFrame, type CtxTurnSeg, type Envelope, type MsgCardPart } from "@hx-aioa/protocol";
import type { Core } from "../core";
import { TURN_KEY, turnAnchor } from "./supplement";
import { loadTurn } from "./turn-store";

// 回合段 (#2350 P5): 中间段不写库 (CF 写入红线), 接上卡后推 ctx_turn 帧给外接流 WS, 长轮询从这里的环里取; 都只在内存
// 环里最多留这么多段, 这么久以前的不再给长轮询 (断线更久的按回合卡补)
const RING_MAX = 300;
const RING_TTL_MS = 15 * 60_000;
// tid = 毫秒 * TID_SCALE + 序号: 实例重启后也比旧的大, 长轮询按它续不漏
const TID_SCALE = 1000;

/** 一段: 卡此刻的消息 (判谁看得到, 同流事件一套读防护与切点) 与段的内容。 */
export type SegItem = { ev: Envelope; turn: string; n: number; src: string; text: string; tid: number; ts: number };
/** 盯梢或回调接上卡的一条上游回复。 */
export type SegIn = { id: string; parts: MsgCardPart[] };

export class TurnRing {
  private readonly ring: SegItem[] = [];
  private last = 0;

  add(x: Omit<SegItem, "tid" | "ts">, now = Date.now()): SegItem {
    this.last = Math.max(this.last + 1, now * TID_SCALE);
    const it = { ...x, tid: this.last, ts: now };
    this.ring.push(it);
    while (this.ring.length > RING_MAX || (this.ring[0] && now - this.ring[0].ts > RING_TTL_MS)) this.ring.shift();
    return it;
  }

  since(tid: number, now = Date.now()): SegItem[] {
    return this.ring.filter((x) => x.tid > tid && now - x.ts <= RING_TTL_MS);
  }

  /** 长轮询下次要带的 turn: 至少是这次给的, 环空时是此刻 (之后的段都比它大)。 */
  at(tid: number, now = Date.now()): number {
    return Math.max(tid, this.last, (now - RING_TTL_MS) * TID_SCALE);
  }
}

/** 流事件改成这一段: 头部 (群, 议题, 发送者) 沿用回合卡的, 正文换成这段的。 */
export const segOf = (e: CtxStreamEvent, it: SegItem): CtxTurnSeg => {
  const { cursor: _c, msg: _m, turnState: _t, ...head } = e;
  return { ...head, text: it.text, turn: it.turn, n: it.n, src: it.src, tid: it.tid, ts: it.ts };
};

export const segFrame = (e: CtxStreamEvent, it: SegItem): CtxTurnFrame => ({ t: CTX_TURN_FRAME, event: segOf(e, it) });

/**
 * 接上卡的上游回复推成段 (盯梢, 首条回调, 回收后重建都调): 段号按卡上 srcs 定 (同一条永远同号, 重推下游按号去重), 记进转发记录的内存事实 (段数, 心跳);
 * 没有人在收 (没有流连接也没有长轮询) 时只记事实不读卡。回合或令牌已不在, 卡上没有这条的不推。
 */
export async function turnSegs(core: Core, gateway: string, mid: string, got: SegIn[], now = Date.now()): Promise<number> {
  const store = core.ctx.store;
  const b = store.bridgeByMid(gateway, mid), g = b && store.grant(b.gid);
  if (!b || !g || !got.length) return 0;
  const key = `${TURN_KEY}${await turnAnchor(core, g, b.seq, TURN_KEY)}`;
  const slots = await loadTurn(core, { grant: g, room: b.room, sid: ctxSourceId(g.id), key });
  const slot = slots.at(-1);
  let top = 0;
  for (const m of got) {
    const n = turnSegNo(slot?.card ?? null, m.id);
    if (!n || !slot) continue;
    top = Math.max(top, n);
    core.ctx.stream.turn({ ev: slot.ev, turn: slots[0]!.ev.id, n, src: m.id, text: turnText({ state: "going", parts: m.parts }) }, now);
  }
  if (top) store.bm.fact(b, { seg: top, beat: now });
  return top;
}
