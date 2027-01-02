import { ArrowRight, ExternalLink, EyeOff, Link2, Palette } from "lucide-react";
import { copyText, fullLink, useKitMenu } from "../kit/KitMenu";
import { LiveDot } from "@hx/ui/effects/live-dot";
import { useTheme } from "@hx/ui/theme";
import { Button } from "@hx/ui/ui/button";
import { Kbd } from "@hx/ui/ui/kbd";
import { Separator } from "@hx/ui/ui/separator";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from "@hx/ui/ui/dropdown-menu";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarTrigger,
  useSidebar,
} from "@hx/ui/ui/sidebar";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@hx/ui/ui/collapsible";
import { Tooltip, TooltipContent, TooltipTrigger } from "@hx/ui/ui/tooltip";
import { Activity, ChartColumn, ChevronDown, ChevronRight, LayoutGrid, ListChecks, Megaphone, MessageSquare, Moon, ScrollText, Search, Settings, Sun, UserRound, type LucideIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type CSSProperties, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import { useLinkState, useUser } from "../../app/hooks";
import { topBar, useTopBar } from "../../core/topbar";
import { link, useLoc, type AreaId } from "../../app/router";
import { setSpaceState, spaceIcon, useSpaces } from "../../core/spaces";
import { PersonAvatar } from "../people/PersonAvatar";
import { useNavIcons } from "../../core/home-tabs";
import { IconPicker } from "./IconPicker";
import { NavIcon } from "./NavIcon";
import { useMounts } from "../../core/slots";
import { PAGE_SEG } from "../pview/Slot";
import { NewProjectAction, ProjectTree, WorkspaceSwitcher } from "./ProjectTree";
import { Recent } from "./Recent";
import { StatusPair } from "./SidebarFly";
import { NAV, useNavKeys, useResNav, type NavItem, type NavSub } from "./nav";
import { Bell } from "../bell/Bell";
import { UPDATES_TITLE, versionLabel } from "../updates/parts";
import { useNotesState } from "../../core/release-notes";
import { BOT_BOARD_TITLE, BoardIcon } from "../overview/BotBoard";
import { GLOBAL_PROGRESS_TITLE, LEDGER_TITLE, OP_PAGE_TITLE, pageEntries } from "@hx-aioa/protocol";
import { hxRegion } from "../../core/constants";

const LINK_TEXT: Record<string, string> = {
  idle: "准备连接",
  online: "已连接",
  connecting: "连接中",
  offline: "未连接, 正在重连",
};

// 电脑侧栏 (#736 原型 v6, 精简 #2549): 工作区切换 → 需要我 / 进行中 (全局的事只有这两枚芯片: 收件箱并进需要我, Agent 状态并进进行中) → 工作台 (总览 ▸ 任务看板 / 全局进展 / 落实总账, 资源, 插件; GitHub 额度在 资源 → GitHub 里, #780) → 项目 → 最近会话 → 头像行 (更新动态在 ⚙ 菜单)。
// HX-UI Sidebar (inset, Ctrl+B 收成图标栏); 宽度可拖 (右缘, 200 到 400, 双击复原 240, 存本机)。
// 切点 (#578 P4 落地时按 id 包 withPoint): ui.shell.sidebar (整栏与分段顺序), ui.shell.nav (工作台各项与子项), ui.shell.account (头像行与菜单), ui.shell.resize (拖宽)
type Save = (icon: string | null) => Promise<void>;
type Edit = { id: string; title: string; fallback: LucideIcon; save?: Save };
type OnEdit = (id: string, title: string, fallback: LucideIcon, to: string) => (e: MouseEvent) => void;
type Sub = NavSub & { area: AreaId };
const SPACE_PREFIX = "space:";
// 插件挂到 app.page 插槽的独立页面 (#214), 图标由插件清单给 (UI_ICONS)
const PAGE_PREFIX = "page:";
const HIDE_IN_ICON = "group-data-[collapsible=icon]:hidden";
const ICON_CENTER = "group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:p-0!";
const QUIET_BTN = "rounded-lg text-muted-foreground transition-colors duration-150 hover:bg-sidebar-accent hover:text-foreground";
// 服务器看板原在 总览 下, 侧栏里归到 资源 (原型 v6); 路由不变 #/overview/server
const SERVERS: Sub = { id: "#servers", label: "服务器", icon: ChartColumn, path: ["server"], owner: true, area: "overview" };
// 跨群的整页 (任务看板 #1324, 全局进展 #2216, 落实总账 #2259) 收进 总览 的子页 (#2549): 默认收起只占一行, 路由不变
const OVERVIEW_SUBS: Sub[] = [
  { id: "#bots", label: BOT_BOARD_TITLE, icon: BoardIcon, path: ["bots"], area: "overview" },
  { id: "#progress", label: GLOBAL_PROGRESS_TITLE, icon: ListChecks, path: ["progress"], area: "overview" },
  { id: "#ledger", label: LEDGER_TITLE, icon: ScrollText, path: ["ledger"], area: "overview" },
];

// multica PANEL_ROW_CLASS 的写法, 只用令牌色: 32px 行, 8px 圆角, 14px 灰字, 悬停与选中 sidebar-accent; 分组标题 12px; data-tall 的行自管高度
const SKIN = [
  "[&_[data-slot=sidebar-menu-button]:not([data-tall])]:h-8 [&_[data-slot=sidebar-menu-button]:not([data-tall])]:gap-2.5 [&_[data-slot=sidebar-menu-button]:not([data-tall])]:px-3",
  "[&_[data-slot=sidebar-menu-button]]:rounded-lg [&_[data-slot=sidebar-menu-button]]:text-sm [&_[data-slot=sidebar-menu-button]]:text-muted-foreground [&_[data-slot=sidebar-menu-button]]:transition-colors [&_[data-slot=sidebar-menu-button]]:duration-150",
  "[&_[data-slot=sidebar-menu-button]:hover]:text-foreground [&_[data-slot=sidebar-menu-button][data-active=true]]:font-normal [&_[data-slot=sidebar-menu-button][data-active=true]]:text-foreground",
  "[&_[data-slot=sidebar-menu-button]>svg]:size-4 [&_[data-slot=sidebar-menu-sub]]:mx-3.5 [&_[data-slot=sidebar-menu-sub]]:gap-px [&_[data-slot=sidebar-menu-sub]]:px-2.5",
  "[&_[data-slot=sidebar-menu-sub-button]]:h-7 [&_[data-slot=sidebar-menu-sub-button]]:gap-2.5 [&_[data-slot=sidebar-menu-sub-button]]:rounded-lg [&_[data-slot=sidebar-menu-sub-button]]:text-sm [&_[data-slot=sidebar-menu-sub-button]]:text-muted-foreground",
  "[&_[data-slot=sidebar-menu-sub-button]:hover]:text-foreground [&_[data-slot=sidebar-menu-sub-button][data-active=true]]:text-foreground [&_[data-slot=sidebar-menu-sub-button]>svg]:size-4",
  "[&_[data-slot=sidebar-group-label]]:h-7 [&_[data-slot=sidebar-group-label]]:px-3 [&_[data-slot=sidebar-group-label]]:text-xs [&_[data-slot=sidebar-group-label]]:font-medium [&_[data-slot=sidebar-group-label]]:text-muted-foreground",
  "[&_[data-slot=sidebar-menu-badge]]:text-xs [&_[data-slot=sidebar-menu-badge]]:font-normal [&_[data-slot=sidebar-menu-badge]]:text-muted-foreground [&_[data-slot=sidebar-menu]]:gap-px",
].join(" ");

// 拖宽 (#736): 与消息栏列表的拖宽同一手法 (kit/Panes.tsx), 只是存的是整栏的 --sidebar-width
const WIDTH_KEY = "aioa.sidebarW";
export const SIDEBAR_W = { min: 200, max: 400, base: 240 } as const;
const NO_SLIDE = "[&_[data-slot=sidebar-container]]:transition-none [&_[data-slot=sidebar-gap]]:transition-none";
export type SidebarResize = { drag: (e: PointerEvent<HTMLDivElement>) => void; reset: () => void; dragging: boolean };
const clampW = (v: number) => Math.round(Math.min(SIDEBAR_W.max, Math.max(SIDEBAR_W.min, v)));

export function useSidebarWidth(): { style: CSSProperties; className: string; resize: SidebarResize } {
  const [w, setW] = useState(() => clampW(Number(localStorage.getItem(WIDTH_KEY)) || SIDEBAR_W.base));
  const [dragging, setDragging] = useState(false);
  const save = (v: number) => {
    setW(v);
    if (v === SIDEBAR_W.base) localStorage.removeItem(WIDTH_KEY);
    else localStorage.setItem(WIDTH_KEY, String(v));
  };
  const drag = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const left = e.currentTarget.closest("[data-slot=sidebar-container]")?.getBoundingClientRect().left ?? 0;
    e.preventDefault();
    setDragging(true);
    const move = (ev: globalThis.PointerEvent) => save(clampW(ev.clientX - left));
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      document.body.style.removeProperty("cursor");
      document.body.style.removeProperty("user-select");
      setDragging(false);
    };
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  return { style: { "--sidebar-width": `${w}px` } as CSSProperties, className: dragging ? NO_SLIDE : "", resize: { drag, reset: () => save(SIDEBAR_W.base), dragging } };
}

