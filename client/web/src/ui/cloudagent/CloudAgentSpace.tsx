import type { CloudAgent, CloudAgentGateway, CloudAgentStreamEvent, CloudAgentWatch, CloudAgentWorkspace, CloudQuotaReport, SpaceWithState } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hx/ui/ui/select";
import { Bot, Plus, RefreshCw, Settings2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useLayout, useVisible } from "../../app/hooks";
import { ApiError } from "../../core/auth";
import * as ca from "../../core/cloud-agent";
import { spaceIcon } from "../../core/spaces";
import { EmptyState, PageHeader, TwoPane } from "../kit/Panes";
import { NavIcon } from "../shell/NavIcon";
import { AgentList, Watches } from "./AgentList";
import { CA_HIDDEN_STATUS, CA_QUOTA_POLL_MS, CA_WATCH_POLL_MS, STORAGE_CA_GATEWAY, TXT_CA_ADD, TXT_CA_EMPTY, TXT_CA_MANAGE, TXT_CA_PICK } from "./constants";
import { Conversation } from "./Conversation";
import { Gateways } from "./Gateways";
import { Quota } from "./Quota";
import { useCloudStream } from "./stream";
import { err } from "./util";

// 云 Agent 网关插件空间整页 (#187, 组件类型 cloud_agent): 左栏接入, 额度, 在盯的回复, 分组与 Agent; 右栏对话。对照安卓 ui/cloudagent
export function CloudAgentSpace({ space, back }: { space: SpaceWithState; back?: () => void }) {
  const layout = useLayout();
  const visible = useVisible();
  const [gws, setGws] = useState<CloudAgentGateway[] | null>(null);
  const [off, setOff] = useState(false);
  const [gw, setGw] = useState(() => localStorage.getItem(STORAGE_CA_GATEWAY) ?? "");
  const [ws, setWs] = useState<CloudAgentWorkspace | null>(null);
  const [quota, setQuota] = useState<CloudQuotaReport | null | undefined>(undefined);
  const [watches, setWatches] = useState<CloudAgentWatch[]>([]);
  const [agent, setAgent] = useState<CloudAgent | null>(null);
  const [manage, setManage] = useState<"" | "list" | "add">("");
  const [evt, setEvt] = useState<CloudAgentStreamEvent | null>(null);

  const loadGws = () =>
    void ca.caGateways().then(
      (l) => {
        setGws(l);
        if (!l.some((g) => g.id === gw)) pick(l[0]?.id ?? "");
      },
      (e) => (e instanceof ApiError && CA_HIDDEN_STATUS.includes(e.status) ? setOff(true) : (setGws([]), err(e))),
    );
  const pick = (id: string) => {
    setGw(id);
    setAgent(null);
    localStorage.setItem(STORAGE_CA_GATEWAY, id);
  };
  const loadWs = () => {
    if (!gw) return;
    void ca.caWorkspace(gw).then((w) => {
      setWs(w);
      setAgent((a) => (a ? (w.agents.find((x) => x.id === a.id) ?? null) : a));
    }, (e) => (setWs({ groups: [], agents: [], accounts: [] }), err(e)));
  };
  const loadQuota = () => void (gw ? ca.caQuota(gw).then(setQuota, () => setQuota(null)) : setQuota(undefined));
  const loadWatches = () => void ca.caWatches().then(setWatches, () => setWatches([]));

  const stream = useCloudStream(gw, (e) => {
    setEvt(e);
    if (e.type === "message") loadWs();
  });

  useEffect(loadGws, []);
  useEffect(() => {
    setWs(null);
    setQuota(undefined);
    loadWs();
    loadQuota();
  }, [gw]);
  useEffect(() => {
    if (!visible || !gw) return;
    loadWatches();
    const a = setInterval(loadQuota, CA_QUOTA_POLL_MS);
    const b = setInterval(() => (loadWatches(), loadWs()), CA_WATCH_POLL_MS);
    return () => (clearInterval(a), clearInterval(b));
  }, [visible, gw]);

  const current = gws?.find((g) => g.id === gw);
  const title = (
    <span className="flex items-center gap-2">
      <NavIcon icon={spaceIcon(space)} fallback={Bot} />
      {space.title}
    </span>
  );
  if (off) return <EmptyState>云 Agent 网关插件还没启用, 在 "我的 · 插件" 里启用后再来。</EmptyState>;

  const actions = (
    <>
      <Button size="icon-sm" variant="ghost" aria-label="刷新" onClick={() => (loadGws(), loadWs(), loadQuota(), loadWatches())}>
        <RefreshCw />
      </Button>
      <Button size="sm" variant="ghost" onClick={() => setManage("list")}>
        <Settings2 />
        {TXT_CA_MANAGE}
      </Button>
    </>
  );

  const side = (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-3">
      {gws && gws.length > 1 && (
        <Select value={gw} onValueChange={pick}>
          <SelectTrigger size="sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {gws.map((g) => (
              <SelectItem key={g.id} value={g.id}>
                {g.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      <section className="flex flex-col gap-2">
        <h3 className="text-xs font-medium text-muted-foreground">额度</h3>
        <Quota report={quota} />
      </section>
      <Watches list={watches} onDrop={(id) => void ca.caDropWatch(id).then(loadWatches, err)} />
      <section className="flex flex-col gap-2">
        <h3 className="text-xs font-medium text-muted-foreground">Agent</h3>
        {ws ? <AgentList ws={ws} picked={agent?.id} onPick={setAgent} /> : <p className="text-xs text-muted-foreground">加载中</p>}
      </section>
    </div>
  );

  const body =
    gws === null ? (
      <EmptyState>加载中</EmptyState>
    ) : gws.length === 0 ? (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-sm text-muted-foreground">
        {TXT_CA_EMPTY}
        <Button size="sm" onClick={() => setManage("add")}>
          <Plus />
          {TXT_CA_ADD}
        </Button>
      </div>
    ) : (
      <TwoPane
        layout={layout}
        showDetail={Boolean(agent)}
        list={side}
        detail={
          agent && current ? (
            <Conversation
              gateway={current}
              agent={agent}
              stream={stream}
              evt={evt}
              back={layout === "narrow" ? () => setAgent(null) : undefined}
              onNotify={(enabled) => setGws((l) => l?.map((g) => (g.id === current.id ? { ...g, notify: { ...g.notify, enabled } } : g)) ?? l)}
            />
          ) : (
            <EmptyState>{TXT_CA_PICK}</EmptyState>
          )
        }
      />
    );

  return (
    <div className="flex h-full min-h-0 w-full min-w-0 flex-1 flex-col">
      {!(layout === "narrow" && agent) && <PageHeader back={back} title={title} sub={current?.base} actions={actions} />}
      <div className="flex min-h-0 flex-1">{body}</div>
      {manage && <Gateways adding={manage === "add"} onClose={() => setManage("")} onChanged={loadGws} />}
    </div>
  );
}

export const wholeCloudAgent = (s: SpaceWithState) => s.panels.flatMap((p) => p.items).some((it) => it.type === "cloud_agent");
