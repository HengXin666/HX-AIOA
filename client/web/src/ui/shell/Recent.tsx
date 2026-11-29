import {
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@hx/ui/ui/sidebar";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@hx/ui/ui/collapsible";
import type { ChatMeta, ChatPatch } from "@hx-aioa/protocol";
import {
  Bell,
  BellOff,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  Link2,
  Pin,
  PinOff,
} from "lucide-react";
import { useMemo, useState, type MouseEvent } from "react";
import { toast } from "sonner";
import {
  copyText,
  fullLink,
  usePointMenu,
  type MenuItem,
} from "../kit/PointMenu";
import { useChats } from "../../app/hooks";
import { href, useLoc } from "../../app/router";
import { chats, textOf, titleOf, type Message } from "../../core/chats";
import { shortTime } from "../ChatList";
import { UserAvatar } from "../UserAvatar";

const FEW = 6;
const MANY = 20;
const MAX_BADGE = 99;
const KEY_OPEN = "aioa.nav.recent.open";
const KEY_MORE = "aioa.nav.recent.more";
const flag = (k: string, d: boolean) => {
  const v = localStorage.getItem(k);
  return v === null ? d : v === "1";
};

// 最近会话 (#167): 群头像 + 名字 + 时间, 第二行最后一条消息; 组可折叠, 可展开到 20 个; 侧栏收成图标栏时只剩头像 (悬停看群名)
export function Recent() {
  const { last, version } = useChats();
  const loc = useLoc();
  const [open, setOpen] = useState(() => flag(KEY_OPEN, true));
  const [more, setMore] = useState(() => flag(KEY_MORE, false));
  const all = useMemo(() => chats.ordered(), [version]);
  const menu = usePointMenu();
  const list = all.slice(0, more ? MANY : FEW);
  if (!list.length) return null;
  const active = loc.area === "chat" ? loc.path[0] : undefined;
  const toggle = (o: boolean) => {
    setOpen(o);
    localStorage.setItem(KEY_OPEN, o ? "1" : "0");
  };
  const flip = () => {
    setMore(!more);
    localStorage.setItem(KEY_MORE, more ? "0" : "1");
  };
  return (
    <Collapsible open={open} onOpenChange={toggle} asChild>
      <SidebarGroup>
        <SidebarGroupLabel asChild>
          <CollapsibleTrigger className="group/label w-full">
            最近会话
            <ChevronRight className="ml-auto transition-transform group-data-[state=open]/label:rotate-90" />
          </CollapsibleTrigger>
        </SidebarGroupLabel>
        <CollapsibleContent>
          <SidebarGroupContent>
            <SidebarMenu className="gap-0.5">
              {list.map((c) => (
                <Row
                  key={c.channel}
                  c={c}
                  last={last[c.channel]}
                  active={c.channel === active}
                  onContextMenu={menu.open(() => chatMenu(c))}
                />
              ))}
            </SidebarMenu>
            {all.length > FEW && (
              <button
                type="button"
                onClick={flip}
                className="mt-1 flex w-full items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-sidebar-accent hover:text-foreground group-data-[collapsible=icon]:hidden"
              >
                <ChevronDown
                  className={`size-3.5 transition-transform ${more ? "rotate-180" : ""}`}
                />
                {more
                  ? "收起"
                  : `展开更多 (${Math.min(all.length, MANY) - FEW})`}
              </button>
            )}
          </SidebarGroupContent>
        </CollapsibleContent>
        {menu.node}
        <SidebarGroupAction
          asChild
          title="全部会话"
          className="group-data-[collapsible=icon]:hidden"
        >
          <a
            href={href({ name: "chats" })}
            aria-label="全部会话"
            className="text-[10px]"
          >
            全部
          </a>
        </SidebarGroupAction>
      </SidebarGroup>
    </Collapsible>
  );
}

// 会话右键 (#167): 与消息列表的 "..." 菜单同一套操作
function chatMenu(c: ChatMeta): MenuItem[] {
  const to = href({ name: "chat", channel: c.channel });
  const patch = (p: ChatPatch) =>
    void chats.patch(c.channel, p).catch((e: Error) => toast.error(e.message));
  return [
    { title: titleOf(c) },
    {
      label: "在新标签页打开",
      icon: ExternalLink,
      onSelect: () => window.open(fullLink(to), "_blank"),
    },
    {
      label: c.pinned ? "取消置顶" : "置顶",
      icon: c.pinned ? PinOff : Pin,
      onSelect: () => patch({ pinned: !c.pinned }),
    },
    {
      label: c.muted ? "取消免打扰" : "免打扰",
      icon: c.muted ? Bell : BellOff,
      onSelect: () => patch({ muted: !c.muted }),
    },
    {
      label: "标为已读",
      icon: CheckCheck,
      hidden: chats.unread(c) === 0,
      onSelect: () => chats.markRead(c.channel),
    },
    "sep",
    {
      label: "复制群名",
      icon: Copy,
      onSelect: () => copyText(titleOf(c), "群名"),
    },
    {
      label: "复制链接",
      icon: Link2,
      onSelect: () => copyText(fullLink(to), "链接"),
    },
  ];
}

function Row({
  c,
  last,
  active,
  onContextMenu,
}: {
  c: ChatMeta;
  last?: Message;
  active: boolean;
  onContextMenu: (e: MouseEvent) => void;
}) {
  const title = titleOf(c);
  const unread = c.muted ? 0 : chats.unread(c);
  const preview = last ? textOf(last).split("\n")[0] : "";
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        asChild
        isActive={active}
        tooltip={title}
        className="h-auto py-1.5 group-data-[collapsible=icon]:p-0!"
      >
        <a
          href={href({ name: "chat", channel: c.channel })}
          onContextMenu={onContextMenu}
        >
          <span className="relative shrink-0">
            <UserAvatar id={c.avatar} name={title} size="sm" />
            {unread !== 0 && (
              <span className="absolute -top-0.5 -right-0.5 hidden size-2 rounded-full bg-brand ring-2 ring-sidebar group-data-[collapsible=icon]:block" />
            )}
          </span>
          <span className="flex min-w-0 flex-1 flex-col leading-tight">
            <span className="flex items-center gap-1">
              <span
                className={`truncate text-[13px] ${unread ? "font-medium text-foreground" : "text-sidebar-foreground"}`}
              >
                {title}
              </span>
              {c.pinned && (
                <Pin className="size-3! shrink-0 text-muted-foreground" />
              )}
              {c.muted && (
                <BellOff className="size-3! shrink-0 text-muted-foreground" />
              )}
              {last && (
                <span className="ml-auto shrink-0 text-[10px] text-muted-foreground tabular-nums">
                  {shortTime(last.ts)}
                </span>
              )}
            </span>
            <span className="flex items-center gap-1">
              <span className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground">
                {preview || " "}
              </span>
              <Unread
                n={unread}
                muted={Boolean(c.muted) && chats.unread(c) !== 0}
              />
            </span>
          </span>
        </a>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

function Unread({ n, muted }: { n: number; muted: boolean }) {
  if (muted)
    return (
      <span
        className="size-1.5 shrink-0 rounded-full bg-muted-foreground/50"
        aria-label="有未读"
      />
    );
  if (n === 0) return null;
  if (n < 0)
    return (
      <span
        className="size-1.5 shrink-0 rounded-full bg-brand"
        aria-label="有未读"
      />
    );
  return (
    <span className="min-w-4 shrink-0 rounded-full bg-brand px-1 text-center text-[10px] leading-4 font-medium text-brand-foreground tabular-nums">
      {n > MAX_BADGE ? `${MAX_BADGE}+` : n}
    </span>
  );
}