// 右缘把手: 悬停或拖动时一条 2px 竖线 (multica), 收成图标栏时不出现; 双击复原
function ResizeEdge({ resize }: { resize: SidebarResize }) {
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="拖动调整侧栏宽度, 双击复原"
      title="拖动调整宽度, 双击复原"
      onPointerDown={resize.drag}
      onDoubleClick={resize.reset}
      data-dragging={resize.dragging || undefined}
      className={`absolute inset-y-0 -right-1.5 z-20 w-3 cursor-col-resize after:absolute after:inset-y-0 after:left-1/2 after:w-0.5 after:-translate-x-1/2 after:transition-colors after:duration-150 hover:after:bg-sidebar-ring data-dragging:after:bg-sidebar-ring ${HIDE_IN_ICON}`}
    />
  );
}

export function AppSidebar({ area, resize }: { area: AreaId; resize?: SidebarResize }) {
  const loc = useLoc();
  const base = useNavIcons();
  const owner = useUser()?.role === "owner";
  const { list: spaces } = useSpaces();
  const shown = spaces.filter((s) => !s.state?.hidden);
  // 只作子页的 app.page (待办看板, 选择仓库) 不进插件栏 (#1738)
  const pages = pageEntries(useMounts("app.page"));
  const resNav = useResNav();
  // 插件空间的图标存在空间自己的 state.icon, 合进同一张表给 NavIcon 用; 资源子项插件给的图标垫在用户自选的下面
  const icons = useMemo(
    () => ({
      ...Object.fromEntries(resNav.flatMap((s) => (s.iconName ? [[s.id, s.iconName]] : []))),
      ...base,
      ...Object.fromEntries(shown.flatMap((s) => (spaceIcon(s) ? [[SPACE_PREFIX + s.id, spaceIcon(s)!]] : []))),
      ...Object.fromEntries(pages.flatMap((m) => (m.icon ? [[PAGE_PREFIX + m.id, m.icon]] : []))),
    }),
    [base, shown, pages, resNav],
  );
  const ov = NAV.find((n) => n.area === "overview")!;
  const res = NAV.find((n) => n.area === "res")!;
  const plug = NAV.find((n) => n.area === "plugins")!;
  const resSubs: Sub[] = [...resNav.map((s) => ({ ...s, area: res.area })), SERVERS].filter((s) => !s.owner || owner);
  const plugSubs: Sub[] = [
    ...shown.map((s) => ({ id: SPACE_PREFIX + s.id, label: s.title, icon: LayoutGrid, path: [s.id], area: plug.area })),
    ...pages.map((m) => ({ id: PAGE_PREFIX + m.id, label: m.title, icon: LayoutGrid, path: [PAGE_SEG, m.id], area: plug.area })),
  ];
  const [edit, setEdit] = useState<Edit | null>(null);
  // 右键任一项 (#167): 打开, 新标签页打开, 复制链接, 换图标 (与手机共用账号设置 homeTabs.icons)
  const menu = useKitMenu();
  const editOf: OnEdit = (id, title, fallback, to) =>
    menu.open(() => {
      const save: Save | undefined = id.startsWith(SPACE_PREFIX) ? (icon) => setSpaceState(id.slice(SPACE_PREFIX.length), { icon }) : undefined;
      return [
        { title },
        { label: "打开", icon: ArrowRight, onSelect: () => (location.hash = to) },
        { label: "在新标签页打开", icon: ExternalLink, onSelect: () => window.open(fullLink(to), "_blank") },
        { label: "复制链接", icon: Link2, onSelect: () => copyText(fullLink(to), "链接") },
        "sep",
        { label: "换图标", icon: Palette, onSelect: () => setEdit({ id, title, fallback, save }) },
        ...(id.startsWith(SPACE_PREFIX) ? [{ label: "在侧栏隐藏", icon: EyeOff, onSelect: () => void setSpaceState(id.slice(SPACE_PREFIX.length), { hidden: true }) }] : []),
      ];
    });
  useNavKeys();
  return (
    <Sidebar collapsible="icon" variant="inset" className={SKIN} {...hxRegion("sidebar")}>
      <SidebarHeader className="px-2 pt-2 pb-1">
        <WorkspaceSwitcher />
      </SidebarHeader>
      <SidebarContent className="gap-0">
        <SidebarGroup className="py-1">
          <StatusPair />
        </SidebarGroup>
        <Section id="work" label="工作台">
          <SidebarMenu>
            <Tree n={ov} subs={OVERVIEW_SUBS} active={area === "overview" && loc.path[0] !== SERVERS.path[0]} icons={icons} onEdit={editOf} />
            <Tree n={res} subs={resSubs} active={area === "res" || (area === "overview" && loc.path[0] === SERVERS.path[0])} icons={icons} onEdit={editOf} />
            <Tree n={plug} subs={plugSubs} active={area === "plugins"} icons={icons} onEdit={editOf} />
          </SidebarMenu>
        </Section>
        <Section id="proj" label="项目" hideInIcon action={<NewProjectAction />}>
          <ProjectTree />
        </Section>
        <Section
          id="recent"
          label="最近会话"
        >
          <Recent />
        </Section>
      </SidebarContent>
      {edit && <IconPicker id={edit.id} title={edit.title} current={icons[edit.id]} fallback={edit.fallback} save={edit.save} onClose={() => setEdit(null)} />}
      {menu.node}
      <SidebarFooter className="px-2 pb-2">
        <Me />
      </SidebarFooter>
      {resize && <ResizeEdge resize={resize} />}
    </Sidebar>
  );
}

