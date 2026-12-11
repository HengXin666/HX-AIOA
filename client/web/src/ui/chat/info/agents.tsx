import { agentAccess, kindTitle, type ChatAgent, type ChatMeta } from "@hx-aioa/protocol";
import { AgentIcon } from "../../kit";
import { usePresence } from "../../../app/hooks";
import { agentBus } from "../../../core/agent-bus";
import { useChatBots, useFeatured } from "../../../core/ctx";
import { KitAvatar, KitBlock, KitQuiet, KitRow, KitRowGroup } from "../../kit";
import { AgentRow } from "../AgentRow";
import { BOTS_EMPTY, BOTS_TITLE, CTX_OFF_NOTE, POLL_BY } from "../agent-kinds";
import { CtxBotRow } from "../ProfileParts";
import { canManageAgents, type InfoWho } from "./model";

const HINT = "接入在输入框左边的 +";
const POLL_KIND = `${kindTitle("cloud-poll")} · ${POLL_BY}`;

/** 定时巡群的行: 群主 (母号) 点开 Agent 窗口 (接入步骤, 一句话接入, 设置, 数据), 其余人只看。 */
function PollRow({ a, ch, listening, manage, now }: { a: ChatAgent; ch: string; listening: boolean; manage: boolean; now: number }) {
  if (!manage) return <AgentRow a={a} kind={POLL_KIND} listening={listening} />;
  const top = agentAccess(a, now, listening, ch).issues.find((x) => x.level !== "info");
  const open = () => agentBus.emit({ channel: ch, keyId: a.keyId, sourceId: a.sourceId });
  return <AgentRow a={a} kind={POLL_KIND} listening={listening} issue={top && { title: top.title, error: top.level === "error" }} onOpen={open} />;
}

/** 子页 agents (#591): 群里的 Agent 一段, 定时巡群与外接令牌的都在里面, 每行次行写种类与谁接入; 子号拿不到云 Agent 资料时按在听的名字列。 */
export function AgentsPage({ meta, who }: { meta: ChatMeta; who: InfoWho }) {
  const ch = meta.channel;
  const pres = usePresence(ch);
  const listening = new Set(pres.listening.map((l) => l.id));
  const off = meta.ctx === false;
  const bots = useChatBots(ch);
  const featured = useFeatured(ch);
  const manage = canManageAgents(who);
  const polls = meta.agents ?? [];
  const heard = polls.length ? [] : pres.listening.map((l) => l.name);
  const ctxs = off ? [] : (bots ?? []);
  const now = Date.now();
  const count = polls.length + heard.length + ctxs.length;
  return (
    <KitBlock title={BOTS_TITLE} icon={<AgentIcon />} count={count} hint={HINT}>
      {!count && !off && <KitQuiet icon={<AgentIcon />}>{BOTS_EMPTY}</KitQuiet>}
      <KitRowGroup empty={false}>
        {polls.map((a) => (
          <PollRow key={a.keyId} a={a} ch={ch} listening={listening.has(a.keyId)} manage={manage} now={now} />
        ))}
        {heard.map((n) => (
          <KitRow key={n} size="sm" title={n} sub={POLL_KIND} media={<KitAvatar face={{ kind: "agent", brand: true }} name={n} size="sm" />} badges={[{ text: "在听", tone: "success" }]} />
        ))}
        {ctxs.map((b) => (
          <CtxBotRow key={b.id} channel={ch} bot={b} featured={featured} />
        ))}
      </KitRowGroup>
      {off && <p className="text-xs text-muted-foreground">{CTX_OFF_NOTE}</p>}
    </KitBlock>
  );
}
