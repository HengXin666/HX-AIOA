import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@hx/ui/ui/dropdown-menu";
import { SidebarInput, SidebarMenu, SidebarMenuBadge, SidebarMenuButton, SidebarMenuItem } from "@hx/ui/ui/sidebar";
import { Archive, BookOpen, ChevronDown, Inbox, Monitor, Plus, Search, Settings, SquarePen } from "lucide-react";
import { useState } from "react";
import { STORAGE_AG_MODE, TXT_NEW_SESSION } from "../../../agentgui/constants";
import { useAgHub, useConn, usePairs } from "../../../agentgui/hooks";
import { allPairs } from "../../../agentgui/pairs";
import { agPrefs, key, useAgPrefs } from "../../../agentgui/prefs";
import { newSessionIn } from "../../../agentgui/tree";
import { useResources } from "../../../app/hooks";
import { agentDenied, ScopeFix, useAgentDenied } from "../../resources/ProbeDialogs";
import { KeyOf } from "./Keys";
import { STORAGE_NEW_CWD } from "./NewSession";
import { GUIDE, guiLink, INBOX, RouteBadge, SETTINGS } from "./parts";
import { SidebarTree, type Row } from "./SidebarTree";

export const SEARCH_ID = "ag-session-search";

// 左栏与外壳侧栏同一套 HX-UI Sidebar 菜单件 (行高, 字号, 选中底色一致); 顶上一行与会话顶栏同高, 横线连成一条
// 会话区是文件夹树 (SidebarTree): 拖放, 右键 / 长按菜单, 就地改名
export function Sidebar({ host, sid, onHost }: { host: string; sid?: string; onHost: (h: string) => void }) {
  usePairs();
  const hub = useAgHub();
  const c = useConn(host);
  const prefs = useAgPrefs();
  const [q, setQ] = useState("");
  const hubHost = hub.hosts.find((h) => h.subject === host);
  const direct = c.state === "ready" || c.sessions.length > 0;
  const rows: Row[] = [...(direct ? c.sessions : (hubHost?.sessions ?? []))].sort((a, b) => b.updated - a.updated);
  const settledN = rows.filter((r) => prefs.settled.includes(key(host, r.id))).length;
  const waiting = new Set(hub.cards.filter((x) => x.host === host).map((x) => x.sid));
  const paired = allPairs().map((p) => p.host);
  const others = hub.hosts.map((h) => h.subject).filter((h) => !paired.includes(h));
  const cur = rows.find((r) => r.id === sid);
  const scope = useAgentDenied(host);
  const { hosts: cards } = useResources();
  const lacks = (h: string) => agentDenied(cards.find((x) => x.subject === h));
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
                newSessionIn(host, null);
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
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        {host && <SidebarTree host={host} sid={sid} rows={rows} direct={direct} q={q} waiting={waiting} />}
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
        {host && rows.length === 0 && <p className="px-4 py-6 text-center text-xs text-muted-foreground">{c.state === "ready" ? "还没有会话, 右键这里可新建文件夹" : "连上主机后显示会话"}</p>}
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
