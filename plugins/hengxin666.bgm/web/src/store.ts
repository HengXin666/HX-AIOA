// 前端状态: 一张按 subject.id 的条目表 + 几条只存 id 的列表。
// 卡片只订阅自己那一条 (useItem), 列表只订阅 id 数组 (useList); 合并时内容没变就保留原引用, React 因此只重画变了的那张卡。
import { useSyncExternalStore } from "react";
import type { BgmCollection, BgmCollectionType } from "@hx-aioa/protocol";

export const SHELVES = [3, 1, 2] as const satisfies readonly BgmCollectionType[];
export type Shelf = (typeof SHELVES)[number];
export type ListKey = Shelf | "today";
export type ListState = { ids: number[]; total: number; status: "idle" | "loading" | "ready" | "error"; error?: string; loadingMore?: boolean };

const EMPTY: ListState = { ids: [], total: 0, status: "idle" };

const items = new Map<number, BgmCollection>();
const lists = new Map<ListKey, ListState>();
const listeners = new Set<() => void>();
// 正在写的条目: 写完之前, 重取回来的旧值不盖掉本地的乐观值
const writing = new Map<number, number>();

function emit() {
  for (const l of listeners) l();
}
function subscribe(l: () => void) {
  listeners.add(l);
  return () => void listeners.delete(l);
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export const store = {
  item: (id: number) => items.get(id),
  list: (key: ListKey) => lists.get(key) ?? EMPTY,

  /** 改一条; 内容没变不换引用, 不通知。 */
  put(c: BgmCollection, force = false) {
    const id = c.subject.id;
    if (!force && writing.has(id)) return false;
    const old = items.get(id);
    if (old && same(old, c)) return false;
    items.set(id, c);
    return true;
  },
  patch(id: number, fn: (c: BgmCollection) => BgmCollection) {
    const old = items.get(id);
    if (!old) return;
    items.set(id, fn(old));
    emit();
  },
  setList(key: ListKey, next: Partial<ListState>) {
    const old = lists.get(key) ?? EMPTY;
    const merged = { ...old, ...next };
    if (next.ids && same(old.ids, next.ids)) merged.ids = old.ids;
    if (same(old, merged)) return;
    lists.set(key, merged);
    emit();
  },
  /** 一批新取回的条目并进列表: 已有的 id 保持原顺序 (不让卡片在手底下跳), 新出现的排到前面, 不在了的拿掉。 */
  merge(key: ListKey, fresh: BgmCollection[], total: number, replaceAll: boolean) {
    let changed = false;
    for (const c of fresh) changed = store.put(c) || changed;
    const old = store.list(key).ids;
    const freshIds = fresh.map((c) => c.subject.id);
    let ids: number[];
    if (!replaceAll) ids = [...old, ...freshIds.filter((id) => !old.includes(id))];
    else if (old.length === 0) ids = freshIds;
    else {
      const keep = new Set(freshIds);
      // 正在写的条目 (比如刚改了状态挪进来的) 重取时可能还没出现在服务端的列表里, 先留着
      for (const id of old) if (writing.has(id)) keep.add(id);
      ids = [...freshIds.filter((id) => !old.includes(id)), ...old.filter((id) => keep.has(id))];
    }
    store.setList(key, { ids, total: Math.max(total, ids.length), status: "ready", error: undefined, loadingMore: false });
    if (changed) emit();
  },
  /** 乐观地把一条从一个列表挪到另一个, 返回撤回函数。 */
  move(id: number, from: ListKey | null, to: ListKey | null) {
    const before = new Map<ListKey, ListState>();
    const edit = (key: ListKey, fn: (ids: number[]) => number[], delta: number) => {
      const s = store.list(key);
      before.set(key, s);
      lists.set(key, { ...s, ids: fn(s.ids), total: Math.max(0, s.total + delta) });
    };
    if (from && from !== to && store.list(from).ids.includes(id)) edit(from, (ids) => ids.filter((x) => x !== id), -1);
    if (to && from !== to && !store.list(to).ids.includes(id)) edit(to, (ids) => [id, ...ids], 1);
    emit();
    return () => {
      for (const [k, s] of before) lists.set(k, s);
      emit();
    };
  },
  begin(id: number) {
    writing.set(id, (writing.get(id) ?? 0) + 1);
  },
  end(id: number) {
    const n = (writing.get(id) ?? 1) - 1;
    if (n <= 0) writing.delete(id);
    else writing.set(id, n);
  },
  emit,
};

export function useItem(id: number) {
  return useSyncExternalStore(subscribe, () => items.get(id));
}
export function useList(key: ListKey) {
  return useSyncExternalStore(subscribe, () => lists.get(key) ?? EMPTY);
}
