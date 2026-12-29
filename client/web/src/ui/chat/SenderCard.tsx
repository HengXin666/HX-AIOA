import { faceShown } from "../../core/avatar-state-model";
import { CTX_MENTION_PREFIX, CTX_SOURCE_TYPE, MENTION_AGENT_PREFIX, POINT_AVATAR_LONG, kindTitle, senderLook } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@hx/ui/ui/popover";
import { AtSign, Copy, ImageUp, MessageCircle, PenLine, Settings2 } from "lucide-react";
import { PATH_DMS, type DmCreated } from "@hx-aioa/protocol";
import { api } from "../../core/auth";
import { nav } from "../../app/router";
import { useState } from "react";
import { kitCopy, kitToast } from "../kit/feedback";
import { groupOf, type Message } from "../../core/chats";
import { chats } from "../../core/chats";
import { composeBus } from "../../core/compose-bus";
import { agentBus } from "../../core/agent-bus";
import { KitAvatar, KitEntityHead, lookFace, useKitImagePicker } from "../kit";
import { useKitMenu, type KitMenuItem } from "../kit/KitMenu";
import { chatAvatarPx } from "../chat-view/model";
import { useChatLook } from "../../core/appearance";
import { useLongPress } from "../chat-view/useLongPress";
import { AgentFace } from "./AgentFace";
import { agentStatus } from "./agent-status";
import { SenderFacts } from "./SenderFacts";
import { BotEditDialog, SenderEditDialog } from "./SenderEdit";
import { BotManage } from "./info/BotManage";
import { faces } from "../../core/faces";
import { useChatBots } from "../../core/ctx";
import { saveFace, type FaceTarget } from "../../core/face-save";
import { useFaces, useUser } from "../../app/hooks";
import { PersonAvatar } from "../people/PersonAvatar";

const USER_PREFIX = "user:";

/** 和这个人单聊 (#133, 与安卓同一个接口): 没有就建, 建好打开。 */
export async function openDm(peer: string): Promise<void> {
  try {
    const r = await api<DmCreated>(PATH_DMS, { method: "POST", body: JSON.stringify({ peer }) });
    await chats.loadChats().catch(() => undefined);
    nav("chat", r.chat.channel);
  } catch (e) {
    kitToast.error(e instanceof Error ? e.message : String(e));
  }
}

type Who = { kind: "me" | "user" | "agent" | "source"; mention?: string; sub: string; agentIndex?: number; agentKey?: string };

function whoOf(m: Message, mine: boolean): Who {
  const ch = groupOf(m) ?? "";
  const agents = chats.meta(ch)?.agents ?? [];
  const i = agents.findIndex((a) => a.sourceId === m.source.id);
  if (i >= 0) {
    const a = agents[i]!;
    return { kind: "agent", mention: MENTION_AGENT_PREFIX + a.keyId, sub: `Agent · ${agentStatus(a, false).line}`, agentIndex: i, agentKey: a.keyId };
  }
  if (mine) return { kind: "me", sub: "我" };
  const uid = m.by ?? (m.source.id.startsWith(USER_PREFIX) ? m.source.id.slice(USER_PREFIX.length) : undefined);
  if (uid) return { kind: "user", mention: uid, sub: "群成员" };
  return { kind: "source", sub: `推送来源 · ${m.source.id}` };
}

/** 系统来源与认不出的来源 (#859, 切点 ui.sender.face): 登记表里的图标是服务端最新的, 消息上的是发出时的。 */
function sourceLook(m: Message) {
  const s = faces.sender(m.source.id);
  return senderLook({ sid: m.source.id, icon: s?.icon ?? m.source.icon, type: m.source.type, image: s?.avatar });
}

/**
 * 消息左边的头像 (仿 QQ): 点一下出资料卡 (头像, 名字, 身份, 本群发言与共同群, Agent 的可读群与下次触发, @TA / 复制名字 / Agent 设置);
 * 能管的 Agent (#1252) 点一下直接进设置: 我接入的开管理弹层 (同群资料行), 主人点定时巡群开 Agent 设置; 长按仍是 @TA。
 * 右键出头像自己的菜单, 不会被当成右键消息。
 */
