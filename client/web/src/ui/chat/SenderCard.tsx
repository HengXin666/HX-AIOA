import { MENTION_AGENT_PREFIX } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@hx/ui/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@hx/ui/ui/popover";
import { AtSign, Copy, MessageCircle, PenLine, Settings2 } from "lucide-react";
import { PATH_DMS, type DmCreated } from "@hx-aioa/protocol";
import { api } from "../../core/auth";
import { nav } from "../../app/router";
import { useState, type MouseEvent } from "react";
import { toast } from "sonner";
import { groupOf, type Message } from "../../core/chats";
import { chats } from "../../core/chats";
import { composeBus } from "../../core/compose-bus";
import { agentBus } from "../../core/agent-bus";
import { KitAvatar } from "../kit";
import { CHAT_AVATAR_PX } from "../chat-view/model";
import { AgentFace } from "./AgentFace";
import { agentStatus } from "./agent-status";
import { SenderFacts } from "./SenderFacts";
import { SenderEditDialog } from "./SenderEdit";
import { faces } from "../../core/faces";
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
    toast.error(e instanceof Error ? e.message : String(e));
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

/**
 * 消息左边的头像 (仿 QQ): 点一下出资料卡 (头像, 名字, 身份, 本群发言与共同群, Agent 的可读群与下次触发, @TA / 复制名字 / Agent 设置);
 * 右键出头像自己的菜单, 不会被当成右键消息。
 */
export function SenderAvatar({ m, mine, name }: { m: Message; mine: boolean; name: string }) {
  useFaces();
  const [menu, setMenu] = useState(false);
  const [editing, setEditing] = useState(false);
  // 主人改系统发送者与云 Agent 的名字与头像 (对照安卓 ChatProfile "名字与头像")
  const canEdit = useUser()?.role === "owner" && Boolean(faces.sender(m.source.id));
  const who = whoOf(m, mine);
  const ch = groupOf(m) ?? "";
  const at = () => who.mention && composeBus.emit({ channel: ch, name, id: who.mention });
  const copy = () => void navigator.clipboard.writeText(name).then(() => toast.success("已复制名字"));
  const dm = who.kind === "user" && who.mention ? () => void openDm(who.mention!) : undefined;
  const uid = faces.uidOf(m);
  const face0 =
    who.kind === "agent" ? (
      <AgentFace sourceId={m.source.id} name={name} size={CHAT_AVATAR_PX} />
    ) : uid ? (
      <PersonAvatar uid={uid} name={name} size={CHAT_AVATAR_PX} />
    ) : (
      <KitAvatar face={{ kind: "other", photo: faces.sender(m.source.id)?.avatar }} name={name} size={CHAT_AVATAR_PX} />
    );
  const onContext = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setMenu(true);
  };
  return (
    <Popover>
      <DropdownMenu open={menu} onOpenChange={setMenu}>
        <PopoverTrigger asChild>
          <DropdownMenuTrigger asChild>
            <button type="button" aria-label={`${name} 的资料`} onContextMenu={onContext} onPointerDown={(e) => e.button === 0 && e.preventDefault()} className="rounded-full transition-transform hover:scale-105 active:scale-95 focus-visible:ring-2 focus-visible:ring-ring">
              {face0}
            </button>
          </DropdownMenuTrigger>
        </PopoverTrigger>
        <DropdownMenuContent align={mine ? "end" : "start"}>
          {who.mention && !mine && (
            <DropdownMenuItem onSelect={at}>
              <AtSign />@{name}
            </DropdownMenuItem>
          )}
          {dm && (
            <DropdownMenuItem onSelect={dm}>
              <MessageCircle />
              私聊
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={copy}>
            <Copy />
            复制名字
          </DropdownMenuItem>
          {who.kind === "agent" && (
            <DropdownMenuItem onSelect={() => who.agentKey && agentBus.emit({ channel: ch, keyId: who.agentKey })}>
              <Settings2 />
              Agent 设置
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <PopoverContent align={mine ? "end" : "start"} side="right" className="aioa-fade w-80 p-0">
        <div className="flex items-center gap-3 border-b border-border p-4">
          <span className="shrink-0 scale-125 pl-1">{face0}</span>
          <div className="min-w-0 pl-2">
            <p className="truncate text-base font-semibold text-foreground">{name}</p>
            <p className="truncate text-xs text-muted-foreground">{who.sub}</p>
          </div>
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
            <Button size="sm" variant="outline" className="flex-1" onClick={() => who.agentKey && agentBus.emit({ channel: ch, keyId: who.agentKey })}>
              <Settings2 />
              Agent 设置
            </Button>
          )}
          {canEdit && (
            <Button size="sm" variant="outline" className="flex-1" onClick={() => setEditing(true)}>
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
      {canEdit && <SenderEditDialog sid={editing ? m.source.id : null} onClose={() => setEditing(false)} />}
    </Popover>
  );
}
