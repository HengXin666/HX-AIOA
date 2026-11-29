import type { ChatMeta } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@hx/ui/ui/dropdown-menu";
import { Bell, BellOff, CheckCheck, Ellipsis, Layers, LogOut, Pencil, Pin, PinOff, Plus, Tag, Trash2 } from "lucide-react";
import { useState, type MouseEvent } from "react";
import { toast } from "sonner";
import { href } from "../../app/router";
import { chats, textOf, titleOf, type Message } from "../../core/chats";
import { folderOf, moveTo, tagsOf, toggleTag, useChatOrg } from "../../core/chat-org";
import { shortTime } from "../ChatList";
import { UserAvatar } from "../UserAvatar";
import type { ListDialog } from "./dialogs";
import { DRAG_TYPE } from "./layout";

const MAX_BADGE = 99;
// 触屏没有悬停: 行尾按钮常显
const HOVER_REVEAL = "opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 [@media(hover:none)]:opacity-100";

const patch = (c: ChatMeta, p: { pinned?: boolean; muted?: boolean }) => void chats.patch(c.channel, p).catch((e: Error) => toast.error(e.message));

/** 一行会话: 头像, 名字, 置顶 / 免打扰 / 标签, 最后一条, 未读; 可拖 (拖到域或标签上), 右键或行尾 ⋯ 出菜单。 */
export function ConvRow({ c, last, active, pinned, owner, onDialog, onDrag }: { c: ChatMeta; last?: Message; active: boolean; pinned: boolean; owner: boolean; onDialog: (d: ListDialog) => void; onDrag: (ch: string | null) => void }) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const title = titleOf(c);
  const unread = chats.unread(c);
  const tags = tagsOf(c.channel);
  const at = (e: MouseEvent, fromButton = false) => {
    const box = (e.currentTarget as HTMLElement).closest("li")!.getBoundingClientRect();
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setMenu(fromButton ? { x: r.left - box.left, y: r.bottom - box.top } : { x: e.clientX - box.left, y: e.clientY - box.top });
  };
  return (
    <li className="aioa-rise group relative">
      <a
        href={href({ name: "chat", channel: c.channel })}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData(DRAG_TYPE, c.channel);
          e.dataTransfer.effectAllowed = "move";
          onDrag(c.channel);
        }}
        onDragEnd={() => onDrag(null)}
        onContextMenu={(e) => {
          e.preventDefault();
          at(e);
        }}
        className={`flex items-center gap-3 rounded-lg px-2 py-2 pr-9 transition-colors ${active ? "bg-accent" : pinned ? "bg-muted/40 hover:bg-muted" : "hover:bg-muted"}`}
      >
        <UserAvatar id={c.avatar} name={title} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1">
            <span className="truncate text-sm font-medium text-foreground">{title}</span>
            {c.pinned && <Pin className="size-3 shrink-0 text-muted-foreground" aria-label="已置顶" />}
            {c.muted && <BellOff className="size-3 shrink-0 text-muted-foreground" aria-label="免打扰" />}
            {tags.slice(0, 2).map((t) => (
              <span key={t} className="shrink-0 rounded bg-muted px-1 text-[10px] leading-4 text-muted-foreground">
                {t}
              </span>
            ))}
            {last && <span className="ml-auto shrink-0 text-xs text-muted-foreground">{shortTime(last.ts)}</span>}
          </div>
          <div className="flex items-center gap-2">
            <p className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{last ? textOf(last).split("\n")[0] : " "}</p>
            <UnreadBadge n={unread} muted={Boolean(c.muted)} />
          </div>
        </div>
      </a>
      <Button size="icon-xs" variant="ghost" aria-label="会话操作" className={`absolute top-1/2 right-2 -translate-y-1/2 ${HOVER_REVEAL}`} onClick={(e) => at(e, true)}>
        <Ellipsis />
      </Button>
      <DropdownMenu open={menu !== null} onOpenChange={(o) => !o && setMenu(null)}>
        <DropdownMenuTrigger asChild>
          <span aria-hidden className="pointer-events-none absolute size-px" style={{ left: menu?.x ?? 0, top: menu?.y ?? 0 }} />
        </DropdownMenuTrigger>
        {menu && <RowMenu c={c} unread={unread} owner={owner} onDialog={onDialog} />}
      </DropdownMenu>
    </li>
  );
}

