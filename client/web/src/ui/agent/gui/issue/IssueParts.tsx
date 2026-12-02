import { Button } from "@hx/ui/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyMedia, EmptyTitle } from "@hx/ui/ui/empty";
import { Skeleton } from "@hx/ui/ui/skeleton";
import { CircleDot, RefreshCw, SearchX, TriangleAlert } from "lucide-react";
import { m } from "motion/react";
import { spring } from "@hx/ui/motion";
import { kindOf, type IssueRow as Row } from "../../../../agentgui/issue";
import { ago } from "../parts";
import { CommentCount, IssueGlyph, LabelChip, People } from "./IssueGlyph";

const LABELS_IN_ROW = 4;
const SKELETON_ROWS = 6;

/** 列表一行: 状态图标, 标题, 标签; 第二行 #号 · 作者 · 时间; 右侧指派人头像与评论数。选中行左侧有色条 (layoutId 平滑移动) */
export function IssueItem({ issue, active, onOpen }: { issue: Row; active: boolean; onOpen: () => void }) {
  const kind = kindOf(issue);
  return (
    <m.li layout="position" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: -8 }} transition={spring.smooth} className="relative">
      {active && <m.span layoutId="issue-active" className="absolute inset-y-1 left-0 w-0.5 rounded-full bg-primary" transition={spring.snappy} />}
      <div
        role="button"
        tabIndex={0}
        aria-current={active || undefined}
        aria-label={`Issue #${issue.number} ${issue.title}`}
        onClick={onOpen}
        onKeyDown={(e) => e.key === "Enter" && onOpen()}
        className={`group flex cursor-pointer items-start gap-2.5 border-b px-3 py-2.5 outline-none transition-colors hover:bg-accent/60 focus-visible:bg-accent ${active ? "bg-accent/70" : ""}`}
      >
        <IssueGlyph kind={kind} className="mt-0.5 size-4" />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span className="min-w-0 truncate text-sm font-medium group-hover:text-primary">{issue.title}</span>
            {issue.labels.slice(0, LABELS_IN_ROW).map((l) => (
              <LabelChip key={l.name} label={l} />
            ))}
            {issue.labels.length > LABELS_IN_ROW && <span className="text-[11px] text-muted-foreground">+{issue.labels.length - LABELS_IN_ROW}</span>}
          </div>
          <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            <span className="num">#{issue.number}</span>
            <span aria-hidden>·</span>
            <span className="truncate">{issue.author}</span>
            <span aria-hidden>·</span>
            <span className="shrink-0">{issue.open ? "更新于" : "关闭于"} {ago(issue.updated)}前</span>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2 pt-0.5">
          <People names={issue.assignees} />
          <CommentCount n={issue.comments} />
        </div>
      </div>
    </m.li>
  );
}

/** 加载中: 与真实行同形的骨架, 依次变淡, 不跳版 */
export function IssueSkeleton() {
  return (
    <ul aria-label="正在读取 issue" className="flex flex-col">
      {Array.from({ length: SKELETON_ROWS }, (_, i) => (
        <li key={i} className="flex items-start gap-2.5 border-b px-3 py-2.5" style={{ opacity: 1 - i * 0.13 }}>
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

/** 空列表: 区分 "这个筛选下没有" 与 "仓库里一个都没有" */
export function IssueEmpty({ filtered, onReset, onCreate }: { filtered: boolean; onReset: () => void; onCreate: () => void }) {
  return (
    <Empty size="page" animate="pop">
      <EmptyMedia variant="icon" tone={filtered ? "muted" : "success"}>
        {filtered ? <SearchX /> : <CircleDot />}
      </EmptyMedia>
      <EmptyTitle>{filtered ? "这个筛选下没有 issue" : "还没有 issue"}</EmptyTitle>
      <EmptyDescription>{filtered ? "换个状态或去掉几个标签再看看。" : "有想法或问题, 新建一个记下来, 也可以直接交给 Agent 去做。"}</EmptyDescription>
      <EmptyContent>
        {filtered ? (
          <Button size="sm" variant="outline" onClick={onReset}>
            清除筛选
          </Button>
        ) : (
          <Button size="sm" onClick={onCreate}>
            新建 issue
          </Button>
        )}
      </EmptyContent>
    </Empty>
  );
}

/** 读取失败: 原因原样显示 (多半是没装 gh / 没登录 / 不是 GitHub 仓库), 带重试 */
export function IssueError({ err, onRetry }: { err: string; onRetry: () => void }) {
  const hint = /gh|auth|login/i.test(err) ? "在主机上运行 gh auth login 后重试。" : /not a git|no git remote|仓库/i.test(err) ? "这个目录不是 GitHub 仓库, 换一个项目目录。" : "";
  return (
    <Empty size="page" animate="rise">
      <EmptyMedia variant="icon" tone="destructive">
        <TriangleAlert />
      </EmptyMedia>
      <EmptyTitle>读不到 issue</EmptyTitle>
      <EmptyDescription>
        <span className="block break-all font-mono text-xs">{err}</span>
        {hint && <span className="mt-1 block">{hint}</span>}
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
