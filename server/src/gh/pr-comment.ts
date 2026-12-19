import { POST } from "../constants";
import type { Core } from "../core";
import type { GrantAdvices } from "../ctx/grant-points";
import { ghOn } from "./gate";
import type { GhHub } from "./hub";

/** 切点 vcs.pr.comment 上 GitHub 授权插件的一层 (#769): 这个账号授权了, 启用了插件且仓库在放行范围里就以它的令牌发 PR 评论, 否则交给下一层。 */
export const GH_ASPECTS: GrantAdvices<GhHub> = {
  "vcs.pr.comment": async (hub, jp, next, ctx) => {
    const x = jp.input;
    const svc = hub.of(x.uid);
    if (!svc.auth() || !ghOn(ctx.core() as Core, x.uid)) return next();
    // 仓库不在这个授权放行的范围里就不是我的, 交给下一层
    if (!(await svc.ensureRepo(x.repo).then(() => true, () => false))) return next();
    const r = (await svc.call(`/repos/${x.repo}/issues/${x.number}/comments`, { method: POST, body: { body: x.body } })) as { body?: { html_url?: unknown } };
    const url = r.body?.html_url;
    return { posted: true, ...(typeof url === "string" ? { url } : {}) };
  },
};
