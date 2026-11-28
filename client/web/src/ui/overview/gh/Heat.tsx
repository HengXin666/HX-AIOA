import {
  PATH_GITHUB_HEATMAP,
  localTimeZone,
  type GithubHeatmap,
} from "@hx-aioa/protocol";
import { HeatCalendar } from "@hx/ui/data";
import { Skeleton } from "@hx/ui/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@hx/ui/ui/toggle-group";
import { Flame } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../../../core/auth";
import { Panel, TONE } from "../parts";
import { Cell } from "./parts";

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
  const years = first?.years ?? [];
  return (
    <Panel
      title="提交热力"
      icon={<Flame />}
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
      <div className="grid grid-cols-4 gap-3 px-1">
        <Cell value={streak} label="天连续提交" color={TONE.amber} />
        <Cell
          value={best ? best.commits : 0}
          label={
            best
              ? `最高一天 ${Number(best.date.slice(5, 7))}月${Number(best.date.slice(8))}日`
              : "最高一天"
          }
          color={TONE.green}
        />
        <Cell
          value={active}
          label={year === RECENT ? "近 140 天亮了几天" : "这一年亮了几天"}
        />
        <Cell value={total} label="次提交" color={TONE.primary} />
      </div>
      {!h ? (
        <Skeleton className="h-36 w-full" />
      ) : (
        <div className="overflow-x-auto">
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
