import type { DkAction, DkContainer } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { ConfirmDialog } from "@hx/ui/ui/confirm-dialog";
import { ChevronDown, ChevronRight, Play, RefreshCw, RotateCw, ScrollText, Square, SquareTerminal } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { execCommand, type DkList } from "../../term/docker";
import type { Tab } from "../../term/tabs";
import { DockerLogs } from "./DockerLogs";
import { useSession } from "./hooks";
import { TipButton } from "./TipButton";

const RUNNING = "running";
const DOT: Record<string, "success" | "warning" | "destructive" | "muted"> = { running: "success", restarting: "warning", paused: "warning", exited: "muted", dead: "destructive", created: "muted" };
const ACTION_TEXT: Record<DkAction, string> = { start: "启动", stop: "停止", restart: "重启" };
const NO_PROJECT = "";

// 0.0.0.0:8080 → 80/tcp; 只在容器里的端口写成 80/tcp
const portText = (p: DkContainer["ports"][number]) => (p.pub ? `${p.ip && p.ip !== "0.0.0.0" && p.ip !== "::" ? `${p.ip}:` : ""}${p.pub} → ${p.priv}/${p.type}` : `${p.priv}/${p.type}`);

// Docker 面板 (#206): 按 compose 项目分组列容器, 对外端口, 挂载, 日志, 启停, 在终端里进入容器; 能力与鉴权跟着这个终端会话
export function DockerPanel({ tab, onExec }: { tab: Tab; onExec?: () => void }) {
  const s = useSession(tab.session);
  const [data, setData] = useState<DkList | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [logs, setLogs] = useState<DkContainer | null>(null);
  const [ask, setAsk] = useState<{ c: DkContainer; action: DkAction } | null>(null);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      setData(await tab.dk.list());
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, [tab.dk]);
  useEffect(() => {
    if (s.live) void load();
  }, [s.live, load]);

  const act = async (c: DkContainer, action: DkAction) => {
    try {
      await tab.dk.action(c.id, action);
      toast.success(`${c.name} 已${ACTION_TEXT[action]}`);
    } catch (e) {
      toast.error((e as Error).message);
    }
    void load();
  };
  const toggle = (id: string) =>
    setOpen((o) => {
      const n = new Set(o);
      if (!n.delete(id)) n.add(id);
      return n;
    });
  const groups = new Map<string, DkContainer[]>();
  for (const c of data?.containers ?? []) groups.set(c.project ?? NO_PROJECT, [...(groups.get(c.project ?? NO_PROJECT) ?? []), c]);
  const running = (data?.containers ?? []).filter((c) => c.state === RUNNING).length;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-1 px-2 pt-2">
        <span className="mr-auto min-w-0 truncate text-xs text-muted-foreground">{data?.available ? `${running} / ${data.containers.length} 运行中` : "Docker"}</span>
        <TipButton tip="刷新" disabled={!s.live || busy} onClick={() => void load()}>
          <RefreshCw className={busy ? "animate-spin" : ""} />
        </TipButton>
      </div>
      <div className="min-h-0 flex-1 overflow-auto px-1 py-1">
        {!s.live && !data && <p className="p-2 text-xs text-muted-foreground">等终端连上后显示容器</p>}
        {data && !data.available && <p className="p-2 text-xs text-muted-foreground">{data.err}</p>}
        {[...groups].map(([project, list]) => (
          <section key={project || "-"} className="mb-2">
            <h4 className="px-2 py-1 text-[11px] font-medium tracking-wide text-muted-foreground">{project || "独立容器"}</h4>
            {list.map((c) => (
              <div key={c.id} className="rounded-md hover:bg-accent/40">
                <button type="button" className="flex w-full items-center gap-1.5 px-2 py-1.5 text-left text-[13px]" onClick={() => toggle(c.id)} aria-expanded={open.has(c.id)}>
                  {open.has(c.id) ? <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" /> : <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />}
                  <Badge variant="outline" dot={DOT[c.state] ?? "muted"} className="shrink-0 px-1.5" aria-label={c.state} />
                  <span className="min-w-0 flex-1 truncate">{c.service ?? c.name}</span>
                  {c.ports.filter((p) => p.pub).slice(0, 2).map((p) => (
                    <span key={`${p.pub}/${p.type}`} className="shrink-0 rounded bg-muted px-1 font-mono text-[11px] text-muted-foreground">
                      :{p.pub}
                    </span>
                  ))}
                </button>
                {open.has(c.id) && <Detail c={c} live={s.live} onLogs={() => setLogs(c)} onExec={() => (tab.session.input(execCommand(c.name)), onExec?.())} onAct={(action) => (action === "start" ? void act(c, action) : setAsk({ c, action }))} />}
              </div>
            ))}
          </section>
        ))}
      </div>
      {logs && <DockerLogs tab={tab} c={logs} onClose={() => setLogs(null)} />}
      <ConfirmDialog
        open={!!ask}
        onOpenChange={(v) => !v && setAsk(null)}
        title={`${ask ? ACTION_TEXT[ask.action] : ""} ${ask?.c.name ?? ""}?`}
        description="容器里正在跑的进程会被结束; 设了重启策略的容器停止后可能会被 Docker 拉起。"
        confirmLabel={ask ? ACTION_TEXT[ask.action] : ""}
        tone="destructive"
        onConfirm={async () => {
          if (ask) await act(ask.c, ask.action);
          setAsk(null);
        }}
      />
    </div>
  );
}

