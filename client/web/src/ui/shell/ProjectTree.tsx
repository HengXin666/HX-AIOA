import { DM_PROJECT_ID, DM_PROJECT_NAME, type ProjectView, type WorkspaceView } from "@hx-aioa/protocol";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@hx/ui/ui/collapsible";
import {
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
} from "@hx/ui/ui/sidebar";
import { Building2, ChevronDown, ChevronRight, Ellipsis, KeyRound, MessageCircle, Palette, Plus, Settings, Star, StarOff } from "lucide-react";
import { useMemo, useState, type MouseEvent } from "react";
import { useChats, useUser } from "../../app/hooks";
import { nav } from "../../app/router";
import { useProjectBadges } from "../../core/notify";
import { findProject, NO_BADGE, projectKeyOf, projects, starredProjects, useProjects, workspaceTree, type ProjectBadge } from "../../core/projects";
import { usePointMenu, type MenuItem } from "../kit/PointMenu";
import { creatableWorkspaces, pendingProjects } from "../project/admin-model";
import { createWorkspace } from "../project/api";
import { NewProject } from "../project/NewProject";
import { NameDialog } from "../project/parts";
import { JOIN_PROJECT_TITLE, JoinProjectDialog } from "../project/ProjectInvite";
import { openProjectSettings, openWorkspaceSettings } from "../project/routes";
import { projectActivity, TOP_PROJECTS, treeSections } from "./project-tree";
import { PlaceIconPicker, ProjectFace, projectTarget, WorkspaceFace, workspaceTarget, type PlaceTarget } from "./PlaceFace";

// 侧栏项目树: 工作区 → 项目平铺在左栏, 点一下就进入; 每个工作区只露星标 + 当前 + 最近活跃的几个, "更多" 展开全部。
// 右键行或点 ⋯ 出同一份菜单 (星标, 项目设置 / 工作区设置); 收成图标栏时整组藏起, 由消息列表页头的切换弹层兜底
const SHUT_KEY = "aioa.nav.ws.shut";
const MORE_KEY = "aioa.nav.ws.more";
const MAX_BADGE = 99;
const HIDE_IN_ICON = "group-data-[collapsible=icon]:hidden";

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

