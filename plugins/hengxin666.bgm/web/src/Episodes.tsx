// 选集格: 看过的高亮, 已播没看的描边, 没播的淡; 点一格 = 看到这一集, 再点当前看到的那一格 = 退回上一集。
import { memo, useState } from "react";
import type { BgmEpisode } from "@hx-aioa/protocol";

type Props = { episodes: BgmEpisode[]; ep: number; onPick: (upto: number) => void; disabled?: boolean };

function state(e: BgmEpisode, ep: number) {
  if (e.ep <= ep) return "done";
  return e.aired ? "aired" : "future";
}

export const Episodes = memo(function Episodes({ episodes, ep, onPick, disabled }: Props) {
  const [hover, setHover] = useState<BgmEpisode | null>(null);
  const shown = hover ?? episodes.find((e) => e.ep === ep + 1) ?? episodes[episodes.length - 1];
  const aired = episodes.filter((e) => e.aired).length;
  return (
    <section className="episodes" aria-labelledby="eps-h">
      <header className="section-head">
        <h2 id="eps-h">选集</h2>
        <span className="section-meta tabular">
          看到 {ep} · 已播 {aired} · 全 {episodes.length} 话
        </span>
        <span className="legend" aria-hidden>
          <i data-s="done" />
          看过
          <i data-s="aired" />
          已播
          <i data-s="future" />
          未播
        </span>
      </header>
      <div className="ep-grid" onMouseLeave={() => setHover(null)}>
        {episodes.map((e) => {
          const s = state(e, ep);
          const label = `第 ${e.ep} 集${e.nameCn || e.name ? ` ${e.nameCn || e.name}` : ""}`;
          return (
            <button
              key={e.ep}
              type="button"
              className="ep tabular"
              data-s={s}
              data-edge={e.ep === ep ? "" : undefined}
              disabled={disabled}
              aria-pressed={s === "done"}
              aria-label={e.ep === ep ? `${label}, 再点退回第 ${e.ep - 1} 集` : `${label}, 看到这一集`}
              onMouseEnter={() => setHover(e)}
              onFocus={() => setHover(e)}
              onClick={() => onPick(e.ep === ep ? e.ep - 1 : e.ep)}
            >
              {e.sort}
            </button>
          );
        })}
      </div>
      {shown ? (
        <p className="ep-hint tabular" aria-live="polite">
          <b>第 {shown.sort} 话</b>
          <span>{shown.nameCn || shown.name}</span>
          {shown.nameCn && shown.name ? <span className="dim">{shown.name}</span> : null}
          <span className="dim">{shown.airdate ? `${shown.airdate} ${shown.aired ? "播出" : "预定"}` : "放送日未定"}</span>
        </p>
      ) : null}
    </section>
  );
});
