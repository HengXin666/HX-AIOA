import { DM_PROJECT_ID, DM_PROJECT_NAME, PATH_AVATAR, PATH_SETTINGS } from "@hx-aioa/protocol";
import { LiveDot } from "@hx/ui/effects/live-dot";
import { useTheme } from "@hx/ui/theme";
import { Button } from "@hx/ui/ui/button";
import { Collapsible, CollapsibleContent } from "@hx/ui/ui/collapsible";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@hx/ui/ui/dropdown-menu";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarProvider,
  SidebarSeparator,
  SidebarTrigger,
} from "@hx/ui/ui/sidebar";
import {
  Activity,
  BellRing,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsUpDown,
  Cloud,
  Container,
  Bot,
  GitPullRequest,
  Languages,
  Copy,
  FolderGit2,
  FolderTree,
  HardDrive,
  Heading,
  History,
  Inbox,
  LayoutGrid,
  MessageSquare,
  Minus,
  Monitor,
  PanelLeft,
  Puzzle,
  RotateCcw,
  Server,
  Settings,
  SquareTerminal,
  UserRound,
  X,
  type LucideIcon,
} from "lucide-react";
import { createContext, useContext, useEffect, useState, useSyncExternalStore, type CSSProperties, type DragEvent, type PointerEvent as RPointerEvent, type ReactNode } from "react";
import { useUser } from "../../app/hooks";
import { MOCK_ITEMS, MOCK_WAITING } from "../../core/bell-mock";
import { chats } from "../../core/chats";
import { overviewRoute } from "../../core/overview-mock";
import { findProject, projects, starredProjects, useProjects, workspaceTree } from "../../core/projects";
import { MOCK_USERS } from "../../core/projects-mock";
import { sendersRoute } from "../chat/senders-mock";
import { mockApi, mockAvatar, mockSignIn } from "../dev/harness";
import { KitQuiet } from "../kit";
import { promptsRoute } from "../me/prompts-mock";
import { PersonAvatar } from "../people/PersonAvatar";
import { adminRoute } from "../project/admin-mock";
import { CountBadge, NAV, useNavCounts } from "./nav";
import { ProjectFace, WorkspaceFace } from "./PlaceFace";
import { treeSections } from "./project-tree";
import { Recent } from "./Recent";
import { AppSidebar } from "./Sidebar";

// ?mock=sidebar-proto (#736) v4: V1 (c7ef1d4f) 的布局逐段照搬, 组件仍是我们的 (HX-UI Sidebar, ProjectTree, Recent, PersonAvatar...),
// 视觉换成 multica 暗色 (token 取自 v3 1e3a1cfa: tokens.css .dark, PANEL_ROW_CLASS)。只画暗色。
// 另有搭建器: 左边组件面板, 中间实时侧栏, 拖拽增删排序, 布局进 hash 路径, "复制配置" 拿 JSON。
// 路径: #/proto/sidebar/<compare|before|after>/<expanded|icon>/dark/<去处>
//       #/proto/sidebar/builder/<expanded|icon>/<块,块,...>   块: sw status p:<去处> n:<区域> tree recent acct h:<标题> hr
// v5 (主人清单): 去掉搜索; 状态卡紧凑居中; 分组标题可折叠 (multica); 消息 → 收件箱 (带未读); 去掉参与者; 资源下加插件;
// 顶部切换器列工作区 (新手村, HX-OA...), 项目段只列当前工作区的项目组。
// v7 (主人 12-17): 收起时切换器与头像回图标列中轴; 切换器菜单向右开; 提案栏右缘可拖宽 (200-400, 双击 240), 去掉只悬停不能拖的 SidebarRail。
// v6 (主人清单): 状态卡按内容宽的紧凑芯片; 侧栏 240px (multica --sidebar-width 15rem); 所有行同一左缘 (12px 内边距, 16px 图标框);
// 项目 / 最近会话 标题同工作台可折叠 (收起整段隐藏, 后面上移); 插件行带 chevron 竖排展开插件列表。
const VARIANTS = ["after", "compare", "before", "builder"] as const;
const STATES = ["expanded", "icon"] as const;
const PLACES = ["chat", "res", "plugins"] as const;
const AREAS = NAV.map((n) => n.area as string);
type Token = string;
type View = { variant: (typeof VARIANTS)[number]; state: (typeof STATES)[number]; at: string; layout: Token[] };
const BASE = ["proto", "sidebar"];
const pick = <T extends string>(list: readonly T[], v: string | undefined): T => list.find((x) => x === v) ?? list[0]!;

// 默认布局: 工作区切换 → 状态卡 → 工作台 (收件箱·资源·插件) → 当前工作区的项目组 + 当前项目会话 → 头像行
const V1: Token[] = ["sw", "status", "h:工作台", "p:chat", "p:res", "p:plugins", "tree", "recent", "acct"];

