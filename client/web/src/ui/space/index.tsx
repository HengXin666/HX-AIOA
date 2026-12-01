import type { SpaceWithState } from "@hx-aioa/protocol";
import { Card } from "@hx/ui/ui/card";
import { Switch } from "@hx/ui/ui/switch";
import { LayoutGrid, Puzzle } from "lucide-react";
import { lazy, Suspense } from "react";
import { useUser } from "../../app/hooks";
import { link, nav } from "../../app/router";
import { setSpaceState, spaceIcon, useSpaces } from "../../core/spaces";
import { EmptyState, PageHeader } from "../kit/Panes";
import type { AreaProps } from "../Shell";
import { NavIcon } from "../shell/NavIcon";
import { PAGE_SEG, PluginPage } from "../pview/Slot";
import { SpaceBoard } from "./SpaceBoard";
import { TODO_BOARD, TodoSpace } from "./TodoSpace";
import { isPluginId } from "../../core/nav";
import { PluginRoute } from "./PluginRoute";

const Market = lazy(() => import("../me/Plugins"));

// 插件栏 (#167): #/plugins 是插件首页 (空间列表 + 插件市场), #/plugins/<空间 id> 是一个插件空间; 与安卓 "空间" 一级页对齐
export default function PluginsArea({ loc }: AreaProps) {
  const owner = useUser()?.role === "owner";
  const { list, ready } = useSpaces();
  const id = loc.path[0];
  // #/plugins/page/<挂载>/<子路径>: 插件挂到 app.page 插槽的独立页面 (#214)
  if (id === PAGE_SEG) return <PluginPage path={loc.path.slice(1)} />;
  if (id) {
    const space = list.find((s) => s.id === id);
    // #/plugins/<空间>/board: 空间里待办组件的整页看板 (#170)
    if (space && loc.path[1] === TODO_BOARD) return <TodoSpace space={space} back={() => nav("plugins", space.id)} />;
    if (space) return <SpaceBoard space={space} />;
    // #/plugins/<插件 id>/...: 跳转目标 (core/nav.ts) 按插件找页面或空间
    if (isPluginId(id)) return <PluginRoute plugin={id} rest={loc.path.slice(1)} list={list} ready={ready} />;
    return (
      <EmptyState>{ready ? "这个空间不存在或已被移除" : "加载中"}</EmptyState>
    );
  }
  return (
    <div className="flex h-full min-h-0 w-full flex-col">
      <PageHeader title="插件" sub="插件空间与插件市场" />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 p-4">
          {/* 子号也有自己启用的插件的空间 (#200 插件按账号独享) */}
          {(owner || list.length > 0) && (
            <section className="flex flex-col gap-2">
              <h3 className="text-sm font-medium">空间</h3>
              {list.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {ready
                    ? "还没有插件空间。装了带空间的插件, 或由 Agent 下发后会出现在这里和侧栏。"
                    : "加载中"}
                </p>
              ) : (
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                  {list.map((s) => (
                    <SpaceCard key={s.id} s={s} />
                  ))}
                </div>
              )}
            </section>
          )}
          <section className="flex flex-col gap-2">
            <h3 className="flex items-center gap-2 text-sm font-medium">
              <Puzzle className="size-4" />
              插件市场
            </h3>
            <Suspense fallback={null}>
              <Market />
            </Suspense>
          </section>
        </div>
      </div>
    </div>
  );
}

function SpaceCard({ s }: { s: SpaceWithState }) {
  const shown = !s.state?.hidden;
  return (
    <Card className="flex-row items-center gap-3 px-4 py-3">
      <a
        href={link("plugins", s.id)}
        className="flex min-w-0 flex-1 items-center gap-3"
      >
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted">
          <NavIcon icon={spaceIcon(s)} fallback={LayoutGrid} />
        </span>
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium">{s.title}</span>
          <span className="block truncate text-xs text-muted-foreground">
            {s.panels.length} 个面板{s.origin ? ` · ${s.origin}` : ""}
          </span>
        </span>
      </a>
      <Switch
        checked={shown}
        aria-label="在侧栏显示"
        onCheckedChange={(on) => void setSpaceState(s.id, { hidden: !on })}
      />
    </Card>
  );
}
