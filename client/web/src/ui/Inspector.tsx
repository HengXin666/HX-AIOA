import {
  MEMBERS_DEFAULT_LIMIT,
  PATH_CHAT_MEMBERS,
  PATH_CHAT_PRESENCE,
  QUERY_CURSOR,
  QUERY_LIMIT,
  isGroupId,
  type ChatMeta,
  type ChatPresence,
  type RoomMember,
  type RoomMembers,
} from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@hx/ui/ui/sheet";
import { MessageCircle, X } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { useChats, usePresence, useUser } from "../app/hooks";
import { api, fill } from "../core/auth";
import { chats, titleOf } from "../core/chats";
import { CLOUD_AGENT_LABEL, TXT_LOAD_MORE, TXT_LOADING } from "../core/constants";
import { AgentSettings } from "./chat/AgentSettings";
import { AgentRow } from "./chat/AgentRow";
import { openDm } from "./chat/SenderCard";
import { GroupActions } from "./chat/GroupActions";
import { CtxBots, FavEntry, PROFILE_GROUP, useProfileTitle, usePlaceLine } from "./chat/ProfileParts";
import { shortTime } from "./ChatList";
import { KitAvatar } from "./kit";
import { AgentOnboard } from "./agent/AgentOnboard";
import { TXT_AGENT_INTRO } from "./agent/onboard-text";

const STRIP = 10;
const ROLE_TEXT = { owner: "群主", admin: "管理员", member: "" } as const;

// 宽屏右侧一栏: 页头的资料键直接打开它 (群资料 / 单聊的联系人资料), 不经菜单
export function InspectorPane({ channel, onClose }: { channel: string; onClose: () => void }) {
  const title = useProfileTitle(channel);
  return (
    <aside className="flex w-[320px] shrink-0 flex-col border-l border-border">
      <header className="flex items-center justify-between border-b border-border px-3 py-2">
        <h2 className="text-base font-semibold text-foreground">{title}</h2>
        <Button size="icon-sm" variant="ghost" aria-label="关闭" onClick={onClose}>
          <X />
        </Button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <Inspector channel={channel} />
      </div>
    </aside>
  );
}

// 中屏右抽屉 / 手机底部抽屉 (HX-UI sheet), Esc 与点遮罩关闭
export function InspectorSheet({ channel, open, side, onClose }: { channel: string; open: boolean; side: "right" | "bottom"; onClose: () => void }) {
  const title = useProfileTitle(channel);
  return (
    <Sheet open={open} onOpenChange={(v) => !v && onClose()}>
      <SheetContent side={side} className={side === "bottom" ? "max-h-[85vh]" : "w-[320px] sm:max-w-[320px]"}>
        <SheetHeader>
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription className="sr-only">{title === PROFILE_GROUP ? "群公告, 成员, Agent 与设置" : "单聊的提醒, 收藏与设置"}</SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto">{open && <Inspector channel={channel} />}</div>
      </SheetContent>
    </Sheet>
  );
}

function Inspector({ channel }: { channel: string }) {
  useChats();
  const meta = chats.meta(channel);
  const pres = usePresence(channel);
  const me = useUser();
  const place = usePlaceLine(channel);
  if (!meta) return <p className="p-4 text-sm text-muted-foreground">{TXT_LOADING}</p>;
  const dm = meta.kind === "dm";
  const room = meta.members !== undefined && !dm;
  const listening = new Set(pres.listening.map((l) => l.id));
  const agents = meta.agents?.length ?? pres.listening.length;
  const today = todayCount(channel);
  return (
    <div className="flex flex-col gap-5 p-4">
      <div className="flex flex-col items-center gap-2 pt-2 text-center">
        <KitAvatar id={meta.avatar} name={titleOf(meta)} size="lg" />
        <div className="min-w-0 max-w-full">
          <p className="truncate text-base font-semibold text-foreground">{titleOf(meta)}</p>
          <p className="truncate text-xs text-muted-foreground">
            {[dm ? "单聊" : isGroupId(channel) ? `群号 ${channel}` : channel, place].filter(Boolean).join(" · ")}
          </p>
        </div>
        {!dm && (
          <div className="grid w-full grid-cols-3 divide-x divide-border rounded-xl bg-muted/50 py-2">
            <Count n={meta.members ?? 1} label="成员" />
            <Count n={agents} label="Agent" />
            <Count n={today} label="今日消息" />
          </div>
        )}
      </div>
      {!dm && !(me?.role === "owner" || meta.role === "owner" || meta.role === "admin") && <Section title="群公告">
        <p className="whitespace-pre-wrap break-words text-sm text-foreground">{meta.notice || <span className="text-muted-foreground">暂无公告</span>}</p>
      </Section>}
      {room && <Members key={channel} channel={channel} />}
      {me?.role === "owner" && !dm && meta.view !== "mail" ? (
        <AgentSettings meta={meta} listening={listening} />
      ) : (
        <Agents meta={meta} listening={listening} names={pres.listening.map((l) => l.name)} canAdd={false} />
      )}
      {!dm && <CtxBots channel={channel} off={meta.ctx === false} Frame={Section} />}
      <div className="flex flex-wrap gap-2">
        <FavEntry channel={channel} />
      </div>
      <GroupActions meta={meta} />
    </div>
  );
}

function Count({ n, label }: { n: number; label: string }) {
  return (
    <div className="flex flex-col items-center gap-0.5">
      <span className="text-base font-semibold tabular-nums text-foreground">{n}</span>
      <span className="text-xs text-muted-foreground">{label}</span>
    </div>
  );
}

