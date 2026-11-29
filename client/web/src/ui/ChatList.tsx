import type { ChatMeta } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@hx/ui/ui/dropdown-menu";
import { Input } from "@hx/ui/ui/input";
import { ChevronDown, CircleDot, ChevronRight, Inbox, Layers, LogIn, MessageSquarePlus, Pin, Plus, Search, Star, Tag, Tags, X } from "lucide-react";
import { lazy, Suspense, useMemo, useState, type DragEvent } from "react";
import { useChats, useLinkState, useUser } from "../app/hooks";
import { chats, textOf, titleOf, type Message } from "../core/chats";
import { TXT_EMPTY_CHATS, TXT_LOADING, LOCALE } from "../core/constants";
import { folderOf, moveTo, toggleTag, useChatOrg } from "../core/chat-org";
import { ListDialogs, type ListDialog } from "./chat-list/dialogs";
import { DRAG_TYPE, domainRows, layoutList, type Entry } from "./chat-list/layout";
import { ConvRow, DomainFaces, UnreadBadge } from "./chat-list/rows";

const Favorites = lazy(() => import("./chat/Favorites"));

const STATE_TEXT = { idle: "", connecting: "连接中", online: "", offline: "重连中" } as const;
const OPEN_KEY = "aioa.chatList.open";
const loadOpen = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(OPEN_KEY) ?? "[]") as string[];
  } catch {
    return [];
  }
};

/**
 * 消息列表 (对照安卓 ChatGroupList, #135): 顶部 全部 / 未读 / 标签 筛选; 置顶超过 3 个折叠; 域是一行, 点开就地展开;
 * 右上 + 新建群 / 新建域 / 加入群 / 管理标签; 右键会话出菜单; 把会话拖到域上移入, 拖到标签上打标签, 拖到 "移出域" 移出。
 */
