import { applyViewPatch, type PluginView, type SlotId, type ViewAction, type ViewPatch } from "@hx-aioa/protocol";
import { shareView } from "./pview-merge";

// 插件界面秒开与乐观 (#2351 u3) 的纯逻辑, 不碰浏览器: 存取经 PvStore 注入, 自测用内存表
// 切点 ui.pview.cache (入参: 账号, 插件, 界面, ctx; 结果: 先画哪份), core: 是本机缓存 + ETag 校对 (#578 P4 落地时按 id 包)
// 切点 ui.pview.optimistic (入参: 动作与它的补丁; 结果: 点下先显示的界面), core: 是按 key 套补丁, 回包覆盖, 失败退回

const KEY_PREFIX = "pview";
const STATUS_NOT_MODIFIED = 304;
export const TXT_STALE = "没连上, 显示的是上次的内容";

export type PvCached = { view: PluginView; etag: string | null; at: number };
export type PvStore = { get: (key: string) => Promise<PvCached | undefined>; put: (key: string, v: PvCached) => Promise<unknown> };
export type PvFetched = { status: number; view: PluginView | null; etag: string | null };
export type PvFrame = { view: PluginView | null; from: "cache" | "net" | "none"; error: string | null; loading: boolean };

/** 缓存键: (账号, 插件, 界面, 插槽, ctx); ctx 按键名排序, 同一位置同一把键。 */
export function pviewKey(uid: string, plugin: string, view: string, slot?: SlotId, ctx?: Record<string, string>): string {
  const c = ctx ? Object.keys(ctx).sort().map((k) => [k, ctx[k]]) : [];
  return `${KEY_PREFIX}:${uid}:${plugin}/${view}:${slot ?? ""}:${JSON.stringify(c)}`;
}

const errOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * 进页: 先读缓存给第一帧 (有就画上次的), 再带 ETag 取新的; 304 留着缓存那份, 200 换上并存, 失败时有缓存就留着它并标离线。
 * emit 依次收到每一帧; 没账号 (uid 空) 不读不存, 只走网络。
 */
export async function pviewOpen(store: PvStore | null, key: string, pull: (etag: string | null) => Promise<PvFetched>, emit: (f: PvFrame) => void, now: () => number = Date.now): Promise<void> {
  const hit = store ? await store.get(key).catch(() => undefined) : undefined;
  if (hit) emit({ view: hit.view, from: "cache", error: null, loading: true });
  try {
    const r = await pull(hit?.etag ?? null);
    if (r.status === STATUS_NOT_MODIFIED && hit) return emit({ view: hit.view, from: "cache", error: null, loading: false });
    if (!r.view) throw new Error(`界面没取到 (${r.status})`);
    emit({ view: r.view, from: "net", error: null, loading: false });
    await store?.put(key, { view: r.view, etag: r.etag, at: now() }).catch(() => undefined);
  } catch (e) {
    emit(hit ? { view: hit.view, from: "cache", error: `${TXT_STALE} (${errOf(e)})`, loading: false } : { view: null, from: "none", error: errOf(e), loading: false });
  }
}

/** 动作写的乐观补丁 (u0 契约 ViewAction.optimistic); 老协议没有这个字段时为空。 */
export const optimisticOf = (a: ViewAction): readonly ViewPatch[] => (a as ViewAction & { optimistic?: ViewPatch[] }).optimistic ?? [];

export type PvOptimistic = { shown: PluginView; before: PluginView };

/** 点下先套补丁: 有 key 对不上就不套 (照旧等回包), 返回先显示的界面与退回用的原样。 */
export function optimisticStart(cur: PluginView | null, a: ViewAction): PvOptimistic | null {
  const p = optimisticOf(a);
  if (!cur || !p.length) return null;
  const shown = applyViewPatch(cur, p);
  return shown ? { shown, before: cur } : null;
}

/** 失败退回: 界面还是乐观那份就换回原样; 期间被别的回包或重取换过, 原样已经旧了, 交给调用方重取 (返回 null)。 */
export function optimisticUndo(cur: PluginView | null, o: PvOptimistic): PluginView | null {
  return cur === o.shown ? o.before : null;
}

export type PvShown = { view: PluginView | null; error: string | null; loading: boolean };

/** 把一帧并进当前显示: 已有界面时缓存帧不盖它 (缓存只比它旧), 出错时留着手上的; 只有手上空着才用缓存。 */
export function pviewMerge(s: PvShown, f: PvFrame): PvShown {
  if (f.from === "net") return { view: f.view, error: null, loading: false };
  if (s.view && s.view !== f.view) return { view: s.view, error: f.error, loading: f.loading && s.loading };
  return { view: f.view ?? s.view, error: f.error, loading: f.loading };
}

export type PvPaged = PvShown & { page: string };

/**
 * 按页并帧 (#2623): page 是这一帧所属的缓存键。同一页时照 pviewMerge 并, 新界面与手上的结构共享 (没变的节点不重画);
 * 切了子页时别页的缓存帧直接换上, 没缓存就留着旧页等网络那帧, 取不到才报错。
 */
export function pviewMergeAt(s: PvPaged, f: PvFrame, page: string): PvPaged {
  if (s.page !== page) {
    if (f.view) return { view: f.view, error: f.error, loading: f.loading, page };
    return f.loading ? s : { view: null, error: f.error, loading: false, page };
  }
  const m = pviewMerge(s, f);
  return { ...m, view: m.view && shareView(s.view, m.view), page };
}