// 今日消息: 本地已加载的会话里数今天的 (打开不请求)
function todayCount(channel: string): number {
  const start = new Date().setHours(0, 0, 0, 0);
  return (chats.thread(channel)?.items ?? []).filter((m) => !m.deleted && m.ts >= start).length;
}

function Section({ title, children, extra }: { title: string; children: ReactNode; extra?: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="flex items-center justify-between text-xs font-medium text-muted-foreground">
        {title}
        {extra}
      </h3>
      {children}
    </section>
  );
}

// 主人视图有完整的 Agent 资料; 子号只能从 presence 看到谁在听; 主人可以在这里接入 (#161)
function Agents({ meta, listening, names, canAdd }: { meta: ChatMeta; listening: Set<string>; names: string[]; canAdd: boolean }) {
  const [adding, setAdding] = useState(false);
  const list = meta.agents ?? [];
  if (!list.length && !names.length && !canAdd) return null;
  const add = canAdd && (
    <Button size="sm" variant="ghost" onClick={() => setAdding(true)}>
      接入
    </Button>
  );
  return (
    <Section title={`${CLOUD_AGENT_LABEL} (${list.length || names.length})`} extra={add}>
      {canAdd && <AgentOnboard channel={meta.channel} open={adding} onClose={() => setAdding(false)} />}
      {!list.length && !names.length && <p className="text-sm text-muted-foreground">{TXT_AGENT_INTRO}</p>}
      <ul className="flex flex-col">
        {list.map((a, i) => (
          <li key={a.keyId}>
            <AgentRow a={a} index={i} listening={listening.has(a.keyId)} />
          </li>
        ))}
        {!list.length &&
          names.map((n) => (
            <li key={n} className="flex items-center gap-2 text-sm">
              <KitAvatar name={n} seed={n} agent size="xs" />
              <span className="flex-1 truncate text-foreground">{n}</span>
              <Badge variant="outline" dot="success">
                在听
              </Badge>
            </li>
          ))}
      </ul>
    </Section>
  );
}

// 成员分页; 在线状态打开时请求一次, 不轮询
function Members({ channel }: { channel: string }) {
  const [items, setItems] = useState<RoomMember[]>([]);
  const [next, setNext] = useState<string | undefined>();
  const [busy, setBusy] = useState(true);
  const [online, setOnline] = useState<ChatPresence | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const myId = useUser()?.id;

  const load = async (cursor?: string) => {
    setBusy(true);
    try {
      const q = `${QUERY_LIMIT}=${MEMBERS_DEFAULT_LIMIT}${cursor ? `&${QUERY_CURSOR}=${encodeURIComponent(cursor)}` : ""}`;
      const r = await api<RoomMembers>(`${fill(PATH_CHAT_MEMBERS, channel)}?${q}`);
      setItems((old) => (cursor ? [...old, ...(r?.members ?? [])] : (r?.members ?? [])));
      setNext(r?.next);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    void load();
    void api<ChatPresence>(fill(PATH_CHAT_PRESENCE, channel))
      .then(setOnline)
      .catch(() => undefined);
    // 只在打开 (channel 变) 时取一次
  }, [channel]);

  const on = new Set(online?.online ?? []);
  const toggle = (
    <Button size="xs" variant="ghost" onClick={() => setAll(!all)}>
      {all ? "收起" : "全部"}
    </Button>
  );
  return (
    <Section title={`成员${online ? ` · ${on.size} 在线` : ""}`} extra={items.length > 1 || next ? toggle : undefined}>
      {error && <p className="text-sm text-destructive">{error}</p>}
      {!all && (
        // 横排头像 (对照安卓 MemberStrip / QQ 群资料): 前 10 个, 名字在下
        <div className="grid grid-cols-5 gap-y-2">
          {items.slice(0, STRIP).map((m) => (
            <button key={m.id} type="button" onClick={() => setAll(true)} className="flex min-w-0 flex-col items-center gap-1" title={m.display || m.name}>
              <KitAvatar id={m.avatar} name={m.display || m.name} online={online ? on.has(m.id) : undefined} />
              <span className="w-full truncate text-center text-[11px] text-muted-foreground">{m.display || m.name}</span>
            </button>
          ))}
        </div>
      )}
      {all && <ul className="flex flex-col gap-1">
        {items.map((m) => (
          <li key={m.id} className="group flex items-center gap-2 rounded-md px-1 py-1 hover:bg-muted/60">
            <KitAvatar id={m.avatar} name={m.display || m.name} size="sm" online={online ? on.has(m.id) : undefined} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm text-foreground">{m.display || m.name}</p>
              <p className="truncate text-xs text-muted-foreground">
                {on.has(m.id) ? "在线" : online?.seen[m.id] ? `${shortTime(online.seen[m.id]!)} 在线过` : `@${m.name}`}
              </p>
            </div>
            {ROLE_TEXT[m.role] && <Badge variant="secondary">{ROLE_TEXT[m.role]}</Badge>}
            {m.id !== myId && (
              <Button size="icon-xs" variant="ghost" aria-label={`和 ${m.display || m.name} 私聊`} title="私聊" className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100" onClick={() => void openDm(m.id)}>
                <MessageCircle />
              </Button>
            )}
          </li>
        ))}
      </ul>}
      {busy && <p className="text-xs text-muted-foreground">{TXT_LOADING}</p>}
      {all && next && !busy && (
        <Button size="sm" variant="ghost" onClick={() => void load(next)}>
          {TXT_LOAD_MORE}
        </Button>
      )}
    </Section>
  );
}
