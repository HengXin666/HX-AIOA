import type { DkAction, DkContainer, DkInspect } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { Switch } from "@hx/ui/ui/switch";
import { Play, RotateCw, Square, SquareTerminal } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { kitToast } from "../kit/feedback";
import { KitActions, KitLoading, KitQuiet, KitRow, KitRowGroup, type KitTab, KitTable, KitTabs, KitConfirm } from "../kit";
import { KIT_BADGE } from "../kit/tone";
import { ACTION_TEXT, portText, RUNNING, stateText, stateTone, STOP_HINT } from "../../term/docker";
import { ComposeView } from "./ComposeView";
import { DockerLogs } from "./DockerLogs";
import type { DkApi } from "./source";
import { NavLink } from "../../app/nav-link";

const NONE = "无";
const MASK = "••••••";
const START_HINT = "按容器原来的配置启动。";

// 容器详情 (#206): 页头 (名字, 镜像, 状态, 进入终端与启停), 下面分页: 概览, 端口, 挂载, 环境变量, 日志 (大的跟随视图), Compose 文件
// 启动 / 停止 / 重启都先确认; 安卓同名 (ui/docker/DockerDetail.kt)
export function DockerDetail({ dk, c, workdir, live, execHref, onChanged }: { dk: DkApi; c: DkContainer; workdir?: string; live: boolean; execHref: string; onChanged: () => void }) {
  const [info, setInfo] = useState<DkInspect | null>(null);
  const [ask, setAsk] = useState<DkAction | null>(null);
  useEffect(() => {
    let dead = false;
    setInfo(null);
    if (live)
      dk.inspect(c.id).then(
        (i) => !dead && setInfo(i),
        () => undefined,
      );
    return () => {
      dead = true;
    };
  }, [dk, c.id, c.state, live]);
  const up = c.state === RUNNING;
  const tabs: KitTab[] = [
    { id: "info", title: "概览", content: <Overview c={c} info={info} /> },
    { id: "ports", title: "端口", badge: c.ports.length || undefined, content: <Ports c={c} /> },
    { id: "mounts", title: "挂载", badge: c.mounts.length || undefined, content: <Mounts c={c} /> },
    { id: "env", title: "环境变量", badge: info?.env.length || undefined, content: <Env env={info?.env} /> },
    { id: "logs", title: "日志", content: live ? <DockerLogs key={c.id} dk={dk} c={c} /> : <KitQuiet>连上后显示日志</KitQuiet> },
    ...(c.project ? [{ id: "compose", title: "Compose", content: <ComposeView dk={dk} project={c.project} workdir={workdir ?? c.workdir} /> }] : []),
  ];
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
        <div className="min-w-0 flex-1">
          <h3 className="flex items-center gap-2 text-lg font-semibold">
            <span className="truncate">{c.service ?? c.name}</span>
            <Badge variant="outline" dot={KIT_BADGE[stateTone(c.state)]}>
              {stateText(c.state)}
            </Badge>
          </h3>
          <p className="truncate font-mono text-xs text-muted-foreground">
            {c.name} · {c.image}
          </p>
        </div>
        <KitActions>
          {live && up ? (
            <Button size="sm" asChild>
              <NavLink href={execHref}>
                <SquareTerminal />
                进入终端
              </NavLink>
            </Button>
          ) : (
            <Button size="sm" disabled>
              <SquareTerminal />
              进入终端
            </Button>
          )}
          {up ? (
            <>
              <Button size="sm" variant="outline" disabled={!live} onClick={() => setAsk("restart")}>
                <RotateCw />
                {ACTION_TEXT.restart}
              </Button>
              <Button size="sm" variant="outline" disabled={!live} onClick={() => setAsk("stop")}>
                <Square />
                {ACTION_TEXT.stop}
              </Button>
            </>
          ) : (
            <Button size="sm" variant="outline" disabled={!live} onClick={() => setAsk("start")}>
              <Play />
              {ACTION_TEXT.start}
            </Button>
          )}
        </KitActions>
      </div>
      <KitTabs items={tabs} />
      <KitConfirm
        open={!!ask}
        onOpenChange={(v) => !v && setAsk(null)}
        title={`${ask ? ACTION_TEXT[ask] : ""} ${c.name}?`}
        description={ask === "start" ? START_HINT : STOP_HINT}
        action={ask ? ACTION_TEXT[ask] : ""}
        danger={ask !== "start"}
        onConfirm={async () => {
          if (!ask) return;
          try {
            await dk.action(c.id, ask);
            kitToast.success(`${c.name} 已${ACTION_TEXT[ask]}`);
          } finally {
            onChanged();
          }
          setAsk(null);
        }}
      />
    </div>
  );
}

