import {
  CLOUD_AGENT_MAX_MESSAGE_LIMIT,
  CLOUD_AGENT_POLL_MS,
  type CloudAccount,
  type CloudAccountQuota,
  type CloudAgentProject,
  type CloudAgentStreamEvent,
  type CloudMessage,
  type CloudRun,
} from "@hx-aioa/protocol";
import { Alert, AlertDescription } from "@hx/ui/ui/alert";
import { Button } from "@hx/ui/ui/button";
import { Copy, Info } from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { mergeLocal, settled, upsertEvent, workingBubble, type Streaming, type Waiting } from "./convo";
import { useMyFace, useUser, useVisible } from "../../app/hooks";
import { forwardText } from "../../core/msg-actions";
import { ChatScroll, ChatStatusLine, PendingBubble, useChatScroll } from "../chat-view";
import { SelectionBar } from "../chat/SelectBar";
import type { ForwardMode } from "../chat/ForwardDialog";
import { CaComposer } from "./CaComposer";
import { splitQuote, toRows, withQuote, type CaQuote, type CaRow } from "./chatRows";
import * as ca from "../../core/cloud-agent";
import { EmptyState, PageHeader } from "../kit/Panes";
import { CA_HISTORY, CA_NO_AGENT, TXT_CA_NO_MSG, TXT_CA_STOPPING } from "./constants";
import { ForbiddenNotice, friendly, isForbidden, isMissing, msgOf } from "./errors";
import { isWorking, pickDefault, SessionPicker } from "./SessionPicker";
import { CaMessageRow, type CaRowActions } from "./Messages";
import { AccountAvatar } from "./Avatar";
import { StatusDot } from "./Status";
import { QuotaBadge } from "./Quota";
import type { Live } from "./AccountList";
import { RUN_TEXT } from "./runs";
import type { StreamState } from "./stream";
import { TextDialog } from "./TextDialog";
import { useCaEvents, useSafetyRefresh, type CaEvents } from "./liveSync";
import { err } from "./util";

const ForwardDialog = lazy(() => import("../chat/ForwardDialog"));

// 会话列表 (含每个会话是否在工作) 页面开着时多久重取一次
const PROJECTS_REFRESH_MS = 20_000;
// 事件流的 message 先本地合并, 这么久内只重取一次
const RELOAD_THROTTLE_MS = 1_500;

type Failed = { text: string };
// 点了停止: 云端不支持远端停止时如实说; 之后会话状态里的 "在工作" 不再挂气泡, 直到再发或又有逐字
type Stopped = { unsupported: boolean };
// 事件流 busy / typing 给的这个账号的忙闲 (比 20 秒一次的会话列表新), 列表重取后以列表为准
type Acct = { busy: boolean; text?: string };
const LOCAL = "local-";

