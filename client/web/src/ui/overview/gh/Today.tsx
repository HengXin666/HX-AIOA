import { GRepo } from "../glyphs";
import type {
  GithubActivityResult,
  GithubDailyResult,
  GithubReposResult,
} from "@hx-aioa/protocol";
import { StatTile } from "@hx/ui/data";
import { Button } from "@hx/ui/ui/button";
import {
  ChevronRight,
  CircleX,
  Flame,
  GitCommitHorizontal,
  GitPullRequest,
} from "lucide-react";
import { useState } from "react";
import { href } from "../../../app/router";
import { EXTERNAL } from "../../../core/constants";
import { shortTime } from "../../ChatList";
import { KitBlock, tint, TONE, KitLoading } from "../../kit";
import { ACT_COLOR, ACT_ICON, CI_COLOR, CI_TEXT, Cell, nameOf } from "./parts";

const SHOWN = 6;

// GitHub 今天 (对照安卓 GithubOverviewCard + GithubMinePage.TodayCard): 仓库 / 开放 PR / 最新 CI, 今天的推送 / PR / Issue / 仓库, 今天的动态列表
export function Today({
  repos,
  daily,
  act,
  streak = true,
  className,
}: {
  repos: GithubReposResult | null;
  daily: GithubDailyResult | null;
  act: GithubActivityResult | null;
  /** 铃铛里连续天数只在提交热力卡给一处 (#582), 这里不出 */
  streak?: boolean;
  className?: string;
}) {
  const [all, setAll] = useState(false);
  const rs = repos?.repos ?? [];
  const latest = rs.filter((r) => r.ci).sort((a, b) => b.ci!.at - a.ci!.at)[0];
  const ci = latest?.ci;
  const ciFail = rs.filter((r) => r.ci?.status === "failure").length;
  const items = act?.items ?? [];
  const day = daily?.days ?? [];
  const s = act?.stats;
  return (
    <KitBlock
      title={daily?.login ? `今天, @${daily.login}` : "今天"}
      icon={<GRepo />}
      hint={s ? `${s.pushes} 次推送, ${s.commits} 个提交` : undefined}
      className={className}
      action={
        <Button asChild size="xs" variant="ghost">
          <a href={href({ name: "res", tab: "gh" })}>
            GitHub
            <ChevronRight />
          </a>
        </Button>
      }
    >
      <div className="@container">
        <div className={`grid gap-3 ${streak ? "grid-cols-2 @xl:grid-cols-4" : "grid-cols-3"}`}>
          <StatTile
            label="今天提交"
            value={day.at(-1)?.commits ?? 0}
            icon={<GitCommitHorizontal />}
            color={TONE.primary}
            values={day.map((d) => d.commits)}
            extra="近 14 天"
          />
          <StatTile
            label="开放 PR"
            value={daily?.openPrs ?? rs.reduce((n, r) => n + r.openPrs, 0)}
            icon={<GitPullRequest />}
            color={TONE.accent}
            values={day.map((d) => d.prOpened)}
          />
          {streak && (
            // 服务端 daily.streak 是推送, PR, Issue, 评审, 评论任一种都算的连续活跃天数 (近 14 天内), 不是只算提交
            <StatTile
              label="天连续活跃"
              value={daily?.streak ?? "-"}
              icon={<Flame />}
              color={TONE.amber}
              values={day.map((d) => (d.commits ? 1 : 0))}
            />
          )}
          <StatTile
            label="CI 失败"
            value={ciFail}
            icon={<CircleX />}
            color={ciFail ? TONE.danger : TONE.muted}
            extra={`${rs.length} 个仓库`}
          />
        </div>
      </div>
      <div className="flex items-center gap-2 px-1 text-xs text-muted-foreground">
        <span
          className="size-2 rounded-full"
          style={{ background: ci ? CI_COLOR[ci.status] : TONE.muted }}
        />
        {ci
          ? [
              `最新 CI ${CI_TEXT[ci.status]}`,
              ci.workflow,
              nameOf(latest!.repo),
              ci.at ? shortTime(ci.at) : "",
            ]
              .filter(Boolean)
              .join(", ")
          : "最新 CI 未知"}
      </div>
      {s && (
        <div className="grid grid-cols-4 gap-3 rounded-lg bg-muted/40 px-3 py-2">
          <Cell value={s.pushes} label="推送" color={TONE.primary} />
          <Cell value={s.prs} label="PR" color={TONE.accent} />
          <Cell value={s.issues} label="Issue" color={TONE.amber} />
          <Cell value={s.repos} label="仓库" color={TONE.teal} />
        </div>
      )}
      {!act ? (
        <KitLoading height={96} />
      ) : !items.length ? (
        <p className="px-1 text-xs text-muted-foreground">
          今天还没有 GitHub 动态
        </p>
      ) : (
        <div className="-mx-2 flex flex-col">
          {(all ? items : items.slice(0, SHOWN)).map((a) => {
            const Icon = ACT_ICON[a.kind];
            const c = ACT_COLOR[a.kind];
            return (
              <a
                key={a.id}
                href={a.url}
                {...EXTERNAL}
                className="flex items-center gap-2.5 rounded-md px-2 py-1.5 hover:bg-muted/60"
              >
                <span
                  className="grid size-6 shrink-0 place-items-center rounded-md [&>svg]:size-3.5"
                  style={{ color: c, background: tint(c) }}
                >
                  <Icon />
                </span>
                <span className="min-w-0 flex-1 truncate text-sm">
                  <span className="text-muted-foreground">
                    {nameOf(a.repo)}:{" "}
                  </span>
                  {a.title}
                </span>
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                  {shortTime(a.ts)}
                </span>
              </a>
            );
          })}
          {!all && items.length > SHOWN && (
            <Button
              size="xs"
              variant="ghost"
              className="self-start"
              onClick={() => setAll(true)}
            >
              还有 {items.length - SHOWN} 条
            </Button>
          )}
        </div>
      )}
    </KitBlock>
  );
}