const SECTION_KEY = "aioa.nav.sec.";

// 可折叠的分组 (multica PanelSection): 12px 灰字标题, 收起时露 ⌄ -90°, 展开时悬停才露; 收成图标栏时内容照常显示, 标题由 HX-UI 藏掉 (藏起的标题上移盖在上一行芯片上, 不接点击, #2549)
function Section({ id, label, hideInIcon, action, children }: { id: string; label: string; hideInIcon?: boolean; action?: ReactNode; children: ReactNode }) {
  const { state } = useSidebar();
  const [shut, setShut] = useState(() => localStorage.getItem(SECTION_KEY + id) === "1");
  const flip = (open: boolean) => {
    setShut(!open);
    localStorage.setItem(SECTION_KEY + id, open ? "0" : "1");
  };
  return (
    <Collapsible open={!shut || state === "collapsed"} onOpenChange={flip} asChild>
      <SidebarGroup className={`py-1 ${hideInIcon ? HIDE_IN_ICON : ""}`}>
        <SidebarGroupLabel asChild className="group/section w-auto group-data-[collapsible=icon]:pointer-events-none">
          <CollapsibleTrigger className="flex items-center gap-1 transition-colors duration-150 hover:text-foreground">
            <span className="truncate">{label}</span>
            <ChevronDown className={`size-3.5! shrink-0 transition-[rotate,opacity] duration-150 ${shut ? "-rotate-90" : "opacity-0 group-hover/section:opacity-100"}`} />
          </CollapsibleTrigger>
        </SidebarGroupLabel>
        {action}
        <CollapsibleContent>
          <SidebarGroupContent>{children}</SidebarGroupContent>
        </CollapsibleContent>
      </SidebarGroup>
    </Collapsible>
  );
}

