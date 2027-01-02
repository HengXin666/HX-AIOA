import { applyViewPatch, isInAppHref, pluginViewFetchedPath, pluginViewPath, QUERY_SLOT, QUERY_SLOT_CTX, QUERY_VIEW_FEATS, QUERY_VIEW_NET, QUERY_VIEW_PATCH, VIEW_NET_ON, VIEW_PATCH_ON, type PluginView, type SlotId, type ViewAction, type ViewReply } from "@hx-aioa/protocol";
import { useCallback, useEffect, useRef, useState } from "react";
import { kitCopy, kitToast } from "../ui/kit/feedback";
import { api, apiRaw, currentUser } from "./auth";
import { cacheGet, cachePut } from "./cache";
import { link } from "./link";
import { freshFetches, pullOne } from "./pview-net";
import { optimisticStart, optimisticUndo, pviewKey, pviewMergeAt, pviewOpen, type PvCached, type PvPaged, type PvStore } from "./pview-cache";
import { shareView } from "./pview-merge";
import { SECOND, toastKind, WEB_VF, type FormValues } from "./pview-fmt";

// 数据变化后等一下再重取: 采集一轮会连着写好几个集合
const DATA_DEBOUNCE_MS = 600;
const TXT_UNDONE = "没写上, 已退回";
const errOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

export type ViewState = { view: PluginView | null; error: string | null; loading: boolean };
// page: 手上这份属于哪页 (宿主按它换节点树); stale: 切了子页, 新页还没到, 手上画的是上一页 (#2623)
export type ViewApi = ViewState & { page: string; stale: boolean; act: (a: ViewAction, form?: FormValues) => Promise<boolean>; reload: () => Promise<void> };

const HEADER_IF_NONE_MATCH = "If-None-Match";
// 上一份界面存 IndexedDB (#2351 u3), 退出登录随整库清掉
const idb: PvStore = { get: (k) => cacheGet<PvCached>(k), put: (k, v) => cachePut(k, v) };

/**
 * 一个插件界面 (#209): 取插件服务端拼好的界面; 界面写了 refresh.data 就在本插件数据变化 (pdata_sync) 后重取, everySec 定时重取;
 * 动作 POST 回插件, 回包的界面直接换上 (没写 refresh 的, 如编辑表单, 就停在那里不被刷新冲掉)。
 */
export type ViewOpts = { slot?: SlotId; ctx?: Record<string, string>; initial?: PluginView };

/** 经插槽打开 (#214) 时带上插槽与上下文, 插件按位置画, 动作也回到同一位置。 */
// net=1 (#1097): 告诉插件 Web 会按界面的 fetch 用浏览器直连, 插件就不必等服务端出网; patch=1 (#2283): Web 认得回包的局部替换; vf (#2351): 画得了的新节点
function pathOf(plugin: string, view: string, o: ViewOpts): string {
  const q = new URLSearchParams({ [QUERY_VIEW_NET]: VIEW_NET_ON, [QUERY_VIEW_PATCH]: VIEW_PATCH_ON, [QUERY_VIEW_FEATS]: WEB_VF, ...(o.slot ? { [QUERY_SLOT]: o.slot } : {}), ...(o.slot && o.ctx && Object.keys(o.ctx).length ? { [QUERY_SLOT_CTX]: JSON.stringify(o.ctx) } : {}) });
  return `${pluginViewPath(plugin, view)}?${q}`;
}

// 认得某些去向的宿主 (如待办详情就地开抽屉): 返回 true 表示已处理, 不再改 hash
const goHooks = new Set<(href: string) => boolean>();
/** 登记一个去向处理器, 返回注销函数。 */
export function onGo(f: (href: string) => boolean): () => void {
  goHooks.add(f);
  return () => void goHooks.delete(f);
}

/** 动作回包的 go (#1311): 先给登记的处理器, 都不认时站内地址改 hash (同点站内链接), 外链开新标签页。 */
export function goTo(href: string): void {
  for (const f of goHooks) if (f(href)) return;
  if (isInAppHref(href)) location.hash = href.slice(1);
  else window.open(href, "_blank", "noopener");
}

