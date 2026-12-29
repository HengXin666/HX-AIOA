import type { ViewNode } from "@hx-aioa/protocol";
import { useCallback, useEffect, useRef, useState } from "react";
import { usePluginView, type ViewOpts } from "../../core/pview";
import { TXT_STALE } from "../../core/pview-cache";
import { KitError, KitLoading } from "../kit";
import {
  AccentCtx,
  accentStyle,
  ActCtx,
  NowCtx,
  OpenCtx,
  useNowTicker,
  type PvOpen,
} from "./ctx";
import { Nodes } from "./nodes";

const MUTED = "py-3 text-xs text-muted-foreground";
// 只有整页插槽的顶层段画成区块卡片; 别的插槽外框本身已是卡片
const PAGE_SLOT = "app.page";
// 没缓存时的骨架行数 (#2351 u3): 整页多画几行占住首屏
const PAGE_SKELETON_ROWS = 6;

/** 宿主外框 (如 KitPage 页头的刷新键) 拿到里面界面的重取; 界面挂上时 bind, 卸下时解绑。 */
export type PvRefresh = { bind: (f: (() => Promise<void>) | null) => void };

/** 页头刷新键用: run 重取一次, busy 期间转圈。 */
export function usePvRefresh(): { refresh: PvRefresh; run: () => void; busy: boolean } {
  const fn = useRef<(() => Promise<void>) | null>(null);
  const [busy, setBusy] = useState(false);
  const refresh = useRef<PvRefresh>({ bind: (f) => void (fn.current = f) }).current;
  const run = useCallback(() => {
    const f = fn.current;
    if (!f || busy) return;
    setBusy(true);
    void f().finally(() => setBusy(false));
  }, [busy]);
  return { refresh, run, busy };
}

function Board({
  plugin,
  view,
  opts,
  bare,
  refresh,
}: {
  plugin: string;
  view: string;
  opts: ViewOpts;
  bare?: boolean;
  refresh?: PvRefresh;
}) {
  const v = usePluginView(plugin, view, opts);
  const now = useNowTicker();
  const { reload } = v;
  useEffect(() => {
    if (!refresh) return;
    refresh.bind(reload);
    return () => refresh.bind(null);
  }, [refresh, reload]);
  if (!v.view)
    return v.loading ? (
      <KitLoading rows={opts.slot === PAGE_SLOT ? PAGE_SKELETON_ROWS : undefined} />
    ) : (
      <KitError
        title="界面没取到"
        reason={v.error ?? undefined}
        onRetry={() => void v.reload()}
      />
    );
  return (
    <ActCtx.Provider value={v.act}>
      <NowCtx.Provider value={now}>
        <AccentCtx.Provider value={v.view.accent}>
          <div
            className="@container flex min-w-0 flex-col gap-3"
            style={accentStyle(v.view.accent)}
          >
            {!bare && v.view.title && (
              <h3 className="text-sm font-medium">{v.view.title}</h3>
            )}
            {v.error && <p className={`text-xs ${v.error.startsWith(TXT_STALE) ? "text-muted-foreground" : "text-destructive"}`}>{v.error}</p>}
            <Nodes nodes={v.view.nodes} top={opts.slot === PAGE_SLOT} />
          </div>
        </AccentCtx.Provider>
      </NowCtx.Provider>
    </ActCtx.Provider>
  );
}

/**
 * 插件界面 (#209): 插件服务端给的界面, 通用渲染。工作台组件 plugin_view 由宿主在 props 写插件与界面 id;
 * 插槽 (#214) 经 opts 带上插槽, 上下文与批量接口已取到的界面, bare 时标题交给宿主外框。
 */
export function PluginView({
  plugin,
  view,
  opts = {},
  bare,
  refresh,
}: {
  plugin?: string;
  view?: string;
  opts?: ViewOpts;
  bare?: boolean;
  refresh?: PvRefresh;
}) {
  if (!plugin || !view)
    return <p className={MUTED}>这个插件界面缺少 plugin 或 view</p>;
  return (
    <Board
      key={`${plugin}/${view}/${JSON.stringify(opts.ctx ?? {})}`}
      plugin={plugin}
      view={view}
      opts={opts}
      bare={bare}
      refresh={refresh}
    />
  );
}

/** 只读的一串节点 (信息流条目的详情, #666): 没有插件接动作, 时刻照样每秒走; 链接与图片先问 onOpen。 */
export function StaticNodes({
  nodes,
  onOpen,
}: {
  nodes: ViewNode[];
  onOpen?: PvOpen;
}) {
  const now = useNowTicker();
  return (
    <NowCtx.Provider value={now}>
      <OpenCtx.Provider value={onOpen ?? null}>
        <div className="@container flex min-w-0 flex-col gap-3">
          <Nodes nodes={nodes} />
        </div>
      </OpenCtx.Provider>
    </NowCtx.Provider>
  );
}
