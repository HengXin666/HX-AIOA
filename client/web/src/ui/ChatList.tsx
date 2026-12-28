import type { ChatMeta } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@hx/ui/ui/dropdown-menu";
import { Input } from "@hx/ui/ui/input";
import { CheckCheck, ChevronDown, ChevronRight, CircleDot, LogIn, MessageSquarePlus, Pin, Plus, Search, Star, Tag, Tags } from "lucide-react";
import { lazy, Suspense, useMemo, useState, type ReactNode } from "react";
import { useChats, useLinkState, useUser } from "../app/hooks";
import { chats, textOf, titleOf } from "../core/chats";
import { TXT_EMPTY_CHATS, LOCALE } from "../core/constants";
import { useChatOrg } from "../core/chat-org";
import { useNotifyView } from "../core/notify";
import { useProjects } from "../core/projects";
import { useSlotMounts } from "../core/slots";
import { carrierOf } from "../core/space-mounts";
import { ListDialogs, type ListDialog } from "./chat-list/dialogs";
import { layoutList, scopeOf, type Entry } from "./chat-list/layout";
import { ProjectSwitch } from "./chat-list/ProjectSwitch";
import { ConvRow, DomainRow, type RowCtx } from "./chat-list/rows";
import { FrozenHint } from "./FrozenHint";
import { KitChips, KitLoading } from "./kit";

const Favorites = lazy(() => import("./chat/Favorites"));

const STATE_TEXT = { idle: "", connecting: "连接中", online: "", offline: "重连中" } as const;
const OPEN_KEY = "aioa.chatList.open";
const UNREAD = "\u0000unread";
const loadOpen = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(OPEN_KEY) ?? "[]") as string[];
  } catch {
    return [];
  }
};

/**
 * 消息列表 (#347, 对照安卓 D3 #309 与隔离 #343): 页头是项目切换, 只列当前项目的群; 置顶超过 3 个折叠, 没有域的群平铺在前, 域是一行点开就地展开。
 * 顶部 全部 / 未读 / 标签 筛选 (只筛当前项目); 右上 + 新建群 (当前项目能管理时) / 加入群 / 全部标为已读 / 管理标签; 右键会话或域出菜单。
 */
