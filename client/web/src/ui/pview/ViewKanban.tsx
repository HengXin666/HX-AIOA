import type { ViewAction, ViewNode } from "@hx-aioa/protocol";
import { useContext } from "react";
import { KitKanban } from "../kit";
import { ActCtx } from "./ctx";

// 插件界面 1.11 (#1308): 看板节点 → KitKanban; 动作补上参数: check / open 加 id, move 加 id 与 to
const withArgs = (a: ViewAction, more: Record<string, string>): ViewAction => ({ ...a, args: { ...a.args, ...more } });

export function ViewKanban({ n }: { n: Extract<ViewNode, { t: "kanban" }> }) {
  const act = useContext(ActCtx);
  const { check, open, move } = n;
  return (
    <KitKanban
      columns={n.columns}
      title={n.title}
      empty={n.empty}
      onCheck={check && ((id) => void act(withArgs(check, { id })))}
      onOpen={open && ((id) => void act(withArgs(open, { id })))}
      onMove={move && ((id, to) => void act(withArgs(move, { id, to })))}
    />
  );
}
