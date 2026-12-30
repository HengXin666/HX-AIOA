import { ctxTriggered, type Envelope } from "@hx-aioa/protocol";
import { aop } from "../aop/run";
import { groupOf } from "../store";
import { firesCore, hopLimit } from "./service";
import { hopOverflow } from "./thread";
import type { CtxReader } from "./view";

/** 这条消息触发这把令牌吗 (切点 agent.trigger.fire, #1168, 盘点 H6): 每条 @ 都过的同步路径, 经 aop.runSync; core 是 service.ts firesCore。 */
export function triggerFires(rd: CtxReader, ev: Envelope): boolean {
  const fire = aop.runSync(rd.core, "agent.trigger.fire", { grant: rd.grant, room: groupOf(ev) ?? "", seq: ev.seq, ev }, () => ({ fire: firesCore(rd, ev) })).fire;
  // 接力超深不再静默 (#2425, 切点 ctx.hop.overflow): 影子期断链照旧, 记一条升级并在议题留提示
  if (fire || !ctxTriggered(ev, rd.grant.id)) return fire;
  const h = hopLimit(ev);
  if (h.hop > h.max) hopOverflow(rd.core, rd.grant, ev, h.hop, h.max);
  return fire;
}
