import { Button } from "@hx/ui/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@hx/ui/ui/dropdown-menu";
import { Input } from "@hx/ui/ui/input";
import { ChevronDown, ExternalLink, Globe, RefreshCw, RotateCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useConn } from "../../../agentgui/hooks";
import { previewBlock, previewReq, previewUrl, takePreview, type PreviewReq } from "../../../agentgui/preview";
import { useGui } from "./ctx";

const STORAGE_PORT = "aioa.ag.previewPort.";
const PORTS_SHOWN = 30;

// 照 t3code 预览面板: 选主机上在跑的开发服务器端口, 经探针直连转进 iframe (探针 /pv/<凭证>/, 见 probe-agent-preview.mjs)
export function PreviewPane() {
  const { host, sid } = useGui();
  const c = useConn(host);
  const on = c.state === "ready" && Boolean(c.caps?.preview);
  const [ports, setPorts] = useState<number[] | null>(null);
  const [port, setPort] = useState(() => Number(localStorage.getItem(STORAGE_PORT + sid)) || 0);
  const [typed, setTyped] = useState("");
  // 地址栏打字时不重载, 回车才跳
  const [path, setPath] = useState("/");
  const [draft, setDraft] = useState("/");
  const [base, setBase] = useState("");
  const [err, setErr] = useState("");
  const [n, setN] = useState(0);
  const [menu, setMenu] = useState(false);
  // 终端里点了本机地址: 换到那个端口与路径
  useEffect(() => {
    const go = (r: PreviewReq) => {
      if (r.sid !== sid) return;
      takePreview(sid);
      setPort(r.port);
      setPath(r.path);
      setDraft(r.path);
      setN((x) => x + 1);
    };
    const first = takePreview(sid);
    if (first) go(first);
    return previewReq.on(go);
  }, [sid]);
  const loadPorts = useCallback(() => {
    if (on) void c.c.hx<{ ports: number[] }>("preview/ports").then((r) => setPorts(r.ports), (e: Error) => setErr(e.message));
  }, [on, c.c]);
  useEffect(loadPorts, [loadPorts]);
  useEffect(() => {
    if (!on || !port) return setBase("");
    localStorage.setItem(STORAGE_PORT + sid, String(port));
    setErr("");
    void c.c.hx<{ path: string }>("preview/open", { port }).then((r) => setBase(r.path), (e: Error) => setErr(e.message));
  }, [on, port, sid, c.c]);

  if (!on) return <p className="p-4 text-sm text-muted-foreground">{c.state === "ready" ? "探针版本旧, 重装后可预览" : "正在连接主机"}</p>;
  const block = previewBlock(c.route, location.protocol);
  const url = base && c.route ? previewUrl(c.route.url, base, path) : "";
  const pick = (p: number) => {
    setPort(p);
    setPath("/");
    setDraft("/");
    setMenu(false);
  };
  const typedPort = Number(typed);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-1 border-b p-2">
        <DropdownMenu open={menu} onOpenChange={(o) => (setMenu(o), o && loadPorts())}>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm" className="h-8 shrink-0 gap-1 px-2 font-mono text-xs" aria-label="选端口">
              <Globe />
              {port ? `:${port}` : "端口"}
              <ChevronDown className="text-muted-foreground" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="max-h-80 w-56 overflow-y-auto">
            <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">主机上在监听的端口</DropdownMenuLabel>
            <div className="flex gap-1 px-1 pb-1">
              <Input aria-label="端口号" placeholder="输入端口" inputMode="numeric" value={typed} onChange={(e) => setTyped(e.target.value.replace(/\D/g, ""))} onKeyDown={(e) => (e.stopPropagation(), e.key === "Enter" && typedPort && pick(typedPort))} className="h-7 text-xs" />
              <Button size="xs" disabled={!typedPort} onClick={() => pick(typedPort)}>
                打开
              </Button>
            </div>
            {(ports ?? []).slice(0, PORTS_SHOWN).map((p) => (
              <DropdownMenuItem key={p} onSelect={() => pick(p)} className="font-mono text-xs">
                :{p}
              </DropdownMenuItem>
            ))}
            {ports?.length === 0 && <p className="px-2 py-1 text-xs text-muted-foreground">没有在监听的端口</p>}
          </DropdownMenuContent>
        </DropdownMenu>
        <Input aria-label="预览路径" value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => e.key === "Enter" && (setPath(draft), setN((x) => x + 1))} className="h-8 min-w-0 flex-1 font-mono text-xs" disabled={!port} />
        <Button size="icon-sm" variant="ghost" aria-label="刷新预览" disabled={!url} onClick={() => setN((x) => x + 1)}>
          <RotateCw />
        </Button>
        <Button size="icon-sm" variant="ghost" aria-label="在新标签打开" disabled={!url} onClick={() => window.open(url, "_blank", "noopener")}>
          <ExternalLink />
        </Button>
      </div>
      {err ? (
        <p role="alert" className="p-4 text-sm text-destructive">
          {err}
        </p>
      ) : !port ? (
        <div className="flex flex-col items-start gap-2 p-4 text-sm text-muted-foreground">
          <p>选一个主机上在跑的端口 (如开发服务器的 5173), 页面会经探针直连显示在这里。</p>
          <Button size="sm" variant="outline" onClick={loadPorts}>
            <RefreshCw />
            刷新端口
          </Button>
        </div>
      ) : block ? (
        <div className="flex flex-col items-start gap-2 p-4 text-sm">
          <p className="text-muted-foreground">{block}</p>
          {url && (
            <Button size="sm" variant="outline" onClick={() => window.open(url, "_blank", "noopener")}>
              <ExternalLink />
              在新标签打开
            </Button>
          )}
        </div>
      ) : url ? (
        <iframe key={`${url}#${n}`} title={`预览 :${port}`} src={url} className="min-h-0 w-full flex-1 bg-white" sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-downloads" />
      ) : (
        <p className="p-4 text-sm text-muted-foreground">正在打开…</p>
      )}
    </div>
  );
}
