import { GTrend } from "./glyphs";
import type { GithubTrendPart, GithubTrendPoint, GithubTrendResult } from "@hx-aioa/protocol";
import { useState } from "react";
import { MixChart, StatTile, type MixSeries } from "@hx/ui/data";
import {
  CircleCheck,
  GitCommitHorizontal,
  GitMerge,
  MessageSquareMore,
  type LucideIcon,
} from "lucide-react";
import { KitBlock, KitSegment, TONE, KitLoading } from "../kit";
import { anyFailed, trendSyncOf, TrendSyncBadge, TrendSyncNotice } from "./gh/TrendSync";

type Span = "days" | "weeks";
type Mode = "one" | "split";
const H_ONE = 260;
const H_SPLIT = 120;
const short = (label: string) => label.slice(5).replace("-", "/");

// 走势线 (对照安卓 GithubTrendChart.trendLines): 新开 = 线, 合入 / 关闭完成 = 柱, 没合入就关 / 未完成就关 = 点; 提交是面积, 用右轴
// parts: 这条线来自走势拉取的哪些部分, 那部分没拿到时先隐藏 (#2074)
const PRS: GithubTrendPart[] = ["prs"];
const ISSUES: GithubTrendPart[] = ["issues"];
const COMMENTS: GithubTrendPart[] = ["comments", "reviews"];
const COMMITS: GithubTrendPart[] = ["commits"];
const MISSING = "没拿到";
const SERIES: (MixSeries & {
  group: string;
  parts: GithubTrendPart[];
  of: (p: GithubTrendPoint) => number;
})[] = [
  {
    key: "commits",
    parts: COMMITS,
    label: "提交",
    style: "area",
    axis: "right",
    color: TONE.primary,
    group: "提交",
    of: (p) => p.commits,
  },
  {
    key: "prOpened",
    parts: PRS,
    label: "PR 新开",
    style: "line",
    color: TONE.accent,
    group: "PR",
    of: (p) => p.prOpened,
  },
  {
    key: "prMerged",
    parts: PRS,
    label: "PR 合入",
    style: "bar",
    color: TONE.success,
    group: "PR",
    of: (p) => p.prMerged,
  },
  {
    key: "prClosed",
    parts: PRS,
    label: "PR 未合入关闭",
    style: "dots",
    color: TONE.danger,
    group: "PR",
    of: (p) => p.prClosed,
  },
  {
    key: "issueOpened",
    parts: ISSUES,
    label: "Issue 新开",
    style: "dashed",
    color: TONE.amber,
    group: "Issue",
    of: (p) => p.issueOpened,
  },
  {
    key: "issueClosed",
    parts: ISSUES,
    label: "Issue 关闭完成",
    style: "bar",
    color: TONE.teal,
    group: "Issue",
    of: (p) => p.issueClosed,
  },
  {
    key: "issueDropped",
    parts: ISSUES,
    label: "Issue 未完成关闭",
    style: "dots",
    color: TONE.muted,
    group: "Issue",
    of: (p) => p.issueDropped,
  },
  {
    key: "comments",
    parts: COMMENTS,
    label: "评论",
    style: "line",
    color: TONE.green,
    group: "评论",
    of: (p) => p.prComments + p.issueComments + p.reviews,
  },
];
// 走势上方的四个统计块: 合计 + 每格迷你柱
const TILES: [string, string, string, LucideIcon, GithubTrendPart[]][] = [
  ["commits", "提交", TONE.primary, GitCommitHorizontal, COMMITS],
  ["prMerged", "PR 合入", TONE.success, GitMerge, PRS],
  ["issueClosed", "Issue 关闭", TONE.teal, CircleCheck, ISSUES],
  ["comments", "评论", TONE.green, MessageSquareMore, COMMENTS],
];
const GROUPS = ["提交", "PR", "Issue", "评论"];

// GitHub 走势 (对照安卓 TrendCard + TrendPanel, #142 #145): 14 天 / 12 周, 合一 (双轴) / 拆分 (每类一张小图), 图例点选显隐带合计
export function Trend({
  data,
  className,
  onSynced,
}: {
  data: GithubTrendResult | null;
  className: string;
  // 立即同步 / 重试成功后重取走势
  onSynced?: () => void;
}) {
  const [span, setSpan] = useState<Span>("days");
  const [mode, setMode] = useState<Mode>("one");
  const [hidden, setHidden] = useState<string[]>([]);
  const sync = trendSyncOf(data);
  const series = SERIES.filter((s) => !anyFailed(sync, s.parts));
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
      // 不折行: 右上角同步胶囊长时把空间让给它与分段, 标题保持一行
      title={<span className="whitespace-nowrap">走势</span>}
      icon={<GTrend />}
      hint={data && !anyFailed(sync, COMMITS) ? `提交 ${sum("commits")}` : undefined}
      className={className}
      action={
        <div className="flex flex-wrap items-center justify-end gap-2">
          {sync && <TrendSyncBadge sync={sync} />}
          <KitSegment label="合一或拆分" value={mode} onChange={setMode} options={[{ value: "one", label: "合一" }, { value: "split", label: "拆分" }]} />
          <KitSegment label="时间范围" value={span} onChange={setSpan} options={[{ value: "days", label: "14 天" }, { value: "weeks", label: "12 周" }]} />
        </div>
      }
    >
      {!data ? (
        <KitLoading height={H_ONE} />
      ) : (
        <>
          {sync && (
            <TrendSyncNotice
              sync={sync}
              data={data}
              onSynced={() => onSynced?.()}
            />
          )}
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            {TILES.map(([k, label, color, Icon, parts]) =>
              anyFailed(sync, parts) ? (
                <StatTile
                  key={k}
                  label={label}
                  value={<span className="text-sem-text-muted">{MISSING}</span>}
                  icon={<Icon />}
                  color={color}
                />
              ) : (
                <StatTile
                  key={k}
                  label={label}
                  value={sum(k)}
                  icon={<Icon />}
                  color={color}
                  values={col(k)}
                />
              ),
            )}
          </div>
          {mode === "one" ? (
            <>
              <MixChart
                data={rows}
                x="label"
                series={series}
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
              {GROUPS.filter((g) => series.some((s) => s.group === g)).map((g) => (
                <div key={g} className="flex flex-col gap-1">
                  <span className="text-xs font-medium">{g}</span>
                  <MixChart
                    data={rows}
                    x="label"
                    series={series.filter((s) => s.group === g).map((s) => ({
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
