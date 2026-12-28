import { GITHUB_PLUGIN, SLOT_CTX_REPO } from "@hx-aioa/protocol";
import manifest from "../../../plugins/hengxin666.github/plugin.json";
import { GITHUB_EVENT_HEADER } from "../adapters/github";
import { type PluginContext, defineServerPlugin } from "../plugins/sdk/types";
import { GITHUB_ROUTES } from "./api";
import { ME_GITHUB_ROUTES } from "./me-api";
import { githubNet } from "./net";
import { GithubService, SNAP_AFTER_SYNC } from "./service";
import { heatChanged } from "./heat-view";
import { FOOTPRINT_VIEW, renderFootprint } from "./footprint-view";
import { DAILY_VIEW, REPO_VIEW, renderDaily, renderRepoTrend, trendChanged } from "./trend-view";
import { BRANCHES_VIEW, branchesChanged, renderBranches } from "./view";
import { CALL_SYNC, REPOS_VIEW, renderRepos, syncNow } from "./repos-view";
import { CALL_QUOTA_FRESH, QUOTA_VIEW, renderQuota } from "./quota-view";
import { CALL_TRACK, PICK_VIEW, renderPick, track } from "./pick-view";
import { TODAY_VIEW, renderToday } from "./today-view";
import { GITHUB_ASPECTS, emitDeploy, emitIssueState, emitPr, emitThread } from "./vcs-points";
import { cronSplit } from "./gate";

/** 启用了 GitHub 接入的账号 (写明返回类型, 免得插件定义与宿主类型互相推导)。 */
const usersOf = (ctx: PluginContext): string[] => ctx.core().l2a.users(GITHUB_PLUGIN);
const changed = (ctx: PluginContext, uid: string) => (trendChanged(ctx.core(), uid), heatChanged(ctx.core(), uid));
const UNKNOWN_CALL = "没有这个动作";

/** 立即同步 (仓库列表与选择仓库共用): 同步完叫开着的界面重取。 */
async function sync(svc: GithubService, uid: string, ctx: PluginContext): Promise<{ toast: string }> {
  const toast = await syncNow(svc, uid);
  changed(ctx, uid);
  return { toast };
}

/** GitHub 接入: 关注仓库, 动态, 热力图, 每个账号自己的 (#200); webhook 归它独占, 没有账号启用时整个 adapter 404。 */
export const githubPlugin = defineServerPlugin({
  id: GITHUB_PLUGIN,
  manifest,
  create: (ctx) => {
    githubNet.use(ctx.fetch);
    return new GithubService(ctx.env, ctx.sql, ctx.storage, ctx.core().registry, () => ctx.core().users.ownerId());
  },
  schema: (ctx, svc) => svc().schema((ctx.core().users.list?.() ?? []).map((u) => u.id), usersOf(ctx)),
  routes: () => [...GITHUB_ROUTES, ...ME_GITHUB_ROUTES],
  cron: {
    // 只跑启用了且有令牌的账号; 一个都没有时返回 null, 不读写数据
    // 同步完一个账号就推 pdata_sync, 开着的每日动态重取 (#1259 走势, #1196 热力: 最近两天的推送直接进热力)
    // hxoad 直连新鲜的账号跳过仓库与动态 (#1405 P3): 不读写 gh_* 表, 只按 3 小时刷走势快照 (#2074, 云端低频快照的约定); 直连失败的账号照旧整套兜底
    halfHourly: async (svc, ctx) => {
      const { stale, fresh } = await cronSplit(ctx.core(), usersOf(ctx));
      const onSynced = (uid: string) => changed(ctx, uid);
      // 两拨串行: 同时打开的出站连接有上限
      const whole = await svc.sync(stale, onSynced);
      const snap = await svc.snapTrend(fresh, onSynced, whole ? SNAP_AFTER_SYNC : undefined);
      return whole ?? snap;
    },
    daily: async (svc, ctx) => svc.refreshHeatmap(await ctx.core().config.tz(), usersOf(ctx), (uid) => heatChanged(ctx.core(), uid)),
  },
  hooks: {
    github: {
      owns: true,
      on: async (svc, body, headers, ctx) => {
        const kind = headers.get(GITHUB_EVENT_HEADER) ?? "";
        const users = usersOf(ctx);
        const got = await svc.apply(kind, body, users);
        branchesChanged(ctx.core(), svc, kind, got);
        // 推送事件直接算进最近两天的热力 (#1196): 开着的每日动态重取
        if (kind === "push") for (const uid of got) heatChanged(ctx.core(), uid);
        await emitPr(ctx.core(), kind, body, users);
        await emitThread(ctx.core(), kind, body, users);
        await emitDeploy(ctx.core(), kind, body);
        await emitIssueState(ctx.core(), kind, body);
      },
    },
  },
  // 切点 (#612 P11): PR 事件经 vcs.pr.event, 行评与讨论串经 vcs.pr.thread (#2273) 发出 (不点名谁接), issue 标题经 vcs.issue.read 给出
  aspects: GITHUB_ASPECTS,
  // 未合入分支 (#1248), 每日动态 (#1259 每日柱状图 + #1196 提交热力), 今天 (#1361): 服务端拼 plugin-view, 挂插槽 overview.card; 单仓库走势 (#1291) 挂 repo.detail;
  // 仓库列表与 CI, Actions 额度 (#1361) 与足迹挂 res.detail, 选择仓库 (#1361) 挂 app.page; 两端不手写
  views: {
    [REPOS_VIEW]: { render: (svc, uid) => renderRepos(svc, uid), act: async (svc, uid, call, _args, ctx) => (call === CALL_SYNC ? sync(svc, uid, ctx) : { toast: UNKNOWN_CALL }) },
    [QUOTA_VIEW]: { render: (svc, uid) => renderQuota(svc, uid), act: async (svc, uid, call) => (call === CALL_QUOTA_FRESH ? { view: await renderQuota(svc, uid, true), toast: "额度已刷新" } : { toast: UNKNOWN_CALL }) },
    [PICK_VIEW]: {
      render: (svc, uid) => renderPick(svc, uid),
      act: async (svc, uid, call, args, ctx) => {
        if (call === CALL_SYNC) return sync(svc, uid, ctx);
        if (call !== CALL_TRACK) return { toast: UNKNOWN_CALL };
        const toast = await track(svc, uid, args);
        changed(ctx, uid);
        return { toast };
      },
    },
    [TODAY_VIEW]: { render: async (svc, uid, ctx) => renderToday(svc, uid, await ctx.core().config.tz()) },
    [BRANCHES_VIEW]: { render: (svc, uid) => renderBranches(svc, uid) },
    [DAILY_VIEW]: { render: async (svc, uid, ctx) => renderDaily(svc, uid, await ctx.core().config.tz(), Date.now(), ctx.core()) },
    [FOOTPRINT_VIEW]: { render: async (svc, uid, ctx) => renderFootprint(svc, uid, await ctx.core().config.tz()) },
    [REPO_VIEW]: { render: async (svc, uid, ctx, at) => renderRepoTrend(svc, uid, await ctx.core().config.tz(), at?.ctx[SLOT_CTX_REPO] ?? "", Date.now(), ctx.core()) },
  },
  purge: (svc, uid) => svc.purge(uid),
  forget: (svc, uid) => svc.forget(uid),
});
