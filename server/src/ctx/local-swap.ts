import { localSwapCore, type LocalSwapShadow } from "@hx-aioa/protocol";
import { aop } from "../aop/run";
import type { Core } from "../core";
import { liveLocals, noteShadow } from "./local-pool";
import { localOnline, localState } from "./local-status";

// 自动换人覆盖本地令牌 (#2419 第 5 点): 对账时逐把过切点 agent.local.swap; 失联与没 ack 的时限取 L0 报告, 报告前影子模式, 只记 "本该换" 不换
// 记录 (#2492) 由对账轮写进送达簿 (CtxIdleRound.localSwap), 内存里那份给人员池, 冷实例从送达簿回填

/** 半小时对账时跑: 颁发人名下每把本地令牌判一次, 有信号的记进影子记录; 返回这一轮的记录 (影子期不换人)。 */
export async function localSwapShadow(core: Core, uid: string, now = Date.now()): Promise<LocalSwapShadow[]> {
  const out: LocalSwapShadow[] = [];
  for (const g of liveLocals(core, uid, now)) {
    const state = localState(core, g);
    const inbox = g.local?.inbox ?? [];
    const oldestUnacked = inbox.length ? Math.min(...inbox.map((f) => f.at)) : undefined;
    const online = localOnline(core, g.id);
    const r = await aop.run(core, "agent.local.swap", { grant: g, state, online, ...(oldestUnacked !== undefined ? { oldestUnacked } : {}) }, async (x) => {
      const shadow = localSwapCore({ gid: x.grant.id, name: x.grant.name, state: x.state, ...(x.oldestUnacked !== undefined ? { oldestUnacked: x.oldestUnacked } : {}), ...(x.online !== undefined ? { online: x.online } : {}), now });
      return shadow ? { shadow } : {};
    });
    if (r.shadow) (noteShadow(core, r.shadow), out.push(r.shadow));
  }
  return out;
}
