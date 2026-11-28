import { Button } from "@hx/ui/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from "@hx/ui/ui/dropdown-menu";
import { ChevronDown, Code2, GitBranch, GitCommitHorizontal, GitCompare, GitPullRequest, SquareTerminal, Upload } from "lucide-react";
import type { ReactNode } from "react";
import { TXT_NEED_GIT_WRITE } from "../../../agentgui/constants";
import { useGui } from "./ctx";

type Props = { branch?: string; adds?: number; dels?: number; narrow: boolean; terminal: boolean; onTerminal: () => void };

// 照 t3code ChatHeader 的 git 操作: 分支 + 改动, 提交 / 推送 / 建 PR / 在编辑器打开; 探针只有 git/status 与 git/diff, 写操作先禁用并写明缺什么
const LATER: { label: string; icon: ReactNode }[] = [
  { label: "提交", icon: <GitCommitHorizontal /> },
  { label: "推送", icon: <Upload /> },
  { label: "创建 PR", icon: <GitPullRequest /> },
  { label: "在编辑器打开", icon: <Code2 /> },
];

export function GitActions({ branch, adds = 0, dels = 0, narrow, terminal, onTerminal }: Props) {
  const { openRight } = useGui();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" className="h-8 min-w-0 max-w-48 gap-1.5 px-2.5 text-[13px]" aria-label="git 操作">
          <GitBranch />
          {!narrow && <span className="truncate">{branch || "分支"}</span>}
          {(adds > 0 || dels > 0) && !narrow && (
            <span className="num shrink-0 text-xs">
              <span className="text-success">+{adds}</span> <span className="text-destructive">-{dels}</span>
            </span>
          )}
          <ChevronDown className="text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel className="truncate text-xs text-muted-foreground">{branch ? `当前分支 ${branch}` : "未取到分支"}</DropdownMenuLabel>
        <DropdownMenuItem onSelect={() => openRight("changes")}>
          <GitCompare />
          查看改动
          <DropdownMenuShortcut>Ctrl D</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onTerminal}>
          <SquareTerminal />
          {terminal ? "收起终端" : "终端"}
          <DropdownMenuShortcut>Ctrl J</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {LATER.map((a) => (
          <DropdownMenuItem key={a.label} disabled>
            {a.icon}
            {a.label}
          </DropdownMenuItem>
        ))}
        <p className="px-2 py-1.5 text-xs text-muted-foreground">{TXT_NEED_GIT_WRITE}</p>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
