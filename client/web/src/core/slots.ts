import { CLIENT_CAPS, MOUNTS_POINT, pluginSlotPath, QUERY_CLIENT, QUERY_CLIENT_BUILD, QUERY_SLOT_CTX, type MountDecl, type SlotId, type SlotItem, type SlotReply } from "@hx-aioa/protocol";
import { useEffect, useMemo, useState } from "react";
import { api } from "./auth";
import { useContrib } from "./plugin-ext";
import { usePluginRev } from "./plugins";

// 插件界面插槽 (#214): 挂载清单走通用贡献接口 (侧栏, 选卡片用, 不取界面), 某个插槽的界面走批量接口 (一次取齐, 带 ETag)
export type MountItem = MountDecl & { plugin: string };

/** 这个端从哪个构建号起能画某插槽; 没登记就是还不能。 */
export const slotReady = (slot: SlotId): boolean => {
  const since = CLIENT_CAPS.web.slots[slot];
  return since !== undefined && since <= __WEB_BUILD__.web;
};

/** 本账号在某插槽上的挂载 (只有声明, 没有界面), 按 order 排。 */
export function useMounts(slot: SlotId): MountItem[] {
  const all = useContrib(MOUNTS_POINT) as unknown as MountItem[];
  return useMemo(() => all.filter((m) => m.slot === slot && slotReady(slot)).sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.id.localeCompare(b.id)), [all, slot]);
}

/** 某插槽里全部挂载与它们的界面; 插件变了重取。 */
export function useSlot(slot: SlotId, ctx?: Record<string, string>): { items: SlotItem[]; ready: boolean } {
  const [rev] = usePluginRev();
  const [st, set] = useState<{ items: SlotItem[]; ready: boolean }>({ items: [], ready: false });
  const key = JSON.stringify(ctx ?? {});
  useEffect(() => {
    let live = true;
    const q = new URLSearchParams({ [QUERY_CLIENT]: "web", [QUERY_CLIENT_BUILD]: String(__WEB_BUILD__.web), ...(key !== "{}" ? { [QUERY_SLOT_CTX]: key } : {}) });
    api<SlotReply>(`${pluginSlotPath(slot)}?${q}`)
      .then((r) => live && set({ items: r.items, ready: true }))
      .catch(() => live && set({ items: [], ready: true }));
    return () => {
      live = false;
    };
  }, [slot, key, rev]);
  return st;
}