const TREE_KEY = "aioa.nav.open.";

// 工作台里能展开的一项 (总览, 资源, 插件): 点名字进区域首页, 点右侧箭头 (独立按钮, 悬停提示列出子页) 展开子页;
// 当前区域默认展开, 正在某个子页时自动展开 (#2549), 展开状态按区域记住
function Tree({ n, subs, active, icons, onEdit }: { n: NavItem; subs: Sub[]; active: boolean; icons: Record<string, string>; onEdit: OnEdit }) {
  const loc = useLoc();
  const stored = localStorage.getItem(TREE_KEY + n.area);
  const on = (s: Sub) => loc.area === s.area && (loc.path[0] ?? "") === (s.path[0] ?? "") && (s.path[1] === undefined || loc.path[1] === s.path[1]);
  const inSub = subs.some(on);
  const [open, setOpen] = useState(stored === null ? active : stored === "1" || inSub);
  const toggle = (o: boolean) => {
    setOpen(o);
    localStorage.setItem(TREE_KEY + n.area, o ? "1" : "0");
  };
  // 从别处跳进子页 (老链接, 总览页里的卡片) 时展开, 让高亮的子项看得见; 不写本机, 用户收起的偏好照旧
  useEffect(() => {
    if (inSub) setOpen(true);
  }, [inSub]);
  const tip = `${open ? "收起" : "展开"} ${subs.map((x) => x.label).join(" / ")}`;
  return (
    <Collapsible asChild open={open} onOpenChange={toggle}>
      <SidebarMenuItem>
        <SidebarMenuButton asChild isActive={active && !subs.some(on)} tooltip={`${n.label}  Alt+${n.key}`}>
          <a href={link(n.area)} aria-current={active ? "page" : undefined} onContextMenu={onEdit(n.id, n.label, n.icon, link(n.area))}>
            <NavIcon icon={icons[n.id]} fallback={n.icon} />
            <span>{n.label}</span>
          </a>
        </SidebarMenuButton>
        {subs.length > 0 && (
          <Tooltip>
            <CollapsibleTrigger asChild>
              <TooltipTrigger asChild>
                <SidebarMenuAction aria-label={tip} data-tree-toggle={n.area} className="top-1! size-6! rounded-md text-muted-foreground hover:bg-sidebar-border hover:text-foreground [&[data-state=open]>svg]:rotate-90">
                  <ChevronRight className="transition-transform duration-150" />
                </SidebarMenuAction>
              </TooltipTrigger>
            </CollapsibleTrigger>
            <TooltipContent side="right">{tip}</TooltipContent>
          </Tooltip>
        )}
        <CollapsibleContent>
          <SidebarMenuSub>
            {subs.map((s) => (
              <SidebarMenuSubItem key={s.id}>
                <SidebarMenuSubButton asChild isActive={on(s)}>
                  <a href={link(s.area, ...s.path)} onContextMenu={onEdit(s.id, s.label, s.icon, link(s.area, ...s.path))}>
                    <NavIcon icon={icons[s.id]} fallback={s.icon} />
                    <span className="truncate">{s.label}</span>
                  </a>
                </SidebarMenuSubButton>
              </SidebarMenuSubItem>
            ))}
          </SidebarMenuSub>
        </CollapsibleContent>
      </SidebarMenuItem>
    </Collapsible>
  );
}

