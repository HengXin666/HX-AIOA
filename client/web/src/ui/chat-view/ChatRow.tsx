import { Button } from "@hx/ui/ui/button";
import { Checkbox } from "@hx/ui/ui/checkbox";
import { POINT_MESSAGE_SWIPE } from "@hx-aioa/protocol";
import { Ellipsis, Reply } from "lucide-react";
import { useState, type MouseEvent, type ReactElement, type ReactNode } from "react";
import { useChatLook } from "../../core/appearance";
import { KitMenu, KitMenuItems, type KitMenuItem, type Point } from "../kit/KitMenu";
import { useSwipe } from "./useSwipe";

// 一条消息行的一个操作: 悬停快捷条与右键 / ⋯ 菜单共用; items 是子菜单 (群聊的 "更多")
export type RowAction = { id: string; label: string; icon: ReactElement; run: () => void; destructive?: boolean; items?: RowAction[] };
const menuItems = (list: RowAction[]): KitMenuItem[] => list.map((a) => (a.items ? { label: a.label, icon: a.icon, items: menuItems(a.items) } : { label: a.label, icon: a.icon, danger: a.destructive, onSelect: a.run }));

type Props = {
  // DOM id, 引用跳转用 (群聊 m-<seq>)
  id: string;
  mine: boolean;
  // 连续几条里的第一条: 画头像与头部那行
  head: boolean;
  avatar: ReactNode;
  // 头部那行: "名字 · 时间"
  meta: ReactNode;
  // 引用块, 画在气泡里正文上方 (同安卓)
  quote?: ReactNode;
  // 气泡内容
  children: ReactNode;
  // 被 @ 到时给气泡加描边 (multica 排法是整行淡底圆角, 不画左边线)
  hit?: boolean;
  // 纯文本按原样换行; 富内容 (Markdown) 自己排版时关掉
  plain?: boolean;
  // 不画气泡外框, 内容直接放 (云 Agent 只有附件的消息)
  bare?: boolean;
  // 气泡后面的小标识 (如云 Agent 的 "生成中")
  badge?: ReactNode;
  // 气泡下方: 附件, 卡片
  after?: ReactNode;
  // 快捷条 (回复, 复制, 转发, 收藏…) 与 ⋯ / 右键菜单
  quick: RowAction[];
  menu: RowAction[];
  selecting: boolean;
  selected: boolean;
  // 多选中点这一条: 切换选中
  onToggle: () => void;
  // 左滑过阈值 (切点 ui.chat.message.swipe, #689): 群聊是引用这条; 不给就不能滑
  onSwipe?: () => void;
  // 淡显 (开成议题选择态里起点之前的消息, #832)
  dim?: boolean;
};

// 触屏没有悬停: 操作按钮常显
// 藏起来时不接点击: 快捷条盖在上一条消息的下沿
const HOVER_REVEAL = "pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100";

/**
 * 聊天消息行, 两种排法 (外观 → 聊天样式, core/appearance useChatLook):
 * multica (默认, 对照 Multica 的评论时间线): 所有人靠左, 头像 28 与 "名字 时间" 同一行, 正文接在名字下方不套气泡, 连发只画正文, 悬停整行淡底, 快捷条在行右上;
 * qq (照安卓琉璃气泡 LiuliChat.kt): 头像贴顶, 名字与时间在气泡上方, 组首气泡靠头像一角接顶部尾巴 (index.css .aioa-msg-bubble), 自己的靠右。
 * 两种都有悬停快捷条, 右键与 ⋯ 同一个菜单, 多选勾选框。群聊 (MessageItem) 与云 Agent 对话 (cloudagent/Messages) 共用, 各自只给内容与操作。
 * 行上的 data-chat-look 让皮肤与插件的样式能按排法再盖一层 (#578)。
 */