// 页面不可见时不定时重取 (#214 额度)
function useVisible(): boolean {
  const [on, setOn] = useState(() => document.visibilityState !== "hidden");
  useEffect(() => {
    const f = () => setOn(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", f);
    return () => document.removeEventListener("visibilitychange", f);
  }, []);
  return on;
}

export function usePluginView(plugin: string, view: string, opts: ViewOpts = {}): ViewApi {
  const path = pathOf(plugin, view, opts);
  const uid = currentUser()?.id ?? "";
  // page 认页 (含子路径 ctx), 没账号时也分得清; key 只在有账号时读写缓存
  const page = pviewKey(uid, plugin, view, opts.slot, opts.ctx);
  const key = uid ? page : "";
  const [st, set] = useState<PvPaged>(() => (opts.initial ? { view: opts.initial, error: null, loading: false, page } : { view: null, error: null, loading: true, page }));
  const visible = useVisible();
  const first = useRef(!!opts.initial);
  const cur = useRef(st.view);
  cur.current = st.view;
  // 发请求时记下页, 回来时页已换就丢掉 (旧页的回包不盖新页)
  const pageRef = useRef(page);
  pageRef.current = page;
  const shownRef = useRef(st.page);
  shownRef.current = st.page;
  const live = st.page === page;
  // 网络来的界面才存; 乐观那份不存, 等回包
  const keep = useCallback((v: PluginView) => void (key && idb.put(key, { view: v, etag: null, at: Date.now() })), [key]);
  const reload = useCallback(
    () =>
      pviewOpen(
        key ? idb : null,
        key,
        async (etag) => {
          const r = await apiRaw<PluginView>(path, etag ? { headers: { [HEADER_IF_NONE_MATCH]: etag } } : {});
          return { status: r.status, view: r.data, etag: r.etag };
        },
        (f) => pageRef.current === page && set((s) => pviewMergeAt(s, f, page)),
      ),
    [path, key, page],
  );
  // 回包换界面: view 与手上的结构共享 (没变的节点不重画, 滚动与折叠照旧); 只有 patch 时按 key 原地换节点, 找不到 key 才重取; at 是发请求时的页
  const take = useCallback(
    (r: ViewReply, at: string) => {
      if (at !== pageRef.current) return;
      const base = shownRef.current === at ? cur.current : null;
      if (r.view) {
        const next = shareView(base, r.view);
        cur.current = next;
        shownRef.current = at;
        keep(next);
        return set({ view: next, error: null, loading: false, page: at });
      }
      if (!r.patch?.length) return;
      const next = base && applyViewPatch(base, r.patch);
      if (!next) return void reload();
      cur.current = next;
      shownRef.current = at;
      keep(next);
      set({ view: next, error: null, loading: false, page: at });
    },
    [reload, keep],
  );
  useEffect(() => {
    // 插槽批量接口已经给了界面的, 第一次不再取
    if (first.current) {
      first.current = false;
      if (opts.initial) keep(opts.initial);
    } else void reload();
  }, [reload]);
  const onData = !!st.view?.refresh?.data;
  useEffect(() => {
    if (!onData) return;
    let t: ReturnType<typeof setTimeout> | undefined;
    const off = link.frames.on((f) => {
      // 带 owner 的是别人共享给我的那份变了 (#204): 共享来的界面 (如共享给我的待办, #1362) 同样要重取
      if (f.t !== "pdata_sync" || f.plugin !== plugin) return;
      clearTimeout(t);
      t = setTimeout(() => void reload(), DATA_DEBOUNCE_MS);
    });
    return () => {
      off();
      clearTimeout(t);
    };
  }, [onData, plugin, reload]);
  // 界面要客户端直连的请求各自取, 取到一条交回一条, 回包的界面直接换上; 慢的只慢它那一块
  const started = useRef(new Set<string>());
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const asks = st.view?.fetch;
  const startedFor = useRef(st.page);
  useEffect(() => {
    // 上一页的直连请求不在新页发; 新页到了重新记
    if (!live) return;
    if (startedFor.current !== page) {
      startedFor.current = page;
      started.current = new Set();
    }
    const at = page;
    const done = `${pluginViewFetchedPath(plugin, view)}?${new URLSearchParams({ [QUERY_VIEW_NET]: VIEW_NET_ON, [QUERY_VIEW_FEATS]: WEB_VF })}`;
    for (const f of freshFetches(asks, started.current))
      void pullOne(f)
        .then((got) => api<ViewReply>(done, { method: "POST", body: JSON.stringify(got) }))
        .then((r) => alive.current && take(r, at))
        .catch((e: unknown) => alive.current && at === pageRef.current && set((s) => ({ ...s, error: errOf(e) })));
  }, [asks, live, page, plugin, view, take]);
  const every = st.view?.refresh?.everySec;
  useEffect(() => {
    if (!every || !visible) return;
    const id = setInterval(() => void reload(), every * SECOND);
    return () => clearInterval(id);
  }, [every, reload, visible]);
  const act = useCallback(
    async (a: ViewAction, form?: FormValues) => {
      // 切子页途中画的是上一页, 它的按钮不往新页发
      const at = pageRef.current;
      if (shownRef.current !== at) return false;
      // 点下先套 optimistic 补丁 (ui.pview.optimistic 的 core:), 回包覆盖, 失败退回并给重试
      const o = optimisticStart(cur.current, a);
      if (o) {
        cur.current = o.shown;
        set((s) => ({ ...s, view: o.shown }));
      }
      try {
        const r = await api<ViewReply>(path, { method: "POST", body: JSON.stringify({ call: a.call, ...(a.args ? { args: a.args } : {}), ...(form ? { form } : {}) }) });
        take(r, at);
        if (o && !r.view && !r.patch?.length && cur.current && at === pageRef.current) keep(cur.current);
        if (r.copy) await kitCopy(r.copy);
        // 1.13 toastx: 语气与一个撤销动作 (撤销照常经 act 执行)
        if (r.toast) kitToast[toastKind(r)](r.toast, r.undo ? { undo: () => void actRef.current?.(r.undo!) } : undefined);
        if (r.go) goTo(r.go);
        return true;
      } catch (e) {
        if (o && at === pageRef.current) {
          const back = optimisticUndo(cur.current, o);
          if (back) {
            cur.current = back;
            set((s) => ({ ...s, view: back }));
          } else void reload();
        }
        kitToast.error(o ? `${TXT_UNDONE}: ${errOf(e)}` : errOf(e), o ? { retry: () => void actRef.current?.(a, form) } : undefined);
        return false;
      }
    },
    [path, take, keep, reload],
  );
  const actRef = useRef<typeof act | null>(null);
  actRef.current = act;
  return { view: st.view, error: st.error, loading: st.loading, page: st.page, stale: !live && !!st.view, act, reload };
}
