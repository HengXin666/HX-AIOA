import { ApiFail, type CrRepo, type CrRunKey, type PluginView, type ViewNode, type ViewReply } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST, CODE_NOT_FOUND } from "../constants";
import type { PluginContext, ViewArgs, ViewClient } from "../plugins/sdk/types";
import { ui } from "../plugins/sdk/view";
import { CR_ROUNDS_SHOWN, CR_RUNS_SHOWN, CR_UI_NO_STORE, CR_VIEW_CALL } from "./constants";
import type { CodeReviewService } from "./plugin";
import type { ReviewStore } from "./store";
import { DETAIL_BLOCKS, DETAIL_KEY, detailData, missing, type DetailData, type DetailKey } from "./view-detail";
import { HOME_BLOCKS, HOME_KEY, type HomeData, type HomeKey } from "./view-home";
import { prName, rerunRun, stopRun } from "./view-pr";
import { repoOfForm } from "./view-repo";

// 评审插件界面: 总览 (仓库配置是 cr_repo 唯一写入口, 按仓库分组的 PR) 与台账详情; 按钮只回动到的块 (认得 patch 的端), 总览与详情互跳才回整页
const NOT_IN_CONFIG = "这个仓库已经不在评审配置里";
const RACE = "状态刚变了, 已刷新, 看看现在的状态再点";
const HOME_ORDER: HomeKey[] = [HOME_KEY.kpi, HOME_KEY.trend, HOME_KEY.repos, HOME_KEY.runs];
const DETAIL_ORDER: DetailKey[] = [DETAIL_KEY.head, DETAIL_KEY.rounds, DETAIL_KEY.conv, DETAIL_KEY.find];
type Call = (typeof CR_VIEW_CALL)[keyof typeof CR_VIEW_CALL];
// 每个改数据的按钮会换哪几块: 总览里点的换 home, 台账详情里点的 (from = pr.open) 换 detail
const TOUCHES: Partial<Record<Call, { home: HomeKey[]; detail?: DetailKey[] }>> = {
  [CR_VIEW_CALL.edit]: { home: [HOME_KEY.repos] },
  [CR_VIEW_CALL.save]: { home: [HOME_KEY.repos, HOME_KEY.kpi] },
  [CR_VIEW_CALL.toggle]: { home: [HOME_KEY.repos, HOME_KEY.kpi] },
  [CR_VIEW_CALL.drop]: { home: [HOME_KEY.repos, HOME_KEY.kpi] },
  [CR_VIEW_CALL.stop]: { home: [HOME_KEY.runs, HOME_KEY.kpi], detail: [DETAIL_KEY.head, DETAIL_KEY.rounds] },
  [CR_VIEW_CALL.rerun]: { home: [HOME_KEY.runs, HOME_KEY.kpi], detail: [DETAIL_KEY.head, DETAIL_KEY.rounds] },
};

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

/** 总览要的数据一次读齐: 仓库, 最近的 PR, 分组候选, 最近几轮的摘要 (评审 Agent 与收敛趋势, 一条查询)。 */
async function homeData(svc: CodeReviewService, store: ReviewStore, uid: string, ctx: PluginContext): Promise<HomeData> {
  const [repos, runs, pools, rounds] = await Promise.all([store.repos(uid), store.runs(uid, CR_RUNS_SHOWN), svc.poolsOf(ctx.core(), uid), store.recentRounds(uid, CR_ROUNDS_SHOWN)]);
  return { repos, runs, pools, rounds };
}

const render = <K extends string, D>(blocks: Record<K, (d: D) => ViewNode>, keys: K[], d: D): ViewNode[] => keys.map((k) => blocks[k](d));

/** 认得 patch 的端只换 keys 这几块, 别的端回整页。 */
function reply<K extends string, D>(blocks: Record<K, (d: D) => ViewNode>, order: K[], keys: K[], d: D, client?: ViewClient, toast?: string): ViewReply {
  const t = toast ? { toast } : {};
  if (!client?.patch) return { view: ui.view(render(blocks, order, d)), ...t };
  return { patch: keys.map((k) => ui.patch(k, blocks[k](d))), ...t };
}

