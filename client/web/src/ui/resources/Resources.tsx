import type { HOST_PAGES } from "@hx-aioa/protocol";
import { type Layout } from "../../app/hooks";
import { href, type ResTab, type Route } from "../../app/router";
import { useNavIcons } from "../../core/home-tabs";
import type { ResHost } from "../../core/res-nav";
import { useSlotMounts } from "../../core/slots";
import { useResNav } from "../shell/nav";
import { NavIcon } from "../shell/NavIcon";
import { CfUsagePage } from "./CfUsage";
import { GithubPage } from "./Github";
import { HostsPage } from "./Hosts";
import { lazy, Suspense, type ReactNode } from "react";
import { link, nav, useLoc } from "../../app/router";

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
        <DriveView path={path} onPath={(p) => nav("res", "drive", ...p.split("/").filter(Boolean))} pathHref={(p) => link("res", "drive", ...p.split("/").filter(Boolean))} />
      </Suspense>
    </div>
  );
}

type ResRoute = Extract<Route, { name: "res" }>;
type PageProps = { route: ResRoute; layout: Layout };
// 登记表里的路由段都是已有的 ResTab, 改了登记表这里编译报错
const PATHS_OK: (typeof HOST_PAGES)[ResHost]["path"] extends ResTab ? true : never = true;
void PATHS_OK;

// 资源子项挂的宿主原生页 (#1359): 按 host 取页面, 漏登记 tsc 报错
const RES_PAGE_VIEWS = {
  "res.hosts": ({ route, layout }) => <HostsPage subject={route.id} layout={layout} />,
  "res.cf": () => <CfUsagePage />,
  "res.gh": ({ route }) => <GithubPage repo={route.id} />,
  "res.drive": () => <DriveTab />,
  "res.term": ({ route }) => <TermTab id={route.id} />,
  "res.docker": ({ layout }) => (
    <Suspense fallback={null}>
      <DockerPage narrow={layout === "narrow"} />
    </Suspense>
  ),
} satisfies Record<ResHost, (p: PageProps) => ReactNode>;

function TermTab({ id }: { id?: string }) {
  const loc = useLoc();
  return (
    <Suspense fallback={null}>
      <TermPage openSubject={id} openExec={loc.path[2] === "exec" ? loc.path[3] : undefined} />
    </Suspense>
  );
}

// 分栏与侧栏 "资源" 的子项同一份 (插件 res.nav 挂载 + 宿主 CF 条目; 图标, 名字, 只给主人), 自选图标也跟着侧栏走 (#167)
// 资源页: 各分栏懒加载在这一个包里 (图表层只在这里用); 路由不在本账号的子项里 (插件停用, 成员进只给主人的) 时回第一项
export default function Resources({ route, layout }: { route: Extract<Route, { name: "res" }>; layout: Layout }) {
  const icons = useNavIcons();
  const tabs = useResNav();
  const { ready } = useSlotMounts("res.nav");
  const cur = tabs.find((t) => t.path[0] === route.tab) ?? (ready ? tabs[0] : undefined);
  const tab = cur?.path[0];
  const Page = cur?.host ? RES_PAGE_VIEWS[cur.host] : undefined;
  return (
    <div className="flex h-full min-h-0 w-full min-w-0 flex-1 flex-col">
      <header className="flex items-center gap-1 border-b border-border px-3 py-2">
        <h2 className="mr-3 text-base font-semibold text-foreground">资源</h2>
        <nav className="flex gap-1" aria-label="资源分栏">
          {tabs.map((t) => (
            <a
              key={t.id}
              href={href({ name: "res", tab: t.path[0] as ResTab })}
              aria-current={t.path[0] === tab ? "page" : undefined}
              className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm ${t.path[0] === tab ? "bg-secondary text-secondary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`}
            >
              <NavIcon icon={icons[t.id] ?? t.iconName} fallback={t.icon} className="size-4" />
              {t.label}
            </a>
          ))}
        </nav>
      </header>
      <div className="min-h-0 flex-1">
        {Page && <Page route={route} layout={layout} />}
      </div>
    </div>
  );
}
