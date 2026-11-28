import type { GithubBranchesResult } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Skeleton } from "@hx/ui/ui/skeleton";
import { GitBranch, GitPullRequest } from "lucide-react";
import { href } from "../../../app/router";
import { EXTERNAL } from "../../../core/constants";
import { shortTime } from "../../ChatList";
import { Panel, Quiet, TONE } from "../parts";
import { DAY_MS, nameOf } from "./parts";

const FRESH = 3;
const MID = 14;
const PER_REPO = 3;
const MAX_REPOS = 6;
const freshOf = (at: number, now: number) =>
  (now - at) / DAY_MS <= FRESH
    ? TONE.success
    : (now - at) / DAY_MS <= MID
      ? TONE.warning
      : TONE.muted;

// 未合入分支 (对照安卓 GithubBranchBoard): 新鲜度三段条 + 按仓库各列几条, 其余点进仓库看
export function Branches({
  data,
  error,
  className,
}: {
  data: GithubBranchesResult | null;
  error: string | null;
  className?: string;
}) {
  const now = Date.now();
  const all = data?.repos.flatMap((r) => r.branches) ?? [];
  const seg = [
    all.filter((b) => (now - b.at) / DAY_MS <= FRESH).length,
    all.filter(
      (b) => (now - b.at) / DAY_MS > FRESH && (now - b.at) / DAY_MS <= MID,
    ).length,
  ];
  const counts = [seg[0]!, seg[1]!, all.length - seg[0]! - seg[1]!];
  const colors = [TONE.success, TONE.warning, TONE.muted];
  const labels = ["3 天内", "两周内", "更早"];
  const withAny = (data?.repos ?? [])
    .filter((r) => r.branches.length || r.error)
    .sort((a, b) => b.branches.length - a.branches.length);
  return (
    <Panel
      title="未合入分支"
      icon={<GitBranch />}
      tone="teal"
      count={all.length}
      hint={
        data
          ? `最近 ${data.days} 天有提交, ${withAny.length} 个仓库`
          : undefined
      }
      className={className}
    >
      {error && <p className="text-xs text-muted-foreground">{error}</p>}
      {!data && !error && <Skeleton className="h-32 w-full" />}
      {data && !all.length && (
        <Quiet icon={<GitPullRequest />}>分支都合进去了</Quiet>
      )}
      {all.length > 0 && (
        <>
          <div className="flex h-2 overflow-hidden rounded-full bg-muted">
            {counts.map((n, i) => (
              <div
                key={i}
                style={{
                  width: `${(n * 100) / all.length}%`,
                  background: colors[i],
                }}
              />
            ))}
          </div>
          <div className="flex gap-4 text-xs text-muted-foreground">
            {labels.map((l, i) => (
              <span key={l} className="flex items-center gap-1.5">
                <span
                  className="size-2 rounded-full"
                  style={{ background: colors[i] }}
                />
                {l} {counts[i]}
              </span>
            ))}
          </div>
          <div className="flex flex-col gap-3">
            {withAny.slice(0, MAX_REPOS).map((r) => (
              <div key={r.repo} className="flex flex-col">
                <a
                  href={href({ name: "res", tab: "gh", id: r.repo })}
                  className="flex items-center gap-2 px-1 text-xs font-medium hover:underline"
                >
                  <span className="flex-1 truncate">{nameOf(r.repo)}</span>
                  <span className="text-muted-foreground tabular-nums">
                    {r.branches.length} ›
                  </span>
                </a>
                {r.error && (
                  <p className="px-1 text-xs text-destructive">{r.error}</p>
                )}
                {r.branches.slice(0, PER_REPO).map((b) => (
                  <a
                    key={b.name}
                    href={b.url}
                    {...EXTERNAL}
                    className="flex items-center gap-2 rounded-md px-1 py-1 text-xs hover:bg-muted/60"
                  >
                    <span
                      className="size-2 shrink-0 rounded-full"
                      style={{
                        background:
                          b.ci === "failure" ? TONE.danger : freshOf(b.at, now),
                      }}
                    />
                    <span className="min-w-0 flex-1 truncate">{b.name}</span>
                    {b.pr && (
                      <span style={{ color: TONE.accent }}>#{b.pr.number}</span>
                    )}
                    <span
                      className="tabular-nums"
                      style={{ color: TONE.success }}
                    >
                      +{b.ahead}
                    </span>
                    <span
                      className="tabular-nums"
                      style={{ color: b.behind ? TONE.warning : undefined }}
                    >
                      -{b.behind}
                    </span>
                    <span className="w-14 shrink-0 text-right text-muted-foreground tabular-nums">
                      {shortTime(b.at)}
                    </span>
                  </a>
                ))}
                {r.branches.length > PER_REPO && (
                  <Button
                    asChild
                    size="xs"
                    variant="ghost"
                    className="self-start"
                  >
                    <a href={href({ name: "res", tab: "gh", id: r.repo })}>
                      还有 {r.branches.length - PER_REPO} 条
                    </a>
                  </Button>
                )}
              </div>
            ))}
          </div>
          {withAny.length > MAX_REPOS && (
            <p className="text-xs text-muted-foreground">
              还有 {withAny.length - MAX_REPOS} 个仓库, 在仓库列表里看
            </p>
          )}
        </>
      )}
    </Panel>
  );
}
