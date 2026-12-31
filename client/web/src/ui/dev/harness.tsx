import type { UserPublic } from "@hx-aioa/protocol";
import { useTheme, type ThemeMode } from "@hx/ui/theme";
import { KitToaster } from "../kit/feedback";
import { lazy, Suspense, useEffect, useMemo, type ComponentType } from "react";
import { refresh } from "../../core/auth";
import { STORAGE_REFRESH } from "../../core/constants";
import { KitImagePicker } from "../kit/image-picker";
import { themesRoute } from "./themes-mock";

// 只在 vite dev 由 main.tsx 加载: ?mock=<名> 打开 ui/**/<名>.harness.tsx 的默认导出 (不登录, 假数据, 截图自检), 生产包里剔除。
// 加截图入口只加 harness 文件, 不改 main.tsx; &theme=light 看浅色, 默认暗色 ink。
export const MOCK_PARAM = "mock";
const THEME_PARAM = "theme";
const SKIN = "ink";
const SUFFIX = ".harness.tsx";
const HARNESSES = import.meta.glob<{ default: ComponentType }>("../**/*.harness.tsx");

const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1, -SUFFIX.length);
const LOADERS = new Map(Object.entries(HARNESSES).map(([path, load]) => [nameOf(path), load]));

export type MockRoute = (path: string, init: RequestInit | undefined, url: URL) => unknown;

const HUES = 12;
/** 假头像 (#469): 按 id 固定一张程序画的色块 + 圆 (与真头像同走头像接口与 <img>), 一眼看得出是照片位, 不是吉祥物, 人形或首字。 */
export async function mockAvatar(id: string): Promise<Response> {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const hue = (h % HUES) * (360 / HUES);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="hsl(${hue} 55% 62%)"/><rect y="38" width="64" height="26" fill="hsl(${(hue + 150) % 360} 45% 42%)"/><circle cx="32" cy="27" r="${11 + (h % 3) * 2}" fill="hsl(${(hue + 60) % 360} 70% 92%)"/></svg>`;
  return new Response(svg, { headers: { "content-type": "image/svg+xml" } });
}

/** 假服务端: 登录态直接给 user, 其余 /api/ 请求交给 route; route 返回 Response 原样给, undefined 为 404。 */
export function mockApi(user: UserPublic, route: MockRoute): void {
  const real = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, location.href);
    if (!url.pathname.includes("/api/")) return real(input, init);
    if (url.pathname.endsWith("/auth/refresh")) return Response.json({ access: "mock", refresh: "mock", expiresIn: 3600, session: "s", user });
    const r = themesRoute(url.pathname) ?? (await route(url.pathname, init, url));
    if (r instanceof Response) return r;
    return r === undefined ? Response.json({ error: "假数据没有这个接口" }, { status: 404 }) : Response.json(r);
  };
  localStorage.setItem(STORAGE_REFRESH, "mock");
}

/** 用 mockApi 给的 user 登录 (换一次假令牌)。 */
export const mockSignIn = (): Promise<boolean> => refresh();

export default function Harness() {
  const params = new URLSearchParams(location.search);
  const name = params.get(MOCK_PARAM) ?? "";
  const mode = (params.get(THEME_PARAM) ?? "dark") as ThemeMode;
  const { setMode, setAccent } = useTheme();
  const load = LOADERS.get(name);
  const Page = useMemo(() => (load ? lazy(load) : null), [load]);

  useEffect(() => {
    setMode(mode);
    setAccent(SKIN);
    // setMode / setAccent 每次换状态都是新函数, 放进依赖会一直重设主题, 弹层定位跟着死循环
  }, [mode]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <KitImagePicker>
      {Page ? (
        <Suspense fallback={null}>
          <Page />
        </Suspense>
      ) : (
        <div className="flex flex-col gap-2 p-6 text-sm">
          <p className="text-muted-foreground">没有 {name || "(空)"} 这个截图入口, 现有:</p>
          {[...LOADERS.keys()].sort().map((n) => (
            <a key={n} className="text-info underline" href={`?${MOCK_PARAM}=${n}`}>
              {n}
            </a>
          ))}
        </div>
      )}
      <KitToaster />
    </KitImagePicker>
  );
}
