import { AgentContextView, AgentProvider, AgentThread, AgentTrajectory, IconButton, PlanPanel, SessionMeter, planOf, type AgentActions, type ToolCallData } from "@hx/ui/agent";
import { LiveDot } from "@hx/ui/effects/live-dot";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@hx/ui/ui/alert";
import { Button } from "@hx/ui/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@hx/ui/ui/tabs";
import { ChevronRight, CircleAlert, Folder, Gauge, MessageSquareText, PanelRight, RotateCcw, Rows3 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { kitToast } from "../../kit/feedback";
import { PAGE_TURNS, TXT_AUTH_FAIL, TXT_NO_ROUTE, TXT_SEND_FAIL, TXT_UNPAIRED } from "../../../agentgui/constants";
import { useAgHub, useAttach, useConn, useSession } from "../../../agentgui/hooks";
import { agHub } from "../../../agentgui/hub";
import { agPrefs, key, useAgPrefs } from "../../../agentgui/prefs";
import type { Item, Tool } from "../../../agentgui/reduce";
import { sendPrompt, TXT_RESUMING } from "../../../agentgui/resume";
import { useSubThread, withSubParts } from "../../../agentgui/subthread";
import { OrchCtx, useOrchState } from "../../../agentgui/orch-hooks";
import { QueuedList } from "./Queued";
import { canSteer, steerInto, textOf, useQueue } from "../../../agentgui/queue";
import { agentTreeOf, toMessages, withLive } from "../../../agentgui/toAgent";
import { withTotals } from "../../../agentgui/usage-total";
import { TXT_STOPPING } from "../../../agentgui/timeline-const";
import { settle, turnError, turnRunning } from "../../../agentgui/turn";
import { remarkSoftBreaks } from "../../../agentgui/softbreaks";
import type { Card, ContentBlock } from "../../../agentgui/types";
import { BP_MID } from "../../../core/constants";
import { WorkPermCard } from "./Approve";
import { Composer } from "./Composer";
import { GitActions } from "./GitActions";
import { TerminalDrawer } from "./Terminal";
import { ClientIcon } from "./ClientIcon";
import { useGui } from "./ctx";
import { useWide } from "./layout";
import { TopSlot } from "./TopSlot";
import { IssueChip } from "./issue/IssueChip";
import { LoginCard } from "./Login";
import { LimitBanner } from "./Limits";
import { ElicitCard } from "./Elicit";
import { ApproveOnly, basename, guiLink, INBOX, ReconnectBar } from "./parts";
import { FindBar } from "./Find";
import { ChildReadOnly, OrchBar, useChildLock } from "./Orch";
import { ChildApprovals } from "./OrchApprove";
import { Timeline, VIEWS } from "./Timeline";
import { ScriptsControl } from "./ScriptsControl";
import { QuoteSelection } from "./Quote";
import type { Script } from "../../../agentgui/scripts";

type Tab = "chat" | "trajectory" | "context";
// 正文 markdown: 单个换行照写的显示 (t3code 同)
const MD = { remarkPlugins: [remarkSoftBreaks] };
const TABS: { value: Tab; label: string; icon: ReactNode }[] = [
  { value: "chat", label: "对话", icon: <MessageSquareText className="size-3.5" /> },
  { value: "trajectory", label: "轨迹", icon: <Rows3 className="size-3.5" /> },
  { value: "context", label: "上下文", icon: <Gauge className="size-3.5" /> },
];

// 生成中输入框上方那一条说 "在做什么"
function doing(it: Item | undefined): string | undefined {
  if (!it) return undefined;
  if (it.t === "tool") return it.tool.title;
  if (it.t === "thought") return "思考";
  if (it.t === "msg") return "回答";
  return undefined;
}

// 累计费用按会话只增不减: 探针 stats 与 ACP usage_update 交替到达, 有的 Agent 偶尔回报较小的值 (或换 Agent 后重新计), 取看到过的最大值
function useMaxCost(k: string, v: number | undefined): number | undefined {
  const seen = useRef<{ k: string; v?: number }>({ k });
  if (seen.current.k !== k) seen.current = { k };
  if (v !== undefined && Number.isFinite(v) && !(v <= (seen.current.v ?? -1))) seen.current.v = v;
  return seen.current.v;
}

type Props = { right: boolean; toggleRight: () => void; draft: React.MutableRefObject<((t: string) => void) | null> };

// 会话页照 HX-UI conversation 示例: 顶栏 (位置 · 对话 / 轨迹 / 上下文), 会话, Codex 式输入区; 审批卡与登录卡贴在输入框上方
export function SessionView({ right, toggleRight, draft }: Props) {
  const { host, sid, cmd, openRight, conn } = useGui();
  const c = useConn(host);
  const s = useSession(host, sid);
  const hub = useAgHub();
  useAttach(host, sid);
  const narrow = !useWide(BP_MID);
  const [tab, setTab] = useState<Tab>("chat");
  const [term, setTerm] = useState(false);
  // 项目脚本: 每点一次在终端抽屉开一个新标签跑 (n 让同一脚本也能再跑)
  const [runReq, setRunReq] = useState<{ cmd: string; n: number } | null>(null);
  const runScript = useCallback((sc: Script) => {
    setTerm(true);
    setRunReq((r) => ({ cmd: sc.cmd, n: (r?.n ?? 0) + 1 }));
  }, []);
  // 编排块里点开的子智能体 (id 即派它的调用 id): 右侧开它的实时过程
  const [openAgent, setOpenAgent] = useState<string | null>(null);
  const prefs = useAgPrefs();
  const [shown, setShown] = useState(PAGE_TURNS);
  // 运行中发的消息排在这里 (按会话存本机, 刷新不丢), 输入框上方可见, 可删, 可编辑, 可插话
  const [queue, setQueue, probeSends] = useQueue(host, sid);
  // 会话内查找 (mod+f): focusId 每按一次加一, 已打开时重新聚焦并全选
  const [find, setFind] = useState(0);
  const findRoot = useRef<HTMLDivElement>(null);

  const info = c.sessions.find((x) => x.id === sid);
  const ready = c.state === "ready";
  // 跨 CLI 编排 (#192): 父会话 / 子会话关系与子 Agent 状态
  const orch = useOrchState(c.c, c.sessions, sid, ready);
  // 会话已报错 / 结束而这一轮的回包没到时, 按会话状态结束这一轮 (不再一直工作中)
  // 断线 (c.lost) 时停掉 "工作中" 计时并说明; 发了停止还在等收尾 (info.stopping) 时标 "正在停止"
  const lost = c.lost && !ready;
  const turns = useMemo(() => settle(s.view.turns, info, { lost }), [s.view.turns, info?.state, info?.updated, info?.err, info?.stopping, lost]); // eslint-disable-line react-hooks/exhaustive-deps
  const start = Math.max(0, turns.length - shown);
  const visible = useMemo(() => turns.slice(start), [turns, start]);
  const base = useMemo(() => toMessages(visible, info?.cwd), [visible, info?.cwd]);
  const agents = useMemo(() => agentTreeOf(visible), [visible]);
  const ctx = s.stats?.ctx ?? (s.view.usage?.size ? ([s.view.usage.used, s.view.usage.size] as const) : null);
  const cost = useMaxCost(`${host}/${sid}`, s.stats?.cost ?? s.view.usage?.cost?.amount);
  const tps = s.stats?.tps;
  const subRunning = !!openAgent && agents.nodes[openAgent]?.status !== "done" && agents.nodes[openAgent]?.status !== "error";
  const subParts = useSubThread(c.c, sid, openAgent, subRunning);
  const live = useMemo(() => withLive(base, { ctx, cost, tps }), [base, ctx?.[0], ctx?.[1], cost, tps]); // eslint-disable-line react-hooks/exhaustive-deps
  const messages = useMemo(() => withSubParts(live, openAgent, subParts), [live, openAgent, subParts]);
  // 用量条的累计以探针的整段总数为准 (刷新后只加载了最近几轮), 只给用量条, 不进时间线
  const meters = useMemo(() => withTotals(messages, s.stats?.tot), [messages, s.stats?.tot]);
  const hasPlan = useMemo(() => planOf(messages).items.length > 0, [messages]);

  const perms = useMemo(() => {
    const seen = new Set(s.perms.map((p) => p.rid));
    const viaHub = hub.cards.filter((x) => x.host === host && x.sid === sid && !seen.has(x.rid));
    return [...s.perms, ...viaHub].sort((a, b) => a.at - b.at);
  }, [s.perms, hub.cards, host, sid]);
  const perm = perms[0];
  const last = turns[turns.length - 1];
  // 有轮次时以 ACP 的轮为准, 会话状态只在还没回放时, 或会话已报错 / 结束时兜底
  const running = turnRunning(last, info);
  const failed = running ? null : turnError(last, info);

  // 会话已结束 (探针重启, 进程退出) 时先恢复再发, 不再让探针拒绝
  const push = (prompt: ContentBlock[]) => void sendPrompt(c.c, sid, info?.state, prompt, () => kitToast.info(TXT_RESUMING)).catch((e: Error) => kitToast.error(e.message));
  const send = (prompt: ContentBlock[]) => {
    if (running) {
      setQueue((q) => [...q, prompt]);
      return;
    }
    push(prompt);
  };

  // 打开着就算看过
  useEffect(() => {
    if (info?.updated) agPrefs.markSeen(key(host, sid), info.updated);
  }, [host, sid, info?.updated]);
  useEffect(
    () =>
      cmd.on((k) => {
        if (k === "modelPicker.toggle") setTab("chat");
        else if (k === "chat.find") {
          setTab("chat");
          setFind((n) => n + 1);
        }
        else if (k === "terminal.toggle") setTerm((v) => !v);
        else if (k === "queue.steer" && queueRef.current.length) steerRef.current(0);
        else if (k === "queue.edit" && queueRef.current.length) editRef.current(queueRef.current.length - 1);
      }),
    [cmd],
  );

  // 排队的话在这一轮结束后逐条发
  useEffect(() => {
    if (running || queue.length === 0 || !ready || probeSends) return;
    push(queue[0] as ContentBlock[]);
    setQueue((q) => q.slice(1));
  }, [running, ready, c.c, sid, queue.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const stop = () => c.c.acpNotify(sid, "session/cancel", {}) || kitToast.error(TXT_SEND_FAIL);
  // 插话: Agent 支持就不打断直接注入; 这一轮刚好结束就按普通消息发; 否则插到第一个 + 打断, 停下后上面的 effect 先发它
  const steer = (i: number) => {
    const item = queue[i];
    if (!item) return;
    if (!running) {
      setQueue((q) => q.filter((_, j) => j !== i));
      push(item);
      return;
    }
    void steerInto(c.c, sid, info, item).then((r) => {
      if (r === "retry") return void kitToast.error(TXT_SEND_FAIL); // 断线: 留在队列, 不打断
      if (r === "fallback") {
        setQueue((q) => [item, ...q.filter((x) => x !== item)]);
        stop();
        return;
      }
      setQueue((q) => q.filter((x) => x !== item));
      if (r === "prompt") push(item);
    });
  };
  // mod+回车插话: 不进队列直接插; Agent 不支持就排到队首并打断
  const steerNow = (item: ContentBlock[]) => {
    if (!running) return push(item);
    void steerInto(c.c, sid, info, item).then((r) => {
      if (r === "retry") return void setQueue((q) => [...q, item]);
      if (r === "fallback") {
        setQueue((q) => [item, ...q]);
        stop();
        return;
      }
      if (r === "prompt") push(item);
    });
  };
  // 编辑: 放回输入框 (输入框里原有的草稿会被替换, 先暂存的话用 Ctrl+S)
  const edit = (i: number) => {
    const item = queue[i];
    if (!item) return;
    setQueue((q) => q.filter((_, j) => j !== i));
    draft.current?.(textOf(item));
  };
  const queueRef = useRef(queue);
  const steerRef = useRef(steer);
  const editRef = useRef(edit);
  queueRef.current = queue;
  steerRef.current = steer;
  editRef.current = edit;

  const answer = (card: Card, option: string | null, text = "") => {
    const ok = ready && s.perms.some((p) => p.rid === card.rid) ? c.c.perm(sid, card.rid, option, text) : agHub.answer(card, option, text);
    if (!ok) kitToast.error(TXT_SEND_FAIL);
  };
  const retry = () => {
    const prev = [...turns].reverse().find((t) => t.user);
    if (prev?.user?.length) send(prev.user);
  };
  const older = () => {
    if (start === 0 && !s.loadingOlder) conn.older(sid).catch((e: Error) => kitToast.error(e.message));
    setShown((n) => n + PAGE_TURNS);
  };
  const actions = useMemo<AgentActions>(
    () => ({
      onOpenFile: (path: string) => openRight("files", path),
      onOpenUrl: (url: string) => void window.open(url, "_blank", "noopener"),
      onInspect: (call: ToolCallData) => {
        const t = call.meta?.acp as Tool | undefined;
        if (t?.locations[0]) openRight("changes", t.locations[0].path);
      },
    }),
    [openRight],
  );

  // 标题以探针的 info.title 为准 (与左栏一致; 用户改过的名字, 换 Agent 交接都不被 Agent 起的标题盖掉)
  const title = info?.title || s.view.title || "会话";
  // Agent 的提问表单 (ACP elicitation): 一次答一个
  const ask = s.view.elicits?.[0];
  // 编排的子会话: 输入框换成只读条, 接管后才可发
  const [childLocked, takeOver] = useChildLock(sid, Boolean(orch.parent));
  const approveOnly = c.state === "noroute" || c.state === "unreachable";
  const blocked = c.state === "unpaired" ? TXT_UNPAIRED : approveOnly ? c.err || TXT_NO_ROUTE : c.state === "auth" || c.state === "changed" ? c.err || TXT_AUTH_FAIL : "";
  const login = c.login && (c.login.sid === sid || (!c.login.sid && (!c.login.instance || c.login.instance === info?.instance))) ? c.login : null;
  const inst = c.instances.find((i) => i.id === (login?.instance || info?.instance));
  const toContext = () => setTab("context");
  const closeFind = () => {
    setFind(0);
    findRoot.current?.querySelector<HTMLTextAreaElement>('textarea[aria-label]')?.focus();
  };

  const footer = (
    <div className={c.stale ? "opacity-80" : undefined}>
      <Composer
        view={s.view}
        info={info}
        messages={meters}
        running={running}
        startedAt={running ? last?.start : undefined}
        activity={running ? (info?.stopping ? TXT_STOPPING : doing(last?.items[last.items.length - 1])) : undefined}
        rejecting={Boolean(perm)}
        disabled={ready ? undefined : blocked || "未连上主机, 连上后可以继续"}
        narrow={narrow}
        onSend={send}
        onSteer={steerNow}
        onStop={stop}
        onOpenContext={toContext}
        onOpenTrajectory={() => setTab("trajectory")}
        draftRef={draft}
        readOnly={childLocked ? <ChildReadOnly onTakeOver={takeOver} /> : undefined}
        top={
          <>
            <QueuedList items={queue} steer={canSteer(info)} onRemove={(i) => setQueue((q) => q.filter((_, j) => j !== i))} onSteer={steer} onEdit={edit} />
            {failed?.usage && !login && <LimitBanner sid={sid} failed={failed} canRetry={ready && turns.some((t) => Boolean(t.user?.length))} onRetry={retry} />}
            {failed && !failed.usage && !login && (
              <Alert variant="destructive" className="mb-1.5" role="alert" data-testid="turn-error">
                <CircleAlert />
                <AlertTitle>{failed.title}</AlertTitle>
                <AlertDescription className="break-words">
                  {failed.msg}
                  {failed.code && <span className="ml-1 font-mono text-xs opacity-70">({failed.code})</span>}
                </AlertDescription>
                <AlertAction>
                  <Button size="sm" variant="outline" onClick={retry} disabled={!ready || !turns.some((t) => t.user?.length)}>
                    <RotateCcw />
                    重试
                  </Button>
                </AlertAction>
              </Alert>
            )}
            {hasPlan && <PlanPanel key={running ? "live" : "done"} placement="dock" defaultCollapsed={!running} live={running} className="mb-1.5" />}
            {login && <LoginCard conn={c.c} login={login} instance={inst} onDone={retry} />}
            <ChildApprovals />
            {ask && <ElicitCard key={`${sid}:${ask.id}`} ask={ask} more={(s.view.elicits?.length ?? 1) - 1} onAnswer={(r) => c.c.acpReply(sid, ask.id, r)} />}
            {perm && <WorkPermCard card={perm} more={perms.length - 1} busy={Boolean(s.answering[perm.rid] || hub.answering[`${host}/${perm.rid}`])} onAnswer={(o) => answer(perm, o)} />}
          </>
        }
      />
    </div>
  );
  const meter = (
    <div className="border-t px-4 py-2">
      <SessionMeter messages={meters} contextWindow={ctx?.[1]} compact={narrow} />
    </div>
  );

  return (
    <OrchCtx.Provider value={orch}>
    <AgentProvider toolViews={VIEWS} actions={actions} cwd={info?.cwd} markdown={MD} messages={messages} agents={agents.order.length ? agents : undefined} openAgentId={openAgent} onOpenAgent={setOpenAgent} display={prefs.display} mode={prefs.toolMode}>
      <div className="flex min-h-0 min-w-0 flex-1">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <TopSlot>
          <nav aria-label="位置" className="flex min-w-24 flex-1 items-center gap-1.5 text-sm">
            {info?.cwd && (
              <>
                <span className="hidden min-w-0 shrink items-center gap-1.5 text-muted-foreground sm:flex" title={info.cwd}>
                  <Folder className="size-4 shrink-0" />
                  <span className="truncate">{basename(info.cwd)}</span>
                </span>
                <ChevronRight className="hidden size-3.5 shrink-0 text-muted-foreground/60 sm:block" />
              </>
            )}
            <ClientIcon of={info} className="size-4" />
            <h2 className="min-w-0 truncate font-medium text-foreground">{title}</h2>
            {running && <LiveDot tone="info" live className="ml-1" />}
            <IssueChip host={host} sid={sid} />
          </nav>
          <ScriptsControl host={host} sid={sid} narrow={narrow} onRun={runScript} />
          <GitActions host={host} sid={sid} branch={info?.branch} adds={info?.adds} dels={info?.dels} narrow={narrow} terminal={term} onTerminal={() => setTerm((v) => !v)} />
          <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)} className="shrink-0">
            <TabsList aria-label="视图" className="h-8">
              {TABS.map((t) => (
                <TabsTrigger key={t.value} value={t.value} className="px-2.5 text-[13px]" aria-label={t.label}>
                  {t.icon}
                  <span className={narrow ? "sr-only" : undefined}>{t.label}</span>
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <IconButton label="右栏: 改动 · 文件 · 计划" active={right} aria-pressed={right} onClick={toggleRight} className="size-8 text-muted-foreground [&_svg]:size-4">
            <PanelRight />
          </IconButton>
        </TopSlot>
        <ReconnectBar state={c.state} />
        <OrchBar />
        {blocked && turns.length === 0 ? (
          <>
            <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-sm text-muted-foreground">
              {approveOnly ? <ApproveOnly text={blocked} n={perms.length} onRetry={c.state === "unreachable" ? () => c.c.kick() : undefined} /> : <p>{blocked}</p>}
              {!approveOnly && perms.length > 0 && (
                <Button asChild>
                  <a href={guiLink(INBOX)}>去审批模式处理 {perms.length} 个请求</a>
                </Button>
              )}
            </div>
            <div className="shrink-0">{footer}</div>
          </>
        ) : tab === "trajectory" ? (
          <div className="flex min-h-0 flex-1 flex-col">
            <AgentTrajectory messages={messages} agents={agents.order.length ? agents : undefined} layout={narrow ? "list" : "auto"} className="min-h-0 flex-1" />
            {meter}
          </div>
        ) : tab === "context" ? (
          <div className="flex min-h-0 flex-1 flex-col">
            <AgentContextView contextWindow={ctx?.[1]} className="min-h-0 flex-1" />
            {meter}
          </div>
        ) : (
          <div ref={findRoot} className="relative flex min-h-0 min-w-0 flex-1 flex-col">
            <Timeline messages={messages} running={running} loaded={s.loaded} canOlder={start > 0 || s.more} loadingOlder={s.loadingOlder} onOlder={older} onRetry={retry} footer={footer} />
            <FindBar root={findRoot} open={find > 0} focusId={find} partial={start > 0 || s.more} onClose={closeFind} />
            <QuoteSelection root={findRoot} />
          </div>
        )}
        <TerminalDrawer key={`${host}/${sid}`} host={host} sid={sid} open={term} run={runReq} onClose={() => setTerm(false)} />
      </div>
      {openAgent && agents.nodes[openAgent] && (
        <AgentThread agentId={openAgent} onClose={() => setOpenAgent(null)} variant={narrow ? "drawer" : "panel"} className={narrow ? undefined : "w-[min(440px,45%)] shrink-0 border-l"} />
      )}
      </div>
    </AgentProvider>
    </OrchCtx.Provider>
  );
}
