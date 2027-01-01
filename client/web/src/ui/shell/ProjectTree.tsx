import { DM_PROJECT_ID, DM_PROJECT_NAME, type ProjectView, type WorkspaceView } from "@hx-aioa/protocol";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@hx/ui/ui/dropdown-menu";
import { SidebarGroupAction, SidebarMenu, SidebarMenuAction, SidebarMenuBadge, SidebarMenuButton, SidebarMenuItem } from "@hx/ui/ui/sidebar";
import { Building2, Check, ChevronDown, ChevronRight, ChevronsUpDown, Ellipsis, ImagePlus, KeyRound, MessageCircle, Plus, Settings, Star, StarOff } from "lucide-react";
import { useMemo, useState, type MouseEvent } from "react";
import { useChats, useUser } from "../../app/hooks";
import { nav } from "../../app/router";
import { useProjectBadges } from "../../core/notify";
import { findProject, NO_BADGE, projectKeyOf, projects, starredProjects, useProjects, workspaceTree, type ProjectBadge } from "../../core/projects";
import { useKitMenu, type KitMenuItem } from "../kit/KitMenu";
import { creatableWorkspaces, pendingProjects } from "../project/admin-model";
import { createWorkspace } from "../project/api";
import { NewProject } from "../project/NewProject";
import { JOIN_PROJECT_TITLE, JoinProjectDialog } from "../project/ProjectInvite";
import { openProjectSettings, openWorkspaceSettings } from "../project/routes";
import { projectActivity, treeSections } from "./project-tree";
import { useChangeFace } from "./change-face";
import { ProjectFace, WorkspaceFace } from "./PlaceFace";
import { FLY_OFFSET } from "./SidebarFly";
import { KitNameDialog } from "../kit";

// 侧栏头部切换器 + "项目" 段 (#736, 原型 v6): 切换器列 私聊 与各工作区 (新手村, HX-OA...), 菜单向右开贴侧栏右缘;
// "项目" 段只列当前工作区的项目 (星标 + 当前 + 最近活跃, 其余收进 "更多"), 右键与 ⋯ 同一菜单 (星标, 头像, 项目设置)。
// 切点 (#578 P4): ui.shell.switcher (切换器与菜单项), ui.shell.projects (项目段与行菜单)
const MORE_KEY = "aioa.nav.ws.more";
const MAX_BADGE = 99;
const HIDE_IN_ICON = "group-data-[collapsible=icon]:hidden";
const ICON_CENTER = "group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:p-0!";

const loadSet = (k: string): Set<string> => {
  try {
    return new Set(JSON.parse(localStorage.getItem(k) ?? "[]") as string[]);
  } catch {
    return new Set();
  }
};
const flipIn = (set: Set<string>, id: string, k: string): Set<string> => {
  const next = new Set(set);
  if (!next.delete(id)) next.add(id);
  localStorage.setItem(k, JSON.stringify([...next]));
  return next;
};
// 进入项目即回到消息栏首页, 不留在别的项目的会话里
const enter = (id: string) => {
  projects.enter(id);
  nav("chat");
};
const cap = (n: number) => (n > MAX_BADGE ? `${MAX_BADGE}+` : n);

function wsAlerts(ws: string, all: readonly ProjectView[], badges: ReadonlyMap<string, ProjectBadge>): number {
  return all.filter((p) => p.workspace === ws).reduce((n, p) => n + (badges.get(p.id)?.alerts ?? 0), 0);
}

