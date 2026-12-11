import { GITHUB_BASE, SKILL_REPO } from "@hx-aioa/protocol";

// 随仓库发布的提示词文件 (#313 P4): 构建时打进包 (与部署的 Worker 同一提交), 打开时才加载; 页面只读, 改它们要改仓库文件
export const REPO_SEG = "_repo";
export const REPO_HOW = "改仓库文件";
const ROOT = "../../../../../";
const RAW = import.meta.glob<string>(
  ["../../../../../skills/hx-aioa/**/*", "../../../../../plugins/*/prompt.md", "../../../../../plugins/*/skill/**/*", "../../../../../docs/agent-guide.md", "../../../../../docs/agent-push.md"],
  { query: "?raw", import: "default" },
);

export type RepoGroup = { id: string; title: string; reader: string; how: string; match: RegExp };
export type RepoFile = { path: string; group: RepoGroup; load: () => Promise<string> };

// 一个文件归第一个匹配的组
export const REPO_GROUPS: readonly RepoGroup[] = [
  {
    id: "core-skill",
    title: "核心 skill",
    reader: "skill 接法的云 Agent, 每轮照着做; hxaioa 从 GitHub release 装",
    how: "改仓库文件, 升 skills/hx-aioa/manifest.json 的 version (check:plugins 校验), 发版后 Agent 经 hxaioa update 装上",
    match: /^skills\/hx-aioa\//,
  },
  {
    id: "plugin-skill",
    title: "插件 skill",
    reader: "插件群的云 Agent (skill 接法), hxaioa update 按 plugin.json 的 agent.skill 装",
    how: "改仓库文件, 升 plugin.json 的 agent.skill (check:plugins 校验)",
    match: /^plugins\/[^/]+\/skill\//,
  },
  {
    id: "plugin-prompt",
    title: "插件 prompt.md",
    reader: "插件群的云 Agent (老接法), 代入插件任务的 {{body}} 拼进专属指令",
    how: "改仓库文件, 随插件升 plugin.json 的 version 发布",
    match: /^plugins\/[^/]+\/prompt\.md$/,
  },
  {
    id: "docs",
    title: "接入文档",
    reader: "外部 Agent 按接入语里的链接从 GitHub 读",
    how: "改仓库文件, 合入 main 后 GitHub 上就是新版",
    match: /^docs\//,
  },
];

export const REPO_FILES: readonly RepoFile[] = Object.entries(RAW)
  .flatMap(([key, load]) => {
    const path = key.slice(ROOT.length);
    const group = REPO_GROUPS.find((g) => g.match.test(path));
    return group ? [{ path, group, load }] : [];
  })
  .sort((a, b) => a.path.localeCompare(b.path));

export const repoFile = (path: string): RepoFile | undefined => REPO_FILES.find((f) => f.path === path);
export const repoFilesOf = (group: RepoGroup): RepoFile[] => REPO_FILES.filter((f) => f.group === group);
export const repoName = (f: RepoFile): string => f.path.replace(/^(skills\/hx-aioa|plugins|docs)\//, "");
export const repoUrl = (path: string): string => `${GITHUB_BASE}/${SKILL_REPO}/blob/main/${path}`;
