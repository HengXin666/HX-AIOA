import { ctxTriggered, type Envelope } from "@hx-aioa/protocol";
import { aop } from "../aop/run";
import { hopOf } from "../bots";
import { groupOf } from "../store";
import { handoffHeard } from "./handoff-quant";
import { firesCore } from "./service";
import type { CtxReader } from "./view";

/** 这条消息触发这把令牌吗 (切点 agent.trigger.fire, #1168, 盘点 H6): 每条 @ 都过的同步路径, 经 aop.runSync; core 是 service.ts firesCore。 */
export function triggerFires(rd: CtxReader, ev: Envelope): boolean {
  return aop.runSync(rd.core, "agent.trigger.fire", { grant: rd.grant, room: groupOf(ev) ?? "", seq: ev.seq, ev }, () => ({ fire: firesCore(rd, ev) })).fire;
}

/** 一把令牌听这条消息 (service.hear): 触发了没有, 是不是派活 (只认人说的, 机器人接力 hop > 0 的不算); 送出与断链记进交接观测 (#2420, 只记不拦)。 */
export function heard(rd: CtxReader, ev: Envelope, cmd: boolean): { hit: boolean; dispatch: boolean } {
  const hit = triggerFires(rd, ev);
  const dispatch = cmd && !hopOf(ev) && ctxTriggered(ev, rd.grant.id) && rd.sees(groupOf(ev) ?? undefined);
  void handoffHeard(rd.core, rd.grant, ev, dispatch || hit);
  return { hit, dispatch };
}
