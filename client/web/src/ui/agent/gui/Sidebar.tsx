import { Button } from "@hx/ui/ui/button";
import { ConfirmDialog } from "@hx/ui/ui/confirm-dialog";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@hx/ui/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@hx/ui/ui/dropdown-menu";
import { Input } from "@hx/ui/ui/input";
import { SidebarGroup, SidebarGroupAction, SidebarGroupContent, SidebarGroupLabel, SidebarInput, SidebarMenu, SidebarMenuAction, SidebarMenuBadge, SidebarMenuButton, SidebarMenuItem } from "@hx/ui/ui/sidebar";
import { Archive, BookOpen, ChevronDown, Ellipsis, Folder, FolderOpen, Inbox, Monitor, PenLine, Pin, PinOff, Plus, Search, Settings, SquarePen } from "lucide-react";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { STORAGE_AG_MODE, TXT_NEW_SESSION } from "../../../agentgui/constants";
import { useAgHub, useConn, usePairs } from "../../../agentgui/hooks";
import { allPairs } from "../../../agentgui/pairs";
import { agDrafts, agPrefs, key, useAgPrefs } from "../../../agentgui/prefs";
import type { SessionInfo } from "../../../agentgui/types";
import { useResources } from "../../../app/hooks";
import { agentDenied, ScopeFix, useAgentDenied } from "../../resources/ProbeDialogs";
import { AddDel } from "./Diff";
import { KeyOf } from "./Keys";
import { STORAGE_NEW_CWD } from "./NewSession";
import { ago, basename, GUIDE, guiLink, INBOX, RouteBadge, SETTINGS, sessionLink, StateDot } from "./parts";

export const SEARCH_ID = "ag-session-search";
type Row = Pick<SessionInfo, "id" | "title" | "agent" | "state" | "updated" | "pending"> & Partial<SessionInfo>;
const NO_TITLE = "未命名";

