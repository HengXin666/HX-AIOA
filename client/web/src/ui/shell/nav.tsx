import { Activity, ChartColumn, LayoutDashboard, MessageSquare, Puzzle, Server, Sun, UserRound, type LucideIcon } from "lucide-react";
import { useEffect, useMemo } from "react";
import { useAttention, useUser } from "../../app/hooks";
import { nav, type AreaId } from "../../app/router";
import { useProjectBadges } from "../../core/notify";
import { resNav, type ResHost } from "../../core/res-nav";
import { useMounts } from "../../core/slots";
import { resSub } from "./host-icons";

/** 子页: path 是区域下的路径段 (空数组为区域首页); owner 只给主人看 */
/** id: 账号设置 homeTabs 里的页面 id, 与安卓一致 (#daily, CHAT, AGENT, RESOURCES, ME, #servers, #drive); 安卓没有的子页用 #hosts / #cf / #github */
export type NavSub = {
  id: string;
  label: string;
  icon: LucideIcon;
  path: string[];
  owner?: boolean;
  // 插件挂载给的图标名 (UI_ICONS), 用户自选的优先
  iconName?: string;
  // 资源子项挂的宿主原生页 (#1359)
  host?: ResHost;
};
export type NavItem = {
  id: string;
  area: AreaId;
  label: string;
  icon: LucideIcon;
  key: string;
  subs?: NavSub[];
};

// 主导航; 图标一律单色, 颜色只留给状态 (需要我的红点)
export const NAV: NavItem[] = [
  {
    id: "#daily",
    area: "overview",
    label: "总览",
    icon: LayoutDashboard,
    key: "1",
    subs: [
      { id: "#daily", label: "日常", icon: Sun, path: [] },
      {
        id: "#servers",
        label: "服务器",
        icon: ChartColumn,
        path: ["server"],
        owner: true,
      },
    ],
  },
  { id: "CHAT", area: "chat", label: "消息", icon: MessageSquare, key: "2" },
  { id: "AGENT", area: "agent", label: "Agent", icon: Activity, key: "3" },
  {
    id: "RESOURCES",
    area: "res",
    label: "资源",
    icon: Server,
    key: "4",
    // 子项由插件在 res.nav 声明 (#1359), 运行时由 useResNav 填入; CF 额度是宿主 core 条目
    subs: [],
  },
  // 插件 (#167): 子项是插件空间, 运行时由侧栏填入 (与安卓 "空间" 一级页对齐)
  {
    id: "#plugins",
    area: "plugins",
    label: "插件",
    icon: Puzzle,
    key: "5",
    subs: [],
  },
  { id: "ME", area: "me", label: "我的", icon: UserRound, key: "6" },
];

/** 资源子项 (主机, CF 额度, GitHub, 网盘, 终端, Docker): 宿主 core 条目 + 本账号 res.nav 挂载, 只给主人的已按角色滤掉。 */
export function useResNav(): NavSub[] {
  const mounts = useMounts("res.nav");
  const owner = useUser()?.role === "owner";
  return useMemo(() => resNav(mounts, owner).map(resSub), [mounts, owner]);
}

// -1 表示有新内容但数不出条数, 只画圆点
export type Counts = Partial<Record<AreaId, { n: number; tone: "danger" | "plain" }>>;

// "消息" 只计全部项目的提醒数 (#345 待定 1): 别的项目有人 @ 我也不漏, 普通未读留给列表
export function useNavCounts(): Counts {
  const att = useAttention();
  const badges = useProjectBadges();
  let alerts = 0;
  for (const b of badges.values()) alerts += b.alerts;
  const counts: Counts = {};
  if (att.items.length) counts.overview = { n: att.items.length, tone: "danger" };
  if (alerts) counts.chat = { n: alerts, tone: "plain" };
  if (att.waiting.length) counts.agent = { n: att.waiting.length, tone: "danger" };
  return counts;
}

// Alt+1..6 切栏
export function useNavKeys(): void {
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey) return;
      const hit = NAV.find((n) => n.key === e.key);
      if (!hit) return;
      e.preventDefault();
      nav(hit.area);
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);
}

const MAX_SHOWN = 99;

export function CountBadge({ c }: { c?: Counts[AreaId] }) {
  if (!c) return null;
  const danger = c.tone === "danger";
  if (c.n < 0) return <span aria-label="有新消息" className="size-1.5 rounded-full bg-foreground/70" />;
  return <span className={`tabular-nums ${danger ? "text-destructive" : ""}`}>{c.n > MAX_SHOWN ? `${MAX_SHOWN}+` : c.n}</span>;
}
