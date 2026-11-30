import {
  CLOUD_AGENT_POLL_MS,
  type CloudAccount,
  type CloudAccountQuota,
  type CloudAgentProject,
  type CloudAgentStreamEvent,
  type CloudLiveTool,
  type CloudMessage,
  type CloudMessageBlock,
  type CloudRun,
} from "@hx-aioa/protocol";
import { PromptInput } from "@hx/ui/agent";
import { Alert, AlertDescription } from "@hx/ui/ui/alert";
import { Button } from "@hx/ui/ui/button";
import { Info } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useVisible } from "../../app/hooks";
import * as ca from "../../core/cloud-agent";
import { EmptyState, PageHeader } from "../kit/Panes";
import { CA_HISTORY, CA_NO_AGENT, TXT_CA_NO_MSG, TXT_CA_WAITING } from "./constants";
import { ForbiddenNotice, friendly, isForbidden, isMissing, msgOf } from "./errors";
import { isWorking, pickDefault, SessionPicker } from "./SessionPicker";
import { HxoaLink } from "./HxoaLink";
import { Messages } from "./Messages";
import { AccountAvatar } from "./Avatar";
import { StatusDot } from "./Status";
import { QuotaBadge } from "./Quota";
import type { Live } from "./AccountList";
import { RUN_TEXT } from "./runs";
import type { StreamState } from "./stream";
import { TextDialog } from "./TextDialog";
import { err } from "./util";

// 会话列表 (含每个会话是否在工作) 页面开着时多久重取一次
const PROJECTS_REFRESH_MS = 20_000;

type Waiting = { messageId: string; since: number };
type Streaming = { messageId: string; text: string; tools?: CloudLiveTool[] };
type Failed = { text: string };
const LOCAL = "local-";
const WORKING_ID = "working";
const RUNNING = /^(running|pending|active|started|working|queued)$/i;

/** 服务端列表 + 还没被服务端确认的本地消息 (自己刚发的), 按时间排。 */
function mergeLocal(server: CloudMessage[], local: CloudMessage[]): CloudMessage[] {
  const texts = new Set(server.filter((m) => m.role === "user").map((m) => m.text.trim()));
  const keep = local.filter((m) => !texts.has(m.text.trim()));
  return [...server, ...keep].sort((a, b) => a.createdAt - b.createdAt);
}

/** 发出的那条之后有没有已经落定的回复 */
function settled(list: CloudMessage[], messageId: string): boolean {
  const at = list.findIndex((m) => m.id === messageId);
  const next = at >= 0 ? list[at + 1] : undefined;
  return Boolean(next && next.role === "assistant" && !next.blocks.some((b) => (b.type === "tool" && b.status === "running") || (b.type === "status" && RUNNING.test(b.state))));
}

