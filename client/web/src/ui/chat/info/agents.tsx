import { agentAccess, type ChatMeta } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Item, ItemContent, ItemGroup, ItemMedia, ItemMeta, ItemTitle } from "@hx/ui/ui/item";
import { Bot, ChevronRight, KeyRound } from "lucide-react";
import type { ReactNode } from "react";
import { usePresence } from "../../../app/hooks";
import { agentBus } from "../../../core/agent-bus";
import { CLOUD_AGENT_LABEL } from "../../../core/constants";
import { TXT_AGENT_INTRO } from "../../agent/onboard-text";
import { KitAvatar, KitBlock, KitQuiet } from "../../kit";
import { AgentRow } from "../AgentRow";
import { CtxBots } from "../ProfileParts";
import { canManageAgents, type InfoWho } from "./model";

const CLOUD_HINT = "定时巡群: 群主用群密钥接入, 定时看群消息并回复; 接入在输入框 + 菜单";

/** 群主 (母号) 的定时巡群云 Agent (#185 #201 #534): 点一行打开 Agent 窗口 (接入步骤, 一句话接入, 设置, 数据); 接入只在输入卡 + 菜单。 */
function Manage({ meta, listening }: { meta: ChatMeta; listening: Set<string> }) {
  const ch = meta.channel;
  const list = meta.agents ?? [];
  const now = Date.now();
  return (
    <KitBlock title={CLOUD_AGENT_LABEL} icon={<Bot />} count={list.length} hint={CLOUD_HINT}>
      {!list.length && <KitQuiet icon={<Bot />}>还没有定时巡群的云 Agent。在输入框 + 菜单里 "接入 Agent", 把一句话发给它即可。</KitQuiet>}
      <ItemGroup className="-mx-2">
        {list.map((a, i) => {
          const on = listening.has(a.keyId);
          const top = agentAccess(a, now, on, ch).issues.find((x) => x.level !== "info");
          const open = () => agentBus.emit({ channel: ch, keyId: a.keyId, sourceId: a.sourceId });
          return (
            <Item key={a.sourceId} role="button" tabIndex={0} title="Agent 设置" className="flex-col items-stretch gap-1" onClick={open} onKeyDown={(e) => e.key === "Enter" && open()}>
              <span className="flex w-full items-center gap-1">
                <AgentRow a={a} index={i} listening={on} />
                <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
              </span>
              {top && <span className={`rounded-md px-2 py-1 text-xs ${top.level === "error" ? "bg-destructive/10 text-destructive" : "bg-warning/10 text-foreground"}`}>{top.title}</span>}
            </Item>
          );
        })}
      </ItemGroup>
    </KitBlock>
  );
}

/** 其余人: 主人视图有完整资料时列资料, 子号只能从 presence 看到谁在听。 */
function Listening({ meta, listening, names }: { meta: ChatMeta; listening: Set<string>; names: string[] }) {
  const list = meta.agents ?? [];
  return (
    <KitBlock title={CLOUD_AGENT_LABEL} icon={<Bot />} count={list.length || names.length} hint={CLOUD_HINT}>
      {!list.length && !names.length && <KitQuiet icon={<Bot />}>{TXT_AGENT_INTRO}</KitQuiet>}
      <ItemGroup className="-mx-2">
        {list.map((a, i) => (
          <Item key={a.keyId}>
            <AgentRow a={a} index={i} listening={listening.has(a.keyId)} />
          </Item>
        ))}
        {!list.length &&
          names.map((n) => (
            <Item key={n} size="sm">
              <ItemMedia>
                <KitAvatar face={{ kind: "agent", brand: true }} name={n} size="sm" />
              </ItemMedia>
              <ItemContent>
                <ItemTitle>{n}</ItemTitle>
              </ItemContent>
              <ItemMeta>
                <Badge variant="outline" dot="success">
                  在听
                </Badge>
              </ItemMeta>
            </Item>
          ))}
      </ItemGroup>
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
  <KitBlock title={title} icon={<KeyRound />} hint="成员电脑上的 Codex, Claude Code 等, 与用户触发的云 Agent; 都用外接令牌读这个群">
    {children}
  </KitBlock>
);

/** 子页 ext: 本地 Agent (我的本地 Agent 一键颁发, 在读列表, 群主关读取时的说明)。 */
export function ExtPage({ meta }: { meta: ChatMeta }) {
  return <CtxBots channel={meta.channel} off={meta.ctx === false} Frame={ExtFrame} />;
}

