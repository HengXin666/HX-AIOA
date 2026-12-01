import { pluginViewPath, QUERY_SLOT, QUERY_SLOT_CTX, type PluginView, type SlotId, type ViewAction, type ViewReply } from "@hx-aioa/protocol";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { api } from "./auth";
import { link } from "./link";
import { SECOND, type FormValues } from "./pview-fmt";

// 数据变化后等一下再重取: 采集一轮会连着写好几个集合
const DATA_DEBOUNCE_MS = 600;
const errOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

export type ViewState = { view: PluginView | null; error: string | null; loading: boolean };
export type ViewApi = ViewState & { act: (a: ViewAction, form?: FormValues) => Promise<boolean>; reload: () => void };

/**
 * 一个插件界面 (#209): 取插件服务端拼好的界面; 界面写了 refresh.data 就在本插件数据变化 (pdata_sync) 后重取, everySec 定时重取;
 * 动作 POST 回插件, 回包的界面直接换上 (没写 refresh 的, 如编辑表单, 就停在那里不被刷新冲掉)。
 */
export type ViewOpts = { slot?: SlotId; ctx?: Record<string, string>; initial?: PluginView };

/** 经插槽打开 (#214) 时带上插槽与上下文, 插件按位置画, 动作也回到同一位置。 */
function pathOf(plugin: string, view: string, o: ViewOpts): string {
  const base = pluginViewPath(plugin, view);
  if (!o.slot) return base;
  const q = new URLSearchParams({ [QUERY_SLOT]: o.slot, ...(o.ctx && Object.keys(o.ctx).length ? { [QUERY_SLOT_CTX]: JSON.stringify(o.ctx) } : {}) });
  return `${base}?${q}`;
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
  const [st, set] = useState<ViewState>(() => (opts.initial ? { view: opts.initial, error: null, loading: false } : { view: null, error: null, loading: true }));
  const visible = useVisible();
  const first = useRef(!!opts.initial);
  const reload = useCallback(() => {
    api<PluginView>(path)
      .then((v) => set({ view: v, error: null, loading: false }))
      .catch((e: unknown) => set((s) => ({ ...s, error: errOf(e), loading: false })));
  }, [path]);
  useEffect(() => {
    // 插槽批量接口已经给了界面的, 第一次不再取
    if (first.current) first.current = false;
    else reload();
  }, [reload]);
  const onData = !!st.view?.refresh?.data;
  useEffect(() => {
    if (!onData) return;
    let t: ReturnType<typeof setTimeout> | undefined;
    const off = link.frames.on((f) => {
      if (f.t !== "pdata_sync" || f.plugin !== plugin || f.owner) return;
      clearTimeout(t);
      t = setTimeout(reload, DATA_DEBOUNCE_MS);
    });
    return () => {
      off();
      clearTimeout(t);
    };
  }, [onData, plugin, reload]);
  const every = st.view?.refresh?.everySec;
  useEffect(() => {
    if (!every || !visible) return;
    const id = setInterval(reload, every * SECOND);
    return () => clearInterval(id);
  }, [every, reload, visible]);
  const act = useCallback(
    async (a: ViewAction, form?: FormValues) => {
      try {
        const r = await api<ViewReply>(path, { method: "POST", body: JSON.stringify({ call: a.call, ...(a.args ? { args: a.args } : {}), ...(form ? { form } : {}) }) });
        if (r.view) set({ view: r.view, error: null, loading: false });
        if (r.copy) await navigator.clipboard.writeText(r.copy).catch(() => toast.error("复制失败, 浏览器不让写剪贴板"));
        if (r.toast) toast.success(r.toast);
        return true;
      } catch (e) {
        toast.error(errOf(e));
        return false;
      }
    },
    [path],
  );
  return { ...st, act, reload };
}
