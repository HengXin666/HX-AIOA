import { THEMES_POINT } from "@hx-aioa/protocol";
import { useEffect } from "react";
import { themeCatalog } from "../core/appearance";
import { setAbsoluteTime, useContrib } from "../core/plugin-ext";
import { catalogOf } from "../core/theme-root";

const ROOT_ATTRS = ["data-chat-density", "data-chat-bubble", "data-chat-avatar"] as const;

/**
 * 客户端扩展点的全局宿主, 登录后挂一次 (#176):
 * themes (多个插件各给一批) 进主题目录, ThemeHost 经切点 ui.theme.resolve 合成; core.chat.renderer 设消息列表的呈现; 插件停用或改选后自动撤掉。
 */
export function PluginExtHost() {
  const themes = useContrib(THEMES_POINT);
  const chat = useContrib("core.chat.renderer")[0];

  useEffect(() => {
    themeCatalog.set(catalogOf(themes));
    return () => themeCatalog.set({});
  }, [themes]);

  useEffect(() => {
    const root = document.documentElement;
    if (chat?.density) root.setAttribute("data-chat-density", chat.density);
    if (chat?.bubble) root.setAttribute("data-chat-bubble", chat.bubble);
    if (chat?.avatar === false) root.setAttribute("data-chat-avatar", "off");
    setAbsoluteTime(chat?.time === "absolute");
    return () => {
      ROOT_ATTRS.forEach((a) => root.removeAttribute(a));
      setAbsoluteTime(false);
    };
  }, [chat]);

  return null;
}
