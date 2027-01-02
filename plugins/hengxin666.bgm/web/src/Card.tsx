// 一张番的卡: 海报 + 两行标题 + 一行小字; 在看的卡多一个 "看完第 n 集"。
// 只按 id 订阅自己那条, memo 之后别的卡变了它不重画。
import { memo, useEffect, useRef, useState } from "react";
import { Button } from "@hx/ui/ui/button";
import type { BgmCollection } from "@hx-aioa/protocol";
import { Poster } from "./Poster";
import { useItem } from "./store";
import { advance } from "./data";
import { useOpen } from "./nav";

export type CardKind = "watching" | "wish" | "done";

const epsText = (eps?: number) => (eps ? `全 ${eps} 话` : "集数未定");

function Overlay({ c, kind }: { c: BgmCollection; kind: CardKind }) {
  const eps = c.subject.eps ?? 0;
  if (kind === "watching") {
    const pct = eps ? Math.min(100, (c.ep / eps) * 100) : 0;
    return (
      <>
        <span className="poster-chip tabular">
          <Roll value={c.ep} />
          {eps ? <span className="poster-chip-dim"> / {eps}</span> : null}
        </span>
        {eps ? (
          <span className="poster-progress" aria-hidden>
            <span style={{ width: `${pct}%` }} />
          </span>
        ) : null}
      </>
    );
  }
  if (kind === "done" && c.rate > 0) return <span className="poster-chip tabular">我评 {c.rate}</span>;
  if (kind === "wish" && c.subject.score) return <span className="poster-chip tabular">{c.subject.score.toFixed(1)}</span>;
  return null;
}

/** 数字变了播一次上翻 (首次出现不播, 减弱动效时不播)。 */
function Roll({ value }: { value: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const last = useRef(value);
  useEffect(() => {
    if (last.current === value) return;
    const up = value > last.current;
    last.current = value;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    ref.current?.animate(
      [
        { transform: `translateY(${up ? 70 : -70}%)`, opacity: 0 },
        { transform: "none", opacity: 1 },
      ],
      { duration: 280, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" },
    );
  }, [value]);
  return (
    <span ref={ref} className="roll">
      {value}
    </span>
  );
}

function subline(c: BgmCollection, kind: CardKind) {
  if (kind === "watching") return c.subject.eps ? `看到 ${c.ep} · ${epsText(c.subject.eps)}` : `看到第 ${c.ep} 集`;
  if (kind === "wish") return c.subject.date ? `${c.subject.date.slice(0, 7).replace("-", " 年 ")} 月` : epsText(c.subject.eps);
  return epsText(c.subject.eps);
}

function WatchButton({ c }: { c: BgmCollection }) {
  const [busy, setBusy] = useState(false);
  const eps = c.subject.eps ?? 0;
  const finished = eps > 0 && c.ep >= eps;
  const click = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (finished) return;
    setBusy(true);
    await advance(c.subject.id);
    setBusy(false);
  };
  return (
    <Button size="xs" variant={finished ? "ghost" : "secondary"} className="watch-btn tabular" disabled={finished} aria-busy={busy} onClick={click}>
      {finished ? (
        "已看完"
      ) : (
        <>
          看完第 <Roll value={c.ep + 1} /> 集
        </>
      )}
    </Button>
  );
}

// 开发时数每张卡画了几次, 截图脚本用它证明点一张只重画那一张
const renders = (window as unknown as { __cardRenders?: Record<string, number> });

export const SubjectCard = memo(function SubjectCard({ id, kind }: { id: number; kind: CardKind }) {
  const c = useItem(id);
  if (import.meta.env.DEV) {
    const bag = (renders.__cardRenders ??= {});
    bag[`${kind}:${id}`] = (bag[`${kind}:${id}`] ?? 0) + 1;
  }
  const open = useOpen();
  if (!c) return null;
  const title = c.subject.nameCn || c.subject.name;
  return (
    <div className="card" data-kind={kind}>
      <button type="button" className="card-hit" onClick={(e) => open(id, e.currentTarget)} aria-label={title}>
        <Poster src={c.subject.cover} alt={title}>
          <Overlay c={c} kind={kind} />
        </Poster>
        <span className="card-title" title={title}>
          {title}
        </span>
        <span className="card-sub tabular">{subline(c, kind)}</span>
      </button>
      {kind === "watching" ? <WatchButton c={c} /> : null}
    </div>
  );
});
