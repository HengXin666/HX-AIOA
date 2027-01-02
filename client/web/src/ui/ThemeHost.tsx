import { SEED_SKIN, type ThemeA11y, type ThemeApplied } from "@hx-aioa/protocol";
import { useTheme } from "@hx/ui/theme";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { shellLookState, useAppearance, useThemeCatalog } from "../core/appearance";
import { LOOK_ATTR, SHELL_LOOK_IDS, type ShellLook } from "../core/theme-look";
import { STORAGE_THEME } from "../core/constants";
import { themeCacheOf } from "../core/theme-root";
import { HX_ACCENT } from "../core/theme.gen";

const REDUCE_MOTION = "(prefers-reduced-motion: reduce)";
const REDUCE_TRANSPARENCY = "(prefers-reduced-transparency: reduce)";

/** 跟着 <html class="dark"> 走: 主题分深色 / 浅色两份 */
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

/** 系统的减少动效 / 减少透明度, 是合成链最外层的无障碍保护 */
function useA11y(): ThemeA11y {
  const read = (): ThemeA11y => ({ reduceMotion: matchMedia(REDUCE_MOTION).matches, reduceTransparency: matchMedia(REDUCE_TRANSPARENCY).matches });
  const [a11y, setA11y] = useState(read);
  useEffect(() => {
    const qs = [REDUCE_MOTION, REDUCE_TRANSPARENCY].map((q) => matchMedia(q));
    const on = () => setA11y(read());
    qs.forEach((q) => q.addEventListener("change", on));
    return () => qs.forEach((q) => q.removeEventListener("change", on));
  }, []);
  return a11y;
}

/** 主题合成的唯一写入处 (#230): 切点 ui.theme.resolve 合成, ui.theme.apply 给出 seed 输入变量与根元素属性, 写到 <html>; 两种模式都存一份给首屏。 */
export function ThemeHost() {
  const catalog = useThemeCatalog();
  const user = useAppearance();
  const dark = useDark();
  const a11y = useA11y();
  // data-theme 固定 (#780), 皮肤固定 seed: 旧版存下的配色预设与皮肤 (multica / quiet) 在这里收回
  const { accent, setAccent, skin, setSkin } = useTheme();
  useEffect(() => {
    if (accent !== HX_ACCENT) setAccent(HX_ACCENT);
    if (skin !== SEED_SKIN) setSkin(SEED_SKIN);
  }, [accent, setAccent, skin, setSkin]);

  const prev = useRef<ThemeApplied | null>(null);
  useLayoutEffect(() => {
    const cache = themeCacheOf({ catalog, user, a11y });
    const next = cache[dark ? "dark" : "light"];
    const root = document.documentElement;
    for (const name of Object.keys(prev.current?.vars ?? {})) if (!(name in next.vars)) root.style.removeProperty(name);
    for (const [name, value] of Object.entries(next.vars)) root.style.setProperty(name, value);
    for (const [name, value] of Object.entries(next.attrs)) root.setAttribute(name, value);
    prev.current = next;
    const look = next.attrs[LOOK_ATTR];
    if (SHELL_LOOK_IDS.includes(look as ShellLook)) shellLookState.set(look as ShellLook);
    try {
      localStorage.setItem(STORAGE_THEME, JSON.stringify(cache));
    } catch {
      // 存不下只影响下次首屏, 不挡页面
    }
  }, [catalog, user, dark, a11y]);

  return null;
}
