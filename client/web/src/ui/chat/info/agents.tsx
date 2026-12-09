import { agentAccess, type ChatMeta } from "@hx-aioa/protocol";
import { KeyRound } from "lucide-react";
import { AgentIcon } from "../../kit";
import type { ReactNode } from "react";
import { usePresence } from "../../../app/hooks";
import { agentBus } from "../../../core/agent-bus";
import { CLOUD_AGENT_LABEL } from "../../../core/constants";
import { TXT_AGENT_INTRO } from "../../agent/onboard-text";
import { KitAvatar, KitBlock, KitQuiet, KitRow, KitRowGroup } from "../../kit";
import { AgentRow } from "../AgentRow";
import { CtxBots } from "../ProfileParts";
import { canManageAgents, type InfoWho } from "./model";

const CLOUD_HINT = "定时巡群: 群主用群密钥接入, 定时看群消息并回复; 接入在输入框左边的 +";

/** 群主 (母号) 的定时巡群云 Agent (#185 #201 #534): 点一行打开 Agent 窗口 (接入步骤, 一句话接入, 设置, 数据); 接入在输入卡 + 与群成员的 +。 */
function Manage({ meta, listening }: { meta: ChatMeta; listening: Set<string> }) {
  const ch = meta.channel;
  const list = meta.agents ?? [];
  const now = Date.now();
  return (
    <KitBlock title={CLOUD_AGENT_LABEL} icon={<AgentIcon />} count={list.length} hint={CLOUD_HINT}>
      {!list.length && <KitQuiet icon={<AgentIcon />}>还没有定时巡群的云 Agent。在会话输入框左边的 + 里接入, 把一句话发给它即可。</KitQuiet>}
      <KitRowGroup empty={false}>
        {list.map((a) => {
          const on = listening.has(a.keyId);
          const top = agentAccess(a, now, on, ch).issues.find((x) => x.level !== "info");
          const open = () => agentBus.emit({ channel: ch, keyId: a.keyId, sourceId: a.sourceId });
          return <AgentRow key={a.sourceId} a={a} listening={on} issue={top && { title: top.title, error: top.level === "error" }} onOpen={open} />;
        })}
      </KitRowGroup>
    </KitBlock>
  );
}

/** 其余人: 主人视图有完整资料时列资料, 子号只能从 presence 看到谁在听。 */
function Listening({ meta, listening, names }: { meta: ChatMeta; listening: Set<string>; names: string[] }) {
  const list = meta.agents ?? [];
  return (
    <KitBlock title={CLOUD_AGENT_LABEL} icon={<AgentIcon />} count={list.length || names.length} hint={CLOUD_HINT}>
      {!list.length && !names.length && <KitQuiet icon={<AgentIcon />}>{TXT_AGENT_INTRO}</KitQuiet>}
      <KitRowGroup empty={false}>
        {list.map((a) => (
          <AgentRow key={a.keyId} a={a} listening={listening.has(a.keyId)} />
        ))}
        {!list.length &&
          names.map((n) => (
            <KitRow key={n} size="sm" title={n} media={<KitAvatar face={{ kind: "agent", brand: true }} name={n} size="sm" />} badges={[{ text: "在听", tone: "success" }]} />
          ))}
      </KitRowGroup>
    </KitBlock>
  );
}

/** 子页 agents: 云 Agent。 */
export function AgentsPage({ meta, who }: { meta: ChatMeta; who: InfoWho }) {
  const pres = usePresence(meta.channel);
  const listening = new Set(pres.listening.map((l) => l.id));
  if (canManageAgents(who)) return <Manage meta={meta} listening={listening} />;
  return <Listening meta={meta} listening={listening} names={pres.listening.map((l) => l.name)} />;
}

const ExtFrame = ({ title, children }: { title: string; children: ReactNode }) => (
  <KitBlock title={title} icon={<KeyRound />} hint="本地 Agent 与临时叫来的云 Agent">
    {children}
  </KitBlock>
);

/** 子页 ext: 读这个群的 Agent (按种类标, 我接入的可结束, 群主关读取时的说明)。 */
export function ExtPage({ meta }: { meta: ChatMeta }) {
  return <CtxBots channel={meta.channel} off={meta.ctx === false} Frame={ExtFrame} />;
}

