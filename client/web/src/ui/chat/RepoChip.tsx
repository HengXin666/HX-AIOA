import { repoLabel, repoSourceLine, REPO_TEXT, type RepoRef } from "@hx-aioa/protocol";
import { BookMarked } from "lucide-react";
import { EXTERNAL } from "../kit/data";

// 群 / 项目的 Git 仓库 (#845): 会话头, 群资料, 项目页头同一个胶囊; 每处是一个具名切点, 插件可包一层或整个替换
export const REPO_POINT = { header: "ui.chat.header.repo", group: "ui.chat.group.repo", project: "ui.project.repo" } as const;

// Git 仓库的图标 (#846 功能图标表 FN_ICON.repo = book-marked); GitHub 标志留给 GitHub 功能
export const GitRepoIcon = BookMarked;

/** 可点的仓库胶囊: owner/name, 新窗口打开; 悬停写地址与来源 (本群设置 / 来自 hxoa 工作区 X)。没有仓库不画。 */
export function RepoChip({ repo, point }: { repo: RepoRef | null; point: string }) {
  if (!repo) return null;
  const from = repoSourceLine(repo);
  return (
    <a
      href={repo.url}
      {...EXTERNAL}
      title={`${REPO_TEXT.title} ${repo.url}\n${from}`}
      aria-label={`${REPO_TEXT.title} ${repoLabel(repo.url)}, ${from}`}
      data-point={point}
      data-repo-from={repo.from}
      className="inline-flex min-w-0 max-w-60 shrink-0 items-center gap-1 rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
    >
      <GitRepoIcon className="size-3.5 shrink-0" />
      <span className="truncate">{repoLabel(repo.url)}</span>
    </a>
  );
}