// 一个账号的对话: 聊天对话 (kind main) 与项目对话, 全部读云端实时会话。
// 页面开着时直连事件流逐字显示; 完成情况以云端回调写回的 runs 为准, 直连不可用才按 3 秒取一次回复
export function Conversation({
  gateway,
  account,
  quota,
  runs,
  live: activity,
  events,
  stream,
  session,
  onSession,
  back,
  onInfo,
  onSent,
  onSettled,
  onRotate,
}: {
  gateway: string;
  account: CloudAccount;
  quota?: CloudAccountQuota | null;
  runs: CloudRun[];
  live?: Live;
  events: CaEvents;
  stream: StreamState;
  session: string;
  onSession: (projectId: string) => void;
  back?: () => void;
  onInfo?: () => void;
  onSent: () => void;
  onSettled: () => void;
  onRotate: () => Promise<void>;
}) {
  const visible = useVisible();
  const [projects, setProjects] = useState<CloudAgentProject[] | null>(null);
  const [list, setList] = useState<CloudMessage[] | null>(null);
  const [loadErr, setLoadErr] = useState("");
  const [local, setLocal] = useState<CloudMessage[]>([]);
  // 本地消息里发送失败的 (群聊同款: 留在原处给重试与放弃)
  const [failedLocal, setFailedLocal] = useState<Set<string>>(() => new Set());
  // 群聊同款交互: 引用回复, 多选, 转发
  const [reply, setReply] = useState<CaQuote | null>(null);
  const [selected, setSelected] = useState<Set<string> | null>(null);
  const [fwd, setFwd] = useState<CaRow[] | null>(null);
  // 一次取多少条: 滚到顶加一页, 上游最多给 CLOUD_AGENT_MAX_MESSAGE_LIMIT 条 (没有游标, 再早的取不到)
  const [limit, setLimit] = useState(CA_HISTORY);
  const limitRef = useRef(limit);
  limitRef.current = limit;
  const me = useUser();
  const myFace = useMyFace();
  const [wait, setWait] = useState<Waiting | null>(null);
  const [live, setLive] = useState<Streaming | null>(null);
  const [failed, setFailed] = useState<Failed | null>(null);
  const [creating, setCreating] = useState(false);
  const [projErr, setProjErr] = useState("");
  const [rotating, setRotating] = useState(false);
  const [stopped, setStopped] = useState<Stopped | null>(null);
  const [stopping, setStopping] = useState(false);
  const [acct, setAcct] = useState<Acct | null>(null);
  const localRef = useRef(local);
  localRef.current = local;
  const waitRef = useRef(wait);
  waitRef.current = wait;
  const reloadAt = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const again = useRef(false);
  useEffect(() => () => clearTimeout(reloadAt.current), []);
  const target: ca.ChatTarget = {
    gateway,
    accountId: account.id,
    projectId: session,
  };
  const key = `${gateway}|${account.id}|${session}`;
  const keyRef = useRef(key);
  keyRef.current = key;

  const loadProjects = () =>
    ca.caProjects(gateway, account.id).then(
      (l) => {
        setProjects(l);
        setProjErr("");
        setAcct(null);
        return l;
      },
      (e) => (setProjects((p) => p ?? []), setProjErr(msgOf(e)), [] as CloudAgentProject[]),
    );
  // 换账号时旧账号的项目列表可能晚到: 只认当前账号的, 否则会拿 A 的会话 id 去取 B 的消息 (上游回 403)
  useEffect(() => {
    let alive = true;
    setProjects(null);
    void loadProjects().then((l) => {
      if (!alive) return;
      // 正在工作且最新的优先, 其次上次看的, 再次最近更新的
      const next = pickDefault(l, session);
      if (next && next !== session) onSession(next);
    });
    return () => {
      alive = false;
    };
  }, [gateway, account.id]);

  // 会话的工作状态会变: 页面开着时定时重取列表
  useEffect(() => {
    if (!visible) return;
    const t = setInterval(() => void loadProjects(), PROJECTS_REFRESH_MS);
    return () => clearInterval(t);
  }, [gateway, account.id, visible]);

  // 让云端盯当前会话的实时动态 (思考 / 调用工具), 动态从事件流的 activity 回来; 旧版云端没有这个接口, 忽略
  useEffect(() => {
    if (session) void ca.caWatch(gateway, account.id, session).catch(() => undefined);
  }, [gateway, account.id, session]);

  const load = async (): Promise<CloudMessage[] | null> => {
    if (!session) return null;
    const at = key;
    try {
      const server = await ca.caChatMessages(target, limitRef.current);
      if (keyRef.current !== at) return null;
      setLoadErr("");
      setList(server);
      setLocal((l) => l.filter((m) => !server.some((s) => s.role === "user" && s.text.trim() === m.text.trim())));
      return server;
    } catch (e) {
      if (keyRef.current === at) setLoadErr(msgOf(e));
      setList((l) => l ?? []);
      return null;
    }
  };

  // 换会话: 清掉旧的; 这个会话有还在回复的 (云端回调没到) 就接着等
  useEffect(() => {
    setList(null);
    setLocal([]);
    setFailedLocal(new Set());
    setReply(null);
    setSelected(null);
    setLimit(CA_HISTORY);
    limitRef.current = CA_HISTORY;
    stick.current = true;
    setLive(null);
    setFailed(null);
    setStopped(null);
    setAcct(null);
    const pending = runs.find((r) => r.status === "running" && r.accountId === account.id && r.projectId === session);
    setWait(pending ? { messageId: pending.messageId, since: pending.at, replaced: [] } : null);
    void load();
  }, [key]);

  const finish = async (fail?: Failed) => {
    setWait(null);
    setLive(null);
    if (fail) setFailed(fail);
    await load();
    onSettled();
  };

  // 完成情况: 云端回调写回 runs, 这里看到落定就结束等待; 出错 / 中断 / 超时在对话底部标出来
  useEffect(() => {
    if (!wait) return;
    const r = runs.find((x) => x.messageId === wait.messageId);
    if (!r || r.status === "running") return;
    void finish(r.status === "done" ? undefined : { text: `${RUN_TEXT[r.status]}${r.error ? `: ${r.error}` : ""}` });
  }, [runs, wait]);

  // 一条落定后节流重取; 重取到最新发出的那条已有回复就结束等待
  // 节流期间又来新的落定: 这一轮取完再取一次, 不漏后到的那条
  const reloadSoon = () => {
    if (reloadAt.current) return void (again.current = true);
    reloadAt.current = setTimeout(() => {
      reloadAt.current = undefined;
      if (again.current) (again.current = false), reloadSoon();
      void load().then((l) => {
        const w = waitRef.current;
        if (w && l && settled(l, w.messageId)) void finish();
      });
    }, RELOAD_THROTTLE_MS);
  };

  // 直连事件流: 属于本账号且是当前会话 (事件没给会话时按账号) 的逐字都拼进临时气泡, 别处发起的回复也看得到;
  // typing / busy 直接驱动忙闲与 "正在…" 那一行; message 先并进列表再节流重取
  useCaEvents(events, (evt: CloudAgentStreamEvent) => {
    if (evt.type === "activity") return;
    if (evt.type === "busy") {
      if (evt.accountId === account.id && (!evt.projectId || evt.projectId === session)) setAcct({ busy: evt.busy, text: evt.text });
      return;
    }
    const mine = evt.accountId ? evt.accountId === account.id : Boolean(evt.agentId) && evt.agentId === account.botId;
    if (!mine || (evt.projectId && evt.projectId !== session)) return;
    if (evt.type === "typing") return setAcct((a) => ({ busy: evt.active, text: evt.active ? a?.text : undefined }));
    if (evt.type === "delta") {
      setStopped(null);
      setLive((s) =>
        s?.messageId === evt.messageId
          ? { messageId: s.messageId, text: evt.text.startsWith(s.text) ? evt.text : s.text + evt.text, tools: evt.tools ?? s.tools, media: evt.media ?? s.media }
          : { messageId: evt.messageId, text: evt.text, tools: evt.tools, media: evt.media },
      );
      return;
    }
    setList((l) => (l ? upsertEvent(l, evt) : l));
    if (evt.role !== "user") setLive((s) => (s && (s.messageId === evt.messageId || evt.text !== undefined) ? null : s));
    reloadSoon();
  });
  // 兜底: 开着就定时重取, 回到前台立即重取 (事件流断了或上游漏发也能跟上)
  useSafetyRefresh(visible && Boolean(session), stream, key, () => void load().then((l) => {
    const w = waitRef.current;
    if (w && l && settled(l, w.messageId)) void finish();
  }));

  // 直连不可用时的兜底: 每 3 秒按 messageId 取一次回复
  useEffect(() => {
    if (!wait || !visible || stream === "live") return;
    let alive = true;
    const t = setInterval(async () => {
      try {
        const r = await ca.caReply(
          {
            gateway,
            agentId: CA_NO_AGENT,
            accountId: account.id,
            projectId: session,
          },
          wait.messageId,
        );
        if (alive && !r.pending) void finish();
      } catch {
        // 单次失败不打断, 回调与下一轮兜底
      }
    }, CLOUD_AGENT_POLL_MS);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [wait, visible, stream, key]);

  // 发送 (群聊同款): 先显示成 "发送中" 的本地消息, 失败留在原处给重试 / 放弃; 运行中照样能发 (插话)
  // 引用回复: 上游没有引用字段, 引文作为前缀拼进正文 (chatRows.withQuote)
  const send = async (text: string, retryId?: string) => {
    const body = text.trim();
    if (!body || !session) return;
    setFailed(null);
    setStopped(null);
    const id = retryId ?? `${LOCAL}${Date.now()}`;
    if (retryId) setFailedLocal((f) => without(f, retryId));
    else setLocal((l) => [...l, { id, role: "user", text: body, blocks: [], createdAt: Date.now() }]);
    try {
      const r = await ca.caChatSend(target, body);
      // 运行中插话: 以最新这条为准, 旧的标为被取代
      if (r.messageId) setWait((w) => ({ messageId: r.messageId!, since: Date.now(), replaced: w ? [...w.replaced, w.messageId] : [] }));
      onSent();
      void load();
    } catch (e) {
      if (isForbidden(msgOf(e))) {
        setLocal((l) => l.filter((m) => m.id !== id));
        setLoadErr(msgOf(e));
      } else setFailedLocal((f) => new Set(f).add(id));
    }
  };
  const discard = (id: string) => {
    setLocal((l) => l.filter((m) => m.id !== id));
    setFailedLocal((f) => without(f, id));
  };

  // 滚到顶: 再多取一页 (上游没有游标, 只能加大条数, 到上限为止)
  const older = () => {
    if (!list || list.length < limitRef.current || limitRef.current >= CLOUD_AGENT_MAX_MESSAGE_LIMIT) return undefined;
    limitRef.current = Math.min(CLOUD_AGENT_MAX_MESSAGE_LIMIT, limitRef.current + CA_HISTORY);
    setLimit(limitRef.current);
    return load();
  };

  // 停止: 立即结束本地等待并去掉 "工作中" 气泡, 再请云端停 (老云端没有停止接口只停本地), 随后马上重取消息与会话状态
  const stop = async () => {
    setWait(null);
    setLive(null);
    setAcct({ busy: false });
    setStopping(true);
    let unsupported = true;
    try {
      unsupported = !(session && (await ca.caStop(target)).ok);
    } catch (e) {
      if (!isMissing(msgOf(e))) err(e);
    }
    setStopping(false);
    setStopped({ unsupported });
    void load();
    void loadProjects();
    onSettled();
  };

  const rotate = async () => {
    setRotating(true);
    await onRotate();
    setRotating(false);
    setLoadErr("");
    setProjErr("");
    void loadProjects();
    void load();
  };

  const remove = async (p: CloudAgentProject) => {
    try {
      await ca.caDeleteProject(gateway, account.id, p.id);
    } catch (e) {
      throw new Error(isMissing(msgOf(e)) ? "云端还不支持删除, 需要先把云端更新到新版" : friendly(e));
    }
    const left = (projects ?? []).filter((x) => x.id !== p.id);
    setProjects(left);
    if (p.id === session) {
      const next = pickDefault(left);
      if (next) onSession(next);
    }
  };

  const createProject = async (title: string) => {
    try {
      const p = await ca.caNewProject(gateway, account.id, title);
      await loadProjects();
      if (p.id) onSession(p.id);
    } catch (e) {
      err(e);
      throw e;
    }
  };

  const cur = projects?.find((p) => p.id === session);
  // 别处发起的回复也算: 事件流给的忙闲最新; 否则看当前会话在工作, 或 (云端没给会话状态时) 账号在忙
  const remoteBusy = acct ? acct.busy : Boolean(cur && isWorking(cur)) || Boolean(activity?.busy && !projects?.some((p) => p.status));
  const busyHere = Boolean(wait) || Boolean(live) || (!stopped && remoteBusy);
  const liveText = acct?.text || activity?.text || account.activity;
  const forbidden = isForbidden(loadErr) || isForbidden(projErr);
  const shown = mergeLocal(list ?? [], local);
  // 正在工作的临时气泡: 只有逐字 / 工具过程 / 附件时才画 (群聊同款气泡 + "生成中"); 只是在忙时由下方状态行说
  const work = busyHere ? workingBubble(liveText, live) : null;
  const workBlocks = work?.blocks.filter((b) => !(b.type === "status" && b.state === "working")) ?? [];
  const working: CloudMessage | null = work && (workBlocks.length || work.media?.length) ? { ...work, blocks: workBlocks } : null;
  const pendings = shown.filter((m) => m.id.startsWith(LOCAL));
  const settledList = shown.filter((m) => !m.id.startsWith(LOCAL) && m.id !== working?.id);
  const all = toRows(working ? [...settledList, working] : settledList, working?.id);
  const tempRow = all[all.length - 1]?.temp ? all[all.length - 1]! : null;
  const rows = tempRow ? all.slice(0, -1) : all;
  const count = rows.length + pendings.length + (tempRow ? 1 : 0);
  // 逐字变长也贴底 (只在本来就在底部时)
  const tick = `${live?.text.length ?? 0}|${live?.tools?.length ?? 0}`;
  const { box, stick, onScroll } = useChatScroll(count, older, tick);
  const myName = me?.display || me?.name || "我";
  const act = useMemo<CaRowActions>(
    () => ({
      onReply: (r) => setReply({ who: r.mine ? myName : account.name, text: r.text }),
      onForward: (r) => setFwd([r]),
      onSelect: (r) =>
        setSelected((old) => {
          const next = new Set(old ?? []);
          if (next.has(r.id)) next.delete(r.id);
          else next.add(r.id);
          return next;
        }),
    }),
    [myName, account.name],
  );
  const picked = rows.filter((r) => selected?.has(r.id));
  const copyPicked = () =>
    void navigator.clipboard.writeText(picked.map((r) => `${r.mine ? myName : account.name}: ${r.text}`).join("\n\n")).then(() => {
      toast.success("已复制");
      setSelected(null);
    });
  const row = (r: CaRow, head = r.head) => (
    <CaMessageRow
      key={r.id}
      r={head === r.head ? r : { ...r, head }}
      agent={account.name}
      accountId={account.id}
      myFace={myFace}
      myName={myName}
      act={act}
      selecting={selected !== null}
      selected={Boolean(selected?.has(r.id))}
    />
  );
  const status = stopping ? TXT_CA_STOPPING : busyHere ? `${account.name} ${liveText || "正在工作中…"}` : "";
  const empty = !session ? (
    <EmptyState>{projects === null ? "加载会话中" : projErr ? `会话列表取不到: ${projErr}` : "这个账号还没有会话, 新建一个项目对话开始"}</EmptyState>
  ) : list === null ? (
    <EmptyState>加载中</EmptyState>
  ) : loadErr && !count ? (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-sm">
      <span className="text-destructive">消息取不到: {friendly(loadErr)}</span>
      <Button size="sm" variant="outline" onClick={() => void load()}>
        重试
      </Button>
    </div>
  ) : !count && !busyHere ? (
    <EmptyState>{TXT_CA_NO_MSG}</EmptyState>
  ) : null;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader
        back={back}
        title={
          <span className="flex min-w-0 items-center gap-2">
            <AccountAvatar accountId={account.id} mood={busyHere ? "working" : "idle"} size={28} />
            <span className="truncate">{account.name || account.email}</span>
          </span>
        }
        sub={
          <span className="flex items-center gap-2">
            <StatusDot tone={stream === "live" ? "success" : "muted"} live={stream === "live"}>
              {stream === "live" ? "实时" : stream === "connecting" ? "连接中" : "回调"}
            </StatusDot>
            <QuotaBadge q={quota} />
            {account.email && account.email !== account.name && <span className="truncate">{account.email}</span>}
          </span>
        }
        actions={
          <>
            <SessionPicker projects={projects} session={session} liveText={liveText} onSession={onSession} onDelete={remove} onNew={() => setCreating(true)} />
            {onInfo && (
              <Button size="icon-sm" variant="ghost" aria-label="账号信息" onClick={onInfo}>
                <Info />
              </Button>
            )}
          </>
        }
      />
      {forbidden ? (
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <ForbiddenNotice rotating={rotating} onRotate={() => void rotate()} onRetry={() => (setLoadErr(""), setProjErr(""), void loadProjects(), void load())} />
        </div>
      ) : empty ? (
        <div className="min-h-0 flex-1 overflow-y-auto">{empty}</div>
      ) : (
        <ChatScroll box={box} onScroll={onScroll}>
          {rows.map((r) => row(r))}
          {pendings.map((m) => {
            const q = splitQuote(m.text);
            return <PendingBubble key={m.id} text={q.body} quote={q.quote} failed={failedLocal.has(m.id)} onRetry={() => void send(m.text, m.id)} onDiscard={() => discard(m.id)} />;
          })}
          {tempRow && row(tempRow, tempRow.head || pendings.length > 0)}
          {stopped && !busyHere && (
            <Alert variant="info" className="mt-2">
              <AlertDescription>{stopped.unsupported ? "已停止等待。云端还不支持远端停止, Agent 可能仍在后台跑完这一轮" : "已停止"}</AlertDescription>
            </Alert>
          )}
          {failed && (
            <Alert variant="destructive" className="mt-2">
              <AlertDescription>回复没有完成, {failed.text}</AlertDescription>
            </Alert>
          )}
        </ChatScroll>
      )}
      <ChatStatusLine>{status}</ChatStatusLine>
      {selected ? (
        <SelectionBar count={picked.length} bundle={false} onForward={(_mode: ForwardMode) => setFwd(picked)} onDone={() => setSelected(null)}>
          <Button size="sm" variant="outline" disabled={!picked.length} onClick={copyPicked}>
            <Copy />
            复制
          </Button>
        </SelectionBar>
      ) : (
        <CaComposer
          key={key}
          draftKey={key}
          agent={account.name}
          session={session}
          reply={reply}
          onClearReply={() => setReply(null)}
          busy={busyHere}
          stopping={stopping}
          onStop={() => void stop()}
          onSend={(t) => void send(withQuote(reply, t))}
        />
      )}
      {fwd && (
        <Suspense fallback={null}>
          <ForwardDialog
            items={[]}
            count={fwd.length}
            mode="each"
            from={account.name}
            send={(channel) => forwardText(fwd.map((r) => ({ from: r.mine ? myName : account.name, text: r.text })), channel)}
            onClose={(done) => {
              setFwd(null);
              if (done) setSelected(null);
            }}
          />
        </Suspense>
      )}
      {creating && <TextDialog title="新建项目对话" placeholder="项目名称" onSubmit={createProject} onClose={() => setCreating(false)} />}
    </div>
  );
}

function without(s: Set<string>, id: string): Set<string> {
  const next = new Set(s);
  next.delete(id);
  return next;
}