// size: 内联对话里每段用小头像 (#861)
export function SenderAvatar({ m, mine, name, size }: { m: Message; mine: boolean; name: string; size?: number }) {
  useFaces();
  const menu = useKitMenu();
  const [editing, setEditing] = useState<"" | "open" | "name">("");
  const [card, setCard] = useState(false);
  const [managing, setManaging] = useState(false);
  const user = useUser();
  const ch = groupOf(m) ?? "";
  // 接入的 Agent (#757): 资料卡同安卓 BotCard, 写种类与谁接入, 收 @ 的给 @TA; 能不能改只看服务端在读名单的 canEdit (切点 agent.grant.profile, core 只有创建者)
  const bots = useChatBots(ch);
  const ctxBot = m.source.type === CTX_SOURCE_TYPE ? bots?.find((b) => b.id === m.source.id) : undefined;
  const who: Who = ctxBot ? { kind: "source", ...(ctxBot.canMention ? { mention: ctxBot.id } : {}), sub: `${kindTitle(ctxBot.kind)} · ${ctxBot.issuer.name} 接入` } : whoOf(m, mine);
  const bot = ctxBot?.canEdit ? ctxBot : undefined;
  // 主人改系统发送者与定时巡群的名字与头像 (对照安卓 ChatProfile "名字与头像")
  const canEdit = user?.role === "owner" && Boolean(faces.sender(m.source.id));
  // 我接入的 (同群资料行 mine, 服务端只让颁发人管)
  const myBot = ctxBot && user && ctxBot.issuer.id === user.id ? ctxBot : undefined;
  const editable = canEdit || Boolean(bot);
  const picker = useKitImagePicker();
  const faceTarget: FaceTarget = bot ? { kind: "bot", channel: ch, id: bot.id.slice(CTX_MENTION_PREFIX.length) } : { kind: "sender", sid: m.source.id };
  // 菜单里的 "更换头像" 与 KitAvatarEdit 同一条管线 (image.md): 选图裁圆, 上传, 改资料
  const changeFace = async () => {
    const [img] = await picker.pick({ crop: "avatar" }).catch(() => []);
    if (!img) return;
    await saveFace(faceTarget, img).then(
      () => kitToast.success("头像已更新"),
      (e: unknown) => kitToast.error(`没换成: ${e instanceof Error ? e.message : String(e)}`),
    );
    URL.revokeObjectURL(img.preview);
  };
  const at = () => who.mention && composeBus.emit({ channel: ch, name, id: who.mention });
  // 切点 ui.chat.avatar.long 的 core (#689): 长按别人的头像直接 @ 他, 自己与推送来源不 @ (同右键菜单的 "@名字")
  const long = useLongPress(who.mention && !mine ? at : undefined);
  const copy = () => void kitCopy(name, "已复制名字");
  const dm = who.kind === "user" && who.mention ? () => void openDm(who.mention!) : undefined;
  const uid = faces.uidOf(m);
  // 头像大小随消息行排法 (Multica 28, QQ 36); 内联对话给了 size 就用它
  const look = chatAvatarPx(useChatLook());
  const px = size ?? look;
  const face0 =
    // 定时巡群与外接令牌都画服务端解析好的头像 (#711), 与 @ 候选, 右栏, 群资料同一个字段
    who.kind === "agent" || (m.source.type === CTX_SOURCE_TYPE && ch) ? (
      <AgentFace channel={ch} sourceId={m.source.id} name={name} size={px} />
    ) : uid ? (
      <PersonAvatar uid={uid} name={name} size={px} />
    ) : (
      <KitAvatar face={lookFace(sourceLook(m), undefined, faceShown(faces.sender(m.source.id)))} name={name} size={px} />
    );
  const agentSettings = () => who.agentKey && agentBus.emit({ channel: ch, keyId: who.agentKey });
  // 点头像直接进设置 (#1252): 定时巡群只有主人管 (同群资料 canManageAgents)
  const settings = myBot ? () => setManaging(true) : who.kind === "agent" && user?.role === "owner" ? agentSettings : undefined;
  // 头像自己的菜单 (context-menu.md): 右键在指针处, 不会被当成右键消息
  const items = (): KitMenuItem[] => [
    { label: `@${name}`, icon: AtSign, hidden: !who.mention || mine, onSelect: at },
    { label: "私聊", icon: MessageCircle, hidden: !dm, onSelect: () => dm?.() },
    { label: "复制名字", icon: Copy, onSelect: copy },
    { label: "Agent 设置", icon: Settings2, hidden: who.kind !== "agent" && !myBot, onSelect: () => (settings ?? agentSettings)() },
    "sep",
    { label: "修改名称", icon: PenLine, hidden: !editable, onSelect: () => setEditing("name") },
    { label: "更换头像", icon: ImageUp, hidden: !editable, onSelect: () => void changeFace() },
  ];
  return (
    <Popover open={card} onOpenChange={(o) => (o && settings ? settings() : setCard(o))}>
      <PopoverTrigger asChild>
        <button type="button" aria-label={settings ? `${name} 的设置` : `${name} 的资料`} title={settings ? (who.mention && !mine ? "点击进设置, 长按 @TA" : "点击进设置") : who.mention && !mine ? "点击看资料, 长按 @TA" : undefined} data-point={POINT_AVATAR_LONG} onContextMenu={menu.open(items)} {...long} className="rounded-full transition-transform hover:scale-105 active:scale-95 focus-visible:ring-2 focus-visible:ring-ring">
          {face0}
        </button>
      </PopoverTrigger>
      {menu.node}
      <PopoverContent align={mine ? "end" : "start"} side="right" className="aioa-fade w-80 p-0">
        <div className="border-b border-border p-4">
          <KitEntityHead avatar={face0} name={name} sub={who.sub} />
        </div>
        <SenderFacts m={m} channel={ch} uid={who.kind === "user" ? who.mention : undefined} agentIndex={who.agentIndex} />
        <div className="flex flex-wrap gap-2 px-4 pb-4">
          {who.mention && !mine && (
            <Button size="sm" className="flex-1" onClick={at}>
              <AtSign />
              @TA
            </Button>
          )}
          {dm && (
            <Button size="sm" variant="outline" className="flex-1" onClick={dm}>
              <MessageCircle />
              私聊
            </Button>
          )}
          {who.kind === "agent" && (
            <Button size="sm" variant="outline" className="flex-1" onClick={agentSettings}>
              <Settings2 />
              Agent 设置
            </Button>
          )}
          {editable && (
            <Button size="sm" variant="outline" className="flex-1" onClick={() => setEditing("open")}>
              <PenLine />
              名字与头像
            </Button>
          )}
          <Button size="sm" variant="outline" className="flex-1" onClick={copy}>
            <Copy />
            复制名字
          </Button>
        </div>
      </PopoverContent>
      {myBot && managing && <BotManage channel={ch} bot={myBot} onClose={() => setManaging(false)} />}
      {bot && <BotEditDialog channel={ch} bot={editing ? bot : null} rename={editing === "name"} onClose={() => setEditing("")} />}
      {canEdit && !bot && <SenderEditDialog sid={editing ? m.source.id : null} onClose={() => setEditing("")} />}
    </Popover>
  );
}
