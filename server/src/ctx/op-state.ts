import { CTX_OP_KIND, ctxBridgeTurnOpen, ctxOpReasonOf, ctxOpText, type CtxBridgeRow, type CtxGrant, type CtxOpPhase, type CtxOpState } from "@hx-aioa/protocol";
import { ApiFail } from "../http";
import type { CtxService } from "./service";

// 操作状态 (#1053): 桥接派活每次状态迁移一帧, 只推给流订阅 (切点 ctx.stream.op), 不落库; 状态本身已在 ctx_bridge
type Turn = { seq: number; room: string };
export type OpExtra = Partial<Pick<CtxOpState, "reason" | "detail" | "retryAt" | "rotations" | "quota" | "via">>;
type Extra = OpExtra;
type Ctx = Pick<CtxService, "store" | "stream" | "bridgeDoing">;
type Sending = { g: CtxGrant; b: Turn; gateway: string; accountId?: string };
const DETAIL_MAX = 200;

/** 一帧操作状态, text 按协议 ctxOpText 写好。 */
export function opOf(g: CtxGrant, b: Turn, state: CtxOpPhase, extra: Extra = {}, now = Date.now()): CtxOpState {
  const o: Omit<CtxOpState, "text"> = { kind: CTX_OP_KIND, op: "dispatch", seq: b.seq, room: b.room, agent: g.id, agentName: g.name, ...(g.parent ? { issuer: g.parent } : {}), state, ...extra, ts: now };
  return { ...o, text: ctxOpText(o) };
}

/** 发送失败的原因 (协议 ctxOpReasonOf): 换 IP 的失败带 rotated。 */
export function opFail(e: unknown): Extra {
  const message = e instanceof Error ? e.message : String(e);
  const rotated = (e as { rotated?: number }).rotated;
  return { reason: ctxOpReasonOf({ ...(e instanceof ApiFail ? { status: e.status } : {}), message, ...(rotated ? { rotated } : {}) }), detail: message.slice(0, DETAIL_MAX), ...(rotated ? { rotations: rotated } : {}) };
}

/** 正在发给网关 (还没拿到 messageId) 的桥接转发, 只在内存: 换 IP 的通知按 (账号, 网关, 网关账号) 认领。 */
export class OpSending {
  private readonly list = new Set<Sending>();

  add(x: Sending): () => void {
    this.list.add(x);
    return () => this.list.delete(x);
  }

  of(uid: string, gateway: string, accountId: string): Sending[] {
    return [...this.list].filter((x) => x.g.uid === uid && x.gateway === gateway && (!x.accountId || x.accountId === accountId));
  }
}

/** 网关 run.started (#1055): 等回调中的这次转发推 delivered (via run), 回合卡写 live 一行 (经 ctx.bridgeDoing, 还没卡时开张); 不在等回调 (首条回复已到或已失败) 或令牌结束返回 false。 */
export async function opStarted(ctx: Ctx, gateway: string, mid: string, live: string, now = Date.now()): Promise<boolean> {
  const b = ctx.store.bridgeByMid(gateway, mid), g = b && ctx.store.grant(b.gid);
  if (!b || !g || b.state !== "forwarded" || g.expires <= now) return false;
  ctx.stream.op(opOf(g, b, "delivered", { via: "run" }, now));
  await ctx.bridgeDoing(gateway, mid, live);
  return true;
}

/** 订了运行事件的网关收下后 CTX_OP_UNACKED_MS 还没 run.started / run.failed / 回复 (#1055): 推一帧 unacked, 不改转发记录与回合卡; 已不在等回调返回 false。 */
export function opUnacked(ctx: Ctx, gateway: string, mid: string, now = Date.now()): boolean {
  const b = ctx.store.bridgeByMid(gateway, mid), g = b && ctx.store.grant(b.gid);
  if (!b || !g || b.state !== "forwarded" || g.expires <= now) return false;
  ctx.stream.op(opOf(g, b, "unacked", {}, now));
  return true;
}

// 在跑回合快照 (#1117) 里每种开着的转发记成哪个阶段: 盯梢中是首条回复已到
const SNAP_PHASE = { queued: "queued", forwarded: "forwarded", watching: "delivered" } as const satisfies Record<string, CtxOpPhase>;

/** 此刻还开着的回合 (排队, 等回调没过时限, 盯梢中), 每回合一条操作状态; 令牌结束的不给。连上全局流时按订阅再筛 (StreamHub.attach)。 */
export function opSnapshot(ctx: Pick<CtxService, "store">, now = Date.now()): CtxOpState[] {
  return ctx.store.openTurns().flatMap((b) => {
    const phase = SNAP_PHASE[b.state as keyof typeof SNAP_PHASE];
    const g = phase && ctx.store.grant(b.gid);
    if (!g || g.expires <= now || (phase !== "queued" && !ctxBridgeTurnOpen(b as CtxBridgeRow, now))) return [];
    return [opOf(g, b, phase, { ...(phase === "delivered" ? { via: "reply" as const } : {}), ...(b.live ? { detail: b.live } : {}) }, now)];
  });
}
