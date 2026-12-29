import { CLOUD_AGENT_UNGROUPED, DISPATCH_FAIL_LABEL, DISPATCH_REFUSED_MARK, DISPATCH_REFUSED_TAG, type CloudAccount, type CloudAccountList, type CloudAccountQuota, type CloudAgentGroup, type CloudRun } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@hx/ui/ui/hover-card";
import { ChevronDown, ChevronRight, FolderInput, FolderPlus, MoreHorizontal, Pencil, Pin, Search, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { AccountAvatar } from "./Avatar";
import { faceShown } from "../../core/avatar-state-model";
import { BAND_BAR, quotaState } from "./Quota";
import { type KitMenuItem, useKitMenu } from "../kit/KitMenu";
import { GROUP_DEPTH_MAX, groupChain, groupKids, groupPathName, groupSubtree, isGroupTree, isRootGroup, moveTargets, UNUSED_ROOT } from "../../core/cloud-agent";
import { type AccountActions, accountMenu, AccountPeek } from "./AccountMenu";
import { RunStatus } from "./Status";
import { when } from "./util";
import { TXT_CA_NEW_GROUP, TXT_CA_WORKING } from "./constants";
import { KitInlineEdit } from "../kit";

export type { AccountActions };

const byPin = (a: CloudAccount, b: CloudAccount) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || (b.lastActivityAt ?? 0) - (a.lastActivityAt ?? 0);
// 剩余低于这个才在角上标百分比 (同云端侧栏); 进度条最短也露一点
const LOW_PCT = 20;
const MIN_BAR = 1.5;
const running = (runs: CloudRun[], id: string) => runs.filter((r) => r.accountId === id && r.status === "running").length;

export type Live = {
  busy: boolean;
  text?: string;
  sessionTitle?: string;
  sessionId?: string;
};

function Row({
  a,
  groups,
  active,
  quota,
  busy,
  live,
  act,
}: {
  a: CloudAccount;
  groups: CloudAgentGroup[];
  active: boolean;
  quota?: CloudAccountQuota | null;
  busy: number;
  live?: Live;
  act: AccountActions;
}) {
  const q = quotaState(quota);
  const working = Boolean(live?.busy || a.busy || busy > 0);
  const activity = live?.text || a.activity || (working ? TXT_CA_WORKING : "");
  const session = live?.sessionTitle || a.sessionTitle;
  const mood = quota?.error ? "error" : a.status === "offline" ? "offline" : working ? "working" : "idle";
  const groupName = groupPathName(groups, a.groupId);
  const refused = act.refused?.get(a.id);
  // 悬停详情与菜单不同时出现: 任一菜单打开就收起详情
  const [peek, setPeek] = useState(false);
  const menu = useKitMenu("w-56");
  const items = () => (setPeek(false), accountMenu(a, groups, act));
  return (
    <>
      <div onContextMenu={menu.open(items)} className={`group relative flex items-center rounded-xl transition-colors ${menu.shown ? "bg-muted/70" : ""} ${active ? "bg-accent shadow-sm" : "hover:bg-muted/70"}`}>
        <HoverCard open={peek && !menu.shown} onOpenChange={setPeek} openDelay={450} closeDelay={80}>
          <HoverCardTrigger asChild>
            <div
              role="button"
              tabIndex={0}
              onClick={() => act.open(a)}
              onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), act.open(a))}
              className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-xl px-2.5 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <AccountAvatar accountId={a.id} shown={faceShown(a)} mood={mood} size={40} />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="flex items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-1 text-[13px] font-medium text-foreground">
                    {a.pinned && <Pin className="size-3 shrink-0 -rotate-45 text-muted-foreground" />}
                    <KitInlineEdit open="none" label="账号名" value={a.name || a.email} editing={act.renaming === `a:${a.id}`} onEditingChange={(on) => (on ? act.rename(a) : act.endRename())} onSave={(v) => act.saveName(a, v)} className="truncate" />
                    {a.platform && <span className="shrink-0 rounded bg-muted px-1 text-[10px] font-normal text-muted-foreground">{a.platform}</span>}
                    {refused && (
                      <span data-refused={refused} title={DISPATCH_FAIL_LABEL[refused]} className="shrink-0 rounded bg-destructive/10 px-1 text-[10px] font-medium text-destructive">
                        {DISPATCH_REFUSED_TAG}
                      </span>
                    )}
                  </span>
                  <span className="flex shrink-0 items-center gap-1.5 text-[10.5px] tabular-nums text-muted-foreground">
                    {q && q.remaining < LOW_PCT && (
                      <span className={`rounded px-1 font-medium ${q.band === "unavailable" ? "bg-muted" : "bg-destructive/10 text-destructive"}`}>
                        {q.band === "unavailable" ? "不可用" : `${q.remaining}%`}
                      </span>
                    )}
                    {quota?.error && <span className="rounded bg-destructive/10 px-1 text-destructive">额度出错</span>}
                    {!working && a.lastActivityAt ? <span>{when(a.lastActivityAt)}</span> : null}
                  </span>
                </span>
                {refused && !working ? (
                  <span className="truncate text-xs text-destructive">{`${DISPATCH_REFUSED_MARK} · ${DISPATCH_FAIL_LABEL[refused]}`}</span>
                ) : working ? (
                  <span className="truncate text-xs font-medium text-info animate-pulse">{activity}</span>
                ) : (
                  <span className="truncate text-xs text-muted-foreground">
                    {[session, a.email && a.email !== a.name ? a.email : ""].filter(Boolean).join(" · ") || (a.status === "offline" ? "离线" : "空闲")}
                  </span>
                )}
                <span className="mt-1 flex items-center gap-2">
                  <span aria-hidden className={`h-1 flex-1 overflow-hidden rounded-full bg-muted ${quota === undefined ? "animate-pulse" : ""}`}>
                    {q && <span className={`block h-full rounded-full transition-[width] duration-500 ${BAND_BAR[q.band]}`} style={{ width: `${Math.max(q.used, MIN_BAR)}%` }} />}
                  </span>
                  {q?.hint && <span className="shrink-0 text-[10px] tabular-nums text-muted-foreground">{q.hint}</span>}
                </span>
              </span>
            </div>
          </HoverCardTrigger>
          <HoverCardContent side="right" align="start" sideOffset={12} className="w-auto p-3">
            <AccountPeek a={a} quota={quota} mood={mood} activity={working ? activity : ""} session={session} groupName={groupName} running={busy} />
          </HoverCardContent>
        </HoverCard>
        <Button size="icon-xs" variant="ghost" aria-label="账号菜单" onClick={menu.openFrom(items)} className={`mr-1 group-hover:opacity-100 ${menu.shown ? "opacity-100" : "opacity-0"}`}>
          <MoreHorizontal />
        </Button>
      </div>
      {menu.node}
    </>
  );
}

