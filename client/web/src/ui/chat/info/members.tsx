import { MEMBERS_DEFAULT_LIMIT, PATH_CHAT_MEMBER, PATH_CHAT_MEMBERS, PATH_CHAT_PRESENCE, QUERY_CURSOR, QUERY_LIMIT, type ChatPresence, type RoomMember, type RoomMembers } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@hx/ui/ui/dropdown-menu";
import { Ellipsis, MessageCircle, ShieldCheck, ShieldOff, UserMinus } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { kitToast } from "../../kit/feedback";
import { useUser } from "../../../app/hooks";
import { api, fill } from "../../../core/auth";
import { TXT_LOAD_MORE } from "../../../core/constants";
import { shortTime } from "../../ChatList";
import { KitBlock, KitRow, KitRowGroup, KitLoading, KitConfirm } from "../../kit";
import { PersonAvatar } from "../../people/PersonAvatar";
import { openDm } from "../SenderCard";
import { memberActs, type InfoWho } from "./model";

const ROLE_TEXT = { owner: "群主", admin: "管理员", member: "" } as const;

export type Members = { items: RoomMember[]; next?: string; busy: boolean; error: string | null; online: ChatPresence | null; more: () => void; reload: () => void };

// 每个群最近取到的第一页成员与在线 (右栏, 群信息页, 成员子页共用): 再打开先画它, 取到新的原地换, 不退回骨架 (states.md, #784)
const seen = new Map<string, { items: RoomMember[]; online: ChatPresence | null }>();
const remember = (channel: string, patch: Partial<{ items: RoomMember[]; online: ChatPresence | null }>) => {
  const old = seen.get(channel) ?? { items: [], online: null };
  seen.set(channel, { ...old, ...patch });
};

