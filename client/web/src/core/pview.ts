import { pluginViewPath, type PluginView, type ViewAction, type ViewReply } from "@hx-aioa/protocol";
import { useCallback, useEffect, useState } from "react";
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
export function usePluginView(plugin: string, view: string): ViewApi {
  const path = pluginViewPath(plugin, view);
  const [st, set] = useState<ViewState>({ view: null, error: null, loading: true });
  const reload = useCallback(() => {
    api<PluginView>(path)
      .then((v) => set({ view: v, error: null, loading: false }))
      .catch((e: unknown) => set((s) => ({ ...s, error: errOf(e), loading: false })));
  }, [path]);
  useEffect(reload, [reload]);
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
    if (!every) return;
    const id = setInterval(reload, every * SECOND);
    return () => clearInterval(id);
  }, [every, reload]);
  const act = useCallback(
    async (a: ViewAction, form?: FormValues) => {
      try {
        const r = await api<ViewReply>(path, { method: "POST", body: JSON.stringify({ call: a.call, ...(a.args ? { args: a.args } : {}), ...(form ? { form } : {}) }) });
        if (r.view) set({ view: r.view, error: null, loading: false });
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
