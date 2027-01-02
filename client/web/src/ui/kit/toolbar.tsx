import { Toolbar, ToolbarSearch, ToolbarSeparator, ToolbarSpacer } from "@hx/ui/ui/toolbar";
import type { ChangeEvent, ReactNode } from "react";

// 工具条 (插件界面 1.13 toolbar, 与安卓 KitToolbar 同名): 搜索框在左, 分段居中, 动作靠右, 一行排在内容上方; 底层是 HX-UI Toolbar (方向键在按钮与分段间移动)
// onChange: 边打边筛 (本地列表, 如插件页), 这时 value 受控; 只给 onSubmit 是回车才提交 (要请求服务端的)
// grow: 搜索框撑满剩余宽度 (窄栏里只有搜索加一两个动作), 这时不再放撑开的空白
export type KitToolbarSearch = { placeholder?: string; value?: string; onSubmit?: (q: string) => void; onChange?: (q: string) => void; grow?: boolean };

export function KitToolbar({ label = "工具条", search, segment, actions }: { label?: string; search?: KitToolbarSearch; segment?: ReactNode; actions?: ReactNode }) {
  return (
    <div data-kit="toolbar" className="min-w-0">
      <Toolbar aria-label={label} className={search?.grow ? "flex-nowrap gap-2" : "gap-2"}>
        {search && <Search s={search} />}
        {search && segment && <ToolbarSeparator />}
        {segment}
        {!search?.grow && <ToolbarSpacer />}
        {actions}
      </Toolbar>
    </div>
  );
}

function Search({ s }: { s: KitToolbarSearch }) {
  const live = s.onChange ? { value: s.value ?? "", onChange: (e: ChangeEvent<HTMLInputElement>) => s.onChange?.(e.target.value) } : { defaultValue: s.value };
  return <ToolbarSearch className={s.grow ? "min-w-0 flex-1" : "w-64 min-w-40"} placeholder={s.placeholder} aria-label={s.placeholder ?? "搜索"} {...live} onKeyDown={(e) => e.key === "Enter" && s.onSubmit?.(e.currentTarget.value.trim())} />;
}
