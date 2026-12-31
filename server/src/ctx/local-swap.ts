import { localSwapCore } from "@hx-aioa/protocol";
import { aop } from "../aop/run";
import type { Core } from "../core";
import { liveLocals, noteShadow } from "./local-pool";
import { localState } from "./local-status";

// 自动换人覆盖本地令牌 (#2419 第 5 点): 对账时逐把过切点 agent.local.swap; 失联与没 ack 的时限取 L0 报告, 报告前影子模式, 只记 "本该换" 不换

/** 半小时对账时跑: 颁发人名下每把本地令牌判一次, 有信号的记进影子记录; 返回记了几条 (影子期不换人)。 */
export async function localSwapShadow(core: Core, uid: string, now = Date.now()): Promise<number> {
  let n = 0;
  for (const g of liveLocals(core, uid, now)) {
    const state = localState(core, g);
    const inbox = g.local?.inbox ?? [];
    const oldestUnacked = inbox.length ? Math.min(...inbox.map((f) => f.at)) : undefined;
    const out = await aop.run(core, "agent.local.swap", { grant: g, state, ...(oldestUnacked !== undefined ? { oldestUnacked } : {}) }, async (x) => {
      const shadow = localSwapCore({ gid: x.grant.id, name: x.grant.name, state: x.state, ...(x.oldestUnacked !== undefined ? { oldestUnacked: x.oldestUnacked } : {}), now });
      return shadow ? { shadow } : {};
    });
    if (out.shadow) (noteShadow(core, out.shadow), n++);
  }
  return n;
}
