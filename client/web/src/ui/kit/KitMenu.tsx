import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@hx/ui/ui/context-menu";
import { Check, type LucideIcon } from "lucide-react";
import {
  isValidElement,
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
} from "react";
import { kitCopy } from "./feedback";

// 长按与右键菜单 (#535, docs/design/ui-spec/patterns/context-menu.md): 两端同名 KitMenu, 一种对象一份菜单项 (数据),
// 右键在指针处, 行尾 ⋯ 贴着按钮, 打开的是同一份。用 HX-UI ContextMenu: 一页挂一个, 隐藏触发点在目标位置补发一次 contextmenu
type Icon = LucideIcon | ReactElement;
// LucideIcon 是组件, 也收现成的元素 (消息行的操作与快捷条共用一个图标元素)
export type KitMenuItem =
  | {
      label: string;
      icon?: Icon;
      onSelect: () => void;
      danger?: boolean;
      hidden?: boolean;
      // 给了就画成勾选项, 勾表示开着
      checked?: boolean;
      disabled?: boolean;
      hint?: string;
      // 右侧的快捷键提示
      shortcut?: string;
    }
  | { label: string; icon?: Icon; hidden?: boolean; disabled?: boolean; items: KitMenuItem[] }
  | "sep"
  | { title: string };
export type Point = { x: number; y: number };
const RELEASE_GUARD_MS = 400;
const isSep = (it: KitMenuItem): it is "sep" => it === "sep";
const iconOf = (I?: Icon) => (!I ? null : isValidElement(I) ? I : <I />);
const isHidden = (it: KitMenuItem) => typeof it !== "string" && "hidden" in it && it.hidden === true;

/** 受控在一个点打开的菜单: at 变成一个点就在那里打开, 关上时回调 onClose; 条目一般用 KitMenuItems */
export function KitMenu({
  at,
  onClose,
  className = "min-w-44",
  label,
  onClosed,
  children,
}: {
  at: Point | null;
  onClose: () => void;
  className?: string;
  label?: string;
  // 菜单完全关掉 (焦点撤回) 后再跑: 焦点回到被点的行, 或就地改名的输入框拿焦点
  onClosed?: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const openedAt = useRef(0);
  useEffect(() => {
    if (!at) return;
    openedAt.current = performance.now();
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
        aria-label={label}
        // Linux / macOS 按下右键就弹菜单, 指针落在项上时松开右键会被 Radix 当成点了那一项 (#1312): 刚打开时的非左键松开不算
        onPointerUpCapture={(e) => {
          if (e.button !== 0 && performance.now() - openedAt.current < RELEASE_GUARD_MS) e.stopPropagation();
        }}
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          onClosed?.();
        }}
      >
        {children}
      </ContextMenuContent>
    </ContextMenu>
  );
}

/** 把菜单项渲染成条目; 带 items 的是子菜单 */
export function KitMenuItems({ items }: { items: KitMenuItem[] }) {
  const kept = items.filter((i) => !isHidden(i));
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
              className="max-w-56 truncate text-xs text-sem-text-muted"
            >
              {it.title}
            </ContextMenuLabel>
          );
        const icon = iconOf(it.icon);
        if ("items" in it)
          return (
            <ContextMenuSub key={i}>
              <ContextMenuSubTrigger disabled={it.disabled}>
                {icon}
                {it.label}
              </ContextMenuSubTrigger>
              <ContextMenuSubContent className="max-h-80 min-w-44 overflow-y-auto">
                <KitMenuItems items={it.items} />
              </ContextMenuSubContent>
            </ContextMenuSub>
          );
        // Checkable rows keep their icon and put the tick on the right, same as Android CheckItem
        if (it.checked !== undefined)
          return (
            <ContextMenuItem
              key={i}
              role="menuitemcheckbox"
              aria-checked={it.checked}
              disabled={it.disabled}
              title={it.hint}
              onSelect={it.onSelect}
            >
              {icon}
              <span className="flex-1">{it.label}</span>
              <Check className={it.checked ? "text-sem-accent" : "invisible"} />
            </ContextMenuItem>
          );
        return (
          <ContextMenuItem
            key={i}
            variant={it.danger ? "destructive" : "default"}
            disabled={it.disabled}
            title={it.hint}
            onSelect={it.onSelect}
          >
            {icon}
            {it.label}
            {it.shortcut && <ContextMenuShortcut>{it.shortcut}</ContextMenuShortcut>}
          </ContextMenuItem>
        );
      })}
    </>
  );
}

type Items = KitMenuItem[] | (() => KitMenuItem[]);

/**
 * 一页一个菜单: onContextMenu={menu.open(items)} 在指针处打开, ⋯ 按钮 onClick={menu.openFrom(items)} 贴着按钮下沿打开,
 * 两处给同一份菜单项。node 放进页面一次。
 */
export function useKitMenu(className?: string): {
  open: (items: Items) => (e: MouseEvent) => void;
  openFrom: (items: Items) => (e: MouseEvent) => void;
  // 菜单开着 (行要保持高亮, 悬停详情要收起时用)
  shown: boolean;
  node: ReactNode;
} {
  const [st, setSt] = useState<(Point & { items: KitMenuItem[] }) | null>(null);
  const show = useCallback((p: Point, items: Items) => setSt({ ...p, items: typeof items === "function" ? items() : items }), []);
  const open = useCallback(
    (items: Items) => (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      show({ x: e.clientX, y: e.clientY }, items);
    },
    [show],
  );
  const openFrom = useCallback(
    (items: Items) => (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      show({ x: r.left, y: r.bottom }, items);
    },
    [show],
  );
  const node = (
    <KitMenu at={st} onClose={() => setSt(null)} className={className}>
      <KitMenuItems items={st?.items ?? []} />
    </KitMenu>
  );
  return { open, openFrom, shown: st !== null, node };
}

/** 复制一段文字并提示 */
export const copyText = (text: string, what: string) =>
  void kitCopy(text, `已复制${what}`);

/** 当前页面地址加上 hash 的完整链接 */
export const fullLink = (hash: string) =>
  `${location.origin}${location.pathname}${hash.startsWith("#") ? hash : `#${hash}`}`;
