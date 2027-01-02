// 详情子视图: 封面 (同一个 Poster), 中文名 / 原名, 评分, 排名, 简介 (可展开), 收藏状态, 选集格。
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { BGM_COLLECTION_LABEL, type BgmCollectionType, type BgmMine } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyTitle } from "@hx/ui/ui/empty";
import { Skeleton } from "@hx/ui/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@hx/ui/ui/toggle-group";
import { Episodes } from "./Episodes";
import { Poster, PosterSkeleton, posterVt } from "./Poster";
import { collect, loadSubject, watchUpto } from "./data";
import { useItem } from "./store";
import type { BgmSubjectFull } from "@hx-aioa/protocol";
import type { FrameApi } from "@hx-aioa/frame-sdk";
import "./detail.css";

const STATUS: BgmCollectionType[] = [1, 3, 2];

function votesText(n?: number) {
  if (!n) return "暂无评分";
  return n >= 10000 ? `${(n / 10000).toFixed(1)} 万人评分` : `${n} 人评分`;
}

function Summary({ text }: { text: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [open, setOpen] = useState(false);
  const [clamped, setClamped] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && !open) setClamped(el.scrollHeight > el.clientHeight + 1);
  }, [text, open]);
  if (!text) return <p className="summary dim">bgm.tv 上还没有简介</p>;
  return (
    <div className="summary-wrap">
      <p ref={ref} className="summary" data-open={open || undefined}>
        {text}
      </p>
      {clamped || open ? (
        <Button variant="link" size="xs" className="summary-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "收起" : "展开全部"}
        </Button>
      ) : null}
    </div>
  );
}

function DetailSkeleton() {
  return (
    <div className="detail-hero" aria-busy>
      <PosterSkeleton />
      <div className="detail-info">
        <Skeleton className="h-7 w-72" />
        <Skeleton className="h-4 w-52" />
        <Skeleton className="h-16 w-96" />
      </div>
    </div>
  );
}

export function Detail({ id, frame, onBack }: { id: number; frame: FrameApi; onBack: () => void }) {
  const [full, setFull] = useState<BgmSubjectFull | null>(null);
  const [error, setError] = useState<string | null>(null);
  const item = useItem(id);

  const fetchIt = useCallback(
    async (again: boolean) => {
      try {
        const f = await loadSubject(id);
        setFull((old) => (old && JSON.stringify(old) === JSON.stringify(f) ? old : f));
        setError(null);
      } catch (e) {
        if (!again) setError(e instanceof Error ? e.message : String(e));
      }
    },
    [id],
  );
  useEffect(() => {
    setFull(null);
    void fetchIt(false);
    return frame.onChanged(() => void fetchIt(true));
  }, [fetchIt, frame]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onBack();
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [onBack]);

  // 看到第几集以主页那条为准 (乐观值在那里), 没收藏的番用详情自带的
  const ep = item?.ep ?? full?.mine?.ep ?? 0;
  const setMine = useCallback((mine: BgmMine) => setFull((f) => (f ? { ...f, mine } : f)), []);
  const setLocalEp = useCallback((n: number) => setFull((f) => (f?.mine ? { ...f, mine: { ...f.mine, ep: n } } : f)), []);

  // 列表里已有的条目先画出封面与名字 (海报飞过来时有落点), 简介, 排名与选集等详情回来再补
  const s = full?.subject ?? item?.subject;
  const more = full?.subject;
  const title = s ? s.nameCn || s.name : "";
  const type = full ? full.mine?.type : item?.type;

  return (
    <main className="detail">
      <nav className="detail-bar">
        <Button variant="ghost" size="sm" onClick={onBack} className="back-btn">
          <ArrowLeft aria-hidden />
          返回
        </Button>
        <span className="detail-crumb">{title}</span>
      </nav>
      {error ? (
        <Empty size="page">
          <EmptyTitle>详情没取到</EmptyTitle>
          <EmptyDescription>{error}</EmptyDescription>
          <EmptyContent>
            <Button size="sm" variant="outline" onClick={() => void fetchIt(false)}>
              重试
            </Button>
          </EmptyContent>
        </Empty>
      ) : !s ? (
        <DetailSkeleton />
      ) : (
        <>
          <div className="detail-hero">
            {s.cover ? <img className="hero-backdrop" src={s.cover} alt="" aria-hidden /> : null}
            <div data-detail-cover>
              <Poster src={s.cover} alt={title} vt={posterVt(id)} />
            </div>
            <div className="detail-info">
              <h1>{title}</h1>
              {s.nameCn && s.name !== s.nameCn ? <p className="origin">{s.name}</p> : null}
              <div className="facts tabular">
                {s.date ? <span>{s.date} 开播</span> : null}
                <span>{s.eps ? `全 ${s.eps} 话` : "集数未定"}</span>
                {s.tags?.map((t) => (
                  <Badge key={t} variant="outline" className="tag">
                    {t}
                  </Badge>
                ))}
              </div>
              <div className="score-row">
                <div className="score">
                  <b className="tabular">{s.score ? s.score.toFixed(1) : "-"}</b>
                  <span>{more ? votesText(more.votes) : "\u00a0"}</span>
                </div>
                {more?.rank ? (
                  <div className="score">
                    <b className="tabular">#{more.rank}</b>
                    <span>动画排名</span>
                  </div>
                ) : null}
                <div className="score">
                  <b className="tabular">
                    {ep}
                    <small> / {s.eps || "?"}</small>
                  </b>
                  <span>我看到</span>
                </div>
              </div>
              <div className="hero-actions">
                <ToggleGroup
                  type="single"
                  variant="outline"
                  size="sm"
                  className="status-switch"
                  value={type ? String(type) : ""}
                  disabled={!full}
                  onValueChange={(v) => v && full && void collect(full, Number(v) as BgmCollectionType, setMine)}
                  aria-label="收藏状态"
                >
                  {STATUS.map((t) => (
                    <ToggleGroupItem key={t} value={String(t)}>
                      {BGM_COLLECTION_LABEL[t]}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
                {type === 3 && (!s.eps || ep < s.eps) ? (
                  <Button size="sm" className="tabular" disabled={!full} onClick={() => void watchUpto(id, ep + 1, setLocalEp)}>
                    看完第 {ep + 1} 集
                  </Button>
                ) : null}
              </div>
            </div>
          </div>
          <section className="detail-body">
            <h2 className="visually-hidden">简介</h2>
            {more ? <Summary text={more.summary} /> : <Skeleton className="h-20 w-full max-w-3xl" />}
          </section>
          {!full ? (
            <Skeleton className="h-40 w-full" />
          ) : full.episodes.length ? (
            <Episodes episodes={full.episodes} ep={ep} disabled={!type} onPick={(upto) => void watchUpto(id, upto, setLocalEp)} />
          ) : (
            <p className="dim ep-none">bgm.tv 上还没有这部番的章节</p>
          )}
        </>
      )}
    </main>
  );
}
