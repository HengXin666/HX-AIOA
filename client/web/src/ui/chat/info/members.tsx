import { MEMBERS_DEFAULT_LIMIT, PATH_CHAT_MEMBERS, PATH_CHAT_PRESENCE, QUERY_CURSOR, QUERY_LIMIT, type ChatPresence, type RoomMember, type RoomMembers } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemMeta, ItemTitle } from "@hx/ui/ui/item";
import { MessageCircle } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useUser } from "../../../app/hooks";
import { api, fill } from "../../../core/auth";
import { TXT_LOAD_MORE, TXT_LOADING } from "../../../core/constants";
import { shortTime } from "../../ChatList";
import { KitAvatar, KitBlock } from "../../kit";
import { openDm } from "../SenderCard";

const ROLE_TEXT = { owner: "群主", admin: "管理员", member: "" } as const;

export type Members = { items: RoomMember[]; next?: string; busy: boolean; error: string | null; online: ChatPresence | null; more: () => void };

/** 成员分页; 在线状态打开时请求一次, 不轮询。 */
export function useMembers(channel: string, limit = MEMBERS_DEFAULT_LIMIT): Members {
  const [items, setItems] = useState<RoomMember[]>([]);
  const [next, setNext] = useState<string | undefined>();
  const [busy, setBusy] = useState(true);
  const [online, setOnline] = useState<ChatPresence | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(
    async (cursor?: string) => {
      setBusy(true);
      try {
        const q = `${QUERY_LIMIT}=${limit}${cursor ? `&${QUERY_CURSOR}=${encodeURIComponent(cursor)}` : ""}`;
        const r = await api<RoomMembers>(`${fill(PATH_CHAT_MEMBERS, channel)}?${q}`);
        setItems((old) => (cursor ? [...old, ...(r?.members ?? [])] : (r?.members ?? [])));
        setNext(r?.next);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setBusy(false);
      }
    },
    [channel, limit],
  );
  useEffect(() => {
    void load();
    void api<ChatPresence>(fill(PATH_CHAT_PRESENCE, channel))
      .then(setOnline)
      .catch(() => undefined);
  }, [channel, load]);
  return { items, ...(next ? { next } : {}), busy, error, online, more: () => next && void load(next) };
}

/** 一位成员: 头像 (在线点), 名字, 群主 / 管理员标; detail 时次行写在线时间; 悬停出私聊键。 */
export function MemberRow({ m, ms, detail }: { m: RoomMember; ms: Members; detail?: boolean }) {
  const myId = useUser()?.id;
  const on = new Set(ms.online?.online ?? []);
  const name = m.display || m.name;
  const seen = ms.online?.seen[m.id];
  return (
    <Item size="sm">
      <ItemMedia>
        <KitAvatar id={m.avatar} name={name} size={detail ? "default" : "sm"} online={ms.online ? on.has(m.id) : undefined} />
      </ItemMedia>
      <ItemContent>
        <ItemTitle>{name}</ItemTitle>
        {detail && <ItemDescription>{on.has(m.id) ? "在线" : seen ? `${shortTime(seen)} 在线过` : `@${m.name}`}</ItemDescription>}
      </ItemContent>
      {ROLE_TEXT[m.role] && (
        <ItemMeta>
          <Badge variant="secondary">{ROLE_TEXT[m.role]}</Badge>
        </ItemMeta>
      )}
      {m.id !== myId && (
        <ItemActions>
          <Button size="icon-xs" variant="ghost" aria-label={`和 ${name} 私聊`} title="私聊" onClick={() => void openDm(m.id)}>
            <MessageCircle />
          </Button>
        </ItemActions>
      )}
    </Item>
  );
}

/** 成员列表与 "加载更多" (右栏与成员子页共用)。 */
export function MemberList({ ms, detail }: { ms: Members; detail?: boolean }) {
  return (
    <>
      {ms.error && <p className="text-sm text-destructive">{ms.error}</p>}
      <ItemGroup size="sm" className="-mx-2">
        {ms.items.map((m) => (
          <MemberRow key={m.id} m={m} ms={ms} detail={detail} />
        ))}
      </ItemGroup>
      {ms.busy && <p className="px-1 text-xs text-muted-foreground">{TXT_LOADING}</p>}
      {ms.next && !ms.busy && (
        <Button size="sm" variant="ghost" className="w-full" onClick={ms.more}>
          {TXT_LOAD_MORE}
        </Button>
      )}
    </>
  );
}

/** 子页 members: 完整成员列表, 在线时间与私聊。 */
export function MembersPage({ channel, count }: { channel: string; count: number }) {
  const ms = useMembers(channel);
  const online = ms.online?.online.length;
  return (
    <KitBlock title="群成员" count={count} hint={online !== undefined ? `${online} 人在线` : undefined}>
      <MemberList ms={ms} detail />
    </KitBlock>
  );
}