const rowsOf = (list: CloudAccountList, g: CloudAgentGroup) => list.accounts.filter((a) => a.groupId === g.id).sort(byPin);
// 树的先序: 分组, 它的子分组, 再它直属的账号 (与画出来的顺序一致)
const treeOrder = (list: CloudAccountList, pid?: string): string[] => groupKids(list.groups, pid).flatMap((g) => [...treeOrder(list, g.id), ...rowsOf(list, g).map((a) => a.id)]);
/** 侧栏从上到下的账号顺序 (额度按这个顺序逐个取) */
export const sidebarOrder = (list: CloudAccountList): string[] => treeOrder(list);
const matches = (a: CloudAccount, q: string) => !q || [a.email, a.name, a.id, a.sessionTitle].some((v) => v?.toLowerCase().includes(q));

// 分组折叠: 本机按接入记在 localStorage (刷新保持), 同时防抖写回云端 (跨设备; "未分组" 是合成的, 只存本机)
const SHUT_KEY = "ca.shut.";
const COLLAPSE_DEBOUNCE_MS = 1_500;
function readShut(gw: string): Record<string, boolean> {
  try {
    const v = JSON.parse(localStorage.getItem(SHUT_KEY + gw) ?? "{}");
    return v && typeof v === "object" ? (v as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

function useShut(gw: string, groups: CloudAgentGroup[], collapse: AccountActions["collapse"]) {
  const [shut, setShut] = useState(() => readShut(gw));
  const dirty = useRef(new Map<string, boolean>());
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => setShut(readShut(gw)), [gw]);
  useEffect(() => () => clearTimeout(timer.current), [gw]);
  const toggle = (g: CloudAgentGroup, closed: boolean) => {
    const next = { ...shut, [g.id]: closed };
    setShut(next);
    localStorage.setItem(SHUT_KEY + gw, JSON.stringify(next));
    if (g.id === CLOUD_AGENT_UNGROUPED) return;
    dirty.current.set(g.id, closed);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      for (const [id, c] of dirty.current) {
        const group = groups.find((x) => x.id === id);
        if (group && Boolean(group.collapsed) !== c) collapse(group, c);
      }
      dirty.current.clear();
    }, COLLAPSE_DEBOUNCE_MS);
  };
  return [shut, toggle] as const;
}

