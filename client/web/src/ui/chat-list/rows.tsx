import type { ChatMeta } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { CheckCheck, Copy, Ellipsis, LogOut, Pencil, Pin, PinOff, Plus, Tag, Trash2 } from "lucide-react";
import { kitCopy, kitToast } from "../kit/feedback";
import { href } from "../../app/router";
import { chats, textOf, titleOf, type Message } from "../../core/chats";
import { tagsOf, toggleTag, useChatOrg } from "../../core/chat-org";
import type { NotifyView } from "../../core/notify";
import { shortTime } from "../ChatList";
import { KitAvatar, KitInlineEdit, useKitMenu, type KitMenuItem } from "../kit";
import type { ListDialog } from "./dialogs";
import { NotifyIcon, notifyItem } from "./notify-menu";

const MAX_BADGE = 99;
// 触屏没有悬停: 行尾按钮常显
const HOVER_REVEAL = "opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 [@media(hover:none)]:opacity-100";

/** 行上要的提醒信息: joined 为我在不在这个项目里 (不在时不给提醒菜单)。 */
export type RowCtx = { owner: boolean; joined: boolean; manage: boolean; nv: NotifyView; onDialog: (d: ListDialog | null) => void; renaming?: string | null };

/** 群名就地改 (#535): 菜单 "重命名" 打开, 存到服务端; 空名回到群号。 */
export function ChatTitle({ c, ctx, className }: { c: ChatMeta; ctx: RowCtx; className: string }) {
  return (
    <KitInlineEdit
      open="none"
      label="群名称"
      value={titleOf(c)}
      editing={ctx.renaming === c.channel}
      onEditingChange={(on) => ctx.onDialog(on ? { kind: "rename", channel: c.channel } : null)}
      onSave={(title) => chats.patch(c.channel, { title })}
      className={className}
    />
  );
}

/** 一行会话: 头像, 名字, 置顶 / 提醒 / 标签, 最后一条, 未读 (免打扰为灰点); 右键或行尾 ⋯ 出菜单。 */
export function ConvRow({ c, last, active, pinned, ctx }: { c: ChatMeta; last?: Message; active: boolean; pinned: boolean; ctx: RowCtx }) {
  const menu = useKitMenu("w-52");
  const items = useChatMenu(ctx);
  const title = titleOf(c);
  const unread = chats.unread(c);
  const mode = ctx.nv.modeOf(c.channel);
  const tags = tagsOf(c.channel);
  return (
    <li className="aioa-rise group relative" data-chat={c.channel}>
      <a
        href={href({ name: "chat", channel: c.channel })}
        onContextMenu={menu.open(() => items(c, unread))}
        className={`flex items-center gap-3 rounded-lg px-2 py-2 pr-9 transition-colors ${active ? "bg-accent" : pinned ? "bg-muted/40 hover:bg-muted" : "hover:bg-muted"}`}
      >
        <KitAvatar face={{ kind: "chat", channel: c.channel, photo: c.avatar }} name={title} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1">
            <ChatTitle c={c} ctx={ctx} className="truncate text-sm font-medium text-foreground" />
            {c.pinned && <Pin className="size-3 shrink-0 text-muted-foreground" aria-label="已置顶" />}
            {ctx.joined && <NotifyIcon mode={mode} className="size-3 shrink-0 text-muted-foreground" />}
            {tags.slice(0, 2).map((t) => (
              <span key={t} className="shrink-0 rounded bg-muted px-1 text-[10px] leading-4 text-muted-foreground">
                {t}
              </span>
            ))}
            {last && <span className="ml-auto shrink-0 text-xs text-muted-foreground">{shortTime(last.ts)}</span>}
          </div>
          <div className="flex items-center gap-2">
            <p className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{last ? textOf(last).split("\n")[0] : ctx.joined ? " " : "未加入, 发言即加入"}</p>
            <UnreadBadge n={unread} muted={mode === "mute"} />
          </div>
        </div>
      </a>
      <Button size="icon-xs" variant="ghost" aria-label="会话操作" className={`absolute top-1/2 right-2 -translate-y-1/2 ${HOVER_REVEAL}`} onClick={menu.openFrom(() => items(c, unread))}>
        <Ellipsis />
      </Button>
      {menu.node}
    </li>
  );
}

const copyId = (channel: string) => void kitCopy(channel, "群号已复制");

/** 会话的菜单项 (对照安卓长按群), 消息列表与侧栏 "最近" 共用: 置顶, 提醒三态 (已加入才有), 标为已读, 标签, 复制群号, 重命名, 删除群 / 退出群。 */
export function useChatMenu(ctx: RowCtx): (c: ChatMeta, unread: number) => KitMenuItem[] {
  const org = useChatOrg();
  return (c, unread) => {
    const mine = tagsOf(c.channel);
    const isOwner = ctx.owner && (!c.role || c.role === "owner");
    const canRename = ctx.joined && c.kind !== "dm" && (!c.role || c.role === "owner" || c.role === "admin");
    // 群主删群, 其余成员退群 (对照安卓 GsDialog.Leave); 单聊没有群号与退群
    const room = c.kind !== "dm";
    const canLeave = ctx.joined && room && !isOwner && (c.role === "member" || c.role === "admin");
    const patchPin = () => void chats.patch(c.channel, { pinned: !c.pinned }).catch((e: Error) => kitToast.error(e.message));
    const tags = Object.keys(org.tags);
    const dialog = (kind: "rename" | "delete" | "leave" | "newTag") => () => ctx.onDialog({ kind, channel: c.channel });
    return [
      { label: c.pinned ? "取消置顶" : "置顶", icon: c.pinned ? PinOff : Pin, hidden: !ctx.joined, onSelect: patchPin },
      { ...notifyItem(c.channel, ctx.nv.explicitOf(c.channel), ctx.nv.modeOf(c.channel)), hidden: !ctx.joined },
      { label: "标为已读", icon: CheckCheck, hidden: !ctx.joined || unread === 0, onSelect: () => chats.markRead(c.channel) },
      "sep",
      {
        label: `标签${mine.length ? ` · ${mine.join(", ")}` : ""}`,
        icon: Tag,
        items: [...tags.map((t) => ({ label: t, checked: mine.includes(t), onSelect: () => toggleTag(c.channel, t, !mine.includes(t)) })), "sep", { label: "新建标签", icon: Plus, onSelect: dialog("newTag") }],
      },
      { label: "复制群号", icon: Copy, hidden: !room, onSelect: () => copyId(c.channel) },
      "sep",
      { label: "重命名", icon: Pencil, hidden: !canRename, onSelect: dialog("rename") },
      { label: "删除群", icon: Trash2, danger: true, hidden: !isOwner, onSelect: dialog("delete") },
      { label: "退出群", icon: LogOut, danger: true, hidden: !canLeave, onSelect: dialog("leave") },
    ];
  };
}

// 免打扰的群只给灰色; 数不出条数时给一个点
export function UnreadBadge({ n, muted }: { n: number; muted: boolean }) {
  if (n === 0) return null;
  const tone = muted ? "bg-muted-foreground/40 text-background" : "bg-brand text-brand-foreground";
  if (n < 0) return <span className={`size-2 shrink-0 rounded-full ${tone}`} aria-label="有未读" />;
  return <span className={`min-w-5 shrink-0 rounded-full px-1.5 text-center text-[11px] leading-5 font-medium ${tone}`}>{n > MAX_BADGE ? `${MAX_BADGE}+` : n}</span>;
}
