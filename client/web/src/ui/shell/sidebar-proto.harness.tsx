import { DM_PROJECT_ID, DM_PROJECT_NAME, PATH_AVATAR, PATH_SETTINGS, type ChatMeta } from "@hx-aioa/protocol";
import { LiveDot } from "@hx/ui/effects/live-dot";
import { useTheme, type ThemeMode } from "@hx/ui/theme";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@hx/ui/ui/collapsible";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@hx/ui/ui/dropdown-menu";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupAction,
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
} from "@hx/ui/ui/sidebar";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@hx/ui/ui/tooltip";
import {
  AtSign,
  BellRing,
  CheckCheck,
  ChevronRight,
  ChevronsUpDown,
  Cloud,
  Container,
  FolderGit2,
  Folders,
  HardDrive,
  Inbox,
  LayoutGrid,
  Lock,
  MessagesSquare,
  Monitor,
  PanelLeft,
  Plus,
  Radio,
  Search,
  Server,
  Settings,
  SquareTerminal,
  UserPlus,
  Users,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { useChats, useUser } from "../../app/hooks";
import { chats } from "../../core/chats";
import { overviewRoute } from "../../core/overview-mock";
import { findProject, projects, useProjects } from "../../core/projects";
import { MOCK_USERS } from "../../core/projects-mock";
import { sendersRoute } from "../chat/senders-mock";
import { scopeOf } from "../chat-list/layout";
import { mockApi, mockAvatar, mockSignIn } from "../dev/harness";
import { AgentIcon, KitAvatar, KitQuiet, KitSegment } from "../kit";
import { promptsRoute } from "../me/prompts-mock";
import { PersonAvatar } from "../people/PersonAvatar";
import { adminRoute } from "../project/admin-mock";
import { ProjectFace, WorkspaceFace } from "./PlaceFace";
import { AppSidebar } from "./Sidebar";

// ?mock=sidebar-proto (#736, 结构见 #684): 侧栏原型, 只画侧栏; 现在 (真 AppSidebar) 与提案并排。一次性, 评审后按 #684 改真侧栏。
// 第 2 版 (主人 12-17 "还行" + 5 问): 按 multica 的 "图标栏 + 空间面板" 两层重排: 收件箱 (跨项目, 只放冲我来的) 与 项目会话 (当前项目的群) 分开, 去掉重复的 "最近会话";
// Agent 一级拆进 项目会话 (Agent 会话) 与 参与者 (Agent 名片: 归属, 计费, 谁能 @)。
// 状态全在 hash 路径: #/proto/sidebar/<before|after|compare>/<expanded|icon>/<dark|light>/<project|inbox|people|res>/<选中项>
const VARIANTS = ["compare", "before", "after"] as const;
const STATES = ["expanded", "icon"] as const;
const THEMES = ["dark", "light"] as const;
const SPACES = ["project", "inbox", "people", "res"] as const;
type Space = (typeof SPACES)[number];
type View = {
  variant: (typeof VARIANTS)[number];
  state: (typeof STATES)[number];
  theme: (typeof THEMES)[number];
  at: Space;
  sel: string;
};
const BASE = ["proto", "sidebar"];
const pick = <T extends string>(list: readonly T[], v: string | undefined): T => list.find((x) => x === v) ?? list[0]!;

function parse(hash: string): View {
  const seg = hash.replace(/^#\/?/, "").split("/").slice(BASE.length);
  return { variant: pick(VARIANTS, seg[0]), state: pick(STATES, seg[1]), theme: pick(THEMES, seg[2]), at: pick(SPACES, seg[3]), sel: decodeURIComponent(seg[4] ?? "") };
}
const hrefOf = (v: View) => `#/${[...BASE, v.variant, v.state, v.theme, v.at, ...(v.sel ? [encodeURIComponent(v.sel)] : [])].join("/")}`;
const subscribe = (fn: () => void) => {
  window.addEventListener("hashchange", fn);
  return () => window.removeEventListener("hashchange", fn);
};
function useView(): [View, (patch: Partial<View>) => void] {
  const v = parse(useSyncExternalStore(subscribe, () => location.hash));
  return [v, (patch) => (location.hash = hrefOf({ ...parse(location.hash), ...patch }))];
}
const hrefTo = (patch: Partial<View>) => hrefOf({ ...parse(location.hash), ...patch });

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

// ---- 原型假数据 (真数据: 收件箱 = 各项目 alerts + Agent 待确认 + need_me; Agent = ctx 令牌 + agent harness) ----
type Mode = "桥接" | "读写" | "只读" | "本机";
type AgentRow = { id: string; name: string; brand: string; owner: string; mode: Mode; mention: string; bill: string; work?: string; shared: boolean; here: boolean };
const AGENTS: AgentRow[] = [
  { id: "a_codex", name: "Codex · 侧栏重构", brand: "codex", owner: "恒心", mode: "本机", mention: "只有我", bill: "恒心的本机 CLI 订阅", work: "第 3 步 · 跑 tsc", shared: true, here: true },
  { id: "a_hark", name: "Hark 日报", brand: "hark", owner: "恒心", mode: "桥接", mention: "指定成员 2 人", bill: "恒心的网关账号", work: "整理今日需求", shared: true, here: true },
  { id: "a_review", name: "Reviewer", brand: "claude", owner: "林薇", mode: "读写", mention: "只有林薇", bill: "林薇的网关账号", shared: true, here: true },
  { id: "a_mine", name: "Claude Code · 私人", brand: "claude", owner: "恒心", mode: "本机", mention: "只有我", bill: "恒心的本机 CLI 订阅", shared: false, here: false },
];
const SOURCES = [
  { id: "s_gh", name: "GitHub Webhook", note: "HX-AIOA 推送 · 正常" },
  { id: "s_probe", name: "服务器探针", note: "上次失败 12 分钟前", bad: true },
];
type InboxRow = { id: string; kind: "confirm" | "at" | "alert"; project: string; chat: string; who: string; text: string; ago: string };
const INBOX: InboxRow[] = [
  { id: "i1", kind: "confirm", project: "开发组", chat: "Codex · 侧栏重构", who: "Codex", text: "要执行 git push, 等你批准", ago: "2 分" },
  { id: "i2", kind: "confirm", project: "产品组", chat: "Hark 日报", who: "Hark 日报", text: "小明 @ 了它, 本日额度已用 80%, 批准再跑", ago: "6 分" },
  { id: "i3", kind: "at", project: "产品组", chat: "需求评审", who: "小明", text: "@恒心 这版侧栏收件箱放第一个?", ago: "9 分" },
  { id: "i4", kind: "at", project: "测试组", chat: "回归测试", who: "小雨", text: "回复你: 回归跑完了, 2 个失败", ago: "31 分" },
  { id: "i5", kind: "alert", project: "资源", chat: "服务器探针", who: "探针", text: "hk-1 磁盘 92%", ago: "12 分" },
];
const KIND: Record<InboxRow["kind"], { label: string; icon: LucideIcon }> = {
  confirm: { label: "等我确认", icon: BellRing },
  at: { label: "@我 与回复", icon: AtSign },
  alert: { label: "告警", icon: Radio },
};

type RailItem = { at: Space; label: string; icon: LucideIcon; badge?: number; danger?: boolean };
const RAIL: RailItem[] = [
  { at: "inbox", label: "收件箱", icon: Inbox, badge: INBOX.length, danger: true },
  { at: "project", label: "会话", icon: MessagesSquare, badge: 7 },
  { at: "people", label: "参与者", icon: Users },
  { at: "res", label: "资源", icon: Server },
];

// ---- 图标栏 (multica app-rail: 56px, 工作区块在顶, 空间 = 图标 + 小字, 底部设置与账号; 面板收起时它还在) ----
function RailButton({ label, href, active, children, onClick }: { label: string; href?: string; active?: boolean; children: ReactNode; onClick?: () => void }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button asChild={!!href} variant={active ? "secondary" : "ghost"} aria-label={label} aria-current={active ? "page" : undefined} onClick={onClick} className="relative h-12 w-12 flex-col gap-0.5 px-0 text-muted-foreground aria-[current=page]:text-foreground">
          {href ? <a href={href}>{children}</a> : children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  );
}

function WorkspaceTiles() {
  const { view, current } = useProjects();
  const cur = findProject(view, current);
  const tiles = view.workspaces.filter((w) => w.member);
  return (
    <div className="flex flex-col items-center gap-1.5">
      {tiles.map((w) => (
        <Tooltip key={w.id}>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon" aria-label={`工作区 ${w.name}`} aria-current={cur?.workspace === w.id ? "true" : undefined} className="size-10 rounded-xl p-0 opacity-60 aria-[current=true]:opacity-100 aria-[current=true]:ring-2 aria-[current=true]:ring-sidebar-ring">
              <WorkspaceFace ws={w} size={32} />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="right">工作区 {w.name}</TooltipContent>
        </Tooltip>
      ))}
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="ghost" size="icon" aria-label={DM_PROJECT_NAME} className="size-10 rounded-xl text-muted-foreground">
            <Lock />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="right">{DM_PROJECT_NAME} (只限人与人)</TooltipContent>
      </Tooltip>
    </div>
  );
}

function Rail({ at, open, onOpen }: { at: Space; open: boolean; onOpen: (o: boolean) => void }) {
  const user = useUser();
  return (
    <nav aria-label="空间" className="flex h-full w-14 shrink-0 flex-col items-center gap-1 overflow-y-auto border-r border-sidebar-border bg-sidebar pt-3 pb-2.5">
      <WorkspaceTiles />
      <RailButton label="搜索  Ctrl K">
        <Search className="size-[18px]" />
      </RailButton>
      <div className="my-1 h-px w-8 bg-sidebar-border" />
      {RAIL.map((r) => (
        <RailButton key={r.at} label={r.label} href={hrefTo({ at: r.at, sel: "" })} active={r.at === at}>
          <r.icon className="size-5" />
          <span className="text-[10px] leading-none">{r.label}</span>
          {r.badge ? (
            <Badge variant={r.danger ? "destructive" : "secondary"} className="absolute top-0.5 right-0.5 h-4 min-w-4 px-1 text-[10px] tabular-nums">
              {r.badge}
            </Badge>
          ) : null}
        </RailButton>
      ))}
      <div className="mt-auto flex flex-col items-center gap-1">
        <RailButton label={open ? "收起面板  Ctrl B" : "展开面板  Ctrl B"} onClick={() => onOpen(!open)}>
          <PanelLeft className="size-[18px]" />
        </RailButton>
        <RailButton label="设置">
          <Settings className="size-[18px]" />
        </RailButton>
        {user && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="icon" aria-label={user.display} className="size-10 rounded-full">
                <PersonAvatar uid={user.id} name={user.display} size="sm" online />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="right">{user.display} · 在线</TooltipContent>
          </Tooltip>
        )}
      </div>
    </nav>
  );
}

// ---- 面板通用件 (multica panel-nav: h-12 标题头, caption 分组头 + 右侧数, 行高 2rem, 两行描述) ----
function PanelHead({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return (
    <SidebarHeader className="h-12 flex-row items-center gap-1 px-3 py-0">
      <div className="flex min-w-0 flex-1 items-center text-base font-semibold">{title}</div>
      {children}
    </SidebarHeader>
  );
}
function HeadAction({ label, icon: Icon }: { label: string; icon: LucideIcon }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={label} className="text-muted-foreground">
          <Icon />
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}
function Section({ label, count, action, children }: { label: string; count?: number; action?: ReactNode; children: ReactNode }) {
  return (
    <SidebarGroup className="py-1">
      <SidebarGroupLabel className="h-7">
        <span className="flex-1">{label}</span>
        {count !== undefined && <span className="tabular-nums">{count}</span>}
      </SidebarGroupLabel>
      {action}
      <SidebarGroupContent>
        <SidebarMenu className="gap-px">{children}</SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  );
}
function Row({ id, face, label, desc, trail, sel, dot }: { id: string; face: ReactNode; label: ReactNode; desc?: ReactNode; trail?: ReactNode; sel: string; dot?: "success" | "destructive" }) {
  return (
    <SidebarMenuItem>
      <SidebarMenuButton asChild isActive={sel === id} size={desc ? "lg" : "default"} className="gap-2.5">
        <a href={hrefTo({ sel: id })}>
          <span className="relative flex shrink-0">
            {face}
            {dot && <LiveDot tone={dot} live={dot === "success"} className="absolute -right-0.5 -bottom-0.5" />}
          </span>
          <span className="min-w-0 flex-1 leading-tight">
            <span className="block truncate">{label}</span>
            {desc && <span className="block truncate text-xs text-muted-foreground">{desc}</span>}
          </span>
          {trail}
        </a>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}
const Count = ({ n, strong }: { n: number; strong?: boolean }) => (n ? <span className={`shrink-0 text-xs tabular-nums ${strong ? "text-foreground" : "text-muted-foreground"}`}>{n}</span> : null);
const agentFace = (a: AgentRow, size = 20) => <KitAvatar face={{ kind: "agent", brand: a.brand }} name={a.name} size={size} />;

// ---- 会话 (项目): 头部切项目; 列当前项目的群 (按域分组, 同消息列表 layoutList) + 本项目的 Agent 会话; 点群 = 正文开会话 ----
function ProjectSwitch() {
  const { view, current } = useProjects();
  const cur = current === DM_PROJECT_ID ? undefined : findProject(view, current);
  const ws = cur && view.workspaces.find((w) => w.id === cur.workspace);
  const list = view.projects.filter((p) => p.workspace === cur?.workspace && p.id !== DM_PROJECT_ID);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" className="-ml-1.5 h-9 min-w-0 gap-2 px-1.5 text-base font-semibold">
          {cur && <ProjectFace p={cur} size={22} />}
          <span className="truncate">{cur?.name ?? DM_PROJECT_NAME}</span>
          <ChevronsUpDown className="size-4 text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-60">
        <DropdownMenuLabel>{ws?.name ?? "工作区"} 的项目</DropdownMenuLabel>
        {list.map((p) => (
          <DropdownMenuItem key={p.id} onSelect={() => projects.enter(p.id)}>
            <ProjectFace p={p} size={18} />
            {p.name}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem>
          <Folders />
          全部项目与工作区
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ChatRow({ c, sel }: { c: ChatMeta; sel: string }) {
  const unread = Math.max(0, (Number(c.channel) % 5) - 1);
  return <Row id={c.channel} sel={sel} face={<KitAvatar face={{ kind: "chat", channel: c.channel, photo: null }} name={c.title ?? c.channel} size={20} />} label={c.title || c.channel} trail={<Count n={unread} />} />;
}

function ProjectPanel({ sel }: { sel: string }) {
  const { view, current } = useProjects();
  const { chats: metas } = useChats();
  const scope = useMemo(() => scopeOf(view, current, metas), [view, current, metas]);
  const pinned = scope.rows.filter((c) => c.pinned);
  const loose = scope.rows.filter((c) => !c.pinned && !scope.domainOf(c.channel));
  const here = AGENTS.filter((a) => a.here);
  return (
    <>
      <PanelHead title={<ProjectSwitch />}>
        <HeadAction label="新建群聊" icon={Plus} />
      </PanelHead>
      <SidebarContent className="pb-3">
        {pinned.length > 0 && (
          <Section label="置顶">
            {pinned.map((c) => (
              <ChatRow key={c.channel} c={c} sel={sel} />
            ))}
          </Section>
        )}
        <Section label="群聊" count={scope.rows.length}>
          {loose.map((c) => (
            <ChatRow key={c.channel} c={c} sel={sel} />
          ))}
          {scope.domains.map((d) => {
            const rows = scope.rows.filter((c) => !c.pinned && scope.domainOf(c.channel) === d.id);
            const open = rows.some((c) => c.channel === sel) || d.ord === 0;
            return (
              <Collapsible key={d.id} asChild defaultOpen={open}>
                <SidebarMenuItem>
                  <CollapsibleTrigger asChild>
                    <SidebarMenuButton className="group/dom text-muted-foreground">
                      <ChevronRight className="transition-transform group-data-[state=open]/dom:rotate-90" />
                      <span className="flex-1">{d.name}</span>
                    </SidebarMenuButton>
                  </CollapsibleTrigger>
                  <SidebarMenuBadge>{rows.length}</SidebarMenuBadge>
                  <CollapsibleContent>
                    <SidebarMenuSub>
                      {rows.map((c) => (
                        <SidebarMenuSubItem key={c.channel}>
                          <SidebarMenuSubButton asChild isActive={sel === c.channel}>
                            <a href={hrefTo({ sel: c.channel })}>
                              <span className="truncate">{c.title || c.channel}</span>
                            </a>
                          </SidebarMenuSubButton>
                        </SidebarMenuSubItem>
                      ))}
                    </SidebarMenuSub>
                  </CollapsibleContent>
                </SidebarMenuItem>
              </Collapsible>
            );
          })}
        </Section>
        <Section label="Agent 会话" count={here.length}>
          {here.map((a) => (
            <Row
              key={a.id}
              id={a.id}
              sel={sel}
              face={agentFace(a)}
              dot={a.work ? "success" : undefined}
              label={a.name}
              desc={a.work ?? `${a.owner} 的 · 空闲`}
              trail={<Badge variant="outline" className="h-5 px-1.5 text-[10px] text-muted-foreground">{a.owner === "恒心" ? "我的" : a.owner}</Badge>}
            />
          ))}
        </Section>
      </SidebarContent>
    </>
  );
}

// ---- 收件箱: 跨全部项目, 只放冲我来的 (等我确认 / @我与回复 / 告警); 点一条 = 跳到那个项目的那个群并定位 ----
function InboxPanel({ sel }: { sel: string }) {
  return (
    <>
      <PanelHead title="收件箱">
        <HeadAction label="全部标为已读" icon={CheckCheck} />
      </PanelHead>
      <SidebarContent className="pb-3">
        {(Object.keys(KIND) as InboxRow["kind"][]).map((k) => {
          const rows = INBOX.filter((r) => r.kind === k);
          const K = KIND[k];
          return (
            <Section key={k} label={K.label} count={rows.length}>
              {rows.map((r) => (
                <Row
                  key={r.id}
                  id={r.id}
                  sel={sel}
                  face={<K.icon className={`size-4 ${k === "confirm" || k === "alert" ? "text-destructive" : "text-muted-foreground"}`} />}
                  label={
                    <>
                      <span className="text-muted-foreground">{r.project} · </span>
                      {r.chat}
                    </>
                  }
                  desc={`${r.who}: ${r.text}`}
                  trail={<span className="shrink-0 self-start pt-0.5 text-xs text-muted-foreground">{r.ago}</span>}
                />
              ))}
            </Section>
          );
        })}
      </SidebarContent>
    </>
  );
}

// ---- 参与者: 本项目 / 全部 (账号级) 两个范围; 人 = 圆头像 + 在线点, Agent = 品牌方块 + 模式 + 归属, 来源 = 信号图标 ----
const SCOPES = [
  { value: "proj", label: "本项目" },
  { value: "all", label: "全部" },
] as const;
function PeoplePanel({ sel }: { sel: string }) {
  const scope = sel === "all" ? "all" : "proj";
  const people = scope === "all" ? MOCK_USERS : MOCK_USERS.slice(0, 5);
  const agents = scope === "all" ? AGENTS : AGENTS.filter((a) => a.here);
  const working = agents.filter((a) => a.work);
  const bad = SOURCES.filter((s) => s.bad);
  return (
    <>
      <PanelHead title="参与者">
        <HeadAction label="邀请成员" icon={UserPlus} />
        <HeadAction label="接入 Agent" icon={Plus} />
      </PanelHead>
      <div className="px-3 pb-1">
        <KitSegment label="范围" fill options={SCOPES} value={scope} onChange={(v) => (location.hash = hrefTo({ sel: v }))} />
      </div>
      <SidebarContent className="pb-3">
        {bad.length > 0 && (
          <Section label="需要关注" count={bad.length}>
            {bad.map((s) => (
              <Row key={s.id} id={s.id} sel={sel} face={<Radio className="size-4 text-destructive" />} label={s.name} desc={s.note} />
            ))}
          </Section>
        )}
        <Section label="正在工作" count={working.length}>
          {working.map((a) => (
            <Row key={a.id} id={a.id} sel={sel} face={agentFace(a)} dot="success" label={a.name} desc={a.work} />
          ))}
        </Section>
        <Section label="人" count={people.length}>
          {people.slice(0, 5).map((u, i) => (
            <Row key={u.id} id={u.id} sel={sel} face={<PersonAvatar uid={u.id} name={u.display} size="xs" online={i < 3} />} label={u.display} trail={u.role !== "member" ? <Badge variant="outline" className="h-5 px-1.5 text-[10px] text-muted-foreground">{u.role === "owner" ? "主人" : "管理"}</Badge> : null} />
          ))}
        </Section>
        <Section label="Agent" count={agents.length}>
          {agents.map((a) => (
            <Row
              key={a.id}
              id={a.id}
              sel={sel}
              face={agentFace(a)}
              label={a.name}
              desc={`${a.owner} 的 · ${a.mode} · @: ${a.mention}`}
              trail={a.shared ? null : <Lock className="size-3.5 text-muted-foreground" />}
            />
          ))}
        </Section>
        <Section label="来源" count={SOURCES.length}>
          {SOURCES.map((s) => (
            <Row key={s.id} id={s.id} sel={sel} face={<Radio className="size-4 text-muted-foreground" />} label={s.name} />
          ))}
        </Section>
      </SidebarContent>
    </>
  );
}

// ---- 资源: 账号级, 与项目无关; 服务器看板并进主机 (待定 1) ----
const RES: { label: string; items: { id: string; label: string; icon: LucideIcon; n?: number }[] }[] = [
  { label: "机器", items: [ { id: "hosts", label: "主机", icon: Monitor, n: 3 }, { id: "term", label: "终端", icon: SquareTerminal }, { id: "docker", label: "Docker", icon: Container, n: 12 } ] },
  { label: "云与代码", items: [ { id: "cf", label: "CF 额度", icon: Cloud }, { id: "gh", label: "GitHub", icon: FolderGit2 } ] },
  { label: "存储与插件", items: [ { id: "drive", label: "网盘", icon: HardDrive }, { id: "spaces", label: "插件空间", icon: LayoutGrid, n: 4 } ] },
];
function ResPanel({ sel }: { sel: string }) {
  return (
    <>
      <PanelHead title="资源" />
      <SidebarContent className="pb-3">
        {RES.map((g) => (
          <Section key={g.label} label={g.label}>
            {g.items.map((r) => (
              <Row key={r.id} id={r.id} sel={sel} face={<r.icon className="size-4 text-muted-foreground" />} label={r.label} trail={<Count n={r.n ?? 0} />} />
            ))}
          </Section>
        ))}
      </SidebarContent>
    </>
  );
}

function ProposedPanel({ at, sel }: { at: Space; sel: string }) {
  return (
    <Sidebar collapsible="offcanvas" variant="sidebar">
      {at === "project" ? <ProjectPanel sel={sel} /> : at === "inbox" ? <InboxPanel sel={sel} /> : at === "people" ? <PeoplePanel sel={sel} /> : <ResPanel sel={sel} />}
    </Sidebar>
  );
}

// 正文占位: 说明点了什么会在正文出现什么 (原型不画正文)
function BodyNote({ at, sel }: { at: Space; sel: string }) {
  const a = AGENTS.find((x) => x.id === sel);
  if (a)
    return (
      <KitQuiet hint={`归属 ${a.owner} · ${a.mode} · 谁能 @: ${a.mention} · 计费: ${a.bill}${a.shared ? " · 项目成员可看" : " · 只有我"}`}>
        {a.name}
      </KitQuiet>
    );
  const hint: Record<Space, string> = {
    project: sel ? `正文: 群 ${sel} 的会话 (#/chat/${sel})` : "正文: 选一个群",
    inbox: sel ? "正文: 跳到那个项目的那个群并定位到这条" : "正文: 选一条",
    people: "正文: 人 / Agent / 来源 的名片",
    res: "正文: 资源页",
  };
  return <KitQuiet hint={hint[at]}>提案 v2</KitQuiet>;
}

// 每个侧栏装在自己的框里: transform 让 HX-UI Sidebar 的 fixed 定位相对框, 两栏才能并排
function Frame({ title, note, open, onOpen, rail, children }: { title: ReactNode; note: string; open: boolean; onOpen: (o: boolean) => void; rail?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex h-svh w-[26rem] shrink-0 overflow-hidden border-r border-border">
      {rail}
      <div className="relative h-full min-w-0 flex-1 overflow-hidden [transform:translateZ(0)]">
        <SidebarProvider open={open} onOpenChange={onOpen} className="h-full min-h-0">
          {children}
          <SidebarInset className="min-w-0 justify-center">{typeof title === "string" ? <KitQuiet hint={note}>{title}</KitQuiet> : title}</SidebarInset>
        </SidebarProvider>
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
    <Frame key="after" title={<BodyNote at={v.at} sel={v.sel} />} note="" open={open} onOpen={onOpen} rail={<Rail at={v.at} open={open} onOpen={onOpen} />}>
      <ProposedPanel at={v.at} sel={v.sel} />
    </Frame>
  );
  const shown = v.variant === "compare" ? [before, after] : v.variant === "before" ? [before] : [after];
  return (
    <TooltipProvider delayDuration={0}>
      <div className="flex h-svh w-full bg-background">{shown}</div>
    </TooltipProvider>
  );
}
