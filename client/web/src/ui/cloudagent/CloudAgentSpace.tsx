import { CLOUD_AGENT_PLUGIN, CLOUD_AGENT_RAW_SEGMENT, acctHolder, navHref, runsMerge, type AvatarHolder, type CloudAccount, type CloudAccountList, type CloudRegistryGateway, type CloudAgentGroup, type CloudRun, type SpaceWithState } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hx/ui/ui/select";
import { Plus, RefreshCw, Settings2 } from "lucide-react";
import { AgentIcon } from "../kit";
import { useEffect, useMemo, useRef, useState } from "react";
import { caEvents } from "./liveSync";
import { useLayout, useVisible } from "../../app/hooks";
import { ApiError } from "../../core/auth";
import * as ca from "../../core/cloud-agent";
import { onNavPath } from "../../core/nav";
import { spaceIcon } from "../../core/spaces";
import { PageHeader, TwoPane } from "../kit/Panes";
import { NavIcon } from "../shell/NavIcon";
import { AccountInfo } from "./AccountInfo";
import { AvatarPickDialog } from "../people/AvatarPickDialog";
import { type AccountActions, AccountList, type Live, newGroupParent, RunList, sidebarOrder } from "./AccountList";
import { KitNameDialog, KitOverlay } from "../kit";
import { CA_HIDDEN_STATUS, CA_LABEL_MAX, CA_RUNS_POLL_MS, STORAGE_CA_ACCOUNT, STORAGE_CA_GATEWAY, TXT_CA_ADD, TXT_CA_EMPTY, TXT_CA_MANAGE, TXT_CA_NEW_GROUP, TXT_CA_PICK } from "./constants";
import { Conversation } from "./Conversation";
import { refusedAccounts, useDispatchFails } from "./DispatchFails";
import { LocalAgentsSection, useLocalAgents } from "./LocalAgents";
import { DispatchFailsShared, SpaceActions } from "../space/SpaceActions";
import { useGated } from "./gate";
import { Gateways } from "./Gateways";
import { caRegistry } from "../../core/ca-registry";
import { caLocalRuns, caRunEvent, caRunsHandOff, onLocalRuns } from "../../core/ca-runs";
import { useQuotaQueue } from "./quotaQueue";
import { invalidateQuota } from "./quotaBus";
import { useCloudStream } from "./stream";
import { kitToast } from "../kit/feedback";
import { err } from "./util";
import { CaBoundary, friendly, msgOf } from "./errors";
import { KitError, KitLoading, KitQuiet, KitConfirm } from "../kit";

