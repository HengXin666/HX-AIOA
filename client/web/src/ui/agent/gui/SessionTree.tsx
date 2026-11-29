import { AG_TREE_NAME_MAX } from "@hx-aioa/protocol";
import { Input } from "@hx/ui/ui/input";
import { Tree, type TreeNode } from "@hx/ui/ui/tree";
import { useEffect, useLayoutEffect, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from "react";
import { DRAG_EXPAND_MS, LONG_PRESS_MS } from "../../../agentgui/constants";
import type { DropPos, GuiNode } from "../../../agentgui/tree-model";

// 左栏的树: HX-UI Tree (展开收起, 方向键, 打字跳转) 外面包一层, 补 t3code 左栏有的右键 / 长按菜单, 就地改名, 拖放 (HX-UI Tree 还没有, 见 HX-UI issue)
// 行与节点的对应: 每行标签里放一个 data-node, 事件从行往上冒到这一层再认是哪个节点
const MIME = "application/x-hx-ag-node";
const NODE_ATTR = "data-node";
const ROW = "[role=treeitem]";
const MOVE_SLOP = 8;
type Ind = { top: number; left: number; box: boolean; height: number };
export type TreeHandlers = {
  onOpen: (n: GuiNode) => void;
  onMenu: (n: GuiNode | null, x: number, y: number, back: HTMLElement | null) => void;
  onKey?: (n: GuiNode, e: KeyboardEvent) => void;
  canDrop?: (drag: string, target: string | null, pos: DropPos) => boolean;
  onDrop?: (drag: string, target: string | null, pos: DropPos) => void;
  onRename?: (n: GuiNode, name: string | null) => void;
};
type Props = TreeHandlers & {
  label: string;
  roots: GuiNode[];
  expanded: string[];
  onExpanded: (id: string, open: boolean) => void;
  active?: string;
  renaming?: string | null;
  row: (n: GuiNode) => { label: ReactNode; icon?: ReactNode; iconOpen?: ReactNode; trailing?: ReactNode };
  className?: string;
};

const nodeOf = (el: Element | null): string | null => el?.closest(ROW)?.querySelector(`[${NODE_ATTR}]`)?.getAttribute(NODE_ATTR) ?? null;
const coarse = (): boolean => matchMedia("(pointer: coarse)").matches;

export function SessionTree({ className = "", label, roots, expanded, onExpanded, active, renaming, row, onOpen, onMenu, onKey, canDrop, onDrop, onRename }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const byId = useRef(new Map<string, GuiNode>());
  const [drag, setDrag] = useState<string | null>(null);
  const [ind, setInd] = useState<Ind | null>(null);
  const drop = useRef<{ target: string | null; pos: DropPos } | null>(null);
  const hover = useRef<{ id: string; timer: ReturnType<typeof setTimeout> } | null>(null);
  const press = useRef<{ x: number; y: number; timer: ReturnType<typeof setTimeout>; at: number } | null>(null);
  const lastPress = useRef(0);
  byId.current = new Map();
  const toNode = (n: GuiNode): TreeNode<GuiNode> => {
    byId.current.set(n.id, n);
    const r = row(n);
    const editing = renaming === n.id;
    return {
      id: n.id,
      textValue: n.name,
      label: editing ? <RenameInput value={n.name} onDone={(v) => (onRename?.(n, v), requestAnimationFrame(() => rowEl(n.id)?.focus()))} /> : <span {...{ [NODE_ATTR]: n.id }} className="flex min-w-0 items-center gap-1.5">{r.label}</span>,
      icon: r.icon,
      iconExpanded: r.iconOpen,
      trailing: editing ? undefined : r.trailing,
      children: n.kind === "session" ? undefined : n.children.map(toNode),
      data: n,
    };
  };
  const nodes = roots.map(toNode);
  const dnd = Boolean(onDrop);

  // 整行可拖 (手机不开, 手机用菜单里的 "移动到"); 改名中的那行不拖
  useLayoutEffect(() => {
    if (!dnd || coarse()) return;
    for (const el of wrap.current?.querySelectorAll<HTMLElement>(ROW) ?? []) el.draggable = nodeOf(el) !== renaming;
  });
  useEffect(() => () => clearTimeout(hover.current?.timer), []);

  const node = (id: string | null) => (id ? (byId.current.get(id) ?? null) : null);
  const rowEl = (id: string) => [...(wrap.current?.querySelectorAll<HTMLElement>(ROW) ?? [])].find((el) => nodeOf(el) === id) ?? null;
  const menuAtRow = (n: GuiNode) => {
    const el = rowEl(n.id);
    const r = el?.getBoundingClientRect();
    onMenu(n, r ? r.left + 24 : 0, r ? r.bottom : 0, el);
  };

  const clearDrag = () => {
    setDrag(null);
    setInd(null);
    drop.current = null;
    clearTimeout(hover.current?.timer);
    hover.current = null;
  };
  const onDragOver = (e: DragEvent) => {
    if (!drag || !e.dataTransfer.types.includes(MIME)) return;
    const box = wrap.current!.getBoundingClientRect();
    const el = (e.target as Element).closest(ROW) as HTMLElement | null;
    const id = el ? nodeOf(el) : null;
    const t = node(id);
    let pos: DropPos = "after";
    if (el && t) {
      const r = el.getBoundingClientRect();
      const f = (e.clientY - r.top) / r.height;
      pos = t.kind === "session" ? (f < 0.5 ? "before" : "after") : f < 0.3 ? "before" : f > 0.7 ? "after" : "inside";
    }
    if (!canDrop?.(drag, t ? t.id : null, pos)) return setInd(null), void (drop.current = null);
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    drop.current = { target: t ? t.id : null, pos };
    const rows = wrap.current!.querySelectorAll<HTMLElement>(ROW);
    const ref = el ?? rows[rows.length - 1];
    if (!ref) return setInd({ top: 0, left: 8, box: false, height: 0 });
    const r = ref.getBoundingClientRect();
    const level = el ? Number(el.getAttribute("aria-level") ?? 1) : 1;
    const left = 8 + (level - 1) * 16;
    if (pos === "inside" && t?.kind !== "session") setInd({ top: r.top - box.top, left: 0, box: true, height: r.height });
    else setInd({ top: (pos === "before" ? r.top : r.bottom) - box.top - 1, left, box: false, height: 2 });
    // 停在收起的文件夹上: 过一会儿自动展开
    if (pos === "inside" && t && el?.getAttribute("aria-expanded") === "false") {
      if (hover.current?.id !== t.id) {
        clearTimeout(hover.current?.timer);
        hover.current = { id: t.id, timer: setTimeout(() => onExpanded(t.id, true), DRAG_EXPAND_MS) };
      }
    } else if (hover.current) {
      clearTimeout(hover.current.timer);
      hover.current = null;
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (renaming) return;
    const n = node(nodeOf(e.target as Element));
    if (!n) return;
    if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
      e.preventDefault();
      return menuAtRow(n);
    }
    onKey?.(n, e);
  };

  const cancelPress = () => {
    if (press.current) clearTimeout(press.current.timer);
    press.current = null;
  };

  return (
    <div
      ref={wrap}
      className={`relative px-2 [-webkit-touch-callout:none] ${className}`}
      onKeyDown={onKeyDown}
      onContextMenu={(e) => {
        e.preventDefault();
        // 手机长按已经弹过一次
        if (Date.now() - lastPress.current < LONG_PRESS_MS * 2) return;
        const el = (e.target as Element).closest(ROW) as HTMLElement | null;
        onMenu(node(nodeOf(e.target as Element)), e.clientX, e.clientY, el);
      }}
      onTouchStart={(e) => {
        const t = e.touches[0];
        if (!t || e.touches.length > 1) return cancelPress();
        const target = e.target as Element;
        const timer = setTimeout(() => {
          lastPress.current = Date.now();
          onMenu(node(nodeOf(target)), t.clientX, t.clientY, target.closest(ROW) as HTMLElement | null);
        }, LONG_PRESS_MS);
        press.current = { x: t.clientX, y: t.clientY, timer, at: Date.now() };
      }}
      onTouchMove={(e) => {
        const t = e.touches[0];
        if (press.current && t && Math.hypot(t.clientX - press.current.x, t.clientY - press.current.y) > MOVE_SLOP) cancelPress();
      }}
      onTouchEnd={cancelPress}
      onTouchCancel={cancelPress}
      onDragStart={(e) => {
        const id = nodeOf(e.target as Element);
        if (!id || !dnd) return e.preventDefault();
        e.dataTransfer.setData(MIME, id);
        e.dataTransfer.setData("text/plain", node(id)?.name ?? id);
        e.dataTransfer.effectAllowed = "move";
        setDrag(id);
      }}
      onDragOver={onDragOver}
      onDragLeave={(e) => !wrap.current?.contains(e.relatedTarget as Node | null) && setInd(null)}
      onDrop={(e) => {
        const d = drop.current;
        if (drag && d) {
          e.preventDefault();
          onDrop?.(drag, d.target, d.pos);
        }
        clearDrag();
      }}
      onDragEnd={clearDrag}
    >
      <Tree<GuiNode>
        aria-label={label}
        // HX-UI Tree 的收起动画在频繁重渲染下会卡住离开的行 (子项不消失且 inert 点不动), 见 HX-UI#80; 先关动画
        animation="none"
        empty={<></>}
        nodes={nodes}
        expanded={expanded}
        onExpandedChange={(_, c) => onExpanded(c.id, c.expanded)}
        selected={active ? [active] : []}
        onSelectedChange={(ids) => {
          const n = node(ids[0] ?? null);
          if (n?.kind === "session") onOpen(n);
        }}
        onAction={(t) => t.data && onOpen(t.data)}
        className={drag ? "[&_[role=treeitem]]:transition-none" : undefined}
      />
      {ind && (
        <div
          aria-hidden
          className={ind.box ? "pointer-events-none absolute inset-x-2 rounded-md ring-2 ring-primary/70 ring-inset" : "pointer-events-none absolute right-2 rounded-full bg-primary"}
          style={{ top: ind.top, left: ind.box ? undefined : ind.left, height: ind.height }}
        />
      )}
    </div>
  );
}

// 就地改名: Enter / 失焦保存, Esc 取消; 键盘与点击不往树上冒 (树会把字母当跳转)
function RenameInput({ value, onDone }: { value: string; onDone: (v: string | null) => void }) {
  const [v, setV] = useState(value);
  const done = useRef(false);
  const finish = (x: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(x === null || !x.trim() || x.trim() === value ? null : x.trim());
  };
  const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();
  return (
    <Input
      autoFocus
      aria-label="新名字"
      value={v}
      maxLength={AG_TREE_NAME_MAX}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => finish(v)}
      onClick={stop}
      onDoubleClick={stop}
      onMouseDown={stop}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Enter") finish(v);
        if (e.key === "Escape") finish(null);
      }}
      className="h-6 px-1.5 py-0 text-sm"
    />
  );
}
