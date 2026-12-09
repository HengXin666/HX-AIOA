import type { SpaceWithState } from "@hx-aioa/protocol";
import { useEffect } from "react";
import { link } from "../../app/router";
import { deliverNavPath, WIDGETS_SPACE } from "../../core/nav";
import { useMounts } from "../../core/slots";
import { PluginPage } from "../pview/Slot";
import { SpaceBoard } from "./SpaceBoard";
import { KitLoading, KitQuiet } from "../kit";

// #/plugins/<插件 id>/<段...> (跳转目标 plugin, core/nav.ts): 先找插件挂到 app.page 的页面, 再找它的组件空间 widgets:<插件 id>;
// 余下的段交给插件界面 (onNavPath)。空间用完就把段从地址去掉, 页面的段留着当插槽 ctx.path;
// 插件挂了多个页面时, 第一段是其中一个挂载 id 就打开那一页 (如通知直达活动页)
export function PluginRoute({ plugin, rest: all, list, ready }: { plugin: string; rest: string[]; list: SpaceWithState[]; ready: boolean }) {
  const pages = useMounts("app.page").filter((m) => m.plugin === plugin);
  const named = pages.find((m) => m.id === all[0]);
  const page = named ?? pages[0];
  const rest = named ? all.slice(1) : all;
  const space = list.find((s) => s.id === WIDGETS_SPACE + plugin);
  const key = rest.join("/");
  useEffect(() => {
    if (!rest.length || (!page && !space)) return;
    deliverNavPath(plugin, rest);
    if (!page) location.replace(link("plugins", plugin));
  }, [plugin, key, Boolean(page || space)]);
  if (page) return <PluginPage path={[page.id, ...rest]} />;
  if (space) return <SpaceBoard space={space} />;
  return ready ? <KitQuiet>这个插件没有页面, 或还没启用</KitQuiet> : <KitLoading />;
}
