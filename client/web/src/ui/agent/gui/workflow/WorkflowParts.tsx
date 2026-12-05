import { Button } from "@hx/ui/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyMedia, EmptyTitle } from "@hx/ui/ui/empty";
import { Skeleton } from "@hx/ui/ui/skeleton";
import { CalendarClock, CircleDot, FilePen, FileWarning, GitPullRequest, Hand, Play, Plus, RefreshCw, TriangleAlert, Workflow } from "lucide-react";
import { m } from "motion/react";
import { spring } from "@hx/ui/motion";
import type { ReactNode } from "react";
import { progress, STATUS_ZH, TRIGGER_ZH, type WfDef, type WfProblem, type WfRun } from "../../../../agentgui/workflow";
import { ago } from "../parts";
import { RunGlyph, StepTicks } from "./WfGlyph";

const SKELETON_ROWS = 4;
export const WF_DIR_HINT = ".hxoa/workflows/*.json";

/** 触发器图标: 按说明文字的开头认 (探针给的是中文说明) */
function triggerIcon(t: string): ReactNode {
  if (t.startsWith(TRIGGER_ZH.manual ?? "")) return <Hand />;
  if (t.startsWith(TRIGGER_ZH.issues ?? "")) return <CircleDot />;
  if (t.startsWith(TRIGGER_ZH.pullRequests ?? "")) return <GitPullRequest />;
  return <CalendarClock />;
}

/** 工作流定义一行: 名字, 触发器小药丸, 步数; 能手动跑的有 运行 按钮, 探针能改定义时有 编辑 */
export function DefRow({ def, busy, active, editing, onRun, onFilter, onEdit }: { def: WfDef; busy: boolean; active: boolean; editing?: boolean; onRun: () => void; onFilter: () => void; onEdit?: () => void }) {
  return (
    <m.li layout="position" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={spring.smooth} className={`group flex items-center gap-2 rounded-lg border px-2.5 py-2 transition-colors ${active || editing ? "border-primary/50 bg-primary/5" : "hover:bg-accent/50"}`}>
      <Workflow className="size-4 shrink-0 text-primary" aria-hidden />
      <div role="button" tabIndex={0} onClick={onFilter} onKeyDown={(e) => e.key === "Enter" && onFilter()} className="flex min-w-0 flex-1 cursor-pointer flex-col gap-1 outline-none" aria-pressed={active} aria-label={`只看 ${def.title ?? def.name} 的运行`} title="点一下只看它的运行">
        <span className="truncate text-sm font-medium">{def.title ?? def.name}</span>
        <span className="flex flex-wrap items-center gap-1 text-[11px] text-muted-foreground">
          {def.triggers.map((t) => (
            <span key={t} className="inline-flex items-center gap-1 rounded-full bg-muted px-1.5 py-px [&_svg]:size-3">
              {triggerIcon(t)}
              {t}
            </span>
          ))}
          <span className="num">· {def.steps} 步</span>
        </span>
      </div>
      {onEdit && (
        <Button size="icon-xs" variant="ghost" aria-label={`编辑 ${def.title ?? def.name}`} aria-current={editing ? "page" : undefined} title="编辑定义" onClick={onEdit}>
          <FilePen />
        </Button>
      )}
      {def.manual !== false && (
        <Button size="xs" variant="outline" disabled={busy} onClick={onRun} aria-label={`运行 ${def.title ?? def.name}`}>
          <Play className={busy ? "animate-pulse" : undefined} />
          运行
        </Button>
      )}
    </m.li>
  );
}

/** 写错的定义: 文件:行 + 原因, 修好之前不能运行; 能改定义时每条带 去改 */
export function ProblemList({ problems, onEdit }: { problems: WfProblem[]; onEdit?: (file: string) => void }) {
  if (!problems.length) return null;
  return (
    <m.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} className="overflow-hidden rounded-lg border border-warning/40 bg-warning/10 p-2 text-xs" role="alert">
      <p className="mb-1 flex items-center gap-1 font-medium text-warning">
        <FileWarning className="size-3.5" />
        {problems.length} 处定义写错了, 修好前这些工作流不能运行
      </p>
      <ul className="flex flex-col gap-1.5">
        {problems.map((p, i) => (
          <li key={i} className="flex min-w-0 flex-col">
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="min-w-0 truncate font-mono text-muted-foreground">
                {p.file}
                {p.line ? `:${p.line}` : ""}
              </span>
              {onEdit && p.file.endsWith(".json") && (
                <Button size="xs" variant="link" className="ml-auto h-auto shrink-0 p-0" onClick={() => onEdit(p.file)}>
                  去改
                </Button>
              )}
            </span>
            <span className="min-w-0 break-words">{p.message}</span>
          </li>
        ))}
      </ul>
    </m.div>
  );
}

