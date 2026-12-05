import { DM_PROJECT_ID, DM_PROJECT_NAME, type ProjectView } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@hx/ui/ui/collapsible";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMeta, ItemTitle, ItemTrigger } from "@hx/ui/ui/item";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@hx/ui/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@hx/ui/ui/popover";
import { Check, ChevronRight, ChevronsUpDown, Ellipsis, Plus, Star } from "lucide-react";
import { useState } from "react";
import { useProjectBadges } from "../../core/notify";
import { findProject, NO_BADGE, projects, starredProjects, useProjects, workspaceTree, type ProjectBadge } from "../../core/projects";
import { nav } from "../../app/router";
import { creatableWorkspaces } from "../project/admin-model";
import { NewProject } from "../project/NewProject";
import { FilterChips } from "./filter-chips";

// 项目切换 (#347, 对照安卓 D3 #309): 只列两层 工作区 → 项目, 点项目 = 进入; 弹层里不展开域和群, 星标只打在项目上, 工作区只做分组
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

/** 消息列表页头: 当前项目名, 次行工作区; 点开是切换弹层。 */
export function ProjectSwitch({ defaultOpen = false }: { defaultOpen?: boolean }) {
  const { view, current } = useProjects();
  const badges = useProjectBadges();
  const [open, setOpen] = useState(defaultOpen);
  const [creating, setCreating] = useState(false);
  const cur = current === DM_PROJECT_ID ? undefined : findProject(view, current);
  const ws = cur && view.workspaces.find((w) => w.id === cur.workspace);
  const elsewhere = [...badges].some(([id, b]) => id !== current && b.alerts > 0);
  return (
    <>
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
          />
        </PopoverContent>
      </Popover>
      <NewProject open={creating} onOpenChange={setCreating} workspace={cur?.workspace} />
    </>
  );
}

function SwitchBody({ enter, leave, create }: { enter: (id: string) => void; leave: () => void; create: () => void }) {
  const { view, current } = useProjects();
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
          <CollapsibleTrigger asChild>
            <Button variant="ghost" size="sm" className="group/ws h-7 w-full justify-start gap-1 px-2 text-xs font-normal text-muted-foreground">
              <ChevronRight className="transition-transform group-data-[state=open]/ws:rotate-90" />
              {n.workspace.name}
              <span className="tabular-nums opacity-70">{n.projects.length}</span>
            </Button>
          </CollapsibleTrigger>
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
    </div>
  );
}

function ProjectRow({ p, current, starred, badge, enter, leave }: { p: ProjectView; current: boolean; starred: boolean; badge: ProjectBadge; enter: (id: string) => void; leave: () => void }) {
  const dm = p.id === DM_PROJECT_ID;
  const tags = [ACCESS_LABEL[p.access], p.status === "pending" ? "等审批" : undefined, p.role === undefined ? "未加入" : undefined].filter((t): t is string => Boolean(t));
  const n = badge.alerts || badge.unread;
  return (
    <Item active={current} size="sm" data-project={p.id}>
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
        {current && <Check className="size-4 text-foreground" aria-label="当前项目" />}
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
                    nav("me", "project", p.id);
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
