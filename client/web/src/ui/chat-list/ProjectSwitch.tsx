import { DM_PROJECT_ID, DM_PROJECT_NAME, type ProjectView, type WorkspaceView } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@hx/ui/ui/collapsible";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemMeta, ItemTitle, ItemTrigger } from "@hx/ui/ui/item";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@hx/ui/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@hx/ui/ui/popover";
import { useSidebar } from "@hx/ui/ui/sidebar";
import { Building2, Check, ChevronRight, ChevronsUpDown, Ellipsis, KeyRound, MessageCircle, Plus, Star } from "lucide-react";
import { useState } from "react";
import { useProjectBadges } from "../../core/notify";
import { findProject, NO_BADGE, projects, starredProjects, useProjects, workspaceTree, type ProjectBadge } from "../../core/projects";
import { useUser } from "../../app/hooks";
import { creatableWorkspaces, pendingProjects } from "../project/admin-model";
import { createWorkspace } from "../project/api";
import { NewProject } from "../project/NewProject";
import { NameDialog } from "../project/parts";
import { JOIN_PROJECT_TITLE, JoinProjectDialog } from "../project/ProjectInvite";
import { openProjectSettings, openWorkspaceSettings } from "../project/routes";
import { FilterChips } from "./filter-chips";
import { ProjectFace, ProjectFaceEdit } from "../shell/PlaceFace";

// 项目切换 (#347, 对照安卓 D3 #309): 只列两层 工作区 → 项目, 点项目 = 进入; 弹层里不展开域和群, 星标只打在项目上, 工作区只做分组。
// 项目与工作区的设置从这里打开 (#393): 项目行 ⋯ → 项目设置, 工作区头 ⋯ → 工作区设置 (头上标待审批数), 主人底部 "新建工作区"
// 侧栏展开时项目树 (shell/ProjectTree) 就在左边, 这里只是标题; 侧栏收成图标栏时才是切换弹层
const SHUT_KEY = "aioa.projectSwitch.shut";
const STARRED = "star";
const ACCESS_LABEL: Partial<Record<ProjectView["access"], string>> = { invite: "邀请制", public: "公开" };
const MAX_BADGE = 99;

const loadShut = (): Set<string> => {
  try {
    return new Set(JSON.parse(localStorage.getItem(SHUT_KEY) ?? "[]") as string[]);
  } catch {
    return new Set();
  }
};

/** 消息列表页头: 当前项目名, 次行工作区; 侧栏收起时点开是切换弹层。 */
export function ProjectSwitch({ defaultOpen = false }: { defaultOpen?: boolean }) {
  const { view, current } = useProjects();
  const tree = useSidebar().state === "expanded";
  const badges = useProjectBadges();
  const [open, setOpen] = useState(defaultOpen);
  const [creating, setCreating] = useState(false);
  const [addingWs, setAddingWs] = useState(false);
  const [joining, setJoining] = useState(false);
  const cur = current === DM_PROJECT_ID ? undefined : findProject(view, current);
  const ws = cur && view.workspaces.find((w) => w.id === cur.workspace);
  const elsewhere = [...badges].some(([id, b]) => id !== current && b.alerts > 0);
  const face = cur ? <ProjectFaceEdit p={cur} size={28} /> : <MessageCircle className="size-5 shrink-0 text-muted-foreground" />;
  if (tree && !open)
    return (
      <span className="flex min-w-0 items-center gap-2 px-2 py-1" data-project-title>
        {face}
        <span className="flex min-w-0 flex-col items-start leading-tight">
          <span className="max-w-52 truncate text-base font-semibold text-foreground">{cur?.name ?? DM_PROJECT_NAME}</span>
          <span className="max-w-52 truncate text-[11px] text-muted-foreground">{ws?.name ?? "单聊"}</span>
        </span>
      </span>
    );
  return (
    <>
      <span className="flex min-w-0 items-center gap-0.5 pl-2">
      {face}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button variant="ghost" className="h-auto min-w-0 justify-start gap-1.5 px-2 py-1" aria-label="切换项目" title="切换项目">
            <span className="flex min-w-0 flex-col items-start leading-tight">
              <span className="max-w-44 truncate text-base font-semibold text-foreground">{cur?.name ?? DM_PROJECT_NAME}</span>
              <span className="max-w-44 truncate text-[11px] font-normal text-muted-foreground">{ws?.name ?? "单聊"}</span>
            </span>
            <ChevronsUpDown className="text-muted-foreground" />
            {elsewhere && <span className="size-2 shrink-0 rounded-full bg-brand" aria-label="别的项目有提醒" />}
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-80 p-2">
          <SwitchBody
            enter={(id) => {
              projects.enter(id);
              setOpen(false);
            }}
            leave={() => setOpen(false)}
            create={() => {
              setOpen(false);
              setCreating(true);
            }}
            newWorkspace={() => {
              setOpen(false);
              setAddingWs(true);
            }}
            join={() => {
              setOpen(false);
              setJoining(true);
            }}
          />
        </PopoverContent>
      </Popover>
      </span>
      <NewProject open={creating} onOpenChange={setCreating} workspace={cur?.workspace} />
      <JoinProjectDialog open={joining} onOpenChange={setJoining} />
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
    </>
  );
}