/** 运行一行: 状态图标, 标题, 每步一格的进度; 第二行 状态 · 当前步 / 说明 · 时间。选中有左侧色条 */
export function RunItem({ run, active, onOpen }: { run: WfRun; active: boolean; onOpen: () => void }) {
  const { done, total } = progress(run);
  const note = run.status === "running" && run.step ? `在跑 ${run.step}` : run.detail;
  return (
    <m.li layout="position" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: -8 }} transition={spring.smooth} className="relative">
      {active && <m.span layoutId="wf-active" className="absolute inset-y-1 left-0 w-0.5 rounded-full bg-primary" transition={spring.snappy} />}
      <div role="button" tabIndex={0} aria-current={active || undefined} aria-label={`${run.title}, ${STATUS_ZH[run.status]}`} onClick={onOpen} onKeyDown={(e) => e.key === "Enter" && onOpen()} className={`group flex cursor-pointer items-start gap-2.5 border-b px-3 py-2.5 outline-none transition-colors hover:bg-accent/60 focus-visible:bg-accent ${active ? "bg-accent/70" : ""}`}>
        <RunGlyph status={run.status} className="mt-0.5 size-4" />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex min-w-0 items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-sm font-medium group-hover:text-primary">{run.title}</span>
            <StepTicks done={done} total={total} status={run.status} />
          </div>
          <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            <span className="shrink-0 font-medium">{STATUS_ZH[run.status]}</span>
            {note && (
              <>
                <span aria-hidden>·</span>
                <span className="min-w-0 truncate">{note}</span>
              </>
            )}
            <span aria-hidden>·</span>
            <span className="shrink-0">{ago(run.updatedAt)}前</span>
          </div>
        </div>
      </div>
    </m.li>
  );
}

/** 加载中: 与真实行同形的骨架 */
export function WfSkeleton({ rows = SKELETON_ROWS }: { rows?: number }) {
  return (
    <ul aria-label="正在读取" className="flex flex-col">
      {Array.from({ length: rows }, (_, i) => (
        <li key={i} className="flex items-start gap-2.5 border-b px-3 py-2.5" style={{ opacity: 1 - i * 0.18 }}>
          <Skeleton className="mt-0.5 size-4 rounded-full" />
          <div className="flex flex-1 flex-col gap-1.5">
            <Skeleton className="h-4" style={{ width: `${70 - (i % 3) * 15}%` }} />
            <Skeleton className="h-3 w-1/3" />
          </div>
        </li>
      ))}
    </ul>
  );
}

const EXAMPLE = `{
  "name": "nightly",
  "title": "每晚跑测试",
  "triggers": [{ "kind": "manual" }, { "kind": "schedule", "at": "02:00" }],
  "steps": [
    { "name": "test", "kind": "command", "run": "npm test" },
    { "name": "sum", "kind": "agent", "prompt": "总结失败:\\n{{steps.test.result}}" }
  ]
}`;

/** 项目里还没有工作流: 说清放哪, 给一个能直接抄的例子; 能改定义时直接新建 */
export function DefsEmpty({ onNew }: { onNew?: () => void }) {
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-dashed p-3 text-xs text-muted-foreground">
      <p className="flex items-center gap-1.5 text-sm font-medium text-foreground">
        <Workflow className="size-4 text-primary" />
        这个项目还没有工作流
      </p>
      <p>
        在项目里建 <code className="rounded bg-muted px-1 font-mono">{WF_DIR_HINT}</code>, 每个文件一个工作流。步骤有 command (命令), agent (交给 Agent), ask (问你), sleep (等一会)。
      </p>
      <pre className="overflow-x-auto rounded-md bg-muted p-2 font-mono text-[11px] leading-4 text-foreground">{EXAMPLE}</pre>
      {onNew && (
        <Button size="sm" variant="outline" className="w-fit" onClick={onNew}>
          <Plus />
          在这里新建一个
        </Button>
      )}
    </div>
  );
}

/** 没有运行: 区分 "筛选下没有" 和 "一次都没跑过" */
export function RunsEmpty({ filtered, onReset }: { filtered: boolean; onReset: () => void }) {
  return (
    <Empty size="compact" animate="pop">
      <EmptyMedia variant="icon" tone="muted">
        <Workflow />
      </EmptyMedia>
      <EmptyTitle>{filtered ? "这个筛选下没有运行" : "还没跑过"}</EmptyTitle>
      <EmptyDescription>{filtered ? "换成 全部 看看。" : "点上面工作流的 运行, 或等定时 / 新 issue 触发。"}</EmptyDescription>
      {filtered && (
        <EmptyContent>
          <Button size="sm" variant="outline" onClick={onReset}>
            看全部
          </Button>
        </EmptyContent>
      )}
    </Empty>
  );
}

/** 读取失败: 原因原样, 带重试 */
export function WfError({ title = "读不到工作流", err, onRetry }: { title?: string; err: string; onRetry: () => void }) {
  return (
    <Empty size="page" animate="rise">
      <EmptyMedia variant="icon" tone="destructive">
        <TriangleAlert />
      </EmptyMedia>
      <EmptyTitle>{title}</EmptyTitle>
      <EmptyDescription>
        <span className="block break-all font-mono text-xs">{err}</span>
      </EmptyDescription>
      <EmptyContent>
        <Button size="sm" variant="outline" onClick={onRetry}>
          <RefreshCw />
          重试
        </Button>
      </EmptyContent>
    </Empty>
  );
}
