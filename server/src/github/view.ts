import { GITHUB_BRANCH_DEFAULT_DAYS, GITHUB_PLUGIN, type GithubBranchesResult, type GithubOpenBranch, type PluginView, type ViewRow, type ViewTone } from "@hx-aioa/protocol";
import type { Core } from "../core";
import { pushPData } from "../plugins/notify";
import { ui } from "../plugins/sdk/view";
import type { GithubService } from "./service";

// 未合入分支 (#1248, H9 第二块): 原来两端各手写一份 (Web Branches.tsx, 安卓 GithubBranchBoard.kt), 现在由这里拼, 挂插槽 overview.card
export const BRANCHES_VIEW = `${GITHUB_PLUGIN}.branches`;
// pdata_sync 的集合名: 分支不存 pdata, 只借这一帧叫开着的界面重取
export const BRANCHES_COLL = "branches";
// 会改动分支的 webhook: 推一帧前先丢掉该账号的分支缓存, 重取拿到的是新的
export const BRANCH_EVENTS: ReadonlySet<string> = new Set("push delete create".split(" "));
const DAY_MS = 86_400_000;
const FRESH_DAYS = 3;
const MID_DAYS = 14;
// overview.card 列表最多 5 行
const ROWS = 5;

type Ranked = GithubOpenBranch & { repo: string };

const ageTone = (b: GithubOpenBranch, now: number): ViewTone => {
  if (b.ci === "failure") return "danger";
  const d = (now - b.at) / DAY_MS;
  return d <= FRESH_DAYS ? "success" : d <= MID_DAYS ? "warning" : "muted";
};

function row(b: Ranked, now: number): ViewRow {
  const name = b.repo.slice(b.repo.indexOf("/") + 1);
  const links = [{ label: "在 GitHub 打开", url: b.url }, ...(b.pr ? [{ label: `PR #${b.pr.number}${b.pr.draft ? " (草稿)" : ""}`, url: b.pr.url }] : [])];
  return {
    id: `${b.repo}#${b.name}`,
    title: b.name,
    subtitle: [name, b.pr ? `PR #${b.pr.number}` : "", b.ci === "failure" ? "CI 失败" : ""].filter(Boolean).join(" · "),
    value: `+${b.ahead} -${b.behind}`,
    tone: ageTone(b, now),
    time: ui.time(b.at, "ago"),
    links,
  };
}

/** 有令牌时的分支结果 → 界面: 三段新鲜度与 CI 失败计数, 最近的几条分支; r 为空是没令牌。 */
export function branchesView(r: GithubBranchesResult | null, now: number): PluginView {
  const opt = { refresh: { data: true } };
  if (!r) return ui.view([ui.empty("还没授权 GitHub, 在 我的 → 插件 → GitHub 授权 里授权后这里列出未合入的分支")], opt);
  const all: Ranked[] = r.repos.flatMap((x) => x.branches.map((b) => ({ ...b, repo: x.repo }))).sort((a, b) => b.at - a.at);
  const errs = r.repos.filter((x) => x.error).map((x) => `${x.repo}: ${x.error}`);
  const warn = errs.length ? [ui.banner("warning", errs.join("; "), { title: `${errs.length} 个仓库没取到` })] : [];
  if (!all.length) return ui.view([...warn, ui.empty(`最近 ${r.days} 天的分支都合进去了`)], opt);
  const age = (b: GithubOpenBranch) => (now - b.at) / DAY_MS;
  const fresh = all.filter((b) => age(b) <= FRESH_DAYS).length;
  const mid = all.filter((b) => age(b) > FRESH_DAYS && age(b) <= MID_DAYS).length;
  const failed = all.filter((b) => b.ci === "failure").length;
  const stats = ui.stats([
    ui.cell("3 天内", String(fresh), "success"),
    ui.cell("两周内", String(mid), "warning"),
    ui.cell("更早", String(all.length - fresh - mid), "muted"),
    ui.cell("CI 失败", String(failed), failed ? "danger" : "muted"),
  ]);
  return ui.view([...warn, stats, ui.list(all.slice(0, ROWS).map((b) => row(b, now)))], opt);
}

export async function renderBranches(svc: GithubService, uid: string, now = Date.now()): Promise<PluginView> {
  return branchesView(await svc.of(uid).branches(GITHUB_BRANCH_DEFAULT_DAYS, false, now), now);
}

/** webhook 改了分支: 丢掉这些账号的分支缓存, 推 pdata_sync 叫开着的界面重取 (不轮询)。 */
export function branchesChanged(core: Core, svc: GithubService, kind: string, uids: readonly string[]): void {
  if (!BRANCH_EVENTS.has(kind)) return;
  const now = Date.now();
  for (const uid of uids) {
    svc.of(uid).dropBranches();
    pushPData(core, uid, GITHUB_PLUGIN, BRANCHES_COLL, now);
  }
}