function SwitchBody({ enter, leave, create, newWorkspace, join }: { enter: (id: string) => void; leave: () => void; create: () => void; newWorkspace: () => void; join: () => void }) {
  const { view, current } = useProjects();
  const owner = useUser()?.role === "owner";
  const badges = useProjectBadges();
  const [filter, setFilter] = useState<string | null>(null);
  const [shut, setShut] = useState(loadShut);
  const stars = starredProjects(view);
  const starOnly = filter === STARRED;
  const flip = (id: string) => {
    const next = new Set(shut);
    if (!next.delete(id)) next.add(id);
    setShut(next);
    localStorage.setItem(SHUT_KEY, JSON.stringify([...next]));
  };
  const groups = workspaceTree(view)
    .map((n) => ({ ...n, projects: starOnly ? n.projects.filter((p) => stars.has(p.id)) : n.projects }))
    .filter((n) => !starOnly || n.projects.length);
  const row = (p: ProjectView) => <ProjectRow key={p.id} p={p} current={p.id === current} starred={stars.has(p.id)} badge={badges.get(p.id) ?? NO_BADGE} enter={enter} leave={leave} />;
  const dm = findProject(view, DM_PROJECT_ID);
  return (
    <div className="flex max-h-[70vh] flex-col gap-1 overflow-y-auto">
      <FilterChips label="筛选项目" value={filter} onChange={setFilter} chips={[{ value: STARRED, label: "星标", icon: <Star />, count: stars.size }]} />
      {!starOnly && dm && <ItemGroup size="sm">{[row(dm)]}</ItemGroup>}
      {groups.map((n) => (
        <Collapsible key={n.workspace.id} open={!shut.has(n.workspace.id)} onOpenChange={() => flip(n.workspace.id)}>
          <div className="flex items-center gap-1">
            <CollapsibleTrigger asChild>
              <Button variant="ghost" size="sm" className="group/ws h-7 min-w-0 flex-1 justify-start gap-1 px-2 text-xs font-normal text-muted-foreground">
                <ChevronRight className="transition-transform group-data-[state=open]/ws:rotate-90" />
                <span className="truncate">{n.workspace.name}</span>
                <span className="tabular-nums opacity-70">{n.projects.length}</span>
              </Button>
            </CollapsibleTrigger>
            {n.workspace.manage && <WorkspaceMenu ws={n.workspace} pending={pendingProjects(view, n.workspace.id).length} leave={leave} />}
          </div>
          <CollapsibleContent>
            <ItemGroup size="sm" className="pl-3">
              {n.projects.length ? n.projects.map(row) : [<p key="none" className="px-2 py-1 text-xs text-muted-foreground">还没有项目</p>]}
            </ItemGroup>
          </CollapsibleContent>
        </Collapsible>
      ))}
      {starOnly && !groups.length && <p className="px-2 py-3 text-center text-xs text-muted-foreground">还没有星标项目, 在项目行上点星标加上</p>}
      {creatableWorkspaces(view).length > 0 && (
        <Button variant="ghost" size="sm" className="justify-start text-muted-foreground" onClick={create}>
          <Plus />
          新建项目
        </Button>
      )}
      {owner && (
        <Button variant="ghost" size="sm" className="justify-start text-muted-foreground" onClick={newWorkspace}>
          <Building2 />
          新建工作区
        </Button>
      )}
      <Button variant="ghost" size="sm" className="justify-start text-muted-foreground" onClick={join}>
        <KeyRound />
        {JOIN_PROJECT_TITLE}
      </Button>
    </div>
  );
}

