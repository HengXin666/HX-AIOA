import {
  orderPanels,
  PANEL_SPAN,
  panelSizeOf,
  type SpaceWithState,
} from "@hx-aioa/protocol";
import { LayoutGrid } from "lucide-react";
import { useEffect, useState } from "react";
import { useVisible } from "../../app/hooks";
import { link as hub } from "../../core/link";
import { spaceData, spaceIcon } from "../../core/spaces";
import { PageHeader } from "../kit/Panes";
import { KitBlock, KitQuiet } from "../kit";
import { NavIcon } from "../shell/NavIcon";
import { ItemView, OWN_HEAD, seriesKey, type Source } from "./items";
import { TodoSpace, wholeTodo } from "./TodoSpace";
import { CloudAgentSpace, wholeCloudAgent } from "../cloudagent/CloudAgentSpace";

const MIN_POLL_SEC = 60;
const MS = 1000;
const SERIES_MAX = 60;
// 4 列网格的列宽类 (Tailwind 要写全名才会生成)
const SPAN_CLASS: Record<number, string> = {
  1: "md:col-span-1 xl:col-span-1",
  2: "md:col-span-2 xl:col-span-2",
  3: "md:col-span-2 xl:col-span-3",
  4: "md:col-span-2 xl:col-span-4",
};

// 一个插件空间 (#167): 按用户排序与尺寸铺 4 列网格, 窄了收成 2 列 / 1 列; 数据按面板最短刷新间隔轮询, 推送帧到了立刻再取
export function SpaceBoard({ space }: { space: SpaceWithState }) {
  // 整个空间只有一个待办组件 (点子待办插件, #170): 直接整页看板, 不套面板网格
  if (wholeTodo(space)) return <TodoSpace space={space} />;
  // 云 Agent 网关插件 (#187): 手写整页, 不套面板网格
  if (wholeCloudAgent(space)) return <CloudAgentSpace space={space} />;
  return <Grid space={space} />;
}

function Grid({ space }: { space: SpaceWithState }) {
  const src = useSpaceSource(space);
  const panels = orderPanels(space).filter(
    (p) => !space.state?.hiddenPanels?.includes(p.id),
  );
  return (
    <div className="flex h-full min-h-0 w-full flex-col">
      <PageHeader
        title={
          <span className="flex items-center gap-2">
            <NavIcon icon={spaceIcon(space)} fallback={LayoutGrid} />
            {space.title}
          </span>
        }
        sub={space.origin ? `来自 ${space.origin}` : undefined}
      />
      <div className="min-h-0 flex-1 overflow-y-auto">
        {panels.length === 0 ? (
          <KitQuiet icon={<LayoutGrid />}>这个空间还没有面板</KitQuiet>
        ) : (
          <div className="grid grid-cols-1 gap-4 p-4 md:grid-cols-2 xl:grid-cols-4">
            {panels.map((p) => (
              <div
                key={p.id}
                className={`min-w-0 ${SPAN_CLASS[PANEL_SPAN[panelSizeOf(space, p)]]}`}
              >
                {ownHead(p) ? (
                  // 自带页头的插件界面 (点子待办 "接下来", #1160): 不套卡片, 标题与按钮由宿主画 (同安卓 PanelCard)
                  <ItemView space={space} item={p.items[0]!} src={src} />
                ) : (
                  <KitBlock
                    title={p.title}
                    icon={<NavIcon icon={p.icon} fallback={LayoutGrid} />}
                  >
                    {p.items.map((it) => (
                      <ItemView key={it.id} space={space} item={it} src={src} />
                    ))}
                  </KitBlock>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** 面板只有一个自带页头的插件界面 (宿主给它画标题与按钮)。 */
const ownHead = (p: SpaceWithState["panels"][number]) => p.items.length === 1 && p.items[0]!.type === "plugin_view" && OWN_HEAD.has(String(p.items[0]!.props?.plugin));

function pollSec(space: SpaceWithState): number {
  const secs = space.panels.flatMap((p) =>
    p.refresh.mode === "interval" ? [p.refresh.everySec] : [],
  );
  return secs.length ? Math.max(MIN_POLL_SEC, Math.min(...secs)) : MIN_POLL_SEC;
}

function useSpaceSource(space: SpaceWithState): Source {
  const visible = useVisible();
  const [src, setSrc] = useState<Source>({
    values: [],
    series: {},
    events: [],
    ready: false,
  });
  useEffect(() => {
    setSrc({ values: [], series: {}, events: [], ready: false });
  }, [space.id]);
  useEffect(() => {
    if (!visible) return;
    let alive = true;
    const load = () =>
      void spaceData(space.id).then(
        (d) => {
          if (!alive || !d) return;
          setSrc((s) => {
            const series = { ...s.series };
            for (const v of d.values) {
              const k = seriesKey(v.subject, v.field);
              series[k] = [...(series[k] ?? []), v.value].slice(-SERIES_MAX);
            }
            return { values: d.values, series, events: d.events, ready: true };
          });
        },
        () => alive && setSrc((s) => ({ ...s, ready: true })),
      );
    load();
    const t = setInterval(load, pollSec(space) * MS);
    const off = hub.frames.on((f) => {
      if (f.t === "space_update" && f.id === space.id) load();
    });
    return () => {
      alive = false;
      clearInterval(t);
      off();
    };
  }, [space, visible]);
  return src;
}
