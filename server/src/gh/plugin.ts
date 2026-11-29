import { GH_PLUGIN_ID, GH_SERVICE } from "@hx-aioa/protocol";
import manifest from "../../../plugins/hengxin666.gh/plugin.json";
import { GITHUB_EVENT_HEADER } from "../adapters/github";
import { defineServerPlugin } from "../plugins/sdk/types";
import { GH_ROUTES } from "./api";
import { ghExpiryCheck } from "./expiry";
import { ghNet } from "./net";
import { GhService } from "./service";
import { SYNC_FAIL, onGithubHook, syncTodoIssues } from "./todo-sync";

/** GitHub 授权: 主人的令牌加密存库, 给声明了 service:gh.issues 的插件代办 issue。 */
export const ghPlugin = defineServerPlugin({
  id: GH_PLUGIN_ID,
  scope: "owner",
  manifest,
  create: (ctx) => {
    ghNet.use(ctx.fetch);
    return new GhService(ctx.env, ctx.sql);
  },
  routes: () => GH_ROUTES,
  cron: {
    halfHourly: async (svc, ctx) => {
      const core = ctx.core();
      await Promise.all([syncTodoIssues(core).catch((e) => console.error(SYNC_FAIL, e)), ghExpiryCheck(core, svc, ctx.storage).catch((e) => console.error("GitHub 授权到期检查失败:", e))]);
    },
  },
  hooks: { github: { on: (_svc, body, headers, ctx) => onGithubHook(ctx.core(), headers.get(GITHUB_EVENT_HEADER) ?? "", body) } },
  provides: { [GH_SERVICE]: (svc) => svc },
  purge: (svc) => svc.purge(),
});
