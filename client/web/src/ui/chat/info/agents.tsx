import { agentAccess, ctxSourceId, kindTitle, type ChatAgent, type ChatMeta, type CtxPollAgent } from "@hx-aioa/protocol";
import { Pencil } from "lucide-react";
import { useState, type ReactNode } from "react";
import { AgentIcon, KIT_AVATAR_PX } from "../../kit";
import { usePresence, useUser } from "../../../app/hooks";
import { agentBus } from "../../../core/agent-bus";
import { useChatBots, useChatPolls } from "../../../core/ctx";
import { KitQuiet, KitRow, KitRowGroup } from "../../kit";
import { AgentFaceView } from "../AgentFace";
import { useKitMenu } from "../../kit/KitMenu";
import { SenderEditDialog } from "../SenderEdit";
import { AgentRow } from "../AgentRow";
import { BOTS_EMPTY, CTX_OFF_NOTE, POLL_BY } from "../agent-kinds";
import { CtxBotRow } from "../ProfileParts";
import { BotManage, useTargetNames } from "./BotManage";
import { canManageAgents, targetFallback, targetNameOf, type InfoWho } from "./model";
import { PushKey } from "../connect/ConnectSettings";

const POLL_KIND = `${kindTitle("cloud-poll")} · ${POLL_BY}`;

/** 定时巡群的行: 群主 (母号) 点开 Agent 窗口 (接入步骤, 一句话接入, 设置, 数据), 其余人只看。 */
function PollRow({ a, ch, listening, manage, now }: { a: ChatAgent; ch: string; listening: boolean; manage: boolean; now: number }) {
  if (!manage) return <AgentRow channel={ch} a={a} kind={POLL_KIND} listening={listening} />;
  const top = agentAccess(a, now, listening, ch).issues.find((x) => x.level !== "info");
  const open = () => agentBus.emit({ channel: ch, keyId: a.keyId, sourceId: a.sourceId });
  return <AgentRow channel={ch} a={a} kind={POLL_KIND} listening={listening} issue={top && { title: top.title, error: top.level === "error" }} onOpen={open} />;
}

/** 成员看到的定时巡群 (#601): 服务端给的只读名单, 只看不可点; 在听时行尾 "在听", 不在听不标。 */
function MemberPollRow({ p, listening }: { p: CtxPollAgent; listening: boolean }) {
  return <KitRow size="sm" title={p.plugin ? `${p.name} · 插件` : p.name} sub={POLL_KIND} media={<AgentFaceView face={p.face} name={p.name} size={KIT_AVATAR_PX.sm} />} badges={listening ? [{ text: "在听", tone: "success" }] : []} />;
}

/** 每种 Agent 都能改名换头像 (#745, 切点 ui.agent.face): 行右键 → 改名与头像, 存服务端发送者资料 (alias / avatar), 各端同步; 只有主人能改 */
function FaceMenu({ sid, edit, menu, children }: { sid: string; edit: ((sid: string) => void) | null; menu: ReturnType<typeof useKitMenu>; children: ReactNode }) {
  if (!edit) return <>{children}</>;
  return <div onContextMenu={menu.open([{ label: "改名与头像", icon: Pencil, onSelect: () => edit(sid) }])}>{children}</div>;
}

/** 子页 agents (#591): 群里的 Agent 一段, 页头已是标题, 这里只列行; 子号拿不到云 Agent 资料, 按服务端给的只读名单列 (#601)。 */
export function AgentsPage({ meta, who }: { meta: ChatMeta; who: InfoWho }) {
  const ch = meta.channel;
  const pres = usePresence(ch);
  const me = useUser();
  const listening = new Set(pres.listening.map((l) => l.id));
  const off = meta.ctx === false;
  const bots = useChatBots(ch);
  const manage = canManageAgents(who);
  const polls = meta.agents ?? [];
  const shared = useChatPolls(ch);
  const names = polls.length ? [] : (shared ?? []);
  const heard = new Set(pres.listening.map((l) => l.name));
  const ctxs = off ? [] : (bots ?? []);
  const [managing, setManaging] = useState<string | null>(null);
  const [facing, setFacing] = useState<string | null>(null);
  const menu = useKitMenu("w-44");
  const edit = me?.role === "owner" ? setFacing : null;
  const targetNames = useTargetNames(ctxs.some((b) => b.target));
  const managed = managing ? ctxs.find((b) => b.id === managing) : undefined;
  const now = Date.now();
  const count = polls.length + names.length + ctxs.length;
  return (
    <div className="flex flex-col gap-3">
      {!count && !off && <KitQuiet icon={<AgentIcon />}>{BOTS_EMPTY}</KitQuiet>}
      <KitRowGroup empty={false}>
        {polls.map((a) => (
          <FaceMenu key={a.keyId} sid={a.sourceId} edit={edit} menu={menu}>
            <PollRow a={a} ch={ch} listening={listening.has(a.keyId)} manage={manage} now={now} />
          </FaceMenu>
        ))}
        {names.map((p) => (
          <FaceMenu key={p.name} sid={p.sourceId} edit={edit} menu={menu}>
            <MemberPollRow p={p} listening={heard.has(p.name)} />
          </FaceMenu>
        ))}
        {ctxs.map((b) => (
          <FaceMenu key={b.id} sid={ctxSourceId(b.id)} edit={edit} menu={menu}>
          <CtxBotRow channel={ch} bot={b} targetName={b.target ? (targetNameOf(b.target, targetNames) ?? targetFallback(b.target)) : undefined} onManage={b.issuer.id === me?.id ? () => setManaging(b.id) : undefined} />
          </FaceMenu>
        ))}
      </KitRowGroup>
      {off && <p className="text-xs text-muted-foreground">{CTX_OFF_NOTE}</p>}
      {/* 消息推送 (#745) 不是接入 Agent, 从接入窗口挪到这里 (#851 盲审): 脚本带一把只能发消息的凭据推到你这里, 只有主账号有 */}
      {who.accountOwner && (
        <section className="flex flex-col gap-1 pt-2" data-info-push="">
          <h3 className="text-sm font-semibold text-foreground">消息推送</h3>
          <PushKey />
        </section>
      )}
      {menu.node}
      <SenderEditDialog sid={facing} onClose={() => setFacing(null)} />
      {managed && <BotManage channel={ch} bot={managed} onClose={() => setManaging(null)} />}
    </div>
  );
}