/** 右键菜单 (对照安卓长按群): 置顶, 免打扰, 标为已读, 标签, 移到域, 重命名, 删除群 / 退出。 */
export function RowMenu({ c, unread, owner, onDialog }: { c: ChatMeta; unread: number; owner: boolean; onDialog: (d: ListDialog) => void }) {
  const org = useChatOrg();
  const mine = tagsOf(c.channel);
  const folder = folderOf(c.channel);
  const isOwner = owner && (!c.role || c.role === "owner");
  const canRename = c.kind !== "dm" && (!c.role || c.role === "owner" || c.role === "admin");
  return (
    <DropdownMenuContent align="start" className="w-52">
      <DropdownMenuItem onSelect={() => patch(c, { pinned: !c.pinned })}>
        {c.pinned ? <PinOff /> : <Pin />}
        {c.pinned ? "取消置顶" : "置顶"}
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={() => patch(c, { muted: !c.muted })}>
        {c.muted ? <Bell /> : <BellOff />}
        {c.muted ? "取消免打扰" : "免打扰"}
      </DropdownMenuItem>
      {unread !== 0 && (
        <DropdownMenuItem onSelect={() => chats.markRead(c.channel)}>
          <CheckCheck />
          标为已读
        </DropdownMenuItem>
      )}
      <DropdownMenuSeparator />
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>
          <Tag />
          标签{mine.length ? ` · ${mine.join(", ")}` : ""}
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent>
          {Object.keys(org.tags).map((t) => (
            <DropdownMenuCheckboxItem key={t} checked={mine.includes(t)} onSelect={(e) => e.preventDefault()} onCheckedChange={(v) => toggleTag(c.channel, t, v === true)}>
              {t}
            </DropdownMenuCheckboxItem>
          ))}
          {Object.keys(org.tags).length > 0 && <DropdownMenuSeparator />}
          <DropdownMenuItem onSelect={() => onDialog({ kind: "newTag", channel: c.channel })}>
            <Plus />
            新建标签
          </DropdownMenuItem>
        </DropdownMenuSubContent>
      </DropdownMenuSub>
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>
          <Layers />
          移到域{folder ? ` · ${folder}` : ""}
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent>
          {org.folders.map((f) => (
            <DropdownMenuCheckboxItem key={f.name} checked={f.name === folder} onCheckedChange={() => moveTo(c.channel, f.name === folder ? undefined : f.name)}>
              {f.name}
              <span className="ml-auto pl-3 text-xs text-muted-foreground">{f.groups.length}</span>
            </DropdownMenuCheckboxItem>
          ))}
          {folder && (
            <DropdownMenuItem onSelect={() => moveTo(c.channel)}>
              <LogOut />
              移出域
            </DropdownMenuItem>
          )}
          {(org.folders.length > 0 || folder) && <DropdownMenuSeparator />}
          <DropdownMenuItem onSelect={() => onDialog({ kind: "newFolder", move: c.channel })}>
            <Plus />
            新建域并移入
          </DropdownMenuItem>
        </DropdownMenuSubContent>
      </DropdownMenuSub>
      {(canRename || isOwner) && <DropdownMenuSeparator />}
      {canRename && (
        <DropdownMenuItem onSelect={() => onDialog({ kind: "rename", channel: c.channel })}>
          <Pencil />
          重命名
        </DropdownMenuItem>
      )}
      {isOwner && (
        <DropdownMenuItem variant="destructive" onSelect={() => onDialog({ kind: "delete", channel: c.channel })}>
          <Trash2 />
          删除群
        </DropdownMenuItem>
      )}
    </DropdownMenuContent>
  );
}

/** 域这一行的图标 (像 QQ 的群助手): 圆角方块里一个层叠图标, 右下角是群数。 */
export function DomainFaces({ rows }: { rows: ChatMeta[] }) {
  return (
    <span className="relative grid size-8 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
      <Layers className="size-4" />
      <span className="absolute -right-1 -bottom-1 min-w-4 rounded-full bg-background px-1 text-center text-[10px] leading-4 font-medium text-muted-foreground ring-1 ring-border">{rows.length}</span>
    </span>
  );
}

// 免打扰的群只给灰色; 数不出条数时给一个点
export function UnreadBadge({ n, muted }: { n: number; muted: boolean }) {
  if (n === 0) return null;
  const tone = muted ? "bg-muted-foreground/40 text-background" : "bg-brand text-brand-foreground";
  if (n < 0 || muted) return <span className={`size-2 shrink-0 rounded-full ${tone}`} aria-label="有未读" />;
  return <span className={`min-w-5 shrink-0 rounded-full px-1.5 text-center text-[11px] leading-5 font-medium ${tone}`}>{n > MAX_BADGE ? `${MAX_BADGE}+` : n}</span>;
}
