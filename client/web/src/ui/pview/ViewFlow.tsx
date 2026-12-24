import { confirmParts, type ViewAction, type ViewNode } from "@hx-aioa/protocol";
import { useContext } from "react";
import { KitFlow } from "../kit";
import { ActCtx, FlowOpenCtx } from "./ctx";

// 插件界面 1.7 (#1104): 依赖流节点 → KitFlow; 动作补上参数: check 加 id, link / unlink 加 from 与 to
const withArgs = (a: ViewAction, more: Record<string, string>): ViewAction => ({ ...a, args: { ...a.args, ...more } });

export function ViewFlow({ n }: { n: Extract<ViewNode, { t: "flow" }> }) {
  const act = useContext(ActCtx);
  const host = useContext(FlowOpenCtx);
  const { check, open, link, unlink } = n;
  const ask = unlink?.confirm ? confirmParts(unlink.confirm, unlink.label) : null;
  return (
    <KitFlow
      items={n.items}
      title={n.title}
      count={n.count}
      graph={n.graph}
      show={n.show}
      empty={n.empty}
      checkLabel={check?.label}
      onCheck={check && ((id) => void act(withArgs(check, { id })))}
      onOpen={open && ((id) => void (host?.(id) || act(withArgs(open, { id }))))}
      onLink={link && ((from, to) => void act(withArgs(link, { from, to })))}
      onUnlink={unlink && ((e) => void act(withArgs({ ...unlink, confirm: undefined }, { from: e.from, to: e.to })))}
      unlinkConfirm={ask && unlink ? { title: ask.title, description: ask.description, action: unlink.label } : undefined}
    />
  );
}
