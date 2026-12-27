import { confirmParts, type ViewAction, type ViewNode, type ViewPoster } from "@hx-aioa/protocol";
import { useContext, useState } from "react";
import { KitConfirm, KitPoster, KitPosterGrid } from "../kit";
import { ActCtx } from "./ctx";

// 插件界面 1.4 (#909): 海报墙节点 → KitPosterGrid + KitPoster; 点整张执行 action, quick (#1069) 只执行 quick, 写了 confirm 都先确认
function Poster({ p }: { p: ViewPoster }) {
  const act = useContext(ActCtx);
  const [ask, setAsk] = useState<ViewAction | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (a: ViewAction) => {
    if (a !== p.quick) return void act(a);
    setBusy(true);
    try {
      await act(a);
    } finally {
      setBusy(false);
    }
  };
  const tap = (a: ViewAction) => (a.confirm ? setAsk(a) : void run(a));
  const a = p.action;
  const q = p.quick;
  const parts = ask?.confirm ? confirmParts(ask.confirm, ask.label) : null;
  return (
    <>
      <KitPoster
        title={p.title}
        cover={p.cover}
        sub={p.sub}
        badge={p.badge}
        progress={p.progress}
        dim={p.dim}
        tag={p.tag}
        corner={p.corner}
        tags={p.tags}
        hint={p.hint}
        onOpen={a ? () => tap(a) : undefined}
        quick={q ? { label: q.label, tone: q.tone, busy, onQuick: () => tap(q) } : undefined}
      />
      {ask && parts && <KitConfirm open onOpenChange={(o) => !o && setAsk(null)} title={parts.title} description={parts.description} action={ask.label} danger={ask.tone === "danger"} onConfirm={() => void run(ask)} />}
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
