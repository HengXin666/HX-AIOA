import { confirmParts, type ViewAction, type ViewNode, type ViewPoster } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Ellipsis } from "lucide-react";
import { useContext, useState, type MouseEvent } from "react";
import { KIT_POSTER_SPAN, KitConfirm, KitMenu, KitMenuItems, KitPoster, KitPosterGrid } from "../kit";
import { ActCtx, useAsk } from "./ctx";

type Point = { x: number; y: number };

// 插件界面 1.4 (#909): 海报墙节点 → KitPosterGrid + KitPoster; 点整张执行 action, quick (#1069) 只执行 quick, 写了 confirm 都先确认;
// 有 menu 时 (#bgm2) 右键 (触屏长按同样触发 contextmenu) 或卡角 ⋯ 弹出菜单, 执行时 args 带上 poster: 海报 id; quick 写了 pending 点下就先显示它
// layout rows (#2351): 横卡, aux (次按钮, 如 "选集") 与 quick 并排; 别的排法 aux 放进菜单最前
function Poster({ p, row }: { p: ViewPoster; row: boolean }) {
  const act = useContext(ActCtx);
  const ask = useAsk();
  const [conf, setConf] = useState<ViewAction | null>(null);
  const [busy, setBusy] = useState(false);
  const [menu, setMenu] = useState<Point | null>(null);
  const run = async (a: ViewAction) => {
    if (a !== p.quick) return void act(a);
    setBusy(true);
    try {
      await act(a);
    } finally {
      setBusy(false);
    }
  };
  const tap = (a: ViewAction) => (a.confirm ? setConf(a) : void run(a));
  const a = p.action;
  const q = p.quick;
  const extra = !row && p.aux ? [p.aux] : [];
  const items = extra.length || p.menu ? [...extra, ...(p.menu ?? [])] : undefined;
  const parts = conf?.confirm ? confirmParts(conf.confirm, conf.label) : null;
  const openAt = (e: MouseEvent) => {
    e.preventDefault();
    setMenu({ x: e.clientX, y: e.clientY });
  };
  const openBtn = (e: MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    const r = e.currentTarget.getBoundingClientRect();
    setMenu({ x: r.right, y: r.bottom });
  };
  return (
    // 墙里这一层也要接上海报的五行子网格 (#2625), 否则同行对齐断在这里
    <div className={`group relative min-w-0 ${row ? "" : KIT_POSTER_SPAN}`} onContextMenu={items ? openAt : undefined}>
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
        row={row}
        aux={row && p.aux ? { label: p.aux.label, tone: p.aux.tone, onQuick: () => tap(p.aux!) } : undefined}
        onOpen={a ? () => tap(a) : undefined}
        quick={q ? { label: busy && q.pending ? q.pending : q.label, tone: q.tone, busy, onQuick: () => tap(q) } : undefined}
      />
      {items && (
        <>
          <Button
            size="icon-sm"
            variant="secondary"
            aria-label={`${p.title} 菜单`}
            onClick={openBtn}
            className="absolute top-1 right-1 opacity-0 shadow-sm transition-opacity group-hover:opacity-100 focus-visible:opacity-100 data-[open=true]:opacity-100"
            data-open={menu !== null}
          >
            <Ellipsis />
          </Button>
          <KitMenu at={menu} onClose={() => setMenu(null)} label={p.title}>
            <KitMenuItems items={items.map((m) => ({ label: m.label, danger: m.tone === "danger", onSelect: () => ask.go(m === p.aux ? m : { ...m, args: { ...m.args, poster: p.id } }) }))} />
          </KitMenu>
          {ask.dialog}
        </>
      )}
      {conf && parts && <KitConfirm open onOpenChange={(o) => !o && setConf(null)} title={parts.title} description={parts.description} action={conf.label} danger={conf.tone === "danger"} onConfirm={() => void run(conf)} />}
    </div>
  );
}

export function ViewPosters({ n }: { n: Extract<ViewNode, { t: "posters" }> }) {
  return (
    <KitPosterGrid empty={n.empty} layout={n.layout}>
      {n.items.map((p) => (
        <Poster key={p.id} p={p} row={n.layout === "rows"} />
      ))}
    </KitPosterGrid>
  );
}
