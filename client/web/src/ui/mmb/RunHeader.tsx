import type { MmbRun } from "@hx-aioa/protocol";
import { Alert, AlertDescription } from "@hx/ui/ui/alert";
import { Badge } from "@hx/ui/ui/badge";
import { Progress } from "@hx/ui/ui/progress";
import { Radar } from "lucide-react";
import { Quiet } from "../overview/parts";
import { agoSec, clock, dayTime, inTime, MUTED, PERCENT, RUN_DOT, RUN_LABEL, SECOND, STALE_MS, useClock } from "./model";

/** 本轮采集的全局进度: 状态, 第 i / n 项, 正在查哪项, 开始时间, 每秒走的 "最后更新", 下一项时间, 采集中太久没进展的提醒。 */
export function RunHeader({ run, titleOf }: { run: MmbRun | null; titleOf: (id: string) => string | undefined }) {
  const now = useClock(SECOND);
  if (!run) return <Quiet icon={<Radar />}>还没开始采集, 登录慢慢买并添加监控项后显示进度</Quiet>;
  const stale = run.state === "running" && now - run.at > STALE_MS;
  const pct = run.n ? (run.i / run.n) * PERCENT : 0;
  const cur = run.cur ? (titleOf(run.cur) ?? run.cur) : undefined;
  return (
    <div className="flex flex-col gap-2.5 rounded-lg border border-border p-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <Badge variant="outline" dot={RUN_DOT[run.state]} live={run.state === "running"}>
          {RUN_LABEL[run.state]}
        </Badge>
        <span className="text-sm tabular-nums">
          第 {run.i} / {run.n} 项
        </span>
        {run.state === "running" && cur && (
          <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground" title={cur}>
            正在查 {cur}
          </span>
        )}
      </div>
      <Progress value={pct} size="sm" tone={run.state === "error" ? "destructive" : "default"} />
      <div className={`flex flex-wrap gap-x-4 gap-y-1 tabular-nums ${MUTED}`}>
        <span>本轮开始 {dayTime(run.started)}</span>
        <span className={stale ? "text-warning" : undefined}>最后更新 {agoSec(run.at, now)}</span>
        {run.next !== undefined && (
          <span>
            下一项预计 {clock(run.next)} ({inTime(run.next, now)})
          </span>
        )}
      </div>
      {run.state === "error" && run.err && (
        <Alert variant="destructive">
          <AlertDescription className="break-all">{run.err}</AlertDescription>
        </Alert>
      )}
      {stale && (
        <Alert variant="warning">
          <AlertDescription>超过 1 小时没有进展, 可能被限流或登录失效了, 看上方的慢慢买状态。</AlertDescription>
        </Alert>
      )}
    </div>
  );
}