type NodeProps = {
  g: CloudAgentGroup;
  list: CloudAccountList;
  q: string;
  shut: Record<string, boolean>;
  toggle: (g: CloudAgentGroup, closed: boolean) => void;
  quotas: Record<string, CloudAccountQuota | null>;
  runs: CloudRun[];
  live: Record<string, Live>;
  picked?: string;
  act: AccountActions;
};

// 分组的操作 (#906): 一级三类只能在下面建子分组; 其余可改名, 移到别的分组下 (不成环, 限三级), 删空分组; 有直属账号的不再分子组
function groupMenu(g: CloudAgentGroup, list: CloudAccountList, act: AccountActions): KitMenuItem[] {
  const { groups, accounts } = list;
  const tree = isGroupTree(groups);
  const root = tree && isRootGroup(g);
  const own = groupSubtree(groups, g.id);
  const inside = accounts.filter((a) => own.has(a.groupId)).length;
  const kids = groupKids(groups, g.id).length;
  const depth = groupChain(groups, g.id).length;
  const targets = tree && !root ? moveTargets(groups, accounts, g) : [];
  return [
    { title: groupPathName(groups, g.id) },
    { label: "新建子分组", icon: FolderPlus, hidden: !tree || depth >= GROUP_DEPTH_MAX || accounts.some((a) => a.groupId === g.id), onSelect: () => act.addGroup(undefined, g) },
    { label: "改名", icon: Pencil, hidden: root, onSelect: () => act.renameGroup(g) },
    { label: "移动到", icon: FolderInput, hidden: !targets.length, items: targets.map((t) => ({ label: groupPathName(groups, t.id), checked: t.id === g.parentId, disabled: t.id === g.parentId, onSelect: () => act.moveGroup(g, t.id) })) },
    "sep",
    { label: inside ? "删除 (先移走账号)" : kids ? "删除 (先删子分组)" : "删除", icon: Trash2, danger: true, hidden: root, disabled: inside > 0 || kids > 0, onSelect: () => act.dropGroup(g) },
  ];
}

// 一个分组: 标题 (折叠, 计数是子孙里的账号), 子分组缩进一级, 再列直属账号
function GroupNode(p: NodeProps) {
  const { g, list, q, shut, toggle, runs, live, act } = p;
  const menu = useKitMenu("w-56");
  const own = groupSubtree(list.groups, g.id);
  const all = list.accounts.filter((a) => own.has(a.groupId));
  const hits = all.filter((a) => matches(a, q));
  const direct = rowsOf(list, g).filter((a) => matches(a, q));
  const tree = isGroupTree(list.groups);
  const root = tree && isRootGroup(g);
  if (!all.length && g.id === CLOUD_AGENT_UNGROUPED) return null;
  if (q && !hits.length) return null;
  const depth = groupChain(list.groups, g.id).length - 1;
  const closed = !q && (shut[g.id] ?? Boolean(g.collapsed));
  const busyCount = hits.filter((a) => live[a.id]?.busy || a.busy || running(runs, a.id) > 0).length;
  const kids = groupKids(list.groups, g.id);
  const items = () => groupMenu(g, list, act);
  return (
    <div className={`flex flex-col gap-0.5 ${depth ? "ml-3 border-l border-border/60 pl-1" : ""}`}>
      <div onContextMenu={g.id === CLOUD_AGENT_UNGROUPED ? undefined : menu.open(items)} className={`group flex h-7 items-center gap-1 rounded-md px-1.5 text-[11px] tracking-wide text-muted-foreground ${root ? "font-semibold text-foreground/80" : "font-semibold"} ${menu.shown ? "bg-muted/70" : ""}`}>
        <div role="button" tabIndex={0} onClick={() => toggle(g, !closed)} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), toggle(g, !closed))} className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 [&_svg]:size-3.5">
          {closed ? <ChevronRight /> : <ChevronDown />}
          <KitInlineEdit open="none" label="分组名" value={g.name} editing={act.renaming === `g:${g.id}`} onEditingChange={(on) => (on ? act.renameGroup(g) : act.endRename())} onSave={(v) => act.saveGroup(g, v)} className="truncate text-left" />
          <span className="rounded-full bg-muted px-1.5 text-[10px] font-medium tabular-nums">{all.length}</span>
          {busyCount > 0 && <span className="rounded-full bg-info/10 px-1.5 text-[10px] font-medium text-info">{busyCount} 工作中</span>}
        </div>
        {g.id !== CLOUD_AGENT_UNGROUPED && (
          <Button size="icon-xs" variant="ghost" aria-label="分组菜单" onClick={menu.openFrom(items)} className={`group-hover:opacity-100 ${menu.shown ? "opacity-100" : "opacity-0"}`}>
            <MoreHorizontal />
          </Button>
        )}
      </div>
      {!closed && kids.map((k) => <GroupNode key={k.id} {...p} g={k} />)}
      {!closed && direct.map((a) => <Row key={a.id} a={a} groups={list.groups} active={a.id === p.picked} quota={p.quotas[a.id]} busy={running(runs, a.id)} live={live[a.id]} act={act} />)}
      {!closed && !all.length && !kids.length && <p className="px-7 py-1 text-[11px] text-muted-foreground">空分组</p>}
      {menu.node}
    </div>
  );
}

