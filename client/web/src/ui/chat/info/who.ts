import { useChats, usePresence, useUser } from "../../../app/hooks";
import { nav } from "../../../app/router";
import { chats } from "../../../core/chats";
import { MEMO_GROUP } from "../../../core/constants";
import { useCanNotify } from "../NotifyRow";
import { infoPath, type InfoPage, type InfoWho } from "./model";

/** 看这个会话的人是谁 (母号, 群里的身份, 会话形态), 右栏与群信息页按它决定显示什么。 */
export function useInfoWho(channel: string): InfoWho | null {
  useChats();
  const me = useUser();
  const pres = usePresence(channel);
  const canNotify = useCanNotify(channel);
  const meta = chats.meta(channel);
  if (!meta) return null;
  const dm = meta.kind === "dm";
  return {
    accountOwner: me?.role === "owner",
    ...(meta.role ? { role: meta.role } : {}),
    dm,
    room: meta.members !== undefined && !dm,
    mail: meta.view === "mail",
    memo: channel === MEMO_GROUP,
    canNotify,
    hasAgents: Boolean(meta.agents?.length || pres.listening.length),
    signedIn: Boolean(me?.id),
  };
}

export const openInfo = (channel: string, page?: InfoPage | null): void => nav("chat", ...infoPath(channel, page));