/** 头部切换器: 当前工作区 (或私聊) 与当前项目; 菜单向右开, 点工作区进它的第一个我加入的项目。 */
export function WorkspaceSwitcher() {
  const { view, current } = useProjects();
  const badges = useProjectBadges();
  const owner = useUser()?.role === "owner";
  const changeFace = useChangeFace();
  const [creating, setCreating] = useState<string | undefined | null>(null);
  const [addingWs, setAddingWs] = useState(false);
  const [joining, setJoining] = useState(false);
  const cur = findProject(view, current);
  const ws = cur && view.workspaces.find((w) => w.id === cur.workspace);
  const dm = current === DM_PROJECT_ID || !ws;
  const tree = workspaceTree(view).filter((n) => n.projects.length || n.workspace.manage);
  const firstOf = (w: WorkspaceView) => {
    const list = tree.find((n) => n.workspace.id === w.id)?.projects ?? [];
    return list.find((p) => p.role !== undefined) ?? list[0];
  };
  const pick = (w: WorkspaceView) => {
    const p = firstOf(w);
    if (p) enter(p.id);
    else if (w.manage) openWorkspaceSettings(w.id);
  };
  const canCreate = creatableWorkspaces(view).length > 0;
  const dmAlerts = badges.get(DM_PROJECT_ID)?.alerts ?? 0;
  const name = dm || !ws ? DM_PROJECT_NAME : ws.name;
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton data-tall size="lg" tooltip={`切换工作区 (当前 ${name})`} className={`h-12 gap-2.5 rounded-lg px-3 data-[state=open]:bg-sidebar-accent group-data-[collapsible=icon]:h-8 ${ICON_CENTER}`}>
              {dm || !ws ? <MessageCircle className="size-5!" /> : <WorkspaceFace ws={ws} />}
              <span className={`min-w-0 flex-1 leading-tight ${HIDE_IN_ICON}`}>
                <span className="block truncate text-sm font-medium text-foreground">{name}</span>
                <span className="block truncate text-xs text-muted-foreground">{dm ? "私聊" : (cur?.name ?? "工作区")}</span>
              </span>
              <ChevronsUpDown className={`size-4! text-muted-foreground ${HIDE_IN_ICON}`} />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="right" align="start" sideOffset={FLY_OFFSET} className="w-64">
            <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">工作区</DropdownMenuLabel>
            <DropdownMenuItem onSelect={() => enter(DM_PROJECT_ID)} className="gap-2.5">
              <MessageCircle />
              <span className="min-w-0 flex-1 truncate">{DM_PROJECT_NAME}</span>
              {dmAlerts > 0 && <span className="text-xs tabular-nums text-muted-foreground">{cap(dmAlerts)}</span>}
              {dm && <Check className="text-muted-foreground" />}
            </DropdownMenuItem>
            {tree.map(({ workspace: w }) => {
              const n = wsAlerts(w.id, view.projects, badges);
              return (
                <DropdownMenuItem key={w.id} onSelect={() => pick(w)} className="gap-2.5" data-ws={w.id}>
                  <WorkspaceFace ws={w} />
                  <span className="min-w-0 flex-1 truncate">{w.name}</span>
                  {n > 0 && <span className="text-xs tabular-nums text-muted-foreground">{cap(n)}</span>}
                  {!dm && w.id === ws?.id && <Check className="text-muted-foreground" />}
                </DropdownMenuItem>
              );
            })}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => setJoining(true)}>
              <KeyRound />
              {JOIN_PROJECT_TITLE}
            </DropdownMenuItem>
            {canCreate && (
              <DropdownMenuItem onSelect={() => setCreating(dm ? undefined : ws?.id)}>
                <Plus />
                新建项目
              </DropdownMenuItem>
            )}
            {owner && (
              <DropdownMenuItem onSelect={() => setAddingWs(true)}>
                <Building2 />
                新建工作区
              </DropdownMenuItem>
            )}
            {!dm && ws?.manage && (
              <>
                <DropdownMenuItem onSelect={() => changeFace({ kind: "workspace", id: ws.id })}>
                  <ImagePlus />
                  更换工作区头像
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => openWorkspaceSettings(ws.id)}>
                  <Settings />
                  工作区设置
                  {pendingProjects(view, ws.id).length > 0 && <span className="ml-auto text-xs text-muted-foreground">{pendingProjects(view, ws.id).length} 个待审批</span>}
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
      <JoinProjectDialog open={joining} onOpenChange={setJoining} />
      <NewProject open={creating !== null} onOpenChange={(o) => !o && setCreating(null)} workspace={creating ?? undefined} />
      <KitNameDialog
        open={addingWs}
        onClose={() => setAddingWs(false)}
        title="新建工作区"
        description="你是新工作区的管理员, 之后可以加人, 设谁能新建项目"
        placeholder="工作区名称, 如 HX-OA"
        confirm="新建"
        onSubmit={async (n) => {
          const w = await createWorkspace(n);
          if (w) openWorkspaceSettings(w.id);
        }}
      />
    </SidebarMenu>
  );
}

/** "项目" 段的新建按钮: 在当前工作区新建项目 (工作区允许时)。 */
export function NewProjectAction() {
  const { view, current } = useProjects();
  const [open, setOpen] = useState(false);
  const ws = view.workspaces.find((w) => w.id === findProject(view, current)?.workspace);
  if (!ws || ws.create === "no" || !creatableWorkspaces(view).some((w) => w.id === ws.id)) return null;
  return (
    <>
      <SidebarGroupAction className="top-2" title="在这个工作区新建项目" aria-label="新建项目" onClick={() => setOpen(true)}>
        <Plus />
      </SidebarGroupAction>
      <NewProject open={open} onOpenChange={setOpen} workspace={ws.id} />
    </>
  );
}

