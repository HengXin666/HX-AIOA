import { useRef, type ReactElement, type ReactNode } from "react";
import { KitMenu, KitMenuItems, type KitMenuItem } from "../../kit/KitMenu";

// Agent GUI 会话树与终端文件树的右键菜单 (照 t3code contextMenuFallback: 菜单项是数据, 按 id 回调); 画法统一走 KitMenu (#535)
export type MenuItem = { id: string; label: string; icon?: ReactNode; disabled?: boolean; destructive?: boolean; sep?: boolean; shortcut?: string; children?: MenuItem[] };
export type MenuAt = { x: number; y: number; node: string | null; back: HTMLElement | null };

const toKit = (items: MenuItem[], pick: (id: string) => void): KitMenuItem[] =>
  items.flatMap((it): KitMenuItem[] => {
    const icon = it.icon as ReactElement | undefined;
    const one: KitMenuItem = it.children
      ? { label: it.label, icon, disabled: it.disabled, items: toKit(it.children, pick) }
      : { label: it.label, icon, disabled: it.disabled, danger: it.destructive, shortcut: it.shortcut, onSelect: () => pick(it.id) };
    return it.sep ? ["sep", one] : [one];
  });

// onPick 可以返回一个函数: 菜单完全关掉 (焦点陷阱撤掉) 之后再跑, 就地改名的输入框要靠它拿到焦点
type After = void | (() => void);
export function TreeMenu({ at, items, onPick, onClose }: { at: MenuAt | null; items: MenuItem[]; onPick: (id: string) => After; onClose: () => void }) {
  const after = useRef<After>(undefined);
  const back = useRef<HTMLElement | null>(null);
  back.current = at?.back ?? back.current;
  return (
    <KitMenu
      at={at}
      onClose={onClose}
      className="min-w-52"
      label="操作"
      onClosed={() => {
        // 焦点回到右键的那一行, 键盘接着用; 选的项要接着操作 (改名) 时交给它
        const run = after.current;
        after.current = undefined;
        if (run) run();
        else back.current?.focus();
      }}
    >
      <KitMenuItems items={toKit(items, (id) => (after.current = onPick(id)))} />
    </KitMenu>
  );
}
