import { useEffect, useState } from "react";
import { THEME_LEGACY, type ThemeLegacyToken } from "@hx-aioa/protocol";
import { setAbsoluteTime, useContrib } from "../core/plugin-ext";
import { THEME_VARS } from "../core/theme.gen";

const ROOT_ATTRS = ["data-chat-density", "data-chat-bubble", "data-chat-avatar"] as const;

/** 跟着 <html class="dark"> 走: 主题插件分亮色 / 暗色两套令牌 */
function useDark(): boolean {
  const root = document.documentElement;
  const [dark, setDark] = useState(root.classList.contains("dark"));
  useEffect(() => {
    const ob = new MutationObserver(() => setDark(root.classList.contains("dark")));
    ob.observe(root, { attributes: true, attributeFilter: ["class"] });
    return () => ob.disconnect();
  }, [root]);
  return dark;
}

/**
 * 客户端扩展点的全局宿主, 登录后挂一次 (#176):
 * core.theme.base 覆盖颜色令牌, core.chat.renderer 设消息列表的呈现; 插件停用或改选后自动撤掉。
 */
export function PluginExtHost() {
  const theme = useContrib("core.theme.base")[0];
  const chat = useContrib("core.chat.renderer")[0];
  const dark = useDark();

  useEffect(() => {
    const palette = (dark ? theme?.dark : theme?.light) ?? {};
    const style = document.documentElement.style;
    const set: string[] = [];
    for (const [token, color] of Object.entries(palette)) {
      for (const sem of THEME_LEGACY[token as ThemeLegacyToken] ?? []) {
        for (const v of THEME_VARS[sem]) {
          style.setProperty(v, color);
          set.push(v);
        }
      }
    }
    return () => set.forEach((v) => style.removeProperty(v));
  }, [theme, dark]);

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