export function ProjectTree() {
  const { view, current } = useProjects();
  const { last, version, chats: metas } = useChats();
  const badges = useProjectBadges();
  const owner = useUser()?.role === "owner";
  const menu = usePointMenu();
  const [shut, setShut] = useState(() => loadSet(SHUT_KEY));
  const [more, setMore] = useState(() => loadSet(MORE_KEY));
  const [creating, setCreating] = useState<string | undefined | null>(null);
  const [addingWs, setAddingWs] = useState(false);
  const [joining, setJoining] = useState(false);
  const [faceOf, setFaceOf] = useState<PlaceTarget | null>(null);
  const stars = starredProjects(view);
  const activity = useMemo(() => projectActivity(metas, (c) => projectKeyOf(view, c.channel), (c) => last[c.channel]?.ts ?? c.updated), [metas, version, view]);
  const sections = useMemo(() => treeSections(workspaceTree(view), stars, current, activity, more).filter((s) => s.total || s.workspace.manage), [view, stars, current, activity, more]);
  const dm = findProject(view, DM_PROJECT_ID);
  const canCreate = creatableWorkspaces(view).length > 0;

  const projectMenu = (p: ProjectView): MenuItem[] => [
    { title: p.name },
    { label: "进入", icon: ChevronRight, onSelect: () => enter(p.id) },
    stars.has(p.id)
      ? { label: "取消星标", icon: StarOff, onSelect: () => void projects.toggleStar(p.id) }
      : { label: "星标", icon: Star, onSelect: () => void projects.toggleStar(p.id) },
    { label: "换图标", icon: Palette, onSelect: () => setFaceOf(projectTarget(p)), hidden: !p.manage },
    { label: "项目设置", icon: Settings, onSelect: () => openProjectSettings(p.id), hidden: !p.manage },
  ];
  const wsMenu = (w: WorkspaceView): MenuItem[] => [
    { title: w.name },
    { label: "在这里新建项目", icon: Plus, onSelect: () => setCreating(w.id), hidden: w.create === "no" },
    { label: "换图标", icon: Palette, onSelect: () => setFaceOf(workspaceTarget(w)), hidden: !w.manage },
    { label: "工作区设置", icon: Settings, onSelect: () => openWorkspaceSettings(w.id), hidden: !w.manage },
  ];
  const addMenu = (): MenuItem[] => [
    { label: "新建项目", icon: Plus, onSelect: () => setCreating(undefined), hidden: !canCreate },
    { label: "新建工作区", icon: Building2, onSelect: () => setAddingWs(true), hidden: !owner },
  ];

  return (
    <SidebarGroup className={HIDE_IN_ICON}>
      <SidebarGroupLabel>项目</SidebarGroupLabel>
      {(canCreate || owner) && (
        <SidebarGroupAction title="新建" aria-label="新建项目或工作区" onClick={menu.open(addMenu)}>
          <Plus />
        </SidebarGroupAction>
      )}
      <SidebarGroupAction title={JOIN_PROJECT_TITLE} aria-label={JOIN_PROJECT_TITLE} className={canCreate || owner ? "right-9" : undefined} onClick={() => setJoining(true)}>
        <KeyRound />
      </SidebarGroupAction>
      <SidebarGroupContent>
        <SidebarMenu className="gap-0.5">
          {dm && <ProjectItem p={dm} label={DM_PROJECT_NAME} dm current={current === dm.id} starred={false} badge={badges.get(dm.id) ?? NO_BADGE} />}
          {sections.map((s) => {
            const open = !shut.has(s.workspace.id);
            const pending = s.workspace.manage ? pendingProjects(view, s.workspace.id).length : 0;
            const wsItems = wsMenu(s.workspace);
            const hasWsMenu = wsItems.some((it) => typeof it === "object" && "label" in it && !it.hidden);
            return (
              <Collapsible key={s.workspace.id} asChild open={open} onOpenChange={() => setShut(flipIn(shut, s.workspace.id, SHUT_KEY))}>
                <SidebarMenuItem data-ws={s.workspace.id} className="mt-1">
                  <CollapsibleTrigger asChild>
                    <SidebarMenuButton className="group/ws font-semibold" onContextMenu={hasWsMenu ? menu.open(wsItems) : undefined}>
                      <ChevronRight className="size-3! text-muted-foreground transition-transform group-data-[state=open]/ws:rotate-90" />
                      <WorkspaceFace ws={s.workspace} />
                      <span className="truncate">{s.workspace.name}</span>
                      {pending > 0 && <span className="shrink-0 text-[10px] font-normal text-muted-foreground">{pending} 个待审批</span>}
                    </SidebarMenuButton>
                  </CollapsibleTrigger>
                  {hasWsMenu && (
                    <SidebarMenuAction showOnHover aria-label="工作区菜单" data-ws-menu={s.workspace.id} onClick={menu.open(wsItems)}>
                      <Ellipsis />
                    </SidebarMenuAction>
                  )}
                  {!open && hiddenAlerts(s.workspace.id, [], view.projects, badges) > 0 && (
                    <SidebarMenuBadge className="group-hover/menu-item:opacity-0">{cap(hiddenAlerts(s.workspace.id, [], view.projects, badges))}</SidebarMenuBadge>
                  )}
                  <CollapsibleContent>
                    <SidebarMenuSub className="mr-0 gap-0.5 pr-0">
                      {s.shown.map((p) => (
                        <ProjectItem key={p.id} p={p} current={p.id === current} starred={stars.has(p.id)} badge={badges.get(p.id) ?? NO_BADGE} onMenu={menu.open(() => projectMenu(p))} />
                      ))}
                      {!s.total && <li className="px-2 py-1 text-xs text-muted-foreground">还没有项目</li>}
                      {(s.hidden > 0 || (more.has(s.workspace.id) && s.total > TOP_PROJECTS)) && (
                        <MoreItem expanded={more.has(s.workspace.id)} hidden={s.hidden} hiddenBadge={hiddenAlerts(s.workspace.id, s.shown, view.projects, badges)} toggle={() => setMore(flipIn(more, s.workspace.id, MORE_KEY))} />
                      )}
                    </SidebarMenuSub>
                  </CollapsibleContent>
                </SidebarMenuItem>
              </Collapsible>
            );
          })}
        </SidebarMenu>
      </SidebarGroupContent>
      {menu.node}
      {faceOf && (
        <PlaceIconPicker target={faceOf} onClose={() => setFaceOf(null)} />
      )}
      <JoinProjectDialog open={joining} onOpenChange={setJoining} />
      <NewProject open={creating !== null} onOpenChange={(o) => !o && setCreating(null)} workspace={creating ?? undefined} />
      <NameDialog
        open={addingWs}
        onOpenChange={setAddingWs}
        title="新建工作区"
        description="你是新工作区的管理员, 之后可以加人, 设谁能新建项目"
        placeholder="工作区名称, 如 HX-OA"
        confirm="新建"
        onSubmit={async (name) => {
          const w = await createWorkspace(name);
          if (w) openWorkspaceSettings(w.id);
        }}
      />
    </SidebarGroup>
  );
}

