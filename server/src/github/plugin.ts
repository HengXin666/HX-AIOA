import { GITHUB_PLUGIN } from "@hx-aioa/protocol";
import manifest from "../../../plugins/hengxin666.github/plugin.json";
import { GITHUB_EVENT_HEADER } from "../adapters/github";
import { defineServerPlugin } from "../plugins/sdk/types";
import { GITHUB_ROUTES } from "./api";
import { githubNet } from "./net";
import { GithubService } from "./service";

/** GitHub 接入: 关注仓库, 动态, 热力图; webhook 归它独占, 没启用时整个 adapter 404。 */
export const githubPlugin = defineServerPlugin({
  id: GITHUB_PLUGIN,
  scope: "owner",
  manifest,
  create: (ctx) => {
    githubNet.use(ctx.fetch);
    return new GithubService(ctx.env, ctx.sql, ctx.storage, ctx.core().registry);
  },
  routes: () => GITHUB_ROUTES,
  cron: {
    halfHourly: (svc, ctx) => (ctx.env.GITHUB_TOKEN ? svc.sync() : null),
    daily: async (svc, ctx) => svc.refreshHeatmap(await ctx.core().config.tz()),
  },
  hooks: { github: { owns: true, on: (svc, body, headers) => svc.apply(headers.get(GITHUB_EVENT_HEADER) ?? "", body) } },
  purge: (svc) => svc.purge(),
});
