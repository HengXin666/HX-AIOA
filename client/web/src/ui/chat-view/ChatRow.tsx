import { Button } from "@hx/ui/ui/button";
import { Checkbox } from "@hx/ui/ui/checkbox";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@hx/ui/ui/dropdown-menu";
import { Ellipsis } from "lucide-react";
import { useState, type MouseEvent, type ReactNode } from "react";

// 一条消息行的一个操作: 悬停快捷条与右键 / ⋯ 菜单共用
export type RowAction = { id: string; label: string; icon: ReactNode; run: () => void; destructive?: boolean };

type Props = {
  // DOM id, 引用跳转用 (群聊 m-<seq>)
  id: string;
  mine: boolean;
  // 连续几条里的第一条: 画头像与头部那行
  head: boolean;
  avatar: ReactNode;
  // 头部那行: "名字 · 时间"
  meta: ReactNode;
  // 气泡上方的引用行
  quote?: ReactNode;
  // 气泡内容
  children: ReactNode;
  // 被 @ 到时给气泡加描边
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
};

// 触屏没有悬停: 操作按钮常显
const HOVER_REVEAL = "opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 [@media(hover:none)]:opacity-100";

/**
 * 聊天消息行 (仿 QQ 电脑版): 头像, 名字与时间, 引用, 气泡, 悬停快捷条, 右键与 ⋯ 同一个菜单, 多选勾选框。
 * 群聊 (MessageItem) 与云 Agent 对话 (cloudagent/Messages) 共用, 各自只给内容与操作。
 */
export function ChatRow({ id, mine, head, avatar, meta, quote, children, hit, plain = true, bare, badge, after, quick, menu, selecting, selected, onToggle }: Props) {
  // 菜单从 ⋯ 打开时贴着按钮, 右键打开时出在鼠标处 (仿 QQ)
  const [open, setOpen] = useState<"btn" | { x: number; y: number } | null>(null);
  // 右键等同安卓长按: 打开同一个菜单; 多选中右键与点击都只切换选中
  const onContext = (e: MouseEvent) => {
    if ((e.target as HTMLElement).closest("a")) return;
    e.preventDefault();
    if (selecting) return onToggle();
    const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setOpen({ x: e.clientX - box.left, y: e.clientY - box.top });
  };
  const items = (
    <DropdownMenuContent align={mine ? "end" : "start"}>
      {menu.map((a) => (
        <DropdownMenuItem key={a.id} variant={a.destructive ? "destructive" : undefined} onSelect={a.run}>
          {a.icon}
          {a.label}
        </DropdownMenuItem>
      ))}
    </DropdownMenuContent>
  );
  const at = open && open !== "btn" ? open : null;
  const body = (
    <div id={id} onContextMenu={onContext} className={`aioa-rise aioa-msg group relative flex min-w-0 flex-1 gap-2 ${mine ? "flex-row-reverse" : ""} ${head ? "aioa-msg-head mt-2" : ""}`}>
      <DropdownMenu open={at !== null} onOpenChange={(o) => !o && setOpen(null)}>
        <DropdownMenuTrigger asChild>
          <span aria-hidden className="pointer-events-none absolute size-px" style={{ left: at?.x ?? 0, top: at?.y ?? 0 }} />
        </DropdownMenuTrigger>
        {at && items}
      </DropdownMenu>
      <div className="aioa-msg-av w-8 shrink-0">{head && avatar}</div>
      <div className={`flex min-w-0 flex-1 flex-col gap-1 ${mine ? "items-end" : "items-start"}`}>
        {head && <span className="text-xs text-muted-foreground">{meta}</span>}
        {quote}
        <div className={`flex max-w-[85%] items-end gap-1 ${mine ? "flex-row-reverse" : ""}`}>
          {bare ? (
            <div className={`flex min-w-0 flex-col gap-1 ${mine ? "items-end" : "items-start"}`}>{children}</div>
          ) : (
          <div
            className={`aioa-msg-bubble min-w-0 ${plain ? "whitespace-pre-wrap" : ""} break-words rounded-2xl px-3 py-2 text-sm ${mine ? "bg-primary text-primary-foreground" : "bg-muted text-foreground"} ${hit ? "ring-2 ring-brand" : ""}`}
          >
            {children}
          </div>
          )}
          {badge}
          {/* 悬停快捷条 (仿 QQ 电脑版) */}
          <div
            className={`flex shrink-0 items-center gap-0.5 rounded-lg border border-border/60 bg-popover/90 p-0.5 shadow-xs backdrop-blur transition-opacity ${mine ? "flex-row-reverse" : ""} ${selecting ? "invisible" : open === "btn" ? "opacity-100" : HOVER_REVEAL}`}
          >
            {quick.map((a) => (
              <Button key={a.id} size="icon-xs" variant="ghost" aria-label={a.label} title={a.label} onClick={a.run} className="transition-transform active:scale-90">
                {a.icon}
              </Button>
            ))}
            <DropdownMenu open={open === "btn"} onOpenChange={(o) => setOpen(o ? "btn" : null)}>
              <DropdownMenuTrigger asChild>
                <Button size="icon-xs" variant="ghost" aria-label="更多操作" title="更多">
                  <Ellipsis />
                </Button>
              </DropdownMenuTrigger>
              {open === "btn" && items}
            </DropdownMenu>
          </div>
        </div>
        {after}
      </div>
    </div>
  );
  if (!selecting) return body;
  return (
    <div className="flex items-start gap-2" onClick={onToggle}>
      <Checkbox className={head ? "mt-8" : "mt-2"} checked={selected} aria-label="选中" onClick={(e) => e.stopPropagation()} onCheckedChange={onToggle} />
      {body}
    </div>
  );
}
