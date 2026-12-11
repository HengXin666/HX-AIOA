import { SidebarMenu, SidebarMenuBadge, SidebarMenuButton, SidebarMenuItem } from "@hx/ui/ui/sidebar";
import { Archive, BookOpen, ChartColumn, CircleDot, Inbox, Settings, SquarePen, Workflow } from "lucide-react";
import { STORAGE_AG_MODE, TXT_NEW_SESSION } from "../../../agentgui/constants";
import { useAgHub, useConn, usePairs } from "../../../agentgui/hooks";
import { agPrefs, key, useAgPrefs } from "../../../agentgui/prefs";
import { newSessionIn } from "../../../agentgui/tree";
import { ScopeFix, useAgentDenied } from "../../resources/ProbeDialogs";
import { KeyOf } from "./Keys";
import { STORAGE_NEW_CWD } from "./NewSession";
import { GUIDE, guiLink, INBOX, ISSUES, SETTINGS, USAGE, WORKFLOWS } from "./parts";
import { SidebarTree, type Row } from "./SidebarTree";
import { HostPressure } from "./HostPressure";

// 左栏与外壳侧栏同一套 HX-UI Sidebar 菜单件; 主机选择器与搜索都在外壳顶栏 (一条顶栏, 一个 Ctrl+K 面板, 同 t3code)
// 会话区是文件夹树 (SidebarTree): 拖放, 右键 / 长按菜单, 就地改名
export function Sidebar({ host, sid }: { host: string; sid?: string }) {
  usePairs();
  const hub = useAgHub();
  const c = useConn(host);
  const prefs = useAgPrefs();
  const hubHost = hub.hosts.find((h) => h.subject === host);
  const direct = c.state === "ready" || c.sessions.length > 0;
  const rows: Row[] = [...(direct ? c.sessions : (hubHost?.sessions ?? []))].sort((a, b) => b.updated - a.updated);
  // 手动归档, 暂停中, 自动归档 (n 天不活跃) 的都收在 "显示归档" 里
  const settledN = rows.filter((r) => agPrefs.hidden(key(host, r.id), r)).length;
  const waiting = new Set(hub.cards.filter((x) => x.host === host).map((x) => x.sid));
  const cur = rows.find((r) => r.id === sid);
  const scope = useAgentDenied(host);

  return (
    <aside className="flex h-full w-64 shrink-0 flex-col border-r bg-background text-sidebar-foreground">
      <div className="flex shrink-0 flex-col gap-2 p-2">
        {scope.denied && <ScopeFix subject={host} shell={scope.shell} compact />}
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
          <SidebarMenuItem>
            <SidebarMenuButton asChild isActive={location.hash.startsWith(guiLink(ISSUES))}>
              <a href={guiLink(ISSUES)} title="项目 GitHub 仓库的 issue, 可直接交给 Agent 做">
                <CircleDot />
                <span>Issue</span>
              </a>
            </SidebarMenuButton>
          </SidebarMenuItem>
          <SidebarMenuItem>
            <SidebarMenuButton asChild isActive={location.hash.startsWith(guiLink(WORKFLOWS))}>
              <a href={guiLink(WORKFLOWS)} title="项目里定义的工作流: 命令, Agent, 提问一步步跑, 可定时或随新 issue 触发">
                <Workflow />
                <span>工作流</span>
              </a>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        {host && <SidebarTree host={host} sid={sid} rows={rows} direct={direct} q="" waiting={waiting} />}
        {settledN > 0 && (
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
      {host && <HostPressure host={host} />}
      <SidebarMenu className="shrink-0 p-2">
        <SidebarMenuItem>
          <SidebarMenuButton asChild>
            <a href={guiLink(USAGE)} title="各客户端与模型的 token 和费用 (来自本机 magpie)">
              <ChartColumn />
              <span>用量</span>
            </a>
          </SidebarMenuButton>
        </SidebarMenuItem>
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
