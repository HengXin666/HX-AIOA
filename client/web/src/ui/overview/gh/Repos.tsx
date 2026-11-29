import { GRepo } from "../glyphs";
import type {
  GithubBranchesResult,
  GithubReposResult,
} from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Skeleton } from "@hx/ui/ui/skeleton";
import {
  CircleDot,
  GitBranch,
  GitFork,
  GitPullRequest,
  Star,
} from "lucide-react";
import { useState } from "react";
import { href } from "../../../app/router";
import { Picker } from "./Picker";
import { usePointMenu } from "../../kit/PointMenu";
import { repoMenu } from "../../kit/linkMenu";
import { shortTime } from "../../ChatList";
import { Panel, TONE, seriesOf, tint } from "../parts";
import { CI_COLOR, CI_TEXT, Cell, nameOf } from "./parts";

// 仓库 (对照安卓 GithubPage 的仓库卡 + Summary + RepoCard): 仓库 / 开放 PR / 开放 Issue / CI 失败, 每个仓库一行, 点进仓库页
export function Repos({
  data,
  branches,
  onChanged,
  className,
}: {
  data: GithubReposResult | null;
  branches: GithubBranchesResult | null;
  onChanged?: () => void;
  className?: string;
}) {
  const [pick, setPick] = useState(false);
  const menu = usePointMenu();
  const rs = [...(data?.repos ?? [])].sort(
    (a, b) => (b.lastPush?.at ?? 0) - (a.lastPush?.at ?? 0),
  );
  const fail = rs.filter((r) => r.ci?.status === "failure").length;
  const unmerged = (repo: string) =>
    branches?.repos.find((b) => b.repo === repo)?.branches.length ?? 0;
  return (
    <Panel
      title="仓库"
      icon={<GRepo />}
      tone="accent"
      count={rs.length}
      hint="按最近推送排序"
      className={className}
      action={
        <Button size="xs" variant="ghost" onClick={() => setPick(true)}>
          选择仓库
        </Button>
      }
    >
      <Picker
        open={pick}
        onClose={() => setPick(false)}
        onSaved={() => onChanged?.()}
      />
      <div className="grid grid-cols-4 gap-3 px-1">
        <Cell value={rs.length} label="仓库" />
        <Cell
          value={rs.reduce((n, r) => n + r.openPrs, 0)}
          label="开放 PR"
          color={TONE.accent}
        />
        <Cell
          value={rs.reduce((n, r) => n + r.openIssues, 0)}
          label="开放 Issue"
          color={TONE.amber}
        />
        <Cell
          value={fail}
          label="CI 失败"
          color={fail ? TONE.danger : undefined}
        />
      </div>
      {!data && <Skeleton className="h-40 w-full" />}
      {data && !data.synced && (
        <p className="px-1 text-xs text-muted-foreground">
          服务端没有用 GITHUB_TOKEN 回填过, PR / Issue 可能不全。
        </p>
      )}
      <div className="-mx-2 flex flex-col">
        {rs.map((r, i) => {
          const tone = seriesOf(i);
          const n = unmerged(r.repo);
          return (
            <a
              key={r.repo}
              href={href({ name: "res", tab: "gh", id: r.repo })}
              onContextMenu={menu.open(() => repoMenu(r.repo))}
              className="flex items-center gap-3 rounded-md px-2 py-2 hover:bg-muted/60"
            >
              <span
                className="grid size-8 shrink-0 place-items-center rounded-lg text-xs font-semibold uppercase"
                style={{ color: tone, background: tint(tone) }}
              >
                {r.fork ? (
                  <GitFork className="size-4" />
                ) : (
                  nameOf(r.repo).slice(0, 1)
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2">
                  <span className="truncate text-sm font-medium">
                    {nameOf(r.repo)}
                  </span>
                  {r.ci && (
                    <span
                      className="flex shrink-0 items-center gap-1 text-[11px]"
                      style={{ color: CI_COLOR[r.ci.status] }}
                    >
                      <span
                        className="size-1.5 rounded-full"
                        style={{ background: CI_COLOR[r.ci.status] }}
                      />
                      {CI_TEXT[r.ci.status]}
                    </span>
                  )}
                </span>
                <span className="block truncate text-xs text-muted-foreground">
                  {r.fork && r.parent
                    ? `fork 自 ${r.parent}`
                    : (r.description ?? "")}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-3 text-xs text-muted-foreground tabular-nums">
                <span className="flex items-center gap-1">
                  <Star className="size-3.5" style={{ color: TONE.amber }} />
                  {r.stars}
                </span>
                <span className="flex items-center gap-1">
                  <GitPullRequest
                    className="size-3.5"
                    style={{ color: TONE.accent }}
                  />
                  {r.openPrs}
                </span>
                <span className="flex items-center gap-1">
                  <CircleDot
                    className="size-3.5"
                    style={{ color: TONE.green }}
                  />
                  {r.openIssues}
                </span>
                <span className="flex items-center gap-1">
                  <GitBranch
                    className="size-3.5"
                    style={{ color: TONE.teal }}
                  />
                  {n}
                </span>
                <span className="w-24 truncate text-right">
                  {r.lastPush
                    ? `${r.lastPush.branch}, ${shortTime(r.lastPush.at)}`
                    : ""}
                </span>
              </span>
            </a>
          );
        })}
      </div>
      {menu.node}
    </Panel>
  );
}
