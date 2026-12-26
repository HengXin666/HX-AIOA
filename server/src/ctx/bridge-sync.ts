import type { Core } from "../core";
import { vpsStore, type VpsStoreReq } from "../feed-store";
import { NS_BRIDGE } from "./bridge-vps";
import type { CtxStore } from "./store";

// 桥接叠层 (#1648) 与主人 VPS 的存取: 叠层改动经切点 store.vps.call 存进 pstore, 醒来拉回; 存不进的当场照改前写库 (bridge-vps.ts)
const callOf = (core: Core) => (req: VpsStoreReq) => vpsStore(core, NS_BRIDGE, req);

/** 醒来拉回叠层 (Hub 构造里等它, 存进过 VPS 才拉); 拉到后内存表作废重装。 */
export async function warmBridge(core: Core, store: CtxStore = core.ctx.store): Promise<void> {
  if (await store.vp.load(callOf(core))) store.memReset();
}

/** 叠层改动存进 VPS, 存不进的当场写库; 之前拉不到的过了重试间隔再拉。同一请求里在改动之后调。 */
export async function syncBridge(core: Core, store: CtxStore = core.ctx.store): Promise<void> {
  const call = callOf(core);
  if (store.vp.unsure && (await store.vp.retry(call))) store.memReset();
  await store.vp.sync(call, (cur) => store.wroteRows(cur), Date.now(), (b) => store.landRow(b));
}

/** 存进过 VPS 却拉不到: 库里 forwarded 的行可能其实已落定, 不判超时出错。 */
export const bridgeUnsure = (store: CtxStore): boolean => store.vp.unsure;