const encLayout = (l: Token[]) => l.map((t) => encodeURIComponent(t).replace(/%3A/g, ":")).join(",");
function decLayout(s: string | undefined): Token[] {
  if (!s) return V1;
  try {
    const l = s.split(",").map(decodeURIComponent).filter(known);
    return l.length ? l : V1;
  } catch {
    return V1;
  }
}
function parse(hash: string): View {
  const seg = hash.replace(/^#\/?/, "").split("/").slice(BASE.length);
  const variant = pick(VARIANTS, seg[0]);
  const state = pick(STATES, seg[1]);
  if (variant === "builder") return { variant, state, at: "chat", layout: decLayout(seg[2]) };
  return { variant, state, at: pick([...PLACES, ...AREAS], seg[3]), layout: V1 };
}
const hrefOf = (v: View) =>
  `#/${[...BASE, ...(v.variant === "builder" ? ["builder", v.state, encLayout(v.layout)] : [v.variant, v.state, "dark", v.at])].join("/")}`;
const subscribe = (fn: () => void) => {
  window.addEventListener("hashchange", fn);
  return () => window.removeEventListener("hashchange", fn);
};
function useView(): [View, (patch: Partial<View>) => void] {
  const v = parse(useSyncExternalStore(subscribe, () => location.hash));
  return [v, (patch) => (location.hash = hrefOf({ ...parse(location.hash), ...patch }))];
}

const ENTER = "j:product";
const AVATAR_BASE = PATH_AVATAR.replace("{id}", "");
mockApi(MOCK_USERS[0]!, (path, init, url) => {
  if (path.startsWith(AVATAR_BASE)) return mockAvatar(decodeURIComponent(path.slice(AVATAR_BASE.length)));
  if (path === PATH_SETTINGS) return { settings: {} };
  const r = promptsRoute(path, init, url) ?? sendersRoute(path, init) ?? adminRoute(path, init, url) ?? overviewRoute(path);
  if (r === undefined && (init?.method === "PUT" || init?.method === "PATCH")) return {};
  return r;
});

async function boot(): Promise<void> {
  localStorage.setItem("aioa.nav.recent.open", "1"); // 折叠由本原型的标题管
  if (!location.hash.startsWith(`#/${BASE.join("/")}`)) location.hash = hrefOf(parse(""));
  await mockSignIn();
  chats.attach();
  projects.attach();
  await projects.reload();
  projects.enter(ENTER);
  await chats.loadChats().catch(() => undefined);
}

// 需要我 = 等我确认的 Agent 任务 + need_me 事件; 进行中是原型假数 (真数据取 Agent 任务的 running)
const CONFIRMS = MOCK_WAITING.length;
const TODOS = MOCK_ITEMS.filter((i) => i.ev.priority === "need_me").length;
const RUNNING = 2;

type Sub = { label: string; icon: LucideIcon };
type Entry = { at: string; label: string; icon: LucideIcon; count?: number; unread?: number; subs?: Sub[] };
// 去处: 收件箱 (与我有关: 我派的 Agent (尤其群 Agent) 办完, 有人 @ 我; 同手机端消息, 未读是原型假数) · 资源 · 插件
const ENTRIES: Entry[] = [
  { at: "chat", label: "收件箱", icon: Inbox, unread: 5 },
  {
    at: "res",
    label: "资源",
    icon: Server,
    subs: [
      { label: "主机", icon: Monitor },
      { label: "服务器", icon: Server },
      { label: "Docker", icon: Container },
      { label: "终端", icon: SquareTerminal },
      { label: "CF 额度", icon: Cloud },
      { label: "GitHub", icon: FolderGit2 },
      { label: "网盘", icon: HardDrive },
      { label: "插件空间", icon: LayoutGrid },
    ],
  },
  {
    at: "plugins",
    label: "插件",
    icon: Puzzle,
    subs: [
      { label: "GitHub PR 助手", icon: GitPullRequest },
      { label: "翻译", icon: Languages },
      { label: "日报 Agent", icon: Bot },
    ],
  },
];

// multica 暗色 token (v3 抽出的 tokens.css .dark), 只覆盖 HX-UI 侧栏读的 CSS 变量
const MC_DARK = {
  "--sidebar": "oklch(0.175 0.005 285.823)",
  "--sidebar-foreground": "oklch(0.985 0 0)",
  "--sidebar-accent": "oklch(0.286 0.006 286.033)",
  "--sidebar-accent-foreground": "oklch(0.985 0 0)",
  "--sidebar-border": "oklch(1 0 0 / 10%)",
  "--sidebar-ring": "oklch(0.552 0.016 285.938)",
  "--muted-foreground": "oklch(0.705 0.015 286.067)",
  "--background": "oklch(0.148 0.005 285.823)",
  "--radius": "0.5rem",
} as CSSProperties;
const SIDEBAR_W = { "--sidebar-width": "15rem" } as CSSProperties;

// 整栏皮肤 = multica PANEL_ROW_CLASS, 作用到所有菜单行 (含 ProjectTree / Recent 里的): 32px 行, 8px 圆角, 14px 字, 常态灰,
// 悬停 surface-hover 白字, 选中 surface-selected, 图标 16px stroke 2, 150ms; 分组标题 12px medium 灰; 计数 12px faint; 子菜单 multica 缩进线。
// data-tall 的按钮 (切换器, 状态卡, 头像行) 自管高度。
const SKIN = [
  "[&_[data-slot=sidebar-menu-button]:not([data-tall])]:h-8 [&_[data-slot=sidebar-menu-button]:not([data-tall])]:gap-2.5 [&_[data-slot=sidebar-menu-button]:not([data-tall])]:px-3",
  "[&_[data-slot=sidebar-menu-button]]:rounded-lg [&_[data-slot=sidebar-menu-button]]:text-sm [&_[data-slot=sidebar-menu-button]]:font-normal [&_[data-slot=sidebar-menu-button]]:text-muted-foreground",
  "[&_[data-slot=sidebar-menu-button]]:transition-colors [&_[data-slot=sidebar-menu-button]]:duration-150 [&_[data-slot=sidebar-menu-button]:hover]:bg-sidebar-accent [&_[data-slot=sidebar-menu-button]:hover]:text-foreground",
  "[&_[data-slot=sidebar-menu-button][data-active=true]]:bg-[oklch(0.308_0.006_286.033)] [&_[data-slot=sidebar-menu-button][data-active=true]]:font-normal [&_[data-slot=sidebar-menu-button][data-active=true]]:text-foreground",
  "[&_[data-slot=sidebar-menu-button]>svg]:size-4 [&_[data-slot=sidebar-menu-button]>svg]:stroke-2",
  "[&_[data-slot=sidebar-menu-sub]]:mx-3.5 [&_[data-slot=sidebar-menu-sub]]:gap-px [&_[data-slot=sidebar-menu-sub]]:border-sidebar-border [&_[data-slot=sidebar-menu-sub]]:px-2.5",
  "[&_[data-slot=sidebar-menu-sub-button]]:h-7 [&_[data-slot=sidebar-menu-sub-button]]:gap-2.5 [&_[data-slot=sidebar-menu-sub-button]]:rounded-lg [&_[data-slot=sidebar-menu-sub-button]]:px-2 [&_[data-slot=sidebar-menu-sub-button]]:text-sm [&_[data-slot=sidebar-menu-sub-button]]:text-muted-foreground",
  "[&_[data-slot=sidebar-menu-sub-button]]:transition-colors [&_[data-slot=sidebar-menu-sub-button]]:duration-150 [&_[data-slot=sidebar-menu-sub-button]:hover]:bg-sidebar-accent [&_[data-slot=sidebar-menu-sub-button]:hover]:text-foreground",
  "[&_[data-slot=sidebar-menu-sub-button][data-active=true]]:bg-[oklch(0.308_0.006_286.033)] [&_[data-slot=sidebar-menu-sub-button][data-active=true]]:text-foreground [&_[data-slot=sidebar-menu-sub-button]>svg]:size-4",
  "[&_[data-slot=sidebar-group-label]]:h-7 [&_[data-slot=sidebar-group-label]]:px-3 [&_[data-slot=sidebar-group-label]]:text-xs [&_[data-slot=sidebar-group-label]]:font-medium [&_[data-slot=sidebar-group-label]]:text-muted-foreground",
  "[&_[data-slot=sidebar-menu-badge]]:text-xs [&_[data-slot=sidebar-menu-badge]]:font-normal [&_[data-slot=sidebar-menu-badge]]:tabular-nums [&_[data-slot=sidebar-menu-badge]]:text-[oklch(0.60_0.015_286.067)]",
  "[&_[data-slot=sidebar-menu]]:gap-px [&_[data-slot=sidebar-separator]]:bg-sidebar-border",
].join(" ");
// 收起时 (#736 主人 12-17): 切换器与头像回到图标列中轴, 同其他图标 (multica)
const ICON_AXIS = "group-data-[collapsible=icon]:h-8 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:p-0!";
const HIDE_ICON = "group-data-[collapsible=icon]:hidden";
const TALL_HOVER = "rounded-lg transition-colors duration-150 hover:bg-sidebar-accent data-[state=open]:bg-sidebar-accent";

// 顶部切换器列工作区 (新手村, HX-OA...): 切换在这里; 选中后进入该工作区的第一个项目
function ProjectSwitcher() {
  const { view, current } = useProjects();
  const cur = current === DM_PROJECT_ID ? undefined : findProject(view, current);
  const ws = cur && view.workspaces.find((w) => w.id === cur.workspace);
  const firstOf = (id: string) => view.projects.find((p) => p.workspace === id && p.id !== DM_PROJECT_ID && p.role !== undefined) ?? view.projects.find((p) => p.workspace === id);
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton data-tall size="lg" tooltip={`切换工作区 (当前 ${ws?.name ?? DM_PROJECT_NAME})`} className={`h-12 gap-2.5 px-3 ${TALL_HOVER} ${ICON_AXIS}`}>
              {ws ? <WorkspaceFace ws={ws} /> : <MessageSquare className="size-4" />}
              <span className={`min-w-0 flex-1 leading-tight ${HIDE_ICON}`}>
                <span className="block truncate text-sm font-semibold text-foreground">{ws?.name ?? DM_PROJECT_NAME}</span>
                <span className="block truncate text-xs text-muted-foreground">工作区</span>
              </span>
              <ChevronsUpDown className={`size-4 text-muted-foreground ${HIDE_ICON}`} />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          {/* multica 工作区菜单: w-64, 标题 12px 灰, 当前项打勾 */}
          <DropdownMenuContent side="right" align="start" sideOffset={18} className="w-64">
            <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">工作区</DropdownMenuLabel>
            {view.workspaces.map((w) => (
              <DropdownMenuItem key={w.id} onSelect={() => { const p = firstOf(w.id); if (p) projects.enter(p.id); }} className="gap-2.5">
                <WorkspaceFace ws={w} />
                <span className="min-w-0 flex-1 truncate">{w.name}</span>
                {w.id === ws?.id && <Check className="size-4 text-muted-foreground" />}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

// 紧凑状态芯片 (multica 计数芯片): 按内容宽, 一行 图标 · 标签 · 数字 · 点; 细目进提示
function StatusCell({ icon: Icon, label, n, note, tone }: { icon: LucideIcon; label: string; n: number; note: string; tone: "destructive" | "success" }) {
  return (
    <SidebarMenuItem className="w-auto">
      <SidebarMenuButton
        data-tall
        tooltip={`${label} ${n}: ${note}`}
        className={`h-7 w-auto gap-1 border border-sidebar-border px-1.5 text-xs ${TALL_HOVER} group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:border-transparent group-data-[collapsible=icon]:p-0!`}
      >
        <Icon className="size-3.5! stroke-2" />
        <span className="font-medium text-muted-foreground group-data-[collapsible=icon]:hidden">{label}</span>
        <span className="font-semibold tabular-nums text-foreground group-data-[collapsible=icon]:hidden">{n}</span>
        <span className="flex group-data-[collapsible=icon]:absolute group-data-[collapsible=icon]:top-1 group-data-[collapsible=icon]:right-1">
          <LiveDot tone={tone} live={tone === "success"} />
        </span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

function StatusPair() {
  return (
    <SidebarMenu className="flex-row flex-nowrap gap-1! group-data-[collapsible=icon]:flex-col">
      <StatusCell icon={BellRing} label="需要我" n={CONFIRMS + TODOS} note={`${CONFIRMS} 确认 · ${TODOS} 待办`} tone="destructive" />
      <StatusCell icon={Activity} label="进行中" n={RUNNING} note="Agent 任务" tone="success" />
    </SidebarMenu>
  );
}

// 一个可展开的条目: V1 去处 和 nav.tsx 条目共用
// 不用 CollapsibleTrigger asChild: 它把 data-slot 换成 collapsible-trigger, 行丢了皮肤, 左缘错位 (v5 的资源行)
function Branch({ e, active, go, badge }: { e: Entry; active: boolean; go: (at: string) => void; badge?: ReactNode }) {
  const [open, setOpen] = useState(active);
  const subs = e.subs ?? [];
  const head = (
    <SidebarMenuButton
      isActive={active && !subs.length}
      tooltip={e.label}
      aria-expanded={subs.length ? open : undefined}
      onClick={() => {
        if (subs.length) setOpen(!open);
        go(e.at);
      }}
    >
      <e.icon />
      <span>{e.label}</span>
    </SidebarMenuButton>
  );
  const count = badge ?? e.count;
  if (!subs.length)
    return (
      <SidebarMenu>
        <SidebarMenuItem>
          {head}
          {e.unread ? <UnreadBadge n={e.unread} /> : count ? <SidebarMenuBadge>{count}</SidebarMenuBadge> : null}
        </SidebarMenuItem>
      </SidebarMenu>
    );
  return (
    <SidebarMenu>
      <Collapsible asChild open={open}>
        <SidebarMenuItem>
          {head}
          {count ? <SidebarMenuBadge className="right-8">{count}</SidebarMenuBadge> : null}
          <ChevronRight className={`pointer-events-none absolute top-2 right-2 size-4 text-muted-foreground transition-transform duration-150 group-data-[collapsible=icon]:hidden ${open ? "rotate-90" : ""}`} />
          <CollapsibleContent>
            <SidebarMenuSub>
              {subs.map((s, i) => (
                <SidebarMenuSubItem key={s.label}>
                  <SidebarMenuSubButton isActive={active && i === 0}>
                    <s.icon />
                    <span className="truncate">{s.label}</span>
                  </SidebarMenuSubButton>
                </SidebarMenuSubItem>
              ))}
            </SidebarMenuSub>
          </CollapsibleContent>
        </SidebarMenuItem>
      </Collapsible>
    </SidebarMenu>
  );
}

// 未读角标: multica 的蓝色小圆点数字 (盲审: 红色实心太跳)
function UnreadBadge({ n }: { n: number }) {
  return (
    <SidebarMenuBadge aria-label={`${n} 条未读`} className="top-2! right-2 h-4 min-w-4 justify-center rounded-full bg-[oklch(0.623_0.214_259.815)] px-1 text-[10px]! font-medium! text-white!">
      {n > 99 ? "99+" : n}
    </SidebarMenuBadge>
  );
}

// 项目段: 只列当前工作区的项目组 (星标与当前在前, 其余收进 "更多"); 切工作区在顶部切换器
function CurrentGroups({ shut }: { shut: boolean }) {
  const { view, current } = useProjects();
  const [more, setMore] = useState(false);
  const cur = findProject(view, current);
  const node = workspaceTree(view).find((n) => n.workspace.id === cur?.workspace);
  if (!node || shut) return null;
  const sec = treeSections([node], starredProjects(view), current, new Map(), more ? new Set([node.workspace.id]) : new Set())[0]!;
  return (
    <SidebarGroup className="px-2 py-0 group-data-[collapsible=icon]:hidden">
      <SidebarGroupContent>
        <SidebarMenu>
          {sec.shown.map((p) => (
            <SidebarMenuItem key={p.id}>
              <SidebarMenuButton isActive={p.id === current} onClick={() => projects.enter(p.id)}>
                <ProjectFace p={p} size={16} />
                <span className="truncate">{p.name}</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          ))}
          {(sec.hidden > 0 || more) && (
            <SidebarMenuItem>
              <SidebarMenuButton onClick={() => setMore(!more)} aria-expanded={more}>
                <ChevronDown className={`transition-transform duration-150 ${more ? "rotate-180" : ""}`} />
                <span>{more ? "收起" : `更多 (${sec.hidden})`}</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          )}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  );
}

function NavEntry({ area, active, go }: { area: string; active: boolean; go: (at: string) => void }) {
  const owner = useUser()?.role === "owner";
  const counts = useNavCounts();
  const n = NAV.find((x) => x.area === area)!;
  const e: Entry = { at: n.area, label: n.label, icon: n.icon, subs: (n.subs ?? []).filter((s) => !s.owner || owner) };
  const c = counts[n.area];
  return <Branch e={e} active={active} go={go} badge={c && <CountBadge c={c} />} />;
}

function Account() {
  const user = useUser();
  return (
    <div className="flex items-center gap-1 group-data-[collapsible=icon]:flex-col group-data-[collapsible=icon]:items-center">
      <SidebarMenu className="min-w-0 flex-1 group-data-[collapsible=icon]:flex-none">
        <SidebarMenuItem>
          <SidebarMenuButton data-tall size="lg" tooltip={user?.display} className={`h-12 gap-2.5 px-3 ${TALL_HOVER} ${ICON_AXIS}`}>
            {user && <PersonAvatar uid={user.id} name={user.display} size="sm" online />}
            <span className={`min-w-0 leading-tight ${HIDE_ICON}`}>
              <span className="block truncate text-sm font-medium text-foreground">{user?.display}</span>
              <span className="block truncate text-xs text-muted-foreground">在线 · {user?.role === "owner" ? "主人" : "成员"}</span>
            </span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      </SidebarMenu>
      <Button variant="ghost" size="icon-sm" aria-label="设置" className="rounded-lg text-muted-foreground transition-colors duration-150 hover:bg-sidebar-accent hover:text-foreground">
        <Settings className="size-4" />
      </Button>
      <SidebarTrigger className="rounded-lg text-muted-foreground transition-colors duration-150 hover:bg-sidebar-accent hover:text-foreground" />
    </div>
  );
}

// ---- 块: 布局里的一项 ----
type Def = { token: Token; label: string; icon: LucideIcon; group: string };
const PALETTE: Def[] = [
  { token: "sw", label: "工作区切换", icon: ChevronsUpDown, group: "头部" },
  { token: "status", label: "状态卡 需要我 / 进行中", icon: BellRing, group: "头部" },
  ...ENTRIES.map((e) => ({ token: `p:${e.at}`, label: e.label, icon: e.icon, group: "去处" })),
  ...NAV.map((n) => ({ token: `n:${n.area}`, label: n.label, icon: n.icon, group: "导航 (nav.tsx)" })),
  { token: "tree", label: "当前工作区的项目组", icon: FolderTree, group: "列表" },
  { token: "recent", label: "当前项目会话", icon: History, group: "列表" },
  { token: "acct", label: "头像行", icon: UserRound, group: "底部" },
  { token: "h:分组", label: "分组标题", icon: Heading, group: "结构" },
  { token: "hr", label: "分隔线", icon: Minus, group: "结构" },
];
function known(t: Token): boolean {
  if (t.startsWith("h:")) return true;
  return PALETTE.some((d) => d.token === t);
}
const TOP = new Set(["sw"]);

// 分组标题可折叠 (multica PanelSection): 12px 灰字, 收起时标题后露 ChevronDown -90°, 展开时悬停才露; 150ms
function SectionHead({ label, first, shut, flip }: { label: string; first: boolean; shut: boolean; flip: () => void }) {
  return (
    <SidebarGroupLabel asChild className={`group/section mx-2 ${first ? "" : "mt-3"}`}>
      <button type="button" aria-expanded={!shut} onClick={flip} className="flex w-auto items-center gap-1 transition-colors duration-150 hover:text-foreground">
        <span className="truncate">{label}</span>
        <ChevronDown className={`size-3.5! shrink-0 transition-[rotate,opacity] duration-150 ${shut ? "-rotate-90" : "opacity-0 group-hover/section:opacity-100"}`} />
      </button>
    </SidebarGroupLabel>
  );
}

function Block({ t, at, go, first, shut, flip }: { t: Token; at: string; go: (at: string) => void; first: boolean; shut: boolean; flip: () => void }) {
  if (t === "sw") return <ProjectSwitcher />;
  if (t === "status") return <div className="px-2 py-1">{<StatusPair />}</div>;
  if (t === "tree")
    return (
      <>
        <SectionHead label="项目" first={first} shut={shut} flip={flip} />
        <CurrentGroups shut={shut} />
      </>
    );
  if (t === "recent")
    return (
      <>
        <SectionHead label="最近会话" first={first} shut={shut} flip={flip} />
        {/* Recent 自带的标题和 "列表" 藏掉, 用同款标题; 行仍是 Recent 的 */}
        {!shut && (
          <div className="group-data-[collapsible=icon]:hidden [&_[data-slot=sidebar-group-action]]:hidden [&_[data-slot=sidebar-group-label]]:hidden [&>[data-slot=sidebar-group]]:py-0">
            <Recent />
          </div>
        )}
      </>
    );
  if (t === "acct") return <Account />;
  if (t === "hr") return <SidebarSeparator className="mx-3 my-2" />;
  if (t.startsWith("h:")) return <SectionHead label={t.slice(2)} first={first} shut={shut} flip={flip} />;
  if (t.startsWith("p:")) {
    const e = ENTRIES.find((x) => x.at === t.slice(2))!;
    return (
      <div className="px-2">
        <Branch e={e} active={e.at === at} go={go} />
      </div>
    );
  }
  const area = t.slice(2);
  return (
    <div className="px-2">
      <NavEntry area={area} active={area === at} go={go} />
    </div>
  );
}

// 搭建时每块套一层: 可拖, 悬停出 ×, 拖过时画插入线; 块里的交互关掉, 免得误点
type Edit = { over: number | null; setOver: (i: number | null) => void; drop: (i: number, data: string) => void; remove: (i: number) => void };
const EditCtx = createContext<Edit | null>(null);

function Slot({ i, children }: { i: number; children: ReactNode }) {
  const ed = useContext(EditCtx);
  if (!ed) return <>{children}</>;
  const onOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const r = e.currentTarget.getBoundingClientRect();
    ed.setOver(e.clientY > r.top + r.height / 2 ? i + 1 : i);
  };
  return (
    <div
      data-slot-i={i}
      draggable
      onDragStart={(e) => e.dataTransfer.setData("text/plain", `move:${i}`)}
      onDragOver={onOver}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        ed.drop(ed.over ?? i, e.dataTransfer.getData("text/plain"));
      }}
      className="group/slot relative cursor-grab rounded-lg outline-1 -outline-offset-1 outline-transparent transition-[outline-color] duration-150 hover:outline-sidebar-ring active:cursor-grabbing"
    >
      {ed.over === i && <div className="pointer-events-none absolute inset-x-2 -top-px z-10 h-0.5 rounded-full bg-sidebar-ring" />}
      {ed.over === i + 1 && <div className="pointer-events-none absolute inset-x-2 -bottom-px z-10 h-0.5 rounded-full bg-sidebar-ring" />}
      <div className="pointer-events-none">{children}</div>
      <button
        type="button"
        aria-label="移除"
        onClick={() => ed.remove(i)}
        className="absolute top-1 right-1 z-20 hidden size-5 items-center justify-center rounded-md bg-sidebar-accent text-muted-foreground transition-colors duration-150 group-hover/slot:flex hover:text-foreground"
      >
        <X className="size-3.5" />
      </button>
    </div>
  );
}

function ProposedSidebar({ layout, at, go }: { layout: Token[]; at: string; go: (at: string) => void }) {
  // 开头连续的 切换/搜索 进头部, 结尾连续的头像行进底部, 其余进内容区; V1 默认布局正好还原 V1
  const [shut, setShut] = useState<ReadonlySet<number>>(new Set());
  const flip = (i: number) => setShut((s) => { const n = new Set(s); if (!n.delete(i)) n.add(i); return n; });
  // 收起的标题藏住它下面连续的去处 (p: / n:), 到下一个非去处块为止
  const hidden = new Set<number>();
  let owner = -1;
  layout.forEach((t, i) => {
    if (t.startsWith("h:")) owner = i;
    else if (t.startsWith("p:") || t.startsWith("n:")) { if (owner >= 0 && shut.has(owner)) hidden.add(i); }
    else owner = -1;
  });
  const items = layout.map((t, i) => ({ t, i })).filter(({ t, i }) => !hidden.has(i) && !(t === "recent" && at === "res"));
  let head = 0;
  while (head < items.length && TOP.has(items[head]!.t)) head++;
  let foot = items.length;
  while (foot > head && items[foot - 1]!.t === "acct") foot--;
  const render = (xs: typeof items) => xs.map(({ t, i }, k) => <Slot key={`${i}:${t}`} i={i}>{<Block t={t} at={at} go={go} first={k === 0} shut={shut.has(i)} flip={() => flip(i)} />}</Slot>);
  return (
    <Sidebar collapsible="icon" variant="inset" style={MC_DARK} className={`${SKIN} [&_[data-slot=sidebar-container]]:duration-200 [&_[data-slot=sidebar-container]]:ease-out`}>
      <SidebarHeader className="gap-1 px-2 pt-2 pb-1">{render(items.slice(0, head))}</SidebarHeader>
      <SidebarContent className="gap-1 px-0">{render(items.slice(head, foot))}</SidebarContent>
      <SidebarFooter className="px-2">{render(items.slice(foot))}</SidebarFooter>
    </Sidebar>
  );
}

// 每个侧栏装在自己的框里: transform 让 HX-UI Sidebar 的 fixed 定位相对框, 两栏才能并排
// 提案栏可拖宽 (#736 主人 12-17): 右缘拖动 200 到 400, 双击复原 240, 存本机; 悬停或拖动时一条 2px 竖线 (multica)
const PROTO_W_KEY = "aioa.proto.sidebarW";
const W_MIN = 200;
const W_MAX = 400;
const W_BASE = 240;
function Frame({ title, note, open, onOpen, resizable, children }: { title: string; note: string; open: boolean; onOpen: (o: boolean) => void; resizable?: boolean; children: ReactNode }) {
  const [w, setW] = useState(() => Math.min(W_MAX, Math.max(W_MIN, Number(localStorage.getItem(PROTO_W_KEY)) || W_BASE)));
  const [dragging, setDragging] = useState(false);
  const save = (v: number) => {
    setW(v);
    localStorage.setItem(PROTO_W_KEY, String(v));
  };
  const down = (e: RPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const left = e.currentTarget.parentElement?.getBoundingClientRect().left ?? 0;
    e.preventDefault();
    setDragging(true);
    const move = (ev: PointerEvent) => save(Math.round(Math.min(W_MAX, Math.max(W_MIN, ev.clientX - left))));
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      document.body.style.removeProperty("cursor");
      setDragging(false);
    };
    document.body.style.cursor = "col-resize";
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const width = resizable ? ({ "--sidebar-width": `${w}px` } as CSSProperties) : SIDEBAR_W;
  return (
    <div style={MC_DARK} className="relative h-svh w-[25rem] shrink-0 overflow-hidden border-r border-border bg-background [transform:translateZ(0)]">
      {resizable && open && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="拖动调整侧栏宽度, 双击复原"
          title="拖动调整宽度, 双击复原"
          onPointerDown={down}
          onDoubleClick={() => save(W_BASE)}
          data-dragging={dragging || undefined}
          style={{ left: w - 6 }}
          className="absolute inset-y-0 z-30 w-3 cursor-col-resize after:absolute after:inset-y-0 after:left-1/2 after:w-0.5 after:-translate-x-1/2 after:transition-colors after:duration-150 hover:after:bg-sidebar-ring data-dragging:after:bg-sidebar-ring"
        />
      )}
      <SidebarProvider open={open} onOpenChange={onOpen} className={`h-full min-h-0 ${dragging ? "[&_[data-slot=sidebar-container]]:transition-none [&_[data-slot=sidebar-gap]]:transition-none" : ""}`} style={width}>
        {children}
        <SidebarInset className="min-w-0 justify-center">
          <KitQuiet hint={note}>{title}</KitQuiet>
        </SidebarInset>
      </SidebarProvider>
    </div>
  );
}

const PALETTE_ROW =
  "flex h-8 w-full cursor-grab items-center gap-2.5 rounded-lg px-3 text-left text-sm text-muted-foreground transition-colors duration-150 hover:bg-sidebar-accent hover:text-foreground active:cursor-grabbing [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:stroke-2";

function Builder({ v, go }: { v: View; go: (patch: Partial<View>) => void }) {
  const [over, setOver] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const layout = v.layout;
  const set = (l: Token[]) => go({ layout: l.length ? l : V1 });
  const config = { kind: "hx-aioa/sidebar-layout", version: 1, state: v.state, blocks: layout };
  const json = JSON.stringify(config, null, 2);
  const addAt = (i: number, t: Token) => set([...layout.slice(0, i), t, ...layout.slice(i)]);
  const append = (t: Token) => {
    const end = layout.lastIndexOf("acct");
    addAt(end >= 0 && end === layout.length - 1 ? end : layout.length, t);
  };
  const ed: Edit = {
    over,
    setOver,
    remove: (i) => set(layout.filter((_, k) => k !== i)),
    drop: (to, data) => {
      setOver(null);
      if (data.startsWith("add:")) return addAt(to, data.slice(4));
      if (!data.startsWith("move:")) return;
      const from = Number(data.slice(5));
      const t = layout[from]!;
      const rest = layout.filter((_, k) => k !== from);
      const at = to > from ? to - 1 : to;
      set([...rest.slice(0, at), t, ...rest.slice(at)]);
    },
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(json);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = json;
      document.body.append(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  const rename = (i: number) => {
    const t = layout[i]!;
    const name = window.prompt("分组标题", t.slice(2));
    if (name) set(layout.map((x, k) => (k === i ? `h:${name}` : x)));
  };
  const groups = [...new Set(PALETTE.map((d) => d.group))];
  const open = v.state === "expanded";
  return (
    <div style={MC_DARK} className="flex h-svh w-full bg-background text-foreground">
      {/* 左: 组件面板 */}
      <aside className="flex w-64 shrink-0 flex-col border-r border-sidebar-border bg-sidebar">
        <div className="flex h-12 items-center px-4 text-sm font-semibold">组件</div>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
          {groups.map((g) => (
            <div key={g} className="mt-3 first:mt-0">
              <div className="flex h-7 items-center px-3 text-xs font-medium text-muted-foreground">{g}</div>
              {PALETTE.filter((d) => d.group === g).map((d) => (
                <button
                  key={d.token}
                  type="button"
                  draggable
                  onDragStart={(e) => e.dataTransfer.setData("text/plain", `add:${d.token}`)}
                  onClick={() => append(d.token)}
                  title="拖到右边, 或点一下加到末尾"
                  className={PALETTE_ROW}
                >
                  <d.icon />
                  <span className="min-w-0 flex-1 truncate">{d.label}</span>
                  {layout.includes(d.token) && <Check className="text-[oklch(0.60_0.015_286.067)]" />}
                </button>
              ))}
            </div>
          ))}
        </div>
      </aside>
      {/* 中: 实时侧栏 */}
      <div
        className="flex min-w-0 flex-1"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => ed.drop(over ?? layout.length, e.dataTransfer.getData("text/plain"))}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(null);
        }}
      >
        <div className="contents">
          <div
            className="relative h-svh w-[20rem] shrink-0 overflow-hidden border-r border-sidebar-border [transform:translateZ(0)]"
            onDoubleClick={(e) => {
              const el = (e.target as HTMLElement).closest("[data-slot-i]");
              const i = el ? Number(el.getAttribute("data-slot-i")) : -1;
              if (i >= 0 && layout[i]?.startsWith("h:")) rename(i);
            }}
          >
            <SidebarProvider open={open} onOpenChange={(o) => go({ state: o ? "expanded" : "icon" })} className="h-full min-h-0" style={SIDEBAR_W}>
              <EditCtx.Provider value={ed}>
                <ProposedSidebar layout={layout} at="chat" go={() => undefined} />
              </EditCtx.Provider>
              <SidebarInset className="min-w-0" />
            </SidebarProvider>
          </div>
          {/* 右: 工具条 + 当前配置 */}
          <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-12 shrink-0 items-center gap-2 border-b border-sidebar-border px-4">
            <span className="text-sm font-semibold">侧栏搭建器</span>
            <span className="text-xs text-muted-foreground">拖入或拖动排序 · 悬停点 × 移除 · 双击标题改名</span>
            <span className="flex-1" />
            <Button variant="ghost" size="sm" className="rounded-lg text-muted-foreground hover:bg-sidebar-accent hover:text-foreground" onClick={() => go({ state: open ? "icon" : "expanded" })}>
              <PanelLeft className="size-4" />
              {open ? "收起" : "展开"}
            </Button>
            <Button variant="ghost" size="sm" className="rounded-lg text-muted-foreground hover:bg-sidebar-accent hover:text-foreground" onClick={() => set(V1)}>
              <RotateCcw className="size-4" />
              重置为默认
            </Button>
            <Button size="sm" className="rounded-lg" onClick={copy}>
              {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
              {copied ? "已复制" : "复制配置"}
            </Button>
          </div>
          <div className="flex min-h-0 flex-1 flex-col gap-2 p-4">
            <div className="text-xs font-medium text-muted-foreground">配置 (复制后贴给我们)</div>
            <pre className="min-h-0 flex-1 overflow-auto rounded-lg border border-sidebar-border bg-sidebar p-3 font-mono text-xs leading-5 text-muted-foreground">{json}</pre>
          </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function SidebarProtoHarness() {
  const [ready, setReady] = useState(false);
  const [v, go] = useView();
  const { setMode } = useTheme();
  useEffect(() => void boot().then(() => setReady(true)), []);
  useEffect(() => {
    // 只画暗色; 外层 harness 的主题 effect 在子组件之后跑, 推迟一拍
    const t = setTimeout(() => setMode("dark"));
    return () => clearTimeout(t);
  }, [v.variant]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!ready) return null;
  if (v.variant === "builder") return <Builder v={v} go={go} />;
  const open = v.state === "expanded";
  const onOpen = (o: boolean) => go({ state: o ? "expanded" : "icon" });
  const before = (
    <Frame key="before" title="现在" note="Sidebar.tsx 原样" open={open} onOpen={onOpen}>
      <AppSidebar area="chat" />
    </Frame>
  );
  const after = (
    <Frame key="after" title="提案" note="V1 布局 · multica 样式 · 我们的组件" open={open} onOpen={onOpen} resizable>
      <ProposedSidebar layout={V1} at={v.at} go={(at) => go({ at })} />
    </Frame>
  );
  const shown = v.variant === "compare" ? [before, after] : v.variant === "before" ? [before] : [after];
  return <div className="flex h-svh w-full bg-background">{shown}</div>;
}
