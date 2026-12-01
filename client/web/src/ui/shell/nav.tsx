import { Activity, Boxes, Cloud, Container, FolderGit2, HardDrive, LayoutDashboard, MessageSquare, Monitor, Puzzle, Server, SquareTerminal, Sun, UserRound, type LucideIcon } from "lucide-react";
import { useEffect } from "react";
import { useAttention, useChats } from "../../app/hooks";
import { nav, type AreaId } from "../../app/router";
import { chats } from "../../core/chats";

/** 子页: path 是区域下的路径段 (空数组为区域首页); owner 只给主人看 */
/** id: 账号设置 homeTabs 里的页面 id, 与安卓一致 (#daily, CHAT, AGENT, RESOURCES, ME, #servers, #drive); 安卓没有的子页用 #hosts / #cf / #github */
export type NavSub = {
  id: string;
  label: string;
  icon: LucideIcon;
  path: string[];
  owner?: boolean;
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
        icon: Server,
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
    subs: [
      { id: "#hosts", label: "主机", icon: Monitor, path: ["hosts"] },
      { id: "#cf", label: "CF 额度", icon: Cloud, path: ["cf"], owner: true },
      { id: "#github", label: "GitHub", icon: FolderGit2, path: ["gh"] },
      // 网盘从总览挪到资源 (#186); id 仍是 #drive, 与安卓的 homeTabs 对得上
      // 成员也显示 (#188): 主人授权了文件夹才看得到内容
      { id: "#drive", label: "网盘", icon: HardDrive, path: ["drive"] },
      // 多标签终端 + 文件侧边栏 (#126), 只给主人 (三道门的第三道是主账号密码)
      { id: "#term", label: "终端", icon: SquareTerminal, path: ["term"], owner: true },
      // Docker 独立大页 (#206): 按 compose 项目分组的容器, 详情, 日志, compose 文件; 门槛与终端相同, 只给主人
      { id: "#docker", label: "Docker", icon: Container, path: ["docker"], owner: true },
      // hxoa 插件的工作区与 worker (#206 从 Agent 页挪来, 与安卓资源页一致); 插件按账号独享, 没启用时页面里说明
      { id: "#hxoa", label: "hxoa", icon: Boxes, path: ["hxoa"] },
    ],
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

// -1 表示有新内容但数不出条数, 只画圆点
export type Counts = Partial<Record<AreaId, { n: number; tone: "danger" | "plain" }>>;

export function useNavCounts(): Counts {
  const att = useAttention();
  useChats();
  let unread = 0;
  let dot = false;
  for (const c of chats.ordered()) {
    if (c.muted) continue;
    const n = chats.unread(c);
    if (n < 0) dot = true;
    else unread += n;
  }
  const counts: Counts = {};
  if (att.items.length) counts.overview = { n: att.items.length, tone: "danger" };
  if (unread || dot) counts.chat = { n: unread || -1, tone: "plain" };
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
