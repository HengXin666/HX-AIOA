import type { ReactNode } from "react";

// 动作与表单的排法 (#214): 按钮一律 HX-UI Button (主次与危险由 variant 定, 危险操作配 ConfirmDialog), 这里只管排列
/** 一排按钮, 换行不挤。 */
export function KitActions({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-2">{children}</div>;
}

/** 表单: 字段 (每个包在 HX-UI Field 里) 横排换行, 动作贴在末尾。 */
export function KitForm({ fields, actions }: { fields: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end gap-2">
      {fields}
      {actions}
    </div>
  );
}