export function ChatList({ active }: { active: string | null }) {
  const { last, version } = useChats();
  const org = useChatOrg();
  const state = useLinkState();
  const owner = useUser()?.role === "owner";
  const [q, setQ] = useState("");
  const [tag, setTag] = useState<string | null>(null);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [pinsOpen, setPinsOpen] = useState(false);
  const [open, setOpen] = useState<string[]>(loadOpen);
  const [fav, setFav] = useState(false);
  const [dialog, setDialog] = useState<ListDialog | null>(null);
  const [drag, setDrag] = useState<string | null>(null);

  const order = (c: ChatMeta) => last[c.channel]?.ts ?? c.updated;
  const counts = (c: ChatMeta) => chats.unread(c) !== 0 && !c.muted;
  const tags = Object.keys(org.tags);
  const curTag = tag && tag in org.tags ? tag : null;
  const entries = useMemo(() => {
    const k = q.trim().toLowerCase();
    const match = (c: ChatMeta) => titleOf(c).toLowerCase().includes(k) || (last[c.channel] ? textOf(last[c.channel]!).toLowerCase().includes(k) : false);
    return layoutList(chats.ordered(), org.folders, { channels: curTag ? new Set(org.tags[curTag]) : undefined, unread: unreadOnly, q: k }, order, counts, match, pinsOpen);
  }, [last, version, q, org, curTag, unreadOnly, pinsOpen]);
  const unreadTotal = chats.ordered().reduce((n, c) => n + (counts(c) ? Math.max(1, chats.unread(c)) : 0), 0);

  const toggleOpen = (name: string) => {
    const next = open.includes(name) ? open.filter((x) => x !== name) : [...open, name];
    setOpen(next);
    localStorage.setItem(OPEN_KEY, JSON.stringify(next));
  };
  const dropOn = (fn: (ch: string) => void) => ({
    onDragOver: (e: DragEvent) => {
      if (e.dataTransfer.types.includes(DRAG_TYPE)) e.preventDefault();
    },
    onDrop: (e: DragEvent) => {
      const ch = e.dataTransfer.getData(DRAG_TYPE);
      if (!ch) return;
      e.preventDefault();
      fn(ch);
      setDrag(null);
    },
  });
  const rowProps = { owner, onDialog: setDialog, onDrag: setDrag };

  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center gap-1 p-3 pb-2">
        <h2 className="text-base font-semibold text-foreground">消息</h2>
        <span className="flex-1 pl-1 text-xs text-muted-foreground">{STATE_TEXT[state]}</span>
        {owner && (
          <Button size="icon-sm" variant="ghost" aria-label="收藏" title="收藏" onClick={() => setFav(true)}>
            <Star />
          </Button>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon-sm" variant="ghost" aria-label="新建" title="新建群 / 域, 加入群">
              <Plus />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => setDialog({ kind: "newGroup" })}>
              <MessageSquarePlus />
              新建群
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setDialog({ kind: "newFolder" })}>
              <Layers />
              新建域
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setDialog({ kind: "join" })}>
              <LogIn />
              加入群
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => setDialog({ kind: "tags" })}>
              <Tags />
              管理标签
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </header>
      {fav && (
        <Suspense fallback={null}>
          <Favorites side="right" onClose={() => setFav(false)} />
        </Suspense>
      )}
      <div className="px-3 pb-2">
        <Input size="sm" leading={<Search />} placeholder="搜索会话" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="flex flex-wrap gap-1.5 px-3 pb-2">
        <Chip icon={<Inbox />} label="全部" on={!curTag && !unreadOnly} onClick={() => (setTag(null), setUnreadOnly(false))} />
        <Chip icon={<CircleDot />} label="未读" count={unreadTotal || undefined} on={unreadOnly} onClick={() => (setUnreadOnly(!unreadOnly), setTag(null))} />
        {tags.map((t) => (
          <Chip key={t} icon={<Tag />} label={t} count={org.tags[t]!.length} on={curTag === t} drop={drag !== null} onClick={() => (setTag(curTag === t ? null : t), setUnreadOnly(false))} {...dropOn((ch) => toggleTag(ch, t, true))} />
        ))}
        {!tags.length && (
          <button type="button" onClick={() => setDialog({ kind: "newTag" })} className="rounded-full border border-dashed border-border px-2.5 py-0.5 text-xs text-muted-foreground hover:text-foreground">
            + 标签
          </button>
        )}
      </div>
      {drag && folderOf(drag) && (
        <div {...dropOn((ch) => moveTo(ch))} className="mx-3 mb-2 rounded-lg border border-dashed border-primary/50 bg-primary/5 py-2 text-center text-xs text-primary">
          拖到这里移出域
        </div>
      )}
      <ul className="min-h-0 flex-1 overflow-y-auto px-2 pb-2" onDragEnd={() => setDrag(null)}>
        {entries.length === 0 && (
          <li className="p-6 text-center text-sm text-muted-foreground">{q || curTag || unreadOnly ? "没有符合的会话。右键会话可以打标签。" : state === "online" ? TXT_EMPTY_CHATS : TXT_LOADING}</li>
        )}
        {entries.map((e) => (
          <EntryView key={keyOf(e)} e={e} active={active} last={last} expanded={e.kind === "domain" && open.includes(e.name)} toggle={toggleOpen} pinsToggle={() => setPinsOpen(!pinsOpen)} drop={dropOn} dragging={drag !== null} order={order} {...rowProps} />
        ))}
      </ul>
      <ListDialogs d={dialog} close={() => setDialog(null)} />
    </div>
  );
}

const keyOf = (e: Entry) => (e.kind === "conv" ? `g:${e.c.channel}` : e.kind === "domain" ? `d:${e.name}` : "fold");

type RowProps = { owner: boolean; onDialog: (d: ListDialog) => void; onDrag: (ch: string | null) => void };

