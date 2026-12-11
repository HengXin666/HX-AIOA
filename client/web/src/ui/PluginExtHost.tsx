import { useEffect } from "react";
import { pluginTheme } from "../core/appearance";
import { setAbsoluteTime, useContrib } from "../core/plugin-ext";

const ROOT_ATTRS = ["data-chat-density", "data-chat-bubble", "data-chat-avatar"] as const;

/**
 * 客户端扩展点的全局宿主, 登录后挂一次 (#176):
 * core.theme.base 交给 ThemeHost 按合成顺序写颜色令牌, core.chat.renderer 设消息列表的呈现; 插件停用或改选后自动撤掉。
 */
export function PluginExtHost() {
  const theme = useContrib("core.theme.base")[0];
  const chat = useContrib("core.chat.renderer")[0];

  useEffect(() => {
    pluginTheme.set(theme);
    return () => pluginTheme.set(undefined);
  }, [theme]);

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
