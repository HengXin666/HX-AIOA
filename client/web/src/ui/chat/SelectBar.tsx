import { Button } from "@hx/ui/ui/button";
import { ConfirmDialog } from "@hx/ui/ui/confirm-dialog";
import { Forward, Layers, Star, Trash2, X } from "lucide-react";
import type { ReactElement, ReactNode } from "react";
import { toast } from "sonner";
import type { Message } from "../../core/chats";
import { favorite, removeMessages } from "../../core/msg-actions";
import type { ForwardMode } from "./ForwardDialog";
import { DELETE_NOTE, type DeleteKind } from "./msg-perms";

// can: 本群的收藏与删除方式 (msg-perms.ts 按群身份算)
type Props = { channel: string; items: Message[]; can: { favorite: boolean; delete: DeleteKind }; onForward: (mode: ForwardMode) => void; onDone: () => void };

// 多选操作条 (对照安卓 ChatSelect.kt): 逐条转发, 合并转发, 收藏, 删除; 替代输入框的位置
export function SelectBar({ channel, items, can, onForward, onDone }: Props) {
  const none = items.length === 0;
  const starAll = async () => {
    const failed = (await Promise.allSettled(items.map((m) => favorite(m.seq)))).filter((r) => r.status === "rejected").length;
    if (failed) toast.error(`${failed} 条没有成功`);
    else toast.success("已收藏");
    onDone();
  };

  return (
    <SelectionBar count={items.length} onForward={onForward} onDone={onDone}>
      {can.favorite && (
        <Button size="sm" variant="outline" disabled={none} onClick={() => void starAll()}>
          <Star />
          收藏
        </Button>
      )}
      <DeleteConfirm
        channel={channel}
        items={items}
        kind={can.delete}
        onDone={onDone}
        trigger={
          <Button size="sm" variant="outline" disabled={none}>
            <Trash2 />
            删除
          </Button>
        }
      />
    </SelectionBar>
  );
}

/** 删除确认 (单条菜单与多选共用): 管理员删所有人的, 其他人只删本机, 说明与安卓同文。 */
export function DeleteConfirm({ channel, items, kind, trigger, open, onDone }: { channel: string; items: Message[]; kind: DeleteKind; trigger?: ReactElement; open?: boolean; onDone: () => void }) {
  const confirm = async () => {
    const failed = await removeMessages(channel, items, kind);
    if (failed) toast.error(`${failed} 条没有删掉`);
    else toast.success(kind === "local" ? "已从本机删除" : "已删除");
    onDone();
  };
  return (
    <ConfirmDialog
      trigger={trigger}
      open={open}
      onOpenChange={open === undefined ? undefined : (o) => !o && onDone()}
      title={items.length > 1 ? `删除 ${items.length} 条消息?` : "删除这条消息?"}
      description={DELETE_NOTE[kind]}
      confirmLabel="删除"
      tone="destructive"
      onConfirm={confirm}
    />
  );
}

/**
 * 多选操作条的外框 (群聊与云 Agent 对话共用): 已选条数, 逐条转发, 合并转发 (bundle 为假时不给), 其余操作 (children), 退出。
 */
export function SelectionBar({ count, onForward, bundle = true, onDone, children }: { count: number; onForward: (mode: ForwardMode) => void; bundle?: boolean; onDone: () => void; children?: ReactNode }) {
  const none = count === 0;
  return (
    <div className="safe-bottom border-t border-border p-3">
      <div className="mx-auto flex max-w-3xl flex-wrap items-center gap-2">
        <span className="mr-auto text-sm text-muted-foreground">已选 {count} 条</span>
        <Button size="sm" variant="outline" disabled={none} onClick={() => onForward("each")}>
          <Forward />
          逐条转发
        </Button>
        {bundle && (
          <Button size="sm" variant="outline" disabled={none} onClick={() => onForward("bundle")}>
            <Layers />
            合并转发
          </Button>
        )}
        {children}
        <Button size="icon-sm" variant="ghost" aria-label="退出多选" onClick={onDone}>
          <X />
        </Button>
      </div>
    </div>
  );
}