/** "项目" 段: 当前工作区的项目; 在私聊时只有私聊一行。 */
export function ProjectTree() {
  const { view, current } = useProjects();
  const { last, version, chats: metas } = useChats();
  const badges = useProjectBadges();
  const menu = useKitMenu();
  const changeFace = useChangeFace();
  const [more, setMore] = useState(() => loadSet(MORE_KEY));
  const stars = starredProjects(view);
  const activity = useMemo(() => projectActivity(metas, (c) => projectKeyOf(view, c.channel), (c) => last[c.channel]?.ts ?? c.updated), [metas, version, view]);
  const cur = findProject(view, current);
  const node = workspaceTree(view).find((n) => n.workspace.id === cur?.workspace);
  const projectMenu = (p: ProjectView): KitMenuItem[] => [
    { title: p.name },
    { label: "进入", icon: ChevronRight, onSelect: () => enter(p.id) },
    stars.has(p.id)
      ? { label: "取消星标", icon: StarOff, onSelect: () => void projects.toggleStar(p.id) }
      : { label: "星标", icon: Star, onSelect: () => void projects.toggleStar(p.id) },
    { label: "更换头像", icon: ImagePlus, onSelect: () => changeFace({ kind: "project", id: p.id }), hidden: !p.manage },
    { label: "项目设置", icon: Settings, onSelect: () => openProjectSettings(p.id), hidden: !p.manage },
  ];
  if (!node) {
    const dm = findProject(view, DM_PROJECT_ID);
    return (
      <SidebarMenu>{dm && <ProjectItem p={dm} label={DM_PROJECT_NAME} dm current={current === dm.id} starred={false} badge={badges.get(dm.id) ?? NO_BADGE} />}</SidebarMenu>
    );
  }
  const sec = treeSections([node], stars, current, activity, more)[0]!;
  const hiddenBadge = node.projects.filter((p) => !sec.shown.includes(p)).reduce((n, p) => n + (badges.get(p.id)?.alerts ?? 0), 0);
  return (
    <SidebarMenu>
      {sec.shown.map((p) => (
        <ProjectItem key={p.id} p={p} current={p.id === current} starred={stars.has(p.id)} badge={badges.get(p.id) ?? NO_BADGE} onMenu={menu.open(() => projectMenu(p))} />
      ))}
      {!sec.total && <li className="px-3 py-1 text-xs text-muted-foreground">还没有项目</li>}
      {(sec.hidden > 0 || more.has(node.workspace.id)) && (
        <SidebarMenuItem>
          <SidebarMenuButton onClick={() => setMore(flipIn(more, node.workspace.id, MORE_KEY))} aria-expanded={more.has(node.workspace.id)}>
            <ChevronDown className={`transition-transform duration-150 ${more.has(node.workspace.id) ? "rotate-180" : ""}`} />
            <span>{more.has(node.workspace.id) ? "收起" : `更多 (${sec.hidden})`}</span>
          </SidebarMenuButton>
          {!more.has(node.workspace.id) && hiddenBadge > 0 && <SidebarMenuBadge className="text-foreground">{cap(hiddenBadge)}</SidebarMenuBadge>}
        </SidebarMenuItem>
      )}
      {menu.node}
    </SidebarMenu>
  );
}

function ProjectItem({ p, label, dm, current, starred, badge, onMenu }: { p: ProjectView; label?: string; dm?: boolean; current: boolean; starred: boolean; badge: ProjectBadge; onMenu?: (e: MouseEvent) => void }) {
  // 数字与消息列表 "未读" 同数 (#527, 都来自 chats.badge); 有提醒时亮色
  const n = badge.unread;
  const tag = p.status === "pending" ? "等审批" : p.role === undefined ? "未加入" : undefined;
  return (
    <SidebarMenuItem data-project={p.id}>
      <SidebarMenuButton isActive={current} aria-current={current ? "true" : undefined} onClick={() => enter(p.id)} onContextMenu={onMenu}>
        {dm ? <MessageCircle /> : <ProjectFace p={p} size={16} />}
        <span className={`truncate ${badge.unread ? "text-foreground" : ""}`}>{label ?? p.name}</span>
        {starred && <Star className="size-3! shrink-0 fill-current text-warning" aria-label="已星标" />}
        {tag && <span className="shrink-0 text-[10px] text-muted-foreground">{tag}</span>}
      </SidebarMenuButton>
      {n > 0 && (
        <SidebarMenuBadge className={`${onMenu ? "group-hover/menu-item:opacity-0" : ""} ${badge.alerts ? "text-foreground" : "text-muted-foreground"}`}>{cap(n)}</SidebarMenuBadge>
      )}
      {onMenu && (
        <SidebarMenuAction showOnHover aria-label="项目菜单" data-project-menu={p.id} onClick={onMenu}>
          <Ellipsis />
        </SidebarMenuAction>
      )}
    </SidebarMenuItem>
  );
}