type Ask = { kind: "group"; account?: CloudAccount; parent?: CloudAgentGroup } | { kind: "drop"; group: CloudAgentGroup };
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
  const [gws, setGws] = useState<CloudRegistryGateway[] | null>(null);
  const [off, setOff] = useState(false);
  const [gw, setGw] = useState(() => localStorage.getItem(STORAGE_CA_GATEWAY) ?? "");
  const [list, setList] = useState<CloudAccountList | null>(null);
  // 取不到时的原因 (p12): 网关列表 / 账号列表失败不再当成 "还没有" 或一直转圈, 画出错块带重试
  const [gwFail, setGwFail] = useState("");
  const [listFail, setListFail] = useState("");
  const [runs, setRuns] = useState<CloudRun[]>([]);
  const [picked, setPicked] = useState(() => localStorage.getItem(STORAGE_CA_ACCOUNT) ?? "");
  const [session, setSession] = useState("");
  // 事件逐条派发给对话页 (不当状态值传, 同一刻到的几条不会互相覆盖)
  const events = useMemo(caEvents, []);
  const [manage, setManage] = useState<"" | "list" | "add">("");
  const [info, setInfo] = useState(false);
  // 原始记录抽屉 (#2120 三): 状态进地址第 4 段, 可分享, 刷新不丢; 只换地址不触发路由
  const [raw, setRaw] = useState(false);
  const openRaw = (on: boolean) => {
    setRaw(on);
    if (!account || !session) return;
    const href = navHref({ to: "plugin", plugin: CLOUD_AGENT_PLUGIN, path: [gw, account.id, session, ...(on ? [CLOUD_AGENT_RAW_SEGMENT] : [])] });
    if (href) history.replaceState(history.state, "", href);
  };
  const fails = useDispatchFails();
  const locals = useLocalAgents();
  const [proxyRev, setProxyRev] = useState(0);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  // 换头像窗口开着的账号 (#2123): acct:<网关>/<账号>
  const [facing, setFacing] = useState<AvatarHolder | null>(null);
  const [live, setLive] = useState<Record<string, Live>>({});
  const prevRuns = useRef<CloudRun[]>([]);
  const liveSig = useRef("");
  const account = list?.accounts.find((a) => a.id === picked) ?? null;
  // 账号列表先出; 额度按侧栏顺序逐个补, 缓存 15 分钟
  const { quotas, whys, refresh: loadQuota } = useQuotaQueue(gw, list ? sidebarOrder(list) : [], picked, visible);

  const pickGw = (id: string) => {
    setGw(id);
    localStorage.setItem(STORAGE_CA_GATEWAY, id);
  };
  const pick = (id: string, projectId = "") => {
    setPicked(id);
    setSession(projectId);
    localStorage.setItem(STORAGE_CA_ACCOUNT, id);
  };
  // 接入清单读本机缓存 (#1737 P1): 24 小时内不发请求; 点刷新或重试带 rev 验一次
  const loadGws = (force = false) =>
    void caRegistry(force).then(
      (l) => {
        setGwFail("");
        setGws(l);
        if (!l.some((g) => g.id === gw)) pickGw(l[0]?.id ?? "");
      },
      (e) => (e instanceof ApiError && CA_HIDDEN_STATUS.includes(e.status) ? setOff(true) : (setGws((g) => g ?? []), setGwFail(msgOf(e)))),
    );
  const loadList = () =>
    void (
      gw &&
      ca.caAccounts(gw).then(
        (l) => (setListFail(""), setList(l)),
        (e) => (setList((l) => l ?? { groups: [], accounts: [] }), setListFail(msgOf(e))),
      )
    );
  // 进行中 (#1737 P3): 直连发送本机记 (core/ca-runs), 事件流推导落定; 服务端的 (经代理的发送, 桥接行) 只在打开, 手动刷新, 事件流断开, 或落定的账号有服务端在跑的行时取
  const serverRuns = useRef<CloudRun[]>([]);
  const showLocal = () => gw && setRuns(runsMerge(caLocalRuns(gw), serverRuns.current));
  const runsNow = useGated(() => (gw ? ca.caServerRuns(gw).then((r) => ((serverRuns.current = r), setRuns(runsMerge(caLocalRuns(gw), r))), () => undefined) : Promise.resolve()), RUNS_GAP_MS, gw);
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
    // 落定后上游记账有延迟, 隔一会儿再取一次额度 (#861)
    if (owner && gw) invalidateQuota(gw, owner);
    events.emit(e);
    if (owner && gw) {
      caRunEvent(gw, e, (agentId) => list?.accounts.find((a) => a.botId === agentId)?.id);
      if (serverRuns.current.some((r) => r.status === "running" && r.accountId === owner)) loadRuns();
    }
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

  // 某个账号的回复落定 (回调写回) 就让它的额度失效, 按协议节奏重取 (#1495 离上次读数不足 10 分钟就顺延)
  useEffect(() => {
    const before = new Map(prevRuns.current.map((r) => [r.messageId, r.status]));
    prevRuns.current = runs;
    const done = new Set(runs.filter((r) => r.accountId && before.get(r.messageId) === "running" && r.status !== "running").map((r) => r.accountId!));
    for (const id of done) invalidateQuota(gw, id);
  }, [runs]);

  useEffect(() => loadGws(), []);
  // 跳转目标 (core/nav.ts): 提醒点开 #/plugins/hengxin666.cloud-agent/<接入>/<账号>/<会话>, 直达那个会话
  useEffect(
    () =>
      onNavPath(CLOUD_AGENT_PLUGIN, ([g, acc, proj, view]) => {
        if (g) pickGw(g);
        if (acc) pick(acc, proj ?? "");
        setRaw(view === CLOUD_AGENT_RAW_SEGMENT);
      }),
    [],
  );
  useEffect(() => {
    setList(null);
    setRuns([]);
    setLive({});
    liveSig.current = "";
    prevRuns.current = [];
    serverRuns.current = [];
    loadList();
    loadRuns();
  }, [gw]);
  useEffect(() => onLocalRuns((g) => g === gw && showLocal()), [gw]);
  // 事件流连着时不轮询服务端; 断开时取一次再按 30 秒轮询 (回调写回的落定)
  useEffect(() => {
    if (!visible || !gw || stream === "live") return;
    if (stream === "off") loadRuns();
    const a = setInterval(loadRuns, CA_RUNS_POLL_MS);
    return () => clearInterval(a);
  }, [visible, gw, stream]);
  // 页面隐藏 / 关闭: 还在跑的直连发送交服务端登记一次, 后台提醒照旧由网关回调发
  useEffect(() => {
    if (!gw) return;
    if (!visible) void caRunsHandOff(gw);
    const hide = () => void caRunsHandOff(gw);
    window.addEventListener("pagehide", hide);
    return () => window.removeEventListener("pagehide", hide);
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
    const t = kitToast.loading(`${a.name || a.email}: 探测可用节点中`);
    try {
      const r = await ca.caRotateProxy(gw, a.id);
      kitToast.success(`已换到 ${r.proxy.mode === "direct" ? "直连" : `${r.proxy.host ?? ""}${r.proxy.port ? `:${r.proxy.port}` : ""}`}${r.removed ? `, 清掉 ${r.removed} 个失效节点` : ""}`, { id: t });
      setProxyRev((n) => n + 1);
    } catch (e) {
      kitToast.error(e instanceof Error ? e.message : String(e), { id: t });
    }
  };
  const act: AccountActions = {
    refused: refusedAccounts(fails.data),
    open: (a) => pick(a.id),
    refreshQuota: (a) => (loadQuota(a.id), kitToast.success(`正在刷新 ${a.name || a.email} 的额度`)),
    rotateIp: (a) => void rotateIp(a),
    face: (a) => setFacing(acctHolder(gw, a.id)),
    collapse: (g, collapsed) => void ca.caCollapseGroup(gw, g.id, collapsed).catch(() => undefined),
    rename: (a) => setRenaming(`a:${a.id}`),
    move: (a, groupId) => void write(ca.caPatchAccount(gw, a.id, { groupId })).catch(() => undefined),
    pin: (a, pinned) => void write(ca.caPatchAccount(gw, a.id, { pinned })).catch(() => undefined),
    // 从账号菜单新建: 建在它所在分组的上级下 (同级新组), 一级只有三类时默认放 未使用 下 (#906)
    addGroup: (a, parent) => {
      const groups = list?.groups ?? [];
      const up = parent ?? (a ? groups.find((g) => g.id === groups.find((x) => x.id === a.groupId)?.parentId) : undefined) ?? newGroupParent(groups);
      setAsk({ kind: "group", ...(a ? { account: a } : {}), ...(up ? { parent: up } : {}) });
    },
    moveGroup: (g, parentId) => void write(ca.caMoveGroup(gw, g.id, parentId)).catch(() => undefined),
    renameGroup: (g) => setRenaming(`g:${g.id}`),
    renaming,
    endRename: () => setRenaming(null),
    saveName: rename,
    saveGroup: (g, v) => write(ca.caRenameGroup(gw, g.id, v)),
    dropGroup: (g) => setAsk({ kind: "drop", group: g }),
  };
  const openRun = (r: CloudRun) => r.accountId && pick(r.accountId, r.projectId ?? "");

  const current = gws?.find((g) => g.id === gw);
  if (off) return <KitQuiet>云 Agent 网关插件还没启用, 在 "我的 · 插件" 里启用后再来。</KitQuiet>;
  const title = (
    <span className="flex items-center gap-2">
      <NavIcon icon={spaceIcon(space)} fallback={AgentIcon} />
      {space.title}
    </span>
  );
  const actions = (
    <>
      <Button size="icon-sm" variant="ghost" aria-label="刷新" onClick={() => (loadGws(true), loadList(), loadRuns(), account && loadQuota(account.id))}>
        <RefreshCw />
      </Button>
      {/* 调度统计, 派活没接成, 回执监听: 插件在 space.action 挂的页头动作 (#1359) */}
      <SpaceActions space={space} />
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
      <LocalAgentsSection {...locals} />
      {list && (
        <CaBoundary title="最近的回复画不出来" resetKey={runs}>
          <RunList runs={runs} list={list} onOpen={openRun} />
        </CaBoundary>
      )}
      {listFail && !list?.accounts.length ? (
        <KitError title="账号列表取不到" reason={friendly(listFail)} onRetry={loadList} />
      ) : list ? (
        <CaBoundary title="账号列表画不出来" resetKey={list}>
          <AccountList gateway={gw} list={list} quotas={quotas} runs={runs} live={live} picked={picked} act={act} />
        </CaBoundary>
      ) : (
        <KitLoading />
      )}
    </div>
  );
  const infoPane = account && (
    <CaBoundary title="账号信息画不出来" resetKey={`${gw}|${account.id}`}>
      <AccountInfo
        gateway={gw}
        account={account}
        quota={quotas[account.id]}
        quotaWhy={whys[account.id]}
        onRefreshQuota={() => loadQuota(account.id)}
        proxyRev={proxyRev}
        onRotate={() => rotateIp(account)}
        runs={runs}
        onOpenRun={openRun}
        onFace={() => setFacing(acctHolder(gw, account.id))}
      />
    </CaBoundary>
  );
  const wide = layout === "wide";
  const body =
    gws === null ? (
      <KitLoading />
    ) : gwFail && gws.length === 0 ? (
      <KitError title="云 Agent 接入取不到" reason={gwFail} onRetry={() => loadGws(true)} />
    ) : gws.length === 0 ? (
      <KitQuiet
        action={
          <Button size="sm" onClick={() => setManage("add")}>
            <Plus />
            {TXT_CA_ADD}
          </Button>
        }
      >
        {TXT_CA_EMPTY}
      </KitQuiet>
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
            <CaBoundary title="对话画不出来" resetKey={`${gw}|${account.id}`}>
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
                onSent={() => (stream === "live" ? showLocal() : loadRuns(), invalidateQuota(gw, account.id))}
                onSettled={() => (stream === "live" ? showLocal() : loadRuns(), invalidateQuota(gw, account.id))}
                onRotate={() => rotateIp(account)}
                raw={raw}
                onRaw={openRaw}
              />
            </CaBoundary>
          ) : (
            <KitQuiet>{TXT_CA_PICK}</KitQuiet>
          )
        }
      />
    );

  return (
    <DispatchFailsShared.Provider value={fails}>
    <div className="flex h-full min-h-0 w-full min-w-0 flex-1 flex-col">
      {!(layout === "narrow" && account) && <PageHeader back={back} title={title} sub={current?.base} actions={actions} />}
      <div className="flex min-h-0 flex-1">{body}</div>
      {manage && (
        <CaBoundary title="接入管理画不出来">
          <Gateways adding={manage === "add"} onClose={() => setManage("")} onChanged={() => loadGws()} />
        </CaBoundary>
      )}
      {!wide && (
        <KitOverlay open={info && Boolean(account)} onClose={() => setInfo(false)} kind="drawer" size="sm" title="账号信息" bodyClass="-mx-4">
          {infoPane}
        </KitOverlay>
      )}
      <AvatarPickDialog holder={facing} name={list?.accounts.find((a) => facing === acctHolder(gw, a.id))?.name} onClose={() => setFacing(null)} />
      <KitNameDialog open={ask?.kind === "group"} title={TXT_CA_NEW_GROUP} description={ask?.kind === "group" ? groupAskNote(ask, list?.groups ?? []) : undefined} maxLength={CA_LABEL_MAX} onSubmit={(v) => write(ca.caAddGroupWith(gw, v, ask?.kind === "group" ? ask.account?.id : undefined, ask?.kind === "group" ? ask.parent?.id : undefined))} onClose={() => setAsk(null)} />
      {ask?.kind === "drop" && (
        <KitConfirm
          open
          onOpenChange={(o) => !o && setAsk(null)}
          title={`删除分组 ${ask.group.name}?`}
          description="只删空分组, 云端同步生效。"
          action="删除"
          danger
          onConfirm={() => write(ca.caDropGroup(gw, ask.group.id)).then(() => setAsk(null))}
        />
      )}
    </div>
    </DispatchFailsShared.Provider>
  );
}

// 新建分组对话框的说明: 建在哪个分组下, 建好把哪个账号移进去
const groupAskNote = (ask: { account?: CloudAccount; parent?: CloudAgentGroup }, groups: readonly CloudAgentGroup[]): string | undefined =>
  [ask.parent ? `建在 ${ca.groupPathName(groups, ask.parent.id)} 下` : "", ask.account ? `建好后把 ${ask.account.name || ask.account.email} 移进去` : ""].filter(Boolean).join(", ") || undefined;