function EntryView({
  e,
  active,
  last,
  expanded,
  toggle,
  pinsToggle,
  drop,
  dragging,
  order,
  ...row
}: RowProps & {
  e: Entry;
  active: string | null;
  last: Record<string, Message | undefined>;
  expanded: boolean;
  toggle: (name: string) => void;
  pinsToggle: () => void;
  drop: (fn: (ch: string) => void) => object;
  dragging: boolean;
  order: (c: ChatMeta) => number;
}) {
  const org = useChatOrg();
  if (e.kind === "fold")
    return (
      <li>
        <button type="button" onClick={pinsToggle} className="flex w-full items-center gap-2 rounded-lg px-3 py-1.5 text-xs text-muted-foreground hover:bg-muted">
          <Pin className="size-3" />
          {e.open ? "收起置顶" : `还有 ${e.hidden} 个置顶`}
          {e.open ? <ChevronDown className="ml-auto size-3.5" /> : <ChevronRight className="ml-auto size-3.5" />}
        </button>
      </li>
    );
  if (e.kind === "conv") return <ConvRow c={e.c} last={last[e.c.channel]} active={e.c.channel === active} pinned={e.pinned} {...row} />;
  const unread = e.rows.reduce((n, c) => n + (chats.unread(c) !== 0 && !c.muted ? Math.max(1, chats.unread(c)) : 0), 0);
  const latest = e.rows[0];
  const inside = expanded ? domainRows(chats.ordered(), org.folders.find((f) => f.name === e.name), order) : [];
  return (
    <li>
      <div
        {...drop((ch) => moveTo(ch, e.name))}
        role="button"
        tabIndex={0}
        onClick={() => toggle(e.name)}
        onKeyDown={(k) => k.key === "Enter" && toggle(e.name)}
        onContextMenu={(ev) => {
          ev.preventDefault();
          row.onDialog({ kind: "dropFolder", name: e.name });
        }}
        className={`group flex cursor-pointer items-center gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-muted ${dragging ? "outline-1 outline-dashed outline-primary/40" : ""}`}
        title="点开看域里的群; 右键删除域; 把会话拖到这里移入"
      >
        <DomainFaces rows={e.rows} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1">
            <Layers className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate text-sm font-medium text-foreground">{e.name}</span>
            <span className="text-xs text-muted-foreground">· {e.rows.length}</span>
            {latest && last[latest.channel] && <span className="ml-auto shrink-0 text-xs text-muted-foreground">{shortTime(last[latest.channel]!.ts)}</span>}
          </div>
          <div className="flex items-center gap-2">
            <p className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{latest ? `${titleOf(latest)}: ${last[latest.channel] ? textOf(last[latest.channel]!).split("\n")[0] : ""}` : "空域, 把会话拖进来"}</p>
            {!expanded && <UnreadBadge n={unread} muted={false} />}
            {expanded ? <ChevronDown className="size-4 text-muted-foreground" /> : <ChevronRight className="size-4 text-muted-foreground" />}
          </div>
        </div>
      </div>
      {expanded && (
        <ul className="aioa-drop ml-4 border-l border-border pl-1">
          {inside.map((c) => (
            <ConvRow key={c.channel} c={c} last={last[c.channel]} active={c.channel === active} pinned={Boolean(c.pinned)} {...row} />
          ))}
          {!inside.length && <li className="px-3 py-2 text-xs text-muted-foreground">空域, 把会话拖进来</li>}
        </ul>
      )}
    </li>
  );
}

function Chip({ icon, label, count, on, drop, onClick, ...rest }: { icon: React.ReactNode; label: string; count?: number; on: boolean; drop?: boolean; onClick: () => void; onDragOver?: (e: DragEvent) => void; onDrop?: (e: DragEvent) => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      {...rest}
      className={`flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs transition-colors [&_svg]:size-3 ${
        on ? "border-foreground bg-foreground font-medium text-background" : "border-border/60 bg-muted/40 text-muted-foreground hover:bg-muted hover:text-foreground"
      } ${drop ? "border-dashed border-primary/60" : ""}`}
    >
      {icon}
      {label}
      {count !== undefined && <span className="tabular-nums opacity-70">{count}</span>}
      {on && label !== "全部" && <X className="opacity-60" />}
    </button>
  );
}

export function shortTime(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" });
  return d.toLocaleDateString(LOCALE, { month: "numeric", day: "numeric" });
}
