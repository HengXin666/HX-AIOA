import { useEffect, useState } from "react";
import { themeVars, useAppearance, usePluginTheme } from "../core/appearance";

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

/** 主题合成的唯一写入处 (#230): 主题插件与用户外观按 themeVars 的顺序写到根元素, 皮肤与 AIOA 覆盖在 theme.gen.css。 */
export function ThemeHost() {
  const plugin = usePluginTheme();
  const user = useAppearance();
  const dark = useDark();

  useEffect(() => {
    const style = document.documentElement.style;
    const vars = themeVars(dark ? plugin?.dark : plugin?.light, user);
    vars.forEach((value, name) => style.setProperty(name, value));
    return () => vars.forEach((_, name) => style.removeProperty(name));
  }, [plugin, dark, user]);

  return null;
}
