import { GITHUB_PLUGIN, type GithubCiStatus, type GithubReposResult, type GithubRepoSummary, type PluginView, type ViewLink, type ViewRow, type ViewTone } from "@hx-aioa/protocol";
import { ui } from "../plugins/sdk/view";
import { SYNC_SHARE } from "./acct";
import type { GithubService } from "./service";

// 仓库列表 + CI (#1361): 原来两端各手写 (Web overview/gh/Repos.tsx, 安卓 GithubPage 的仓库卡与 CiRateCard), 现在挂 res.detail (GitHub 页整栏宽)
export const REPOS_VIEW = `${GITHUB_PLUGIN}.repos`;
export const PICK_MOUNT = `${GITHUB_PLUGIN}.pick`;
/** 列表至多几行, 与足迹, 额度同页也在插槽 res.detail 的行数上限内; 多的去 GitHub 看。 */
export const REPOS_MAX = 24;
export const CALL_SYNC = "sync";
// 站内地址 (#1361): 仓库详情页 #/res/gh/<owner/name>, 选择仓库是本插件的 app.page
export const REPO_HREF = "#/res/gh/";
export const PICK_HREF = `#/plugins/${GITHUB_PLUGIN}/${PICK_MOUNT}`;

export const CI_TEXT: Record<GithubCiStatus, string> = { success: "通过", failure: "失败", running: "运行中", cancelled: "取消", unknown: "未知" };
export const CI_TONE: Record<GithubCiStatus, ViewTone> = { success: "success", failure: "danger", running: "primary", cancelled: "muted", unknown: "muted" };

const nameOf = (repo: string) => repo.slice(repo.indexOf("/") + 1);

function meta(r: GithubRepoSummary): string {
  if (r.ci?.status === "failure") return ["CI 失败", r.ci.workflow, r.ci.branch].filter(Boolean).join(" · ");
  const origin = r.fork ? (r.parent ? `fork 自 ${r.parent}` : "fork") : "自建";
  return [origin, r.stars ? `★ ${r.stars}` : "", r.openPrs ? `${r.openPrs} PR` : "", r.openIssues ? `${r.openIssues} Issue` : ""].filter(Boolean).join(" · ");
}

function row(r: GithubRepoSummary): ViewRow {
  const links: ViewLink[] = [{ label: "仓库详情", url: REPO_HREF + encodeURIComponent(r.repo) }, { label: "在 GitHub 打开", url: r.url }];
  if (r.ci) links.push({ label: `最新 CI: ${r.ci.workflow || "Actions"}`, url: r.ci.url });
  return {
    id: r.repo,
    title: nameOf(r.repo),
    subtitle: meta(r),
    ...(r.ci ? { value: `CI ${CI_TEXT[r.ci.status]}`, tone: CI_TONE[r.ci.status] } : {}),
    ...(r.lastPush ? { time: { ...ui.time(r.lastPush.at, "ago"), label: "推送 " } } : {}),
    ...(r.description ? { note: r.description } : {}),
    links,
  };
}

/** 关注的仓库 → 界面: 仓库数, 开放 PR / Issue, CI 失败一排, 按最近推送排的仓库; 选择仓库与立即同步在下面。 */
export function reposView(r: GithubReposResult, token: boolean): PluginView {
  const opt = { refresh: { data: true } };
  const pick = ui.link("选择关注的仓库", PICK_HREF);
  if (!r.repos.length) {
    const why = token ? "还没有关注的仓库, 从你的仓库里勾选要显示的" : "还没授权 GitHub, 在 我的 → 插件 → GitHub 授权 里授权后选择仓库";
    return ui.view([ui.empty(why), pick], opt);
  }
  const rs = [...r.repos].sort((a, b) => (b.lastPush?.at ?? 0) - (a.lastPush?.at ?? 0));
  const failed = rs.filter((x) => x.ci?.status === "failure").length;
  const nodes = [
    ui.stats([
      ui.cell("仓库", String(rs.length)),
      ui.cell("开放 PR", String(rs.reduce((n, x) => n + x.openPrs, 0)), "primary"),
      ui.cell("开放 Issue", String(rs.reduce((n, x) => n + x.openIssues, 0)), "warning"),
      ui.cell("CI 失败", String(failed), failed ? "danger" : "muted"),
    ]),
    ...(r.synced ? [] : [ui.banner("warning", "还没有用令牌回填过, PR 与 Issue 可能不全; 点 立即同步 从 GitHub 拉一次")]),
    ui.list(rs.slice(0, REPOS_MAX).map(row)),
    ...(rs.length > REPOS_MAX ? [ui.banner("default", `另有 ${rs.length - REPOS_MAX} 个仓库没列出, 在 选择关注的仓库 里少勾几个`)] : []),
    ui.actions([ui.action(CALL_SYNC, "立即同步", { icon: "refresh-cw" })]),
    pick,
  ];
  return ui.view(nodes, opt);
}

export async function renderRepos(svc: GithubService, uid: string): Promise<PluginView> {
  const acct = svc.of(uid);
  return reposView(await acct.repos(), Boolean(await svc.tokenOf(uid)));
}

/** 立即同步: 走势不等 3 小时的快照间隔 (同 POST /github/sync); 没令牌或失败给一句提示, 界面由宿主重取。 */
export async function syncNow(svc: GithubService, uid: string): Promise<string> {
  const r = await svc.of(uid).sync(SYNC_SHARE, true);
  if (!r) return "还没授权 GitHub, 先在 我的 → 插件 → GitHub 授权 里授权";
  return r.ok ? `已同步 ${r.repos} 个仓库` : `同步了 ${r.repos} 个仓库, 有错: ${r.error ?? ""}`;
}
