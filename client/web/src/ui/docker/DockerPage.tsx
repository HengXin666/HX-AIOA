import type { DkContainer } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hx/ui/ui/select";
import { Spin } from "@hx/ui/ui/spin";
import { Container, MousePointerClick, RefreshCw, Server, ShieldCheck, Unplug } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { link, nav, useLoc } from "../../app/router";
import { RUNNING } from "../../term/docker";
import { TXT_NO_HOST } from "../../term/constants";
import { KitNotice, KitQuiet } from "../kit";
import { PageHeader, TwoPane } from "../kit/Panes";
import { TicketDialog } from "../term/TicketDialog";
import { TipButton } from "../term/TipButton";
import { DockerDetail } from "./DockerDetail";
import { DockerList } from "./DockerList";
import { useDkList } from "./hooks";
import { useDkSource, type DkHost, type DkView } from "./source";

const STORAGE_HOST = "aioa.docker.host";
const LIST_WIDTH = 380;
const WHAT = "Docker";

// Docker 页 (#206): 资源 → Docker, 地址 #/res/docker/<主机>/<容器>; 电脑宽度左列表右详情, 窄屏列表点进去推入详情 (返回回列表)
// 连接是一个 kind = "dk" 的会话, 门槛与终端相同 (主账号密码换票据, 与终端页共用); 安卓同名 (ui/docker/DockerPage.kt)
export default function DockerPage({ narrow = false }: { narrow?: boolean }) {
  const loc = useLoc();
  const src = useDkSource();
  const hosts = src.useHosts();
  const saved = localStorage.getItem(STORAGE_HOST) ?? "";
  const subject = loc.path[1] || (hosts.some((h) => h.subject === saved) ? saved : (hosts[0]?.subject ?? ""));
  useEffect(() => void (subject && localStorage.setItem(STORAGE_HOST, subject)), [subject]);
  const view = src.useConn(subject);
  const list = useDkList(view);
  const [asking, setAsking] = useState(false);
  const host = hosts.find((h) => h.subject === subject);
  const cid = loc.path[2];
  const containers = list.data?.available ? list.data.containers : [];
  const cur = cid ? containers.find((c) => c.id === cid) : undefined;
  const running = containers.filter((c) => c.state === RUNNING).length;
  const connect = () => void (src.open(subject) || setAsking(true));
  const hrefOf = (c: DkContainer) => link("res", "docker", subject, c.id);

  const picker = (
    <Select value={subject} onValueChange={(s) => nav("res", "docker", s)}>
      <SelectTrigger size="sm" className="w-full" aria-label="主机">
        <Server />
        <SelectValue placeholder="选主机" />
      </SelectTrigger>
      <SelectContent>
        {hosts.map((h) => (
          <SelectItem key={h.subject} value={h.subject}>
            {h.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
  const listPane = (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader
        title="Docker"
        sub={list.data?.available ? `${running} / ${containers.length} 运行中` : host?.name}
        actions={
          <TipButton tip="刷新" disabled={!list.live || list.busy} onClick={() => void list.load()}>
            <RefreshCw className={list.busy ? "animate-spin" : ""} />
          </TipButton>
        }
      />
      {hosts.length > 0 && <div className="border-b px-3 py-2">{picker}</div>}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-2">
        <Body host={host} hasHosts={hosts.length > 0} view={view} list={list} onConnect={connect}>
          <DockerList list={containers} selected={cur?.id} hrefOf={hrefOf} />
        </Body>
      </div>
    </div>
  );
  const detail = cur ? (
    <DockerDetail dk={view!.dk} c={cur} live={list.live} onExec={() => nav("res", "term", subject, "exec", cur.name)} onChanged={() => void list.load()} />
  ) : (
    <KitQuiet icon={cid && list.data ? <Container /> : <MousePointerClick />}>{cid && list.data ? "这个容器已经不在了" : "在左边选一个容器看详情"}</KitQuiet>
  );
  const detailPane = (
    <div className="flex h-full min-h-0 flex-col">
      {narrow && <PageHeader title={cur?.service ?? cur?.name ?? WHAT} sub={host?.name} back={() => nav("res", "docker", subject)} />}
      <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
        <div className="mx-auto flex w-full max-w-5xl min-w-0 flex-col p-4">{detail}</div>
      </div>
    </div>
  );
  return (
    <>
      <TwoPane layout={narrow ? "narrow" : "wide"} list={listPane} detail={detailPane} showDetail={!!cid} listWidth={LIST_WIDTH} />
      <TicketDialog what={` ${WHAT}`} host={asking && host ? host : null} onClose={() => setAsking(false)} onOk={() => (setAsking(false), src.open(subject))} />
    </>
  );
}

// 列表区的各种状态: 没有主机, 探针太旧, 还没连, 连接结束, 连接中, 出错, 没有 Docker, 没有容器
function Body({
  host,
  hasHosts,
  view,
  list,
  onConnect,
  children,
}: {
  host?: DkHost;
  hasHosts: boolean;
  view: DkView | null;
  list: ReturnType<typeof useDkList>;
  onConnect: () => void;
  children: ReactNode;
}) {
  if (!hasHosts) return <KitQuiet icon={<Server />}>{TXT_NO_HOST}</KitQuiet>;
  if (!host) return <KitQuiet icon={<Server />}>这台主机不在线或没有开启终端</KitQuiet>;
  if (host.old)
    return (
      <KitNotice
        tone="warning"
        title="探针版本太旧"
        action={
          <Button size="sm" variant="outline" asChild>
            <a href={link("res", "hosts", host.subject)}>去主机页更新</a>
          </Button>
        }
      >
        {host.name} 的探针还不支持独立的 Docker 页, 更新探针后再来。
      </KitNotice>
    );
  const connectBtn = (label: string) => (
    <Button size="sm" onClick={onConnect}>
      <ShieldCheck />
      {label}
    </Button>
  );
  if (!view)
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3">
        <KitQuiet icon={<ShieldCheck />}>输入主账号密码后连接 {host.name} 的 Docker (与终端同一道门)</KitQuiet>
        {connectBtn("连接")}
      </div>
    );
  if (view.status === "closed")
    return (
      <KitNotice tone="danger" title="连接已结束" action={connectBtn("重新连接")}>
        {view.reason || "会话已结束"}
      </KitNotice>
    );
  if (!list.live)
    return (
      <div className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
        {view.status === "reconnecting" ? <Unplug className="size-4" /> : <Spin />}
        {view.status === "reconnecting" ? "重连中" : "连接中"}
      </div>
    );
  if (list.err && !list.data)
    return (
      <KitNotice tone="danger" title="读取失败">
        {list.err}
      </KitNotice>
    );
  if (!list.data) return <Spin />;
  if (!list.data.available) return <KitQuiet icon={<Container />}>{list.data.err ?? "这台主机没有 Docker"}</KitQuiet>;
  if (!list.data.containers.length) return <KitQuiet icon={<Container />}>没有容器</KitQuiet>;
  return <>{children}</>;
}
