import {
  orderPanels,
  PANEL_SPAN,
  panelSizeOf,
  type HostPageIn,
  type SpaceWithState,
} from "@hx-aioa/protocol";
import { LayoutGrid, Puzzle } from "lucide-react";
import { useEffect, useState, type ComponentType } from "react";
import { useVisible } from "../../app/hooks";
import { link as hub } from "../../core/link";
import { spaceData, spaceIcon } from "../../core/spaces";
import { PageHeader } from "../kit/Panes";
import { KitBlock, KitQuiet } from "../kit";
import { NavIcon } from "../shell/NavIcon";
import { ItemView, seriesKey, type Source } from "./items";
import { CloudAgentSpace } from "../cloudagent/CloudAgentSpace";
import { MailSpace } from "../chat/mail/MailSpace";
import { useSlotMounts, type MountItem } from "../../core/slots";
import { spacePageOf } from "../../core/space-mounts";
import { KitLoading, KitPage } from "../kit";
import { PluginView } from "../pview/PluginView";
import { FrontendGate } from "../pview/FrontendGate";
import { WIDGETS_SPACE } from "../../core/nav";
import { SpaceActions } from "./SpaceActions";

// 插件空间整页挂的宿主原生页 (#1359, 插槽 space.page): 漏登记 tsc 报错
const SPACE_PAGE_VIEWS = {
  "cloud-agent.space": CloudAgentSpace,
  "mail.space": MailSpace,
} satisfies Record<HostPageIn<"space.page">, ComponentType<{ space: SpaceWithState }>>;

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
  return <PluginSpace space={space} />;
}

// 插件带了 space.page 的自带前端 (#2624) 就整页是它的 iframe (回落时画清单的 fallback 界面);
// 否则插件在 space.page 挂了整页 (云 Agent 网关 #187 是宿主原生页) 就整页画它, 再否则面板网格
function PluginSpace({ space }: { space: SpaceWithState }) {
  const plugin = space.id.startsWith(WIDGETS_SPACE) ? space.id.slice(WIDGETS_SPACE.length) : undefined;
  const icon = <NavIcon icon={spaceIcon(space)} fallback={Puzzle} />;
  return (
    <FrontendGate
      plugin={plugin}
      slot="space.page"
      frame={(body, d) => (
        <KitPage title={space.title} sub={d.title === space.title ? undefined : d.title} icon={icon} actions={<SpaceActions space={space} />} fill>
          {body}
        </KitPage>
      )}
      views={(view) =>
        view && plugin ? (
          <KitPage title={space.title} icon={icon} actions={<SpaceActions space={space} />}>
            <PluginView plugin={plugin} view={view} bare opts={{ slot: "space.page" }} />
          </KitPage>
        ) : (
          <MountedSpace space={space} />
        )
      }
    />
  );
}

// 挂载没取到前不先画网格
function MountedSpace({ space }: { space: SpaceWithState }) {
  const { items, ready } = useSlotMounts("space.page");
  const m = spacePageOf(space.id, items);
  if (!m) return ready ? <Grid space={space} /> : <KitLoading />;
  return <WholePage space={space} m={m} />;
}

function WholePage({ space, m }: { space: SpaceWithState; m: MountItem }) {
  const Host = m.host ? SPACE_PAGE_VIEWS[m.host as HostPageIn<"space.page">] : undefined;
  if (Host) return <Host space={space} />;
  return (
    <KitPage title={m.title} sub={m.summary} icon={<NavIcon icon={m.icon ?? spaceIcon(space)} fallback={Puzzle} />}>
      <PluginView plugin={m.plugin} view={m.view} bare opts={{ slot: "space.page" }} />
    </KitPage>
  );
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
        actions={<SpaceActions space={space} />}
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
                <KitBlock
                  title={p.title}
                  icon={<NavIcon icon={p.icon} fallback={LayoutGrid} />}
                >
                  {p.items.map((it) => (
                    <ItemView key={it.id} space={space} item={it} src={src} />
                  ))}
                </KitBlock>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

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
