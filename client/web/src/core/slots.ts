import { CLIENT_CAPS, MOUNTS_POINT, pluginSlotPath, QUERY_CLIENT, QUERY_CLIENT_BUILD, QUERY_SLOT_CTX, QUERY_SLOT_ONLY, QUERY_SLOT_PLUGIN, QUERY_VIEW_FEATS, viewFeatsQuery, type MountDecl, type SlotId, type SlotItem, type SlotReply } from "@hx-aioa/protocol";
import { useEffect, useMemo, useState } from "react";
import { api } from "./auth";
import { contrib } from "./plugin-ext";
import { WEB_VIEW_FEATS } from "./pview-cache";
import { usePluginRev } from "./plugins";

// 插件界面插槽 (#214): 挂载清单走通用贡献接口 (侧栏, 选卡片用, 不取界面), 某个插槽的界面走批量接口 (一次取齐, 带 ETag)
export type MountItem = MountDecl & { plugin: string };

/** 这个端从哪个构建号起能画某插槽; 没登记就是还不能。 */
export const slotReady = (slot: SlotId): boolean => {
  const since = CLIENT_CAPS.web.slots[slot];
  return since !== undefined && since <= __WEB_BUILD__.web;
};

// 挂载清单各处 (侧栏, 资源页, 命令面板, 空间) 共用一次请求; 插件变了 (rev 变) 才重拉
type Load = { rev: number; p: Promise<MountItem[]>; v?: MountItem[] };
const loads = new Map<number, Load>();
let last: Load | undefined;
function loadMounts(rev: number): Load {
  const hit = loads.get(rev);
  if (hit) return hit;
  const l: Load = { rev, p: (contrib(MOUNTS_POINT) as unknown as Promise<MountItem[]>).catch(() => []) };
  l.p.then((v) => (l.v = v, (last = l)));
  loads.clear();
  loads.set(rev, l);
  return l;
}

/** 组件外 (提醒判定) 用的最近一次挂载清单, 还没取到是空。 */
export const knownMounts = (slot: SlotId): MountItem[] => (slotReady(slot) ? (last?.v ?? []).filter((m) => m.slot === slot) : []);

/** 本账号全部挂载声明与是否已取到 (取失败当没有, 不挡页面)。 */
export function useAllMounts(): { all: MountItem[]; ready: boolean } {
  const [rev] = usePluginRev();
  const [st, set] = useState(() => (last?.v ? { all: last.v, ready: true } : { all: [] as MountItem[], ready: false }));
  useEffect(() => {
    let live = true;
    loadMounts(rev).p.then((v) => live && set({ all: v, ready: true }));
    return () => {
      live = false;
    };
  }, [rev]);
  return st;
}

/** 本账号在某插槽上的挂载 (只有声明, 没有界面), 按 order 排。 */
export function useMounts(slot: SlotId): MountItem[] {
  return useSlotMounts(slot).items;
}

/** 同 useMounts, 另给是否已取到 (整页按挂载切换时, 没取到前不先画别的)。 */
export function useSlotMounts(slot: SlotId): { items: MountItem[]; ready: boolean } {
  const { all, ready } = useAllMounts();
  const items = useMemo(() => all.filter((m) => m.slot === slot && slotReady(slot)).sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.id.localeCompare(b.id)), [all, slot]);
  return { items, ready };
}

export type SlotFilter = { plugin?: string; only?: readonly string[] };

/** 某插槽里的挂载与界面; plugin / only 交给服务端过滤, 不画用不到的界面。 */
export function useSlot(slot: SlotId, ctx?: Record<string, string>, filter: SlotFilter = {}): { items: SlotItem[]; ready: boolean } {
  const [rev] = usePluginRev();
  const [st, set] = useState<{ items: SlotItem[]; ready: boolean }>({ items: [], ready: false });
  const key = JSON.stringify(ctx ?? {});
  const only = filter.only?.join(",");
  const plugin = filter.plugin;
  useEffect(() => {
    let live = true;
    const q = new URLSearchParams({ [QUERY_CLIENT]: "web", [QUERY_CLIENT_BUILD]: String(__WEB_BUILD__.web), [QUERY_VIEW_FEATS]: viewFeatsQuery(WEB_VIEW_FEATS), ...(key !== "{}" ? { [QUERY_SLOT_CTX]: key } : {}), ...(plugin ? { [QUERY_SLOT_PLUGIN]: plugin } : {}), ...(only !== undefined ? { [QUERY_SLOT_ONLY]: only } : {}) });
    api<SlotReply>(`${pluginSlotPath(slot)}?${q}`)
      .then((r) => live && set({ items: r.items, ready: true }))
      .catch(() => live && set({ items: [], ready: true }));
    return () => {
      live = false;
    };
  }, [slot, key, rev, plugin, only]);
  return st;
}
