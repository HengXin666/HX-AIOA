import { ConfirmDialog, type ConfirmDialogProps } from "@hx/ui/ui/confirm-dialog";

// 确认与危险操作 (#535, docs/design/ui-spec/patterns/confirm.md): 全站唯一的二次确认, 与安卓 KitConfirm 同参数。
// 标题 "动词 对象?", 说明只写后果, 按钮 取消 在左, 动词在右; danger 时动词键变红。取消键文字固定, 不给改。
export type KitConfirmProps = Omit<ConfirmDialogProps, "confirmLabel" | "cancelLabel" | "tone"> & {
  /** 确认键上的动词, 与标题的动词相同 (删除 / 退出 / 移出 / 吊销), 不写 "确定" */
  action: string;
  /** 删除, 退出, 移出, 吊销, 清空这类不能撤销或让人失去访问的操作 */
  danger?: boolean;
};

export function KitConfirm({ action, danger = false, ...rest }: KitConfirmProps) {
  return <ConfirmDialog {...rest} confirmLabel={action} tone={danger ? "destructive" : "default"} />;
}
