// 主页: 今日更新 (一行) → 在看 / 想看 / 看过。默认三栏看板, ?layout=tabs 换成分段切换 (给 lead 比较)。
import { memo, useEffect, useState } from "react";
import { BGM_COLLECTION_LABEL } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyTitle } from "@hx/ui/ui/empty";
import { Skeleton } from "@hx/ui/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@hx/ui/ui/tabs";
import { SubjectCard, type CardKind } from "./Card";
import { PosterSkeleton } from "./Poster";
import { loadList, loadMore } from "./data";
import { SHELVES, useList, type ListKey, type Shelf } from "./store";

const KIND: Record<Shelf, CardKind> = { 3: "watching", 1: "wish", 2: "done" };
const EMPTY_TEXT: Record<ListKey, string> = {
  today: "今天在看的番都没有新的一集",
  3: "在 bgm.tv 把番标成在看, 就会出现在这里",
  1: "想看的番会排在这里",
  2: "看完的番会收在这里",
};
const SKELETON_COUNT = 6;
const WEEKDAY = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

function useLoaded(key: ListKey) {
  const s = useList(key);
  useEffect(() => {
    if (s.status === "idle") void loadList(key);
  }, [key, s.status]);
  return s;
}

function Skeletons({ n }: { n: number }) {
  return (
    <>
      {Array.from({ length: n }, (_, i) => (
        <div className="card" key={i} aria-hidden>
          <PosterSkeleton />
          <Skeleton className="skeleton-line" />
          <Skeleton className="skeleton-line short" />
        </div>
      ))}
    </>
  );
}

function ListBody({ k, kind, className }: { k: ListKey; kind: CardKind; className: string }) {
  const s = useLoaded(k);
  if (s.status === "error")
    return (
      <Empty size="compact" className="list-empty">
        <EmptyTitle>没取到</EmptyTitle>
        <EmptyDescription>{s.error}</EmptyDescription>
        <EmptyContent>
          <Button size="sm" variant="outline" onClick={() => void loadList(k)}>
            重试
          </Button>
        </EmptyContent>
      </Empty>
    );
  if (s.status !== "ready")
    return (
      <div className={className} aria-busy>
        <Skeletons n={k === "today" ? 5 : SKELETON_COUNT} />
      </div>
    );
  if (s.ids.length === 0)
    return (
      <Empty size="compact" animate="rise" className="list-empty">
        <EmptyDescription>{EMPTY_TEXT[k]}</EmptyDescription>
      </Empty>
    );
  return (
    <>
      <div className={className}>
        {s.ids.map((id) => (
          <SubjectCard key={id} id={id} kind={kind} />
        ))}
      </div>
      {k !== "today" && s.ids.length < s.total ? (
        <Button variant="ghost" size="sm" className="more-btn" disabled={s.loadingMore} onClick={() => void loadMore(k)}>
          {s.loadingMore ? "正在取…" : `再看 ${Math.min(30, s.total - s.ids.length)} 部 · 还有 ${s.total - s.ids.length}`}
        </Button>
      ) : null}
    </>
  );
}

const TodayRow = memo(function TodayRow() {
  const s = useList("today");
  const day = WEEKDAY[new Date().getDay()];
  return (
    <section className="today" aria-labelledby="today-h">
      <header className="section-head">
        <h2 id="today-h">今日更新</h2>
        <span className="section-meta tabular">
          {day}
          {s.status === "ready" ? ` · ${s.ids.length} 部` : ""}
        </span>
      </header>
      <ListBody k="today" kind="watching" className="today-row" />
    </section>
  );
});

const Column = memo(function Column({ shelf }: { shelf: Shelf }) {
  const s = useList(shelf);
  return (
    <section className="column surface" aria-labelledby={`col-${shelf}`}>
      <header className="section-head">
        <h2 id={`col-${shelf}`}>{BGM_COLLECTION_LABEL[shelf]}</h2>
        {s.status === "ready" ? <span className="count tabular">{s.total}</span> : null}
      </header>
      <ListBody k={shelf} kind={KIND[shelf]} className="grid" />
    </section>
  );
});

function Board() {
  return (
    <div className="board">
      {SHELVES.map((shelf) => (
        <Column key={shelf} shelf={shelf} />
      ))}
    </div>
  );
}

function TabCount({ shelf }: { shelf: Shelf }) {
  const s = useList(shelf);
  return s.status === "ready" ? <span className="tab-count tabular">{s.total}</span> : null;
}

function TabsBoard() {
  const [shelf, setShelf] = useState<Shelf>(3);
  // 三栏都先取, 切换时不等
  useLoaded(3);
  useLoaded(1);
  useLoaded(2);
  return (
    <section className="surface tabs-board">
      <Tabs value={String(shelf)} onValueChange={(v) => setShelf(Number(v) as Shelf)}>
        <TabsList className="shelf-tabs">
          {SHELVES.map((k) => (
            <TabsTrigger key={k} value={String(k)}>
              {BGM_COLLECTION_LABEL[k]}
              <TabCount shelf={k} />
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      {SHELVES.map((k) => (
        <div key={k} hidden={k !== shelf} className="tab-pane">
          <ListBody k={k} kind={KIND[k]} className="grid wide" />
        </div>
      ))}
    </section>
  );
}

export function Home({ layout }: { layout: "board" | "tabs" }) {
  return (
    <main className="home">
      <TodayRow />
      {layout === "tabs" ? <TabsBoard /> : <Board />}
    </main>
  );
}
