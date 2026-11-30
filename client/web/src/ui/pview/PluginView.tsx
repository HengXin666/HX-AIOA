import { Alert, AlertDescription } from "@hx/ui/ui/alert";
import { Button } from "@hx/ui/ui/button";
import { TXT_LOADING } from "../../core/constants";
import { usePluginView } from "../../core/pview";
import { ActCtx, NowCtx, useNowTicker } from "./ctx";
import { Nodes } from "./nodes";

const MUTED = "py-3 text-xs text-muted-foreground";

function Board({ plugin, view }: { plugin: string; view: string }) {
  const v = usePluginView(plugin, view);
  const now = useNowTicker();
  if (!v.view)
    return v.loading ? (
      <p className={MUTED}>{TXT_LOADING}</p>
    ) : (
      <Alert variant="destructive">
        <AlertDescription className="flex items-center gap-2">
          <span className="min-w-0 flex-1 break-all">{v.error ?? "界面没取到"}</span>
          <Button size="xs" variant="outline" onClick={v.reload}>
            重试
          </Button>
        </AlertDescription>
      </Alert>
    );
  return (
    <ActCtx.Provider value={v.act}>
      <NowCtx.Provider value={now}>
        <div className="@container flex min-w-0 flex-col gap-3">
          {v.view.title && <h3 className="text-sm font-medium">{v.view.title}</h3>}
          {v.error && <p className="text-xs text-destructive">{v.error}</p>}
          <Nodes nodes={v.view.nodes} />
        </div>
      </NowCtx.Provider>
    </ActCtx.Provider>
  );
}

/** 工作台组件 plugin_view (#209): 插件服务端给的界面, 通用渲染; 插件与界面 id 由宿主写在 props 里。 */
export function PluginView({ plugin, view }: { plugin?: string; view?: string }) {
  if (!plugin || !view) return <p className={MUTED}>这个插件界面缺少 plugin 或 view</p>;
  return <Board key={`${plugin}/${view}`} plugin={plugin} view={view} />;
}
