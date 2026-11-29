import { CLOUD_AGENT_POLL_MS, CLOUD_AGENT_WATCH_MAX_MS, type CloudAgent, type CloudAgentGateway, type CloudAgentProject, type CloudAgentStreamEvent, type CloudMessage } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Label } from "@hx/ui/ui/label";
import { Switch } from "@hx/ui/ui/switch";
import { PromptInput } from "@hx/ui/agent";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hx/ui/ui/select";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useVisible } from "../../app/hooks";
import * as ca from "../../core/cloud-agent";
import { EmptyState, PageHeader } from "../kit/Panes";
import { CA_CURRENT, CA_HISTORY, TXT_CA_TIMEOUT, TXT_CA_WAITING } from "./constants";
import { HxoaLink } from "./HxoaLink";
import { Messages } from "./Messages";
import type { StreamState } from "./stream";
import { err } from "./util";

type Waiting = { messageId: string; target: ca.CloudTarget; since: number };
type Streaming = { messageId: string; text: string };

// 一个 Agent 的对话: 当前会话或账号下的项目会话。页面开着时用直连远端事件流 (逐字显示, 落定后重取);
// 直连不可用才按 3 秒经插件取 reply。离开页面的提醒是接入级开关: 开了服务端才把回复推到插件群
export function Conversation({ gateway, agent, back, stream, evt, onNotify }: { gateway: CloudAgentGateway; agent: CloudAgent; back?: () => void; stream: StreamState; evt: CloudAgentStreamEvent | null; onNotify?: (enabled: boolean) => void }) {
  const visible = useVisible();
  const [projects, setProjects] = useState<CloudAgentProject[]>([]);
  const [session, setSession] = useState(CA_CURRENT);
  const [list, setList] = useState<CloudMessage[] | null>(null);
  const [draft, setDraft] = useState("");
  const [wait, setWait] = useState<Waiting | null>(null);
  const [live, setLive] = useState<Streaming | null>(null);
  const [bg, setBg] = useState(Boolean(gateway.notify?.enabled));
  const [bgBusy, setBgBusy] = useState(false);
  useEffect(() => setBg(Boolean(gateway.notify?.enabled)), [gateway.id, gateway.notify?.enabled]);
  const toggleBg = async (v: boolean) => {
    if (bgBusy) return;
    const prev = bg;
    setBg(v);
    setBgBusy(true);
    try {
      const g = await ca.caNotify(gateway.id, v);
      const on = Boolean(g.enabled ?? v);
      setBg(on);
      onNotify?.(on);
    } catch (e) {
      setBg(prev);
      err(e);
    } finally {
      setBgBusy(false);
    }
  };
  const target: ca.CloudTarget =
    session === CA_CURRENT ? { gateway: gateway.id, agentId: agent.id } : { gateway: gateway.id, agentId: agent.id, accountId: agent.accountId, projectId: session };
  const key = `${gateway.id}|${agent.id}|${session}`;
  const load = () => ca.caMessages(target, CA_HISTORY).then(setList, (e) => (setList([]), err(e)));

  useEffect(() => {
    setSession(CA_CURRENT);
    setProjects([]);
    setWait(null);
    setLive(null);
    void ca.caProjects(gateway.id, agent.accountId).then(setProjects, () => setProjects([]));
  }, [gateway.id, agent.id, agent.accountId]);
  useEffect(() => {
    setList(null);
    void load();
  }, [key]);

  // 直连事件流: 本 Agent 的逐字拼进临时气泡 (远端给的可能是增量也可能是全文), 一条落定就重取, 以插件归一过的为准
  useEffect(() => {
    if (!evt || evt.agentId !== agent.id) return;
    if (evt.type === "delta") setLive((s) => (s?.messageId === evt.messageId ? { messageId: s.messageId, text: evt.text.startsWith(s.text) ? evt.text : s.text + evt.text } : { messageId: evt.messageId, text: evt.text }));
    if (evt.type === "message") {
      setLive(null);
      setWait(null);
      void load();
    }
  }, [evt]);

  useEffect(() => {
    if (!wait || !visible || stream === "live") return;
    let alive = true;
    const tick = async () => {
      if (Date.now() - wait.since > CLOUD_AGENT_WATCH_MAX_MS) {
        setWait(null);
        toast.info(TXT_CA_TIMEOUT);
        return;
      }
      try {
        const r = await ca.caReply(wait.target, wait.messageId);
        if (!alive) return;
        if (r.reply) setList((l) => merge(l ?? [], r.reply!));
        if (!r.pending) {
          setWait(null);
          void load();
        }
      } catch {
        // 单次失败不打断, 下一轮再取; 页面关了服务端还在盯
      }
    };
    const t = setInterval(() => void tick(), CLOUD_AGENT_POLL_MS);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [wait, visible, stream]);

  const send = async (text: string) => {
    const body = text.trim();
    if (!body) return;
    setDraft("");
    const local: CloudMessage = { id: `local-${Date.now()}`, role: "user", text: body, blocks: [], createdAt: Date.now() };
    setList((l) => [...(l ?? []), local]);
    try {
      const r = await ca.caSend(target, body);
      if (r.messageId) {
        const t: ca.CloudTarget = { ...target, ...(r.accountId && r.projectId ? { accountId: r.accountId, projectId: r.projectId } : {}) };
        setWait({ messageId: r.messageId, target: t, since: Date.now() });
      } else void load();
    } catch (e) {
      setList((l) => (l ?? []).filter((m) => m.id !== local.id));
      setDraft(body);
      err(e);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader
        back={back}
        title={agent.name}
        sub={
          <span className="flex items-center gap-2">
            <Badge variant="outline" dot={stream === "live" ? "success" : "muted"} live={stream === "live"}>
              {stream === "live" ? "实时" : stream === "connecting" ? "连接中" : "轮询"}
            </Badge>
            {agent.sessionTitle ? `当前会话: ${agent.sessionTitle}` : agent.status}
          </span>
        }
        actions={
          projects.length > 0 && (
            <Select value={session} onValueChange={setSession}>
              <SelectTrigger size="sm" className="max-w-56">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={CA_CURRENT}>当前会话</SelectItem>
                {projects.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.title || p.id}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto">
        {list === null ? <EmptyState>加载中</EmptyState> : list.length === 0 && !wait ? <EmptyState>这个会话还没有消息</EmptyState> : <Messages list={live ? [...list.filter((m) => m.id !== live.messageId), { id: live.messageId, role: "assistant", text: live.text, blocks: [], createdAt: Date.now() }] : list} waiting={Boolean(wait) && !live} streaming={live?.messageId} />}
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
          placeholder={`发给 ${agent.name}`}
          toolbar={
            <>
              <HxoaLink agent={agent.name} onPrompt={(p) => setDraft((d) => (d ? `${d}\n\n${p}` : p))} />
              <Label className="flex items-center gap-1.5 px-1 text-xs text-muted-foreground" title="离开页面后回复好了推到插件群">
                <Switch size="sm" checked={bg} disabled={bgBusy} onCheckedChange={(v) => void toggleBg(v)} />
                后台提醒
              </Label>
            </>
          }
        />
      </div>
    </div>
  );
}

// 轮询拿到的回复先替换同 id 的, 没有就接在后面; 回完再整页重取一次以服务端为准
function merge(list: CloudMessage[], reply: CloudMessage): CloudMessage[] {
  const i = list.findIndex((m) => m.id === reply.id);
  if (i < 0) return [...list, reply];
  const next = list.slice();
  next[i] = reply;
  return next;
}
