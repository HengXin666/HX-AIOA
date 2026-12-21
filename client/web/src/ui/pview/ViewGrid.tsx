import { confirmParts, type ViewAction, type ViewNode } from "@hx-aioa/protocol";
import { useContext, useState } from "react";
import { KitCellGrid, KitConfirm } from "../kit";
import { ActCtx } from "./ctx";

// 插件界面 1.5 (#942): 格子节点 → KitCellGrid; 点一格执行 action, 写了 confirm 先确认
export function ViewGrid({ n }: { n: Extract<ViewNode, { t: "grid" }> }) {
  const act = useContext(ActCtx);
  const [ask, setAsk] = useState<ViewAction | null>(null);
  const parts = ask?.confirm ? confirmParts(ask.confirm, ask.label) : null;
  const items = n.items.map((c) => {
    const a = c.action;
    return { id: c.id, label: c.label, on: c.on, tone: c.tone, dim: c.dim, note: c.note, onOpen: a ? () => (a.confirm ? setAsk(a) : void act(a)) : undefined };
  });
  return (
    <>
      <KitCellGrid items={items} title={n.title} note={n.note} empty={n.empty} />
      {ask && parts && <KitConfirm open onOpenChange={(o) => !o && setAsk(null)} title={parts.title} description={parts.description} action={ask.label} danger={ask.tone === "danger"} onConfirm={() => void act(ask)} />}
    </>
  );
}
