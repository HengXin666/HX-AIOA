import type { Envelope } from "@hx-aioa/protocol";
import { aop } from "../aop/run";
import { groupOf } from "../store";
import { firesCore } from "./service";
import type { CtxReader } from "./view";

/** 这条消息触发这把令牌吗 (切点 agent.trigger.fire, #1168, 盘点 H6): 每条 @ 都过的同步路径, 经 aop.runSync; core 是 service.ts firesCore。 */
export function triggerFires(rd: CtxReader, ev: Envelope): boolean {
  return aop.runSync(rd.core, "agent.trigger.fire", { grant: rd.grant, room: groupOf(ev) ?? "", seq: ev.seq, ev }, () => ({ fire: firesCore(rd, ev) })).fire;
}
