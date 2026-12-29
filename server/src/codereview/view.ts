import { ApiFail, CR_CONTEXTS, MAX_VIEW_LIST, type CrContext, type CrRepo, type CrRun, type CrRunKey, type PluginView, type ViewNode, type ViewReply, type ViewRow, type ViewTreeNode } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST, CODE_NOT_FOUND } from "../constants";
import type { PluginContext, ViewArgs, ViewClient } from "../plugins/sdk/types";
import { ui } from "../plugins/sdk/view";
import { CR_ROUNDS_DEFAULT, CR_ROUNDS_MAX, CR_RUNS_SHOWN, CR_UI_NO_STORE, CR_VIEW_CALL } from "./constants";
import type { CodeReviewService } from "./plugin";
import type { ReviewStore } from "./store";
import { prDetail, prName, rerunRun, runRow, stopRun } from "./view-pr";

// 评审插件界面 (#2273 S7): 仓库配置 (cr_repo 唯一写入口), 每个仓库的 PR 列表, 点进台账详情; 停止评审 / 再审一轮
const KEY = { repos: "cr-repos", runs: "cr-runs" } as const;
const MODE_LABEL: Record<CrContext, string> = { workspace: "工作区 (能读整个仓库)", diff: "只看 diff" };
const REPO_RE = /^[\w.-]+\/[\w.-]+$/;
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

function repoRow(r: CrRepo): ViewRow {
  return {
    id: r.repo,
    title: r.repo,
    subtitle: `${MODE_LABEL[r.context]}, 最多 ${r.rounds} 轮`,
    value: r.enabled ? "开" : "关",
    tone: r.enabled ? "success" : "muted",
    dim: !r.enabled,
    pin: true,
    actions: [
      ui.action(CR_VIEW_CALL.toggle, r.enabled ? "关闭" : "打开", { args: { repo: r.repo, on: !r.enabled } }),
      ui.action(CR_VIEW_CALL.drop, "删除", { tone: "danger", icon: "trash-2", args: { repo: r.repo }, confirm: `删除 ${r.repo} 的评审配置? 之后它的 PR 不再自动评审, 已有的评审记录保留。` }),
    ],
  };
}

function reposNode(repos: CrRepo[]): ViewNode {
  return ui.section(
    "评审仓库",
    [
      ui.list(repos.slice(0, MAX_VIEW_LIST).map(repoRow), "还没有评审仓库, 在下面添加一个"),
      ui.form(
        "repo",
        [
          { name: "repo", label: "仓库", type: "text", placeholder: "owner/name", hint: "同名再保存就是修改" },
          { name: "context", label: "上下文", type: "select", value: "diff", options: CR_CONTEXTS.map((value) => ({ value, label: MODE_LABEL[value] })) },
          { name: "rounds", label: "轮次上限", type: "number", value: CR_ROUNDS_DEFAULT, min: 1, max: CR_ROUNDS_MAX },
          { name: "enabled", label: "启用", type: "switch", value: true },
        ],
        [ui.action(CR_VIEW_CALL.save, "保存", { tone: "primary", icon: "plus" })],
      ),
    ],
    { key: KEY.repos },
  );
}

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

/** 主页: 仓库配置在上, 按仓库分组的 PR 评审在下。 */
async function home(store: ReviewStore, uid: string): Promise<PluginView> {
  const [repos, runs] = await Promise.all([store.repos(uid), store.runs(uid, CR_RUNS_SHOWN)]);
  return ui.view([reposNode(repos), runsNode(repos, runs)]);
}

export async function renderCodeReview(svc: CodeReviewService, uid: string): Promise<PluginView> {
  return svc.store ? home(svc.store, uid) : noStore();
}

async function saveRepo(svc: CodeReviewService, store: ReviewStore, uid: string, args: ViewArgs, now: number): Promise<void> {
  const repo = str(args.repo).replace(/^https:\/\/github\.com\//, "").replace(/\.git$/, "");
  if (!REPO_RE.test(repo)) throw new ApiFail(400, CODE_BAD_REQUEST, "仓库写成 owner/name, 比如 HengXin666/HX-AIOA");
  const rounds = Number(args.rounds);
  if (!Number.isInteger(rounds) || rounds < 1 || rounds > CR_ROUNDS_MAX) throw new ApiFail(400, CODE_BAD_REQUEST, `轮次上限是 1 到 ${CR_ROUNDS_MAX} 的整数`);
  const context = CR_CONTEXTS.find((c) => c === args.context) ?? "diff";
  const old = await store.repo(uid, repo);
  await store.saveRepo({ uid, repo, enabled: on(args.enabled), context, rounds, pool: old?.pool ?? "", notes: old?.notes ?? "", ignore: old?.ignore ?? [], updated: now });
  svc.forgetRepos(uid);
}

async function repoAct(svc: CodeReviewService, store: ReviewStore, uid: string, call: string, args: ViewArgs, now: number): Promise<string> {
  if (call === CR_VIEW_CALL.save) return (await saveRepo(svc, store, uid, args, now), "已保存");
  const old = await store.repo(uid, str(args.repo));
  if (!old) throw new ApiFail(404, CODE_NOT_FOUND, "这个仓库已经不在评审配置里");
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
  const swap = async (key: string, toast: string): Promise<ViewReply> => {
    if (!client?.patch) return { view: await home(store, uid), toast };
    const [repos, runs] = await Promise.all([store.repos(uid), store.runs(uid, CR_RUNS_SHOWN)]);
    return { patch: [ui.patch(key, key === KEY.repos ? reposNode(repos) : runsNode(repos, runs))], toast };
  };
  switch (call) {
    case CR_VIEW_CALL.home:
      return { view: await home(store, uid) };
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
