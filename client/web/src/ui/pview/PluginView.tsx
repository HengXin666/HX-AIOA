import { Button } from "@hx/ui/ui/button";
import { TXT_LOADING } from "../../core/constants";
import { usePluginView, type ViewOpts } from "../../core/pview";
import { KitNotice } from "../kit";
import { ActCtx, NowCtx, useNowTicker } from "./ctx";
import { Nodes } from "./nodes";

const MUTED = "py-3 text-xs text-muted-foreground";

function Board({ plugin, view, opts, bare }: { plugin: string; view: string; opts: ViewOpts; bare?: boolean }) {
  const v = usePluginView(plugin, view, opts);
  const now = useNowTicker();
  if (!v.view)
    return v.loading ? (
      <p className={MUTED}>{TXT_LOADING}</p>
    ) : (
      <KitNotice
        tone="danger"
        action={
          <Button size="xs" variant="outline" onClick={v.reload}>
            重试
          </Button>
        }
      >
        {v.error ?? "界面没取到"}
      </KitNotice>
    );
  return (
    <ActCtx.Provider value={v.act}>
      <NowCtx.Provider value={now}>
        <div className="@container flex min-w-0 flex-col gap-3">
          {!bare && v.view.title && <h3 className="text-sm font-medium">{v.view.title}</h3>}
          {v.error && <p className="text-xs text-destructive">{v.error}</p>}
          <Nodes nodes={v.view.nodes} />
        </div>
      </NowCtx.Provider>
    </ActCtx.Provider>
  );
}

/**
 * 插件界面 (#209): 插件服务端给的界面, 通用渲染。工作台组件 plugin_view 由宿主在 props 写插件与界面 id;
 * 插槽 (#214) 经 opts 带上插槽, 上下文与批量接口已取到的界面, bare 时标题交给宿主外框。
 */
export function PluginView({ plugin, view, opts = {}, bare }: { plugin?: string; view?: string; opts?: ViewOpts; bare?: boolean }) {
  if (!plugin || !view) return <p className={MUTED}>这个插件界面缺少 plugin 或 view</p>;
  return <Board key={`${plugin}/${view}/${JSON.stringify(opts.ctx ?? {})}`} plugin={plugin} view={view} opts={opts} bare={bare} />;
}
