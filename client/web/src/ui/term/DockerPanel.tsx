import type { DkAction, DkContainer } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@hx/ui/ui/collapsible";
import { ConfirmDialog } from "@hx/ui/ui/confirm-dialog";
import { Item, ItemContent, ItemDescription, ItemGroup, ItemMeta, ItemTitle, ItemTrigger } from "@hx/ui/ui/item";
import { Container, Play, RefreshCw, RotateCw, ScrollText, Square, SquareTerminal, Unplug } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { ACTION_TEXT, execCommand, NO_PROJECT_TEXT, portText, RUNNING, stateText, STOP_HINT, type DkList } from "../../term/docker";
import type { Tab } from "../../term/tabs";
import { Quiet } from "../overview/parts";
import { DockerLogs } from "./DockerLogs";
import { useSession } from "./hooks";
import { TipButton } from "./TipButton";

const DOT: Record<string, "success" | "warning" | "destructive" | "muted"> = { running: "success", restarting: "warning", paused: "warning", exited: "muted", dead: "destructive", created: "muted" };
// 收起时右侧最多列几个对外端口 (与安卓 PORTS_SHOWN 同值)
const PORTS_SHOWN = 2;

// Docker 面板 (#206): 按 compose 项目分组列容器, 对外端口, 挂载, 日志, 启停, 在终端里进入容器; 能力与鉴权跟着这个终端会话
// 列表用 HX-UI Item, 状态用 Badge, 详情用 Collapsible (#214); 安卓同名同排法 (ui/term/DockerPanel.kt)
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

  // 重启 / 停止在确认框里调: 失败抛给 ConfirmDialog 留在框里; 启动直接调, 失败弹提示
  const act = async (c: DkContainer, action: DkAction) => {
    try {
      await tab.dk.action(c.id, action);
      toast.success(`${c.name} 已${ACTION_TEXT[action]}`);
    } finally {
      void load();
    }
  };
  const toggle = (id: string) =>
    setOpen((o) => {
      const n = new Set(o);
      if (!n.delete(id)) n.add(id);
      return n;
    });
  const groups = new Map<string, DkContainer[]>();
  for (const c of data?.containers ?? []) groups.set(c.project ?? "", [...(groups.get(c.project ?? "") ?? []), c]);
  const running = (data?.containers ?? []).filter((c) => c.state === RUNNING).length;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-1 px-2 pt-2">
        <span className="mr-auto min-w-0 truncate text-xs text-muted-foreground">{data?.available ? `${running} / ${data.containers.length} 运行中` : "Docker"}</span>
        <TipButton tip="刷新" disabled={!s.live || busy} onClick={() => void load()}>
          <RefreshCw className={busy ? "animate-spin" : ""} />
        </TipButton>
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-auto px-1 py-1">
        {!s.live && !data && <Quiet icon={<Unplug />}>等终端连上后显示容器</Quiet>}
        {data && !data.available && <Quiet icon={<Container />}>{data.err ?? "这台主机没有 Docker"}</Quiet>}
        {data?.available && !data.containers.length && <Quiet icon={<Container />}>没有容器</Quiet>}
        {[...groups].map(([project, list]) => (
          <section key={project || "-"} aria-label={project || NO_PROJECT_TEXT} className="mb-2">
            <div className="flex items-center gap-1.5 px-2 py-1 text-xs font-medium text-muted-foreground">
              {project || NO_PROJECT_TEXT}
              <Badge variant="secondary">{list.length}</Badge>
            </div>
            <ItemGroup size="sm">
              {list.map((c) => (
                <Collapsible key={c.id} open={open.has(c.id)} onOpenChange={() => toggle(c.id)}>
                  <Item>
                    <ItemContent>
                      <ItemTitle>
                        <CollapsibleTrigger asChild>
                          <ItemTrigger>{c.service ?? c.name}</ItemTrigger>
                        </CollapsibleTrigger>
                      </ItemTitle>
                      <ItemDescription>{c.image}</ItemDescription>
                    </ItemContent>
                    <ItemMeta>
                      <Badge variant="outline" dot={DOT[c.state] ?? "muted"}>
                        {stateText(c.state)}
                      </Badge>
                      {c.ports.some((p) => p.pub) && (
                        <span className="font-mono text-xs text-muted-foreground">
                          {[...new Set(c.ports.flatMap((p) => (p.pub ? [p.pub] : [])))]
                            .slice(0, PORTS_SHOWN)
                            .map((p) => `:${p}`)
                            .join(" ")}
                        </span>
                      )}
                    </ItemMeta>
                  </Item>
                  <CollapsibleContent>
                    <Detail
                      c={c}
                      live={s.live}
                      onLogs={() => setLogs(c)}
                      onExec={() => (tab.session.input(execCommand(c.name)), onExec?.())}
                      onAct={(action) => (action === "start" ? void act(c, action).catch((e: Error) => toast.error(e.message)) : setAsk({ c, action }))}
                    />
                  </CollapsibleContent>
                </Collapsible>
              ))}
            </ItemGroup>
          </section>
        ))}
      </div>
      {logs && <DockerLogs tab={tab} c={logs} onClose={() => setLogs(null)} />}
      <ConfirmDialog
        open={!!ask}
        onOpenChange={(v) => !v && setAsk(null)}
        title={`${ask ? ACTION_TEXT[ask.action] : ""} ${ask?.c.name ?? ""}?`}
        description={STOP_HINT}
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
    <div className="flex flex-col gap-2 px-3 pt-1 pb-2.5 text-xs">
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
              {ACTION_TEXT.restart}
            </Button>
            <Button size="xs" variant="outline" disabled={!live} onClick={() => onAct("stop")}>
              <Square />
              {ACTION_TEXT.stop}
            </Button>
          </>
        ) : (
          <Button size="xs" variant="outline" disabled={!live} onClick={() => onAct("start")}>
            <Play />
            {ACTION_TEXT.start}
          </Button>
        )}
      </div>
    </div>
  );
}
