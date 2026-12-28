import { Button } from "@hx/ui/ui/button";
import { Megaphone } from "lucide-react";
import { RELEASE_AREAS, RELEASE_CLASS_ORDER, type ReleaseClass } from "@hx-aioa/protocol";
import { useCallback, useEffect, useMemo, useState } from "react";
import { filterCounts, filterNotes, freshPrs, NO_FILTER, RELEASE_CLASS_LABEL, type ReleaseFilter, type ReleaseNote } from "../../core/release-notes-model";
import { seeNotes, useReleaseNotes } from "../../core/release-notes";
import { KitChips, KitLoading, KitPage, KitQuiet } from "../kit";
import { AreaIcon, buildText, CLASS_TEXT, KindTag, ReleaseTree, UPDATES_TITLE, versionAnchor, versionLabel } from "./parts";

const EMPTY = "还没有更新记录";
const SUB = "每个版本改了什么: 版本 → 功能区 → 子类 → 一条, 先更新后修改, 同类按编号从小到大; 有新的版本时打开会弹一次";
const NONE = "这样筛没有更新, 换一个试试";
const STAR_ONLY = "只看亮点";

const LEGEND: { cls: ReleaseClass; tags: string }[] = [
  { cls: "update", tags: "新增" },
  { cls: "change", tags: "优化 · 修复 · 改进" },
];

/** 图例 (#2076): 文字色分大类, 小标签分种类。 */
function Legend() {
  return (
    <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-sem-text-muted" data-slot="updates-legend">
      {LEGEND.map((l) => (
        <span key={l.cls} className="inline-flex items-center gap-1.5">
          <KindTag cls={l.cls}>{l.tags}</KindTag>
          <span className={CLASS_TEXT[l.cls]}>{RELEASE_CLASS_LABEL[l.cls]}的文字是这个颜色</span>
        </span>
      ))}
    </p>
  );
}

/** 顶部筛选 (#1498 #2076): 更新 / 修改, 功能区 (各带条数, 再点回到全部), 只看亮点; 条数按另外两项筛过之后算。 */
function FilterBar({ notes, f, onChange }: { notes: ReleaseNote[]; f: ReleaseFilter; onChange: (f: ReleaseFilter) => void }) {
  const c = filterCounts(notes, f);
  const classes = RELEASE_CLASS_ORDER.filter((k) => c.cls.get(k)).map((k) => ({ value: k, label: <span className={CLASS_TEXT[k]}>{RELEASE_CLASS_LABEL[k]}</span>, count: c.cls.get(k) }));
  const areas = RELEASE_AREAS.filter((a) => c.area.get(a)).map((a) => ({ value: a, label: a, icon: <AreaIcon area={a} className="size-3.5" />, count: c.area.get(a) }));
  return (
    <div className="z-10 -mx-1 flex flex-col gap-2 rounded-lg border border-sem-border bg-sem-card/95 px-3 py-2.5 backdrop-blur md:sticky md:top-0" data-slot="updates-filter">
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
        <KitChips<ReleaseClass> label="更新还是修改" options={classes} all="全部" allCount={c.all} value={f.cls} onChange={(cls) => onChange({ ...f, cls })} />
        <KitChips<"star"> label={STAR_ONLY} multiple options={[{ value: "star", label: `✦ ${STAR_ONLY}`, count: c.star, disabled: !c.star && !f.star }]} value={f.star ? ["star"] : []} onChange={(v) => onChange({ ...f, star: v.includes("star") })} />
      </div>
      <KitChips<string> label="功能区" wrap options={areas} all="全部功能区" value={f.area} onChange={(area) => onChange({ ...f, area })} />
      <Legend />
    </div>
  );
}
const INDEX = "全部版本";

const monthOf = (n: ReleaseNote): string => `${Number(n.day.slice(0, 4))} 年 ${Number(n.day.slice(5, 7))} 月`;

