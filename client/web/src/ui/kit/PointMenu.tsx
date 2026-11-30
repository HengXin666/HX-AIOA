import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@hx/ui/ui/context-menu";
import type { LucideIcon } from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import { toast } from "sonner";

// 通用右键菜单 (#167): 任何列表项都能挂, onContextMenu={menu.open(items)} 一行接上。
// 用 HX-UI ContextMenu (2.12.0, #76): 一页只挂一个菜单, 被点的元素把指针位置交给它,
// 由隐藏的触发点在同一位置补发一次 contextmenu, 位置, 键盘, 关闭都走 ContextMenu 自己的逻辑
export type MenuItem =
  | {
      label: string;
      icon?: LucideIcon;
      onSelect: () => void;
      danger?: boolean;
      hidden?: boolean;
      // 给了就画成勾选项, 勾表示开着
      checked?: boolean;
      disabled?: boolean;
    }
  | "sep"
  | { title: string };
export type Point = { x: number; y: number };
const isSep = (it: MenuItem): it is "sep" => it === "sep";

/** 受控在指针处打开的 ContextMenu: at 变成一个点就在那里打开, 关上时回调 onClose */
export function PointContext({
  at,
  onClose,
  className = "min-w-44",
  children,
}: {
  at: Point | null;
  onClose: () => void;
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!at) return;
    ref.current?.dispatchEvent(
      new window.MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: at.x,
        clientY: at.y,
      }),
    );
  }, [at]);
  return (
    <ContextMenu modal={false} onOpenChange={(o) => !o && onClose()}>
      <ContextMenuTrigger asChild>
        {/* 只拦住冒泡, 别让外层的 onContextMenu 再接一次 */}
        <span
          ref={ref}
          aria-hidden
          className="pointer-events-none fixed top-0 left-0 size-0"
          onContextMenu={(e) => e.stopPropagation()}
        />
      </ContextMenuTrigger>
      <ContextMenuContent
        className={className}
        onCloseAutoFocus={(e) => e.preventDefault()}
      >
        {children}
      </ContextMenuContent>
    </ContextMenu>
  );
}

/** 把菜单项渲染成 ContextMenu 的条目 */
export function MenuItems({ items }: { items: MenuItem[] }) {
  const kept = items.filter(
    (i) => typeof i === "string" || !("label" in i) || !i.hidden,
  );
  // 藏掉条目后分隔线可能落在头尾或连着两条, 只留夹在内容中间的
  const shown = kept.filter(
    (it, i) =>
      !isSep(it) || (i > 0 && i < kept.length - 1 && !isSep(kept[i + 1]!)),
  );
  return (
    <>
      {shown.map((it, i) => {
        if (isSep(it)) return <ContextMenuSeparator key={i} />;
        if ("title" in it)
          return (
            <ContextMenuLabel
              key={i}
              className="max-w-56 truncate text-xs text-muted-foreground"
            >
              {it.title}
            </ContextMenuLabel>
          );
        const Icon = it.icon;
        if (it.checked !== undefined)
          return (
            <ContextMenuCheckboxItem
              key={i}
              checked={it.checked}
              disabled={it.disabled}
              onSelect={it.onSelect}
            >
              {it.label}
            </ContextMenuCheckboxItem>
          );
        return (
          <ContextMenuItem
            key={i}
            variant={it.danger ? "destructive" : "default"}
            disabled={it.disabled}
            onSelect={it.onSelect}
          >
            {Icon && <Icon />}
            {it.label}
          </ContextMenuItem>
        );
      })}
    </>
  );
}

export function usePointMenu(): {
  open: (items: MenuItem[] | (() => MenuItem[])) => (e: MouseEvent) => void;
  node: ReactNode;
} {
  const [st, setSt] = useState<(Point & { items: MenuItem[] }) | null>(null);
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
  const node = (
    <PointContext at={st} onClose={() => setSt(null)}>
      <MenuItems items={st?.items ?? []} />
    </PointContext>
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
