import { TURN_FRAME, type CloudMessage, type Envelope, type LiveTurn, type MsgCard, type SourceRef, type TurnFrame, type TurnReceiptFrom } from "@hx-aioa/protocol";
import { aop } from "../aop/run";
import type { Core } from "../core";
import { sendFrame } from "../sockets";
import type { CtxGrant, TurnSettleCause } from "@hx-aioa/protocol";
import { turnSlots, writeTurn } from "./send";
import type { TurnRunNow } from "../cloud-agent/turn-run-map";

// 回合存储与回放的切点 (#22166): 回合卡从哪读 (agent.turn.load), 写到哪 (agent.turn.store), 刷新与连上时补哪些进行中的卡 (agent.turn.replay)。
// core: 都是 ev (同 #1350 #1463 的写法, 纯 CF 部署不变); 云 Agent 插件 (server/src/cloud-agent/turn-live.ts) 把进行中的卡放插件后端, 首段插一行 ev 定位置, 落定原地写它

/** 一回合的一张卡: ev 是它此刻的消息 (在 ev 里的 seq > 0; 插件后端里还没插进 ev 的 seq 为 0), lost 由存它的那层给 (休眠前开的, 中间版可能丢了)。 */
export type TurnSlot = { key: string; ev: Envelope; card: MsgCard; lost?: boolean };
/** 这一步要写的一张卡: prev 是它上一版 (议题与引用沿用它)。 */
export type TurnWrite = { key: string; card: MsgCard; prev?: Envelope };
type StoreIn = { grant: CtxGrant; room: string; key: string; source: SourceRef; writes: TurnWrite[]; ref: number | null; durable: boolean; settle: boolean };
/** agent.turn.* 切点的入参与结果 (并进 grant-points.ts 的 GrantPoints); 回执与落定 (#1209) 的 core 在 receipt.ts, 存储与回放 (#22166) 的 core 在本文件。 */
export type TurnPoints = {
  "agent.turn.receipt": { in: { grant: CtxGrant; channel: string; seq: number; state: "done" | "error"; from: TurnReceiptFrom | null; reason: string; reply: string; ms: number; board: string[]; segs: number; cause?: TurnSettleCause; delivery: string[] }; out: { to?: string; text: string } };
  "agent.turn.gate": { in: { grant: CtxGrant; channel: string; seq: number; from: TurnReceiptFrom | null; reply: string; tries: number; on: boolean }; out: { pass: boolean; ask?: string; mark?: string } };
  "agent.turn.settled": { in: { grant: CtxGrant; state: "done" | "error"; reason: string; now: number; cause?: TurnSettleCause }; out: { board: string[] } };
  // core 是 ev; 云 Agent 插件把进行中的卡放插件后端, 首段插一行 ev 定位置, 落定原地写它
  "agent.turn.load": { in: { grant: CtxGrant; room: string; sid: string; key: string }; out: { cards: TurnSlot[] } };
  "agent.turn.store": { in: StoreIn; out: { stored: number } };
  "agent.turn.replay": { in: { uid: string; room?: string }; out: { turns: LiveTurn[] } };
  "agent.turn.steps": { in: { uid: string; gateway: string; mid: string; cur: string; list: readonly CloudMessage[] }; out: TurnRunNow };
  "agent.turn.receipt.post": { in: { grant: CtxGrant; channel: string; seq: number; state: "done" | "error"; to: string; text: string }; out: { posted: boolean } };
};

/** 切点 agent.turn.load: 一回合还在的卡 (key, key#2 ...); core: 按去重键从 ev 读。 */
export const loadTurn = (core: Core, x: { grant: CtxGrant; room: string; sid: string; key: string }): Promise<TurnSlot[]> =>
  aop.run(core, "agent.turn.load", x, async (y) => ({ cards: await turnSlots(core, y.sid, y.key) })).then((r) => r.cards);

/** 切点 agent.turn.store: 写这一步改了的卡; core: 经 pipeline 按去重键写 ev (开张插, 中间版只发实时帧, 落定原地写)。 */
export const storeTurn = (core: Core, x: StoreIn): Promise<number> =>
  aop
    .run(core, "agent.turn.store", x, async (y) => {
      await writeTurn(core, y.grant, y.room, y.key, y.source, y.writes, y.ref === null ? null : await core.store.bySeq(y.ref), y.durable, y.settle);
      return { stored: y.writes.length };
    })
    .then((r) => r.stored);

/** 切点 agent.turn.replay: room 不给是全部群; core: 空 (进行中的卡就是 ev 消息, 客户端照常补拉)。 */
export const replayTurns = (core: Core, uid: string, room?: string): Promise<LiveTurn[]> =>
  aop.run(core, "agent.turn.replay", { uid, ...(room ? { room } : {}) }, async () => ({ turns: [] as LiveTurn[] })).then((r) => r.turns);

/** 这张卡的中间版可能随休眠丢了: 存它的那层说了算, 没说按 ev 的 (不是本实例落过的, #1350)。 */
export const turnLost = async (core: Core, s: TurnSlot): Promise<boolean> => s.lost ?? await core.store.lost(s.ev.id);

/** 一回合里去重键是 key 的那张 (存在哪都算)。 */
export const turnCard = async (core: Core, grant: CtxGrant, room: string, sid: string, key: string): Promise<TurnSlot | null> => (await loadTurn(core, { grant, room, sid, key }))[0] ?? null;

/** 按群分组成全量帧 (连上与刷新时客户端整群替换临时卡); sees 同 ev 帧的范围。 */
export function turnFrames(turns: readonly LiveTurn[], sees: (room: string) => boolean): TurnFrame[] {
  const by = new Map<string, LiveTurn[]>();
  for (const t of turns) {
    const room = t.ev.channel;
    if (room && sees(room)) by.set(room, [...(by.get(room) ?? []), t]);
  }
  return [...by].map(([channel, list]) => ({ t: TURN_FRAME, channel, turns: list, full: true }));
}

/** 新连上的前台客户端 (Hub): 先补在线状态 (同改之前), 再经切点 agent.turn.replay 补它看得到的群里进行中的卡; DO 刚醒时插件在这里从后端拉回。core: 只有在线状态。 */
export function liveSnapshot(core: Core, ws: WebSocket, uid: string | undefined, sees?: (room: string) => boolean): void {
  core.presence.snapshot((f) => sendFrame(ws, f), sees);
  void replayTurns(core, uid ?? core.users.ownerId())
    .then((turns) => turnFrames(turns, sees ?? ((room) => !core.sockets.ownerHides(room))).forEach((f) => sendFrame(ws, f)))
    .catch((e: unknown) => console.warn("进行中回合卡回放失败:", e));
}