/** 左侧目录 (对照 multica.ai/changelog 的 All releases): 按月分组, 每版一行 "日 v版本", 点了展开那一版并滚过去。 */
function VersionIndex({ notes, fresh, onPick }: { notes: ReleaseNote[]; fresh: (n: ReleaseNote) => boolean; onPick: (n: ReleaseNote) => void }) {
  const months = [...new Set(notes.map(monthOf))];
  const go = (n: ReleaseNote) => {
    onPick(n);
    // 等展开那一帧画完再滚, 否则平滑滚动被树的展开动画打断
    requestAnimationFrame(() => requestAnimationFrame(() => document.getElementById(versionAnchor(n))?.scrollIntoView({ behavior: "smooth", block: "start" })));
  };
  return (
    <nav aria-label={INDEX} className="flex flex-col gap-3 self-start pt-1 md:sticky md:top-0">
      <h3 className="px-2 text-xs text-sem-text-muted">{INDEX}</h3>
      {months.map((m) => (
        <section key={m} className="flex flex-col gap-0.5 max-md:flex-row max-md:flex-wrap max-md:items-center">
          <h4 className="px-2 text-xs font-medium text-sem-text max-md:w-full">{m}</h4>
          {notes
            .filter((n) => monthOf(n) === m)
            .map((n) => (
              <Button key={n.day} variant="ghost" size="xs" className="justify-start gap-2 text-sem-text-muted" onClick={() => go(n)}>
                <span className="w-5 text-right tabular-nums">{Number(n.day.slice(8))}</span>
                <span className="tabular-nums">{versionLabel(n)}</span>
                {fresh(n) && <span aria-label="新" className="size-1.5 rounded-full bg-brand" />}
              </Button>
            ))}
        </section>
      ))}
    </nav>
  );
}

/**
 * 更新页 #/updates (#787, 对照 Multica 的 What's new 面板与 changelog 页; #2076 改成树): 左侧按月的版本目录, 右侧一棵树 (版本 → 功能区 → 子类 → 一条, 最新一版展开, 旧版收起只露小计);
 * 没看过的版本标 新, 打开这页就算看过 (侧栏 更新动态 的版本号随之消失)。数据是部署生成的 /release-notes.json (core/release-notes.ts)。
 */
export default function Updates() {
  const { data, seen } = useReleaseNotes();
  const [fresh, setFresh] = useState<Set<number> | null>(null);
  useEffect(() => {
    if (!data) return;
    // 先记下没看过的 (标 新), 再记已看到, 同 Multica 打开面板时的顺序
    setFresh((f) => f ?? freshPrs(data, seen));
    void seeNotes();
  }, [data, seen]);
  const isFresh = useCallback((n: ReleaseNote) => !!fresh && n.items.some((x) => fresh.has(x.pr)), [fresh]);
  const notes = data?.notes ?? [];
  const [f, setF] = useState<ReleaseFilter>(NO_FILTER);
  const shown = useMemo(() => filterNotes(notes, f), [notes, f]);
  const [reveal, setReveal] = useState<{ day: string }>();
  return (
    <KitPage title={UPDATES_TITLE} sub={`${buildText()} · ${SUB}`} icon={<Megaphone />}>
      {!data ? (
        <KitLoading />
      ) : !notes.length ? (
        <KitQuiet>{EMPTY}</KitQuiet>
      ) : (
        <div className="grid gap-6 md:grid-cols-[10rem_minmax(0,1fr)] md:gap-8" data-slot="updates">
          <VersionIndex notes={shown} fresh={isFresh} onPick={(n) => setReveal({ day: n.day })} />
          <div className="flex min-w-0 max-w-3xl flex-col gap-8">
            <FilterBar notes={notes} f={f} onChange={setF} />
            {shown.length ? <ReleaseTree key={`${f.cls}|${f.area}|${f.star}`} notes={shown} current={notes[0]?.day} fresh={isFresh} reveal={reveal} /> : <KitQuiet>{NONE}</KitQuiet>}
          </div>
        </div>
      )}
    </KitPage>
  );
}
