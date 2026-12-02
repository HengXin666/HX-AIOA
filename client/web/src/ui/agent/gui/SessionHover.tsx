import { HoverCard, HoverCardContent, HoverCardTrigger } from "@hx/ui/ui/hover-card";
import { Folder, GitBranch, GitBranchPlus } from "lucide-react";
import type { ReactNode } from "react";
import { STATE_LABEL } from "../../../agentgui/constants";
import type { SessionInfo } from "../../../agentgui/types";
import { AddDel } from "./Diff";
import { ago, StateDot } from "./parts";

const OPEN_DELAY_MS = 600;

// 照 t3code ThreadHoverCard: 悬停左栏会话行一会儿, 出一张卡: 标题, Agent, 状态, 目录, 分支 / worktree, 改动, 更新时间
export function SessionHover({ row, children }: { row: Partial<SessionInfo> & { title: string; agent: string; state: string; updated: number }; children: ReactNode }) {
  const wt = row.worktree && !row.worktree.removed ? row.worktree : null;
  return (
    <HoverCard openDelay={OPEN_DELAY_MS} closeDelay={0}>
      <HoverCardTrigger asChild>{children}</HoverCardTrigger>
      <HoverCardContent side="right" align="start" className="w-80 text-xs" data-testid="session-hover">
        <div className="flex flex-col gap-1.5">
          <p className="text-sm font-medium leading-snug break-words">{row.title}</p>
          <p className="flex items-center gap-1.5 text-muted-foreground">
            <StateDot state={row.state} />
            {STATE_LABEL[row.state] ?? row.state} · {row.agent} · {ago(row.updated)}前
            {(row.pending ?? 0) > 0 && <span className="text-warning">· {row.pending} 个待审批</span>}
          </p>
          {row.cwd && <Line icon={<Folder />} text={row.cwd} mono />}
          {wt ? <Line icon={<GitBranchPlus />} text={`worktree ${wt.branch} (从 ${wt.base})`} mono /> : row.branch && <Line icon={<GitBranch />} text={row.branch} mono />}
          {(row.adds || row.dels) && (
            <p className="text-muted-foreground">
              改动 <AddDel add={row.adds ?? 0} del={row.dels ?? 0} />
            </p>
          )}
          {row.err && <p className="text-destructive break-words">{row.err}</p>}
        </div>
      </HoverCardContent>
    </HoverCard>
  );
}

function Line({ icon, text, mono }: { icon: ReactNode; text: string; mono?: boolean }) {
  return (
    <p className="flex min-w-0 items-center gap-1.5 text-muted-foreground [&_svg]:size-3.5 [&_svg]:shrink-0">
      {icon}
      <span className={`truncate ${mono ? "font-mono" : ""}`} title={text}>
        {text}
      </span>
    </p>
  );
}
