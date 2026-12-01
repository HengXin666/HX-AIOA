import { useUser, type Layout } from "../../app/hooks";
import { href, type ResTab, type Route } from "../../app/router";
import { useNavIcons } from "../../core/home-tabs";
import { NAV } from "../shell/nav";
import { NavIcon } from "../shell/NavIcon";
import { CfUsagePage } from "./CfUsage";
import { GithubPage } from "./Github";
import { HostsPage } from "./Hosts";
import { HxoaSection } from "./Hxoa";
import { lazy, Suspense } from "react";
import { nav, useLoc } from "../../app/router";

const DriveView = lazy(() => import("../drive/DriveView"));
const TermPage = lazy(() => import("../term/TermPage"));
const DockerPage = lazy(() => import("../docker/DockerPage"));

// #/res/drive/<目录...>: 目录逐级成段, 刷新与收藏地址都能回到同一目录 (#186, 原在 #/overview/drive)
function DriveTab() {
  const loc = useLoc();
  const path = `/${loc.path.slice(1).join("/")}`;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <Suspense fallback={null}>
        <DriveView path={path} onPath={(p) => nav("res", "drive", ...p.split("/").filter(Boolean))} />
      </Suspense>
    </div>
  );
}

// 分栏与侧栏 "资源" 的子项同一份 (图标, 名字, 只给主人), 自选图标也跟着侧栏走 (#167)
const TABS = (NAV.find((n) => n.area === "res")?.subs ?? []).map((s) => ({ ...s, tab: s.path[0] as ResTab }));

// 资源页: 主机 / CF 额度 (只主人) / GitHub / 网盘 / 终端 / Docker (只主人) / hxoa 分栏, 各自懒加载在这一个包里 (图表层只在这里用)
export default function Resources({ route, layout }: { route: Extract<Route, { name: "res" }>; layout: Layout }) {
  const user = useUser();
  const icons = useNavIcons();
  const owner = user?.role === "owner";
  const loc = useLoc();
  const tab = (route.tab === "cf" || route.tab === "term" || route.tab === "docker") && !owner ? "hosts" : route.tab;
  // 网盘成员也能进 (#188): 主人授权了才看得到文件夹, 没授权时页面里说明
  return (
    <div className="flex h-full min-h-0 w-full min-w-0 flex-1 flex-col">
      <header className="flex items-center gap-1 border-b border-border px-3 py-2">
        <h2 className="mr-3 text-base font-semibold text-foreground">资源</h2>
        <nav className="flex gap-1" aria-label="资源分栏">
          {TABS.filter((t) => !t.owner || owner || t.tab === "drive").map((t) => (
            <a
              key={t.tab}
              href={href({ name: "res", tab: t.tab })}
              aria-current={t.tab === tab ? "page" : undefined}
              className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm ${t.tab === tab ? "bg-secondary text-secondary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`}
            >
              <NavIcon icon={icons[t.id]} fallback={t.icon} className="size-4" />
              {t.label}
            </a>
          ))}
        </nav>
      </header>
      <div className="min-h-0 flex-1">
        {tab === "hosts" && <HostsPage subject={route.id} layout={layout} />}
        {tab === "cf" && <CfUsagePage />}
        {tab === "gh" && <GithubPage repo={route.id} />}
        {tab === "drive" && <DriveTab />}
        {tab === "hxoa" && (
          <div className="h-full overflow-y-auto">
            <div className="mx-auto flex w-full max-w-3xl flex-col gap-3 p-3 pb-6">
              <HxoaSection page />
            </div>
          </div>
        )}
        {tab === "term" && (
          <Suspense fallback={null}>
            <TermPage openSubject={route.id} openExec={loc.path[2] === "exec" ? loc.path[3] : undefined} />
          </Suspense>
        )}
        {tab === "docker" && (
          <Suspense fallback={null}>
            <DockerPage narrow={layout === "narrow"} />
          </Suspense>
        )}
      </div>
    </div>
  );
}
