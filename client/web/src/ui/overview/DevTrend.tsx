import { GTrend } from "./glyphs";
import type { GithubTrendPoint, GithubTrendResult } from "@hx-aioa/protocol";
import { Skeleton } from "@hx/ui/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@hx/ui/ui/toggle-group";
import { useState } from "react";
import { MixChart, StatTile, type MixSeries } from "@hx/ui/data";
import {
  CircleCheck,
  GitCommitHorizontal,
  GitMerge,
  MessageSquare,
  type LucideIcon,
} from "lucide-react";
import { KitBlock, TONE } from "../kit";

type Span = "days" | "weeks";
type Mode = "one" | "split";
const H_ONE = 260;
const H_SPLIT = 120;
const short = (label: string) => label.slice(5).replace("-", "/");

// 走势线 (对照安卓 GithubTrendChart.trendLines): 新开 = 线, 合入 / 关闭完成 = 柱, 没合入就关 / 未完成就关 = 点; 提交是面积, 用右轴
const SERIES: (MixSeries & {
  group: string;
  of: (p: GithubTrendPoint) => number;
})[] = [
  {
    key: "commits",
    label: "提交",
    style: "area",
    axis: "right",
    color: TONE.primary,
    group: "提交",
    of: (p) => p.commits,
  },
  {
    key: "prOpened",
    label: "PR 新开",
    style: "line",
    color: TONE.accent,
    group: "PR",
    of: (p) => p.prOpened,
  },
  {
    key: "prMerged",
    label: "PR 合入",
    style: "bar",
    color: TONE.success,
    group: "PR",
    of: (p) => p.prMerged,
  },
  {
    key: "prClosed",
    label: "PR 未合入关闭",
    style: "dots",
    color: TONE.danger,
    group: "PR",
    of: (p) => p.prClosed,
  },
  {
    key: "issueOpened",
    label: "Issue 新开",
    style: "dashed",
    color: TONE.amber,
    group: "Issue",
    of: (p) => p.issueOpened,
  },
  {
    key: "issueClosed",
    label: "Issue 关闭完成",
    style: "bar",
    color: TONE.teal,
    group: "Issue",
    of: (p) => p.issueClosed,
  },
  {
    key: "issueDropped",
    label: "Issue 未完成关闭",
    style: "dots",
    color: TONE.muted,
    group: "Issue",
    of: (p) => p.issueDropped,
  },
  {
    key: "comments",
    label: "评论",
    style: "line",
    color: TONE.green,
    group: "评论",
    of: (p) => p.prComments + p.issueComments + p.reviews,
  },
];
// 走势上方的四个统计块: 合计 + 每格迷你柱
const TILES: [string, string, string, LucideIcon][] = [
  ["commits", "提交", TONE.primary, GitCommitHorizontal],
  ["prMerged", "PR 合入", TONE.success, GitMerge],
  ["issueClosed", "Issue 关闭", TONE.teal, CircleCheck],
  ["comments", "评论", TONE.green, MessageSquare],
];
const GROUPS = ["提交", "PR", "Issue", "评论"];

// GitHub 走势 (对照安卓 TrendCard + TrendPanel, #142 #145): 14 天 / 12 周, 合一 (双轴) / 拆分 (每类一张小图), 图例点选显隐带合计
export function Trend({
  data,
  className,
}: {
  data: GithubTrendResult | null;
  className: string;
}) {
  const [span, setSpan] = useState<Span>("days");
  const [mode, setMode] = useState<Mode>("one");
  const [hidden, setHidden] = useState<string[]>([]);
  const pts = data?.[span].points ?? [];
  const rows = pts.map((p) => ({
    label: short(p.label),
    ...Object.fromEntries(SERIES.map((s) => [s.key, s.of(p)])),
  }));
  const sum = (k: string) =>
    rows.reduce(
      (n, r) => n + ((r as unknown as Record<string, number>)[k] ?? 0),
      0,
    );
  const col = (k: string) =>
    rows.map((r) => (r as unknown as Record<string, number>)[k] ?? 0);
  const notes = [
    data && data[span].received > 0
      ? `这段时间新开的 Issue / PR 共收到 ${data[span].received} 条评论`
      : "",
    data && !data.backfill.done
      ? "正在补更早的 Issue / PR 与评论, 早些的格子可能偏少"
      : "",
  ].filter(Boolean);
  return (
    <KitBlock
      title="走势"
      icon={<GTrend />}
      hint={data ? `提交 ${sum("commits")}` : undefined}
      className={className}
      action={
        <div className="flex gap-2">
          <ToggleGroup
            type="single"
            size="sm"
            variant="outline"
            value={mode}
            onValueChange={(v) => v && setMode(v as Mode)}
          >
            <ToggleGroupItem value="one">合一</ToggleGroupItem>
            <ToggleGroupItem value="split">拆分</ToggleGroupItem>
          </ToggleGroup>
          <ToggleGroup
            type="single"
            size="sm"
            variant="outline"
            value={span}
            onValueChange={(v) => v && setSpan(v as Span)}
          >
            <ToggleGroupItem value="days">14 天</ToggleGroupItem>
            <ToggleGroupItem value="weeks">12 周</ToggleGroupItem>
          </ToggleGroup>
        </div>
      }
    >
      {!data ? (
        <Skeleton className="w-full" style={{ height: H_ONE }} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            {TILES.map(([k, label, color, Icon]) => (
              <StatTile
                key={k}
                label={label}
                value={sum(k)}
                icon={<Icon />}
                color={color}
                values={col(k)}
              />
            ))}
          </div>
          {mode === "one" ? (
            <>
              <MixChart
                data={rows}
                x="label"
                series={SERIES}
                hidden={hidden}
                onHiddenChange={setHidden}
                height={H_ONE}
                highlightLast={span === "days" ? "今天" : "本周"}
                strip="commits"
              />
              <p className="text-xs text-muted-foreground">
                左轴 PR / Issue / 评论, 右轴提交 (刻度同色)。点图例显隐。
              </p>
            </>
          ) : (
            <div className="grid gap-3 @container md:grid-cols-2">
              {GROUPS.map((g) => (
                <div key={g} className="flex flex-col gap-1">
                  <span className="text-xs font-medium">{g}</span>
                  <MixChart
                    data={rows}
                    x="label"
                    series={SERIES.filter((s) => s.group === g).map((s) => ({
                      ...s,
                      axis: "left",
                    }))}
                    height={H_SPLIT}
                  />
                </div>
              ))}
            </div>
          )}
          {notes.length > 0 && (
            <p className="text-xs text-muted-foreground">
              {notes.join("; ")}。
            </p>
          )}
        </>
      )}
    </KitBlock>
  );
}
