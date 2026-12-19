import { useTheme } from "@hx/ui/theme";
import { useEffect, useState } from "react";
import { themeVars, useAppearance, usePluginTheme } from "../core/appearance";
import { HX_ACCENT } from "../core/theme.gen";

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

/** 主题合成的唯一写入处 (#230): 主题插件与用户外观经协议 composeTheme 合成后写到根元素, 皮肤与 AIOA 覆盖在 theme.gen.css。 */
export function ThemeHost() {
  const plugin = usePluginTheme();
  const user = useAppearance();
  const dark = useDark();
  // data-theme 固定 (#780): 颜色只听 外观 → 强调色; 旧版存下的配色预设 (indigo 等) 在这里收回
  const { accent, setAccent } = useTheme();
  useEffect(() => {
    if (accent !== HX_ACCENT) setAccent(HX_ACCENT);
  }, [accent, setAccent]);

  useEffect(() => {
    const style = document.documentElement.style;
    const vars = themeVars(plugin, dark, user);
    vars.forEach((value, name) => style.setProperty(name, value));
    return () => vars.forEach((_, name) => style.removeProperty(name));
  }, [plugin, dark, user]);

  return null;
}
