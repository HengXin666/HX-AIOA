import { DM_PROJECT_ID, DM_PROJECT_NAME, PATH_AVATAR, PATH_SETTINGS } from "@hx-aioa/protocol";
import { LiveDot } from "@hx/ui/effects/live-dot";
import { useTheme, type ThemeMode } from "@hx/ui/theme";
import { Button } from "@hx/ui/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@hx/ui/ui/collapsible";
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
import {
  Activity,
  BellRing,
  Bot,
  ChevronRight,
  ChevronsUpDown,
  Cloud,
  Container,
  FolderGit2,
  HardDrive,
  LayoutGrid,
  MessageSquare,
  Monitor,
  Radio,
  Search,
  Server,
  Settings,
  SquareTerminal,
  UserRound,
  Users,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { useUser } from "../../app/hooks";
import { MOCK_ITEMS, MOCK_WAITING } from "../../core/bell-mock";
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
import { ProjectFace } from "./PlaceFace";
import { ProjectTree } from "./ProjectTree";
import { Recent } from "./Recent";
import { AppSidebar } from "./Sidebar";

// ?mock=sidebar-proto (#736, 结构见 #684): 侧栏原型, 只画侧栏; 现在 (真 AppSidebar) 与提案并排。一次性, 评审后按 #684 改真侧栏。
// 状态全在 hash 路径: #/proto/sidebar/<before|after|compare>/<expanded|icon>/<dark|light>/<chat|people|res>
const VARIANTS = ["compare", "before", "after"] as const;
const STATES = ["expanded", "icon"] as const;
const THEMES = ["dark", "light"] as const;
const PLACES = ["chat", "people", "res"] as const;
type View = {
  variant: (typeof VARIANTS)[number];
  state: (typeof STATES)[number];
  theme: (typeof THEMES)[number];
  at: (typeof PLACES)[number];
};
type Place = View["at"];
const BASE = ["proto", "sidebar"];
const pick = <T extends string>(list: readonly T[], v: string | undefined): T => list.find((x) => x === v) ?? list[0]!;

function parse(hash: string): View {
  const seg = hash.replace(/^#\/?/, "").split("/").slice(BASE.length);
  return { variant: pick(VARIANTS, seg[0]), state: pick(STATES, seg[1]), theme: pick(THEMES, seg[2]), at: pick(PLACES, seg[3]) };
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

// 需要我 = 等我确认的 Agent 任务 + need_me 事件; 进行中是原型假数 (真数据取 Agent 任务的 running)
const CONFIRMS = MOCK_WAITING.length;
const TODOS = MOCK_ITEMS.filter((i) => i.ev.priority === "need_me").length;
const RUNNING = 2;

type Sub = { label: string; icon: LucideIcon };
type Entry = { at: Place; label: string; icon: LucideIcon; count?: number; subs?: Sub[] };
const ENTRIES: Entry[] = [
  { at: "chat", label: "消息", icon: MessageSquare, count: 12 },
  {
    at: "people",
    label: "参与者",
    icon: Users,
    subs: [
      { label: "人", icon: UserRound },
      { label: "Agent", icon: Bot },
      { label: "来源", icon: Radio },
    ],
  },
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
];

function ProjectHead() {
  const { view, current } = useProjects();
  const cur = current === DM_PROJECT_ID ? undefined : findProject(view, current);
  const ws = cur && view.workspaces.find((w) => w.id === cur.workspace);
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarMenuButton size="lg" tooltip={`切换项目 (当前 ${cur?.name ?? DM_PROJECT_NAME})`}>
          {cur ? <ProjectFace p={cur} size={32} /> : <MessageSquare />}
          <span className="min-w-0 flex-1 leading-tight">
            <span className="block truncate text-sm font-semibold">{cur?.name ?? DM_PROJECT_NAME}</span>
            <span className="block truncate text-xs text-muted-foreground">{ws?.name ?? "单聊"}</span>
          </span>
          <ChevronsUpDown className="text-muted-foreground" />
        </SidebarMenuButton>
      </SidebarMenuItem>
      <SidebarMenuItem>
        <SidebarMenuButton variant="outline" tooltip="搜索  Ctrl K" className="text-muted-foreground">
          <Search />
          <span className="flex-1">搜索会话, 页面, 指令</span>
          <Kbd>Ctrl K</Kbd>
        </SidebarMenuButton>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

function StatusCell({ icon: Icon, label, n, note, tone }: { icon: LucideIcon; label: string; n: number; note: string; tone: "destructive" | "success" }) {
  return (
    <SidebarMenuItem>
      <SidebarMenuButton size="lg" tooltip={`${label} ${n}: ${note}`} className="h-auto flex-col items-start gap-0.5 py-2 group-data-[collapsible=icon]:items-center">
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Icon className="size-4" />
          <span className="group-data-[collapsible=icon]:hidden">{label}</span>
          <LiveDot tone={tone} live={tone === "success"} />
        </span>
        <span className={`text-lg font-semibold tabular-nums group-data-[collapsible=icon]:hidden ${tone === "destructive" ? "text-destructive" : "text-foreground"}`}>{n}</span>
        <span className="truncate text-xs text-muted-foreground group-data-[collapsible=icon]:hidden">{note}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

function StatusPair() {
  return (
    <SidebarGroup className="py-1">
      <SidebarMenu className="grid grid-cols-2 gap-2 group-data-[collapsible=icon]:grid-cols-1">
        <StatusCell icon={BellRing} label="需要我" n={CONFIRMS + TODOS} note={`${CONFIRMS} 确认 · ${TODOS} 待办`} tone="destructive" />
        <StatusCell icon={Activity} label="进行中" n={RUNNING} note="Agent 任务" tone="success" />
      </SidebarMenu>
    </SidebarGroup>
  );
}

function Branch({ e, active, go }: { e: Entry; active: boolean; go: (at: Place) => void }) {
  const head = (
    <SidebarMenuButton isActive={active} tooltip={e.label} onClick={() => go(e.at)}>
      <e.icon />
      <span>{e.label}</span>
    </SidebarMenuButton>
  );
  if (!e.subs)
    return (
      <SidebarMenuItem>
        {head}
        {e.count ? <SidebarMenuBadge>{e.count}</SidebarMenuBadge> : null}
      </SidebarMenuItem>
    );
  return (
    <Collapsible asChild open={active} onOpenChange={(o) => go(o ? e.at : "chat")}>
      <SidebarMenuItem>
        <CollapsibleTrigger asChild>{head}</CollapsibleTrigger>
        <ChevronRight className={`pointer-events-none absolute top-2 right-2 size-4 text-muted-foreground transition-transform group-data-[collapsible=icon]:hidden ${active ? "rotate-90" : ""}`} />
        <CollapsibleContent>
          <SidebarMenuSub>
            {e.subs.map((s, i) => (
              <SidebarMenuSubItem key={s.label}>
                <SidebarMenuSubButton isActive={active && i === 0}>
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
          <SidebarMenuButton size="lg" tooltip={user?.display}>
            {user && <PersonAvatar uid={user.id} name={user.display} size="sm" online />}
            <span className="min-w-0 leading-tight">
              <span className="block truncate text-sm font-medium">{user?.display}</span>
              <span className="block truncate text-xs text-muted-foreground">在线 · {user?.role === "owner" ? "主人" : "成员"}</span>
            </span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      </SidebarMenu>
      <Button variant="ghost" size="icon-sm" aria-label="设置">
        <Settings />
      </Button>
      <SidebarTrigger />
    </div>
  );
}

function ProposedSidebar({ at, go }: { at: Place; go: (at: Place) => void }) {
  return (
    <Sidebar collapsible="icon" variant="inset">
      <SidebarHeader className="gap-2 py-3">
        <ProjectHead />
      </SidebarHeader>
      <SidebarContent>
        <StatusPair />
        <SidebarGroup>
          <SidebarGroupLabel>工作台</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {ENTRIES.map((e) => (
                <Branch key={e.at} e={e} active={e.at === at} go={go} />
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
        <ProjectTree />
        {at !== "res" && <Recent />}
      </SidebarContent>
      <SidebarFooter>
        <Account />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}

// 每个侧栏装在自己的框里: transform 让 HX-UI Sidebar 的 fixed 定位相对框, 两栏才能并排
function Frame({ title, note, open, onOpen, children }: { title: string; note: string; open: boolean; onOpen: (o: boolean) => void; children: ReactNode }) {
  return (
    <div className="relative h-svh w-[25rem] shrink-0 overflow-hidden border-r border-border [transform:translateZ(0)]">
      <SidebarProvider open={open} onOpenChange={onOpen} className="h-full min-h-0">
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
      <AppSidebar area="chat" />
    </Frame>
  );
  const after = (
    <Frame key="after" title="提案" note="#684 结构 · 原型" open={open} onOpen={onOpen}>
      <ProposedSidebar at={v.at} go={(at) => go({ at })} />
    </Frame>
  );
  const shown = v.variant === "compare" ? [before, after] : v.variant === "before" ? [before] : [after];
  return <div className="flex h-svh w-full bg-background">{shown}</div>;
}
