import type { ViewNode } from "@hx-aioa/protocol";
import { useState } from "react";
import { KitCellGrid, KitMenu, KitMenuItems } from "../kit";
import { useAsk } from "./ctx";

// 插件界面 1.5 (#942): 格子节点 → KitCellGrid; 点一格执行 action, 写了 confirm 先确认;
// 有 menu 时 (#2204) 右键一格弹出菜单, 执行时 args 带上 cell: 那一格的 id
export function ViewGrid({ n }: { n: Extract<ViewNode, { t: "grid" }> }) {
  const ask = useAsk();
  const [menu, setMenu] = useState<{
    at: { x: number; y: number };
    cell: string;
  } | null>(null);
  const items = n.items.map((c) => {
    const a = c.action;
    return {
      id: c.id,
      label: c.label,
      on: c.on,
      tone: c.tone,
      dim: c.dim,
      note: c.note,
      next: c.next,
      count: c.count,
      onOpen: a ? () => ask.go(a) : undefined,
      onMenu:
        n.menu && a
          ? (at: { x: number; y: number }) => setMenu({ at, cell: c.id })
          : undefined,
    };
  });
  return (
    <>
      <KitCellGrid
        items={items}
        title={n.title}
        note={n.note}
        empty={n.empty}
      />
      {n.menu && (
        <KitMenu at={menu?.at ?? null} onClose={() => setMenu(null)}>
          <KitMenuItems
            items={n.menu.map((m) => ({
              label: m.label,
              danger: m.tone === "danger",
              onSelect: () =>
                menu && ask.go({ ...m, args: { ...m.args, cell: menu.cell } }),
            }))}
          />
        </KitMenu>
      )}
      {ask.dialog}
    </>
  );
}
