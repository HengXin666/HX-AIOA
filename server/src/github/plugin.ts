import { GITHUB_PLUGIN } from "@hx-aioa/protocol";
import manifest from "../../../plugins/hengxin666.github/plugin.json";
import { GITHUB_EVENT_HEADER } from "../adapters/github";
import { defineServerPlugin } from "../plugins/sdk/types";
import { GITHUB_ROUTES } from "./api";
import { ME_GITHUB_ROUTES } from "./me-api";
import { githubNet } from "./net";
import { GithubService } from "./service";

/** GitHub 接入: 关注仓库, 动态, 热力图; webhook 归它独占, 没启用时整个 adapter 404。 */
export const githubPlugin = defineServerPlugin({
  id: GITHUB_PLUGIN,
  scope: "owner",
  manifest,
  create: (ctx) => {
    githubNet.use(ctx.fetch);
    return new GithubService(ctx.env, ctx.sql, ctx.storage, ctx.core().registry, () => ctx.core().users.ownerId());
  },
  // 每个账号自己的 GitHub 绑定 (#189) 只碰调用者自己的数据, 子号可写 (清单 tenancy 对共用数据是子号只读)
  routes: () => [...GITHUB_ROUTES, ...ME_GITHUB_ROUTES.map((r) => ({ ...r, own: true }))],
  cron: {
    // 没有令牌时 sync 自己返回 null
    halfHourly: (svc) => svc.sync(),
    daily: async (svc, ctx) => svc.refreshHeatmap(await ctx.core().config.tz()),
  },
  hooks: { github: { owns: true, on: (svc, body, headers) => svc.apply(headers.get(GITHUB_EVENT_HEADER) ?? "", body) } },
  purge: (svc) => svc.purge(),
});
