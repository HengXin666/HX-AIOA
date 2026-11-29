import { CLOUD_AGENT_UNGROUPED, type CloudAccount, type CloudAccountList, type CloudAccountQuota, type CloudAgentGroup, type CloudRun } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from "@hx/ui/ui/dropdown-menu";
import { ChevronDown, ChevronRight, FolderPlus, MoreHorizontal, Pencil, Pin, PinOff, Trash2 } from "lucide-react";
import { useState } from "react";
import { AccountAvatar } from "./Avatar";
import { BAND_BAR, quotaState } from "./Quota";
import { RUN_TEXT, RUN_TONE } from "./runs";
import { when } from "./util";

export type AccountActions = {
  rename: (a: CloudAccount) => void;
  move: (a: CloudAccount, groupId: string) => void;
  pin: (a: CloudAccount, pinned: boolean) => void;
  addGroup: () => void;
  renameGroup: (g: CloudAgentGroup) => void;
  dropGroup: (g: CloudAgentGroup) => void;
};

const byPin = (a: CloudAccount, b: CloudAccount) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || (b.lastActivityAt ?? 0) - (a.lastActivityAt ?? 0);
// 剩余低于这个才在角上标百分比 (同云端侧栏); 进度条最短也露一点
const LOW_PCT = 20;
const MIN_BAR = 1.5;
const running = (runs: CloudRun[], id: string) => runs.filter((r) => r.accountId === id && r.status === "running").length;

export type Live = { busy: boolean; text?: string; sessionTitle?: string; sessionId?: string };

