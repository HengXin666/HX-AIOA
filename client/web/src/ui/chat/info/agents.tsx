import { agentAccess, kindTitle, type ChatAgent, type ChatMeta, type CtxPollAgent } from "@hx-aioa/protocol";
import { useState } from "react";
import { AgentIcon, KIT_AVATAR_PX } from "../../kit";
import { usePresence, useUser } from "../../../app/hooks";
import { agentBus } from "../../../core/agent-bus";
import { useChatBots, useChatPolls, useFeatured } from "../../../core/ctx";
import { KitQuiet, KitRow, KitRowGroup } from "../../kit";
import { AgentFace } from "../AgentFace";
import { AgentRow } from "../AgentRow";
import { BOTS_EMPTY, CTX_OFF_NOTE, POLL_BY } from "../agent-kinds";
import { CtxBotRow } from "../ProfileParts";
import { BotManage, useTargetNames } from "./BotManage";
import { canManageAgents, targetFallback, targetNameOf, type InfoWho } from "./model";

const POLL_KIND = `${kindTitle("cloud-poll")} · ${POLL_BY}`;

/** 定时巡群的行: 群主 (母号) 点开 Agent 窗口 (接入步骤, 一句话接入, 设置, 数据), 其余人只看。 */
function PollRow({ a, ch, listening, manage, now }: { a: ChatAgent; ch: string; listening: boolean; manage: boolean; now: number }) {
  if (!manage) return <AgentRow a={a} kind={POLL_KIND} listening={listening} />;
  const top = agentAccess(a, now, listening, ch).issues.find((x) => x.level !== "info");
  const open = () => agentBus.emit({ channel: ch, keyId: a.keyId, sourceId: a.sourceId });
  return <AgentRow a={a} kind={POLL_KIND} listening={listening} issue={top && { title: top.title, error: top.level === "error" }} onOpen={open} />;
}

/** 成员看到的定时巡群 (#601): 服务端给的只读名单, 只看不可点; 在听时行尾 "在听", 不在听不标。 */
function MemberPollRow({ p, listening }: { p: CtxPollAgent; listening: boolean }) {
  return <KitRow size="sm" title={p.plugin ? `${p.name} · 插件` : p.name} sub={POLL_KIND} media={<AgentFace sourceId={p.sourceId} name={p.name} size={KIT_AVATAR_PX.sm} />} badges={listening ? [{ text: "在听", tone: "success" }] : []} />;
}

/** 子页 agents (#591): 群里的 Agent 一段, 页头已是标题, 这里只列行; 子号拿不到云 Agent 资料, 按服务端给的只读名单列 (#601)。 */
export function AgentsPage({ meta, who }: { meta: ChatMeta; who: InfoWho }) {
  const ch = meta.channel;
  const pres = usePresence(ch);
  const me = useUser();
  const listening = new Set(pres.listening.map((l) => l.id));
  const off = meta.ctx === false;
  const bots = useChatBots(ch);
  const featured = useFeatured(ch);
  const manage = canManageAgents(who);
  const polls = meta.agents ?? [];
  const shared = useChatPolls(ch);
  const names = polls.length ? [] : (shared ?? []);
  const heard = new Set(pres.listening.map((l) => l.name));
  const ctxs = off ? [] : (bots ?? []);
  const [managing, setManaging] = useState<string | null>(null);
  const targetNames = useTargetNames(ctxs.some((b) => b.target));
  const managed = managing ? ctxs.find((b) => b.id === managing) : undefined;
  const now = Date.now();
  const count = polls.length + names.length + ctxs.length;
  return (
    <div className="flex flex-col gap-3">
      {!count && !off && <KitQuiet icon={<AgentIcon />}>{BOTS_EMPTY}</KitQuiet>}
      <KitRowGroup empty={false}>
        {polls.map((a) => (
          <PollRow key={a.keyId} a={a} ch={ch} listening={listening.has(a.keyId)} manage={manage} now={now} />
        ))}
        {names.map((p) => (
          <MemberPollRow key={p.name} p={p} listening={heard.has(p.name)} />
        ))}
        {ctxs.map((b) => (
          <CtxBotRow key={b.id} channel={ch} bot={b} featured={featured} targetName={b.target ? (targetNameOf(b.target, targetNames) ?? targetFallback(b.target)) : undefined} onManage={b.issuer.id === me?.id ? () => setManaging(b.id) : undefined} />
        ))}
      </KitRowGroup>
      {off && <p className="text-xs text-muted-foreground">{CTX_OFF_NOTE}</p>}
      {managed && <BotManage channel={ch} bot={managed} onClose={() => setManaging(null)} />}
    </div>
  );
}
