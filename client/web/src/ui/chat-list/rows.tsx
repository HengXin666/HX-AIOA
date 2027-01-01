import { AGENT_SOURCE_TYPE, CTX_SOURCE_TYPE, SOURCE_TYPE_USER, USER_SOURCE_PREFIX, rowPreview, TXT_ROW_AT, TXT_ROW_DRAFT, type ChatMeta } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { CheckCheck, Copy, Ellipsis, LogOut, Pencil, Pin, PinOff, Plus, Tag, Trash2 } from "lucide-react";
import { kitCopy, kitToast } from "../kit/feedback";
import { href } from "../../app/router";
import { badgeText, type Badge } from "../../core/badge";
import { chats, textOf, titleOf, type Message } from "../../core/chats";
import { draftOf, useDrafts } from "../../core/drafts";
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
  const b = chats.badge(c.channel, ctx.nv);
  const mode = ctx.nv.modeOf(c.channel);
  const tags = tagsOf(c.channel);
  return (
    <li className="aioa-rise group relative" data-chat={c.channel}>
      <a
        href={href({ name: "chat", channel: c.channel })}
        onContextMenu={menu.open(() => items(c, b.unread))}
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
            <p className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{last || b.mention ? <RowText c={c} last={last} badge={b} active={active} /> : ctx.joined ? " " : "未加入, 发言即加入"}</p>
            <UnreadBadge b={b} />
          </div>
        </div>
      </a>
      <Button size="icon-xs" variant="ghost" aria-label="会话操作" className={`absolute top-1/2 right-2 -translate-y-1/2 ${HOVER_REVEAL}`} onClick={menu.openFrom(() => items(c, b.unread))}>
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

// 群聊摘要写发送人: 人, Agent 与外接机器人的发言; 单聊与来源群 (告警, 数据, 邮件) 只写内容
const CHAT_SOURCES = new Set<string | undefined>([SOURCE_TYPE_USER, AGENT_SOURCE_TYPE, CTX_SOURCE_TYPE]);
// 旧消息的来源可能没写 type, 按 user: 前缀认人
const spoken = (m?: Message): boolean => !!m && (CHAT_SOURCES.has(m.source.type) || m.source.id.startsWith(USER_SOURCE_PREFIX));

/** 会话行摘要 (规则 7, 协议 rowPreview): 红字 [有人@我], 群聊 "发送人: 内容", 有草稿时换成红字 [草稿] + 草稿; 正在看的会话不标草稿。 */
export function RowText({ c, last, badge, active }: { c: ChatMeta; last?: Message; badge: Badge; active: boolean }) {
  useDrafts();
  const p = rowPreview({
    mention: badge.mention,
    draft: active ? undefined : draftOf(c.channel),
    sender: last?.source.name,
    text: last ? (textOf(last).split("\n")[0] ?? "") : "",
    group: c.kind !== "dm" && spoken(last),
  });
  return (
    <>
      {p.at && <span className="text-destructive">{TXT_ROW_AT}</span>}
      {p.draft && <span className="text-destructive">{TXT_ROW_DRAFT}</span>}
      {p.at || p.draft ? ` ${p.text}` : p.text}
    </>
  );
}

// 免打扰的群是灰色数字 (规则 6, 不进总数); 条数不准写下限 n+
export function UnreadBadge({ b }: { b: Badge }) {
  if (!b.unread) return null;
  const tone = b.muted ? "bg-muted-foreground/40 text-background" : "bg-brand text-brand-foreground";
  return (
    <span className={`min-w-5 shrink-0 rounded-full px-1.5 text-center text-[11px] leading-5 font-medium ${tone}`} aria-label={b.muted ? "免打扰, 未读" : "未读"}>
      {badgeText(b, MAX_BADGE)}
    </span>
  );
}