function Row({ a, groups, active, quota, busy, live, act, onPick }: { a: CloudAccount; groups: CloudAgentGroup[]; active: boolean; quota?: CloudAccountQuota | null; busy: number; live?: Live; act: AccountActions; onPick: () => void }) {
  const q = quotaState(quota);
  const working = Boolean(live?.busy || a.busy || busy > 0);
  const activity = live?.text || a.activity || (working ? "正在工作中…" : "");
  const session = live?.sessionTitle || a.sessionTitle;
  const mood = quota?.error ? "error" : a.status === "offline" ? "offline" : working ? "working" : "idle";
  const tip = [a.email || a.id, a.name !== a.email ? a.name : "", session ? `会话: ${session}` : "", ...(q?.lines ?? []), quota?.error ? `额度: ${quota.error}` : ""].filter(Boolean).join("\n");
  return (
    <div className={`group relative flex items-center rounded-[11px] hover:bg-muted ${active ? "bg-muted" : ""}`}>
      <button type="button" title={tip} onClick={onPick} className="relative flex min-h-[54px] min-w-0 flex-1 items-center gap-2.5 overflow-hidden rounded-[11px] p-2 pr-1 text-left">
        <AccountAvatar accountId={a.id} cloudColor={a.avatarColor} mood={mood} size={36} />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-1.5">
            <span className="flex min-w-0 items-center gap-1 text-sm font-medium text-foreground">
              {a.pinned && <Pin className="size-3 shrink-0 text-muted-foreground" />}
              <span className="truncate">{a.email || a.name}</span>
            </span>
            <span className="flex shrink-0 items-baseline gap-1.5 text-[11px] tabular-nums">
              {q?.hint && q.band !== "healthy" && <span className="text-[10px] text-muted-foreground">{q.hint}</span>}
              {q && q.remaining < LOW_PCT && <span className={`text-[10px] font-medium ${q.band === "unavailable" ? "text-muted-foreground" : "text-destructive"}`}>{q.remaining}%{q.band === "unavailable" ? " 不可用" : ""}</span>}
              {quota?.error && <span className="text-[10px] text-destructive">额度出错</span>}
              {!working && a.lastActivityAt ? <span className="text-muted-foreground">{when(a.lastActivityAt)}</span> : null}
            </span>
          </span>
          {working ? (
            <span className="block truncate text-xs font-medium text-sky-600 dark:text-sky-400 animate-pulse">{activity}</span>
          ) : (
            <span className="block truncate text-xs text-muted-foreground">{[session, a.name !== a.email ? a.name : ""].filter(Boolean).join(" · ") || (a.status === "offline" ? "离线" : "空闲")}</span>
          )}
        </span>
        {q && (
          <span aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-[3px] overflow-hidden bg-muted">
            <span className={`block h-full rounded-r-full transition-[width] duration-300 ${BAND_BAR[q.band]}`} style={{ width: `${Math.max(q.used, MIN_BAR)}%` }} />
          </span>
        )}
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="icon-xs" variant="ghost" aria-label="账号菜单" className="opacity-60 group-hover:opacity-100">
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => act.rename(a)}>
            <Pencil />
            改名
          </DropdownMenuItem>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>移到分组</DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              {groups.map((g) => (
                <DropdownMenuItem key={g.id} disabled={g.id === a.groupId} onSelect={() => act.move(a, g.id)}>
                  {g.name}
                </DropdownMenuItem>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuItem onSelect={() => act.pin(a, !a.pinned)}>
            {a.pinned ? <PinOff /> : <Pin />}
            {a.pinned ? "取消置顶" : "置顶"}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

// 分组 -> 账号 (邮箱为主, 名称为辅); 分组与名称都存在云端, 这里改了直接写回
export function AccountList({ list, quotas, runs, live, picked, onPick, act }: { list: CloudAccountList; quotas: Record<string, CloudAccountQuota | null>; runs: CloudRun[]; live: Record<string, Live>; picked?: string; onPick: (a: CloudAccount) => void; act: AccountActions }) {
  const [shut, setShut] = useState<Record<string, boolean>>({});
  if (!list.accounts.length) return <p className="px-2 text-xs text-muted-foreground">这条接入下还没有账号</p>;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between px-1">
        <h3 className="text-xs font-medium text-muted-foreground">账号 {list.accounts.length}</h3>
        <Button size="icon-xs" variant="ghost" aria-label="新建分组" onClick={act.addGroup}>
          <FolderPlus />
        </Button>
      </div>
      {list.groups.map((g) => {
        const rows = list.accounts.filter((a) => a.groupId === g.id).sort(byPin);
        if (!rows.length && g.id === CLOUD_AGENT_UNGROUPED) return null;
        const closed = shut[g.id] ?? Boolean(g.collapsed);
        return (
          <div key={g.id} className="flex flex-col">
            <div className="group flex items-center gap-1 px-1 py-1 text-xs font-medium text-muted-foreground">
              <button type="button" onClick={() => setShut({ ...shut, [g.id]: !closed })} className="flex min-w-0 flex-1 items-center gap-1 [&_svg]:size-3.5">
                {closed ? <ChevronRight /> : <ChevronDown />}
                <span className="flex-1 truncate text-left">{g.name}</span>
                <span>{rows.length}</span>
              </button>
              {g.id !== CLOUD_AGENT_UNGROUPED && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button size="icon-xs" variant="ghost" aria-label="分组菜单" className="opacity-0 group-hover:opacity-100">
                      <MoreHorizontal />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => act.renameGroup(g)}>
                      <Pencil />
                      改名
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" disabled={rows.length > 0} onSelect={() => act.dropGroup(g)}>
                      <Trash2 />
                      删除{rows.length > 0 ? " (先移走账号)" : ""}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>
            {!closed && rows.map((a) => <Row key={a.id} a={a} groups={list.groups} active={a.id === picked} quota={quotas[a.id]} busy={running(runs, a.id)} live={live[a.id]} act={act} onPick={() => onPick(a)} />)}
            {!closed && !rows.length && <p className="px-6 py-1 text-[11px] text-muted-foreground">空分组</p>}
          </div>
        );
      })}
    </div>
  );
}

// 各账号正在回复与最近落定的: 实时看完成情况, 点一下跳到那个会话
export function RunList({ runs, list, onOpen }: { runs: CloudRun[]; list: CloudAccountList; onOpen: (r: CloudRun) => void }) {
  const live = runs.filter((r) => r.status === "running");
  const recent = runs.filter((r) => r.status !== "running").slice(0, Math.max(0, 3 - live.length));
  const show = [...live, ...recent];
  if (!show.length) return null;
  const who = (r: CloudRun) => {
    const a = list.accounts.find((x) => x.id === r.accountId);
    return a ? a.email || a.name : r.accountId || "云端";
  };
  return (
    <section className="flex flex-col gap-1">
      <h3 className="px-1 text-xs font-medium text-muted-foreground">进行中 {live.length}</h3>
      {show.map((r) => (
        <button key={r.messageId} type="button" onClick={() => onOpen(r)} className="flex items-center gap-2 rounded-md bg-muted/50 px-2 py-1 text-left hover:bg-muted">
          {r.accountId && <AccountAvatar accountId={r.accountId} cloudColor={list.accounts.find((x) => x.id === r.accountId)?.avatarColor} mood={r.status === "running" ? "working" : r.status === "done" ? "idle" : "error"} size={24} />}
          <span className="min-w-0 flex-1">
            <span className="block truncate text-xs text-foreground">{who(r)}</span>
            <span className="block truncate text-[11px] text-muted-foreground">{r.text}</span>
          </span>
          <Badge variant="outline" dot={RUN_TONE[r.status]} live={r.status === "running"}>
            {RUN_TEXT[r.status]}
          </Badge>
        </button>
      ))}
    </section>
  );
}