function ProjectRow({ p, current, starred, badge, enter, leave }: { p: ProjectView; current: boolean; starred: boolean; badge: ProjectBadge; enter: (id: string) => void; leave: () => void }) {
  const dm = p.id === DM_PROJECT_ID;
  const tags = [ACCESS_LABEL[p.access], p.status === "pending" ? "等审批" : undefined, p.role === undefined ? "未加入" : undefined].filter((t): t is string => Boolean(t));
  const n = badge.alerts || badge.unread;
  return (
    <Item active={current} size="sm" data-project={p.id} className={current ? "aioa-current" : undefined}>
      <ItemMedia>{dm ? <MessageCircle className="size-4 text-muted-foreground" /> : <ProjectFace p={p} size={24} />}</ItemMedia>
      <ItemContent>
        <ItemTitle>
          <ItemTrigger onClick={() => enter(p.id)}>{dm ? DM_PROJECT_NAME : p.name}</ItemTrigger>
        </ItemTitle>
        {!dm && (
          <ItemDescription className="flex items-center gap-1">
            <span>{p.chats.length} 个群</span>
            {tags.map((t) => (
              <Badge key={t} variant="outline" className="h-4 px-1 text-[10px] font-normal">
                {t}
              </Badge>
            ))}
          </ItemDescription>
        )}
      </ItemContent>
      <ItemMeta className="flex-row items-center gap-1.5">
        {n > 0 && <span className={`min-w-5 rounded-full px-1.5 text-center text-[11px] leading-5 font-medium ${badge.alerts ? "bg-brand text-brand-foreground" : "bg-muted text-muted-foreground"}`}>{n > MAX_BADGE ? `${MAX_BADGE}+` : n}</span>}
        {current && <Check className="aioa-current-mark size-4" aria-label="当前项目" />}
      </ItemMeta>
      {!dm && (
        <ItemActions reveal={starred ? "always" : "hover"}>
          <Button size="icon-xs" variant="ghost" aria-label={starred ? "取消星标" : "星标"} aria-pressed={starred} onClick={() => void projects.toggleStar(p.id)}>
            <Star className={starred ? "fill-current text-warning" : ""} />
          </Button>
          {p.manage && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="icon-xs" variant="ghost" aria-label="项目菜单" data-project-menu={p.id}>
                  <Ellipsis />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  onSelect={() => {
                    leave();
                    openProjectSettings(p.id);
                  }}
                >
                  项目设置
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </ItemActions>
      )}
    </Item>
  );
}

// 工作区头右侧: 待审批数 + ⋯ 菜单 (只给管理员, 看服务端下发的 manage)
function WorkspaceMenu({ ws, pending, leave }: { ws: WorkspaceView; pending: number; leave: () => void }) {
  return (
    <>
      {pending > 0 && (
        <Badge variant="outline" className="h-4 shrink-0 px-1 text-[10px] font-normal">
          {pending} 个待审批
        </Badge>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="icon-xs" variant="ghost" aria-label="工作区菜单" data-ws-menu={ws.id}>
            <Ellipsis />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem
            onSelect={() => {
              leave();
              openWorkspaceSettings(ws.id);
            }}
          >
            工作区设置
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}
