import type { ViewNode } from "@hx-aioa/protocol";
import { usePluginView, type ViewOpts } from "../../core/pview";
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

function Board({
  plugin,
  view,
  opts,
  bare,
}: {
  plugin: string;
  view: string;
  opts: ViewOpts;
  bare?: boolean;
}) {
  const v = usePluginView(plugin, view, opts);
  const now = useNowTicker();
  if (!v.view)
    return v.loading ? (
      <KitLoading />
    ) : (
      <KitError
        title="界面没取到"
        reason={v.error ?? undefined}
        onRetry={v.reload}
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
            {v.error && <p className="text-xs text-destructive">{v.error}</p>}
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
}: {
  plugin?: string;
  view?: string;
  opts?: ViewOpts;
  bare?: boolean;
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