export function ChatRow({ id, mine, head, avatar, meta, quote, children, hit, plain = true, bare, badge, after, quick, menu, selecting, selected, onToggle, onSwipe, dim }: Props) {
  const look = useChatLook();
  const flat = look !== "qq";
  // Multica 排法不分左右: 自己的也靠左
  const right = mine && !flat;
  const swipe = useSwipe(selecting ? undefined : onSwipe);
  // 左滑时头像与气泡一起跟手, 松手弹回
  const shift = swipe.offset ? { transform: `translateX(${swipe.offset}px)` } : undefined;
  const follow = swipe.offset ? "" : "transition-transform duration-200";
  // 右键在鼠标处, ⋯ 贴着按钮, 同一份菜单 (KitMenu, #535); 从 ⋯ 打开时快捷条保持显示
  const [open, setOpen] = useState<(Point & { btn: boolean }) | null>(null);
  // 右键等同安卓长按: 打开同一个菜单; 多选中右键与点击都只切换选中
  const onContext = (e: MouseEvent) => {
    if ((e.target as HTMLElement).closest("a")) return;
    e.preventDefault();
    if (selecting) return onToggle();
    setOpen({ x: e.clientX, y: e.clientY, btn: false });
  };
  const fromBtn = (e: MouseEvent) => {
    const r = e.currentTarget.getBoundingClientRect();
    setOpen({ x: right ? r.right : r.left, y: r.bottom, btn: true });
  };
  // 悬停快捷条 (仿飞书电脑版): qq 浮在气泡上沿远离头像的一角; multica 浮在整行右上 (同 Multica 评论头部右侧的操作)
  const bar = (
    <div
      className={`flex shrink-0 items-center gap-0.5 rounded-full border border-border/60 bg-popover/95 p-0.5 shadow-sm backdrop-blur transition-opacity ${selecting ? "invisible" : open?.btn ? "pointer-events-auto opacity-100" : HOVER_REVEAL}`}
    >
      {quick.map((a) => (
        <Button key={a.id} size="icon-xs" variant="ghost" aria-label={a.label} title={a.label} onClick={a.run} className="rounded-full transition-transform active:scale-90">
          {a.icon}
        </Button>
      ))}
      <Button size="icon-xs" variant="ghost" aria-label="更多操作" title="更多" className="rounded-full" onClick={fromBtn}>
        <Ellipsis />
      </Button>
    </div>
  );
  // 气泡比快捷条窄时快捷条往空白那侧伸, 不越过消息列 (#1122: 自己的短消息曾把滚动区撑出横向滚动); 自己的气泡用 rtl 镜像
  const toolbar = flat ? (
    <div className="pointer-events-none absolute top-0 right-2 z-10 -translate-y-1/2">{bar}</div>
  ) : (
    <div dir={right ? "rtl" : undefined} className="pointer-events-none absolute inset-x-2 top-0 z-10 flex -translate-y-[70%] justify-end-safe">
      {bar}
    </div>
  );
  const content = flat ? (
    <div className={`flex min-w-0 flex-1 flex-col items-start ${follow}`} style={shift}>
      {head && <span className="aioa-msg-meta flex h-7 min-w-0 items-center gap-2 text-xs text-muted-foreground">{meta}</span>}
      {quote && <div className="aioa-msg-quote mb-1 min-w-0 max-w-full whitespace-normal">{quote}</div>}
      <div className="flex min-w-0 max-w-full items-end gap-1.5">
        {bare ? (
          <div className="flex min-w-0 flex-col items-start gap-1">{children}</div>
        ) : (
          <div className={`aioa-msg-body min-w-0 ${plain ? "whitespace-pre-wrap" : ""} break-words text-sm leading-relaxed`}>{children}</div>
        )}
        {badge}
      </div>
      {after}
    </div>
  ) : (
    <div className={`flex min-w-0 flex-1 flex-col ${right ? "items-end" : "items-start"} ${follow}`} style={shift}>
      {head && <span className="aioa-msg-meta mb-1 flex items-center gap-1 px-0.5 text-xs text-muted-foreground">{meta}</span>}
      {bare && quote && <div className="aioa-msg-quote mb-1.5 min-w-0 max-w-[78%] whitespace-normal">{quote}</div>}
      <div className={`relative flex max-w-[78%] items-end gap-1.5 ${right ? "flex-row-reverse" : ""}`}>
        {bare ? (
          <div className={`flex min-w-0 flex-col gap-1 ${right ? "items-end" : "items-start"}`}>{children}</div>
        ) : (
          <div data-mine={mine || undefined} data-tail={head || undefined} data-hit={hit || undefined} className={`aioa-msg-bubble relative min-w-0 ${plain ? "whitespace-pre-wrap" : ""} break-words px-3.5 py-2 text-sm leading-relaxed`}>
            {quote && <div className="aioa-msg-quote mb-1.5 min-w-0 whitespace-normal">{quote}</div>}
            {children}
          </div>
        )}
        {badge}
        {toolbar}
      </div>
      {after}
    </div>
  );
  const gap = flat ? (head ? "aioa-msg-head mt-2 pt-1.5 pb-0.5" : "py-0.5") : head ? "aioa-msg-head mt-3" : "mt-0.5";
  const body = (
    <div
      id={id}
      onContextMenu={onContext}
      {...swipe.handlers}
      data-point={onSwipe ? POINT_MESSAGE_SWIPE : undefined}
      data-chat-look={look}
      data-hit={flat && hit ? "" : undefined}
      style={onSwipe ? { touchAction: "pan-y" } : undefined}
      className={`aioa-rise aioa-msg group relative flex min-w-0 flex-1 ${dim ? "opacity-40" : ""} ${flat ? "-mx-2 gap-2.5 rounded-lg px-2 transition-colors" : "gap-2.5"} ${right ? "flex-row-reverse" : ""} ${gap}`}
    >
      {swipe.offset < 0 && (
        <span aria-hidden data-swipe={swipe.armed ? "armed" : "pull"} className={`absolute right-1 top-1/2 grid size-8 -translate-y-1/2 place-items-center rounded-full transition-colors ${swipe.armed ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`} style={{ opacity: Math.min(1, -swipe.offset / 48) }}>
          <Reply className="size-4" />
        </span>
      )}
      <KitMenu at={open} onClose={() => setOpen(null)}>
        <KitMenuItems items={menuItems(menu)} />
      </KitMenu>
      <div className={`aioa-msg-av flex ${flat ? "w-7" : "w-9"} shrink-0 items-start justify-center self-start ${follow}`} style={shift}>
        {head && avatar}
      </div>
      {content}
      {flat && toolbar}
    </div>
  );
  if (!selecting) return body;
  return (
    <div className="flex items-start gap-2" onClick={onToggle}>
      <Checkbox className={flat ? (head ? "mt-5" : "mt-1.5") : head ? "mt-9" : "mt-2.5"} checked={selected} aria-label="选中" onClick={(e) => e.stopPropagation()} onCheckedChange={onToggle} />
      {body}
    </div>
  );
}
