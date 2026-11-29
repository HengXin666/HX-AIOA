import { useUser, type Layout } from "../../app/hooks";
import { href, type ResTab, type Route } from "../../app/router";
import { useNavIcons } from "../../core/home-tabs";
import { NAV } from "../shell/nav";
import { NavIcon } from "../shell/NavIcon";
import { CfUsagePage } from "./CfUsage";
import { GithubPage } from "./Github";
import { HostsPage } from "./Hosts";

// 分栏与侧栏 "资源" 的子项同一份 (图标, 名字, 只给主人), 自选图标也跟着侧栏走 (#167)
const TABS = (NAV.find((n) => n.area === "res")?.subs ?? []).map((s) => ({ ...s, tab: s.path[0] as ResTab }));

// 资源页: 主机 / CF 额度 (只主人) / GitHub 三个分栏, 各自懒加载在这一个包里 (图表层只在这里用)
export default function Resources({ route, layout }: { route: Extract<Route, { name: "res" }>; layout: Layout }) {
  const user = useUser();
  const icons = useNavIcons();
  const owner = user?.role === "owner";
  const tab = route.tab === "cf" && !owner ? "hosts" : route.tab;
  return (
    <div className="flex h-full min-h-0 w-full min-w-0 flex-1 flex-col">
      <header className="flex items-center gap-1 border-b border-border px-3 py-2">
        <h2 className="mr-3 text-base font-semibold text-foreground">资源</h2>
        <nav className="flex gap-1" aria-label="资源分栏">
          {TABS.filter((t) => !t.owner || owner).map((t) => (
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
      </div>
    </div>
  );
}