export function ChatList({ active }: { active: string | null }) {
  const { last, version, chats: metas } = useChats();
  const { view, current } = useProjects();
  const nv = useNotifyView();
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

  const pages = useSlotMounts("space.page").items;
  // 插件空间接管了的群 (#2284, 如邮件群) 不列, 群只当推送与未读的载体
  const scope = useMemo(() => {
    const s = scopeOf(view, current, metas);
    return { ...s, rows: s.rows.filter((c) => !carrierOf(c.view, pages)) };
  }, [view, current, metas, pages]);
  const order = (c: ChatMeta) => last[c.channel]?.ts ?? c.updated;
  const counts = (c: ChatMeta) => chats.unread(c) !== 0 && nv.modeOf(c.channel) !== "mute";
  const tags = Object.keys(org.tags);
  const curTag = tag && tag in org.tags ? tag : null;
  const entries = useMemo(() => {
    const k = q.trim().toLowerCase();
    const match = (c: ChatMeta) => titleOf(c).toLowerCase().includes(k) || (last[c.channel] ? textOf(last[c.channel]!).toLowerCase().includes(k) : false);
    return layoutList(scope, { channels: curTag ? new Set(org.tags[curTag]) : undefined, unread: unreadOnly, q: k }, order, counts, match, pinsOpen);
  }, [last, version, q, org, curTag, unreadOnly, pinsOpen, scope, nv]);
  const unreadTotal = scope.rows.reduce((n, c) => n + (counts(c) ? Math.max(1, chats.unread(c)) : 0), 0);
  const inScope = (t: string) => org.tags[t]!.filter((ch) => scope.rows.some((c) => c.channel === ch)).length;
  // 全部标为已读: 只管当前项目里有未读的会话 (对照安卓 ChatListSheets)
  const unreadRows = scope.rows.filter((c) => chats.unread(c) !== 0);
  const readAll = () => unreadRows.forEach((c) => chats.markRead(c.channel));
  const ctx: RowCtx = { owner, joined: scope.joined, manage: scope.manage, nv, onDialog: setDialog, renaming: dialog?.kind === "rename" ? dialog.channel : null };

  const toggleOpen = (id: string) => {
    const next = open.includes(id) ? open.filter((x) => x !== id) : [...open, id];
    setOpen(next);
    localStorage.setItem(OPEN_KEY, JSON.stringify(next));
  };
  const pick = (v: string | null) => {
    setUnreadOnly(v === UNREAD);
    setTag(v === UNREAD ? null : v);
  };
  const row = (c: ChatMeta, pinned: boolean) => <ConvRow key={c.channel} c={c} last={last[c.channel]} active={c.channel === active} pinned={pinned} ctx={ctx} />;

  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center gap-1 p-3 pb-2">
        <ProjectSwitch />
        <span className="flex-1 whitespace-nowrap pl-1 text-xs text-muted-foreground">{STATE_TEXT[state]}</span>
        {owner && (
          <Button size="icon-sm" variant="ghost" aria-label="收藏" title="收藏" onClick={() => setFav(true)}>
            <Star />
          </Button>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon-sm" variant="ghost" aria-label="新建" title={scope.manage ? "新建群, 加入群" : "加入群"}>
              <Plus />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {scope.manage && (
              <DropdownMenuItem onSelect={() => setDialog({ kind: "newGroup" })}>
                <MessageSquarePlus />
                新建群
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onSelect={() => setDialog({ kind: "join" })}>
              <LogIn />
              加入群
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem disabled={!unreadRows.length} onSelect={readAll}>
              <CheckCheck />
              全部标为已读
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setDialog({ kind: "tags" })}>
              <Tags />
              管理标签
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </header>
      <FrozenHint />
      {fav && (
        <Suspense fallback={null}>
          <Favorites onClose={() => setFav(false)} />
        </Suspense>
      )}
      <div className="px-3 pb-2">
        <Input size="sm" leading={<Search />} placeholder="搜索本项目的会话" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="flex items-center gap-1.5 px-3 pb-2">
        <KitChips
          all
          label="筛选会话"
          className="flex-1"
          value={unreadOnly ? UNREAD : curTag}
          onChange={pick}
          options={[{ value: UNREAD, label: "未读", icon: <CircleDot />, count: unreadTotal || undefined }, ...tags.map((t) => ({ value: t, label: t, icon: <Tag />, count: inScope(t) }))]}
        />
        {!tags.length && (
          <Button size="xs" variant="ghost" className="text-muted-foreground" onClick={() => setDialog({ kind: "newTag" })}>
            + 标签
          </Button>
        )}
      </div>
      <ul className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {entries.length === 0 &&
          (!q && !curTag && !unreadOnly && state !== "online" ? (
            <li>
              <KitLoading rows={4} label="正在读取会话" />
            </li>
          ) : (
            <li className="p-6 text-center text-sm text-muted-foreground">{q || curTag || unreadOnly ? "这个项目里没有符合的会话。右键会话可以打标签。" : TXT_EMPTY_CHATS}</li>
          ))}
        {entries.map((e) => (
          <EntryView key={keyOf(e)} e={e} expanded={e.kind === "domain" && open.includes(e.domain.id)} toggle={toggleOpen} pinsToggle={() => setPinsOpen(!pinsOpen)} row={row} ctx={ctx} />
        ))}
      </ul>
      <ListDialogs d={dialog} active={active} close={() => setDialog(null)} />
    </div>
  );
}

const keyOf = (e: Entry) => (e.kind === "conv" ? `g:${e.c.channel}` : e.kind === "domain" ? `d:${e.domain.id}` : "fold");

function EntryView({ e, expanded, toggle, pinsToggle, row, ctx }: { e: Entry; expanded: boolean; toggle: (id: string) => void; pinsToggle: () => void; row: (c: ChatMeta, pinned: boolean) => ReactNode; ctx: RowCtx }) {
  if (e.kind === "conv") return row(e.c, e.pinned);
  if (e.kind === "domain")
    return (
      <DomainRow domain={e.domain} rows={e.rows} expanded={expanded} toggle={() => toggle(e.domain.id)} ctx={ctx}>
        {e.rows.map((c) => row(c, false))}
      </DomainRow>
    );
  return (
    <li>
      <Button variant="ghost" size="sm" onClick={pinsToggle} className="h-7 w-full justify-start gap-2 px-3 text-xs font-normal text-muted-foreground">
        <Pin className="size-3" />
        {e.open ? "收起置顶" : `还有 ${e.hidden} 个置顶`}
        {e.open ? <ChevronDown className="ml-auto size-3.5" /> : <ChevronRight className="ml-auto size-3.5" />}
      </Button>
    </li>
  );
}

export function shortTime(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" });
  return d.toLocaleDateString(LOCALE, { month: "numeric", day: "numeric" });
}
