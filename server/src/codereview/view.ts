import { ApiFail, type CrRepo, type CrRun, type CrRunKey, type PluginView, type ViewNode, type ViewReply, type ViewTreeNode } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST, CODE_NOT_FOUND } from "../constants";
import type { PluginContext, ViewArgs, ViewClient } from "../plugins/sdk/types";
import { ui } from "../plugins/sdk/view";
import { CR_ROUNDS_DEFAULT, CR_RUNS_SHOWN, CR_UI_NO_STORE, CR_VIEW_CALL } from "./constants";
import type { CodeReviewService } from "./plugin";
import type { ReviewStore } from "./store";
import { prDetail, prName, rerunRun, runRow, stopRun } from "./view-pr";
import { CR_REPOS_KEY, promptsNode, reposNode, repoOfForm } from "./view-repo";

// 评审插件界面 (#2273 S7): 仓库配置 (cr_repo 唯一写入口), 每个仓库的 PR 列表, 点进台账详情; 停止评审 / 再审一轮
const KEY = { repos: CR_REPOS_KEY, runs: "cr-runs" } as const;
const NOT_IN_CONFIG = "这个仓库已经不在评审配置里";
const RACE = "状态刚变了, 已刷新, 看看现在的状态再点";

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const on = (v: unknown) => v === true || v === "true";
const keyOf = (uid: string, args: ViewArgs): CrRunKey => {
  const number = Number(args.number);
  const repo = str(args.repo);
  if (!repo || !Number.isInteger(number) || number < 1) throw new ApiFail(400, CODE_BAD_REQUEST, "缺少仓库或 PR 号");
  return { uid, repo, number };
};

/** 部署没绑 REVIEW_DB: 整个界面只有这一条, 不报错。 */
const noStore = (): PluginView => ui.view([ui.banner("warning", CR_UI_NO_STORE, { title: "代码评审" })]);

function runsNode(repos: CrRepo[], runs: CrRun[]): ViewNode {
  const limit = new Map(repos.map((r) => [r.repo, r.rounds]));
  const groups = new Map<string, CrRun[]>();
  for (const r of runs) (groups.get(r.repo) ?? groups.set(r.repo, []).get(r.repo)!).push(r);
  const nodes: ViewTreeNode[] = [...groups].map(([repo, list]) => ({
    id: repo,
    title: repo,
    open: true,
    summary: [ui.cell("PR", String(list.length)), ui.cell("评审中", String(list.filter((r) => r.state === "running" || r.state === "queued").length))],
    rows: list.map((r) => runRow(r, limit.get(repo) ?? CR_ROUNDS_DEFAULT)),
  }));
  return ui.section("PR 评审", [ui.tree(nodes, "还没有评审过的 PR: 配好仓库后, PR 打开或推了新提交会自动排队")], { key: KEY.runs });
}

/** 主页: 仓库配置在上, 评审提示词入口, 按仓库分组的 PR 评审在下。 */
async function home(svc: CodeReviewService, store: ReviewStore, uid: string, ctx: PluginContext): Promise<PluginView> {
  const [repos, runs, pools] = await Promise.all([store.repos(uid), store.runs(uid, CR_RUNS_SHOWN), svc.poolsOf(ctx.core(), uid)]);
  return ui.view([reposNode(repos, pools), promptsNode(), runsNode(repos, runs)]);
}

export async function renderCodeReview(svc: CodeReviewService, uid: string, ctx: PluginContext): Promise<PluginView> {
  return svc.store ? home(svc, svc.store, uid, ctx) : noStore();
}

async function saveRepo(svc: CodeReviewService, store: ReviewStore, uid: string, args: ViewArgs, now: number): Promise<void> {
  const draft = repoOfForm(uid, args, null, now);
  await store.saveRepo(repoOfForm(uid, args, await store.repo(uid, draft.repo), now));
  svc.forgetRepos(uid);
}

async function repoAct(svc: CodeReviewService, store: ReviewStore, uid: string, call: string, args: ViewArgs, now: number): Promise<string> {
  if (call === CR_VIEW_CALL.save) return (await saveRepo(svc, store, uid, args, now), "已保存");
  const old = await store.repo(uid, str(args.repo));
  if (!old) throw new ApiFail(404, CODE_NOT_FOUND, NOT_IN_CONFIG);
  if (call === CR_VIEW_CALL.toggle) await store.saveRepo({ ...old, enabled: on(args.on), updated: now });
  else await store.dropRepo(uid, old.repo);
  svc.forgetRepos(uid);
  return call === CR_VIEW_CALL.toggle ? (on(args.on) ? "已打开" : "已关闭") : `已删除 ${old.repo}`;
}

/** 按钮; 认得 patch 的端只换动到的那一块, 台账详情里点的回整份详情。 */
export async function actCodeReview(svc: CodeReviewService, uid: string, call: string, args: ViewArgs, ctx: PluginContext, client?: ViewClient): Promise<ViewReply> {
  const store = svc.store;
  if (!store) return { view: noStore() };
  const now = Date.now();
  const swap = async (key: string, toast?: string, editing?: CrRepo): Promise<ViewReply> => {
    const [repos, runs, pools] = await Promise.all([store.repos(uid), store.runs(uid, CR_RUNS_SHOWN), svc.poolsOf(ctx.core(), uid)]);
    const repoNode = reposNode(repos, pools, editing);
    const t = toast ? { toast } : {};
    if (!client?.patch) return { view: ui.view([repoNode, promptsNode(), runsNode(repos, runs)]), ...t };
    return { patch: [ui.patch(key, key === KEY.repos ? repoNode : runsNode(repos, runs))], ...t };
  };
  switch (call) {
    case CR_VIEW_CALL.home:
      return { view: await home(svc, store, uid, ctx) };
    case CR_VIEW_CALL.edit: {
      const old = await store.repo(uid, str(args.repo));
      if (!old) throw new ApiFail(404, CODE_NOT_FOUND, NOT_IN_CONFIG);
      return swap(KEY.repos, undefined, old);
    }
    case CR_VIEW_CALL.save:
    case CR_VIEW_CALL.toggle:
    case CR_VIEW_CALL.drop: {
      const toast = await repoAct(svc, store, uid, call, args, now);
      return swap(KEY.repos, toast);
    }
    case CR_VIEW_CALL.open:
      return { view: ui.view(await prDetail(store, keyOf(uid, args))) };
    case CR_VIEW_CALL.stop:
    case CR_VIEW_CALL.rerun: {
      const k = keyOf(uid, args);
      const run = await store.run(k);
      if (!run) throw new ApiFail(404, CODE_NOT_FOUND, `${prName(k)} 还没有评审记录`);
      const done = call === CR_VIEW_CALL.stop ? await stopRun(store, ctx, run, now) : await rerunRun(store, ctx, run, now);
      const toast = done ? (call === CR_VIEW_CALL.stop ? "已停止评审" : "已排队, 马上开一轮") : RACE;
      if (args.from === CR_VIEW_CALL.open) return { view: ui.view(await prDetail(store, k)), toast };
      return swap(KEY.runs, toast);
    }
  }
  throw new ApiFail(400, CODE_BAD_REQUEST, `没有动作 ${call}`);
}
