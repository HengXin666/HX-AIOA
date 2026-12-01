import { navHref, type NavTarget } from "@hx-aioa/protocol";

// 跳转目标 (#214, 协议 protocol/src/v1/nav.ts): 通知, 推送, 消息上的 "打开" 都经 openTarget 统一跳转。
// #/plugins/<插件 id>/<段...>: 路由打开插件的页面或空间, 余下的段经 onNavPath 交给插件界面 (如云 Agent 的 [接入, 账号, 会话])
type PathHandler = (path: string[]) => void;
const handlers = new Map<string, PathHandler>();
// 插件界面还没挂上时先存着, 注册时立刻交付
const pending = new Map<string, string[]>();

// 插件组件空间的 id 前缀 (服务端 RESERVED_SPACE_PREFIX)
export const WIDGETS_SPACE = "widgets:";
const PLUGIN_ID = /^[a-z0-9][a-z0-9_-]*(\.[a-z0-9_-]+)+$/i;
/** 路由段像插件 id (作者.名字) 才按插件找, 免得和空间 id 混淆 */
export const isPluginId = (s: string): boolean => PLUGIN_ID.test(s);

/** 插件界面注册接收跳转段; 返回注销函数。 */
export function onNavPath(plugin: string, handler: PathHandler): () => void {
  handlers.set(plugin, handler);
  const p = pending.get(plugin);
  if (p) {
    pending.delete(plugin);
    handler(p);
  }
  return () => {
    if (handlers.get(plugin) === handler) handlers.delete(plugin);
  };
}

/** 路由把余下的段交给插件界面; 没注册就等它注册。 */
export function deliverNavPath(plugin: string, path: string[]): void {
  const h = handlers.get(plugin);
  if (h) h(path);
  else pending.set(plugin, path);
}

/** 打开一个跳转目标: 站内改 hash, 外链新标签页。 */
export function openTarget(t: NavTarget): void {
  const href = navHref(t);
  if (!href) return;
  if (t.to === "url") {
    window.open(href, "_blank", "noopener,noreferrer");
    return;
  }
  location.hash = href.slice(href.indexOf("#"));
}