// 头像行: 头像进 我的; ⚙ 菜单放不在工作台里的去处 (消息列表, Agent 工作台, 更新动态, 我的) 与明暗; 有没看过的版本时 ⚙ 右上一个点, 菜单里 更新动态 行尾标版本号 (#787 #2549); 收起时三者竖排在图标列中轴
function Me() {
  const user = useUser();
  const { resolved, setMode } = useTheme();
  const dark = resolved === "dark";
  const go = (area: AreaId) => () => (location.hash = link(area));
  const key = (area: AreaId) => NAV.find((n) => n.area === area)?.key;
  const { unread } = useNotesState();
  const tag = unread[0] ? versionLabel(unread[0]) : "";
  const places: { area: AreaId; label: string; icon: LucideIcon }[] = [
    { area: "chat", label: "消息列表", icon: MessageSquare },
    { area: "agent", label: "Agent 工作台", icon: Activity },
    { area: "me", label: "我的与设置", icon: UserRound },
  ];
  return (
    <div className="flex items-center gap-1 group-data-[collapsible=icon]:flex-col group-data-[collapsible=icon]:items-center">
      <SidebarMenu className="min-w-0 flex-1 group-data-[collapsible=icon]:flex-none">
        <SidebarMenuItem>
          <SidebarMenuButton asChild data-tall size="lg" tooltip={user?.display} className={`h-12 gap-2.5 rounded-lg px-2 hover:bg-sidebar-accent ${ICON_CENTER}`}>
            <a href={link("me")}>
              {user && <PersonAvatar uid={user.id} name={user.display} size="sm" online />}
              <span className={`min-w-0 leading-tight ${HIDE_IN_ICON}`}>
                <span className="block truncate text-sm font-medium text-foreground">{user?.display}</span>
                <span className="block truncate text-xs text-muted-foreground">{user?.role === "owner" ? "主人" : "成员"}</span>
              </span>
            </a>
          </SidebarMenuButton>
        </SidebarMenuItem>
      </SidebarMenu>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={tag ? `更多去处与设置, 新版本 ${tag}` : "更多去处与设置"} className={`relative ${QUIET_BTN}`}>
            <Settings className="size-4" />
            {tag && <span data-updates-tag="" className="absolute top-1 right-1 size-1.5 rounded-full bg-brand" />}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="right" align="end" sideOffset={12} className="w-56">
          {places.map((p) => (
            <DropdownMenuItem key={p.area} onSelect={go(p.area)}>
              <p.icon />
              {p.label}
              <DropdownMenuShortcut>Alt+{key(p.area)}</DropdownMenuShortcut>
            </DropdownMenuItem>
          ))}
          <DropdownMenuItem onSelect={go("updates")} data-updates-entry="">
            <Megaphone />
            {UPDATES_TITLE}
            {tag && <DropdownMenuShortcut className="text-brand">{tag}</DropdownMenuShortcut>}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => setMode(dark ? "light" : "dark")}>
            {dark ? <Sun /> : <Moon />}
            {dark ? "换浅色" : "换深色"}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <SidebarTrigger className={`size-8 ${QUIET_BTN}`} />
    </div>
  );
}

