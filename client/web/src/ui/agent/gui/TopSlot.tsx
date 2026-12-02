import { Button } from "@hx/ui/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@hx/ui/ui/dropdown-menu";
import { Separator } from "@hx/ui/ui/separator";
import { ChevronDown, Monitor, Plus } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useAgHub, useConn, usePairs } from "../../../agentgui/hooks";
import { allPairs } from "../../../agentgui/pairs";
import { topBar, useTopBar } from "../../../core/topbar";
import { useResources } from "../../../app/hooks";
import { agentDenied } from "../../resources/ProbeDialogs";
import { ConnStatus } from "./ConnStatus";
import { guiLink, SETTINGS } from "./parts";
import { useGui } from "./ctx";

const STATE_TIP: Record<string, string> = { connecting: "正在直连主机", retry: "直连断了, 正在重试", unpaired: "这台浏览器还没和主机配对", noroute: "主机没有可用的直连地址", unreachable: "直连不上, 只能经 Hub 审批" };

// Agent 栏的顶栏内容: 有外壳顶栏就放进它的槽 (整页只有一条 48px 顶栏), 没有时自己画一条
export function TopSlot({ children }: { children: ReactNode }) {
  const { node } = useTopBar();
  if (node) return createPortal(children, node);
  return <header className="flex h-12 shrink-0 items-center gap-2 border-b px-3">{children}</header>;
}

// 进 Agent 栏: 顶栏搜索按钮打开工作台命令面板, Hub 状态并进主机选择器
export function useOwnTopBar(search: () => void): void {
  useEffect(() => {
    topBar.set({ search, ownStatus: true });
    return () => topBar.set({ search: undefined, ownStatus: false });
  }, [search]);
}

// 主机选择器 = 连接状态: 点的颜色与文字说直连情况, 悬停说原因
export function HostPicker({ host, onHost }: { host: string; onHost: (h: string) => void }) {
  usePairs();
  const hub = useAgHub();
  const c = useConn(host);
  const { hosts: cards } = useResources();
  const paired = allPairs().map((p) => p.host);
  const others = hub.hosts.map((h) => h.subject).filter((h) => !paired.includes(h));
  const lacks = (h: string) => agentDenied(cards.find((x) => x.subject === h));
  const item = (h: string) => (
    <DropdownMenuItem key={h} onSelect={() => onHost(h)}>
      <Monitor />
      {h}
      {lacks(h) && <span className="ml-auto text-xs text-warning">缺权限</span>}
    </DropdownMenuItem>
  );
  const tip = c.state === "ready" ? `已直连 ${host}` : c.err || STATE_TIP[c.state] || "直连不可用";
  // mod+shift+h 打开 (t3code 选主机)
  const { cmd } = useGui();
  const [open, setOpen] = useState(false);
  useEffect(() => cmd.on((k) => k === "host.picker" && setOpen(true)), [cmd]);
  return (
    <>
      <Separator orientation="vertical" className="data-[orientation=vertical]:h-4" />
      <DropdownMenu open={open} onOpenChange={setOpen}>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm" className="min-w-0 max-w-64 gap-1.5 px-2 font-medium" title={tip} aria-label={`主机 ${host || "未选"}: ${tip}`}>
            <Monitor className="text-muted-foreground" />
            <span className="truncate">{host || "选主机"}</span>
            <ChevronDown className="text-muted-foreground" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-60">
          <DropdownMenuLabel>已配对</DropdownMenuLabel>
          {paired.map(item)}
          {paired.length === 0 && <p className="px-2 py-1 text-xs text-muted-foreground">还没有</p>}
          {others.length > 0 && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>未配对 (只能审批)</DropdownMenuLabel>
              {others.map(item)}
            </>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => (location.hash = guiLink(SETTINGS))}>
            <Plus />
            配对新主机
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ConnStatus host={host} />
      <Separator orientation="vertical" className="data-[orientation=vertical]:h-4" />
    </>
  );
}