// 一条事实: 名称一行, 值在次行 (等宽, 长的折行不截)
function Fact({ label, children }: { label: string; children: ReactNode }) {
  return <KitRow size="sm" title={label} sub={<span className="font-mono break-all whitespace-normal text-sem-text">{children}</span>} lines={3} />;
}

function Overview({ c, info }: { c: DkContainer; info: DkInspect | null }) {
  return (
    <KitRowGroup empty={false}>
      <Fact label="状态">{c.status || stateText(c.state)}</Fact>
      <Fact label="镜像">{c.image}</Fact>
      <Fact label="容器 ID">{c.id.slice(0, 12)}</Fact>
      {c.cmd && <Fact label="命令">{c.cmd}</Fact>}
      {info?.started && <Fact label="启动于">{new Date(info.started).toLocaleString()}</Fact>}
      {info?.restart && <Fact label="重启策略">{info.restart}</Fact>}
      {info?.health && <Fact label="健康检查">{info.health}</Fact>}
      {!!info?.networks.length && <Fact label="网络">{info.networks.map((n) => (n.ip ? `${n.name} (${n.ip})` : n.name)).join(", ")}</Fact>}
      {c.project && <Fact label="Compose">{c.service ? `${c.project} / ${c.service}` : c.project}</Fact>}
    </KitRowGroup>
  );
}

function Ports({ c }: { c: DkContainer }) {
  if (!c.ports.length) return <KitQuiet>没有端口</KitQuiet>;
  return (
    <KitTable cols={["主机端口", "容器端口", "绑定地址", "写法"]} rows={c.ports.map((p) => [p.pub ?? NONE, `${p.priv}/${p.type}`, p.ip ?? NONE, <span className="font-mono">{portText(p)}</span>])} />
  );
}

function Mounts({ c }: { c: DkContainer }) {
  if (!c.mounts.length) return <KitQuiet>没有挂载</KitQuiet>;
  return (
    <KitTable
      cols={["类型", "主机路径 / 卷", "容器内路径", "读写"]}
      rows={c.mounts.map((m) => [m.type, <span className="font-mono break-all">{m.src || NONE}</span>, <span className="font-mono break-all">{m.dst}</span>, m.rw ? "读写" : "只读"])}
    />
  );
}

// 值默认遮住 (常有密钥), 打开开关才显示
function Env({ env }: { env?: string[] }) {
  const [show, setShow] = useState(false);
  if (!env) return <KitLoading />;
  if (!env.length) return <KitQuiet>没有环境变量</KitQuiet>;
  const pairs = env.map((e) => {
    const i = e.indexOf("=");
    return i < 0 ? [e, ""] : [e.slice(0, i), e.slice(i + 1)];
  });
  return (
    <div className="flex flex-col gap-2">
      <label className="flex items-center gap-2 self-end text-xs text-muted-foreground">
        <Switch size="sm" checked={show} onCheckedChange={setShow} />
        显示值
      </label>
      <KitTable cols={["变量", "值"]} rows={pairs.map(([k, v]) => [<span className="font-mono">{k}</span>, <span className="font-mono break-all">{show ? v : MASK}</span>])} />
    </div>
  );
}