/** 顶部 "新建分组" 建在哪: 树形时放 未使用 下 (一级只有三类), 扁平时照旧 */
export const newGroupParent = (groups: readonly CloudAgentGroup[]): CloudAgentGroup | undefined => (isGroupTree(groups) ? groups.find((g) => g.id === UNUSED_ROOT) : undefined);

// 分组 -> 账号 (名称为主, 邮箱为辅); 分组与名称都存在云端, 这里改了直接写回
export function AccountList({
  gateway,
  list,
  quotas,
  runs,
  live,
  picked,
  act,
}: {
  gateway: string;
  list: CloudAccountList;
  quotas: Record<string, CloudAccountQuota | null>;
  runs: CloudRun[];
  live: Record<string, Live>;
  picked?: string;
  act: AccountActions;
}) {
  const [shut, toggle] = useShut(gateway, list.groups, act.collapse);
  const [find, setFind] = useState("");
  const q = find.trim().toLowerCase();
  if (!list.accounts.length) return <p className="px-2 text-xs text-muted-foreground">这条接入下还没有账号</p>;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-1.5">
        <label className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-lg bg-muted/70 px-2.5 text-xs text-muted-foreground focus-within:ring-1 focus-within:ring-ring">
          <Search className="size-3.5 shrink-0" />
          <input
            value={find}
            onChange={(e) => setFind(e.target.value)}
            placeholder={`搜索 ${list.accounts.length} 个账号`}
            className="min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-muted-foreground"
          />
        </label>
        <Button size="icon-sm" variant="ghost" aria-label={TXT_CA_NEW_GROUP} title={TXT_CA_NEW_GROUP} onClick={() => act.addGroup(undefined, newGroupParent(list.groups))}>
          <FolderPlus />
        </Button>
      </div>
      {groupKids(list.groups).map((g) => (
        <GroupNode key={g.id} g={g} list={list} q={q} shut={shut} toggle={toggle} quotas={quotas} runs={runs} live={live} picked={picked} act={act} />
      ))}
    </div>
  );
}

// 各账号正在回复与最近落定的: 实时看完成情况, 点一下跳到那个会话
export function RunList({ runs, list, onOpen }: { runs: CloudRun[]; list: CloudAccountList; onOpen: (r: CloudRun) => void }) {
  const [open, setOpen] = useState(true);
  const live = runs.filter((r) => r.status === "running");
  const recent = runs.filter((r) => r.status !== "running").slice(0, Math.max(0, 3 - live.length));
  const show = [...live, ...recent];
  if (!show.length) return null;
  const who = (r: CloudRun) => {
    const a = list.accounts.find((x) => x.id === r.accountId);
    return a ? a.name || a.email : r.accountId || "云端";
  };
  return (
    <section className="flex flex-col gap-1 rounded-xl border border-border/70 bg-card/60 p-1.5">
      <button type="button" onClick={() => setOpen(!open)} className="flex h-6 items-center gap-1.5 px-1 text-[11px] font-semibold tracking-wide text-muted-foreground [&_svg]:size-3.5">
        {open ? <ChevronDown /> : <ChevronRight />}
        <span className="flex-1 text-left">最近的回复</span>
        {live.length > 0 && <span className="rounded-full bg-info/10 px-1.5 text-[10px] font-medium text-info">{live.length} 进行中</span>}
      </button>
      {open &&
        show.map((r) => (
          <button key={r.messageId} type="button" onClick={() => onOpen(r)} className="flex items-center gap-2 rounded-lg px-1.5 py-1 text-left hover:bg-muted/70">
            {r.accountId && <AccountAvatar accountId={r.accountId} mood={r.status === "running" ? "working" : r.status === "done" ? "idle" : "error"} size={22} />}
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[11px] text-muted-foreground">{who(r)}</span>
              <span className="block truncate text-xs text-foreground">{r.text}</span>
            </span>
            <RunStatus status={r.status} />
          </button>
        ))}
    </section>
  );
}
