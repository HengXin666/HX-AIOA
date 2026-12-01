import type { SpaceWithState } from "@hx-aioa/protocol";
import { useEffect } from "react";
import { link } from "../../app/router";
import { deliverNavPath, WIDGETS_SPACE } from "../../core/nav";
import { useMounts } from "../../core/slots";
import { EmptyState } from "../kit/Panes";
import { PluginPage } from "../pview/Slot";
import { SpaceBoard } from "./SpaceBoard";

// #/plugins/<插件 id>/<段...> (跳转目标 plugin, core/nav.ts): 先找插件挂到 app.page 的页面, 再找它的组件空间 widgets:<插件 id>;
// 余下的段交给插件界面 (onNavPath)。空间用完就把段从地址去掉, 页面的段留着当插槽 ctx.path
export function PluginRoute({ plugin, rest, list, ready }: { plugin: string; rest: string[]; list: SpaceWithState[]; ready: boolean }) {
  const page = useMounts("app.page").find((m) => m.plugin === plugin);
  const space = list.find((s) => s.id === WIDGETS_SPACE + plugin);
  const key = rest.join("/");
  useEffect(() => {
    if (!rest.length || (!page && !space)) return;
    deliverNavPath(plugin, rest);
    if (!page) location.replace(link("plugins", plugin));
  }, [plugin, key, Boolean(page || space)]);
  if (page) return <PluginPage path={[page.id, ...rest]} />;
  if (space) return <SpaceBoard space={space} />;
  return <EmptyState>{ready ? "这个插件没有页面, 或还没启用" : "加载中"}</EmptyState>;
}
