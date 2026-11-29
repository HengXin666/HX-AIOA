import { GHeat } from "../glyphs";
import {
  PATH_GITHUB_HEATMAP,
  localTimeZone,
  type GithubHeatmap,
} from "@hx-aioa/protocol";
import { HeatCalendar, StatTile } from "@hx/ui/data";
import { Skeleton } from "@hx/ui/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@hx/ui/ui/toggle-group";
import { Flame, CalendarDays, GitCommitHorizontal, Trophy } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../../../core/auth";
import { Panel, TONE } from "../parts";

const CELL_MAX = 22;
const LABEL_W = 24;
const RECENT = "recent";
const WEEK = 7;
const ymd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

// 提交热力 (对照安卓 GithubHeatCard, #134): 近 140 天或按年看全部历史; 本周 / 连续 / 最高一天 / 亮了几天, 回填进度
export function Heat({
  first,
  className,
}: {
  first: GithubHeatmap | null;
  className?: string;
}) {
  const [year, setYear] = useState<string>(RECENT);
  const [h, setH] = useState<GithubHeatmap | null>(first);
  useEffect(() => setH(first), [first]);
  useEffect(() => {
    if (year === RECENT) return setH(first);
    setH(null);
    void api<GithubHeatmap>(
      `${PATH_GITHUB_HEATMAP}?tz=${encodeURIComponent(localTimeZone())}&year=${year}`,
    ).then(setH, () => undefined);
  }, [year]);
  const days = h?.days ?? [];
  const total = days.reduce((n, d) => n + d.commits, 0);
  const active = days.filter((d) => d.commits > 0).length;
  const best = days.reduce<{ date: string; commits: number } | null>(
    (b, d) => (d.commits > (b?.commits ?? 0) ? d : b),
    null,
  );
  const today = ymd(new Date());
  const monday = new Date();
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % WEEK));
  const week = days
    .filter((d) => d.date >= ymd(monday) && d.date <= today)
    .reduce((n, d) => n + d.commits, 0);
  let streak = 0;
  const upto = days.filter((d) => d.date <= today);
  for (let i = upto.length - 1; i >= 0; i--) {
    if (upto[i]!.commits > 0) streak++;
    else if (!(i === upto.length - 1 && upto[i]!.date === today)) break;
  }
  const bf = h?.backfill;
  const weeks = Array.from({ length: Math.ceil(days.length / WEEK) }, (_, i) =>
    days.slice(i * WEEK, (i + 1) * WEEK).reduce((n, d) => n + d.commits, 0),
  );
  const years = first?.years ?? [];
  return (
    <Panel
      title="提交热力"
      icon={<GHeat />}
      tone="green"
      hint={year === RECENT ? `本周 ${week} 次` : `${year} 年 ${total} 次`}
      className={className}
      action={
        years.length > 0 && (
          <ToggleGroup
            type="single"
            size="sm"
            variant="outline"
            value={year}
            onValueChange={(v) => v && setYear(v)}
          >
            <ToggleGroupItem value={RECENT}>近 140 天</ToggleGroupItem>
            {years.map((y) => (
              <ToggleGroupItem key={y} value={String(y)}>
                {y}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        )
      }
    >
      <div className="grid grid-cols-2 gap-3 2xl:grid-cols-4">
        <StatTile
          label="天连续提交"
          value={streak}
          icon={<Flame />}
          color={TONE.amber}
          values={days.slice(-30).map((d) => (d.commits ? 1 : 0))}
        />
        <StatTile
          label={
            best
              ? `最高一天 ${Number(best.date.slice(5, 7))}月${Number(best.date.slice(8))}日`
              : "最高一天"
          }
          value={best ? best.commits : 0}
          icon={<Trophy />}
          color={TONE.green}
          values={days.slice(-30).map((d) => d.commits)}
        />
        <StatTile
          label={year === RECENT ? "近 140 天亮了几天" : "这一年亮了几天"}
          value={active}
          icon={<CalendarDays />}
          color={TONE.teal}
          extra={`/ ${days.length}`}
        />
        <StatTile
          label="次提交"
          value={total}
          icon={<GitCommitHorizontal />}
          color={TONE.primary}
          values={weeks}
          extra="按周"
        />
      </div>
      {!h ? (
        <Skeleton className="h-36 w-full" />
      ) : (
        // 格子随宽度放大, 但最大 CELL_MAX px 一格 (含间距), 宽屏不会大成方砖; 居中放
        <div
          className="mx-auto w-full overflow-x-auto"
          style={{
            maxWidth: Math.ceil(days.length / WEEK) * CELL_MAX + LABEL_W,
          }}
        >
          <HeatCalendar
            values={Object.fromEntries(days.map((d) => [d.date, d.commits]))}
            weeks={Math.ceil(days.length / WEEK)}
            unit="次提交"
            color={TONE.green}
            fit
            className="w-full"
          />
        </div>
      )}
      {bf && (
        <p className="px-1 text-xs text-muted-foreground">
          {bf.done
            ? `历史已补全${bf.oldest ? `, 最早到 ${bf.oldest}` : ""}`
            : `正在补全部历史, 还剩 ${bf.pending} / ${bf.repos} 个仓库`}
        </p>
      )}
    </Panel>
  );
}