function Detail({ c, live, onLogs, onExec, onAct }: { c: DkContainer; live: boolean; onLogs: () => void; onExec: () => void; onAct: (a: DkAction) => void }) {
  const up = c.state === RUNNING;
  return (
    <div className="flex flex-col gap-2 px-3 pt-1 pb-2.5 pl-8 text-xs">
      <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-1 text-muted-foreground">
        <dt>容器</dt>
        <dd className="truncate font-mono text-foreground">{c.name}</dd>
        <dt>镜像</dt>
        <dd className="truncate font-mono text-foreground">{c.image}</dd>
        <dt>状态</dt>
        <dd className="text-foreground">{c.status}</dd>
        <dt>端口</dt>
        <dd className="flex flex-wrap gap-1 font-mono text-foreground">{c.ports.length ? c.ports.map((p) => <span key={portText(p)}>{portText(p)}</span>) : "无"}</dd>
        <dt>挂载</dt>
        <dd className="flex min-w-0 flex-col gap-0.5 font-mono text-foreground">
          {c.mounts.length
            ? c.mounts.map((m) => (
                <span key={m.dst} className="break-all">
                  {m.src || m.type} → {m.dst}
                  {m.rw ? "" : " (只读)"}
                </span>
              ))
            : "无"}
        </dd>
        {c.cmd && (
          <>
            <dt>命令</dt>
            <dd className="font-mono break-all text-foreground">{c.cmd}</dd>
          </>
        )}
      </dl>
      <div className="flex flex-wrap gap-1">
        <Button size="xs" variant="outline" disabled={!live} onClick={onLogs}>
          <ScrollText />
          日志
        </Button>
        <Button size="xs" variant="outline" disabled={!live || !up} onClick={onExec}>
          <SquareTerminal />
          进入
        </Button>
        {up ? (
          <>
            <Button size="xs" variant="outline" disabled={!live} onClick={() => onAct("restart")}>
              <RotateCw />
              重启
            </Button>
            <Button size="xs" variant="outline" disabled={!live} onClick={() => onAct("stop")}>
              <Square />
              停止
            </Button>
          </>
        ) : (
          <Button size="xs" variant="outline" disabled={!live} onClick={() => onAct("start")}>
            <Play />
            启动
          </Button>
        )}
      </div>
    </div>
  );
}
