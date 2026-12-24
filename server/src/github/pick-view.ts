import { GITHUB_PLUGIN, MAX_VIEW_LIST, type GithubAvailableRepo, type GithubAvailableResult, type PluginView, type ViewRow } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST } from "../constants";
import { ApiFail } from "../http";
import { MAX_TRACKED } from "./api";
import { ui } from "../plugins/sdk/view";
import { CALL_SYNC } from "./repos-view";
import type { GithubService } from "./service";

// 选择仓库 (#1361): 原来两端各手写 (Web overview/gh/Picker.tsx 弹窗, 安卓 GithubPickPage), 现在是本插件的 app.page;
// 每行一个开关, 拨一下就改关注列表 (同 PUT /github/tracked), 不必再点保存; 新关注的仓库等下次同步回填, 也可点 立即同步
export const PICK_VIEW = `${GITHUB_PLUGIN}.pick`;
export const CALL_TRACK = "track";
const ARG_REPO = "repo";
const ARG_ON = "on";
const REPO_RE = /^[\w.-]+\/[\w.-]+$/;
const dayOf = (at: number) => new Date(at).toISOString().slice(0, 10);

function row(r: GithubAvailableRepo): ViewRow {
  return {
    id: r.repo,
    title: r.repo,
    ...(r.description ? { subtitle: r.description } : {}),
    ...(r.private ? { badges: [ui.badge("私有", "muted")] } : {}),
    value: dayOf(r.pushedAt),
    tone: r.tracked ? "primary" : "muted",
    toggle: { on: r.tracked, action: ui.action(CALL_TRACK, r.tracked ? "不再关注" : "关注", { args: { [ARG_REPO]: r.repo, [ARG_ON]: !r.tracked } }) },
  };
}

/** 账号下的仓库 (按最近推送) → 界面: 已关注几个, 每个仓库一行开关; null 是没令牌。 */
export function pickView(a: GithubAvailableResult | null): PluginView {
  if (!a) return ui.view([ui.empty("还没授权 GitHub, 在 我的 → 插件 → GitHub 授权 里授权后这里列出你的仓库")]);
  if (!a.repos.length) return ui.view([ui.empty("没有读到仓库, 检查令牌能否访问你的仓库")]);
  const on = a.repos.filter((r) => r.tracked).length;
  return ui.view([
    ui.stats([ui.cell("已关注", String(on), "primary"), ui.cell(`${a.login} 的仓库`, String(a.repos.length))]),
    ui.list(a.repos.slice(0, MAX_VIEW_LIST).map(row)),
    ui.actions([ui.action(CALL_SYNC, "立即同步", { icon: "refresh-cw" })]),
  ]);
}

export async function renderPick(svc: GithubService, uid: string): Promise<PluginView> {
  return pickView(await svc.of(uid).available());
}

/** 拨开关: 在当前关注列表上加或去掉一个仓库, 整体写回; 返回一句提示。 */
export async function track(svc: GithubService, uid: string, args: Record<string, unknown>): Promise<string> {
  const repo = args[ARG_REPO];
  if (typeof repo !== "string" || !REPO_RE.test(repo)) throw new ApiFail(400, CODE_BAD_REQUEST, "repo 要写成 owner/name");
  const acct = svc.of(uid);
  const now = (await acct.repos()).repos.map((r) => r.repo).filter((r) => r.toLowerCase() !== repo.toLowerCase());
  const want = args[ARG_ON] === true;
  if (want && now.length >= MAX_TRACKED) throw new ApiFail(400, CODE_BAD_REQUEST, `最多关注 ${MAX_TRACKED} 个仓库`);
  await acct.setTracked(want ? [...now, repo] : now);
  return want ? `已关注 ${repo}, 下次同步回填, 也可点 立即同步` : `不再关注 ${repo}`;
}
