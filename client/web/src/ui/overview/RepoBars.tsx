import { GPanorama } from "./glyphs";
import {
  PATH_GITHUB_TREND,
  localTimeZone,
  type GithubRepoSummary,
  type GithubTrendResult,
} from "@hx-aioa/protocol";
import { Skeleton } from "@hx/ui/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@hx/ui/ui/toggle-group";
import { Box } from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import { api } from "../../core/auth";
import { KitBlock, KitQuiet } from "../kit";
import { useLight3D } from "./use3d";

const Bar3D = lazy(() =>
  import("@hx/ui/data/3d").then((m) => ({ default: m.Bar3D })),
);
const REPOS_MAX = 8;
const H = 300;
type Span = "days" | "weeks";
const short = (label: string) => label.slice(5).replace("-", "/");
// Bar3D 的 colorMode="row" 按 --chart-1..5 轮换, 图例跟它一致
const rowColor = (i: number) => `var(--chart-${(i % 5) + 1})`;
const nameOf = (repo: string) => repo.split("/")[1] ?? repo;

// 仓库 × 时间的提交 (全局视角, #167): 每个仓库一排柱子 (各自一色), 横向是 14 天或 12 周; 拖动旋转, 悬停看数。
// 每个仓库的走势单独取 (/github/trend?repo=, 带 ETag), 只在卡片进入视口且网不慢时才取, 取最近有推送的 8 个仓库
export function RepoBars({
  repos,
  className,
}: {
  repos: GithubRepoSummary[];
  className?: string;
}) {
  const { ref, ok, reason } = useLight3D();
  const [span, setSpan] = useState<Span>("weeks");
  const [data, setData] = useState<Map<string, GithubTrendResult> | null>(null);
  const top = [...repos]
    .sort((a, b) => (b.lastPush?.at ?? 0) - (a.lastPush?.at ?? 0))
    .slice(0, REPOS_MAX);
  const key = top.map((r) => r.repo).join(",");
  useEffect(() => {
    if (!ok || !top.length) return;
    const tz = encodeURIComponent(localTimeZone());
    let live = true;
    void Promise.all(
      top.map((r) =>
        api<GithubTrendResult>(
          `${PATH_GITHUB_TREND}?tz=${tz}&repo=${encodeURIComponent(r.repo)}`,
        ).then(
          (t) => [r.repo, t] as const,
          () => null,
        ),
      ),
    ).then((all) => {
      if (live) setData(new Map(all.filter((x) => x !== null)));
    });
    return () => {
      live = false;
    };
  }, [ok, key]);
  const rows = top.filter((r) => data?.has(r.repo));
  const first = rows[0] && data?.get(rows[0].repo)?.[span].points;
  const x = first?.map((p) => short(p.label)) ?? [];
  const values = rows.map((r) =>
    data!.get(r.repo)![span].points.map((p) => p.commits),
  );
  const totals = values.map((v) => v.reduce((a, b) => a + b, 0));
  const all = totals.reduce((a, b) => a + b, 0);
  return (
    <KitBlock
      title="仓库提交全景"
      icon={<GPanorama />}
      hint={`最近有推送的 ${top.length} 个仓库, 每排一个仓库; 拖动旋转, 滚轮缩放`}
      className={className}
      action={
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
      }
    >
      <div
        ref={ref}
        className="flex flex-col gap-3"
        style={{ minHeight: H }}
      >
        {reason ? (
          <KitQuiet icon={<Box />}>{reason}</KitQuiet>
        ) : !top.length ? (
          <KitQuiet icon={<Box />}>还没有关注的仓库</KitQuiet>
        ) : !data ? (
          <Skeleton className="w-full rounded-lg" style={{ height: H }} />
        ) : (
          <Suspense
            fallback={
              <Skeleton className="w-full rounded-lg" style={{ height: H }} />
            }
          >
            <Bar3D
              values={values}
              xLabels={x}
              yLabels={rows.map((r) => nameOf(r.repo))}
              colorMode="row"
              valueLabel="次提交"
              height={H}
              label="仓库提交全景"
              className="w-full"
            />
          </Suspense>
        )}
        {data && rows.length > 0 && (
          <ul className="grid grid-cols-2 gap-x-6 gap-y-2 3xl:grid-cols-4">
            {rows.map((r, i) => (
              <li key={r.repo} className="flex flex-col gap-1">
                <span className="flex items-center gap-2 text-xs">
                  <span
                    className="size-2 shrink-0 rounded-sm"
                    style={{ background: rowColor(i) }}
                  />
                  <span className="min-w-0 flex-1 truncate">
                    {nameOf(r.repo)}
                  </span>
                  <span className="font-medium tabular-nums">{totals[i]}</span>
                </span>
                <span className="h-1 overflow-hidden rounded-full bg-muted">
                  <span
                    className="block h-full rounded-full"
                    style={{
                      width: `${all ? (totals[i]! * 100) / all : 0}%`,
                      background: rowColor(i),
                    }}
                  />
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </KitBlock>
  );
}
