import { repoLabel, repoSourceLine, REPO_TEXT, type RepoRef } from "@hx-aioa/protocol";
import { createLucideIcon } from "lucide-react";
import { EXTERNAL } from "../kit/data";

// 群 / 项目的 Git 仓库 (#845): 会话头, 群资料, 项目页头同一个胶囊; 每处是一个具名切点, 插件可包一层或整个替换
export const REPO_POINT = { header: "ui.chat.header.repo", group: "ui.chat.group.repo", project: "ui.project.repo" } as const;

// Git 仓库专属图标: GitHub 标志 (与安卓 LucideIcons 的 github 同路径), 同屏别的功能不用它
export const GitRepoIcon = createLucideIcon("github", [
  ["path", { d: "M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.403 5.403 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4", key: "g0" }],
  ["path", { d: "M9 18c-4.51 2-5-2-7-2", key: "g1" }],
]);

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
