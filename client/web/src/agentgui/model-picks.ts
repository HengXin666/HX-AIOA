import type { AgentClientOption, AgentModelOption } from "@hx/ui/agent";
import { useSyncExternalStore } from "react";
import { Emitter } from "../core/emitter";
import { STORAGE_AG_MODEL_PICKS } from "./constants";

// 模型选择器的数据层 (照 t3code ModelPickerContent): 左栏 "收藏与最近" + 各 Agent, 右栏按分组列模型, 搜索跨全部 Agent
// 收藏与最近使用只存在这台设备上, 按主机分开 (同一账号在不同主机上的实例不同)
export const FAV_TAB = "\u0000fav";
export const RECENT_MAX = 6;
const SEP = "\t";

export type PickRef = { client: string; model: string };
export type PickRow = { key: string; client: AgentClientOption; model: AgentModelOption; fav: boolean };
export type PickSection = { id: string; title: string; client?: AgentClientOption; rows: PickRow[] };
type Picks = { favs: string[]; recents: string[] };

export const pickKey = (client: string, model: string): string => `${client}${SEP}${model}`;
export const parsePickKey = (k: string): PickRef | null => {
  const i = k.indexOf(SEP);
  return i < 0 ? null : { client: k.slice(0, i), model: k.slice(i + 1) };
};
const nameOf = (m: AgentModelOption): string => m.name || m.id;

// 搜索打分: 名字开头 > 名字包含 > id / 简介包含 > Agent 名包含; 0 = 不匹配。多个词时每个词都要命中
export function matchScore(c: AgentClientOption, m: AgentModelOption, query: string): number {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return 1;
  let total = 0;
  for (const w of words) {
    const name = nameOf(m).toLowerCase();
    const s = name.startsWith(w) ? 4 : name.includes(w) ? 3 : m.id.toLowerCase().includes(w) || (m.description ?? "").toLowerCase().includes(w) ? 2 : c.name.toLowerCase().includes(w) ? 1 : 0;
    if (!s) return 0;
    total += s;
  }
  return total;
}

function find(clients: readonly AgentClientOption[], k: string): PickRow | null {
  const r = parsePickKey(k);
  const c = r && clients.find((x) => x.id === r.client);
  const m = c?.models.find((x) => x.id === r?.model);
  return c && m ? { key: k, client: c, model: m, fav: false } : null;
}

/**
 * 右栏的分组:
 *   搜索时: 跨全部 Agent, 每个 Agent 一组, 组内按打分排 (收藏的同分靠前)
 *   收藏与最近: "收藏" 一组 + "最近使用" 一组 (去掉已收藏的)
 *   某个 Agent: 它的收藏 / 最近置顶一组, 再一组全部模型
 */
export function pickerSections(clients: readonly AgentClientOption[], o: { tab: string; query: string; favs: readonly string[]; recents: readonly string[] }): PickSection[] {
  const favSet = new Set(o.favs);
  const row = (c: AgentClientOption, m: AgentModelOption): PickRow => ({ key: pickKey(c.id, m.id), client: c, model: m, fav: favSet.has(pickKey(c.id, m.id)) });
  const live = (keys: readonly string[]) => keys.map((k) => find(clients, k)).filter((r): r is PickRow => r !== null).map((r) => ({ ...r, fav: favSet.has(r.key) }));
  if (o.query.trim()) {
    const out: PickSection[] = [];
    for (const c of clients) {
      const rows = c.models
        .map((m) => ({ r: row(c, m), s: matchScore(c, m, o.query) }))
        .filter((x) => x.s > 0)
        .sort((a, b) => b.s - a.s || Number(b.r.fav) - Number(a.r.fav))
        .map((x) => x.r);
      if (rows.length) out.push({ id: `q:${c.id}`, title: c.name, client: c, rows });
    }
    return out;
  }
  if (o.tab === FAV_TAB) {
    const favs = live(o.favs);
    const recents = live(o.recents.filter((k) => !favSet.has(k)));
    return [
      ...(favs.length ? [{ id: "fav", title: "收藏", rows: favs }] : []),
      ...(recents.length ? [{ id: "recent", title: "最近使用", rows: recents }] : []),
    ];
  }
  const c = clients.find((x) => x.id === o.tab) ?? clients[0];
  if (!c) return [];
  const mine = (k: string) => parsePickKey(k)?.client === c.id;
  const pinned = live([...o.favs.filter(mine), ...o.recents.filter((k) => mine(k) && !favSet.has(k))]);
  // 没有模型 (读不到) 时不出空分组, 让选择器显示原因
  return [...(pinned.length ? [{ id: `pin:${c.id}`, title: "收藏与最近", client: c, rows: pinned }] : []), ...(c.models.length ? [{ id: `all:${c.id}`, title: `${c.name} · ${c.models.length} 个模型`, client: c, rows: c.models.map((m) => row(c, m)) }] : [])];
}

/** 左栏顺序: 收藏与最近 (有才出现), 再按 Agent 原顺序; ←/→ 在其中轮换 */
export function pickerTabs(clients: readonly AgentClientOption[], hasPinned: boolean): string[] {
  return [...(hasPinned ? [FAV_TAB] : []), ...clients.map((c) => c.id)];
}
export function stepTab(tabs: readonly string[], cur: string, dir: 1 | -1): string {
  if (!tabs.length) return cur;
  const i = tabs.indexOf(cur);
  return tabs[(i < 0 ? 0 : i + dir + tabs.length) % tabs.length] as string;
}

/** 选中后记一次最近使用: 挪到最前, 最多 RECENT_MAX 条 */
export const pushRecent = (list: readonly string[], k: string): string[] => [k, ...list.filter((x) => x !== k)].slice(0, RECENT_MAX);
export const toggleFav = (list: readonly string[], k: string): string[] => (list.includes(k) ? list.filter((x) => x !== k) : [...list, k]);

// 存储: localStorage[STORAGE_AG_MODEL_PICKS] = { [host]: { favs, recents } }
const EMPTY: Picks = { favs: [], recents: [] };
const changed = new Emitter<void>();
let all: Record<string, Picks> = read();
function read(): Record<string, Picks> {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_AG_MODEL_PICKS) ?? "{}") as Record<string, Picks>;
  } catch {
    return {};
  }
}
function save(host: string, p: Picks): void {
  all = { ...all, [host]: p };
  try {
    localStorage.setItem(STORAGE_AG_MODEL_PICKS, JSON.stringify(all));
  } catch {
    // 存不下就只留在内存
  }
  changed.emit();
}
if (typeof window !== "undefined")
  window.addEventListener("storage", (e) => {
    if (e.key === STORAGE_AG_MODEL_PICKS) {
      all = read();
      changed.emit();
    }
  });

export const modelPicks = {
  get: (host: string): Picks => all[host] ?? EMPTY,
  recent: (host: string, k: string) => save(host, { ...modelPicks.get(host), recents: pushRecent(modelPicks.get(host).recents, k) }),
  toggleFav: (host: string, k: string) => save(host, { ...modelPicks.get(host), favs: toggleFav(modelPicks.get(host).favs, k) }),
};

export function useModelPicks(host: string): Picks {
  return useSyncExternalStore(
    (f) => changed.on(f),
    () => modelPicks.get(host),
  );
}
