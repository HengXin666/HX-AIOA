import { ArrowRight, ExternalLink, EyeOff, Link2, Palette } from "lucide-react";
import { copyText, fullLink, usePointMenu } from "../kit/PointMenu";
import { LiveDot } from "@hx/ui/effects/live-dot";
import { useTheme } from "@hx/ui/theme";
import { Button } from "@hx/ui/ui/button";
import { Kbd } from "@hx/ui/ui/kbd";
import { Separator } from "@hx/ui/ui/separator";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarRail,
  SidebarTrigger,
} from "@hx/ui/ui/sidebar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@hx/ui/ui/tooltip";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@hx/ui/ui/collapsible";
import {
  ChevronRight,
  LayoutGrid,
  Moon,
  Search,
  Sun,
  type LucideIcon,
} from "lucide-react";
import {
  useCallback,
  useMemo,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import { useLinkState, useMyFace, useUser } from "../../app/hooks";
import { topBar, useTopBar } from "../../core/topbar";
import { link, useLoc, type AreaId } from "../../app/router";
import { setSpaceState, spaceIcon, useSpaces } from "../../core/spaces";
import { UserAvatar } from "../UserAvatar";
import { useNavIcons } from "../../core/home-tabs";
import { IconPicker } from "./IconPicker";
import { NavIcon } from "./NavIcon";
import { useMounts } from "../../core/slots";
import { PAGE_SEG } from "../pview/Slot";
import { ProjectTree } from "./ProjectTree";
import { Recent } from "./Recent";
import { CountBadge, NAV, useNavCounts, useNavKeys, type NavItem } from "./nav";
import { Bell } from "../bell/Bell";

const LINK_TEXT: Record<string, string> = {
  idle: "准备连接",
  online: "已连接",
  connecting: "连接中",
  offline: "未连接, 正在重连",
};

// 电脑侧栏: HX-UI Sidebar (inset, 可收成图标栏, Ctrl+B 切换); 宽度与收起状态由组件记住
type Save = (icon: string | null) => Promise<void>;
type Edit = { id: string; title: string; fallback: LucideIcon; save?: Save };
type OnEdit = (
  id: string,
  title: string,
  fallback: LucideIcon,
  to: string,
) => (e: MouseEvent) => void;
const SPACE_PREFIX = "space:";
// 插件挂到 app.page 插槽的独立页面 (#214), 图标由插件清单给 (UI_ICONS)
const PAGE_PREFIX = "page:";

export function AppSidebar({ area }: { area: AreaId }) {
  const counts = useNavCounts();
  const base = useNavIcons();
  const { list: spaces } = useSpaces();
  const shown = spaces.filter((s) => !s.state?.hidden);
  const pages = useMounts("app.page");
  // 插件空间的图标存在空间自己的 state.icon, 合进同一张表给 NavIcon 用
  const icons = useMemo(
    () => ({
      ...base,
      ...Object.fromEntries(
        shown.flatMap((s) => {
          const i = spaceIcon(s);
          return i ? [[SPACE_PREFIX + s.id, i]] : [];
        }),
      ),
      ...Object.fromEntries(pages.flatMap((m) => (m.icon ? [[PAGE_PREFIX + m.id, m.icon]] : []))),
    }),
    [base, shown, pages],
  );
  const nav = NAV.map((n) =>
    n.area === "plugins"
      ? {
          ...n,
          subs: shown.map((s) => ({
            id: SPACE_PREFIX + s.id,
            label: s.title,
            icon: LayoutGrid,
            path: [s.id],
          })).concat(
            pages.map((m) => ({
              id: PAGE_PREFIX + m.id,
              label: m.title,
              icon: LayoutGrid,
              path: [PAGE_SEG, m.id],
            })),
          ),
        }
      : n,
  );
  const [edit, setEdit] = useState<Edit | null>(null);
  // 右键任一项 (#167): 打开, 新标签页打开, 复制链接, 换图标 (与手机共用账号设置 homeTabs.icons)
  const menu = usePointMenu();
  const editOf: OnEdit = (id, title, fallback, to) =>
    menu.open(() => {
      const save: Save | undefined = id.startsWith(SPACE_PREFIX)
        ? (icon) => setSpaceState(id.slice(SPACE_PREFIX.length), { icon })
        : undefined;
      return [
        { title },
        { label: "打开", icon: ArrowRight, onSelect: () => (location.hash = to) },
        { label: "在新标签页打开", icon: ExternalLink, onSelect: () => window.open(fullLink(to), "_blank") },
        { label: "复制链接", icon: Link2, onSelect: () => copyText(fullLink(to), "链接") },
        "sep",
        { label: "换图标", icon: Palette, onSelect: () => setEdit({ id, title, fallback, save }) },
        ...(id.startsWith(SPACE_PREFIX)
          ? [{ label: "在侧栏隐藏", icon: EyeOff, onSelect: () => void setSpaceState(id.slice(SPACE_PREFIX.length), { hidden: true }) }]
          : []),
      ];
    });
  useNavKeys();
  return (
    <Sidebar collapsible="icon" variant="inset">
      <SidebarHeader className="py-3">
        <Brand />
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel>工作台</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {nav.map((n) =>
                n.subs?.length ? (
                  <Tree
                    key={n.area}
                    n={n}
                    active={n.area === area}
                    icons={icons}
                    onEdit={editOf}
                    badge={counts[n.area] && <CountBadge c={counts[n.area]} />}
                  />
                ) : (
                  <SidebarMenuItem key={n.area}>
                    <SidebarMenuButton
                      asChild
                      isActive={n.area === area}
                      tooltip={`${n.label}  Alt+${n.key}`}
                    >
                      <a
                        href={link(n.area)}
                        aria-current={n.area === area ? "page" : undefined}
                        onContextMenu={editOf(n.id, n.label, n.icon, link(n.area))}
                      >
                        <NavIcon icon={icons[n.id]} fallback={n.icon} />
                        <span>{n.label}</span>
                      </a>
                    </SidebarMenuButton>
                    {counts[n.area] && (
                      <SidebarMenuBadge>
                        <CountBadge c={counts[n.area]} />
                      </SidebarMenuBadge>
                    )}
                  </SidebarMenuItem>
                ),
              )}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
        <ProjectTree />
        <Recent />
      </SidebarContent>
      {edit && (
        <IconPicker
          id={edit.id}
          title={edit.title}
          current={icons[edit.id]}
          fallback={edit.fallback}
          save={edit.save}
          onClose={() => setEdit(null)}
        />
      )}
      {menu.node}
      <SidebarFooter>
        <Me />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}

const TREE_KEY = "aioa.nav.open.";

// 树形一项 (#167): 点名字进区域首页, 点箭头展开子页; 当前区域默认展开, 展开状态按区域记住; 收成图标栏时只剩图标
function Tree({
  n,
  active,
  badge,
  icons,
  onEdit,
}: {
  n: NavItem;
  active: boolean;
  badge?: ReactNode;
  icons: Record<string, string>;
  onEdit: OnEdit;
}) {
  const loc = useLoc();
  const owner = useUser()?.role === "owner";
  const stored = localStorage.getItem(TREE_KEY + n.area);
  const [open, setOpen] = useState(stored === null ? active : stored === "1");
  const toggle = (o: boolean) => {
    setOpen(o);
    localStorage.setItem(TREE_KEY + n.area, o ? "1" : "0");
  };
  const subs = (n.subs ?? []).filter((s) => !s.owner || owner);
  const cur = active ? (loc.path[0] ?? "") : null;
  return (
    <Collapsible asChild open={open || active} onOpenChange={toggle}>
      <SidebarMenuItem>
        <SidebarMenuButton
          asChild
          isActive={active}
          tooltip={`${n.label}  Alt+${n.key}`}
        >
          <a
            href={link(n.area)}
            aria-current={active ? "page" : undefined}
            onContextMenu={onEdit(n.id, n.label, n.icon, link(n.area))}
          >
            <NavIcon icon={icons[n.id]} fallback={n.icon} />
            <span>{n.label}</span>
          </a>
        </SidebarMenuButton>
        {badge ? (
          <SidebarMenuBadge className="right-8">{badge}</SidebarMenuBadge>
        ) : null}
        <CollapsibleTrigger asChild>
          <button
            type="button"
            aria-label={`展开${n.label}`}
            className="absolute top-1.5 right-1 grid size-5 place-items-center rounded-md text-muted-foreground hover:bg-sidebar-accent group-data-[collapsible=icon]:hidden [&[data-state=open]>svg]:rotate-90"
          >
            <ChevronRight className="size-3.5 transition-transform" />
          </button>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <SidebarMenuSub>
            {subs.map((s) => {
              const on =
                cur !== null &&
                ((s.path[0] ?? "") === cur ||
                  (cur === "" && s === subs[0] && n.area !== "plugins"));
              return (
                <SidebarMenuSubItem key={s.label}>
                  <SidebarMenuSubButton asChild isActive={on}>
                    <a
                      href={link(n.area, ...s.path)}
                      onContextMenu={onEdit(s.id, s.label, s.icon, link(n.area, ...s.path))}
                    >
                      <NavIcon icon={icons[s.id]} fallback={s.icon} />
                      <span>{s.label}</span>
                    </a>
                  </SidebarMenuSubButton>
                </SidebarMenuSubItem>
              );
            })}
          </SidebarMenuSub>
        </CollapsibleContent>
      </SidebarMenuItem>
    </Collapsible>
  );
}

function Brand() {
  return (
    <a
      href={link("overview")}
      className="flex min-w-0 items-center gap-2.5 px-1"
    >
      <img src="/icon-192.png" alt="" className="size-8 shrink-0 rounded-lg" />
      <span className="min-w-0 leading-tight group-data-[collapsible=icon]:hidden">
        <span className="block truncate text-sm font-semibold">HX-AIOA</span>
        <span className="block truncate text-xs text-muted-foreground">
          消息与 Agent 工作台
        </span>
      </span>
    </a>
  );
}

function Me() {
  const user = useUser();
  const face = useMyFace();
  return (
    <div className="flex items-center gap-1 group-data-[collapsible=icon]:flex-col">
      <SidebarMenu className="min-w-0 flex-1">
        <SidebarMenuItem>
          <SidebarMenuButton asChild size="lg" tooltip={user?.display}>
            <a href={link("me")}>
              <UserAvatar id={face} name={user?.display ?? ""} size="sm" />
              <span className="min-w-0 leading-tight">
                <span className="block truncate text-sm font-medium">
                  {user?.display}
                </span>
                <span className="block truncate text-xs text-muted-foreground">
                  {user?.role === "owner" ? "主人" : "成员"}
                </span>
              </span>
            </a>
          </SidebarMenuButton>
        </SidebarMenuItem>
      </SidebarMenu>
      <ThemeToggle />
    </div>
  );
}

function ThemeToggle() {
  const { resolved, setMode } = useTheme();
  const dark = resolved === "dark";
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="切换明暗"
          onClick={() => setMode(dark ? "light" : "dark")}
        >
          {dark ? <Sun /> : <Moon />}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{dark ? "浅色" : "深色"}</TooltipContent>
    </Tooltip>
  );
}

// 内容区顶栏: 收起侧栏, 当前栏名, 连接状态, 搜索
export function TopBar({
  area,
  onSearch,
  extra,
}: {
  area: AreaId;
  onSearch: () => void;
  extra?: ReactNode;
}) {
  const state = useLinkState();
  const online = state === "online";
  const label = NAV.find((n) => n.area === area)?.label;
  // 栏可接管: 内容 portal 进槽, 搜索换成栏自己的面板; 自带连接状态 (Agent 栏的连接面板含 Hub 一行) 时这里不再显示 Hub 状态
  const own = useTopBar();
  const slot = useCallback(
    (el: HTMLDivElement | null) => topBar.set({ node: el }),
    [],
  );
  return (
    <header className="flex h-12 shrink-0 items-center gap-2 border-b px-3">
      <SidebarTrigger className="-ml-1" />
      <Separator
        orientation="vertical"
        className="mr-1 data-[orientation=vertical]:h-4"
      />
      <h1 className="text-sm font-medium">{label}</h1>
      {!own.ownStatus && (
        <span
          className={`ml-2 flex items-center gap-1.5 text-xs ${online ? "text-muted-foreground" : "text-destructive"}`}
        >
          <LiveDot tone={online ? "success" : "destructive"} live={online} />
          {LINK_TEXT[state] ?? state}
        </span>
      )}
      <div ref={slot} className="flex min-w-0 flex-1 items-center gap-2">
        {extra}
      </div>
      <Bell />
      <Button
        variant="outline"
        size="sm"
        className="w-56 shrink-0 justify-start text-muted-foreground"
        onClick={own.search ?? onSearch}
      >
        <Search />
        <span className="flex-1 text-left">搜索会话与页面</span>
        <Kbd>Ctrl K</Kbd>
      </Button>
    </header>
  );
}
