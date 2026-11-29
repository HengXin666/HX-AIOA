import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@hx/ui/ui/dropdown-menu";
import type { LucideIcon } from "lucide-react";
import { useCallback, useState, type MouseEvent, type ReactNode } from "react";
import { toast } from "sonner";

// 通用右键菜单 (#167): 任何列表项都能挂, onContextMenu={menu.open(items)} 一行接上。
// HX-UI ContextMenu 在 PR #77 (issue #76), 合并发版前用受控 DropdownMenu 在指针处打开; 合并后换成 @hx/ui/ui/context-menu
export type MenuItem =
  | {
      label: string;
      icon?: LucideIcon;
      onSelect: () => void;
      danger?: boolean;
      hidden?: boolean;
    }
  | "sep"
  | { title: string };
type State = { x: number; y: number; items: MenuItem[] } | null;

export function usePointMenu(): {
  open: (items: MenuItem[] | (() => MenuItem[])) => (e: MouseEvent) => void;
  node: ReactNode;
} {
  const [st, setSt] = useState<State>(null);
  const open = useCallback(
    (items: MenuItem[] | (() => MenuItem[])) => (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setSt({
        x: e.clientX,
        y: e.clientY,
        items: typeof items === "function" ? items() : items,
      });
    },
    [],
  );
  const shown = (st?.items ?? []).filter(
    (i) => typeof i === "string" || !("label" in i) || !i.hidden,
  );
  const node = (
    <DropdownMenu
      key={st ? `${st.x},${st.y}` : "closed"}
      open={st !== null}
      onOpenChange={(o) => !o && setSt(null)}
      modal={false}
    >
      <DropdownMenuTrigger asChild>
        <span
          aria-hidden
          className="pointer-events-none fixed size-0"
          style={{ left: st?.x ?? 0, top: st?.y ?? 0 }}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        side="bottom"
        sideOffset={2}
        className="min-w-44"
        onCloseAutoFocus={(e) => e.preventDefault()}
      >
        {shown.map((it, i) => {
          if (it === "sep") return <DropdownMenuSeparator key={i} />;
          if ("title" in it)
            return (
              <DropdownMenuLabel
                key={i}
                className="max-w-56 truncate text-xs text-muted-foreground"
              >
                {it.title}
              </DropdownMenuLabel>
            );
          const Icon = it.icon;
          return (
            <DropdownMenuItem
              key={i}
              variant={it.danger ? "destructive" : "default"}
              onSelect={it.onSelect}
            >
              {Icon && <Icon />}
              {it.label}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
  return { open, node };
}

/** 复制一段文字并提示 */
export const copyText = (text: string, what: string) =>
  void navigator.clipboard.writeText(text).then(
    () => toast.success(`已复制${what}`),
    () => toast.error("复制失败"),
  );

/** 当前页面地址加上 hash 的完整链接 */
export const fullLink = (hash: string) =>
  `${location.origin}${location.pathname}${hash.startsWith("#") ? hash : `#${hash}`}`;