/** 成员分页; 在线状态打开时请求一次, 不轮询。 */
export function useMembers(channel: string, limit = MEMBERS_DEFAULT_LIMIT): Members {
  const [items, setItems] = useState<RoomMember[]>(() => seen.get(channel)?.items.slice(0, limit) ?? []);
  const [next, setNext] = useState<string | undefined>();
  const [busy, setBusy] = useState(true);
  const [online, setOnline] = useState<ChatPresence | null>(() => seen.get(channel)?.online ?? null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(
    async (cursor?: string) => {
      setBusy(true);
      try {
        const q = `${QUERY_LIMIT}=${limit}${cursor ? `&${QUERY_CURSOR}=${encodeURIComponent(cursor)}` : ""}`;
        const r = await api<RoomMembers>(`${fill(PATH_CHAT_MEMBERS, channel)}?${q}`);
        const got = r?.members ?? [];
        setItems((old) => (cursor ? [...old, ...got] : got));
        // 这一页至少盖住缓存的那么多人 (含踢人后变少) 才替换, 右栏的 12 人不冲掉成员页的 50 人
        const had = seen.get(channel)?.items.length ?? 0;
        if (!cursor && (limit >= had || got.length >= had)) remember(channel, { items: got });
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
      .then((p) => {
        remember(channel, { online: p });
        setOnline(p);
      })
      .catch(() => undefined);
  }, [channel, load]);
  return { items, ...(next ? { next } : {}), busy, error, online, more: () => next && void load(next), reload: () => void load() };
}

// 群主 / 管理员对成员 (#416, 对照安卓 ChatProfile): 设 / 取消管理员, 移出群 (先确认); 改完重取成员表
function MemberMenu({ channel, m, name, who, ms }: { channel: string; m: RoomMember; name: string; who: InfoWho; ms: Members }) {
  const myId = useUser()?.id;
  const [kick, setKick] = useState(false);
  const acts = memberActs(who, { role: m.role, self: m.id === myId });
  if (!acts.length) return null;
  const url = fill(PATH_CHAT_MEMBER, channel, m.id);
  const setRole = (role: "admin" | "member") =>
    void api(url, { method: "PATCH", body: JSON.stringify({ role }) }).then(
      () => (kitToast.success(role === "admin" ? `已把 ${name} 设为管理员` : `已取消 ${name} 的管理员`), ms.reload()),
      (e: Error) => kitToast.error(e.message),
    );
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="icon-xs" variant="ghost" aria-label={`管理 ${name}`} title="管理">
            <Ellipsis />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {acts.includes("admin") && (
            <DropdownMenuItem onSelect={() => setRole("admin")}>
              <ShieldCheck />
              设为管理员
            </DropdownMenuItem>
          )}
          {acts.includes("unadmin") && (
            <DropdownMenuItem onSelect={() => setRole("member")}>
              <ShieldOff />
              取消管理员
            </DropdownMenuItem>
          )}
          {acts.includes("kick") && (
            <DropdownMenuItem variant="destructive" onSelect={() => setKick(true)}>
              <UserMinus />
              移出群
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <KitConfirm
        open={kick}
        onOpenChange={setKick}
        title={`把 ${name} 移出群?`}
        description="移出后对方看不到这个群的消息, 需要重新邀请才能回来。"
        action="移出"
        danger
        onConfirm={() => api(url, { method: "DELETE" }).then(() => (kitToast.success(`已移出 ${name}`), ms.reload()))}
      />
    </>
  );
}

/** 一位成员: 头像 (在线点), 名字, 群主 / 管理员标; detail 时次行写在线时间; 悬停出私聊键, 给了 manage 时群主 / 管理员多一个管理菜单。 */
export function MemberRow({ m, ms, detail, manage }: { m: RoomMember; ms: Members; detail?: boolean; manage?: { channel: string; who: InfoWho } }) {
  const myId = useUser()?.id;
  const on = new Set(ms.online?.online ?? []);
  const name = m.display || m.name;
  const seen = ms.online?.seen[m.id];
  return (
    <KitRow
      size="sm"
      title={name}
      media={<PersonAvatar uid={m.id} avatar={m.avatar} name={name} size={detail ? "default" : "sm"} online={ms.online ? on.has(m.id) : undefined} />}
      sub={detail ? (on.has(m.id) ? "在线" : seen ? `${shortTime(seen)} 在线过` : `@${m.name}`) : undefined}
      badges={ROLE_TEXT[m.role] ? [{ text: ROLE_TEXT[m.role] }] : undefined}
      reveal="hover"
      actions={
        m.id !== myId && (
          <>
            <Button size="icon-xs" variant="ghost" aria-label={`和 ${name} 私聊`} title="私聊" onClick={() => void openDm(m.id)}>
              <MessageCircle />
            </Button>
            {manage && <MemberMenu channel={manage.channel} m={m} name={name} who={manage.who} ms={ms} />}
          </>
        )
      }
    />
  );
}

/** 成员列表与 "加载更多" (右栏与成员子页共用)。 */
export function MemberList({ ms, detail, manage }: { ms: Members; detail?: boolean; manage?: { channel: string; who: InfoWho } }) {
  return (
    <>
      {ms.error && <p className="text-sm text-destructive">{ms.error}</p>}
      <KitRowGroup empty={false}>
        {ms.items.map((m) => (
          <MemberRow key={m.id} m={m} ms={ms} detail={detail} manage={manage} />
        ))}
      </KitRowGroup>
      {ms.busy && <KitLoading />}
      {ms.next && !ms.busy && (
        <Button size="sm" variant="ghost" className="w-full" onClick={ms.more}>
          {TXT_LOAD_MORE}
        </Button>
      )}
    </>
  );
}

/** 子页 members: 完整成员列表, 在线时间与私聊; 群主 / 管理员在行尾管理成员。 */
export function MembersPage({ channel, count, who }: { channel: string; count: number; who: InfoWho }) {
  const ms = useMembers(channel);
  const online = ms.online?.online.length;
  return (
    <KitBlock title="群成员" count={count} hint={online !== undefined ? `${online} 人在线` : undefined}>
      <MemberList ms={ms} detail manage={{ channel, who }} />
    </KitBlock>
  );
}
