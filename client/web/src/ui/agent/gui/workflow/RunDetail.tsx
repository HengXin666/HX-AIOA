import { Button } from "@hx/ui/ui/button";
import { Skeleton } from "@hx/ui/ui/skeleton";
import { ArrowLeft, Bot, ChevronRight, CircleDot, ExternalLink, Hourglass, MessageCircleQuestion, Play, Square, SquareTerminal } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { spring } from "@hx/ui/motion";
import { useState, type ReactNode } from "react";
import { kitToast } from "../../../kit/feedback";
import { isLive, ms, progress, resultText, STEP_ZH, stepRows, took, TRIGGER_ZH, type WfRow, type WfRun, type WfStepKind } from "../../../../agentgui/workflow";
import { ago, basename, sessionLink } from "../parts";
import { ProgressRing, RunPill, StepNode, STEP_STATE_ZH, type StepState } from "./WfGlyph";
import { KitError } from "../../../kit";

const KIND_ICON: Record<WfStepKind, ReactNode> = { command: <SquareTerminal />, agent: <Bot />, ask: <MessageCircleQuestion />, sleep: <Hourglass />, wait: <Hourglass /> };
const RESULT_PREVIEW = 4000;

type Act = (m: string, p?: object) => Promise<WfRun>;

/** 运行详情: 头部 (状态, 进度环, 触发来源), 等回答的问题卡, 竖向步骤轨 (节点 + 连线, 走过的连线着色), 继续 / 取消 */
export function RunDetail({ host, run, err, onRetry, act, onBack }: { host: string; run: WfRun | null; err: string; onRetry: () => void; act: Act; onBack?: () => void }) {
  const [busy, setBusy] = useState("");
  if (err) return <KitError size="page" title="读不到这次运行" reason={err} onRetry={onRetry} />;
  if (!run) return <DetailSkeleton />;
  const { done, total } = progress(run);
  const rows = stepRows(run);
  const live = isLive(run.status);
  const doIt = async (what: string, m: string, p: object = {}) => {
    setBusy(what);
    try {
      await act(m, { runId: run.runId, ...p });
    } catch (e) {
      kitToast.error(`${what}失败: ${(e as Error).message}`);
    } finally {
      setBusy("");
    }
  };
  const end = run.endedAt ? ms(run.endedAt) : Date.now();
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 p-4">
      <header className="flex items-start gap-3">
        {onBack && (
          <Button size="icon-sm" variant="ghost" aria-label="返回列表" onClick={onBack}>
            <ArrowLeft />
          </Button>
        )}
        <ProgressRing done={done} total={total} status={run.status} size={44} />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h3 className="truncate text-base font-semibold">{run.title}</h3>
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            <RunPill status={run.status} />
            <span>{TRIGGER_ZH[run.trigger ?? "manual"] ?? run.trigger} 触发</span>
            <span aria-hidden>·</span>
            <span title={run.cwd}>{basename(run.cwd)}</span>
            <span aria-hidden>·</span>
            <span>{ago(run.startedAt)}前开始, 用时 {took(ms(run.startedAt), end)}</span>
          </div>
          {run.subject?.url && (
            <a href={run.subject.url} target="_blank" rel="noopener" className="flex min-w-0 items-center gap-1 truncate text-xs text-muted-foreground hover:text-primary">
              <CircleDot className="size-3 shrink-0" />#{run.subject.number} {run.subject.title}
              <ExternalLink className="size-3 shrink-0" />
            </a>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {run.status === "paused" && (
            <Button size="xs" disabled={!!busy} onClick={() => void doIt("继续", "workflow/resume")}>
              <Play />
              {busy === "继续" ? "正在继续…" : "继续"}
            </Button>
          )}
          {live && (
            <Button size="xs" variant="ghost" className="text-destructive hover:text-destructive" disabled={!!busy} onClick={() => void doIt("取消", "workflow/cancel")}>
              <Square />
              取消
            </Button>
          )}
        </div>
      </header>

      {run.detail && run.status !== "waiting" && <p className={`rounded-md px-3 py-2 text-xs ${run.status === "paused" ? "bg-destructive/10 text-destructive" : "bg-muted text-muted-foreground"}`}>{run.detail}</p>}

      <AnimatePresence initial={false}>
        {run.status === "waiting" && run.question && (
          <m.section key={run.question.step} initial={{ opacity: 0, y: -6, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, height: 0 }} transition={spring.smooth} className="flex flex-col gap-2 rounded-xl border border-warning/50 bg-warning/10 p-3" aria-label="等你回答">
            <p className="flex items-center gap-1.5 text-xs font-medium text-warning">
              <MessageCircleQuestion className="size-4" />
              工作流在等你回答 ({run.question.step})
            </p>
            <p className="whitespace-pre-wrap break-words text-sm">{run.question.title}</p>
            <div className="flex flex-wrap gap-2">
              {run.question.choices.map((c, i) => (
                <Button key={c} size="sm" variant={i === 0 ? "default" : "outline"} disabled={!!busy} onClick={() => void doIt("回答", "workflow/answer", { choice: c })}>
                  {c}
                </Button>
              ))}
            </div>
          </m.section>
        )}
      </AnimatePresence>

      <ol className="flex flex-col" aria-label="步骤">
        {rows.map((r, i) => (
          <StepItem key={r.name} host={host} row={r} state={r.state === "running" && run.status === "waiting" && run.question?.step === r.name ? "waiting" : r.state} last={i === rows.length - 1} index={i} />
        ))}
      </ol>
    </div>
  );
}

/** 步骤轨的一节: 左边节点 + 往下的连线 (这步完成才着色, 从上往下画), 右边名字 / 类型 / 用时 / 说明 / 结果 */
function StepItem({ host, row, state, last, index }: { host: string; row: WfRow; state: StepState; last: boolean; index: number }) {
  const st = row.step;
  const res = resultText(st?.result, RESULT_PREVIEW);
  const [open, setOpen] = useState(state === "failed");
  return (
    <m.li initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} transition={{ ...spring.smooth, delay: index * 0.04 }} className="flex gap-3">
      <div className="flex w-5 shrink-0 flex-col items-center">
        <StepNode state={state} />
        {!last && (
          <svg className="w-0.5 flex-1" preserveAspectRatio="none" viewBox="0 0 2 10" aria-hidden>
            <line x1="1" y1="0" x2="1" y2="10" stroke="currentColor" strokeWidth="2" className="text-border" />
            <m.line x1="1" y1="0" x2="1" y2="10" stroke="currentColor" strokeWidth="2" className="text-success" initial={false} animate={{ pathLength: state === "completed" ? 1 : 0 }} transition={{ duration: 0.4 }} />
          </svg>
        )}
      </div>
      <div className={`flex min-w-0 flex-1 flex-col gap-1 ${last ? "" : "pb-4"}`}>
        <div className="flex min-w-0 items-center gap-2">
          <span className={`truncate text-sm font-medium ${state === "pending" ? "text-muted-foreground" : ""}`}>{row.name}</span>
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-muted px-1.5 py-px text-[11px] text-muted-foreground [&_svg]:size-3">
            {KIND_ICON[row.kind]}
            {STEP_ZH[row.kind]}
          </span>
          <span className="sr-only">{STEP_STATE_ZH[state]}</span>
          {st && st.attempts > 1 && <span className="text-[11px] text-warning">第 {st.attempts} 次</span>}
          {st?.startedAt && <span className="ml-auto shrink-0 text-[11px] text-muted-foreground num">{took(ms(st.startedAt), st.endedAt ? ms(st.endedAt) : Date.now())}</span>}
        </div>
        {st?.detail && <p className={`text-xs ${state === "failed" ? "text-destructive" : "text-muted-foreground"}`}>{st.detail}</p>}
        {st?.sid && (
          <a href={sessionLink(host, st.sid)} className="inline-flex w-fit items-center gap-1 text-xs text-primary hover:underline">
            <Bot className="size-3" />
            打开这一步的 Agent 会话
          </a>
        )}
        {res && (
          <div className="flex flex-col gap-1">
            <Button size="xs" variant="ghost" className="w-fit px-1 text-muted-foreground" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
              <m.span animate={{ rotate: open ? 90 : 0 }} className="inline-flex">
                <ChevronRight />
              </m.span>
              {row.kind === "ask" ? "回答" : "结果"}
            </Button>
            <AnimatePresence initial={false}>
              {open && (
                <m.pre initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="max-h-72 overflow-auto rounded-md bg-muted p-2 font-mono text-[11px] leading-4 whitespace-pre-wrap break-words">
                  {res}
                </m.pre>
              )}
            </AnimatePresence>
          </div>
        )}
      </div>
    </m.li>
  );
}

function DetailSkeleton() {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 p-4" aria-label="正在读取运行">
      <div className="flex items-center gap-3">
        <Skeleton className="size-11 rounded-full" />
        <div className="flex flex-1 flex-col gap-1.5">
          <Skeleton className="h-5 w-1/2" />
          <Skeleton className="h-3 w-1/3" />
        </div>
      </div>
      {[0, 1, 2].map((i) => (
        <div key={i} className="flex gap-3" style={{ opacity: 1 - i * 0.25 }}>
          <Skeleton className="size-5 rounded-full" />
          <Skeleton className="h-4 flex-1" />
        </div>
      ))}
    </div>
  );
}