// 一个账号的对话: 聊天对话 (kind main) 与项目对话, 全部读云端实时会话。
// 页面开着时直连事件流逐字显示; 完成情况以云端回调写回的 runs 为准, 直连不可用才按 3 秒取一次回复
export function Conversation({
  gateway,
  account,
  quota,
  runs,
  live: activity,
  evt,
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
  evt: CloudAgentStreamEvent | null;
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
  const [draft, setDraft] = useState("");
  const [wait, setWait] = useState<Waiting | null>(null);
  const [live, setLive] = useState<Streaming | null>(null);
  const [failed, setFailed] = useState<Failed | null>(null);
  const [creating, setCreating] = useState(false);
  const [projErr, setProjErr] = useState("");
  const [rotating, setRotating] = useState(false);
  const localRef = useRef(local);
  localRef.current = local;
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
      const server = await ca.caChatMessages(target, CA_HISTORY);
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
    setLive(null);
    setFailed(null);
    const pending = runs.find((r) => r.status === "running" && r.accountId === account.id && r.projectId === session);
    setWait(pending ? { messageId: pending.messageId, since: pending.at } : null);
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

  // 直连事件流: 本账号的逐字拼进临时气泡, 一条落定就重取
  useEffect(() => {
    if (!evt) return;
    if (evt.type === "typing" || evt.type === "activity") return;
    const mine = evt.accountId ? evt.accountId === account.id : evt.agentId === account.botId;
    if (!mine) return;
    if (evt.type === "delta" && wait)
      setLive((s) =>
        s?.messageId === evt.messageId
          ? {
              messageId: s.messageId,
              text: evt.text.startsWith(s.text) ? evt.text : s.text + evt.text,
              tools: evt.tools ?? s.tools,
            }
          : { messageId: evt.messageId, text: evt.text, tools: evt.tools },
      );
    if (evt.type === "message") {
      void load().then((l) => {
        if (wait && l && settled(l, wait.messageId)) void finish();
      });
    }
  }, [evt]);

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

  const send = async (text: string) => {
    const body = text.trim();
    if (!body || !session) return;
    setDraft("");
    setFailed(null);
    const mine: CloudMessage = {
      id: `${LOCAL}${Date.now()}`,
      role: "user",
      text: body,
      blocks: [],
      createdAt: Date.now(),
    };
    setLocal((l) => [...l, mine]);
    try {
      const r = await ca.caChatSend(target, body);
      if (r.messageId) setWait({ messageId: r.messageId, since: Date.now() });
      onSent();
      void load();
    } catch (e) {
      setLocal((l) => l.filter((m) => m.id !== mine.id));
      setDraft(body);
      if (isForbidden(msgOf(e))) setLoadErr(msgOf(e));
      else err(e);
    }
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
  // 别处发起的回复也算: 当前会话在工作, 或 (云端没给会话状态时) 账号在忙
  const busyHere = Boolean(wait) || Boolean(cur && isWorking(cur)) || Boolean(activity?.busy && !projects?.some((p) => p.status));
  const liveText = activity?.text || account.activity;
  const forbidden = isForbidden(loadErr) || isForbidden(projErr);
  const shown = mergeLocal(list ?? [], local);
  // 正在工作中: 把实时动态 (思考 / 搜索等), 逐字的正文与工具过程拼成一个临时气泡
  const working: CloudMessage | null = busyHere
    ? (() => {
        const blocks: CloudMessageBlock[] = [
          {
            type: "status",
            state: "working",
            text: liveText || "正在工作中…",
          },
        ];
        for (const t of live?.tools ?? [])
          blocks.push({
            type: "tool",
            name: t.name,
            status: t.status,
            ...(t.summary ? { summary: t.summary } : {}),
          });
        if (live?.text) blocks.push({ type: "markdown", text: live.text });
        return {
          id: live?.messageId ?? WORKING_ID,
          role: "assistant",
          text: live?.text ?? "",
          blocks,
          createdAt: Date.now(),
        };
      })()
    : null;
  const view = working ? [...shown.filter((m) => m.id !== working.id), working] : shown;
  const body = forbidden ? null : !session ? (
    <EmptyState>{projects === null ? "加载会话中" : projErr ? `会话列表取不到: ${projErr}` : "这个账号还没有会话, 新建一个项目对话开始"}</EmptyState>
  ) : list === null ? (
    <EmptyState>加载中</EmptyState>
  ) : loadErr && !view.length ? (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-sm">
      <span className="text-destructive">消息取不到: {friendly(loadErr)}</span>
      <Button size="sm" variant="outline" onClick={() => void load()}>
        重试
      </Button>
    </div>
  ) : !view.length && !busyHere ? (
    <EmptyState>{TXT_CA_NO_MSG}</EmptyState>
  ) : (
    <Messages list={view} waiting={false} streaming={working?.id} />
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader
        back={back}
        title={
          <span className="flex min-w-0 items-center gap-2">
            <AccountAvatar accountId={account.id} mood={busyHere ? "working" : "idle"} size={28} />
            <span className="truncate">{account.email || account.name}</span>
          </span>
        }
        sub={
          <span className="flex items-center gap-2">
            <StatusDot tone={stream === "live" ? "success" : "muted"} live={stream === "live"}>
              {stream === "live" ? "实时" : stream === "connecting" ? "连接中" : "回调"}
            </StatusDot>
            <QuotaBadge q={quota} />
            {account.name !== account.email && <span className="truncate">{account.name}</span>}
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
      <div className="min-h-0 flex-1 overflow-y-auto">
        {forbidden && (
          <div className="p-4">
            <ForbiddenNotice rotating={rotating} onRotate={() => void rotate()} onRetry={() => (setLoadErr(""), setProjErr(""), void loadProjects(), void load())} />
          </div>
        )}
        {body}
        {failed && (
          <div className="px-4 pb-3">
            <Alert variant="destructive">
              <AlertDescription>回复没有完成, {failed.text}</AlertDescription>
            </Alert>
          </div>
        )}
      </div>
      <div className="border-t border-border p-3">
        <PromptInput
          value={draft}
          onValueChange={setDraft}
          onSubmit={(t) => void send(t)}
          busy={Boolean(wait)}
          onStop={() => setWait(null)}
          busyPlaceholder={TXT_CA_WAITING}
          attachments={false}
          placeholder={session ? `发给 ${account.name}` : "先选一个会话"}
          toolbar={<HxoaLink agent={account.name} onPrompt={(p) => setDraft((d) => (d ? `${d}\n\n${p}` : p))} />}
        />
      </div>
      {creating && <TextDialog title="新建项目对话" placeholder="项目名称" onSubmit={createProject} onClose={() => setCreating(false)} />}
    </div>
  );
}