const cap = (n: number) => (n > MAX_BADGE ? `${MAX_BADGE}+` : n);

// 收起来 (工作区收起或在 "更多" 里) 的项目若有人 @ 我, 在露出的那一行上标出来, 免得漏
function hiddenAlerts(ws: string, shown: readonly ProjectView[], all: readonly ProjectView[], badges: ReadonlyMap<string, ProjectBadge>): number {
  const on = new Set(shown.map((p) => p.id));
  return all.filter((p) => p.workspace === ws && !on.has(p.id)).reduce((n, p) => n + (badges.get(p.id)?.alerts ?? 0), 0);
}

function ProjectItem({ p, label, dm, current, starred, badge, onMenu }: { p: ProjectView; label?: string; dm?: boolean; current: boolean; starred: boolean; badge: ProjectBadge; onMenu?: (e: MouseEvent) => void }) {
  const n = badge.alerts || badge.unread;
  const tag = p.status === "pending" ? "等审批" : p.role === undefined ? "未加入" : undefined;
  return (
    <SidebarMenuItem data-project={p.id}>
      <SidebarMenuButton size={dm ? "default" : "sm"} isActive={current} aria-current={current ? "true" : undefined} onClick={() => enter(p.id)} onContextMenu={onMenu}>
        {dm ? <MessageCircle /> : <ProjectFace p={p} className="size-4 shrink-0" />}
        <span className={`truncate ${badge.unread ? "font-medium" : ""}`}>{label ?? p.name}</span>
        {starred && <Star className="size-3! shrink-0 fill-current text-warning" aria-label="已星标" />}
        {tag && <span className="shrink-0 text-[10px] text-muted-foreground">{tag}</span>}
      </SidebarMenuButton>
      {n > 0 && (
        <SidebarMenuBadge className={`${onMenu ? "group-hover/menu-item:opacity-0" : ""} ${badge.alerts ? "text-foreground" : "text-muted-foreground"}`}>
          {cap(n)}
        </SidebarMenuBadge>
      )}
      {onMenu && (
        <SidebarMenuAction showOnHover aria-label="项目菜单" data-project-menu={p.id} onClick={onMenu}>
          <Ellipsis />
        </SidebarMenuAction>
      )}
    </SidebarMenuItem>
  );
}

function MoreItem({ expanded, hidden, hiddenBadge, toggle }: { expanded: boolean; hidden: number; hiddenBadge: number; toggle: () => void }) {
  return (
    <SidebarMenuItem>
      <SidebarMenuButton size="sm" className="text-muted-foreground" onClick={toggle} aria-expanded={expanded}>
        <ChevronDown className={`transition-transform ${expanded ? "rotate-180" : ""}`} />
        <span>{expanded ? "收起" : `更多 (${hidden})`}</span>
      </SidebarMenuButton>
      {!expanded && hiddenBadge > 0 && <SidebarMenuBadge className="text-foreground">{cap(hiddenBadge)}</SidebarMenuBadge>}
    </SidebarMenuItem>
  );
}
