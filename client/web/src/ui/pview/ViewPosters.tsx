import { confirmParts, type ViewAction, type ViewNode, type ViewPoster } from "@hx-aioa/protocol";
import { useContext, useState } from "react";
import { KitConfirm, KitPoster, KitPosterGrid } from "../kit";
import { ActCtx } from "./ctx";

// 插件界面 1.4 (#909): 海报墙节点 → KitPosterGrid + KitPoster; 点整张执行 action, 写了 confirm 先确认
function Poster({ p }: { p: ViewPoster }) {
  const act = useContext(ActCtx);
  const [ask, setAsk] = useState<ViewAction | null>(null);
  const a = p.action;
  const open = a ? () => (a.confirm ? setAsk(a) : void act(a)) : undefined;
  const parts = ask?.confirm ? confirmParts(ask.confirm, ask.label) : null;
  return (
    <>
      <KitPoster title={p.title} cover={p.cover} sub={p.sub} badge={p.badge} progress={p.progress} dim={p.dim} onOpen={open} />
      {ask && parts && <KitConfirm open onOpenChange={(o) => !o && setAsk(null)} title={parts.title} description={parts.description} action={ask.label} danger={ask.tone === "danger"} onConfirm={() => void act(ask)} />}
    </>
  );
}

export function ViewPosters({ n }: { n: Extract<ViewNode, { t: "posters" }> }) {
  return (
    <KitPosterGrid empty={n.empty}>
      {n.items.map((p) => (
        <Poster key={p.id} p={p} />
      ))}
    </KitPosterGrid>
  );
}
