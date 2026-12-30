import { IDLE_LOG_MAX, type Envelope, type HubHop } from "@hx-aioa/protocol";
import { hopOf } from "../bots";
import type { Core } from "../core";
import { groupOf } from "../store";

// hop 超限改升级 (#2421 现状 1): 接力超过上限的 @ 照旧不触发 (判定仍在 service.ts firesCore), 但记一条进 DO KV, 下一轮对账取走判成 over_rounds; 只在超限时写, 同一条消息只记一次
export const HUB_HOP_KEY = "hub_hop_over";
let chain: Promise<void> = Promise.resolve();
const noted = new Set<string>();

/** 接力超限的这条 @ 记下来 (谁 @ 谁, 第几层), 回 false (不触发); 写库不挡调用方。 */
export function hopNote(core: Core, ev: Envelope, to: string): false {
  const hop = hopOf(ev);
  const room = groupOf(ev) ?? "";
  const id = `${room}#${ev.seq}`;
  const storage = core.config?.storage;
  if (noted.has(id) || !storage) return false;
  noted.add(id);
  const note: HubHop = { room, seq: ev.seq, ...(ev.topic ? { topic: ev.topic } : {}), hop, from: ev.source?.id ?? "", to, at: ev.ts ?? Date.now() };
  chain = chain
    .then(async () => {
      const all = (await storage.get<Record<string, HubHop>>(HUB_HOP_KEY)) ?? {};
      const kept = Object.entries({ ...all, [id]: note }).slice(-IDLE_LOG_MAX);
      await storage.put(HUB_HOP_KEY, Object.fromEntries(kept));
    })
    .catch((e: unknown) => console.warn("hop 超限没记上:", e));
  return false;
}

/** 对账取走记下的 hop 超限 (取完清空); 没有不写库。 */
export async function hopTake(storage: DurableObjectStorage | undefined): Promise<HubHop[]> {
  if (!storage) return [];
  await chain;
  const all = (await storage.get<Record<string, HubHop>>(HUB_HOP_KEY)) ?? {};
  const list = Object.values(all);
  if (list.length) await storage.delete(HUB_HOP_KEY);
  for (const h of list) noted.delete(`${h.room}#${h.seq}`);
  return list;
}