export async function renderCodeReview(svc: CodeReviewService, uid: string, ctx: PluginContext): Promise<PluginView> {
  return svc.store ? ui.view(render(HOME_BLOCKS, HOME_ORDER, await homeData(svc, svc.store, uid, ctx))) : noStore();
}

async function saveRepo(svc: CodeReviewService, store: ReviewStore, uid: string, args: ViewArgs, now: number): Promise<void> {
  const draft = repoOfForm(uid, args, null, now);
  await store.saveRepo(repoOfForm(uid, args, await store.repo(uid, draft.repo), now));
  svc.forgetRepos(uid);
}

async function existing(store: ReviewStore, uid: string, args: ViewArgs): Promise<CrRepo> {
  const old = await store.repo(uid, str(args.repo));
  if (!old) throw new ApiFail(404, CODE_NOT_FOUND, NOT_IN_CONFIG);
  return old;
}

/** 仓库配置的按钮; 回 toast (编辑不改数据, 没有 toast)。 */
async function repoAct(svc: CodeReviewService, store: ReviewStore, uid: string, call: Call, args: ViewArgs, now: number): Promise<string | undefined> {
  if (call === CR_VIEW_CALL.save) return (await saveRepo(svc, store, uid, args, now), "已保存");
  const old = await existing(store, uid, args);
  if (call === CR_VIEW_CALL.edit) return undefined;
  if (call === CR_VIEW_CALL.toggle) await store.saveRepo({ ...old, enabled: on(args.on), updated: now });
  else await store.dropRepo(uid, old.repo);
  svc.forgetRepos(uid);
  return call === CR_VIEW_CALL.toggle ? (on(args.on) ? "已打开" : "已关闭") : `已删除 ${old.repo}`;
}

/** 停止评审 / 再审一轮; 回 toast。 */
async function runAct(store: ReviewStore, ctx: PluginContext, k: CrRunKey, call: Call, now: number): Promise<string> {
  const run = await store.run(k);
  if (!run) throw new ApiFail(404, CODE_NOT_FOUND, `${prName(k)} 还没有评审记录`);
  const done = call === CR_VIEW_CALL.stop ? await stopRun(store, ctx, run, now) : await rerunRun(store, ctx, run, now);
  return done ? (call === CR_VIEW_CALL.stop ? "已停止评审" : "已排队, 马上开一轮") : RACE;
}

const detailView = (d: DetailData | null, k: CrRunKey): PluginView => ui.view(d ? render(DETAIL_BLOCKS, DETAIL_ORDER, d) : missing(k));

export async function actCodeReview(svc: CodeReviewService, uid: string, call: string, args: ViewArgs, ctx: PluginContext, client?: ViewClient): Promise<ViewReply> {
  const store = svc.store;
  if (!store) return { view: noStore() };
  const now = Date.now();
  const home = async (keys: HomeKey[], toast?: string) => reply(HOME_BLOCKS, HOME_ORDER, keys, await homeData(svc, store, uid, ctx), client, toast);
  switch (call) {
    case CR_VIEW_CALL.home:
      return { view: await renderCodeReview(svc, uid, ctx) };
    case CR_VIEW_CALL.open: {
      const k = keyOf(uid, args);
      return { view: detailView(await detailData(store, k), k) };
    }
    case CR_VIEW_CALL.edit:
    case CR_VIEW_CALL.save:
    case CR_VIEW_CALL.toggle:
    case CR_VIEW_CALL.drop:
      return home(TOUCHES[call]!.home, await repoAct(svc, store, uid, call, args, now));
    case CR_VIEW_CALL.stop:
    case CR_VIEW_CALL.rerun: {
      const k = keyOf(uid, args);
      const toast = await runAct(store, ctx, k, call, now);
      if (args.from !== CR_VIEW_CALL.open) return home(TOUCHES[call]!.home, toast);
      const d = await detailData(store, k);
      return d ? reply(DETAIL_BLOCKS, DETAIL_ORDER, TOUCHES[call]!.detail!, d, client, toast) : { view: detailView(null, k), toast };
    }
  }
  throw new ApiFail(400, CODE_BAD_REQUEST, `没有动作 ${call}`);
}
