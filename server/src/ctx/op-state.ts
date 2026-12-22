import { CTX_OP_KIND, ctxOpReasonOf, ctxOpText, type CtxGrant, type CtxOpPhase, type CtxOpState } from "@hx-aioa/protocol";
import { ApiFail } from "../http";

// 操作状态 (#1053): 桥接派活每次状态迁移一帧, 只推给流订阅 (切点 ctx.stream.op), 不落库; 状态本身已在 ctx_bridge
type Turn = { seq: number; room: string };
type Extra = Partial<Pick<CtxOpState, "reason" | "detail" | "retryAt" | "rotations" | "quota">>;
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
