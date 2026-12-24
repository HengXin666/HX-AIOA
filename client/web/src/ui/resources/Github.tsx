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
import { useKitMenu } from "../kit/KitMenu";
import { linkMenu } from "../kit/linkMenu";
import { api, fill } from "../../core/auth";
import { ghApi } from "../../core/gh-direct";
import { EXTERNAL, TXT_LOAD_MORE } from "../../core/constants";
import { shortTime } from "../ChatList";
import { KitBlock, KitLoading, KitQuiet, type Tone, TONE, KitSegment } from "../kit";
import { useSlotMounts } from "../../core/slots";
import { useOnce } from "./useOnce";
import { PluginSlot } from "../pview/Slot";
import {
  GITHUB_PLUGIN,
  PATH_GITHUB_BRANCHES,
  SLOT_CTX_REPO,
  type GithubBranchesResult,
} from "@hx-aioa/protocol";
import { NavLink } from "../../app/nav-link";

const CI_TEXT: Record<GithubCiStatus, string> = {
  success: "通过",
  failure: "失败",
  running: "运行中",
  cancelled: "取消",
  unknown: "未知",
};
const CI_COLOR: Record<GithubCiStatus, string> = {
  success: TONE.success,
  failure: TONE.danger,
  running: TONE.info,
  cancelled: TONE.muted,
  unknown: TONE.muted,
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
      {repo ? <RepoDetail key={repo} repo={repo} /> : <GithubBoard />}
    </div>
  );
}

// GitHub 页 (#1361): 整页由 GitHub 接入插件的界面拼成, 宿主只画两个插槽: 左栏 res.detail (Actions 额度, 仓库与 CI, 足迹), 右栏 overview.card (今天, 未合入分支, 每日动态);
// 插件没启用时两个插槽都空, 给一句空态
function GithubBoard() {
  const { items, ready } = useSlotMounts("res.detail");
  const off = ready && !items.some((m) => m.plugin === GITHUB_PLUGIN);
  return (
    <div className="grid w-full grid-cols-1 items-start gap-4 p-4 md:p-6 lg:grid-cols-12 3xl:px-8">
      {off ? (
        <div className="lg:col-span-12">
          <KitQuiet icon={<FolderGit2 />}>GitHub 插件没有启用, 在 我的 → 插件 里启用后这里显示仓库, CI 与额度</KitQuiet>
        </div>
      ) : (
        <>
          <PluginSlot slot="res.detail" plugin={GITHUB_PLUGIN} className="flex min-w-0 flex-col gap-4 lg:col-span-7" />
          <PluginSlot slot="overview.card" plugin={GITHUB_PLUGIN} className="flex min-w-0 flex-col gap-4 lg:col-span-5" />
        </>
      )}
    </div>
  );
}

function RepoDetail({ repo }: { repo: string }) {
  const [owner, name] = repo.split("/");
  const d = useOnce(repo, () =>
    ghApi<GithubRepoDetail>(fill(PATH_GITHUB_REPO, owner ?? "", name ?? "")),
  );
  const r = d.data?.repo;
  const br = useOnce("branches", () =>
    api<GithubBranchesResult>(PATH_GITHUB_BRANCHES),
  );
  const open = br.data?.repos.find(
    (x) => x.repo === repo && !x.error,
  )?.branches;
  return (
    <div className="flex w-full flex-col gap-4 p-4 md:p-6 3xl:px-8">
      <header className="flex items-center gap-2">
        <Button size="icon-sm" variant="ghost" aria-label="返回" asChild>
          <NavLink href={href({ name: "res", tab: "gh" })}>
            <ArrowLeft />
          </NavLink>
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
      {d.busy && <KitLoading />}
      {d.error && <p className="text-sm text-destructive">{d.error}</p>}
      {r && (
        <KitBlock
          title={r.fork ? "fork" : "自建"}
          icon={<FolderGit2 />}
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
        </KitBlock>
      )}
      {/* 单仓库走势 (#1291): github 插件挂在 repo.detail, 服务端出界面 */}
      <PluginSlot slot="repo.detail" ctx={{ [SLOT_CTX_REPO]: repo }} />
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
  const menu = useKitMenu();
  return (
    <KitBlock title={title} icon={icon} danger={tone === "danger"} count={items.length}>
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
    </KitBlock>
  );
}

// 仓库历史: 进页取第一页, "更早的" 由用户点了再翻
function History({ owner, name }: { owner: string; name: string }) {
  const [kind, setKind] = useState<GithubHistoryKind>("commit");
  const menu = useKitMenu();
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
    <KitBlock
      title="历史"
      icon={<HistoryIcon />}
      action={
        <KitSegment label="历史类别" value={kind} onChange={setKind} options={GITHUB_HISTORY_KINDS.map((k) => ({ value: k, label: KIND_TEXT[k] }))} />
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
      {busy && <KitLoading />}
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
    </KitBlock>
  );
}
