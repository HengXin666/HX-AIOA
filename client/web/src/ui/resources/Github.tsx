import {
  GITHUB_HISTORY_KINDS,
  PATH_GITHUB_HISTORY,
  PATH_GITHUB_REPO,
  QUERY_BEFORE,
  QUERY_KIND,
  type GithubCiStatus,
  type GithubHistoryItem,
  type GithubHistoryKind,
  type GithubHistoryResult,
  type GithubRepoDetail,
} from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import {
  Activity,
  ArrowLeft,
  CircleDot,
  GitBranch,
  ExternalLink,
  FolderGit2,
  GitPullRequest,
  History as HistoryIcon,
  PlayCircle,
  Star,
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { go, href } from "../../app/router";
import { usePointMenu } from "../kit/PointMenu";
import { linkMenu } from "../kit/linkMenu";
import { api, fill } from "../../core/auth";
import { EXTERNAL, TXT_LOAD_MORE, TXT_LOADING } from "../../core/constants";
import { shortTime } from "../ChatList";
import { Section, TONE, type Tone } from "../overview/parts";
import { useOnce } from "./useOnce";
import { DevBoard } from "../overview/Dev";
import { Trend } from "../overview/DevTrend";
import { CI_COLOR } from "../overview/gh/parts";
import {
  localTimeZone,
  PATH_GITHUB_BRANCHES,
  PATH_GITHUB_TREND,
  type GithubBranchesResult,
  type GithubTrendResult,
} from "@hx-aioa/protocol";

const CI_TEXT: Record<GithubCiStatus, string> = {
  success: "通过",
  failure: "失败",
  running: "运行中",
  cancelled: "取消",
  unknown: "未知",
};
const KIND_TEXT: Record<GithubHistoryKind, string> = {
  commit: "提交",
  pr: "PR",
  issue: "Issue",
  release: "发布",
};

export function GithubPage({ repo }: { repo?: string }) {
  return (
    <div className="h-full overflow-y-auto">
      {repo ? <RepoDetail key={repo} repo={repo} /> : <RepoList />}
    </div>
  );
}

// 仓库列表 (#155): 提交热力格在上, 仓库卡片按宽度自动多列; 配色同总览 (每个仓库一个序列色)
// GitHub 页 (#167): 与开发看板同一套卡 (今天, 热力, 全景, 走势, 分支, 仓库与选择仓库, 足迹), 不含 harness 任务
function RepoList() {
  return (
    <div className="flex w-full flex-col gap-4 p-4 md:p-6 3xl:px-8">
      <DevBoard tasks={false} />
    </div>
  );
}

function RepoDetail({ repo }: { repo: string }) {
  const [owner, name] = repo.split("/");
  const d = useOnce(repo, () =>
    api<GithubRepoDetail>(fill(PATH_GITHUB_REPO, owner ?? "", name ?? "")),
  );
  const r = d.data?.repo;
  const tz = encodeURIComponent(localTimeZone());
  const trend = useOnce(`trend-${repo}`, () =>
    api<GithubTrendResult>(
      `${PATH_GITHUB_TREND}?tz=${tz}&repo=${encodeURIComponent(repo)}`,
    ),
  );
  const br = useOnce("branches", () =>
    api<GithubBranchesResult>(PATH_GITHUB_BRANCHES),
  );
  const open = br.data?.repos.find(
    (x) => x.repo === repo && !x.error,
  )?.branches;
  return (
    <div className="flex w-full flex-col gap-4 p-4 md:p-6 3xl:px-8">
      <header className="flex items-center gap-2">
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="返回"
          onClick={() => go({ name: "res", tab: "gh" })}
        >
          <ArrowLeft />
        </Button>
        <h3 className="min-w-0 flex-1 truncate text-base font-semibold text-foreground">
          {repo}
        </h3>
        {r && (
          <Button asChild size="sm" variant="ghost">
            <a href={r.url} {...EXTERNAL}>
              <ExternalLink />
              GitHub
            </a>
          </Button>
        )}
      </header>
      {d.busy && <p className="text-sm text-muted-foreground">{TXT_LOADING}</p>}
      {d.error && <p className="text-sm text-destructive">{d.error}</p>}
      {r && (
        <Section
          title={r.fork ? "fork" : "自建"}
          icon={<FolderGit2 />}
          tone="primary"
          hint={r.fork && r.parent ? `fork 自 ${r.parent}` : undefined}
        >
          {r.description && <p className="text-sm">{r.description}</p>}
          <div className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground tabular-nums">
            <span className="flex items-center gap-1">
              <Star className="size-3.5" style={{ color: TONE.amber }} />
              {r.stars} 星
            </span>
            <span className="flex items-center gap-1">
              <GitPullRequest
                className="size-3.5"
                style={{ color: TONE.accent }}
              />
              {r.openPrs} PR
            </span>
            <span className="flex items-center gap-1">
              <CircleDot className="size-3.5" style={{ color: TONE.green }} />
              {r.openIssues} Issue
            </span>
            {r.ci && (
              <span className="flex items-center gap-1.5">
                <span
                  className="size-2 rounded-full"
                  style={{ background: CI_COLOR[r.ci.status] }}
                />
                CI {CI_TEXT[r.ci.status]}, {r.ci.workflow}, {r.ci.branch},{" "}
                {shortTime(r.ci.at)}
              </span>
            )}
            {r.lastPush && (
              <span>
                {r.lastPush.by} 推送 {r.lastPush.commits} 个提交到{" "}
                {r.lastPush.branch}, {shortTime(r.lastPush.at)}
              </span>
            )}
          </div>
        </Section>
      )}
      <Trend data={trend.data} className="" />
      {d.data && (
        <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-5">
          <Links
            title={open ? "未合入分支" : "推送过的分支"}
            icon={<GitBranch />}
            tone="teal"
            items={
              open
                ? open.map((b) => ({
                    key: b.name,
                    title: `${b.name}  +${b.ahead} -${b.behind}${b.pr ? ` #${b.pr.number}` : ""}`,
                    sub: `${b.by ?? ""} ${shortTime(b.at)}`,
                    url: b.url,
                  }))
                : (d.data.branches ?? []).map((b) => ({
                    key: b.branch,
                    title: b.branch,
                    sub: `${b.by}, ${b.commits} 个提交, ${b.ci ? CI_TEXT[b.ci] : "无 CI"}, ${shortTime(b.at)}`,
                    url: `${d.data!.repo.url}/tree/${b.branch}`,
                  }))
            }
          />
          <Links
            title="开着的 PR"
            icon={<GitPullRequest />}
            tone="accent"
            items={d.data.prs.map((p) => ({
              key: `pr${p.number}`,
              title: `#${p.number} ${p.title}`,
              sub: `${p.author}, ${shortTime(p.updatedAt)}`,
              url: p.url,
            }))}
          />
          <Links
            title="开着的 Issue"
            icon={<CircleDot />}
            tone="green"
            items={d.data.issues.map((p) => ({
              key: `is${p.number}`,
              title: `#${p.number} ${p.title}`,
              sub: `${p.author}, ${shortTime(p.updatedAt)}`,
              url: p.url,
            }))}
          />
          <Links
            title="最近 CI"
            icon={<PlayCircle />}
            tone="teal"
            items={d.data.runs.map((x, i) => ({
              key: `ci${i}`,
              title: `${x.workflow} ${CI_TEXT[x.status]}`,
              sub: `${x.branch}, ${shortTime(x.at)}`,
              url: x.url,
            }))}
          />
          <Links
            title="动态"
            icon={<Activity />}
            tone="amber"
            items={d.data.timeline.map((x, i) => ({
              key: `tl${i}`,
              title: x.title,
              sub: shortTime(x.ts),
              url: x.url,
            }))}
          />
        </div>
      )}
      <History owner={owner ?? ""} name={name ?? ""} />
    </div>
  );
}

type LinkRow = { key: string; title: string; sub: string; url: string };

function Links({
  title,
  icon,
  tone,
  items,
}: {
  title: string;
  icon: ReactNode;
  tone: Tone;
  items: LinkRow[];
}) {
  const menu = usePointMenu();
  return (
    <Section title={title} icon={icon} tone={tone} count={items.length}>
      {!items.length && <p className="text-xs text-muted-foreground">暂无</p>}
      <div className="-mx-2 flex flex-col">
        {items.slice(0, 10).map((x) => (
          <a
            key={x.key}
            href={x.url}
            {...EXTERNAL}
            onContextMenu={menu.open(() => linkMenu(x.title, x.url))}
            className="rounded-md px-2 py-1.5 hover:bg-muted/60"
          >
            <span className="block truncate text-sm">{x.title}</span>
            <span className="block truncate text-xs text-muted-foreground">
              {x.sub}
            </span>
          </a>
        ))}
      </div>
      {menu.node}
    </Section>
  );
}

// 仓库历史: 进页取第一页, "更早的" 由用户点了再翻
function History({ owner, name }: { owner: string; name: string }) {
  const [kind, setKind] = useState<GithubHistoryKind>("commit");
  const menu = usePointMenu();
  const [items, setItems] = useState<GithubHistoryItem[]>([]);
  const [next, setNext] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async (k: GithubHistoryKind, before?: string) => {
    setBusy(true);
    setError(null);
    try {
      const q = `${QUERY_KIND}=${k}${before ? `&${QUERY_BEFORE}=${encodeURIComponent(before)}` : ""}`;
      const r = await api<GithubHistoryResult>(
        `${fill(PATH_GITHUB_HISTORY, owner, name)}?${q}`,
      );
      setItems((old) => {
        const all = before ? [...old, ...r.items] : r.items;
        return [...new Map(all.map((x) => [x.id, x])).values()];
      });
      setNext(r.next);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    setItems([]);
    void load(kind);
    // 换类别才重取
  }, [kind, owner, name]);

  return (
    <Section
      title="历史"
      icon={<HistoryIcon />}
      tone="primary"
      action={
        <div className="flex gap-1">
          {GITHUB_HISTORY_KINDS.map((k) => (
            <Button
              key={k}
              size="xs"
              variant={k === kind ? "secondary" : "ghost"}
              onClick={() => setKind(k)}
            >
              {KIND_TEXT[k]}
            </Button>
          ))}
        </div>
      }
    >
      {error && <p className="text-sm text-destructive">{error}</p>}
      <ul className="flex flex-col">
        {items.map((x) => (
          <li key={x.id}>
            <a
              href={x.url}
              {...EXTERNAL}
              onContextMenu={menu.open(() => linkMenu(`${x.number ? `#${x.number} ` : ""}${x.title}`, x.url))}
              className="flex items-center gap-2 rounded-md px-1 py-1 hover:bg-muted"
            >
              <span className="min-w-0 flex-1 truncate text-sm text-foreground">
                {x.number ? `#${x.number} ` : ""}
                {x.title}
              </span>
              {x.state && <Badge variant="outline">{x.state}</Badge>}
              <span className="shrink-0 text-xs text-muted-foreground">
                {x.by ? `${x.by}, ` : ""}
                {shortTime(x.ts)}
              </span>
            </a>
          </li>
        ))}
      </ul>
      {menu.node}
      {busy && <p className="text-xs text-muted-foreground">{TXT_LOADING}</p>}
      {!busy && next && (
        <Button size="sm" variant="ghost" onClick={() => void load(kind, next)}>
          {TXT_LOAD_MORE}
        </Button>
      )}
      {!busy && !next && items.length > 0 && (
        <p className="text-center text-xs text-muted-foreground">
          已到最早一条
        </p>
      )}
    </Section>
  );
}
