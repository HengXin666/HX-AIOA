import { localLostOf, localSwapCore, type LocalBeat, type LocalSwapShadow } from "@hx-aioa/protocol";
import { aop } from "../aop/run";
import type { Core } from "../core";
import { liveLocals, localLostAfter, noteShadow } from "./local-pool";
import { localBeat, localOnline, localState } from "./local-status";

// 自动换人覆盖本地令牌 (#2419 第 5 点): 对账时逐把过切点 agent.local.swap; 失联与没 ack 的时限取 L0 报告, 报告前影子模式, 只记 "本该换" 不换
// 记录 (#2492) 由对账轮写进送达簿 (CtxIdleRound.localSwap), 内存里那份给人员池, 冷实例从送达簿回填
// 心跳超时 (失联判定): 配了 ctx.local.lost.after 才判, 判出的记 why lost 归 timeout; 没配只由 localBeats 记静默多久

/** 半小时对账时跑: 颁发人名下每把本地令牌判一次, 有信号的记进影子记录; 返回这一轮的记录 (影子期不换人)。lostAfter 不给就读主人设置。 */
export async function localSwapShadow(core: Core, uid: string, now = Date.now(), lostAfter?: number): Promise<LocalSwapShadow[]> {
  const out: LocalSwapShadow[] = [];
  const after = lostAfter ?? (await localLostAfter(core));
  for (const g of liveLocals(core, uid, now)) {
    const state = localState(core, g);
    const inbox = g.local?.inbox ?? [];
    const oldestUnacked = inbox.length ? Math.min(...inbox.map((f) => f.at)) : undefined;
    const online = localOnline(core, g.id);
    const beat = localBeat(core, g.id);
    const lost = localLostOf(beat, now, after);
    const opt = { ...(oldestUnacked !== undefined ? { oldestUnacked } : {}), ...(beat !== undefined ? { beat } : {}), ...(lost ? { lost } : {}) };
    const r = await aop.run(core, "agent.local.swap", { grant: g, state, online, ...opt }, async (x) => {
      const shadow = localSwapCore({ gid: x.grant.id, name: x.grant.name, state: x.state, ...(x.oldestUnacked !== undefined ? { oldestUnacked: x.oldestUnacked } : {}), ...(x.online !== undefined ? { online: x.online } : {}), ...(x.lost ? { lost: true } : {}), ...(x.beat !== undefined ? { beat: x.beat } : {}), now });
      return shadow ? { shadow } : {};
    });
    if (r.shadow) (noteShadow(core, r.shadow), out.push(r.shadow));
  }
  return out;
}

/** 这一轮各本地令牌离最近心跳多久 (影子, 进送达簿给 L0 定阈值); 从没心跳过的不记。 */
export function localBeats(core: Core, uid: string, now = Date.now(), lostAfter?: number): LocalBeat[] {
  return liveLocals(core, uid, now).flatMap((g) => {
    const beat = localBeat(core, g.id);
    if (beat === undefined) return [];
    const lost = localLostOf(beat, now, lostAfter);
    return [{ gid: g.id, name: g.name, online: localOnline(core, g.id), silent: Math.max(0, now - beat), ...(lost ? { lost } : {}) }];
  });
}
