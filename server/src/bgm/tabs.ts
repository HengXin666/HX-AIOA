import type { BgmCollection, BgmCollectionType } from "@hx-aioa/protocol";
import { PAGE_MAX } from "./constants";
import { Lazy } from "./lazy";
import type { BgmService } from "./service";
import { SHELF_MAX } from "./shelf";

// 主页按收藏状态分页签 (对齐 Animeko 的收藏页): 五类各读一次收藏 (读穿缓存), 本地待写的状态与进度叠上去再分到各页签
export const WATCHING: BgmCollectionType = 3;
export const WATCHED: BgmCollectionType = 2;
export const WISH: BgmCollectionType = 1;
export const STATUS_TABS: readonly BgmCollectionType[] = [WATCHING, WISH, WATCHED, 4, 5];

export type Shelf = { items: BgmCollection[]; total: number; stale?: boolean; error?: string };
export type Got = { ok: true; s: Shelf } | { ok: false; e: unknown };
export type Shelves = Map<BgmCollectionType, Got>;
/** 叠加: moves 条目改到的状态, eps 条目看到的集数 (取大), local 还没写回 bgm 的条目。 */
export type Overlay = { moves: Map<number, BgmCollectionType>; eps: Map<number, number>; local: Set<number> };

// 在看沿用原来的一页 (缓存键不变), 别的类与收藏页共用一份
const limitOf = (t: BgmCollectionType) => (t === WATCHING ? PAGE_MAX : SHELF_MAX);
const cacheKey = (uid: string, t: BgmCollectionType) => `c:${uid}:${t}:${limitOf(t)}:0`;

export async function loadShelves(svc: BgmService, uid: string): Promise<Shelves> {
  const got = await Promise.all(
    STATUS_TABS.map((t) =>
      svc.collections(uid, t, limitOf(t), 0).then(
        (r): Got => ({ ok: true, s: { items: r.data.items, total: r.data.total, ...(r.stale ? { stale: true, error: r.error ?? "" } : {}) } }),
        (e: unknown): Got => ({ ok: false, e }),
      ),
    ),
  );
  return new Map(STATUS_TABS.map((t, i) => [t, got[i]!]));
}

/** 只读缓存的一份快照 (动作里用, 不出网): 写回前先拍, 写上后缓存被作废也能拼出局部替换。 */
export const snapshot = (svc: BgmService, uid: string): Promise<Shelves> => loadShelves(svc.lazily(new Lazy(uid, svc.now())), uid);

/** 本地待写的状态 (want) 与进度 (pending) 叠加; bgm 已追上的待写进度顺手清掉。 */
export function localOverlay(svc: BgmService, uid: string, got: Shelves): Overlay {
  const seen = new Map<number, number>();
  for (const g of got.values()) if (g.ok) for (const c of g.s.items) seen.set(c.subject.id, Math.max(seen.get(c.subject.id) ?? 0, c.ep));
  const o: Overlay = { moves: new Map(), eps: new Map(), local: new Set() };
  for (const w of svc.store.wants(uid)) (o.moves.set(w.subject, w.type as BgmCollectionType), o.local.add(w.subject));
  for (const p of svc.store.pending(uid)) {
    const have = seen.get(p.subject);
    if (have !== undefined && p.ep <= have) svc.store.dropPending(uid, p.subject, p.ep);
    else (o.eps.set(p.subject, p.ep), o.local.add(p.subject));
  }
  return o;
}

/** 一部番在快照里的收藏 (哪一类都算), 带上叠加后的状态与集数。 */
export function findIn(got: Shelves, o: Overlay, id: number): BgmCollection | undefined {
  for (const g of got.values()) {
    const c = g.ok ? g.s.items.find((x) => x.subject.id === id) : undefined;
    if (c) return { ...c, type: o.moves.get(id) ?? c.type, ep: Math.max(c.ep, o.eps.get(id) ?? 0) };
  }
  return undefined;
}

/** 按叠加后的状态重新分到各页签; 一部番只出现一次 (按它自己的状态), 改走的部数从总数里扣掉。 */
export function arrange(got: Shelves, o: Overlay): Shelves {
  const all = new Map<number, BgmCollection>();
  for (const g of got.values()) if (g.ok) for (const c of g.s.items) if (!all.has(c.subject.id)) all.set(c.subject.id, c);
  const moved = [...all.values()].map((c) => ({ ...c, type: o.moves.get(c.subject.id) ?? c.type, ep: Math.max(c.ep, o.eps.get(c.subject.id) ?? 0) }));
  const out: Shelves = new Map();
  for (const [t, g] of got) {
    if (!g.ok) {
      out.set(t, g);
      continue;
    }
    const items = moved.filter((c) => c.type === t);
    // 改到这一类的放最前 (刚动过的在上面)
    items.sort((a, b) => Number(o.moves.has(b.subject.id)) - Number(o.moves.has(a.subject.id)));
    const total = Math.max(items.length, g.s.total - g.s.items.length + items.length);
    out.set(t, { ok: true, s: { ...g.s, items, total } });
  }
  return out;
}

/** 写上 bgm 后把分好的各类写回缓存 (写进度会作废全部收藏缓存), 下一次重取与下一次动作直接用, 不整页转圈。 */
export function keepShelves(svc: BgmService, uid: string, got: Shelves, types: Iterable<BgmCollectionType>): void {
  const fresh = (t: BgmCollectionType) => {
    const g = got.get(t);
    return g?.ok && !g.s.stale ? g.s : null;
  };
  // 受影响的有一类没读到或是旧数据就不写, 免得一部番从缓存里消失或把旧数据当新的
  if (![...types].every(fresh)) return;
  for (const t of STATUS_TABS) {
    const s = fresh(t);
    if (s) svc.store.putCache(cacheKey(uid, t), uid, svc.now(), JSON.stringify({ total: s.total, items: s.items }));
  }
}
