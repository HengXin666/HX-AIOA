import { CLOUD_AGENT_PLUGIN, type CloudAccount, type CloudAccountList, type CloudAgentGateway, type CloudAgentGroup, type CloudRun, type SpaceWithState } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { ConfirmDialog } from "@hx/ui/ui/confirm-dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hx/ui/ui/select";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@hx/ui/ui/sheet";
import { Bot, Plus, RefreshCw, Settings2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { caEvents } from "./liveSync";
import { useLayout, useVisible } from "../../app/hooks";
import { ApiError } from "../../core/auth";
import * as ca from "../../core/cloud-agent";
import { onNavPath } from "../../core/nav";
import { spaceIcon } from "../../core/spaces";
import { EmptyState, PageHeader, TwoPane } from "../kit/Panes";
import { NavIcon } from "../shell/NavIcon";
import { AccountInfo } from "./AccountInfo";
import { type AccountActions, AccountList, type Live, RunList, sidebarOrder } from "./AccountList";
import { CA_HIDDEN_STATUS, CA_RUNS_POLL_MS, STORAGE_CA_ACCOUNT, STORAGE_CA_GATEWAY, TXT_CA_ADD, TXT_CA_EMPTY, TXT_CA_MANAGE, TXT_CA_PICK } from "./constants";
import { Conversation } from "./Conversation";
import { useGated } from "./gate";
import { Gateways } from "./Gateways";
import { useQuotaQueue } from "./quotaQueue";
import { useCloudStream } from "./stream";
import { TextDialog } from "./TextDialog";
import { toast } from "sonner";
import { err } from "./util";

type Ask = { kind: "rename"; account: CloudAccount } | { kind: "group"; group?: CloudAgentGroup } | { kind: "drop"; group: CloudAgentGroup };
const ASIDE_WIDTH = 300;

// 云 Agent 插件空间整页 (#187, 组件类型 cloud_agent), 对齐云端的三栏: 左栏账号 (分组, 邮箱, 剩余额度, 进行中),
// 中间是账号的聊天 / 项目对话, 右栏是这个账号的额度与出口 IP。名称与分组写回云端, 本地不存
// 同一账号多久最多请云端盯一次, 一次最多几个
const WATCH_EVERY_MS = 120_000;
const WATCH_BATCH = 6;
const RUNS_GAP_MS = 3_000;

export function CloudAgentSpace({ space, back }: { space: SpaceWithState; back?: () => void }) {
  const layout = useLayout();
  const visible = useVisible();
  const [gws, setGws] = useState<CloudAgentGateway[] | null>(null);
  const [off, setOff] = useState(false);
  const [gw, setGw] = useState(() => localStorage.getItem(STORAGE_CA_GATEWAY) ?? "");
  const [list, setList] = useState<CloudAccountList | null>(null);
  const [runs, setRuns] = useState<CloudRun[]>([]);
  const [picked, setPicked] = useState(() => localStorage.getItem(STORAGE_CA_ACCOUNT) ?? "");
  const [session, setSession] = useState("");
  // 事件逐条派发给对话页 (不当状态值传, 同一刻到的几条不会互相覆盖)
  const events = useMemo(caEvents, []);
  const [manage, setManage] = useState<"" | "list" | "add">("");
  const [info, setInfo] = useState(false);
  const [proxyRev, setProxyRev] = useState(0);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [live, setLive] = useState<Record<string, Live>>({});
  const prevRuns = useRef<CloudRun[]>([]);
  const liveSig = useRef("");
  const account = list?.accounts.find((a) => a.id === picked) ?? null;
  // 账号列表先出; 额度按侧栏顺序逐个补, 缓存 15 分钟
  const { quotas, refresh: loadQuota } = useQuotaQueue(gw, list ? sidebarOrder(list) : [], picked, visible);

  const pickGw = (id: string) => {
    setGw(id);
    localStorage.setItem(STORAGE_CA_GATEWAY, id);
  };
  const pick = (id: string, projectId = "") => {
    setPicked(id);
    setSession(projectId);
    localStorage.setItem(STORAGE_CA_ACCOUNT, id);
  };
  const loadGws = () =>
    void ca.caGateways().then(
      (l) => {
        setGws(l);
        if (!l.some((g) => g.id === gw)) pickGw(l[0]?.id ?? "");
      },
      (e) => (e instanceof ApiError && CA_HIDDEN_STATUS.includes(e.status) ? setOff(true) : (setGws([]), err(e))),
    );
  const loadList = () => void (gw && ca.caAccounts(gw).then(setList, (e) => (setList({ groups: [], accounts: [] }), err(e))));
  // 一阵 message 事件只重取一两次进行中
  const runsNow = useGated(() => (gw ? ca.caRuns(gw).then(setRuns, () => undefined) : Promise.resolve()), RUNS_GAP_MS, gw);
  const loadRuns = () => void runsNow();

  // 直连事件流: 快照里每个账号的 "正在工作中" 与当前会话实时更新侧栏; 一条消息落定就重取进行中
  const stream = useCloudStream(gw, (e) => {
    // 单个账号的忙闲 (上游 activity / status): 侧栏与对话都跟着变
    if (e.type === "busy") {
      setLive((m) => {
        const was = m[e.accountId];
        if (was && was.busy === e.busy && was.text === e.text) return m;
        return { ...m, [e.accountId]: { ...was, busy: e.busy, text: e.text, ...(e.projectId ? { sessionId: e.projectId } : {}) } };
      });
      events.emit(e);
      return;
    }
    if (e.type === "activity") {
      const byBot = new Map((list?.accounts ?? []).filter((a) => a.botId).map((a) => [a.botId!, a.id]));
      const next = Object.fromEntries(
        e.items.map((it) => [
          it.accountId || byBot.get(it.agentId) || it.agentId,
          {
            busy: it.busy,
            text: it.text,
            sessionTitle: it.sessionTitle,
            sessionId: it.sessionId,
          },
        ]),
      );
      // 快照很频繁, 动态没变就不重画侧栏
      const sig = JSON.stringify(next);
      if (sig !== liveSig.current) {
        liveSig.current = sig;
        setLive(next);
      }
      return;
    }
    // 一条回复落定 (Agent 的 message 或逐字最后一帧): 上游常不再补 "空闲", 这里收起该账号的忙, 不然一直显示工作中
    const done = (e.type === "message" && e.role !== "user") || (e.type === "delta" && e.done);
    const owner = done ? e.accountId || list?.accounts.find((a) => a.botId && a.botId === e.agentId)?.id : undefined;
    if (owner) setLive((m) => (m[owner]?.busy ? { ...m, [owner]: { ...m[owner]!, busy: false, text: undefined } } : m));
    events.emit(e);
    if (e.type === "message") loadRuns();
  });

  // 在忙但没有具体动态的账号: 请云端盯它正在工作的会话, 侧栏就能显示 "思考 / 调用工具" 这类实时动态, 而不是只有 "正在工作"
  const watched = useRef(new Map<string, number>());
  useEffect(() => {
    if (!gw || !visible) return;
    const now = Date.now();
    const idle = Object.entries(live).filter(([id, l]) => l.busy && !l.text && now - (watched.current.get(id) ?? 0) > WATCH_EVERY_MS);
    for (const [id, l] of idle.slice(0, WATCH_BATCH)) {
      watched.current.set(id, now);
      void ca.caWatch(gw, id, l.sessionId).catch(() => undefined);
    }
  }, [live, gw, visible]);

  // 某个账号的回复落定 (回调写回) 就刷新它的额度, 侧栏里的剩余跟着变
  useEffect(() => {
    const before = new Map(prevRuns.current.map((r) => [r.messageId, r.status]));
    prevRuns.current = runs;
    const done = new Set(runs.filter((r) => r.accountId && before.get(r.messageId) === "running" && r.status !== "running").map((r) => r.accountId!));
    for (const id of done) loadQuota(id);
  }, [runs]);

  useEffect(loadGws, []);
  // 跳转目标 (core/nav.ts): 提醒点开 #/plugins/hengxin666.cloud-agent/<接入>/<账号>/<会话>, 直达那个会话
  useEffect(
    () =>
      onNavPath(CLOUD_AGENT_PLUGIN, ([g, acc, proj]) => {
        if (g) pickGw(g);
        if (acc) pick(acc, proj ?? "");
      }),
    [],
  );
  useEffect(() => {
    setList(null);
    setRuns([]);
    setLive({});
    liveSig.current = "";
    prevRuns.current = [];
    loadList();
    loadRuns();
  }, [gw]);
  useEffect(() => {
    if (!visible || !gw) return;
    const a = setInterval(loadRuns, CA_RUNS_POLL_MS);
    return () => clearInterval(a);
  }, [visible, gw]);

  const write = async (p: Promise<unknown>) => {
    try {
      await p;
      loadList();
    } catch (e) {
      err(e);
      throw e;
    }
  };
  // 改名先在列表里生效 (云端读回可能慢一拍), 失败再按云端重取
  const rename = async (a: CloudAccount, name: string) => {
    const set = (n: string) => setList((l) => l && { ...l, accounts: l.accounts.map((x) => (x.id === a.id ? { ...x, name: n } : x)) });
    set(name);
    try {
      await ca.caPatchAccount(gw, a.id, { name });
    } catch (e) {
      set(a.name);
      err(e);
      throw e;
    }
  };
  const rotateIp = async (a: CloudAccount) => {
    const t = toast.loading(`${a.name || a.email}: 探测可用节点中`);
    try {
      const r = await ca.caRotateProxy(gw, a.id);
      toast.success(`已换到 ${r.proxy.mode === "direct" ? "直连" : `${r.proxy.host ?? ""}${r.proxy.port ? `:${r.proxy.port}` : ""}`}${r.removed ? `, 清掉 ${r.removed} 个失效节点` : ""}`, { id: t });
      setProxyRev((n) => n + 1);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e), { id: t });
    }
  };
  const act: AccountActions = {
    open: (a) => pick(a.id),
    refreshQuota: (a) => (loadQuota(a.id), toast.success(`正在刷新 ${a.name || a.email} 的额度`)),
    rotateIp: (a) => void rotateIp(a),
    collapse: (g, collapsed) => void ca.caCollapseGroup(gw, g.id, collapsed).catch(() => undefined),
    rename: (a) => setAsk({ kind: "rename", account: a }),
    move: (a, groupId) => void write(ca.caPatchAccount(gw, a.id, { groupId })).catch(() => undefined),
    pin: (a, pinned) => void write(ca.caPatchAccount(gw, a.id, { pinned })).catch(() => undefined),
    addGroup: () => setAsk({ kind: "group" }),
    renameGroup: (g) => setAsk({ kind: "group", group: g }),
    dropGroup: (g) => setAsk({ kind: "drop", group: g }),
  };
  const openRun = (r: CloudRun) => r.accountId && pick(r.accountId, r.projectId ?? "");

  const current = gws?.find((g) => g.id === gw);
  if (off) return <EmptyState>云 Agent 网关插件还没启用, 在 "我的 · 插件" 里启用后再来。</EmptyState>;
  const title = (
    <span className="flex items-center gap-2">
      <NavIcon icon={spaceIcon(space)} fallback={Bot} />
      {space.title}
    </span>
  );
  const actions = (
    <>
      <Button size="icon-sm" variant="ghost" aria-label="刷新" onClick={() => (loadGws(), loadList(), loadRuns(), account && loadQuota(account.id))}>
        <RefreshCw />
      </Button>
      <Button size="sm" variant="ghost" onClick={() => setManage("list")}>
        <Settings2 />
        {TXT_CA_MANAGE}
      </Button>
    </>
  );
  const side = (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto bg-muted/20 p-3">
      {gws && gws.length > 1 && (
        <Select value={gw} onValueChange={pickGw}>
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
      {list && <RunList runs={runs} list={list} onOpen={openRun} />}
      {list ? <AccountList gateway={gw} list={list} quotas={quotas} runs={runs} live={live} picked={picked} act={act} /> : <p className="text-xs text-muted-foreground">加载中</p>}
    </div>
  );
  const infoPane = account && (
    <AccountInfo
      gateway={gw}
      account={account}
      quota={quotas[account.id]}
      onRefreshQuota={() => loadQuota(account.id)}
      proxyRev={proxyRev}
      onRotate={() => rotateIp(account)}
      runs={runs}
      onOpenRun={openRun}
    />
  );
  const wide = layout === "wide";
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
        showDetail={Boolean(account)}
        list={side}
        aside={
          wide && infoPane ? (
            <aside style={{ width: ASIDE_WIDTH }} className="flex shrink-0 flex-col border-l border-border">
              {infoPane}
            </aside>
          ) : undefined
        }
        detail={
          account ? (
            <Conversation
              key={`${gw}|${account.id}`}
              gateway={gw}
              account={account}
              quota={quotas[account.id]}
              runs={runs}
              live={live[account.id]}
              events={events}
              stream={stream}
              session={session}
              onSession={setSession}
              back={layout === "narrow" ? () => pick("") : undefined}
              onInfo={wide ? undefined : () => setInfo(true)}
              onSent={loadRuns}
              onSettled={() => (loadRuns(), loadQuota(account.id))}
              onRotate={() => rotateIp(account)}
            />
          ) : (
            <EmptyState>{TXT_CA_PICK}</EmptyState>
          )
        }
      />
    );

  return (
    <div className="flex h-full min-h-0 w-full min-w-0 flex-1 flex-col">
      {!(layout === "narrow" && account) && <PageHeader back={back} title={title} sub={current?.base} actions={actions} />}
      <div className="flex min-h-0 flex-1">{body}</div>
      {manage && <Gateways adding={manage === "add"} onClose={() => setManage("")} onChanged={loadGws} />}
      {!wide && (
        <Sheet open={info && Boolean(account)} onOpenChange={setInfo}>
          <SheetContent side="right" className="w-[min(22rem,90vw)] p-0">
            <SheetHeader className="px-4 pt-4">
              <SheetTitle>账号信息</SheetTitle>
            </SheetHeader>
            {infoPane}
          </SheetContent>
        </Sheet>
      )}
      {ask?.kind === "rename" && <TextDialog title="账号改名" initial={ask.account.name} onSubmit={(v) => rename(ask.account, v)} onClose={() => setAsk(null)} />}
      {ask?.kind === "group" && (
        <TextDialog
          title={ask.group ? "分组改名" : "新建分组"}
          initial={ask.group?.name}
          onSubmit={(v) => write(ask.group ? ca.caRenameGroup(gw, ask.group.id, v) : ca.caAddGroup(gw, v))}
          onClose={() => setAsk(null)}
        />
      )}
      {ask?.kind === "drop" && (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setAsk(null)}
          title={`删除分组 ${ask.group.name}?`}
          description="只删空分组, 云端同步生效。"
          confirmLabel="删除"
          tone="destructive"
          onConfirm={() => write(ca.caDropGroup(gw, ask.group.id)).then(() => setAsk(null))}
        />
      )}
    </div>
  );
}

export const wholeCloudAgent = (s: SpaceWithState) => s.panels.flatMap((p) => p.items).some((it) => it.type === "cloud_agent");
