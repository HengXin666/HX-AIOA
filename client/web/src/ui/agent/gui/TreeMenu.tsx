import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from "@hx/ui/ui/dropdown-menu";
import { Fragment, useRef, type ReactNode } from "react";

// 右键菜单 (照 t3code contextMenuFallback: 在指针处弹出, 菜单项是数据): HX-UI 还没有 ContextMenu, 用 DropdownMenu 挂在指针处的空锚点上
export type MenuItem = { id: string; label: string; icon?: ReactNode; disabled?: boolean; destructive?: boolean; sep?: boolean; shortcut?: string; children?: MenuItem[] };
export type MenuAt = { x: number; y: number; node: string | null; back: HTMLElement | null };

function Items({ items, onPick }: { items: MenuItem[]; onPick: (id: string) => void }) {
  return items.map((it) => (
    <Fragment key={it.id}>
      {it.sep && <DropdownMenuSeparator />}
      {it.children ? (
        <DropdownMenuSub>
          <DropdownMenuSubTrigger disabled={it.disabled} className="gap-2 [&_svg:not([class*='size-'])]:size-4 [&_svg]:text-muted-foreground">
            {it.icon}
            {it.label}
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="max-h-80 min-w-44 overflow-y-auto">
            <Items items={it.children} onPick={onPick} />
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      ) : (
        <DropdownMenuItem disabled={it.disabled} variant={it.destructive ? "destructive" : "default"} onSelect={() => onPick(it.id)}>
          {it.icon}
          {it.label}
          {it.shortcut && <DropdownMenuShortcut>{it.shortcut}</DropdownMenuShortcut>}
        </DropdownMenuItem>
      )}
    </Fragment>
  ));
}

// onPick 可以返回一个函数: 菜单完全关掉 (焦点陷阱撤掉) 之后再跑, 就地改名的输入框要靠它拿到焦点
type After = void | (() => void);
export function TreeMenu({ at, items, onPick, onClose }: { at: MenuAt | null; items: MenuItem[]; onPick: (id: string) => After; onClose: () => void }) {
  const after = useRef<After>(undefined);
  return (
    <DropdownMenu open={at !== null} onOpenChange={(o) => !o && onClose()}>
      <DropdownMenuTrigger asChild>
        <span aria-hidden className="pointer-events-none fixed size-0" style={{ left: at?.x ?? 0, top: at?.y ?? 0 }} />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="min-w-52"
        aria-label="操作"
        onCloseAutoFocus={(e) => {
          // 焦点回到右键的那一行, 键盘接着用; 选的项要接着操作 (改名) 时交给它
          e.preventDefault();
          const run = after.current;
          after.current = undefined;
          if (run) run();
          else at?.back?.focus();
        }}
      >
        <Items items={items} onPick={(id) => (after.current = onPick(id))} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
