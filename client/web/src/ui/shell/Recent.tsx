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
import type { ChatMeta } from "@hx-aioa/protocol";
import { ChevronDown, ChevronRight, Pin } from "lucide-react";
import { DropdownMenu, DropdownMenuTrigger } from "@hx/ui/ui/dropdown-menu";
import { useMemo, useState, type MouseEvent } from "react";
import { ListDialogs, type ListDialog } from "../chat-list/dialogs";
import { scopeOf } from "../chat-list/layout";
import { NotifyIcon } from "../chat-list/notify-menu";
import { ChatTitle, RowMenu, type RowCtx } from "../chat-list/rows";
import { useChats, useUser } from "../../app/hooks";
import { href, useLoc } from "../../app/router";
import { chats, textOf, titleOf, type Message } from "../../core/chats";
import { useNotifyView } from "../../core/notify";
import { useProjects } from "../../core/projects";
import { shortTime } from "../ChatList";
import { KitAvatar } from "../kit";

const FEW = 6;
const MANY = 20;
const MAX_BADGE = 99;
const KEY_OPEN = "aioa.nav.recent.open";
const KEY_MORE = "aioa.nav.recent.more";
const flag = (k: string, d: boolean) => {
  const v = localStorage.getItem(k);
  return v === null ? d : v === "1";
};

// 最近会话 (#167): 只列当前项目里我加入的群 (#347 隔离); 群头像 + 名字 + 时间, 第二行最后一条消息; 组可折叠, 可展开到 20 个; 侧栏收成图标栏时只剩头像 (悬停看群名)
export function Recent() {
  const { last, version, chats: metas } = useChats();
  const { view, current } = useProjects();
  const nv = useNotifyView();
  const owner = useUser()?.role === "owner";
  const loc = useLoc();
  const [open, setOpen] = useState(() => flag(KEY_OPEN, true));
  const [more, setMore] = useState(() => flag(KEY_MORE, false));
  const [dialog, setDialog] = useState<ListDialog | null>(null);
  const scope = useMemo(() => scopeOf(view, current, metas), [view, current, metas]);
  const all = useMemo(() => {
    const mine = new Set(scope.rows.map((c) => c.channel));
    return chats.ordered().filter((c) => mine.has(c.channel));
  }, [version, scope]);
  const ctx: RowCtx = { owner, joined: scope.joined, manage: scope.manage, nv, onDialog: setDialog, renaming: dialog?.kind === "rename" ? dialog.channel : null };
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
                  ctx={ctx}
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
        <SidebarGroupAction
          asChild
          title="打开本项目的消息列表"
          className="group-data-[collapsible=icon]:hidden"
        >
          <a
            href={href({ name: "chats" })}
            aria-label="打开本项目的消息列表"
            className="text-[10px]"
          >
            列表
          </a>
        </SidebarGroupAction>
        <ListDialogs d={dialog} close={() => setDialog(null)} />
      </SidebarGroup>
    </Collapsible>
  );
}

// 右键出和消息列表同一份会话菜单 (#175): 置顶, 提醒三态, 标签, 重命名, 删除
function Row({
  c,
  last,
  active,
  ctx,
}: {
  c: ChatMeta;
  last?: Message;
  active: boolean;
  ctx: RowCtx;
}) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const onContext = (e: MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    const box = e.currentTarget.getBoundingClientRect();
    setMenu({ x: e.clientX - box.left, y: e.clientY - box.top });
  };
  const title = titleOf(c);
  const mode = ctx.nv.modeOf(c.channel);
  const muted = mode === "mute";
  const unread = muted ? 0 : chats.unread(c);
  const preview = last ? textOf(last).split("\n")[0] : "";
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        asChild
        isActive={active}
        tooltip={title}
        className="h-auto py-1.5 group-data-[collapsible=icon]:p-0!"
      >
        <a href={href({ name: "chat", channel: c.channel })} onContextMenu={onContext}>
          <span className="relative shrink-0">
            <KitAvatar face={{ kind: "chat", channel: c.channel, photo: c.avatar }} name={title} size="sm" />
            {unread !== 0 && (
              <span className="absolute -top-0.5 -right-0.5 hidden size-2 rounded-full bg-brand ring-2 ring-sidebar group-data-[collapsible=icon]:block" />
            )}
          </span>
          <span className="flex min-w-0 flex-1 flex-col leading-tight">
            <span className="flex items-center gap-1">
              <ChatTitle c={c} ctx={ctx} className={`truncate text-[13px] ${unread ? "font-medium text-foreground" : "text-sidebar-foreground"}`} />
              {c.pinned && (
                <Pin className="size-3! shrink-0 text-muted-foreground" />
              )}
              <NotifyIcon mode={mode} className="size-3! shrink-0 text-muted-foreground" />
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
                muted={muted && chats.unread(c) !== 0}
              />
            </span>
          </span>
        </a>
      </SidebarMenuButton>
      <DropdownMenu open={menu !== null} onOpenChange={(o) => !o && setMenu(null)}>
        <DropdownMenuTrigger asChild>
          <span aria-hidden className="pointer-events-none absolute size-px" style={{ left: menu?.x ?? 0, top: menu?.y ?? 0 }} />
        </DropdownMenuTrigger>
        {menu && <RowMenu c={c} unread={chats.unread(c)} ctx={ctx} />}
      </DropdownMenu>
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
