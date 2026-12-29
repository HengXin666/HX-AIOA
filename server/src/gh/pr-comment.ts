import { PATCH, POST } from "../constants";
import type { Core } from "../core";
import type { GrantAdvices } from "../ctx/grant-points";
import type { GhHub } from "./hub";
import { mine } from "./pr-read";

/** 切点 vcs.pr.comment 上 GitHub 授权插件的一层 (#769): 这个账号授权了, 启用了插件且仓库在放行范围里就以它的令牌发 (给了 edit 就原地改那条), 否则交给下一层。 */
export const GH_ASPECTS: GrantAdvices<GhHub> = {
  "vcs.pr.comment": async (hub, jp, next, ctx) => {
    const x = jp.input;
    const svc = await mine(hub, ctx.core() as Core, x.uid, x.repo);
    if (!svc) return next();
    const path = x.edit ? `/repos/${x.repo}/issues/comments/${x.edit}` : `/repos/${x.repo}/issues/${x.number}/comments`;
    const r = (await svc.call(path, { method: x.edit ? PATCH : POST, body: { body: x.body } })) as { body?: { html_url?: unknown; id?: unknown } };
    const url = r.body?.html_url;
    const id = r.body?.id;
    return { posted: true, ...(typeof url === "string" ? { url } : {}), ...(typeof id === "number" ? { id } : {}) };
  },
};
