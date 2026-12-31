import type { ReactNode } from "react";
import { Toolbar, ToolbarSearch, ToolbarSeparator, ToolbarSpacer } from "./hx-next";

// 工具条 (插件界面 1.13 toolbar, 与安卓 KitToolbar 同名): 搜索框在左, 分段居中, 动作靠右, 一行排在内容上方; 底层是 HX-UI Toolbar (2.32.0 发版前经 hx-next.tsx 垫片)
export type KitToolbarSearch = { placeholder?: string; value?: string; onSubmit: (q: string) => void };

export function KitToolbar({ label = "工具条", search, segment, actions }: { label?: string; search?: KitToolbarSearch; segment?: ReactNode; actions?: ReactNode }) {
  return (
    <div data-kit="toolbar" className="min-w-0">
      <Toolbar label={label}>
        {search && <ToolbarSearch placeholder={search.placeholder} value={search.value} onSubmit={search.onSubmit} />}
        {search && segment && <ToolbarSeparator />}
        {segment}
        <ToolbarSpacer />
        {actions}
      </Toolbar>
    </div>
  );
}
