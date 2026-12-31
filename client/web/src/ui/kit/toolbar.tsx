import { Toolbar, ToolbarSearch, ToolbarSeparator, ToolbarSpacer } from "@hx/ui/ui/toolbar";
import type { ReactNode } from "react";

// 工具条 (插件界面 1.13 toolbar, 与安卓 KitToolbar 同名): 搜索框在左, 分段居中, 动作靠右, 一行排在内容上方; 底层是 HX-UI Toolbar (方向键在按钮与分段间移动)
export type KitToolbarSearch = { placeholder?: string; value?: string; onSubmit: (q: string) => void };

export function KitToolbar({ label = "工具条", search, segment, actions }: { label?: string; search?: KitToolbarSearch; segment?: ReactNode; actions?: ReactNode }) {
  return (
    <div data-kit="toolbar" className="min-w-0">
      <Toolbar aria-label={label} className="gap-2">
        {search && <ToolbarSearch className="w-64 min-w-40" placeholder={search.placeholder} defaultValue={search.value} aria-label={search.placeholder ?? "搜索"} onKeyDown={(e) => e.key === "Enter" && search.onSubmit(e.currentTarget.value.trim())} />}
        {search && segment && <ToolbarSeparator />}
        {segment}
        <ToolbarSpacer />
        {actions}
      </Toolbar>
    </div>
  );
}
