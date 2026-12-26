import type { GithubActivityKind, GithubCiStatus } from "@hx-aioa/protocol";
import {
  Activity,
  CircleDot,
  Eye,
  GitCommitHorizontal,
  GitFork,
  GitPullRequest,
  MessageSquareMore,
  Plus,
  Star,
  Tag,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import { TONE } from "../../kit";

// 开发看板里 GitHub 各卡共用的小件 (对照安卓 GithubParts)
export const ACT_ICON: Record<GithubActivityKind, LucideIcon> = {
  push: GitCommitHorizontal,
  pr: GitPullRequest,
  review: Eye,
  issue: CircleDot,
  comment: MessageSquareMore,
  create: Plus,
  delete: Trash2,
  release: Tag,
  star: Star,
  fork: GitFork,
  other: Activity,
};
export const ACT_COLOR: Record<GithubActivityKind, string> = {
  push: TONE.primary,
  pr: TONE.accent,
  review: TONE.teal,
  issue: TONE.amber,
  comment: TONE.green,
  create: TONE.primary,
  delete: TONE.muted,
  release: TONE.amber,
  star: TONE.amber,
  fork: TONE.teal,
  other: TONE.muted,
};
export const CI_COLOR: Record<GithubCiStatus, string> = {
  success: TONE.success,
  failure: TONE.danger,
  running: TONE.info,
  cancelled: TONE.muted,
  unknown: TONE.muted,
};
export const CI_TEXT: Record<GithubCiStatus, string> = {
  success: "通过",
  failure: "失败",
  running: "运行中",
  cancelled: "取消",
  unknown: "未知",
};
export const nameOf = (repo: string) => repo.split("/")[1] ?? repo;
export const DAY_MS = 86_400_000;

/** 一个统计格: 大数字 + 说明, 数字可着色 (对照安卓 SummaryCell) */
export function Cell({
  value,
  label,
  color,
}: {
  value: number | string;
  label: string;
  color?: string;
}) {
  return (
    <div className="flex min-w-0 flex-col">
      <span
        className="text-lg font-semibold tabular-nums"
        style={color ? { color } : undefined}
      >
        {value}
      </span>
      <span className="truncate text-xs text-muted-foreground">{label}</span>
    </div>
  );
}
