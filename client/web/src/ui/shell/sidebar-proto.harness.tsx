import { DM_PROJECT_ID, DM_PROJECT_NAME, PATH_AVATAR, PATH_SETTINGS } from "@hx-aioa/protocol";
import { useTheme, type ThemeMode } from "@hx/ui/theme";
import { Button } from "@hx/ui/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@hx/ui/ui/collapsible";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@hx/ui/ui/dropdown-menu";
import { Kbd } from "@hx/ui/ui/kbd";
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
  SidebarRail,
  SidebarTrigger,
} from "@hx/ui/ui/sidebar";
import { Check, ChevronRight, ChevronsUpDown, MessageSquare, Search, Settings } from "lucide-react";
import { useEffect, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { useUser } from "../../app/hooks";
import type { AreaId } from "../../app/router";
import { chats } from "../../core/chats";
import { overviewRoute } from "../../core/overview-mock";
import { findProject, projects, useProjects } from "../../core/projects";
import { MOCK_USERS } from "../../core/projects-mock";
import { sendersRoute } from "../chat/senders-mock";
import { mockApi, mockAvatar, mockSignIn } from "../dev/harness";
import { KitQuiet } from "../kit";
import { promptsRoute } from "../me/prompts-mock";
import { PersonAvatar } from "../people/PersonAvatar";
import { adminRoute } from "../project/admin-mock";
import { CountBadge, NAV, useNavCounts, type NavItem } from "./nav";
import { ProjectFace } from "./PlaceFace";
import { Recent } from "./Recent";
import { AppSidebar } from "./Sidebar";

// ?mock=sidebar-proto (#736) v3: 回到 v1 布局 (顶部单个项目切换), 条目只取 nav.tsx 的 NAV (现有功能);
// 视觉与交互照 multica-ai/multica 的侧栏组件 (packages/ui/styles/tokens.css .dark, panel-nav.tsx PANEL_ROW_CLASS, sidebar.tsx)。
// 状态全在 hash 路径: #/proto/sidebar/<compare|before|after>/<expanded|icon>/<dark|light>/<area>
const VARIANTS = ["compare", "before", "after"] as const;
const STATES = ["expanded", "icon"] as const;
const THEMES = ["dark", "light"] as const;
const AREAS = NAV.map((n) => n.area);
type View = { variant: (typeof VARIANTS)[number]; state: (typeof STATES)[number]; theme: (typeof THEMES)[number]; at: AreaId };
const BASE = ["proto", "sidebar"];
const pick = <T extends string>(list: readonly T[], v: string | undefined): T => list.find((x) => x === v) ?? list[0]!;

function parse(hash: string): View {
  const seg = hash.replace(/^#\/?/, "").split("/").slice(BASE.length);
  return { variant: pick(VARIANTS, seg[0]), state: pick(STATES, seg[1]), theme: pick(THEMES, seg[2]), at: pick(AREAS, seg[3] ?? "chat") };
}
const hrefOf = (v: View) => `#/${[...BASE, v.variant, v.state, v.theme, v.at].join("/")}`;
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
  if (!location.hash.startsWith(`#/${BASE.join("/")}`)) location.hash = hrefOf(parse(""));
  await mockSignIn();
  chats.attach();
  projects.attach();
  await projects.reload();
  projects.enter(ENTER);
  await chats.loadChats().catch(() => undefined);
}

// multica 暗色 token (tokens.css .dark), 只覆盖 HX-UI 侧栏读的 CSS 变量, 不碰全局主题
const MC_DARK = {
  "--sidebar": "oklch(0.175 0.005 285.823)", // page-canvas: 面板底
  "--sidebar-foreground": "oklch(0.985 0 0)",
  "--sidebar-accent": "oklch(0.286 0.006 286.033)", // surface-hover
  "--sidebar-accent-foreground": "oklch(0.985 0 0)",
  "--sidebar-border": "oklch(1 0 0 / 10%)",
  "--sidebar-ring": "oklch(0.552 0.016 285.938)",
  "--muted-foreground": "oklch(0.705 0.015 286.067)",
  "--background": "oklch(0.148 0.005 285.823)", // app-shell: 外框
  "--radius": "0.5rem",
} as CSSProperties;

// 一行 = multica PANEL_ROW_CLASS: 32px 高, px-3, gap-2.5, 圆角 8px, 14px 字, 常态灰字, 悬停 surface-hover 白字, 选中 surface-selected, 图标 16px; 过渡 transition-colors 150ms
const ROW =
  "h-8 gap-2.5 rounded-lg px-3 text-sm font-normal text-muted-foreground transition-colors duration-150 hover:bg-sidebar-accent hover:text-foreground data-[active=true]:bg-[oklch(0.308_0.006_286.033)] data-[active=true]:font-normal data-[active=true]:text-foreground [&>svg]:size-4 [&>svg]:stroke-2";
// 分组标题 = PanelSection: 28px 高, pl-3, 12px medium 灰, 组间 20px
const LABEL = "h-7 px-3 text-xs font-medium text-muted-foreground";
// 计数 = PanelCount: 12px tabular-nums faint-foreground
const COUNT = "right-2 text-xs font-normal tabular-nums text-[oklch(0.60_0.015_286.067)]";

function ProjectSwitcher() {
  const { view, current } = useProjects();
  const cur = current === DM_PROJECT_ID ? undefined : findProject(view, current);
  const ws = cur && view.workspaces.find((w) => w.id === cur.workspace);
  const list = view.projects.filter((p) => p.workspace === cur?.workspace && p.id !== DM_PROJECT_ID);
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton
              tooltip={`切换项目 (当前 ${cur?.name ?? DM_PROJECT_NAME})`}
              className="h-12 gap-2.5 rounded-lg px-2 transition-colors duration-150 hover:bg-sidebar-accent data-[state=open]:bg-sidebar-accent"
            >
              {cur ? <ProjectFace p={cur} size={28} /> : <MessageSquare className="size-4" />}
              <span className="min-w-0 flex-1 truncate text-base font-semibold">{cur?.name ?? DM_PROJECT_NAME}</span>
              <ChevronsUpDown className="size-4 text-muted-foreground" />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          {/* multica 工作区菜单: w-64, 标题 12px 灰, 当前项打勾 */}
          <DropdownMenuContent align="start" sideOffset={6} className="w-64">
            <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">{ws?.name ?? "工作区"}</DropdownMenuLabel>
            {list.map((p) => (
              <DropdownMenuItem key={p.id} onSelect={() => projects.enter(p.id)} className="gap-2.5">
                <ProjectFace p={p} size={18} />
                <span className="min-w-0 flex-1 truncate">{p.name}</span>
                {p.id === current && <Check className="size-4 text-muted-foreground" />}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
      <SidebarMenuItem>
        <SidebarMenuButton tooltip="搜索  Ctrl K" className={ROW}>
          <Search />
          <span className="flex-1">搜索</span>
          <Kbd>Ctrl K</Kbd>
        </SidebarMenuButton>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

function Entry({ n, active, go, badge }: { n: NavItem; active: boolean; go: (at: AreaId) => void; badge?: ReactNode }) {
  const owner = useUser()?.role === "owner";
  const subs = (n.subs ?? []).filter((s) => !s.owner || owner);
  const head = (
    <SidebarMenuButton isActive={active} tooltip={`${n.label}  Alt+${n.key}`} onClick={() => go(n.area)} className={ROW}>
      <n.icon />
      <span>{n.label}</span>
    </SidebarMenuButton>
  );
  const count = badge ? <SidebarMenuBadge className={`${COUNT} ${subs.length ? "right-8" : ""}`}>{badge}</SidebarMenuBadge> : null;
  if (!subs.length)
    return (
      <SidebarMenuItem>
        {head}
        {count}
      </SidebarMenuItem>
    );
  return (
    <Collapsible asChild open={active} onOpenChange={(o) => go(o ? n.area : "chat")}>
      <SidebarMenuItem>
        <CollapsibleTrigger asChild>{head}</CollapsibleTrigger>
        {count}
        <ChevronRight className={`pointer-events-none absolute top-2 right-2 size-4 text-muted-foreground transition-transform duration-200 group-data-[collapsible=icon]:hidden ${active ? "rotate-90" : ""}`} />
        <CollapsibleContent>
          {/* multica SidebarMenuSub: mx-3.5 border-l px-2.5, 子项 28px */}
          <SidebarMenuSub className="mx-3.5 gap-px border-sidebar-border px-2.5">
            {subs.map((s, i) => (
              <SidebarMenuSubItem key={s.id}>
                <SidebarMenuSubButton isActive={active && i === 0} className={`${ROW} h-7 px-2`}>
                  <s.icon />
                  <span>{s.label}</span>
                </SidebarMenuSubButton>
              </SidebarMenuSubItem>
            ))}
          </SidebarMenuSub>
        </CollapsibleContent>
      </SidebarMenuItem>
    </Collapsible>
  );
}

function Account() {
  const user = useUser();
  return (
    <div className="flex items-center gap-1 group-data-[collapsible=icon]:flex-col">
      <SidebarMenu className="min-w-0 flex-1">
        <SidebarMenuItem>
          <SidebarMenuButton tooltip={user?.display} className={ROW}>
            {user && <PersonAvatar uid={user.id} name={user.display} size="sm" />}
            <span className="truncate text-foreground">{user?.display}</span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      </SidebarMenu>
      <Button variant="ghost" size="icon-sm" aria-label="设置" className="text-muted-foreground hover:bg-sidebar-accent hover:text-foreground">
        <Settings className="size-4" />
      </Button>
      <SidebarTrigger className="text-muted-foreground hover:bg-sidebar-accent hover:text-foreground" />
    </div>
  );
}

function ProposedSidebar({ at, go }: { at: AreaId; go: (at: AreaId) => void }) {
  const counts = useNavCounts();
  return (
    <Sidebar collapsible="icon" variant="inset" style={MC_DARK} className="[&_[data-slot=sidebar-container]]:duration-200 [&_[data-slot=sidebar-container]]:ease-out">
      <SidebarHeader className="gap-1 px-2 pt-2 pb-0">
        <ProjectSwitcher />
      </SidebarHeader>
      <SidebarContent className="gap-0 px-0">
        <SidebarGroup className="mt-5 px-2 py-0">
          <SidebarGroupLabel className={LABEL}>工作台</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu className="gap-px">
              {NAV.map((n) => (
                <Entry key={n.area} n={n} active={n.area === at} go={go} badge={counts[n.area] && <CountBadge c={counts[n.area]} />} />
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
        <Recent />
      </SidebarContent>
      <SidebarFooter className="px-2">
        <Account />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}

// 每个侧栏装在自己的框里: transform 让 HX-UI Sidebar 的 fixed 定位相对框, 两栏才能并排
function Frame({ title, note, open, onOpen, style, children }: { title: string; note: string; open: boolean; onOpen: (o: boolean) => void; style?: CSSProperties; children: ReactNode }) {
  return (
    <div style={style} className="relative h-svh w-[25rem] shrink-0 overflow-hidden border-r border-border bg-background [transform:translateZ(0)]">
      <SidebarProvider open={open} onOpenChange={onOpen} className="h-full min-h-0" style={{ "--sidebar-width": "17.5rem" } as CSSProperties}>
        {children}
        <SidebarInset className="min-w-0 justify-center">
          <KitQuiet hint={note}>{title}</KitQuiet>
        </SidebarInset>
      </SidebarProvider>
    </div>
  );
}

export default function SidebarProtoHarness() {
  const [ready, setReady] = useState(false);
  const [v, go] = useView();
  const { setMode } = useTheme();
  useEffect(() => void boot().then(() => setReady(true)), []);
  useEffect(() => {
    // 外层 harness 的主题 effect 在子组件之后跑, 推迟一拍再按路径设
    const t = setTimeout(() => setMode(v.theme as ThemeMode));
    return () => clearTimeout(t);
  }, [v.theme]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!ready) return null;
  const open = v.state === "expanded";
  const onOpen = (o: boolean) => go({ state: o ? "expanded" : "icon" });
  const before = (
    <Frame key="before" title="现在" note="Sidebar.tsx 原样" open={open} onOpen={onOpen}>
      <AppSidebar area={v.at} />
    </Frame>
  );
  const after = (
    <Frame key="after" title="v3" note="v1 布局 · multica 组件样式" open={open} onOpen={onOpen} style={v.theme === "dark" ? MC_DARK : undefined}>
      <ProposedSidebar at={v.at} go={(at) => go({ at })} />
    </Frame>
  );
  const shown = v.variant === "compare" ? [before, after] : v.variant === "before" ? [before] : [after];
  return <div className="flex h-svh w-full bg-background">{shown}</div>;
}
