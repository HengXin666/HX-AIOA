import { CLOUD_AGENT_UNGROUPED, type CloudAccount, type CloudAccountList, type CloudAccountQuota, type CloudAgentGroup, type CloudRun } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@hx/ui/ui/context-menu";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@hx/ui/ui/dropdown-menu";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@hx/ui/ui/hover-card";
import { ChevronDown, ChevronRight, FolderPlus, MoreHorizontal, Pencil, Pin, Search, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { AccountAvatar } from "./Avatar";
import { BAND_BAR, quotaState } from "./Quota";
import { type AccountActions, AccountContextItems, AccountDropdownItems, AccountPeek } from "./AccountMenu";
import { RunStatus } from "./Status";
import { when } from "./util";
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
  const activity = live?.text || a.activity || (working ? "正在工作中…" : "");
  const session = live?.sessionTitle || a.sessionTitle;
  const mood = quota?.error ? "error" : a.status === "offline" ? "offline" : working ? "working" : "idle";
  const groupName = groups.find((g) => g.id === a.groupId)?.name ?? "";
  // 悬停详情与菜单不同时出现: 任一菜单打开就收起详情
  const [peek, setPeek] = useState(false);
  const [menu, setMenu] = useState(false);
  const onMenu = (o: boolean) => (setMenu(o), o && setPeek(false));
  return (
    <ContextMenu onOpenChange={onMenu}>
      <ContextMenuTrigger asChild>
        <div className={`group relative flex items-center rounded-xl transition-colors data-[state=open]:bg-muted/70 ${active ? "bg-accent shadow-sm" : "hover:bg-muted/70"}`}>
          <HoverCard open={peek && !menu} onOpenChange={setPeek} openDelay={450} closeDelay={80}>
            <HoverCardTrigger asChild>
              <div
                role="button"
                tabIndex={0}
                onClick={() => act.open(a)}
                onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), act.open(a))}
                className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-xl px-2.5 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <AccountAvatar accountId={a.id} mood={mood} size={40} />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="flex items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-1 text-[13px] font-medium text-foreground">
                      {a.pinned && <Pin className="size-3 shrink-0 -rotate-45 text-muted-foreground" />}
                      <KitInlineEdit open="none" label="账号名" value={a.name || a.email} editing={act.renaming === `a:${a.id}`} onEditingChange={(on) => (on ? act.rename(a) : act.endRename())} onSave={(v) => act.saveName(a, v)} className="truncate" />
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
                  {working ? (
                    <span className="truncate text-xs font-medium text-sky-600 animate-pulse dark:text-sky-400">{activity}</span>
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
          <DropdownMenu onOpenChange={onMenu}>
            <DropdownMenuTrigger asChild>
              <Button size="icon-xs" variant="ghost" aria-label="账号菜单" className="mr-1 opacity-0 group-hover:opacity-100 data-[state=open]:opacity-100">
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <AccountDropdownItems a={a} groups={groups} act={act} />
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-56">
        <AccountContextItems a={a} groups={groups} act={act} />
      </ContextMenuContent>
    </ContextMenu>
  );
}

const rowsOf = (list: CloudAccountList, g: CloudAgentGroup) => list.accounts.filter((a) => a.groupId === g.id).sort(byPin);
/** 侧栏从上到下的账号顺序 (额度按这个顺序逐个取) */
export const sidebarOrder = (list: CloudAccountList): string[] => list.groups.flatMap((g) => rowsOf(list, g).map((a) => a.id));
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
        <Button size="icon-sm" variant="ghost" aria-label="新建分组" title="新建分组" onClick={act.addGroup}>
          <FolderPlus />
        </Button>
      </div>
      {list.groups.map((g) => {
        const all = rowsOf(list, g);
        const rows = all.filter((a) => matches(a, q));
        if (!all.length && g.id === CLOUD_AGENT_UNGROUPED) return null;
        if (q && !rows.length) return null;
        const closed = !q && (shut[g.id] ?? Boolean(g.collapsed));
        const busyCount = rows.filter((a) => live[a.id]?.busy || a.busy || running(runs, a.id) > 0).length;
        return (
          <div key={g.id} className="flex flex-col gap-0.5">
            <div className="group flex h-7 items-center gap-1 px-1.5 text-[11px] font-semibold tracking-wide text-muted-foreground">
              <div role="button" tabIndex={0} onClick={() => toggle(g, !closed)} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), toggle(g, !closed))} className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 [&_svg]:size-3.5">
                {closed ? <ChevronRight /> : <ChevronDown />}
                <KitInlineEdit open="none" label="分组名" value={g.name} editing={act.renaming === `g:${g.id}`} onEditingChange={(on) => (on ? act.renameGroup(g) : act.endRename())} onSave={(v) => act.saveGroup(g, v)} className="truncate text-left" />
                <span className="rounded-full bg-muted px-1.5 text-[10px] font-medium tabular-nums">{all.length}</span>
                {busyCount > 0 && <span className="rounded-full bg-sky-500/10 px-1.5 text-[10px] font-medium text-sky-600 dark:text-sky-400">{busyCount} 工作中</span>}
              </div>
              {g.id !== CLOUD_AGENT_UNGROUPED && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button size="icon-xs" variant="ghost" aria-label="分组菜单" className="opacity-0 group-hover:opacity-100 data-[state=open]:opacity-100">
                      <MoreHorizontal />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => act.renameGroup(g)}>
                      <Pencil />
                      改名
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" disabled={all.length > 0} onSelect={() => act.dropGroup(g)}>
                      <Trash2 />
                      删除{all.length > 0 ? " (先移走账号)" : ""}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>
            {!closed && rows.map((a) => <Row key={a.id} a={a} groups={list.groups} active={a.id === picked} quota={quotas[a.id]} busy={running(runs, a.id)} live={live[a.id]} act={act} />)}
            {!closed && !all.length && <p className="px-7 py-1 text-[11px] text-muted-foreground">空分组</p>}
          </div>
        );
      })}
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
        {live.length > 0 && <span className="rounded-full bg-sky-500/10 px-1.5 text-[10px] font-medium text-sky-600 dark:text-sky-400">{live.length} 进行中</span>}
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