// 左栏与外壳侧栏同一套 HX-UI Sidebar 菜单件 (行高, 字号, 选中底色一致); 顶上一行与会话顶栏同高, 横线连成一条
export function Sidebar({ host, sid, onHost }: { host: string; sid?: string; onHost: (h: string) => void }) {
  usePairs();
  const hub = useAgHub();
  const c = useConn(host);
  const prefs = useAgPrefs();
  const [q, setQ] = useState("");
  const hubHost = hub.hosts.find((h) => h.subject === host);
  const direct = c.state === "ready" || c.sessions.length > 0;
  const rows: Row[] = [...(direct ? c.sessions : (hubHost?.sessions ?? []))].sort((a, b) => b.updated - a.updated);
  const ql = q.toLowerCase();
  const hit = (r: Row) => !q || `${r.title} ${r.agent} ${r.cwd ?? ""}`.toLowerCase().includes(ql);
  // 与 t3code 一样: 置顶单列在最上, 归档默认收起 (搜索时也搜归档)
  const isSettled = (r: Row) => prefs.settled.includes(key(host, r.id));
  const shown = rows.filter((r) => hit(r) && (q !== "" || prefs.showSettled || !isSettled(r)));
  const settledN = rows.filter(isSettled).length;
  const cardSids = new Set(hub.cards.filter((x) => x.host === host).map((x) => x.sid));
  const need = shown.filter((r) => r.state === "waiting" || r.pending > 0 || cardSids.has(r.id));
  const pinned = shown.filter((r) => prefs.pinned.includes(key(host, r.id)));
  const groups = new Map<string, Row[]>();
  for (const r of shown) {
    if (pinned.includes(r)) continue;
    const k = r.cwd ?? "";
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const paired = allPairs().map((p) => p.host);
  const others = hub.hosts.map((h) => h.subject).filter((h) => !paired.includes(h));
  const cur = rows.find((r) => r.id === sid);
  const scope = useAgentDenied(host);
  const { hosts: cards } = useResources();
  const lacks = (h: string) => agentDenied(cards.find((x) => x.subject === h));
  const row = (r: Row, p = "") => <SessionRow key={`${p}${r.id}`} host={host} row={r} active={r.id === sid} direct={direct} />;
  const hostItem = (h: string) => (
    <DropdownMenuItem key={h} onSelect={() => onHost(h)}>
      <Monitor />
      {h}
      {lacks(h) && <span className="ml-auto text-xs text-warning">缺权限</span>}
    </DropdownMenuItem>
  );

  return (
    <aside className="flex h-full w-64 shrink-0 flex-col border-r bg-background text-sidebar-foreground">
      <div className="flex h-12 shrink-0 items-center gap-1 border-b px-2">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton className="min-w-0 flex-1 font-medium">
              <Monitor className="text-muted-foreground" />
              <span className="truncate">{host || "选主机"}</span>
              <ChevronDown className="ml-auto text-muted-foreground" />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-60">
            <DropdownMenuLabel>已配对</DropdownMenuLabel>
            {paired.map(hostItem)}
            {paired.length === 0 && <p className="px-2 py-1 text-xs text-muted-foreground">还没有</p>}
            {others.length > 0 && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuLabel>未配对 (只能审批)</DropdownMenuLabel>
                {others.map(hostItem)}
              </>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => (location.hash = guiLink(SETTINGS))}>
              <Plus />
              配对新主机
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {host && <RouteBadge route={c.route} state={c.state} />}
      </div>
      <div className="flex shrink-0 flex-col gap-2 p-2">
        {scope.denied && <ScopeFix subject={host} shell={scope.shell} compact />}
        <SidebarInput id={SEARCH_ID} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Escape" && (setQ(""), e.currentTarget.blur())} placeholder="搜索会话" leading={<Search className="size-4" />} trailing={<KeyOf command="chat.find" className="opacity-60" />} />
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              onClick={(e) => {
                if (e.shiftKey && cur?.cwd) localStorage.setItem(STORAGE_NEW_CWD, cur.cwd);
                location.hash = guiLink();
              }}
              title="Shift+点: 在当前项目直接开"
            >
              <SquarePen />
              <span>{TXT_NEW_SESSION}</span>
            </SidebarMenuButton>
            <SidebarMenuBadge>
              <KeyOf command="chat.new" className="opacity-60" />
            </SidebarMenuBadge>
          </SidebarMenuItem>
          <SidebarMenuItem>
            <SidebarMenuButton asChild>
              <a href={guiLink(INBOX)} onClick={() => localStorage.setItem(STORAGE_AG_MODE, "approve")}>
                <Inbox />
                <span>审批</span>
              </a>
            </SidebarMenuButton>
            {hub.cards.length > 0 && <SidebarMenuBadge className="text-destructive">{hub.cards.length}</SidebarMenuBadge>}
          </SidebarMenuItem>
        </SidebarMenu>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {need.length > 0 && <Section label="需要你" count={need.length} tone="text-destructive">{need.map((r) => row(r, "n"))}</Section>}
        {pinned.length > 0 && <Section label="置顶" icon={<Pin />}>{pinned.map((r) => row(r, "p"))}</Section>}
        {[...groups.entries()].map(([cwd, list]) => {
          const g = `${host}|${cwd}`;
          const folded = prefs.folded.includes(g) && !q;
          return (
            <SidebarGroup key={cwd} className="group/proj py-1">
              <SidebarGroupLabel asChild>
                <button type="button" onClick={() => agPrefs.toggleFold(g)} aria-expanded={!folded} title={cwd} className="gap-1.5 hover:text-sidebar-foreground">
                  {folded ? <Folder /> : <FolderOpen />}
                  <span className="min-w-0 flex-1 truncate text-left">{cwd ? basename(cwd) : "会话"}</span>
                  <span className="tabular-nums opacity-60 group-hover/proj:opacity-0">{list.length}</span>
                </button>
              </SidebarGroupLabel>
              {cwd && (
                <SidebarGroupAction
                  aria-label={`在 ${basename(cwd)} 开新会话`}
                  title="在这个项目开新会话"
                  className="top-2.5 opacity-0 group-hover/proj:opacity-100 focus-visible:opacity-100"
                  onClick={() => {
                    localStorage.setItem(STORAGE_NEW_CWD, cwd);
                    location.hash = guiLink();
                  }}
                >
                  <Plus />
                </SidebarGroupAction>
              )}
              {!folded && (
                <SidebarGroupContent>
                  <SidebarMenu>{list.map((r) => row(r))}</SidebarMenu>
                </SidebarGroupContent>
              )}
            </SidebarGroup>
          );
        })}
        {settledN > 0 && !q && (
          <SidebarMenu className="px-2 pb-2">
            <SidebarMenuItem>
              <SidebarMenuButton size="sm" className="text-muted-foreground" onClick={agPrefs.toggleShowSettled}>
                <Archive />
                <span>{prefs.showSettled ? "收起归档" : `显示归档 (${settledN})`}</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        )}
        {host && rows.length === 0 && <p className="px-4 py-6 text-center text-xs text-muted-foreground">{c.state === "ready" ? "还没有会话" : "连上主机后显示会话"}</p>}
      </div>
      <SidebarMenu className="shrink-0 p-2">
        <SidebarMenuItem>
          <SidebarMenuButton asChild>
            <a href={guiLink(GUIDE)}>
              <BookOpen />
              <span>使用指引</span>
            </a>
          </SidebarMenuButton>
        </SidebarMenuItem>
        <SidebarMenuItem>
          <SidebarMenuButton asChild>
            <a href={guiLink(SETTINGS)} title="实例 · 设备 · 配对">
              <Settings />
              <span>设置</span>
            </a>
          </SidebarMenuButton>
        </SidebarMenuItem>
      </SidebarMenu>
    </aside>
  );
}

function Section({ label, count, tone, icon, children }: { label: string; count?: number; tone?: string; icon?: ReactNode; children: ReactNode }) {
  return (
    <SidebarGroup className="py-1">
      <SidebarGroupLabel className="gap-1.5">
        {icon}
        <span className="flex-1">{label}</span>
        {count !== undefined && <span className={`tabular-nums ${tone ?? ""}`}>{count}</span>}
      </SidebarGroupLabel>
      <SidebarGroupContent>
        <SidebarMenu>{children}</SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  );
}

function Meta({ row }: { row: Row }) {
  if (row.state === "waiting" || row.pending > 0) return <span className="text-warning">等你</span>;
  if (row.state === "running" || row.state === "starting") return <span className="text-info">运行中</span>;
  if (row.adds || row.dels) return <AddDel add={row.adds ?? 0} del={row.dels ?? 0} />;
  return <span className="font-normal text-muted-foreground">{ago(row.updated)}前</span>;
}

function SessionRow({ host, row, active, direct }: { host: string; row: Row; active: boolean; direct: boolean }) {
  const c = useConn(host);
  const prefs = useAgPrefs();
  const k = key(host, row.id);
  const pinned = prefs.pinned.includes(k);
  const settled = prefs.settled.includes(k);
  const unread = !active && agPrefs.unread(k, row.updated) && (row.state === "idle" || row.state === "error");
  const [renaming, setRenaming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const act = (m: string, p: object) => void c.c.hx(m, p).catch((e: Error) => toast.error(e.message));
  const name = row.title || NO_TITLE;
  return (
    <SidebarMenuItem>
      <SidebarMenuButton asChild isActive={active} className="pr-16">
        <a href={sessionLink(host, row.id)} title={`${name} · ${row.agent}${row.cwd ? ` · ${row.cwd}` : ""}`}>
          <StateDot state={row.state} className="mx-1" />
          <span className={`min-w-0 flex-1 truncate ${unread ? "font-semibold text-foreground" : settled ? "text-muted-foreground" : ""}`}>
            {name}
            {unread && <span role="img" aria-label="有新结果" className="ml-1.5 inline-block size-1.5 rounded-full bg-info align-middle" />}
            {agDrafts.has(k) && <PenLine className="ml-1.5 inline size-3 align-[-1px] text-muted-foreground" aria-label="有草稿" />}
          </span>
        </a>
      </SidebarMenuButton>
      <SidebarMenuBadge className={direct ? "transition-opacity group-focus-within/menu-item:opacity-0 group-hover/menu-item:opacity-0" : undefined}>
        <Meta row={row} />
      </SidebarMenuBadge>
      {direct && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuAction showOnHover aria-label="会话菜单">
              <Ellipsis />
            </SidebarMenuAction>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" side="right">
            <DropdownMenuItem onSelect={() => agPrefs.togglePin(k)}>
              {pinned ? <PinOff /> : <Pin />}
              {pinned ? "取消置顶" : "置顶"}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => agPrefs.toggleSettle(k)}>
              <Archive />
              {settled ? "取消归档" : "归档"}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void navigator.clipboard.writeText(location.origin + location.pathname + sessionLink(host, row.id)).then(() => toast.success("已复制会话链接"))}>复制链接</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => setRenaming(true)}>重命名</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => act("session/resume", { sid: row.id })}>恢复 (重新载入)</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => act("session/close", { sid: row.id })}>结束 (留档)</DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onSelect={() => setDeleting(true)}>
              删除
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {renaming && <RenameDialog title={row.title} onClose={() => setRenaming(false)} onSave={(title) => c.c.hx<SessionInfo>("session/rename", { sid: row.id, title }).then(() => c.c.putSession({ ...(row as SessionInfo), title }))} />}
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title="删除会话?"
        description={`"${name}" 的记录会从主机上删掉, 不能恢复。`}
        confirmLabel="删除"
        tone="destructive"
        onConfirm={() =>
          c.c.hx("session/delete", { sid: row.id }).then(() => {
            c.c.dropSession(row.id);
            agPrefs.forget(k);
          })
        }
      />
    </SidebarMenuItem>
  );
}

// 重命名: 失败留在对话框里显示原因
function RenameDialog({ title, onClose, onSave }: { title: string; onClose: () => void; onSave: (t: string) => Promise<unknown> }) {
  const [v, setV] = useState(title);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const save = async () => {
    const t = v.trim();
    if (!t || busy) return;
    if (t === title) return onClose();
    setBusy(true);
    setErr("");
    try {
      await onSave(t);
      onClose();
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>重命名会话</DialogTitle>
        </DialogHeader>
        <Input value={v} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && void save()} autoFocus aria-label="新标题" />
        {err && <p className="text-xs text-destructive">{err}</p>}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            取消
          </Button>
          <Button onClick={() => void save()} disabled={busy || !v.trim()}>
            {busy ? "保存中" : "保存"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