// 内容区顶栏: 收起侧栏, 当前栏名, 连接状态, 搜索
export function TopBar({ area, onSearch, extra }: { area: AreaId; onSearch: () => void; extra?: ReactNode }) {
  const state = useLinkState();
  const online = state === "online";
  const label = NAV.find((n) => n.area === area)?.label ?? (area === "updates" ? UPDATES_TITLE : area === "docs" ? OP_PAGE_TITLE : undefined);
  // 栏可接管: 内容 portal 进槽, 搜索换成栏自己的面板; 自带连接状态 (Agent 栏的连接面板含 Hub 一行) 时这里不再显示 Hub 状态
  const own = useTopBar();
  const slot = useCallback((el: HTMLDivElement | null) => topBar.set({ node: el }), []);
  return (
    <header className="flex h-12 shrink-0 items-center gap-2 border-b px-3" {...hxRegion("topbar")}>
      <SidebarTrigger className="-ml-1" />
      <Separator orientation="vertical" className="mr-1 data-[orientation=vertical]:h-4" />
      <h1 className="shrink-0 whitespace-nowrap text-sm font-medium">{label}</h1>
      {!own.ownStatus && (
        <span className={`ml-2 flex shrink-0 items-center gap-1.5 whitespace-nowrap text-xs ${online ? "text-muted-foreground" : "text-destructive"}`}>
          <LiveDot tone={online ? "success" : "destructive"} live={online} />
          {LINK_TEXT[state] ?? state}
        </span>
      )}
      <div ref={slot} className="flex min-w-0 flex-1 items-center gap-2">
        {extra}
      </div>
      <Bell />
      <Button variant="outline" size="sm" className="w-56 min-w-8 shrink justify-start overflow-hidden text-muted-foreground" aria-label="搜索会话与页面" onClick={own.search ?? onSearch}>
        <Search />
        <span className="min-w-0 flex-1 truncate text-left">搜索会话与页面</span>
        <Kbd className="max-sm:hidden">Ctrl K</Kbd>
      </Button>
    </header>
  );
}
