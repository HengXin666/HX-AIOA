import { CLOUD_AGENT_POLL_MS, CLOUD_AGENT_WATCH_MAX_MS, type CloudAgent, type CloudAgentProject, type CloudMessage } from "@hx-aioa/protocol";
import { PromptInput } from "@hx/ui/agent";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hx/ui/ui/select";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useVisible } from "../../app/hooks";
import * as ca from "../../core/cloud-agent";
import { EmptyState, PageHeader } from "../kit/Panes";
import { CA_CURRENT, CA_HISTORY, TXT_CA_TIMEOUT, TXT_CA_WAITING, TXT_CA_WATCHED } from "./constants";
import { HxoaLink } from "./HxoaLink";
import { Messages } from "./Messages";
import { err } from "./util";

type Waiting = { messageId: string; target: ca.CloudTarget; since: number };

// 一个 Agent 的对话: 当前会话或账号下的项目会话; 发送后页面开着就按 3 秒轮询 reply, 关了由服务端盯回复推到插件群
export function Conversation({ gateway, agent, back }: { gateway: string; agent: CloudAgent; back?: () => void }) {
  const visible = useVisible();
  const [projects, setProjects] = useState<CloudAgentProject[]>([]);
  const [session, setSession] = useState(CA_CURRENT);
  const [list, setList] = useState<CloudMessage[] | null>(null);
  const [draft, setDraft] = useState("");
  const [wait, setWait] = useState<Waiting | null>(null);
  const target: ca.CloudTarget =
    session === CA_CURRENT ? { gateway, agentId: agent.id } : { gateway, agentId: agent.id, accountId: agent.accountId, projectId: session };
  const key = `${gateway}|${agent.id}|${session}`;
  const load = () => ca.caMessages(target, CA_HISTORY).then(setList, (e) => (setList([]), err(e)));

  useEffect(() => {
    setSession(CA_CURRENT);
    setProjects([]);
    setWait(null);
    void ca.caProjects(gateway, agent.accountId).then(setProjects, () => setProjects([]));
  }, [gateway, agent.id, agent.accountId]);
  useEffect(() => {
    setList(null);
    void load();
  }, [key]);

  useEffect(() => {
    if (!wait || !visible) return;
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
  }, [wait, visible]);

  const send = async (text: string) => {
    const body = text.trim();
    if (!body) return;
    setDraft("");
    const local: CloudMessage = { id: `local-${Date.now()}`, role: "user", text: body, blocks: [], createdAt: Date.now() };
    setList((l) => [...(l ?? []), local]);
    try {
      const r = await ca.caSend(target, body);
      if (r.watch) toast.success(TXT_CA_WATCHED);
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
        sub={agent.sessionTitle ? `当前会话: ${agent.sessionTitle}` : agent.status}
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
        {list === null ? <EmptyState>加载中</EmptyState> : list.length === 0 && !wait ? <EmptyState>这个会话还没有消息</EmptyState> : <Messages list={list} waiting={Boolean(wait)} />}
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
          toolbar={<HxoaLink agent={agent.name} onPrompt={(p) => setDraft((d) => (d ? `${d}\n\n${p}` : p))} />}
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
